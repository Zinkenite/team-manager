import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  ApprovedProject,
  AuthSessionPayload,
  BugReport,
  ChatMessage,
  ChatReaction,
  FeedbackItem,
  LivePresenceMember,
  StudioTask,
  TaskBoard,
  TeamMemberProfile,
  TeamTimeEntry,
  UserProjectMembership,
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

export interface EnsureSessionResult {
  ok: boolean;
  accessToken?: string;
  refreshToken?: string;
  reason?: string;
}

/**
 * Guarantees that the JS Supabase client holds a valid authenticated user session
 * AND that Realtime has the matching JWT before any query or subscription runs.
 * Restores from SQLite tokens if WebView2 localStorage is empty or stale.
 */
export async function ensureSupabaseSession(
  url: string,
  anonKey: string,
  savedAccessToken?: string | null,
  savedRefreshToken?: string | null,
  expectedUser?: string | null
): Promise<EnsureSessionResult> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return { ok: false, reason: 'Supabase is not configured' };

  try {
    const { data } = await client.auth.getSession();
    const existing = !expectedUser || data.session?.user.id === expectedUser ? data.session : null;
    const nowSec = Math.floor(Date.now() / 1000);

    if (existing?.access_token && (!existing.expires_at || existing.expires_at - nowSec > 60)) {
      client.realtime.setAuth(existing.access_token);
      return {
        ok: true,
        accessToken: existing.access_token,
        refreshToken: existing.refresh_token,
      };
    }

    // If localStorage session is expired, try refreshing via supabase-js first
    if (existing?.refresh_token) {
      const refreshed = await client.auth.refreshSession();
      if (refreshed.data.session?.access_token) {
        client.realtime.setAuth(refreshed.data.session.access_token);
        return {
          ok: true,
          accessToken: refreshed.data.session.access_token,
          refreshToken: refreshed.data.session.refresh_token,
        };
      }
    }

    // Otherwise restore from SQLite tokens saved by Tauri
    if (savedAccessToken && savedRefreshToken) {
      const restored = await client.auth.setSession({
        access_token: savedAccessToken,
        refresh_token: savedRefreshToken,
      });
      if (restored.data.session?.access_token && (!expectedUser || restored.data.session.user.id === expectedUser)) {
        client.realtime.setAuth(restored.data.session.access_token);
        return {
          ok: true,
          accessToken: restored.data.session.access_token,
          refreshToken: restored.data.session.refresh_token,
        };
      }
      return {
        ok: false,
        reason: restored.error?.message || 'Session expired — please sign in again.',
      };
    }

    return { ok: false, reason: 'No active session — please sign in again.' };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

// ============================================================================
// Authentication & Project Onboarding RPCs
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
    refreshToken: data.session.refresh_token,
    teamId: (membership?.team_id as string | undefined) ?? null,
    teamName,
  };
}

export async function sendPasswordReset(
  url: string,
  anonKey: string,
  email: string
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) throw new Error('Supabase is not configured.');
  const { error } = await client.auth.resetPasswordForEmail(email.trim());
  if (error) throw new Error(error.message);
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
      refreshToken: data.session.refresh_token,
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

export async function fetchUserProjects(
  url: string,
  anonKey: string,
  userId: string
): Promise<UserProjectMembership[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client || !userId) return [];

  const { data, error } = await client
    .from('team_members')
    .select('team_id, role, teams(name)')
    .eq('user_id', userId)
    .order('joined_at', { ascending: false });

  if (error || !data) throw new Error(error?.message ?? 'Missing cloud response');

  return data
    .filter((row) => Boolean(row.team_id))
    .map((row) => {
      const teamObj = row.teams as { name?: string } | { name?: string }[] | null | undefined;
      const teamName = Array.isArray(teamObj)
        ? teamObj[0]?.name ?? 'Project'
        : teamObj?.name ?? 'Project';
      return {
        teamId: String(row.team_id),
        teamName,
        role: (row.role as 'owner' | 'admin' | 'member') ?? 'member',
      };
    });
}

export async function fetchUserPrimaryProject(
  url: string,
  anonKey: string,
  userId: string
): Promise<{
  teamId: string;
  teamName: string;
  accessToken?: string;
  refreshToken?: string;
} | null> {
  const client = getSupabaseClient(url, anonKey);
  if (!client || !userId) return null;

  const { data: sessData } = await client.auth.getSession();
  const token = sessData.session?.access_token;
  const refreshToken = sessData.session?.refresh_token;

  const projects = await fetchUserProjects(url, anonKey, userId);
  if (projects.length === 0) return null;

  return {
    teamId: projects[0].teamId,
    teamName: projects[0].teamName,
    accessToken: token,
    refreshToken,
  };
}

export async function leaveProject(
  url: string,
  anonKey: string,
  teamId: string
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) throw new Error('Supabase not configured');
  const { error } = await client.rpc('leave_project', { p_team_id: teamId });
  if (error) throw new Error(error.message);
}

export async function deleteCloudTeamProject(
  url: string,
  anonKey: string,
  teamId: string
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) throw new Error('Supabase not configured');
  const { error } = await client.rpc('delete_project', { p_team_id: teamId });
  if (error) throw new Error(error.message);
}

export async function updateCloudProfile(
  url: string,
  anonKey: string,
  userId: string,
  updates: { displayName?: string; gitEmail?: string; gitName?: string }
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client || !userId) return;

  const payload: Record<string, string> = {};
  if (updates.displayName !== undefined) payload.display_name = updates.displayName.trim();
  if (updates.gitEmail !== undefined) payload.git_email = updates.gitEmail.trim();
  if (updates.gitName !== undefined) payload.git_name = updates.gitName.trim();
  if (Object.keys(payload).length === 0) return;

  const { error } = await client.from('profiles').update(payload).eq('id', userId).select('id').single();
  if (error) throw new Error('Profile sync failed · ' + error.message);
  if (updates.displayName !== undefined) {
    const auth = await client.auth.updateUser({ data: { display_name: updates.displayName.trim() } });
    if (auth.error) throw auth.error;
  }
}

export async function updateCloudWeeklyTarget(
  url: string,
  anonKey: string,
  teamId: string,
  userId: string,
  weeklyTargetHours: number
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client || !teamId || !userId) return;
  const {error} = await client
    .from('team_members')
    .update({ weekly_target_hours: weeklyTargetHours })
    .eq('team_id', teamId)
    .eq('user_id', userId).select('team_id').single();
  if (error) throw new Error('Weekly target sync failed · ' + error.message);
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
    .select('user_id, display_name, state, app_name, project_name, session_started_at, updated_at')
    .order('updated_at', { ascending: false });

  if (teamId) {
    query = query.eq('team_id', teamId);
  }

  const { data, error } = await query;
  if (error || !data) throw new Error(error?.message ?? 'Missing cloud response');

  return data.map(toLivePresenceMember);
}

export function toLivePresenceMember(row: Record<string, unknown>): LivePresenceMember {
  return {
    userId: String(row.user_id),
    displayName: String(row.display_name),
    state: String(row.state),
    appName: row.app_name ? String(row.app_name) : null,
    projectName: row.project_name ? String(row.project_name) : null,
    sessionStartedAt: row.session_started_at ? String(row.session_started_at) : null,
    updatedAt: String(row.updated_at),
  };
}

export async function fetchTeamRoster(
  url: string,
  anonKey: string,
  teamId: string | null
): Promise<TeamMemberProfile[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client || !teamId) return [];

  // 1. Primary: SECURITY DEFINER RPC (migration 009) — immune to PostgREST embedded-join quirks
  const rpcRes = await client.rpc('studio_roster', { p_team_id: teamId });
  if (!rpcRes.error && Array.isArray(rpcRes.data) && rpcRes.data.length > 0) {
    return (rpcRes.data as Array<Record<string, unknown>>).map((row) => ({
      userId: String(row.user_id ?? ''),
      displayName: String(row.display_name ?? 'Member'),
      email: String(row.email ?? ''),
      gitEmail: String(row.git_email ?? ''),
      gitName: String(row.git_name ?? ''),
      role: (row.role as 'owner' | 'admin' | 'member') ?? 'member',
      availability:
        (row.availability as 'available' | 'busy' | 'away' | 'offline') ?? 'available',
      weeklyTargetHours: Number(row.weekly_target_hours ?? 20),
    }));
  }

  // 2. Fallback: Direct team_members + profiles embedded select
  let data: Array<Record<string, unknown>> | null = null;
  const first = await client
    .from('team_members')
    .select('user_id, role, weekly_target_hours, profiles(id, display_name, email, availability, git_email, git_name)')
    .eq('team_id', teamId);

  if (!first.error && first.data) {
    data = first.data as Array<Record<string, unknown>>;
  } else {
    const fallback = await client
      .from('team_members')
      .select('user_id, role, weekly_target_hours, profiles(id, display_name, email, availability)')
      .eq('team_id', teamId);
    if (!fallback.error && fallback.data) {
      data = fallback.data as Array<Record<string, unknown>>;
    }
  }

  if (data && data.length > 0) {
    return data.map((row) => {
      const profileRaw = row.profiles as
        | {
            id: string;
            display_name: string;
            email: string;
            availability: string;
            git_email?: string;
            git_name?: string;
          }
        | Array<{
            id: string;
            display_name: string;
            email: string;
            availability: string;
            git_email?: string;
            git_name?: string;
          }>
        | null;
      const p = Array.isArray(profileRaw) ? profileRaw[0] : profileRaw;
      return {
        userId: p?.id ?? String(row.user_id ?? ''),
        displayName: p?.display_name ?? 'Member',
        email: p?.email ?? '',
        gitEmail: p?.git_email ?? '',
        gitName: p?.git_name ?? '',
        role: (row.role as 'owner' | 'admin' | 'member') ?? 'member',
        availability:
          (p?.availability as 'available' | 'busy' | 'away' | 'offline') ?? 'available',
        weeklyTargetHours: Number(row.weekly_target_hours ?? 20),
      };
    });
  }

  // 3. Final 2-step fallback without PostgREST FK join
  const plainMembers = await client
    .from('team_members')
    .select('user_id, role, weekly_target_hours')
    .eq('team_id', teamId);
  if (plainMembers.error || !plainMembers.data || plainMembers.data.length === 0) {
    if (plainMembers.error) throw new Error(plainMembers.error.message);
    return [];
  }

  const userIds = plainMembers.data.map((m) => String(m.user_id)).filter(Boolean);
  const { data: profRows } = await client
    .from('profiles')
    .select('id, display_name, email, availability')
    .in('id', userIds);

  const profMap = new Map(
    (profRows ?? []).map((p) => [String(p.id), p as Record<string, unknown>])
  );

  return plainMembers.data.map((row) => {
    const uid = String(row.user_id ?? '');
    const p = profMap.get(uid);
    return {
      userId: uid,
      displayName: String(p?.display_name ?? 'Member'),
      email: String(p?.email ?? ''),
      gitEmail: '',
      gitName: '',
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

  if (error || !data) throw new Error(error?.message ?? 'Missing cloud response');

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
  const { error } = await client.from('projects').upsert({
    id: project.id,
    team_id: teamId,
    name: project.name,
    slug: project.slug,
    color: project.color,
    weekly_target_hours: project.weeklyTargetHours,
    description: project.description,
  });
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
}

export async function pushCloudRepo(
  url: string,
  anonKey: string,
  repo: { id: string; projectId: string; normalizedUrl: string; rawUrl: string; label: string }
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return;
  const { error } = await client.from('project_repos').upsert({
    id: repo.id,
    project_id: repo.projectId,
    normalized_url: repo.normalizedUrl,
    raw_url: repo.rawUrl,
    label: repo.label,
  }, { onConflict: 'project_id,normalized_url', ignoreDuplicates: true });
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
}

export const DEFAULT_BOARD_COLUMNS = [
  { id: 'ideas', title: 'Ideas', color: '#809A8C' },
  { id: 'todo', title: 'To Do', color: '#38BDF8' },
  { id: 'in_progress', title: 'In Progress', color: '#10B981' },
  { id: 'done', title: 'Done', color: '#34D399' },
];

async function readWorkspaceRows<T>(client:SupabaseClient, table:string, teamId:string, sort:string,
  convert:(row:Record<string,unknown>)=>T):Promise<T[]> {
  const rows:T[] = [];
  for (let offset=0; ; offset+=500) {
    const { data,error } = await client.from(table).select('*').eq('team_id',teamId)
      .order(sort,{ascending:sort==='sort_order'}).order('id').range(offset,offset+499);
    if (error || !data) throw new Error(error?.message ?? 'Missing cloud response');
    rows.push(...data.map(convert));
    if (data.length < 500) return rows;
  }
}

export async function fetchCloudBoards(
  url: string,
  anonKey: string,
  teamId: string
): Promise<TaskBoard[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return [];
  return readWorkspaceRows(client,'boards',teamId,'sort_order',toTaskBoard);
}

export function toTaskBoard(row: Record<string, unknown>): TaskBoard {
  return {
    id: String(row.id),
    name: String(row.name),
    columns: Array.isArray(row.columns) ? row.columns : DEFAULT_BOARD_COLUMNS,
    sortOrder: Number(row.sort_order ?? 0),
    createdAt: String(row.created_at),
  };
}

export async function pushCloudBoard(
  url: string,
  anonKey: string,
  teamId: string,
  board: TaskBoard
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return;
  const { error } = await client.from('boards').upsert({
    id: board.id,
    team_id: teamId,
    name: board.name,
    columns: board.columns,
    sort_order: board.sortOrder,
  });
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
}

export async function fetchCloudTasks(
  url: string,
  anonKey: string,
  teamId: string
): Promise<StudioTask[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return [];
  return readWorkspaceRows(client,'tasks',teamId,'created_at',toStudioTask);
}

export function toStudioTask(row: Record<string, unknown>): StudioTask {
  return {
    id: String(row.id),
    boardId: row.board_id ? String(row.board_id) : null,
    projectId: row.project_id ? String(row.project_id) : null,
    milestoneId: row.milestone_id ? String(row.milestone_id) : null,
    title: String(row.title),
    description: String(row.description ?? ''),
    status: String(row.status ?? 'todo'),
    priority: (row.priority as StudioTask['priority']) ?? 'medium',
    assignee:
      !row.assignee_name || String(row.assignee_name).toLowerCase() === 'unassigned'
        ? 'All'
        : String(row.assignee_name),
    dueDate: row.due_date ? String(row.due_date) : null,
    estimatedHours: Number(row.estimated_hours ?? 0),
    trackedSeconds: Number(row.tracked_seconds ?? 0),
    subtasks: Array.isArray(row.subtasks) ? row.subtasks : [],
    attachments: Array.isArray(row.attachments) ? row.attachments : [],
    filePaths: Array.isArray(row.file_paths) ? row.file_paths : [],
    comments: Array.isArray(row.comments) ? row.comments : [],
    aiIgnore: Boolean(row.ai_ignore),
    githubPrUrl: String(row.github_pr_url ?? ''),
    createdAt: String(row.created_at),
  };
}

// Compare only the fields being edited. Independent edits can commit concurrently.
// Compare the previous server values in the same statement as the update.
async function saveChanges(client: SupabaseClient, table: 'tasks' | 'bugs' | 'feedback_items',
  next: Record<string,unknown>, before?: Record<string,unknown>) {
  if (!before) {
    const { error } = await client.from(table).upsert(next,{onConflict:'id',ignoreDuplicates:true});
    if (error) throw error;
    return;
  }
  const patch = Object.fromEntries(Object.entries(next).filter(([key, value]) =>
    key !== 'id' && key !== 'team_id' && JSON.stringify(value) !== JSON.stringify(before[key])));
  const changes = Object.keys(patch);
  if (!changes.length) return;
  if ('comments_json' in patch) {
    const old = (before.comments_json as BugReport['comments']) ?? [];
    const current = (next.comments_json as BugReport['comments']) ?? [];
    patch.comments_json = [
      ...current.filter((c) => !old.some((p) => p.id === c.id)),
      ...current
        .filter((c) => old.some((p) => p.id === c.id && p.body !== c.body))
        .map((c) => ({
          editComment: c.id,
          body: c.body,
          editedAt: c.editedAt ?? new Date().toISOString(),
        })),
      ...old
        .filter((p) => p.isAttachment && !current.some((c) => c.id === p.id))
        .map((c) => ({ removeAttachment: c.id })),
      ...old
        .filter((p) => !p.isAttachment && !current.some((c) => c.id === p.id))
        .map((c) => ({ removeComment: c.id })),
    ];
  }
  if (table !== 'feedback_items') patch.updated_at = new Date().toISOString();
  let query = client.from(table).update(patch).eq('id', next.id).eq('team_id', next.team_id);
  for (const key of changes) {
    if (key === 'comments_json' || key === 'repro_steps') continue;
    const old = before[key];
    if (key === 'assignee_name' && old === 'All') {
      query = query.or('assignee_name.is.null,assignee_name.eq.All,assignee_name.eq.Unassigned');
    } else if (old === '') {
      query = query.or(key + '.is.null,' + key + '.eq.""');
    } else {
      query = old == null ? query.is(key, null) : query.eq(key, typeof old === 'object' ? JSON.stringify(old) : old);
    }
  }
  const result = await query.select('id');
  if (result.error) throw result.error;
  if (!result.data?.length) {
    const current = await client.from(table).select('*').eq('id',next.id).eq('team_id',next.team_id).maybeSingle();
    if (current.error) throw current.error;
    if (current.data && changes.every(key => JSON.stringify(current.data[key]) === JSON.stringify(patch[key]))) return;
    throw Object.assign(new Error('Edited elsewhere. Copy the draft and review the current version.'), {code:'23000'});
  }
}

export async function pushCloudTask(
  url: string,
  anonKey: string,
  teamId: string,
  task: StudioTask,
  previous?: StudioTask
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return;
  const record = (task: StudioTask): Record<string, unknown> => ({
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
    attachments: task.attachments ?? [],
    file_paths: task.filePaths ?? [],
    comments: task.comments ?? [],
    ai_ignore: Boolean(task.aiIgnore),
    github_pr_url: task.githubPrUrl,
  });
  return saveChanges(client,'tasks',record(task),previous && record(previous));
}

export async function deleteCloudRow(
  url: string,
  anonKey: string,
  table:
    | 'boards'
    | 'tasks'
    | 'bugs'
    | 'feedback_items'
    | 'milestones'
    | 'projects'
    | 'project_repos'
    | 'chat_messages',
  id: string
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return;
  const { error } = await client.from(table).delete().eq('id', id);
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
}

export async function fetchCloudBugs(
  url: string,
  anonKey: string,
  teamId: string
): Promise<BugReport[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return [];
  return readWorkspaceRows(client,'bugs',teamId,'created_at',toBugReport);
}

export function toBugReport(row: Record<string, unknown>): BugReport {
  return {
    id: String(row.id),
    projectId: row.project_id ? String(row.project_id) : null,
    title: String(row.title),
    severity: (row.severity as BugReport['severity']) ?? 'medium',
    status: (row.status as BugReport['status']) ?? 'open',
    description: String(row.description || row.repro_steps || ''),
    assignee:
      !row.assignee_name || String(row.assignee_name).toLowerCase() === 'unassigned'
        ? 'All'
        : String(row.assignee_name),
    reporter: String(row.reporter_name ?? 'Team Member'),
    comments: Array.isArray(row.comments_json) ? row.comments_json : [],
    aiIgnore: Boolean(row.ai_ignore),
    createdAt: String(row.created_at),
  };
}

export async function pushCloudBug(
  url: string,
  anonKey: string,
  teamId: string,
  bug: BugReport,
  previous?: BugReport
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return;
  const record = (bug: BugReport): Record<string, unknown> => ({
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
    ai_ignore: Boolean(bug.aiIgnore),
  });
  return saveChanges(client,'bugs',record(bug),previous && record(previous));
}

export async function fetchCloudFeedback(
  url: string,
  anonKey: string,
  teamId: string
): Promise<FeedbackItem[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return [];
  return readWorkspaceRows(client,'feedback_items',teamId,'sort_order',toFeedbackItem);
}

export function toFeedbackItem(row: Record<string, unknown>): FeedbackItem {
  return {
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
  };
}

export async function pushCloudFeedback(
  url: string,
  anonKey: string,
  teamId: string,
  item: FeedbackItem,
  previous?: FeedbackItem
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return;
  const record = (item: FeedbackItem): Record<string, unknown> => ({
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
  return saveChanges(client,'feedback_items',record(item),previous && record(previous));
}

// ============================================================================
// Team Time Entries (Cloud Sync for Dashboard & Reports)
// ============================================================================

export async function fetchCloudTimeEntries(
  url: string,
  anonKey: string,
  teamId: string,
  from = new Date(Date.now() - 8 * 86400000),
  to = new Date()
): Promise<TeamTimeEntry[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) throw new Error('Cloud unavailable');
  const result: TeamTimeEntry[] = [];
  let cursor: { started_at: string; id: string } | undefined;
  while (true) {
    let query = client.from('time_entries')
      .select('id,user_id,project_id,project_name,repo_identity,app_name,source,started_at,ended_at,duration_seconds,verified,profiles(display_name,email)')
      .eq('team_id', teamId).gte('ended_at',from.toISOString()).lt('started_at',to.toISOString())
      .order('started_at',{ascending:false}).order('id',{ascending:false}).limit(500);
    if (cursor) query = query.or('started_at.lt.' + cursor.started_at + ',and(started_at.eq.' + cursor.started_at + ',id.lt.' + cursor.id + ')');
    const { data,error } = await query;
    if (error || !data) throw new Error(error?.message ?? 'Missing cloud response');
    result.push(...data.map(toTeamTimeEntry));
    if (data.length < 500) break;
    cursor = data[data.length - 1];
  }
  return result;
}

export async function fetchReport(url:string, anonKey:string, teamId:string, from:Date, to:Date) {
  const client = getSupabaseClient(url,anonKey);
  if (!client) throw new Error('Cloud unavailable');
  const entries = await fetchCloudTimeEntries(url,anonKey,teamId,from,to);
  let seconds = 0;
  for (let offset=0; ;offset+=500) {
    const {data,error} = await client.rpc('studio_daily_time',{
      p_team:teamId,p_from:from.toISOString(),p_to:to.toISOString(),p_zone:Intl.DateTimeFormat().resolvedOptions().timeZone
    }).range(offset,offset+499);
    if (error || !data) throw new Error(error?.message ?? 'Missing report totals');
    for (const row of data) seconds += Number(row.seconds);
    if (data.length < 500) break;
  }
  return { entries, seconds };
}

export function toTeamTimeEntry(row: Record<string, unknown>): TeamTimeEntry {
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
}

// ============================================================================
// Team Chat Messages (Realtime)
// ============================================================================

export async function fetchCloudChatMessages(
  url: string,
  anonKey: string,
  teamId: string,
  limit = 200,
  before?: ChatMessage
): Promise<ChatMessage[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client || !teamId) return [];

  if (limit > 1000) {
    const recent = await fetchCloudChatMessages(url, anonKey, teamId, 1000, before);
    if (recent.length < 1000) return recent;
    const older = await fetchCloudChatMessages(url, anonKey, teamId, limit - 1000, recent[0]);
    return [...older, ...recent];
  }
  let query = client
    .from('chat_messages')
    .select('*')
    .eq('team_id', teamId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });
  if (before) {
    const { createdAt, id } = before;
    query = query.or(`created_at.lt.${createdAt},and(created_at.eq.${createdAt},id.lt.${id})`);
  }
  const { data, error } = await query.limit(limit);

  if (error || !data) throw new Error(error?.message ?? 'Missing cloud response');

  return data.reverse().map(toChatMessage);
}

export function toChatMessage(row: Record<string, unknown>): ChatMessage {
  return {
    id: String(row.id),
    teamId: String(row.team_id),
    userId: String(row.user_id),
    authorName: String(row.author_name ?? 'Member'),
    body: String(row.body ?? ''),
    editedAt: row.edited_at ? String(row.edited_at) : null,
    createdAt: String(row.created_at),
    reactions: Array.isArray(row.reactions) ? (row.reactions as ChatReaction[]) : [],
    replyToId: row.reply_to_id ? String(row.reply_to_id) : null,
    replyToAuthor: row.reply_to_author ? String(row.reply_to_author) : null,
    replyToPreview: row.reply_to_preview ? String(row.reply_to_preview) : null,
  };
}

export async function toggleCloudChatReaction(
  url: string,
  anonKey: string,
  messageId: string,
  emoji = '👍'
): Promise<ChatReaction[]> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) throw new Error('Supabase not configured');
  const { data, error } = await client.rpc('toggle_chat_reaction', {
    p_message_id: messageId,
    p_emoji: emoji,
  });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? (data as ChatReaction[]) : [];
}

export async function sendCloudChatMessage(
  url: string,
  anonKey: string,
  msg: ChatMessage
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return;
  const { error } = await client.from('chat_messages').upsert({
    id: msg.id,
    team_id: msg.teamId,
    user_id: msg.userId,
    author_name: msg.authorName,
    body: msg.body,
    created_at: msg.createdAt,
    reply_to_id: msg.replyToId ?? null,
    reply_to_author: msg.replyToAuthor ?? null,
    reply_to_preview: msg.replyToPreview ?? null,
  }, { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
}

export async function editCloudChatMessage(
  url: string,
  anonKey: string,
  id: string,
  body: string,
  editedAt: string
): Promise<void> {
  const client = getSupabaseClient(url, anonKey);
  if (!client) return;
  const { error } = await client
    .from('chat_messages')
    .update({ body, edited_at: editedAt })
    .eq('id', id);
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
}
