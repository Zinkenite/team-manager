import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  ApprovedProject,
  AuthSessionPayload,
  BugReport,
  FeedbackItem,
  GitHubCommitItem,
  GitHubPullRequestItem,
  LivePresenceMember,
  RoadmapMilestone,
  StudioTask,
  TaskBoard,
  TeamMemberProfile,
  TeamTimeEntry,
} from '../types';

let cachedClient: SupabaseClient | null = null;
let cachedKey = '';

// Default HackTrack studio Supabase backend (public publishable key — RLS protects all data)
export const DEFAULT_SUPABASE_URL =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined) ||
  'https://zmuqugndomfamwmiplax.supabase.co';
export const DEFAULT_SUPABASE_ANON_KEY =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ||
  'sb_publishable_FGBrMc4zLyS8z4ni4HyFAA_tK2HYyNT';

export function resolveSupabaseConfig(url: string, anonKey: string) {
  return {
    url: (url || DEFAULT_SUPABASE_URL).trim(),
    anonKey: (anonKey || DEFAULT_SUPABASE_ANON_KEY).trim(),
  };
}

export function getSupabaseClient(url: string, anonKey: string): SupabaseClient | null {
  const cfg = resolveSupabaseConfig(url, anonKey);
  if (!cfg.url || !cfg.anonKey) return null;

  const signature = `${cfg.url}::${cfg.anonKey}`;
  if (cachedClient && cachedKey === signature) {
    return cachedClient;
  }

  cachedClient = createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
    },
  });
  cachedKey = signature;
  return cachedClient;
}

// ============================================================================
// 1-Click Team Invite Token (HT1:<base64url>)
// Encodes Supabase URL + Anon Key + Invite Code + Team Name into ONE pasteable string
// so teammates never have to look up API keys or configure settings manually.
// ============================================================================

export interface DecodedInviteToken {
  supabaseUrl: string;
  supabaseAnonKey: string;
  inviteCode: string;
  teamName: string;
}

export function encodeInviteToken(payload: DecodedInviteToken): string {
  const compact = JSON.stringify({
    u: payload.supabaseUrl.trim(),
    k: payload.supabaseAnonKey.trim(),
    c: payload.inviteCode.trim().toUpperCase(),
    t: payload.teamName.trim(),
  });
  const encoded = btoa(unescape(encodeURIComponent(compact)));
  return `HT1:${encoded}`;
}

export function decodeInviteToken(raw: string): DecodedInviteToken | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('HT1:')) return null;
  try {
    const json = decodeURIComponent(escape(atob(trimmed.slice(4))));
    const parsed = JSON.parse(json) as { u?: string; k?: string; c?: string; t?: string };
    if (!parsed.u || !parsed.k || !parsed.c) return null;
    return {
      supabaseUrl: parsed.u,
      supabaseAnonKey: parsed.k,
      inviteCode: parsed.c.toUpperCase(),
      teamName: parsed.t || 'Studio Team',
    };
  } catch {
    return null;
  }
}

// ============================================================================
// Authentication & Team Onboarding RPCs
// ============================================================================

export async function signInSupabase(
  url: string,
  anonKey: string,
  email: string,
  password: string
): Promise<AuthSessionPayload> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) throw new Error('Configure Supabase URL and Anon Key first.');

  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session || !data.user) {
    throw new Error(error?.message ?? 'Sign-in failed');
  }

  const displayName =
    (data.user.user_metadata?.display_name as string | undefined) ||
    email.split('@')[0] ||
    'Developer';

  const { data: membership } = await client
    .from('team_members')
    .select('team_id, teams(name)')
    .eq('user_id', data.user.id)
    .limit(1)
    .maybeSingle();

  const teamObj = membership?.teams as { name?: string } | { name?: string }[] | null | undefined;
  const teamName = Array.isArray(teamObj) ? teamObj[0]?.name ?? null : teamObj?.name ?? null;

  return {
    userId: data.user.id,
    email: data.user.email ?? email,
    displayName,
    accessToken: data.session.access_token,
    teamId: (membership?.team_id as string | undefined) ?? null,
    teamName,
  };
}

export async function signUpSupabase(
  url: string,
  anonKey: string,
  email: string,
  password: string,
  displayName: string
): Promise<{ session: AuthSessionPayload | null; needsEmailConfirm: boolean }> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) throw new Error('Configure Supabase URL and Anon Key first.');

  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: { data: { display_name: displayName.trim() || email.split('@')[0] } },
  });
  if (error) throw new Error(error.message);

  if (!data.session || !data.user) {
    return { session: null, needsEmailConfirm: true };
  }

  return {
    needsEmailConfirm: false,
    session: {
      userId: data.user.id,
      email: data.user.email ?? email,
      displayName: displayName.trim() || email.split('@')[0],
      accessToken: data.session.access_token,
      teamId: null,
      teamName: null,
    },
  };
}

export interface TeamJoinResult {
  teamId: string;
  teamName: string;
  inviteCode: string;
  role: string;
}

export async function createProjectWithRepos(
  url: string,
  anonKey: string,
  projectName: string,
  repos: Array<{ normalizedUrl: string; rawUrl: string; label: string }>
): Promise<TeamJoinResult & { projectId: string }> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) throw new Error('Supabase is not configured');

  const payload = repos.map((r) => ({
    normalized_url: r.normalizedUrl,
    raw_url: r.rawUrl,
    label: r.label,
  }));

  const { data, error } = await client.rpc('create_project_with_repos', {
    p_project_name: projectName.trim(),
    p_repos: payload,
  });

  if (!error && data) {
    const row = data as {
      team_id: string;
      project_id: string;
      project_name: string;
      invite_code: string;
      role: string;
    };
    return {
      teamId: row.team_id,
      projectId: row.project_id,
      teamName: row.project_name,
      inviteCode: row.invite_code,
      role: row.role,
    };
  }

  // Fallback if 004 migration hasn't been run yet: use create_team_with_owner
  const created = await createTeamWithOwner(url, anonKey, projectName);
  return { ...created, projectId: '' };
}

export async function createTeamWithOwner(
  url: string,
  anonKey: string,
  teamName: string
): Promise<TeamJoinResult> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) throw new Error('Supabase is not configured');

  const { data, error } = await client.rpc('create_team_with_owner', {
    p_team_name: teamName.trim(),
  });
  if (error) throw new Error(error.message);

  const row = data as { team_id: string; team_name: string; invite_code: string; role: string };
  return {
    teamId: row.team_id,
    teamName: row.team_name,
    inviteCode: row.invite_code,
    role: row.role,
  };
}

export async function joinTeamByInviteCode(
  url: string,
  anonKey: string,
  inviteCode: string
): Promise<TeamJoinResult> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) throw new Error('Supabase is not configured');

  const { data, error } = await client.rpc('join_team_by_invite_code', {
    p_invite_code: inviteCode.trim().toUpperCase(),
  });
  if (error) throw new Error(error.message);

  const row = data as { team_id: string; team_name: string; invite_code: string; role: string };
  return {
    teamId: row.team_id,
    teamName: row.team_name,
    inviteCode: row.invite_code,
    role: row.role,
  };
}

export async function fetchUserPrimaryProject(
  url: string,
  anonKey: string,
  userId: string
): Promise<{ teamId: string; teamName: string; accessToken?: string } | null> {
  const client = getSupabaseClient(url, anonKey);
  if (!client || !userId) return null;

  const { data: sessData } = await client.auth.getSession();
  const token = sessData.session?.access_token;

  const { data: membership, error } = await client
    .from('team_members')
    .select('team_id, teams(name)')
    .eq('user_id', userId)
    .order('joined_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !membership?.team_id) return null;

  const teamObj = membership.teams as { name?: string } | { name?: string }[] | null | undefined;
  const teamName = Array.isArray(teamObj)
    ? teamObj[0]?.name ?? 'Project'
    : teamObj?.name ?? 'Project';

  return {
    teamId: String(membership.team_id),
    teamName,
    accessToken: token,
  };
}

export async function fetchTeamInviteCode(
  url: string,
  anonKey: string,
  teamId: string
): Promise<string | null> {
  const client = getSupabaseClient(url, anonKey);
  if (!client || !teamId) return null;
  const { data } = await client
    .from('teams')
    .select('invite_code')
    .eq('id', teamId)
    .maybeSingle();
  return (data?.invite_code as string | undefined) ?? null;
}

export async function regenerateTeamInviteCode(
  url: string,
  anonKey: string,
  teamId: string
): Promise<string> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) throw new Error('Supabase not configured');
  const { data, error } = await client.rpc('regenerate_team_invite_code', {
    p_team_id: teamId,
  });
  if (error) throw new Error(error.message);
  return String(data);
}

export async function kickProjectMember(
  url: string,
  anonKey: string,
  teamId: string,
  targetUserId: string
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) throw new Error('Supabase not configured');
  const { error } = await client.rpc('kick_project_member', {
    p_team_id: teamId,
    p_target_user_id: targetUserId,
  });
  if (error) throw new Error(error.message);
}

export async function deleteOwnAccount(url: string, anonKey: string): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) throw new Error('Supabase not configured');
  const { error } = await client.rpc('delete_own_account');
  if (error) throw new Error(error.message);
  await client.auth.signOut().catch(() => {});
}

// ============================================================================
// Live Team Presence & Roster
// ============================================================================

export async function fetchTeamPresence(
  url: string,
  anonKey: string,
  teamId: string | null
): Promise<LivePresenceMember[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return [];

  let query = client
    .from('live_presence')
    .select('user_id, display_name, state, app_name, project_name, updated_at')
    .order('updated_at', { ascending: false });

  if (teamId) {
    query = query.eq('team_id', teamId);
  }

  const { data, error } = await query;
  if (error || !data) return [];

  return data.map((row) => ({
    userId: String(row.user_id),
    displayName: String(row.display_name),
    state: String(row.state),
    appName: row.app_name ? String(row.app_name) : null,
    projectName: row.project_name ? String(row.project_name) : null,
    updatedAt: String(row.updated_at),
  }));
}

export async function fetchTeamRoster(
  url: string,
  anonKey: string,
  teamId: string | null
): Promise<TeamMemberProfile[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client || !teamId) return [];

  const { data, error } = await client
    .from('team_members')
    .select('role, weekly_target_hours, profiles(id, display_name, email, availability)')
    .eq('team_id', teamId);

  if (error || !data) return [];

  return data.map((row) => {
    const profileRaw = row.profiles as
      | { id: string; display_name: string; email: string; availability: string }
      | { id: string; display_name: string; email: string; availability: string }[]
      | null;
    const p = Array.isArray(profileRaw) ? profileRaw[0] : profileRaw;
    return {
      userId: p?.id ?? '',
      displayName: p?.display_name ?? 'Member',
      email: p?.email ?? '',
      role: (row.role as 'owner' | 'admin' | 'member') ?? 'member',
      availability:
        (p?.availability as 'available' | 'busy' | 'away' | 'offline') ?? 'available',
      weeklyTargetHours: Number(row.weekly_target_hours ?? 20),
    };
  });
}

// ============================================================================
// Real Multi-User Cloud Sync for Projects, Tasks, Bugs, Feedback, Milestones
// ============================================================================

export async function fetchCloudProjects(
  url: string,
  anonKey: string,
  teamId: string
): Promise<ApprovedProject[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return [];

  const { data, error } = await client
    .from('projects')
    .select('id, name, slug, color, weekly_target_hours, description, created_at, project_repos(*)')
    .eq('team_id', teamId)
    .order('created_at', { ascending: false });

  if (error || !data) return [];

  return data.map((p) => {
    const reposRaw = (p.project_repos as Array<Record<string, unknown>> | null) ?? [];
    return {
      id: String(p.id),
      name: String(p.name),
      slug: String(p.slug),
      color: String(p.color || '#10B981'),
      weeklyTargetHours: Number(p.weekly_target_hours ?? 20),
      description: String(p.description ?? ''),
      createdAt: String(p.created_at),
      repos: reposRaw.map((r) => ({
        id: String(r.id),
        projectId: String(r.project_id),
        normalizedUrl: String(r.normalized_url),
        rawUrl: String(r.raw_url),
        rootCommit: r.root_commit ? String(r.root_commit) : null,
        label: String(r.label ?? 'Primary Repo'),
        createdAt: String(r.created_at),
      })),
    };
  });
}

export async function pushCloudProject(
  url: string,
  anonKey: string,
  teamId: string,
  project: ApprovedProject
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return;
  await client.from('projects').upsert({
    id: project.id,
    team_id: teamId,
    name: project.name,
    slug: project.slug,
    color: project.color,
    weekly_target_hours: project.weeklyTargetHours,
    description: project.description,
  });
}

export async function pushCloudRepo(
  url: string,
  anonKey: string,
  repo: { id: string; projectId: string; normalizedUrl: string; rawUrl: string; label: string }
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return;
  await client.from('project_repos').upsert({
    id: repo.id,
    project_id: repo.projectId,
    normalized_url: repo.normalizedUrl,
    raw_url: repo.rawUrl,
    label: repo.label,
  });
}

export const DEFAULT_BOARD_COLUMNS = [
  { id: 'ideas', title: 'Ideas', color: '#809A8C' },
  { id: 'todo', title: 'To Do', color: '#38BDF8' },
  { id: 'in_progress', title: 'In Progress', color: '#10B981' },
  { id: 'done', title: 'Done', color: '#34D399' },
];

export async function fetchCloudBoards(
  url: string,
  anonKey: string,
  teamId: string
): Promise<TaskBoard[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return [];
  const { data, error } = await client
    .from('boards')
    .select('*')
    .eq('team_id', teamId)
    .order('sort_order', { ascending: true });
  if (error || !data) return [];

  return data.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    columns: Array.isArray(row.columns) ? row.columns : DEFAULT_BOARD_COLUMNS,
    sortOrder: Number(row.sort_order ?? 0),
    createdAt: String(row.created_at),
  }));
}

export async function pushCloudBoard(
  url: string,
  anonKey: string,
  teamId: string,
  board: TaskBoard
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return;
  await client.from('boards').upsert({
    id: board.id,
    team_id: teamId,
    name: board.name,
    columns: board.columns,
    sort_order: board.sortOrder,
  });
}

export async function fetchCloudTasks(
  url: string,
  anonKey: string,
  teamId: string
): Promise<StudioTask[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return [];
  const { data, error } = await client
    .from('tasks')
    .select('*')
    .eq('team_id', teamId)
    .order('created_at', { ascending: false });
  if (error || !data) return [];

  return data.map((row) => ({
    id: String(row.id),
    boardId: row.board_id ? String(row.board_id) : null,
    projectId: row.project_id ? String(row.project_id) : null,
    milestoneId: row.milestone_id ? String(row.milestone_id) : null,
    title: String(row.title),
    description: String(row.description ?? ''),
    status: String(row.status ?? 'todo'),
    priority: (row.priority as StudioTask['priority']) ?? 'medium',
    assignee: String(row.assignee_name ?? 'Unassigned'),
    dueDate: row.due_date ? String(row.due_date) : null,
    estimatedHours: Number(row.estimated_hours ?? 0),
    trackedSeconds: Number(row.tracked_seconds ?? 0),
    subtasks: Array.isArray(row.subtasks) ? row.subtasks : [],
    githubPrUrl: String(row.github_pr_url ?? ''),
    createdAt: String(row.created_at),
  }));
}

export async function pushCloudTask(
  url: string,
  anonKey: string,
  teamId: string,
  task: StudioTask
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return;
  await client.from('tasks').upsert({
    id: task.id,
    team_id: teamId,
    board_id: task.boardId || null,
    project_id: task.projectId || null,
    milestone_id: task.milestoneId || null,
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    assignee_name: task.assignee,
    due_date: task.dueDate || null,
    estimated_hours: task.estimatedHours,
    tracked_seconds: task.trackedSeconds,
    subtasks: task.subtasks,
    github_pr_url: task.githubPrUrl,
    updated_at: new Date().toISOString(),
  });
}

export async function deleteCloudRow(
  url: string,
  anonKey: string,
  table: 'boards' | 'tasks' | 'bugs' | 'feedback_items' | 'milestones' | 'projects' | 'project_repos',
  id: string
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return;
  await client.from(table).delete().eq('id', id);
}

export async function fetchCloudBugs(
  url: string,
  anonKey: string,
  teamId: string
): Promise<BugReport[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return [];
  const { data, error } = await client
    .from('bugs')
    .select('*')
    .eq('team_id', teamId)
    .order('created_at', { ascending: false });
  if (error || !data) return [];

  return data.map((row) => ({
    id: String(row.id),
    projectId: row.project_id ? String(row.project_id) : null,
    title: String(row.title),
    severity: (row.severity as BugReport['severity']) ?? 'medium',
    status: (row.status as BugReport['status']) ?? 'open',
    description: String(row.description || row.repro_steps || ''),
    assignee: String(row.assignee_name ?? 'Unassigned'),
    reporter: String(row.reporter_name ?? 'Team Member'),
    comments: Array.isArray(row.comments_json) ? row.comments_json : [],
    createdAt: String(row.created_at),
  }));
}

export async function pushCloudBug(
  url: string,
  anonKey: string,
  teamId: string,
  bug: BugReport
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return;
  await client.from('bugs').upsert({
    id: bug.id,
    team_id: teamId,
    project_id: bug.projectId || null,
    title: bug.title,
    severity: bug.severity,
    status: bug.status,
    description: bug.description,
    repro_steps: bug.description,
    assignee_name: bug.assignee,
    reporter_name: bug.reporter,
    comments_json: bug.comments,
    updated_at: new Date().toISOString(),
  });
}

export async function fetchCloudFeedback(
  url: string,
  anonKey: string,
  teamId: string
): Promise<FeedbackItem[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return [];
  const { data, error } = await client
    .from('feedback_items')
    .select('*')
    .eq('team_id', teamId)
    .order('sort_order', { ascending: true });
  if (error || !data) return [];

  return data.map((row) => ({
    id: String(row.id),
    projectId: row.project_id ? String(row.project_id) : null,
    title: String(row.title),
    body: String(row.body ?? ''),
    category: (row.category as FeedbackItem['category']) ?? 'gameplay',
    status: (row.status as FeedbackItem['status']) ?? 'open',
    sortOrder: Number(row.sort_order ?? 0),
    author: String(row.author_name ?? 'Team Member'),
    convertedTaskId: row.converted_task_id ? String(row.converted_task_id) : null,
    createdAt: String(row.created_at),
  }));
}

export async function pushCloudFeedback(
  url: string,
  anonKey: string,
  teamId: string,
  item: FeedbackItem
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return;
  await client.from('feedback_items').upsert({
    id: item.id,
    team_id: teamId,
    project_id: item.projectId || null,
    title: item.title,
    body: item.body,
    category: item.category,
    status: item.status,
    sort_order: item.sortOrder,
    author_name: item.author,
    converted_task_id: item.convertedTaskId || null,
  });
}

export async function fetchCloudMilestones(
  url: string,
  anonKey: string,
  teamId: string
): Promise<RoadmapMilestone[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return [];
  const { data, error } = await client
    .from('milestones')
    .select('*')
    .eq('team_id', teamId)
    .order('target_date', { ascending: true });
  if (error || !data) return [];

  return data.map((row) => ({
    id: String(row.id),
    projectId: row.project_id ? String(row.project_id) : null,
    title: String(row.title),
    description: String(row.description ?? ''),
    status: (row.status as RoadmapMilestone['status']) ?? 'planned',
    startDate: row.start_date ? String(row.start_date) : null,
    targetDate: row.target_date ? String(row.target_date) : null,
    progress: Number(row.progress ?? 0),
    createdAt: String(row.created_at),
  }));
}

export async function pushCloudMilestone(
  url: string,
  anonKey: string,
  teamId: string,
  ms: RoadmapMilestone
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return;
  await client.from('milestones').upsert({
    id: ms.id,
    team_id: teamId,
    project_id: ms.projectId || null,
    title: ms.title,
    description: ms.description,
    status: ms.status,
    start_date: ms.startDate || null,
    target_date: ms.targetDate || null,
    progress: ms.progress,
  });
}

// ============================================================================
// GitHub Activity Feed
// ============================================================================

export async function fetchGitHubActivity(repoSlug: string): Promise<{
  commits: GitHubCommitItem[];
  pulls: GitHubPullRequestItem[];
}> {
  const cleaned = repoSlug
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');

  if (!cleaned.includes('/')) {
    return { commits: [], pulls: [] };
  }

  const [commitsResp, pullsResp] = await Promise.all([
    fetch(`https://api.github.com/repos/${cleaned}/commits?per_page=8`),
    fetch(`https://api.github.com/repos/${cleaned}/pulls?state=all&per_page=6`),
  ]);

  const commits: GitHubCommitItem[] = commitsResp.ok
    ? ((await commitsResp.json()) as Array<{
        sha: string;
        html_url: string;
        commit: { message: string; author?: { name?: string; date?: string } };
      }>).map((c) => ({
        sha: c.sha.slice(0, 7),
        message: c.commit.message.split('\n')[0],
        author: c.commit.author?.name ?? 'Unknown',
        date: c.commit.author?.date ?? '',
        url: c.html_url,
      }))
    : [];

  const pulls: GitHubPullRequestItem[] = pullsResp.ok
    ? ((await pullsResp.json()) as Array<{
        number: number;
        title: string;
        state: string;
        html_url: string;
        updated_at: string;
        user?: { login?: string };
      }>).map((pr) => ({
        number: pr.number,
        title: pr.title,
        state: pr.state,
        author: pr.user?.login ?? 'Unknown',
        updatedAt: pr.updated_at,
        url: pr.html_url,
      }))
    : [];

  return { commits, pulls };
}

// ============================================================================
// Team Time Entries (Cloud Sync for Dashboard & Reports)
// ============================================================================

export async function fetchCloudTimeEntries(
  url: string,
  anonKey: string,
  teamId: string,
  limit = 1000
): Promise<TeamTimeEntry[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return [];

  const { data, error } = await client
    .from('time_entries')
    .select(
      'id, user_id, project_id, project_name, repo_identity, app_name, source, started_at, ended_at, duration_seconds, verified, profiles(display_name, email)'
    )
    .eq('team_id', teamId)
    .order('started_at', { ascending: false })
    .limit(limit);

  if (error || !data) return [];

  return data.map((row) => {
    const profile = Array.isArray(row.profiles)
      ? (row.profiles[0] as { display_name?: string; email?: string } | undefined)
      : (row.profiles as { display_name?: string; email?: string } | null);
    const userName =
      profile?.display_name ||
      (profile?.email ? profile.email.split('@')[0] : null) ||
      'Teammate';
    return {
      id: String(row.id),
      userId: String(row.user_id),
      userName,
      projectId: row.project_id ? String(row.project_id) : null,
      projectName: String(row.project_name ?? ''),
      appName: String(row.app_name ?? 'manual'),
      source: String(row.source ?? 'automatic'),
      startedAt: String(row.started_at),
      endedAt: String(row.ended_at ?? row.started_at),
      durationSeconds: Number(row.duration_seconds ?? 0),
      verified: Boolean(row.verified),
      repoIdentity: row.repo_identity ? String(row.repo_identity) : null,
    };
  });
}
