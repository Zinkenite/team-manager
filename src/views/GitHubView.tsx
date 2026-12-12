import { useEffect, useMemo, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  DownloadCloud,
  FolderOpen,
  FolderSearch,
  GitBranch,
  GitCommit,
  Link2,
  RefreshCw,
  RotateCcw,
  UploadCloud,
} from 'lucide-react';
import type { ApprovedRepo, BugReport, GitCommitEntry, GitRepoStatus, StudioTask } from '../types';
import { api } from '../lib/tauri';
import { formatBytes, formatRelativeTime } from '../lib/gitMatch';
import { Modal } from '../components/Modal';
import { SelectDropdown } from '../components/SelectDropdown';
import type { ContextMenuState } from '../components/ContextMenu';

interface GitHubViewProps {
  repos: ApprovedRepo[];
  tasks: StudioTask[];
  bugs: BugReport[];
  selectedRepoUrl: string | null;
  onSelectRepoUrl: (normalizedUrl: string) => void;
  localPath: string | null;
  gitStatus: GitRepoStatus | null;
  commits: GitCommitEntry[];
  loading: boolean;
  error: string | null;
  onLocalPathSet: (normalizedUrl: string, path: string) => Promise<void>;
  onRefresh: (doFetch?: boolean) => Promise<void>;
  onCompleteLinkedItem: (kind: 'task' | 'bug', id: string) => Promise<void>;
  onToast: (msg: string) => void;
  onOpenContextMenu: (menu: ContextMenuState) => void;
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  M: { label: 'M', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  A: { label: 'A', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  D: { label: 'D', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  R: { label: 'R', cls: 'bg-purple-500/15 text-purple-300 border-purple-500/30' },
  '?': { label: '?', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  U: { label: '!', cls: 'bg-rose-500/20 text-rose-200 border-rose-500/50' },
};

const LARGE_FILE_BYTES = 10 * 1024 * 1024; // 10 MB warning threshold

export function GitHubView({
  repos,
  tasks,
  bugs,
  selectedRepoUrl,
  onSelectRepoUrl,
  localPath,
  gitStatus,
  commits,
  loading,
  error,
  onLocalPathSet,
  onRefresh,
  onCompleteLinkedItem,
  onToast,
  onOpenContextMenu,
}: GitHubViewProps) {
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set());
  const [commitSummary, setCommitSummary] = useState('');
  const [commitBody, setCommitBody] = useState('');
  const [linkedRef, setLinkedRef] = useState<string>('none');
  const [autoCompleteLinked, setAutoCompleteLinked] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [expandedCommit, setExpandedCommit] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState<string | null>(null);
  const [pullStashModalOpen, setPullStashModalOpen] = useState(false);

  const activeRepo = useMemo(
    () => repos.find((r) => r.normalizedUrl === selectedRepoUrl) ?? repos[0] ?? null,
    [repos, selectedRepoUrl]
  );

  const linkableOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string; dotColor?: string }> = [
      { value: 'none', label: 'No linked task or bug' },
    ];
    for (const t of tasks.filter((x) => x.status !== 'done').slice(0, 20)) {
      opts.push({ value: `task:${t.id}`, label: `Task: ${t.title}`, dotColor: '#34D399' });
    }
    for (const b of bugs.filter((x) => x.status !== 'fixed' && x.status !== 'closed').slice(0, 20)) {
      opts.push({ value: `bug:${b.id}`, label: `Bug: ${b.title}`, dotColor: '#FB7185' });
    }
    return opts;
  }, [tasks, bugs]);

  // Sync selectedFiles whenever the changed file list updates (auto-check all new/modified files)
  useEffect(() => {
    if (!gitStatus) {
      setSelectedFiles(new Set());
      return;
    }
    setSelectedFiles(new Set(gitStatus.changes.map((c) => c.path)));
  }, [gitStatus]);

  const toggleFile = (path: string) => {
    setSelectedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleLocateFolder = async () => {
    if (!activeRepo) return;
    setActionError(null);
    try {
      const picked = await open({ directory: true, multiple: false, title: 'Locate Local Git Repository' });
      if (!picked || Array.isArray(picked)) return;
      // Verify it's a valid git repo
      const status = await api.gitRepoStatus(picked);
      await onLocalPathSet(activeRepo.normalizedUrl, status.localPath);
      onToast('Linked local repository folder');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCloneRepo = async () => {
    if (!activeRepo) return;
    setActionError(null);
    try {
      const parentDir = await open({
        directory: true,
        multiple: false,
        title: 'Choose Folder to Clone Repository Into',
      });
      if (!parentDir || Array.isArray(parentDir)) return;
      setBusyAction('Cloning repository...');
      const clonedPath = await api.gitCloneRepo(
        activeRepo.rawUrl || activeRepo.normalizedUrl,
        parentDir,
        activeRepo.normalizedUrl
      );
      await onLocalPathSet(activeRepo.normalizedUrl, clonedPath);
      onToast('Repository cloned and connected!');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleFetch = async () => {
    if (!localPath) return;
    setActionError(null);
    setBusyAction('Fetching...');
    try {
      await onRefresh(true);
      onToast('Fetched latest from GitHub');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const runPull = async (stashFirst: boolean) => {
    if (!localPath) return;
    setPullStashModalOpen(false);
    setActionError(null);
    setBusyAction(stashFirst ? 'Stashing & pulling...' : 'Pulling...');
    try {
      const msg = await api.gitPull(localPath, stashFirst);
      await onRefresh(false);
      onToast(msg);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
      await onRefresh(false);
    } finally {
      setBusyAction(null);
    }
  };

  const handlePullClick = () => {
    if (!localPath) return;
    if (gitStatus && gitStatus.changes.length > 0) {
      setPullStashModalOpen(true);
      return;
    }
    void runPull(false);
  };

  const handlePushOnly = async () => {
    if (!localPath) return;
    setActionError(null);
    setBusyAction('Pushing...');
    try {
      const msg = await api.gitPush(localPath);
      await onRefresh(false);
      onToast(msg);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCommit = async (push: boolean) => {
    if (!localPath) return;
    const files = Array.from(selectedFiles);
    const fullMessage = commitBody.trim()
      ? `${commitSummary.trim()}\n\n${commitBody.trim()}`
      : commitSummary.trim();

    if (!fullMessage) {
      setActionError('Enter a short commit message first.');
      return;
    }
    if (files.length === 0) {
      setActionError('Select at least one changed file to commit.');
      return;
    }

    setActionError(null);
    setBusyAction(push ? 'Committing & pushing...' : 'Committing...');
    try {
      const msg = await api.gitCommitAndPush(localPath, files, fullMessage, push);
      if (push && linkedRef !== 'none' && autoCompleteLinked) {
        const [kind, id] = linkedRef.split(':') as ['task' | 'bug', string];
        if (id && (kind === 'task' || kind === 'bug')) {
          await onCompleteLinkedItem(kind, id).catch(() => {});
        }
      }
      setCommitSummary('');
      setCommitBody('');
      setLinkedRef('none');
      await onRefresh(false);
      onToast(msg);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
      await onRefresh(false);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDiscard = async (filePath: string, isUntracked: boolean) => {
    if (!localPath) return;
    setActionError(null);
    setConfirmDiscard(null);
    setBusyAction('Discarding...');
    try {
      await api.gitDiscardFile(localPath, filePath, isUntracked);
      await onRefresh(false);
      onToast(`Discarded changes to ${filePath}`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSwitchBranch = async (branch: string) => {
    if (!localPath || !gitStatus || branch === gitStatus.branch) return;
    setActionError(null);
    setBusyAction(`Switching to ${branch}...`);
    try {
      const msg = await api.gitSwitchBranch(localPath, branch);
      await onRefresh(false);
      onToast(msg);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleAbortMerge = async () => {
    if (!localPath) return;
    setActionError(null);
    setBusyAction('Aborting merge...');
    try {
      const msg = await api.gitAbortMerge(localPath);
      await onRefresh(false);
      onToast(msg);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  // No tracked repos configured in project yet
  if (!activeRepo) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">GitHub</h1>
          <p className="text-xs text-[#779384] mt-0.5">
            Pull team changes and commit &amp; push directly from HackTrack
          </p>
        </div>
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-8 text-center space-y-2">
          <GitBranch className="w-8 h-8 text-[#34D399] mx-auto opacity-80" />
          <div className="text-sm font-medium text-white">No GitHub repository linked yet</div>
          <p className="text-xs text-[#779384] max-w-md mx-auto">
            Add a tracked Git repository in the <strong>Project</strong> tab first, and it will
            appear here for your whole team.
          </p>
        </div>
      </div>
    );
  }

  // Repo exists in project, but not located/cloned on this PC yet
  if (!localPath || !gitStatus) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-white">GitHub</h1>
            <p className="text-xs text-[#779384] mt-0.5">
              Connect your local copy of <span className="font-mono text-[#A7F3D0]">{activeRepo.normalizedUrl}</span>
            </p>
          </div>
          {repos.length > 1 && (
            <SelectDropdown
              value={activeRepo.normalizedUrl}
              options={repos.map((r) => ({
                value: r.normalizedUrl,
                label: r.normalizedUrl.replace(/^github\.com\//i, ''),
              }))}
              onChange={onSelectRepoUrl}
              icon={<GitBranch className="w-3.5 h-3.5 text-[#34D399]" />}
              className="font-mono"
            />
          )}
        </div>

        {(error || actionError) && (
          <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300">
            {actionError || error}
          </div>
        )}

        <div className="rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-8 max-w-xl mx-auto text-center space-y-5">
          <div className="w-11 h-11 rounded-xl bg-[#13251B] border border-[#244032] flex items-center justify-center mx-auto">
            <GitBranch className="w-5 h-5 text-[#34D399]" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-white">Connect Local Repository</h2>
            <p className="text-xs text-[#779384] leading-relaxed">
              HackTrack remembers your folder automatically once you open Godot or Blender, or you
              can link/clone <span className="font-mono text-[#A7F3D0]">{activeRepo.normalizedUrl}</span> right now.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void handleLocateFolder()}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn disabled:opacity-50"
            >
              <FolderSearch className="w-4 h-4" />
              Locate Existing Folder
            </button>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void handleCloneRepo()}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#16251D] hover:bg-[#1F3429] border border-[#284435] text-xs text-[#D4E6DC] font-medium cursor-pointer disabled:opacity-50"
            >
              <DownloadCloud className="w-4 h-4 text-[#34D399]" />
              {busyAction || 'Clone Project Repo'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const allSelected =
    gitStatus.changes.length > 0 && selectedFiles.size === gitStatus.changes.length;
  const isBusy = Boolean(busyAction) || loading;

  return (
    <div className="h-full min-h-[500px] max-w-[1480px] mx-auto w-full flex flex-col gap-3.5">
      {/* Top Sync Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-white">GitHub</h1>
            {repos.length > 1 ? (
              <SelectDropdown
                size="sm"
                value={activeRepo.normalizedUrl}
                options={repos.map((r) => ({
                  value: r.normalizedUrl,
                  label: r.normalizedUrl.replace(/^github\.com\//i, ''),
                }))}
                onChange={onSelectRepoUrl}
                className="font-mono text-[#A7F3D0]"
              />
            ) : (
              <span className="px-2 py-0.5 rounded-md text-[11px] font-mono bg-[#13251B] border border-[#244032] text-[#34D399]">
                {activeRepo.normalizedUrl.replace(/^github\.com\//i, '')}
              </span>
            )}

            {/* Branch switcher */}
            <SelectDropdown
              size="sm"
              disabled={isBusy}
              value={gitStatus.branch}
              options={gitStatus.branches.map((b) => ({ value: b, label: b }))}
              onChange={(val) => void handleSwitchBranch(val)}
              icon={<GitBranch className="w-3 h-3 text-[#34D399]" />}
              className="font-mono"
              menuMinWidth={140}
            />
          </div>

          <div className="flex items-center gap-2 mt-1 text-[11px] text-[#6E8A7B]">
            <button
              type="button"
              onClick={() => void api.openFolderInExplorer(gitStatus.localPath)}
              className="inline-flex items-center gap-1 hover:text-[#A7F3D0] truncate max-w-md cursor-pointer"
              title="Open folder in Explorer"
            >
              <FolderOpen className="w-3 h-3 shrink-0" />
              <span className="truncate font-mono">{gitStatus.localPath}</span>
            </button>
            <span>·</span>
            <button
              type="button"
              onClick={() => void handleLocateFolder()}
              className="hover:text-white cursor-pointer"
            >
              Change folder
            </button>
          </div>
        </div>

        {/* Sync Actions */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleFetch()}
            title="Fetch latest from GitHub"
            className="h-8 flex items-center gap-1.5 px-2.5 rounded-lg bg-[#14201A] hover:bg-[#1D2F25] border border-[#243B2F] text-xs text-[#C8DDD2] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
            {busyAction || 'Fetch'}
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={handlePullClick}
            className={`h-8 flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50 transition-colors ${
              gitStatus.behind > 0
                ? 'bg-[#10B981] hover:bg-[#059669] text-[#05140C] font-semibold pixel-btn'
                : 'bg-[#14201A] hover:bg-[#1D2F25] border border-[#243B2F] text-[#C8DDD2]'
            }`}
          >
            <ArrowDown className="w-3.5 h-3.5" />
            Pull{gitStatus.behind > 0 ? ` (${gitStatus.behind})` : ''}
          </button>

          <button
            type="button"
            disabled={isBusy || gitStatus.ahead === 0}
            onClick={() => void handlePushOnly()}
            className={`h-8 flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40 transition-colors ${
              gitStatus.ahead > 0
                ? 'bg-[#10B981] hover:bg-[#059669] text-[#05140C] font-semibold pixel-btn'
                : 'bg-[#14201A] border border-[#243B2F] text-[#C8DDD2]'
            }`}
          >
            <ArrowUp className="w-3.5 h-3.5" />
            Push{gitStatus.ahead > 0 ? ` (${gitStatus.ahead})` : ''}
          </button>
        </div>
      </div>

      {/* Error / Conflict Banners */}
      {(actionError || error) && (
        <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300 whitespace-pre-wrap">
          {actionError || error}
        </div>
      )}

      {gitStatus.hasConflicts && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/40 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div className="text-xs text-rose-200 space-y-1">
              <div className="font-semibold">
                Merge conflict in {gitStatus.conflictedFiles.length} file
                {gitStatus.conflictedFiles.length === 1 ? '' : 's'}
              </div>
              <div className="font-mono text-[11px] text-rose-300/90">
                {gitStatus.conflictedFiles.join(', ')}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void api.openFolderInExplorer(gitStatus.localPath)}
              className="px-3 py-1.5 rounded-lg bg-[#1A2B22] hover:bg-[#243B2F] text-xs text-white cursor-pointer"
            >
              Open Folder
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleAbortMerge()}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white cursor-pointer"
            >
              Abort Merge
            </button>
          </div>
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Column: Local Changes & Commit & Push */}
        <div className="lg:col-span-5 rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-3.5 flex flex-col gap-3 h-full min-h-0">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-white">Local Changes</h2>
              <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#16251D] text-[#A7F3D0]">
                {gitStatus.changes.length}
              </span>
            </div>
            {gitStatus.changes.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setSelectedFiles(
                    allSelected ? new Set() : new Set(gitStatus.changes.map((c) => c.path))
                  )
                }
                className="text-[11px] text-[#34D399] hover:text-[#6EE7B7] cursor-pointer"
              >
                {allSelected ? 'Select none' : 'Select all'}
              </button>
            )}
          </div>

          {gitStatus.changes.length === 0 ? (
            <div className="rounded-lg bg-[#0A100D] border border-[#18271F] py-8 px-4 text-center space-y-1.5">
              <Check className="w-5 h-5 text-emerald-400 mx-auto" />
              <div className="text-xs font-medium text-white">Working tree is clean</div>
              <div className="text-[11px] text-[#668273]">
                {gitStatus.ahead > 0
                  ? `${gitStatus.ahead} local commit${gitStatus.ahead === 1 ? '' : 's'} ready to push`
                  : 'Edit files in Godot or Blender and they will show up here.'}
              </div>
            </div>
          ) : (
            <div className="space-y-1 flex-1 min-h-0 overflow-y-auto pr-0.5">
              {gitStatus.changes.map((file) => {
                const checked = selectedFiles.has(file.path);
                const badge = STATUS_BADGE[file.status] ?? STATUS_BADGE.M;
                const isLarge = file.sizeBytes >= LARGE_FILE_BYTES;
                const isConfirming = confirmDiscard === file.path;

                return (
                  <div
                    key={file.path}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenContextMenu({
                        x: e.clientX,
                        y: e.clientY,
                        title: file.path.split('/').pop() || file.path,
                        items: [
                          {
                            id: 'toggle',
                            label: checked ? 'Uncheck File' : 'Check File',
                            icon: <Check className="w-3.5 h-3.5" />,
                            onSelect: () => toggleFile(file.path),
                          },
                          {
                            id: 'copy-path',
                            label: 'Copy File Path',
                            icon: <Copy className="w-3.5 h-3.5" />,
                            onSelect: () => {
                              void navigator.clipboard.writeText(file.path);
                              onToast('Copied file path');
                            },
                          },
                          {
                            id: 'open-folder',
                            label: 'Open Repo Folder',
                            icon: <FolderOpen className="w-3.5 h-3.5" />,
                            onSelect: () => void api.openFolderInExplorer(gitStatus.localPath),
                          },
                          {
                            id: 'discard',
                            label: 'Discard Changes',
                            icon: <RotateCcw className="w-3.5 h-3.5" />,
                            danger: true,
                            dividerBefore: true,
                            onSelect: () => setConfirmDiscard(file.path),
                          },
                        ],
                      });
                    }}
                    className="group rounded-lg bg-[#0A100D] hover:bg-[#0F1813] border border-[#1B2C22] px-2.5 py-1.5 flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => toggleFile(file.path)}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <span
                        className={`w-3.5 h-3.5 rounded-[3px] border flex items-center justify-center shrink-0 transition-colors ${
                          checked
                            ? 'bg-[#10B981] border-[#34D399] text-[#05140C]'
                            : 'bg-[#080D0A] border-[#294235] text-transparent'
                        }`}
                      >
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                      </span>
                      <span
                        className={`w-4 h-4 rounded text-[10px] font-mono font-bold border flex items-center justify-center shrink-0 ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      <span className="text-xs font-mono text-[#D4E6DC] truncate" title={file.path}>
                        {file.path}
                      </span>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {file.sizeBytes > 0 && (
                        <span
                          className={`text-[10px] font-mono ${
                            isLarge ? 'text-amber-300 font-semibold' : 'text-[#5D796A]'
                          }`}
                          title={isLarge ? 'Large file (>10 MB)' : undefined}
                        >
                          {formatBytes(file.sizeBytes)}
                        </span>
                      )}

                      {isConfirming ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleDiscard(file.path, file.status === '?')}
                            className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-[10px] text-white cursor-pointer"
                          >
                            Discard
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDiscard(null)}
                            className="px-1.5 py-0.5 rounded bg-[#1A2B22] text-[10px] text-[#B8CFC3] cursor-pointer"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDiscard(file.path)}
                          title="Discard changes to this file"
                          className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-rose-500/15 text-[#6E8A7B] hover:text-rose-300 transition-opacity cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Commit Form */}
          <div className="space-y-2.5 pt-2 border-t border-[#1B2C22]">
            <input
              type="text"
              value={commitSummary}
              onChange={(e) => setCommitSummary(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void handleCommit(true);
                }
              }}
              placeholder="Commit summary (e.g. Updated wizard staff model)"
              className="w-full h-8 rounded-lg ht-input px-3 text-xs text-white placeholder-[#567062]"
            />
            <textarea
              rows={2}
              value={commitBody}
              onChange={(e) => setCommitBody(e.target.value)}
              placeholder="Optional description..."
              className="w-full rounded-lg ht-input px-3 py-2 text-xs text-white placeholder-[#567062] resize-none"
            />
            {linkableOptions.length > 1 && (
              <div className="space-y-1.5">
                <SelectDropdown
                  size="sm"
                  value={linkedRef}
                  options={linkableOptions}
                  onChange={(val) => {
                    setLinkedRef(val);
                    if (val !== 'none' && !commitSummary.trim()) {
                      const opt = linkableOptions.find((o) => o.value === val);
                      if (opt) {
                        const clean = opt.label.replace(/^(Task|Bug):\s*/i, '');
                        setCommitSummary(
                          val.startsWith('bug:') ? `Fix: ${clean}` : clean
                        );
                      }
                    }
                  }}
                  icon={<Link2 className="w-3 h-3" />}
                  className="w-full"
                  menuMinWidth={240}
                />
                {linkedRef !== 'none' && (
                  <button
                    type="button"
                    onClick={() => setAutoCompleteLinked((v) => !v)}
                    className="flex items-center gap-1.5 text-[11px] text-[#9BB5A7] hover:text-white cursor-pointer"
                  >
                    <span
                      className={`w-3.5 h-3.5 rounded-[3px] border flex items-center justify-center shrink-0 transition-colors ${
                        autoCompleteLinked
                          ? 'bg-[#10B981] border-[#34D399] text-[#05140C]'
                          : 'bg-[#080D0A] border-[#294235] text-transparent'
                      }`}
                    >
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    </span>
                    <span>
                      Mark {linkedRef.startsWith('bug:') ? 'Bug as Fixed' : 'Task as Done'} when
                      pushed
                    </span>
                  </button>
                )}
              </div>
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isBusy || selectedFiles.size === 0 || !commitSummary.trim()}
                onClick={() => void handleCommit(true)}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
              >
                <UploadCloud className="w-4 h-4" />
                Commit &amp; Push ({selectedFiles.size})
              </button>
              <button
                type="button"
                disabled={isBusy || selectedFiles.size === 0 || !commitSummary.trim()}
                onClick={() => void handleCommit(false)}
                title="Commit locally without pushing yet"
                className="px-3 py-2 rounded-lg bg-[#16251D] hover:bg-[#1F3429] border border-[#284435] disabled:opacity-40 text-xs text-[#C8DDD2] cursor-pointer"
              >
                Commit
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Team Commit Feed */}
        <div className="lg:col-span-7 rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-3.5 flex flex-col gap-2.5 h-full min-h-0">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <GitCommit className="w-4 h-4 text-[#34D399]" />
              <h2 className="text-sm font-semibold text-white">Commit History</h2>
            </div>
            <span className="text-[11px] text-[#6E8A7B]">
              {commits.length} recent commits
            </span>
          </div>

          {commits.length === 0 ? (
            <div className="text-xs text-[#607C6D] py-8 text-center">No commits yet.</div>
          ) : (
            <div className="space-y-1.5 flex-1 min-h-0 overflow-y-auto pr-0.5">
              {commits.map((c) => {
                const isExpanded = expandedCommit === c.hash;
                return (
                  <div
                    key={c.hash}
                    className="rounded-lg bg-[#0A100D] border border-[#1B2C22] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedCommit(isExpanded ? null : c.hash)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onOpenContextMenu({
                          x: e.clientX,
                          y: e.clientY,
                          title: c.shortHash,
                          items: [
                            {
                              id: 'expand',
                              label: isExpanded ? 'Hide Files' : 'Inspect Changed Files',
                              icon: <ChevronDown className="w-3.5 h-3.5" />,
                              onSelect: () => setExpandedCommit(isExpanded ? null : c.hash),
                            },
                            {
                              id: 'copy-hash',
                              label: `Copy Hash (${c.shortHash})`,
                              icon: <Copy className="w-3.5 h-3.5" />,
                              onSelect: () => {
                                void navigator.clipboard.writeText(c.shortHash);
                                onToast(`Copied ${c.shortHash}`);
                              },
                            },
                          ],
                        });
                      }}
                      className="w-full text-left px-3 py-2 hover:bg-[#0F1813] transition-colors cursor-pointer flex items-start justify-between gap-3"
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        <span className="mt-0.5 text-[#5D796A] shrink-0">
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            {c.isLocalUnpushed && (
                              <span className="px-1.5 py-0.2 rounded text-[9px] font-mono font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                LOCAL
                              </span>
                            )}
                            <span className="text-xs font-medium text-white truncate">
                              {c.subject}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 mt-1 text-[11px] text-[#6E8A7B]">
                            <span className="text-[#9AB5A6]">{c.authorName}</span>
                            <span>·</span>
                            <span>{formatRelativeTime(c.dateIso)}</span>
                            <span>·</span>
                            <span className="font-mono text-[10px] text-[#5D796A]">
                              {c.shortHash}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0 font-mono text-[11px] text-[#7E998B]">
                        {c.filesChanged} {c.filesChanged === 1 ? 'file' : 'files'}
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="px-8 pb-3 pt-1 border-t border-[#16251C] space-y-2 bg-[#080D0A]">
                        {c.body && (
                          <p className="text-xs text-[#9BB5A7] whitespace-pre-wrap">{c.body}</p>
                        )}
                        {c.files.length > 0 && (
                          <div className="space-y-0.5">
                            {c.files.map((f) => (
                              <div key={f} className="text-[11px] font-mono text-[#7C9889] truncate">
                                {f}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Pull with Uncommitted Changes Safety Modal */}
      <Modal
        open={pullStashModalOpen}
        title="You have uncommitted local changes"
        onClose={() => setPullStashModalOpen(false)}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-xs text-[#C4DACF] leading-relaxed">
            You have <strong className="text-white">{gitStatus.changes.length}</strong> uncommitted
            file{gitStatus.changes.length === 1 ? '' : 's'}. Pulling directly could overwrite or
            conflict with your work. HackTrack can safely stash your changes, pull the latest
            commits, and re-apply your changes automatically.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPullStashModalOpen(false)}
              className="px-3.5 py-1.5 rounded-lg bg-[#1A2B22] hover:bg-[#243B2F] text-xs text-[#CFE2D8] cursor-pointer"
            >
              Cancel (Commit First)
            </button>
            <button
              type="button"
              onClick={() => void runPull(true)}
              className="px-3.5 py-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
            >
              Stash, Pull &amp; Re-apply
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
