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
type Write = {
  [K in Table]: { table: K; value: RecordsByTable[K] }
}[Table] | { table: Table; remove: string }
  | { table: 'chat_messages'; edit: string; body: string; editedAt: string };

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
  private running = false;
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
      this.queue = JSON.parse(localStorage.getItem(this.key) || '[]');
    } catch {
      this.queue = [];
      queueMicrotask(() => notify('Could not read pending changes on this device.'));
    }
  }

  private persist() {
    try {
      if (this.queue.length) localStorage.setItem(this.key, JSON.stringify(this.queue));
      else localStorage.removeItem(this.key);
    } catch {
      this.notify('Local storage full. Keep HackTrack open until changes sync.');
    }
  }

  start() {
    this.active = true;
    void this.flush();
  }

  stop() {
    this.active = false;
    clearTimeout(this.retry);
  }

  enqueue(write: Write) {
    this.changed(write.table);
    const tail = this.queue.at(-1);
    // Keep only the newest unsent state during rapid edits to the same card.
    if (tail && tail !== this.sending && tail.table === write.table &&
        'value' in tail && 'value' in write && tail.value.id === write.value.id) {
      this.queue.pop();
    }
    this.queue.push(write);
    this.persist();
    if (!this.retry) void this.flush();
  }

  hasProjectWrites() {
    return this.queue.some(write => write.table === 'projects' || write.table === 'project_repos');
  }

  overlay<K extends Table>(table: K, rows: RecordsByTable[K][]): RecordsByTable[K][] {
    for (const write of this.queue) {
      if (write.table !== table) continue;
      if ('remove' in write) rows = mergeRow(rows, write.remove);
      else if ('edit' in write) {
        rows = rows.map(row => row.id === write.edit
          ? { ...row, body: write.body, editedAt: write.editedAt } : row);
      } else {
        rows = mergeRow(rows, write.value.id, write.value as RecordsByTable[K]);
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
      case 'tasks': return pushCloudTask(url, anonKey, team, write.value);
      case 'bugs': return pushCloudBug(url, anonKey, team, write.value);
      case 'feedback_items': return pushCloudFeedback(url, anonKey, team, write.value);
      case 'chat_messages': return sendCloudChatMessage(url, anonKey, write.value);
    }
  }

  async flush() {
    if (this.running || !this.active || !this.queue.length) return;
    this.running = true;
    clearTimeout(this.retry);
    this.retry = undefined;
    try {
      while (this.queue.length && this.active) {
        const session = await getSupabaseClient(this.url, this.anonKey)?.auth.getSession();
        if (!this.active) return;
        if (session?.data.session?.user.id !== this.user) throw new Error('Waiting for sign-in');
        const write = this.queue[0];
        this.sending = write;
        try {
          await this.send(write);
        } catch (error) {
          const code = error instanceof Error && 'code' in error ? String(error.code) : '';
          // Constraint and permission failures need correction, not infinite retries.
          if (!/^(22|23|42501)/.test(code)) throw error;
          if (!this.active) return;
          this.notify(`Could not save ${write.table}. ${String(error)}`);
          window.dispatchEvent(new Event('hacktrack:reconcile'));
        } finally {
          this.sending = undefined;
        }
        if (!this.active) return;
        this.queue.shift();
        this.changed(write.table);
        this.persist();
        if (write.table === 'project_repos' && !this.hasProjectWrites()) {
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
      this.running = false;
    }
  }
}
