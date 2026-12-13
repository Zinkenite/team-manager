import { invoke } from '@tauri-apps/api/core';
import type { ApprovedProject, ApprovedRepo, BugReport, ChatMessage, FeedbackItem, StudioTask, TaskBoard } from '../types';
import {
  deleteCloudRow, editCloudChatMessage, getSupabaseClient, pushCloudBoard,
  pushCloudProject, pushCloudRepo, pushCloudBug, pushCloudFeedback, pushCloudTask, sendCloudChatMessage,
} from './supabase';

type RecordsByTable = {
  projects: ApprovedProject;
  project_repos: ApprovedRepo;
  tasks: StudioTask;
  boards: TaskBoard;
  bugs: BugReport;
  feedback_items: FeedbackItem;
  chat_messages: ChatMessage;
};
type Table = keyof RecordsByTable;
type Write = ({
  [K in Table]: { table: K; value: RecordsByTable[K]; previous?: RecordsByTable[K] }
}[Table] | { table: Table; remove: string }
  | { table: 'chat_messages'; edit: string; body: string; editedAt: string }) & { key?: string; failed?: string };

const native = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const keyOf = (w: Write) => 'value' in w ? w.value.id : 'remove' in w ? w.remove : w.edit;


export function mergeRow<T extends { id: string }>(rows: T[], id: string, value?: T): T[] {
  const index = rows.findIndex(row => row.id === id);
  if (!value) return index === -1 ? rows : rows.filter(row => row.id !== id);
  if (index === -1) return [value, ...rows];
  const next = rows.slice();
  next[index] = value;
  return next;
}

export function chatOrder(a: ChatMessage, b: ChatMessage) {
  return Date.parse(a.createdAt) - Date.parse(b.createdAt)
    || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

// Keep queued changes visible across snapshots and restarts. Replay in order so
// an offline edit or delete never overtakes the insert it depends on.
export class TeamOutbox {
  private queue: Write[] = [];
  private inflight?: Promise<void>;
  private failed: Write[] = [];
  private disk: Promise<void> = Promise.resolve();
  private restored = false;
  private generation = 0;
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  snapshot = () => this.generation;
  private emit() { ++this.generation; this.listeners.forEach(fn => fn()); }
  get pending() { return this.queue.length; }
  get failures() { return this.failed.map(w => ({ id: keyOf(w), table: w.table, error: w.failed,
    draft: 'edit' in w ? w.body : 'value' in w ? JSON.stringify(w.value) : 'Delete' })); }
  state(id: string) {
    return this.failed.some(w => keyOf(w) === id) ? 'failed' :
      this.queue.some(w => keyOf(w) === id) ? 'pending' : 'sent';
  }
  retryFailed(id: string, discard = false) {
    const item = this.failed.find(w => keyOf(w) === id);
    if (!item) return;
    this.failed = this.failed.filter(w => w !== item);
    this.persist(item, true);
    if (!discard) this.enqueue({ ...item, failed: undefined, key: undefined });
    window.dispatchEvent(new Event('hacktrack:reconcile'));
  }
  private sending?: Write;
  private active = false;
  private retry?: ReturnType<typeof setTimeout>;
  private delay = 2000;
  private key: string;
  private url: string;
  private anonKey: string;
  private user: string;
  private team: string;
  private notify: (message: string) => void;
  private changed: (table: Table) => void;

  constructor(url: string, anonKey: string, user: string, team: string,
    notify: (message: string) => void, changed: (table: Table) => void) {
    this.url = url;
    this.anonKey = anonKey;
    this.user = user;
    this.team = team;
    this.notify = notify;
    this.changed = changed;
    this.key = `hacktrack:writes:${url}:${user}:${team}`;
    try {
      const saved: Write[] = JSON.parse(localStorage.getItem(this.key) || '[]');
      this.queue = saved.filter(w => !w.failed);
      this.failed = saved.filter(w => w.failed);

    } catch {
      this.queue = [];
      queueMicrotask(() => notify('Could not read pending changes on this device.'));
    }
    if (native && user && team) this.disk = this.restore();
  }

  private async restore() {
    try {
      const rows = await invoke<string[]>('workspace_writes', { scope: this.key });
      const saved = rows.map(row => JSON.parse(row) as Write);
      this.queue = [...saved.filter(w => !w.failed), ...this.queue];
      this.failed = [...saved.filter(w => w.failed), ...this.failed];
      for (const w of [...this.queue, ...this.failed]) {
        if (w.key) continue;
        w.key = crypto.randomUUID();
        await invoke('workspace_writes', { scope:this.key, key:w.key, payload: JSON.stringify(w) });
      }
      localStorage.removeItem(this.key);
      this.restored = true;
      this.emit();
      if (this.active) window.dispatchEvent(new Event('hacktrack:reconcile'));
    } catch (e) { this.notify('Could not restore pending changes · ' + String(e)); }
  }

  private persist(item: Write, remove = false) {
    this.emit();
    if (native) {
      const key = item.key ??= crypto.randomUUID();
      const payload = remove ? null : JSON.stringify(item);
      this.disk = this.disk.then(async () => {
        await invoke('workspace_writes', {scope:this.key, key, payload});
      }).catch(() => this.notify('Local save failed. Keep HackTrack open until sync completes.'));
      return;
    }
    try {
      const all = [...this.queue, ...this.failed];
      if (all.length) localStorage.setItem(this.key, JSON.stringify(all));
      else localStorage.removeItem(this.key);
    } catch { this.notify('Local storage full. Keep HackTrack open until changes sync.'); }
  }

  start() {
    this.active = true;
    void this.flush();
  }

  stop() {
    this.active = false;
    clearTimeout(this.retry);
    this.retry = undefined;
  }

  enqueue(write: Write) {
    this.changed(write.table);
    const tail = this.queue.at(-1);
    // Keep only the newest unsent state during rapid edits to the same card.
    if (tail && tail !== this.sending && tail.table === write.table &&
        'value' in tail && 'value' in write && tail.value.id === write.value.id) {
      this.queue.pop();
      write.key = tail.key;
      write.previous = tail.previous;
    }
    this.queue.push(write);
    this.persist(write);
    if (!this.retry && this.active) void this.flush();
  }

  hasProjectWrites() {
    return this.queue.some(write => write.table === 'projects' || write.table === 'project_repos');
  }

  overlay<K extends Table>(table: K, rows: RecordsByTable[K][]): RecordsByTable[K][] {
    const pending = table === 'chat_messages' ? [...this.queue, ...this.failed] : this.queue;
    for (const write of pending) {
      if (write.table !== table) continue;
      if ('remove' in write) rows = mergeRow(rows, write.remove);
      else if ('edit' in write) {
        rows = rows.map(row => row.id === write.edit
          ? { ...row, body: write.body, editedAt: write.editedAt } : row);
      } else {
        const current = rows.find(row => row.id === write.value.id);
        const previous = write.previous;
        const patch = previous && current ? Object.fromEntries(Object.entries(write.value)
          .filter(([k,v]) => JSON.stringify(v) !== JSON.stringify(Reflect.get(previous, k)))) : write.value;
        rows = mergeRow(rows, write.value.id, { ...current, ...patch } as RecordsByTable[K]);
      }
    }
    return rows;
  }

  private async send(write: Write) {
    const { url, anonKey, team } = this;
    if ('remove' in write) return deleteCloudRow(url, anonKey, write.table, write.remove);
    if ('edit' in write) return editCloudChatMessage(url, anonKey, write.edit, write.body, write.editedAt);
    switch (write.table) {
      case 'projects': return pushCloudProject(url, anonKey, team, write.value);
      case 'project_repos': return pushCloudRepo(url, anonKey, write.value);
      case 'boards': return pushCloudBoard(url, anonKey, team, write.value);
      case 'tasks': return pushCloudTask(url, anonKey, team, write.value, write.previous);
      case 'bugs': return pushCloudBug(url, anonKey, team, write.value, write.previous);
      case 'feedback_items': return pushCloudFeedback(url, anonKey, team, write.value, write.previous);
      case 'chat_messages': return sendCloudChatMessage(url, anonKey, write.value);
    }
  }

  flush(): Promise<void> {
    if (!this.inflight) this.inflight = this.drain().finally(() => {
      this.inflight = undefined;
      if (this.active && this.queue.length && !this.retry && (!native || this.restored)) void this.flush();
    });
    return this.inflight;
  }

  private async drain() {
    if (native) {
      await this.disk;
      if (!this.restored) return;
    }
    if (!this.active || !this.queue.length) return;
    clearTimeout(this.retry);
    this.retry = undefined;
    try {
      while (this.queue.length && this.active) {
        const session = await getSupabaseClient(this.url, this.anonKey)?.auth.getSession();
        if (!this.active) return;
        if (session?.data.session?.user.id !== this.user) throw new Error('Waiting for sign-in');
        if (native) await this.disk;
        if (!this.active) return;
        const write = this.queue[0];
        this.sending = write;
        try {
          await this.send(write);
        } catch (error) {
          const code = error && typeof error === "object" && 'code' in error ? String(error.code) : '';
          // Constraint and permission failures need correction, not infinite retries.
          if (!/^(22|23|42501)/.test(code)) throw error;
          if (!this.active) return;
          write.failed = error instanceof Error ? error.message : String((error as {message?:string}).message ?? error);
          this.failed.push(write);
          this.notify(`Could not save ${write.table}. ${String(error)}`);
        } finally {
          this.sending = undefined;
        }
        if (!this.active) return;
        this.queue.shift();
        this.changed(write.table);
        this.persist(write, !write.failed);
        if (write.failed || (write.table === 'project_repos' && !this.hasProjectWrites())) {
          window.dispatchEvent(new Event('hacktrack:reconcile'));
        }
        this.delay = 2000;
      }
    } catch (error) {
      if (!this.active) return;
      if (this.delay === 2000) this.notify(`Changes queued for retry. ${String(error)}`);
      this.retry = setTimeout(() => void this.flush(), this.delay);
      this.delay = Math.min(60000, this.delay * 2);
    } finally {
      if (native) await this.disk;
    }
  }
}
