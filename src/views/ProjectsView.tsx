import { useState } from 'react';
import { CheckCircle2, FolderSearch, GitBranch, Plus, Trash2 } from 'lucide-react';
import type { ApprovedProject } from '../types';
import { InlineEditableText } from '../components/InlineEditableText';
import { api } from '../lib/tauri';

interface ProjectsViewProps {
  projects: ApprovedProject[];
  onCreateProject: (args: {
    name: string;
    color: string;
    weeklyTargetHours: number;
    description: string;
  }) => Promise<void>;
  onRenameProject: (project: ApprovedProject, newName: string) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onAddRepo: (projectId: string, rawUrl: string, label: string) => Promise<string>;
  onRemoveRepo: (repoId: string) => Promise<void>;
}

const PROJECT_COLORS = ['#7C6AF6', '#38BDF8', '#22C55E', '#F59E0B', '#EC4899', '#F97316'];

export function ProjectsView({
  projects,
  onCreateProject,
  onRenameProject,
  onDeleteProject,
  onAddRepo,
  onRemoveRepo,
}: ProjectsViewProps) {
  const [name, setName] = useState('');
  const [color, setColor] = useState(PROJECT_COLORS[0]);
  const [weeklyTargetHours, setWeeklyTargetHours] = useState(25);
  const [repoInputs, setRepoInputs] = useState<Record<string, { url: string; label: string }>>({});
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setFeedbackMsg(null);
    if (!name.trim()) return;
    try {
      await onCreateProject({ name: name.trim(), color, weeklyTargetHours, description: '' });
      setName('');
      setFeedbackMsg('Project created and synced. Bind a Git repository below.');
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleAddRepoUrl = async (projectId: string) => {
    setErrorMsg(null);
    setFeedbackMsg(null);
    const entry = repoInputs[projectId] ?? { url: '', label: 'Primary Repo' };
    if (!entry.url.trim()) return;
    try {
      const norm = await onAddRepo(projectId, entry.url, entry.label || 'Primary Repo');
      setRepoInputs((prev) => ({ ...prev, [projectId]: { url: '', label: 'Primary Repo' } }));
      setFeedbackMsg(`Approved Git identity: ${norm}`);
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleScanLocalRepo = async (projectId: string) => {
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const folder = await api.pickFolder('Select a local Git repository folder');
      if (!folder) return;
      const inspection = await api.inspectLocalGitFolder(folder);
      if (!inspection.rawUrl) {
        setErrorMsg(
          `Found Git repo at ${inspection.repoRoot}, but it has no remote origin URL configured.`
        );
        return;
      }
      const norm = await onAddRepo(projectId, inspection.rawUrl, inspection.suggestedName);
      setFeedbackMsg(
        `Auto-detected & approved "${norm}" from ${inspection.repoRoot} — synced to team.`
      );
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-white">
          Projects &amp; Approved Git Repositories
        </h1>
        <p className="text-xs text-[#858CA3] mt-0.5">
          Projects match by normalized Git remote ID — teammates can clone anywhere on disk. Double-click a project name to rename.
        </p>
      </div>

      {feedbackMsg && (
        <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-4 py-2.5 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedbackMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Slim Inline Quick-Create Project Bar */}
      <form
        onSubmit={handleCreateProject}
        className="rounded-xl bg-[#12151E] border border-[#222636] px-4 py-3 flex flex-wrap items-center gap-3 focus-within:border-[#7C6AF6] transition-colors"
      >
        <Plus className="w-4 h-4 text-[#7C6AF6] shrink-0" />
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New game project name (e.g. Wizard 1v1) — press Enter..."
          className="flex-1 min-w-[200px] bg-transparent text-xs text-white placeholder-[#626980] focus:outline-none"
        />
        <div className="flex items-center gap-1.5">
          {PROJECT_COLORS.map((c) => (
            <button
              type="button"
              key={c}
              onClick={() => setColor(c)}
              className={`w-4 h-4 rounded-full cursor-pointer transition-transform ${
                color === c ? 'scale-120 ring-2 ring-white ring-offset-1 ring-offset-[#12151E]' : ''
              }`}
              style={{ backgroundColor: c }}
            />
          ))}
        </div>
        <div className="flex items-center gap-1.5 text-xs text-[#858CA3]">
          <input
            type="number"
            min={1}
            max={200}
            value={weeklyTargetHours}
            onChange={(e) => setWeeklyTargetHours(Number(e.target.value))}
            className="w-16 rounded bg-[#0D0F16] border border-[#24293B] px-2 py-1 text-xs font-mono text-white"
          />
          <span>h/wk</span>
        </div>
        <button
          type="submit"
          disabled={!name.trim()}
          className="px-3.5 py-1.5 rounded-lg bg-[#7C6AF6] hover:bg-[#6B58EB] disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
        >
          Add Project
        </button>
      </form>

      {/* Project List */}
      <div className="space-y-4">
        {projects.map((proj) => {
          const input = repoInputs[proj.id] ?? { url: '', label: 'Primary Repo' };
          return (
            <div
              key={proj.id}
              className="rounded-xl bg-[#12151E] border border-[#202433] p-5 space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span
                    className="w-3 h-3 rounded-full shrink-0"
                    style={{ backgroundColor: proj.color }}
                  />
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      <InlineEditableText
                        value={proj.name}
                        onSave={(next) => onRenameProject(proj, next)}
                      />
                    </h3>
                    <p className="text-xs text-[#7E859A]">
                      Weekly target: {proj.weeklyTargetHours}h · {proj.repos.length} approved Git repo(s)
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => onDeleteProject(proj.id)}
                  className="p-1.5 rounded-md text-[#6D748B] hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                  title="Delete project"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              {/* Approved Repos */}
              <div className="space-y-2">
                {proj.repos.map((repo) => (
                  <div
                    key={repo.id}
                    className="flex items-center justify-between rounded-lg bg-[#0D0F16] border border-[#1E2231] px-3 py-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <GitBranch className="w-3.5 h-3.5 text-[#7C6AF6] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-mono text-[#E2E6F3] truncate">
                          {repo.normalizedUrl}
                        </div>
                        <div className="text-[11px] text-[#6E758C] truncate">
                          {repo.label} · {repo.rawUrl}
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => onRemoveRepo(repo.id)}
                      className="p-1 text-[#687089] hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}

                {/* Add Repo Controls */}
                <div className="pt-1 flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={input.url}
                    onChange={(e) =>
                      setRepoInputs((prev) => ({
                        ...prev,
                        [proj.id]: { ...input, url: e.target.value },
                      }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleAddRepoUrl(proj.id);
                      }
                    }}
                    placeholder="Paste Git URL (https://github.com/org/repo.git) or scan folder..."
                    className="flex-1 min-w-[240px] rounded-lg bg-[#0D0F16] border border-[#24293B] px-3 py-1.5 text-xs font-mono text-white placeholder-[#565D75] focus:outline-none focus:border-[#7C6AF6]"
                  />
                  <button
                    type="button"
                    onClick={() => handleAddRepoUrl(proj.id)}
                    className="px-3 py-1.5 rounded-lg bg-[#202436] hover:bg-[#2A3048] text-xs font-medium text-white cursor-pointer"
                  >
                    Bind URL
                  </button>
                  <button
                    type="button"
                    onClick={() => handleScanLocalRepo(proj.id)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#7C6AF6]/15 hover:bg-[#7C6AF6]/25 border border-[#7C6AF6]/40 text-xs font-medium text-[#C5BCFF] cursor-pointer"
                  >
                    <FolderSearch className="w-3.5 h-3.5" />
                    Scan Local Folder
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
