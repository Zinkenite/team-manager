import { useEffect, useMemo, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  DownloadCloud,
  ExternalLink,
  FileDiff,
  FolderOpen,
  FolderSearch,
  GitBranch,
  GitCommit,
  RefreshCw,
  RotateCcw,
  Search,
  UploadCloud,
  X,
} from 'lucide-react';
import type { ApprovedRepo, GitCommitEntry, GitFileChange, GitRepoStatus } from '../types';
import { api, isTauriRuntime } from '../lib/tauri';
import { formatBytes, formatRelativeTime } from '../lib/gitMatch';
import { AutoGrowTextarea } from '../components/AutoGrowTextarea';
import { Modal } from '../components/Modal';
import { SelectDropdown } from '../components/SelectDropdown';
import { UserAvatar } from '../components/UserAvatar';
import type { ContextMenuState } from '../components/ContextMenu';

interface GitHubViewProps {
  openProject: () => void;
  repos: ApprovedRepo[];
  selectedRepoUrl: string | null;
  onSelectRepoUrl: (normalizedUrl: string) => void;
  localPath: string | null;
  gitStatus: GitRepoStatus | null;
  commits: GitCommitEntry[];
  loading: boolean;
  error: string | null;
  lastSyncAt?: string | null;
  onLocalPathSet: (normalizedUrl: string, path: string) => Promise<void>;
  onRefresh: (doFetch?: boolean) => Promise<void>;
  onToast: (msg: string) => void;
  onOpenContextMenu: (menu: ContextMenuState) => void;
}

type BusyKind =
  | 'fetch'
  | 'pull'
  | 'push'
  | 'commit'
  | 'branch'
  | 'discard'
  | 'clone'
  | 'abort'
  | null;

type CommitFilter = 'all' | 'incoming' | 'local';

const STATUS_BADGE: Record<string, { label: string; title: string; cls: string }> = {
  M: { label: 'M', title: 'Modified', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  A: { label: 'A', title: 'Added', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  D: { label: 'D', title: 'Deleted', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  R: { label: 'R', title: 'Renamed', cls: 'bg-purple-500/15 text-purple-300 border-purple-500/30' },
  '?': { label: '?', title: 'Untracked', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  U: { label: '!', title: 'Conflict', cls: 'bg-rose-500/20 text-rose-200 border-rose-500/50' },
};

const LARGE_FILE_BYTES = 10 * 1024 * 1024; // 10 MB warning threshold

function splitPath(fullPath: string): { dir: string; name: string } {
  const norm = fullPath.replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/');
  if (idx === -1) return { dir: '', name: norm };
  return { dir: norm.slice(0, idx + 1), name: norm.slice(idx + 1) };
}

function buildGithubCommitUrl(normalizedUrl: string, hash: string): string | null {
  const clean = normalizedUrl.replace(/^https?:\/\//i, '').replace(/\.git$/i, '').trim();
  if (!clean || !clean.includes('/')) return null;
  return `https://${clean}/commit/${encodeURIComponent(hash)}`;
}

function openExternal(url: string) {
  if (isTauriRuntime()) {
    void api.openExternalUrl(url);
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export function GitHubView({
  openProject,
  repos,
  selectedRepoUrl,
  onSelectRepoUrl,
  localPath,
  gitStatus,
  commits,
  loading,
  error,
  lastSyncAt,
  onLocalPathSet,
  onRefresh,
  onToast,
  onOpenContextMenu,
}: GitHubViewProps) {
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(
    () => new Set(gitStatus?.changes.map((c) => c.path) ?? [])
  );
  const knownChangePathsRef = useRef<Set<string>>(
    new Set(gitStatus?.changes.map((c) => c.path) ?? [])
  );
  const prevScopeRef = useRef<string>(`${localPath ?? ''}::${gitStatus?.branch ?? ''}`);
  const [commitSummary, setCommitSummary] = useState('');
  const [commitBody, setCommitBody] = useState('');
  const [busyKind, setBusyKind] = useState<BusyKind>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [expandedCommit, setExpandedCommit] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState<string | null>(null);
  const [pullStashModalOpen, setPullStashModalOpen] = useState(false);

  // History search & filters
  const [commitSearch, setCommitSearch] = useState('');
  const [commitFilter, setCommitFilter] = useState<CommitFilter>('all');

  // File Diff Modal
  const [diffModal, setDiffModal] = useState<{
    filePath: string;
    status: string;
    diff: string | null;
    loading: boolean;
    error: string | null;
  } | null>(null);

  const activeRepo = useMemo(
    () => repos.find((r) => r.normalizedUrl === selectedRepoUrl) ?? repos[0] ?? null,
    [repos, selectedRepoUrl]
  );

  useEffect(() => {
    const scopeKey = `${localPath ?? ''}::${gitStatus?.branch ?? ''}`;
    const current = new Set(gitStatus?.changes.map((c) => c.path) ?? []);
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey;
      knownChangePathsRef.current = current;
      setSelectedFiles(current);
      setCommitFilter('all');
      setExpandedCommit(null);
      return;
    }
    const known = knownChangePathsRef.current;
    setSelectedFiles((previous) => {
      const next = new Set<string>();
      for (const path of current) {
        if (previous.has(path) || !known.has(path)) {
          next.add(path);
        }
      }
      return next;
    });
    knownChangePathsRef.current = current;
  }, [gitStatus, localPath]);

  const incomingCount = useMemo(
    () => commits.filter((c) => c.isRemoteIncoming).length,
    [commits]
  );
  const localUnpushedCount = useMemo(
    () => commits.filter((c) => c.isLocalUnpushed).length,
    [commits]
  );

  // Reset filter to 'all' if the active filter bucket becomes empty (e.g. after pulling/pushing)
  useEffect(() => {
    if (commitFilter === 'incoming' && incomingCount === 0 && (gitStatus?.behind ?? 0) === 0) {
      setCommitFilter('all');
    } else if (commitFilter === 'local' && localUnpushedCount === 0 && (gitStatus?.ahead ?? 0) === 0) {
      setCommitFilter('all');
    }
  }, [commitFilter, incomingCount, localUnpushedCount, gitStatus?.behind, gitStatus?.ahead]);

  const filteredCommits = useMemo(() => {
    const q = commitSearch.trim().toLowerCase();
    return commits.filter((c) => {
      if (commitFilter === 'incoming' && !c.isRemoteIncoming) return false;
      if (commitFilter === 'local' && !c.isLocalUnpushed) return false;
      if (!q) return true;
      return (
        c.subject.toLowerCase().includes(q) ||
        c.authorName.toLowerCase().includes(q) ||
        c.shortHash.toLowerCase().includes(q) ||
        c.files.some((f) => f.toLowerCase().includes(q))
      );
    });
  }, [commits, commitFilter, commitSearch]);

  const toggleFile = (path: string) => {
    setSelectedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleOpenDiff = async (file: GitFileChange) => {
    if (!localPath) return;
    setDiffModal({
      filePath: file.path,
      status: file.status,
      diff: null,
      loading: true,
      error: null,
    });
    try {
      const diff = await api.gitFileDiff(localPath, file.path, file.status === '?');
      setDiffModal((prev) =>
        prev && prev.filePath === file.path ? { ...prev, diff, loading: false } : prev
      );
    } catch (err) {
      setDiffModal((prev) =>
        prev && prev.filePath === file.path
          ? {
              ...prev,
              loading: false,
              error: err instanceof Error ? err.message : String(err),
            }
          : prev
      );
    }
  };

  const handleLocateFolder = async () => {
    if (!activeRepo) return;
    setActionError(null);
    try {
      const picked = await open({ directory: true, multiple: false, title: 'Locate Local Git Repository' });
      if (!picked || Array.isArray(picked)) return;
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
      setBusyKind('clone');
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
      setBusyKind(null);
    }
  };

  const handleFetch = async () => {
    if (!localPath) return;
    setActionError(null);
    setBusyKind('fetch');
    try {
      await onRefresh(true);
      onToast('Fetched latest from GitHub');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKind(null);
    }
  };

  const runPull = async (stashFirst: boolean) => {
    if (!localPath || !gitStatus || gitStatus.behind === 0) return;
    setPullStashModalOpen(false);
    setActionError(null);
    setBusyKind('pull');
    try {
      const msg = await api.gitPull(localPath, stashFirst);
      await onRefresh(false);
      onToast(msg);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
      await onRefresh(false);
    } finally {
      setBusyKind(null);
    }
  };

  const handlePullClick = () => {
    if (!localPath || !gitStatus || gitStatus.behind === 0) return;
    if (gitStatus.changes.length > 0) {
      setPullStashModalOpen(true);
      return;
    }
    void runPull(false);
  };

  const handlePushOnly = async () => {
    if (!localPath || !gitStatus || gitStatus.ahead === 0) return;
    setActionError(null);
    setBusyKind('push');
    try {
      const msg = await api.gitPush(localPath);
      await onRefresh(false);
      onToast(msg);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKind(null);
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
    setBusyKind('commit');
    try {
      const msg = await api.gitCommitAndPush(localPath, files, fullMessage, push);
      setSelectedFiles(new Set());
      if (msg.includes('Push failed')) setActionError(msg);
      setCommitSummary('');
      setCommitBody('');
      await onRefresh(false);
      onToast(msg);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
      await onRefresh(false);
    } finally {
      setBusyKind(null);
    }
  };

  const handleDiscard = async (filePath: string, isUntracked: boolean) => {
    if (!localPath) return;
    setActionError(null);
    setConfirmDiscard(null);
    setBusyKind('discard');
    try {
      await api.gitDiscardFile(localPath, filePath, isUntracked);
      await onRefresh(false);
      onToast(`Discarded changes to ${filePath}`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKind(null);
    }
  };

  const handleSwitchBranch = async (branch: string) => {
    if (!localPath || !gitStatus || branch === gitStatus.branch) return;
    setActionError(null);
    setBusyKind('branch');
    try {
      const msg = await api.gitSwitchBranch(localPath, branch);
      await onRefresh(false);
      onToast(msg);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKind(null);
    }
  };

  const handleAbortMerge = async () => {
    if (!localPath) return;
    setActionError(null);
    setBusyKind('abort');
    try {
      const msg = await api.gitAbortMerge(localPath);
      await onRefresh(false);
      onToast(msg);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKind(null);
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
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-8 text-center space-y-2.5">
          <GitBranch className="w-8 h-8 text-[#34D399] mx-auto opacity-80" />
          <div className="text-sm font-medium text-white">No GitHub repository linked yet</div>
          <p className="text-xs text-[#779384] max-w-md mx-auto">
            Add a tracked Git repository in the <strong>Project</strong> tab first, and it will
            appear here for your whole team.
          </p>
          <button
            type="button"
            onClick={openProject}
            className="mt-1 px-4 py-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
          >
            Open Project Settings
          </button>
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
              disabled={busyKind !== null}
              onClick={() => void handleLocateFolder()}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn disabled:opacity-50"
            >
              <FolderSearch className="w-4 h-4" />
              Locate Existing Folder
            </button>
            <button
              type="button"
              disabled={busyKind !== null}
              onClick={() => void handleCloneRepo()}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#16251D] hover:bg-[#1F3429] border border-[#284435] text-xs text-[#D4E6DC] font-medium cursor-pointer disabled:opacity-50"
            >
              <DownloadCloud className="w-4 h-4 text-[#34D399]" />
              {busyKind === 'clone' ? 'Cloning repository...' : 'Clone Project Repo'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const allSelected =
    gitStatus.changes.length > 0 && selectedFiles.size === gitStatus.changes.length;
  const isBusy = busyKind !== null;
  const canPull = gitStatus.behind > 0;
  const canPush = gitStatus.ahead > 0;
  const isUpToDate = !canPull && !canPush;

  return (
    <div className="h-full min-h-[500px] max-w-[1480px] mx-auto w-full flex flex-col gap-3.5">
      {/* Top Sync Header */}
      <div className="rounded-xl bg-[#0D1612] border border-[#1B2D23] px-4 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0 pixel-surface">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-semibold tracking-tight text-white">GitHub</h1>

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

            {/* Branch Switcher */}
            <SelectDropdown
              size="sm"
              disabled={isBusy}
              value={gitStatus.branch}
              options={gitStatus.branches.map((b) => ({ value: b, label: b }))}
              onChange={(val) => void handleSwitchBranch(val)}
              icon={<GitBranch className="w-3 h-3 text-[#34D399]" />}
              className="font-mono"
              menuMinWidth={150}
            />

            {/* Remote Sync Status Pill */}
            {isUpToDate ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-medium bg-emerald-500/10 border border-emerald-500/25 text-emerald-300">
                <CheckCircle2 className="w-3 h-3" />
                Up to date
              </span>
            ) : (
              <div className="inline-flex items-center gap-1.5">
                {canPull && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-semibold bg-sky-500/15 border border-sky-500/35 text-sky-300">
                    <ArrowDown className="w-3 h-3" />
                    {gitStatus.behind} behind
                  </span>
                )}
                {canPush && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-semibold bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
                    <ArrowUp className="w-3 h-3" />
                    {gitStatus.ahead} ahead
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-[#6E8A7B]">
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
            {lastSyncAt && (
              <>
                <span>·</span>
                <span className="text-[#557162] font-mono">
                  Checked {formatRelativeTime(lastSyncAt)}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Sync Actions */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleFetch()}
            title="Check GitHub for new remote commits"
            className="h-8 flex items-center gap-1.5 px-3 rounded-lg bg-[#14201A] hover:bg-[#1D2F25] border border-[#243B2F] text-xs text-[#C8DDD2] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyKind === 'fetch' || loading ? 'animate-spin' : ''}`} />
            {busyKind === 'fetch' ? 'Fetching...' : 'Fetch'}
          </button>

          <button
            type="button"
            disabled={isBusy || !canPull}
            onClick={handlePullClick}
            title={
              canPull
                ? `Pull ${gitStatus.behind} incoming commit${gitStatus.behind === 1 ? '' : 's'} from GitHub`
                : 'Nothing to pull — branch is up to date'
            }
            className={`h-8 flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${
              canPull
                ? 'bg-sky-500 hover:bg-sky-400 text-[#04141D] font-semibold cursor-pointer shadow-[0_0_16px_rgba(56,189,248,0.22)]'
                : 'bg-[#14201A] border border-[#243B2F] text-[#7D998A]'
            }`}
          >
            <ArrowDown className="w-3.5 h-3.5" />
            {busyKind === 'pull'
              ? 'Pulling...'
              : canPull
                ? `Pull (${gitStatus.behind})`
                : 'Pull'}
          </button>

          <button
            type="button"
            disabled={isBusy || !canPush}
            onClick={() => void handlePushOnly()}
            title={
              canPush
                ? `Push ${gitStatus.ahead} local commit${gitStatus.ahead === 1 ? '' : 's'} to GitHub`
                : 'No local commits to push'
            }
            className={`h-8 flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${
              canPush
                ? 'bg-[#10B981] hover:bg-[#059669] text-[#05140C] font-semibold cursor-pointer pixel-btn'
                : 'bg-[#14201A] border border-[#243B2F] text-[#7D998A]'
            }`}
          >
            <ArrowUp className="w-3.5 h-3.5" />
            {busyKind === 'push'
              ? 'Pushing...'
              : canPush
                ? `Push (${gitStatus.ahead})`
                : 'Push'}
          </button>
        </div>
      </div>

      {/* Error / Conflict Banners */}
      {(actionError || error) && (
        <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300 flex items-start justify-between gap-3 whitespace-pre-wrap shrink-0">
          <span>{actionError || error}</span>
          {actionError && (
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-rose-300/70 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {gitStatus.hasConflicts && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/40 p-4 flex flex-wrap items-center justify-between gap-3 shrink-0">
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
              {busyKind === 'abort' ? 'Aborting...' : 'Abort Merge'}
            </button>
          </div>
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Column: Local Changes & Commit Composer */}
        <div className="lg:col-span-5 rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-3.5 flex flex-col gap-3 h-full min-h-0">
          <div className="flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-white">Local Changes</h2>
              <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#16251D] text-[#A7F3D0]">
                {gitStatus.changes.length}
              </span>
              {gitStatus.changes.length > 0 && (
                <span className="text-[11px] font-mono text-[#6E8A7B]">
                  ({selectedFiles.size} selected)
                </span>
              )}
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
            <div className="flex-1 rounded-lg bg-[#0A100D] border border-[#18271F] p-6 flex flex-col items-center justify-center text-center space-y-2">
              <div className="w-9 h-9 rounded-full bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center">
                <Check className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="text-xs font-medium text-white">Working tree is clean</div>
              <div className="text-[11px] text-[#668273] max-w-[260px]">
                {canPush
                  ? `${gitStatus.ahead} local commit${gitStatus.ahead === 1 ? '' : 's'} ready to push to GitHub.`
                  : 'Edit files in Godot, Blender, or your editor and changes appear here live.'}
              </div>
              {canPush && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handlePushOnly()}
                  className="mt-1 px-3 py-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#05140C] text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer pixel-btn"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                  Push {gitStatus.ahead} Commit{gitStatus.ahead === 1 ? '' : 's'}
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-1 flex-1 min-h-0 overflow-y-auto pr-0.5">
              {gitStatus.changes.map((file) => {
                const checked = selectedFiles.has(file.path);
                const badge = STATUS_BADGE[file.status] ?? STATUS_BADGE.M;
                const isLarge = file.sizeBytes >= LARGE_FILE_BYTES;
                const isConfirming = confirmDiscard === file.path;
                const { dir, name } = splitPath(file.path);

                return (
                  <div
                    key={file.path}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenContextMenu({
                        x: e.clientX,
                        y: e.clientY,
                        title: name,
                        items: [
                          {
                            id: 'view-diff',
                            label: 'View Diff',
                            icon: <FileDiff className="w-3.5 h-3.5" />,
                            onSelect: () => void handleOpenDiff(file),
                          },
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
                            dividerBefore: true,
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
                        title={badge.title}
                        className={`w-4 h-4 rounded text-[10px] font-mono font-bold border flex items-center justify-center shrink-0 ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      <span className="text-xs font-mono truncate" title={file.path}>
                        {dir && <span className="text-[#698576]">{dir}</span>}
                        <span className="text-[#E6F4EC] font-medium">{name}</span>
                      </span>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      {file.sizeBytes > 0 && (
                        <span
                          className={`text-[10px] font-mono mr-0.5 ${
                            isLarge ? 'text-amber-300 font-semibold' : 'text-[#5D796A]'
                          }`}
                          title={isLarge ? 'Large file (>10 MB)' : undefined}
                        >
                          {formatBytes(file.sizeBytes)}
                        </span>
                      )}

                      {!isConfirming && (
                        <button
                          type="button"
                          onClick={() => void handleOpenDiff(file)}
                          title="Inspect file diff"
                          className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-[#192D23] text-[#6E8A7B] hover:text-[#6EE7B7] transition-opacity cursor-pointer"
                        >
                          <FileDiff className="w-3.5 h-3.5" />
                        </button>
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

          {/* Pinned Commit Composer */}
          <div className="space-y-2 pt-2.5 border-t border-[#1B2C22] shrink-0">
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
              placeholder="Commit summary (Ctrl+Enter to commit & push)"
              className="w-full h-8 rounded-lg ht-input px-3 text-xs text-white placeholder-[#567062]"
            />
            <AutoGrowTextarea
              maxHeight={96}
              value={commitBody}
              onChange={(e) => setCommitBody(e.target.value)}
              placeholder="Optional description..."
              className="w-full min-h-[34px] rounded-lg ht-input px-3 pr-9 py-1.5 text-xs text-white placeholder-[#567062] leading-snug"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isBusy || selectedFiles.size === 0 || !commitSummary.trim()}
                onClick={() => void handleCommit(true)}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
              >
                <UploadCloud className="w-4 h-4" />
                {busyKind === 'commit'
                  ? 'Committing...'
                  : `Commit & Push (${selectedFiles.size})`}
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

        {/* Right Column: Live Commit History */}
        <div className="lg:col-span-7 rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-3.5 flex flex-col gap-2.5 h-full min-h-0">
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <GitCommit className="w-4 h-4 text-[#34D399]" />
              <h2 className="text-sm font-semibold text-white">Commit History</h2>
              <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#16251D] text-[#A7F3D0]">
                {filteredCommits.length}
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {(incomingCount > 0 || localUnpushedCount > 0) && (
                <div className="h-7 flex items-center rounded-md bg-[#0A110E] border border-[#1B2D23] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setCommitFilter('all')}
                    className={`h-6 px-2 rounded cursor-pointer transition-colors ${
                      commitFilter === 'all'
                        ? 'bg-[#172A21] text-white font-medium'
                        : 'text-[#779384] hover:text-white'
                    }`}
                  >
                    All
                  </button>
                  {incomingCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setCommitFilter('incoming')}
                      className={`h-6 px-2 rounded cursor-pointer transition-colors ${
                        commitFilter === 'incoming'
                          ? 'bg-sky-500/20 text-sky-300 font-medium'
                          : 'text-[#779384] hover:text-sky-200'
                      }`}
                    >
                      Incoming ({incomingCount})
                    </button>
                  )}
                  {localUnpushedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setCommitFilter('local')}
                      className={`h-6 px-2 rounded cursor-pointer transition-colors ${
                        commitFilter === 'local'
                          ? 'bg-emerald-500/20 text-emerald-300 font-medium'
                          : 'text-[#779384] hover:text-emerald-200'
                      }`}
                    >
                      Unpushed ({localUnpushedCount})
                    </button>
                  )}
                </div>
              )}

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#5D796A] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={commitSearch}
                  onChange={(e) => setCommitSearch(e.target.value)}
                  placeholder="Search commits..."
                  className="h-7 pl-8 pr-2.5 rounded-md ht-input text-[11px] text-white placeholder-[#547061] w-44"
                />
              </div>
            </div>
          </div>

          {gitStatus.behind > 0 && (
            <div className="rounded-lg bg-sky-500/10 border border-sky-500/30 px-3 py-2 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 text-xs text-sky-200">
                <ArrowDown className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span>
                  <strong className="text-white">{gitStatus.behind}</strong> new commit
                  {gitStatus.behind === 1 ? '' : 's'} on{' '}
                  <span className="font-mono text-sky-300">origin/{gitStatus.branch}</span> ready to pull
                </span>
              </div>
              <button
                type="button"
                disabled={isBusy}
                onClick={handlePullClick}
                className="h-6 px-2.5 rounded bg-sky-500 hover:bg-sky-400 text-[#04141D] text-[11px] font-semibold cursor-pointer disabled:opacity-50 shrink-0"
              >
                {busyKind === 'pull' ? 'Pulling...' : 'Pull Now'}
              </button>
            </div>
          )}

          {filteredCommits.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-xs text-[#607C6D] py-8 text-center">
              {commits.length === 0 ? 'No commits recorded on this branch yet.' : 'No commits match your filter.'}
            </div>
          ) : (
            <div className="space-y-1.5 flex-1 min-h-0 overflow-y-auto pr-0.5">
              {filteredCommits.map((c) => {
                const isExpanded = expandedCommit === c.hash;
                const commitUrl = buildGithubCommitUrl(activeRepo.normalizedUrl, c.hash);
                return (
                  <div
                    key={c.hash}
                    className={`rounded-lg border overflow-hidden transition-colors ${
                      c.isRemoteIncoming
                        ? 'bg-[#091319] border-sky-500/25'
                        : 'bg-[#0A100D] border-[#1B2C22]'
                    }`}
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
                            ...(commitUrl && !c.isLocalUnpushed
                              ? [
                                  {
                                    id: 'open-gh',
                                    label: 'Open on GitHub',
                                    icon: <ExternalLink className="w-3.5 h-3.5" />,
                                    dividerBefore: true,
                                    onSelect: () => openExternal(commitUrl),
                                  },
                                ]
                              : []),
                          ],
                        });
                      }}
                      className="w-full text-left px-3 py-2.5 hover:bg-[#0F1813]/80 transition-colors cursor-pointer flex items-start justify-between gap-3"
                    >
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <span className="mt-0.5 text-[#5D796A] shrink-0">
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </span>
                        <UserAvatar name={c.authorName} size="xs" className="mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            {c.isRemoteIncoming && (
                              <span className="px-1.5 py-0.2 rounded text-[9px] font-mono font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/35 shrink-0">
                                INCOMING
                              </span>
                            )}
                            {c.isLocalUnpushed && (
                              <span className="px-1.5 py-0.2 rounded text-[9px] font-mono font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                                LOCAL
                              </span>
                            )}
                            <span className="text-xs font-medium text-white break-words">
                              {c.subject}
                            </span>
                          </div>
                          <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 mt-1 text-[11px] text-[#6E8A7B]">
                            <span className="text-[#A8C3B5]">{c.authorName}</span>
                            <span>·</span>
                            <span>{formatRelativeTime(c.dateIso)}</span>
                            <span>·</span>
                            <span className="font-mono text-[10px] text-[#5D796A]">
                              {c.shortHash}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0 font-mono text-[10.5px] space-y-0.5">
                        <div className="text-[#8CA89A]">
                          {c.filesChanged} {c.filesChanged === 1 ? 'file' : 'files'}
                        </div>
                        {(c.insertions > 0 || c.deletions > 0) && (
                          <div className="flex items-center justify-end gap-1.5 text-[10px]">
                            {c.insertions > 0 && (
                              <span className="text-emerald-400">+{c.insertions}</span>
                            )}
                            {c.deletions > 0 && (
                              <span className="text-rose-400">-{c.deletions}</span>
                            )}
                          </div>
                        )}
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="px-4 sm:px-9 pb-3 pt-2 border-t border-[#16251C] space-y-2.5 bg-[#080D0A]">
                        {c.body && (
                          <p className="text-xs text-[#A9C2B5] whitespace-pre-wrap leading-relaxed">
                            {c.body}
                          </p>
                        )}
                        {c.files.length > 0 && (
                          <div className="space-y-0.5 rounded-md bg-[#060A08] border border-[#15231B] p-2 max-h-44 overflow-y-auto">
                            {c.files.map((f) => {
                              const { dir, name } = splitPath(f);
                              return (
                                <div key={f} className="text-[11px] font-mono truncate">
                                  {dir && <span className="text-[#5C7869]">{dir}</span>}
                                  <span className="text-[#C8E0D3]">{name}</span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard.writeText(c.shortHash);
                              onToast(`Copied ${c.shortHash}`);
                            }}
                            className="h-6 px-2 rounded bg-[#121F18] hover:bg-[#192B22] border border-[#223B2D] text-[10.5px] font-mono text-[#A8C4B5] hover:text-white inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                            Copy {c.shortHash}
                          </button>
                          {commitUrl && !c.isLocalUnpushed && (
                            <button
                              type="button"
                              onClick={() => openExternal(commitUrl)}
                              className="h-6 px-2 rounded bg-[#121F18] hover:bg-[#192B22] border border-[#223B2D] text-[10.5px] text-[#A8C4B5] hover:text-white inline-flex items-center gap-1 cursor-pointer"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Open on GitHub
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* File Diff Preview Modal */}
      <Modal
        open={Boolean(diffModal)}
        title={diffModal ? `Diff · ${diffModal.filePath}` : 'Diff'}
        onClose={() => setDiffModal(null)}
        maxWidthClass="max-w-3xl"
      >
        {diffModal && (
          <div className="space-y-3">
            {diffModal.loading ? (
              <div className="py-10 text-center text-xs font-mono text-[#779384]">
                Loading diff...
              </div>
            ) : diffModal.error ? (
              <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-300">
                {diffModal.error}
              </div>
            ) : (
              <div className="rounded-lg bg-[#070B09] border border-[#1B2C22] max-h-[65vh] overflow-auto font-mono text-[11px] leading-relaxed p-2">
                {(diffModal.diff ?? '').split('\n').map((line, idx) => {
                  let cls = 'text-[#B5CEC1]';
                  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) {
                    cls = 'text-[#648273]';
                  } else if (line.startsWith('@@')) {
                    cls = 'text-sky-300 bg-sky-500/10';
                  } else if (line.startsWith('+')) {
                    cls = 'text-emerald-300 bg-emerald-500/10';
                  } else if (line.startsWith('-')) {
                    cls = 'text-rose-300 bg-rose-500/10';
                  }
                  return (
                    <div key={idx} className={`px-2 whitespace-pre-wrap break-all ${cls}`}>
                      {line || ' '}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </Modal>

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
