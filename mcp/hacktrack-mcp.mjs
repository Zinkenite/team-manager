#!/usr/bin/env node
// HackTrack MCP Server (zero-dependency Node.js stdio JSON-RPC 2.0 server)
// Lets Antigravity and other AI editors read/interact with HackTrack tasks, bugs,
// feedback, chat messages, roster, and uploaded studio-media images & audio files.

import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import crypto from 'node:crypto';

const DEFAULT_SUPABASE_URL = 'https://zmuqugndomfamwmiplax.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_FGBrMc4zLyS8z4ni4HyFAA_tK2HYyNT';
const MEDIA_MARKER = '/storage/v1/object/public/studio-media/';

function getDbPath() {
  const localAppData =
    process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(localAppData, 'HackTrack', 'hacktrack.db');
}

function readAuthConfig() {
  const dbPath = getDbPath();
  if (!fs.existsSync(dbPath)) {
    throw new Error(`HackTrack SQLite database not found at ${dbPath}. Sign in to HackTrack first.`);
  }
  const db = new DatabaseSync(dbPath, { open: true, readOnly: true });
  try {
    const rows = db
      .prepare(
        "SELECT key, value FROM app_settings WHERE key IN ('supabase_url','supabase_anon_key','user_id','user_email','user_display_name','team_id','team_name','access_token','refresh_token')"
      )
      .all();
    const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    return {
      url: (map.supabase_url || DEFAULT_SUPABASE_URL).trim().replace(/\/+$/, ''),
      anonKey: (map.supabase_anon_key || DEFAULT_SUPABASE_ANON_KEY).trim(),
      userId: map.user_id || '',
      userEmail: map.user_email || '',
      userDisplayName: map.user_display_name || 'AI Assistant',
      teamId: map.team_id || '',
      teamName: map.team_name || '',
      accessToken: map.access_token || '',
      refreshToken: map.refresh_token || '',
    };
  } finally {
    db.close();
  }
}

function saveRefreshedTokens(accessToken, refreshToken) {
  const dbPath = getDbPath();
  if (!fs.existsSync(dbPath)) return;
  const db = new DatabaseSync(dbPath);
  try {
    const stmt = db.prepare(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    if (accessToken) stmt.run('access_token', accessToken);
    if (refreshToken) stmt.run('refresh_token', refreshToken);
  } finally {
    db.close();
  }
}

async function refreshJwt(cfg) {
  if (!cfg.refreshToken) {
    throw new Error('HackTrack session expired and no refresh token is stored. Sign in to HackTrack.');
  }
  const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: {
      apikey: cfg.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ refresh_token: cfg.refreshToken }),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Failed refreshing HackTrack JWT (${res.status}): ${txt}`);
  }
  const data = await res.json();
  saveRefreshedTokens(data.access_token, data.refresh_token);
  cfg.accessToken = data.access_token;
  if (data.refresh_token) cfg.refreshToken = data.refresh_token;
  return cfg.accessToken;
}

async function supabaseFetch(endpointPath, options = {}) {
  const cfg = readAuthConfig();
  if (!cfg.userId || !cfg.accessToken) {
    throw new Error('Not signed in to HackTrack. Open HackTrack and sign in to a project first.');
  }
  const run = async (token) => {
    const headers = {
      apikey: cfg.anonKey,
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    };
    return fetch(`${cfg.url}${endpointPath}`, {
      ...options,
      headers,
    });
  };
  let res = await run(cfg.accessToken);
  if (res.status === 401 && cfg.refreshToken) {
    const fresh = await refreshJwt(cfg);
    res = await run(fresh);
  }
  return { res, cfg };
}

async function supabaseJson(endpointPath, options = {}) {
  const { res, cfg } = await supabaseFetch(endpointPath, options);
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Supabase error ${res.status} on ${endpointPath}: ${text}`);
  }
  return { data: text ? JSON.parse(text) : null, cfg };
}

function parseAttachmentsFromText(text) {
  const attachments = [];
  if (!text) return attachments;

  const imgRe = /!\[([^\]]*)\]\(([^)]+)\)/g;
  for (const m of text.matchAll(imgRe)) {
    attachments.push({ kind: 'image', name: m[1] || 'image', path: m[2] });
  }
  const audRe = /\[audio:([^\]]*)\]\(([^)]+)\)/g;
  for (const m of text.matchAll(audRe)) {
    attachments.push({ kind: 'audio', name: m[1] || 'audio', path: m[2] });
  }
  const fileRe = /\[file:([^\]]*)\]\(([^)]+)\)/g;
  for (const m of text.matchAll(fileRe)) {
    attachments.push({ kind: 'file', name: m[1] || 'file', path: m[2] });
  }
  return attachments;
}

function parseFolderInfo(body) {
  const match = (body || '').match(/:::folder\[([^\]]+)\]\r?\n([\s\S]*?)\r?\n:::/);
  if (!match) return null;
  return {
    name: match[1].trim(),
    items: parseAttachmentsFromText(match[2]),
  };
}

function normalizeStoragePath(raw) {
  if (!raw) return null;
  if (raw.startsWith('studio-media/')) return raw.slice('studio-media/'.length);
  if (raw.includes(MEDIA_MARKER)) return raw.split(MEDIA_MARKER)[1].split('?')[0];
  return null;
}

const TOOLS = [
  {
    name: 'get_workspace_overview',
    description:
      'Get the active HackTrack team/project, signed-in user, team roster, live presence, and tracked repositories.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_tasks',
    description:
      'List all boards and tasks in the active HackTrack workspace, including linked local file_paths (with labels & notes), comments, and attachments. Excludes tasks marked ai_ignore unless include_ignored is true.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Optional column/status id filter (e.g. todo, in_progress, done)' },
        assignee: { type: 'string', description: 'Optional assignee name filter' },
        priority: { type: 'string', description: 'Optional priority filter (urgent, high, medium, low)' },
        include_ignored: { type: 'boolean', description: 'Set true to include tasks marked AI Ignore (excluded by default)' },
      },
    },
  },
  {
    name: 'create_task',
    description: 'Create a new task in the active HackTrack workspace.',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        status: { type: 'string', description: 'Column id (default: todo)' },
        priority: { type: 'string', enum: ['urgent', 'high', 'medium', 'low'] },
        assignee: { type: 'string', description: 'Teammate display name or All' },
        board_id: { type: 'string', description: 'Optional board UUID (defaults to first board)' },
        file_paths: {
          type: 'array',
          description: 'Optional array of linked file/folder paths ({ path, kind: "file"|"folder", label, notes })',
          items: { type: 'object' },
        },
        ai_ignore: { type: 'boolean', description: 'Optional flag marking this task to be ignored by AI tools' },
      },
    },
  },
  {
    name: 'update_task',
    description: 'Update an existing HackTrack task (status, priority, title, description, assignee, file_paths, ai_ignore).',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Task UUID' },
        title: { type: 'string' },
        description: { type: 'string' },
        status: { type: 'string' },
        priority: { type: 'string', enum: ['urgent', 'high', 'medium', 'low'] },
        assignee: { type: 'string' },
        file_paths: {
          type: 'array',
          description: 'Replace linked file/folder paths ({ id, path, kind: "file"|"folder", label, notes })',
          items: { type: 'object' },
        },
        ai_ignore: { type: 'boolean', description: 'Toggle whether AI tools should ignore this task' },
      },
    },
  },
  {
    name: 'list_bugs',
    description:
      'List bug reports in the active HackTrack workspace, including parsed screenshot/audio attachments from descriptions and comments. Excludes bugs marked ai_ignore unless include_ignored is true.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Optional bug status filter (open, in_progress, fixed, closed)' },
        severity: { type: 'string', description: 'Optional severity filter (critical, high, medium, low)' },
        include_ignored: { type: 'boolean', description: 'Set true to include bugs marked AI Ignore (excluded by default)' },
      },
    },
  },
  {
    name: 'create_bug',
    description: 'Create a new bug report in the active HackTrack workspace.',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] },
        assignee: { type: 'string', description: 'Teammate display name or All' },
        ai_ignore: { type: 'boolean', description: 'Optional flag marking this bug to be ignored by AI tools' },
      },
    },
  },
  {
    name: 'update_bug',
    description: 'Update an existing HackTrack bug report (status, severity, title, description, assignee, ai_ignore).',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Bug UUID' },
        title: { type: 'string' },
        description: { type: 'string' },
        status: { type: 'string', enum: ['open', 'in_progress', 'fixed', 'closed'] },
        severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] },
        assignee: { type: 'string' },
        ai_ignore: { type: 'boolean', description: 'Toggle whether AI tools should ignore this bug' },
      },
    },
  },
  {
    name: 'add_bug_comment',
    description: 'Add a comment to a HackTrack bug report.',
    inputSchema: {
      type: 'object',
      required: ['bug_id', 'body'],
      properties: {
        bug_id: { type: 'string', description: 'Bug UUID' },
        body: { type: 'string', description: 'Comment text' },
      },
    },
  },
  {
    name: 'list_feedback',
    description: 'List feedback items in the active HackTrack workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string' },
        category: { type: 'string' },
      },
    },
  },
  {
    name: 'list_chat_messages',
    description:
      'Read recent messages in HackTrack Chat, including parsed folder names and attached screenshot/audio studio-media paths.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max number of recent messages to return (default 50, max 200)' },
      },
    },
  },
  {
    name: 'send_chat_message',
    description: 'Send a message to the active HackTrack team Chat channel, optionally replying to another message.',
    inputSchema: {
      type: 'object',
      required: ['body'],
      properties: {
        body: { type: 'string' },
        reply_to_id: {
          type: 'string',
          description: 'Optional chat message UUID to reply to',
        },
      },
    },
  },
  {
    name: 'list_attachments',
    description:
      'List all uploaded images/screenshots and audio files from HackTrack Chat, Tasks, and Bug reports with their studio-media paths.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['all', 'image', 'audio', 'file'], description: 'Filter by attachment kind' },
        limit: { type: 'number', description: 'Max attachments to return (default 50)' },
      },
    },
  },
  {
    name: 'download_attachment',
    description:
      'Download a private HackTrack screenshot or audio file (studio-media/...) to a local file so Antigravity or another AI editor can view or use it directly.',
    inputSchema: {
      type: 'object',
      required: ['path'],
      properties: {
        path: { type: 'string', description: 'Attachment path such as studio-media/<teamId>/chat/file.webp' },
        dest_path: { type: 'string', description: 'Optional absolute destination file path' },
      },
    },
  },
];

async function handleToolCall(name, args = {}) {
  switch (name) {
    case 'get_workspace_overview': {
      const cfg = readAuthConfig();
      if (!cfg.teamId) {
        return { signedIn: Boolean(cfg.userId), teamId: null, message: 'No active team selected in HackTrack.' };
      }
      const [rosterRes, presenceRes, projRes] = await Promise.all([
        supabaseJson('/rest/v1/rpc/studio_roster', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ p_team_id: cfg.teamId }),
        }),
        supabaseJson(
          `/rest/v1/live_presence?team_id=eq.${encodeURIComponent(cfg.teamId)}&select=user_id,display_name,state,app_name,project_name,session_started_at,updated_at`
        ),
        supabaseJson(
          `/rest/v1/projects?team_id=eq.${encodeURIComponent(cfg.teamId)}&select=id,name,slug,color,weekly_target_hours,description,project_repos(id,normalized_url,raw_url,label)`
        ),
      ]);
      return {
        teamId: cfg.teamId,
        teamName: cfg.teamName,
        currentUser: {
          userId: cfg.userId,
          displayName: cfg.userDisplayName,
          email: cfg.userEmail,
        },
        roster: rosterRes.data,
        livePresence: presenceRes.data,
        projects: projRes.data,
      };
    }

    case 'list_tasks': {
      const cfg = readAuthConfig();
      const [boardsRes, tasksRes] = await Promise.all([
        supabaseJson(
          `/rest/v1/boards?team_id=eq.${encodeURIComponent(cfg.teamId)}&order=sort_order.asc`
        ),
        supabaseJson(
          `/rest/v1/tasks?team_id=eq.${encodeURIComponent(cfg.teamId)}&order=created_at.desc`
        ),
      ]);
      let tasks = tasksRes.data || [];
      if (args.include_ignored !== true) tasks = tasks.filter((t) => !t.ai_ignore);
      if (args.status) tasks = tasks.filter((t) => String(t.status).toLowerCase() === String(args.status).toLowerCase());
      if (args.assignee) tasks = tasks.filter((t) => String(t.assignee_name).toLowerCase().includes(String(args.assignee).toLowerCase()));
      if (args.priority) tasks = tasks.filter((t) => String(t.priority).toLowerCase() === String(args.priority).toLowerCase());
      return { boards: boardsRes.data, tasks };
    }

    case 'create_task': {
      const cfg = readAuthConfig();
      let boardId = args.board_id || null;
      if (!boardId) {
        const boardsRes = await supabaseJson(
          `/rest/v1/boards?team_id=eq.${encodeURIComponent(cfg.teamId)}&order=sort_order.asc&limit=1`
        );
        boardId = boardsRes.data?.[0]?.id ?? null;
      }
      const normalizeFilePaths = (raw) =>
        Array.isArray(raw)
          ? raw
              .filter((x) => x && typeof x.path === 'string' && x.path.trim())
              .map((x) => ({
                id: x.id || crypto.randomUUID(),
                path: String(x.path).trim(),
                kind: x.kind === 'folder' ? 'folder' : 'file',
                label: String(x.label || x.path).trim(),
                notes: String(x.notes || ''),
              }))
          : [];
      const row = {
        id: crypto.randomUUID(),
        team_id: cfg.teamId,
        board_id: boardId,
        title: String(args.title).trim(),
        description: String(args.description || ''),
        status: String(args.status || 'todo'),
        priority: String(args.priority || 'medium'),
        assignee_name: String(args.assignee || 'All'),
        estimated_hours: 0,
        tracked_seconds: 0,
        subtasks: [],
        attachments: [],
        file_paths: normalizeFilePaths(args.file_paths),
        comments: [],
        ai_ignore: Boolean(args.ai_ignore),
        github_pr_url: '',
        created_by: cfg.userId,
        updated_at: new Date().toISOString(),
      };
      const res = await supabaseJson('/rest/v1/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify(row),
      });
      return res.data?.[0] ?? row;
    }

    case 'update_task': {
      const patch = { updated_at: new Date().toISOString() };
      if (args.title !== undefined) patch.title = String(args.title);
      if (args.description !== undefined) patch.description = String(args.description);
      if (args.status !== undefined) patch.status = String(args.status);
      if (args.priority !== undefined) patch.priority = String(args.priority);
      if (args.assignee !== undefined) patch.assignee_name = String(args.assignee);
      if (args.ai_ignore !== undefined) patch.ai_ignore = Boolean(args.ai_ignore);
      if (args.file_paths !== undefined && Array.isArray(args.file_paths)) {
        patch.file_paths = args.file_paths
          .filter((x) => x && typeof x.path === 'string' && x.path.trim())
          .map((x) => ({
            id: x.id || crypto.randomUUID(),
            path: String(x.path).trim(),
            kind: x.kind === 'folder' ? 'folder' : 'file',
            label: String(x.label || x.path).trim(),
            notes: String(x.notes || ''),
          }));
      }
      const res = await supabaseJson(`/rest/v1/tasks?id=eq.${encodeURIComponent(args.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify(patch),
      });
      return res.data?.[0] ?? { updated: true, id: args.id };
    }

    case 'list_bugs': {
      const cfg = readAuthConfig();
      const bugsRes = await supabaseJson(
        `/rest/v1/bugs?team_id=eq.${encodeURIComponent(cfg.teamId)}&order=created_at.desc`
      );
      let bugs = bugsRes.data || [];
      if (args.include_ignored !== true) bugs = bugs.filter((b) => !b.ai_ignore);
      if (args.status) bugs = bugs.filter((b) => String(b.status).toLowerCase() === String(args.status).toLowerCase());
      if (args.severity) bugs = bugs.filter((b) => String(b.severity).toLowerCase() === String(args.severity).toLowerCase());
      return bugs.map((b) => {
        const desc = String(b.description || b.repro_steps || '');
        const comments = Array.isArray(b.comments_json) ? b.comments_json : [];
        const attachments = [
          ...parseAttachmentsFromText(desc),
          ...comments.flatMap((c) => {
            const list = parseAttachmentsFromText(String(c?.body || ''));
            if (c?.imageUrl) list.push({ kind: 'image', name: 'attachment', path: String(c.imageUrl) });
            return list;
          }),
        ];
        return { ...b, attachments };
      });
    }

    case 'create_bug': {
      const cfg = readAuthConfig();
      const desc = String(args.description || '');
      const row = {
        id: crypto.randomUUID(),
        team_id: cfg.teamId,
        title: String(args.title).trim(),
        severity: String(args.severity || 'medium'),
        status: 'open',
        description: desc,
        repro_steps: desc,
        assignee_name: String(args.assignee || 'All'),
        reporter_name: cfg.userDisplayName,
        comments_json: [],
        ai_ignore: Boolean(args.ai_ignore),
        created_by: cfg.userId,
        updated_at: new Date().toISOString(),
      };
      const res = await supabaseJson('/rest/v1/bugs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify(row),
      });
      return res.data?.[0] ?? row;
    }

    case 'update_bug': {
      const patch = { updated_at: new Date().toISOString() };
      if (args.title !== undefined) patch.title = String(args.title);
      if (args.description !== undefined) {
        patch.description = String(args.description);
        patch.repro_steps = String(args.description);
      }
      if (args.status !== undefined) patch.status = String(args.status);
      if (args.severity !== undefined) patch.severity = String(args.severity);
      if (args.assignee !== undefined) patch.assignee_name = String(args.assignee);
      if (args.ai_ignore !== undefined) patch.ai_ignore = Boolean(args.ai_ignore);
      const res = await supabaseJson(`/rest/v1/bugs?id=eq.${encodeURIComponent(args.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify(patch),
      });
      return res.data?.[0] ?? { updated: true, id: args.id };
    }

    case 'add_bug_comment': {
      const cfg = readAuthConfig();
      const comment = {
        id: crypto.randomUUID(),
        author: cfg.userDisplayName,
        body: String(args.body),
        createdAt: new Date().toISOString(),
      };
      const res = await supabaseJson(`/rest/v1/bugs?id=eq.${encodeURIComponent(args.bug_id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify({
          comments_json: [comment],
          updated_at: new Date().toISOString(),
        }),
      });
      return res.data?.[0] ?? comment;
    }

    case 'list_feedback': {
      const cfg = readAuthConfig();
      const res = await supabaseJson(
        `/rest/v1/feedback_items?team_id=eq.${encodeURIComponent(cfg.teamId)}&order=sort_order.asc`
      );
      let items = res.data || [];
      if (args.status) items = items.filter((f) => String(f.status).toLowerCase() === String(args.status).toLowerCase());
      if (args.category) items = items.filter((f) => String(f.category).toLowerCase() === String(args.category).toLowerCase());
      return items;
    }

    case 'list_chat_messages': {
      const cfg = readAuthConfig();
      const limit = Math.min(200, Math.max(1, Number(args.limit) || 50));
      const res = await supabaseJson(
        `/rest/v1/chat_messages?team_id=eq.${encodeURIComponent(cfg.teamId)}&order=created_at.desc&limit=${limit}`
      );
      const rows = (res.data || []).reverse();
      return rows.map((m) => ({
        ...m,
        folder: parseFolderInfo(m.body),
        attachments: parseAttachmentsFromText(m.body),
      }));
    }

    case 'send_chat_message': {
      const cfg = readAuthConfig();
      const row = {
        id: crypto.randomUUID(),
        team_id: cfg.teamId,
        user_id: cfg.userId,
        author_name: cfg.userDisplayName,
        body: String(args.body),
        created_at: new Date().toISOString(),
      };
      if (args.reply_to_id) {
        const replyId = String(args.reply_to_id).trim();
        const origRes = await supabaseJson(
          `/rest/v1/chat_messages?id=eq.${encodeURIComponent(replyId)}&team_id=eq.${encodeURIComponent(cfg.teamId)}&select=id,author_name,body&limit=1`
        );
        const orig = origRes.data?.[0];
        if (!orig) {
          throw new Error(`Reply target message not found: ${replyId}`);
        }
        const flat = String(orig.body || '')
          .replace(/:::commit\[([^|\]]+)\|([^|\]]+)\|([^\]]+)\]\r?\n([\s\S]*?)\r?\n:::/g, 'Commit $1: $4')
          .replace(/:::folder\[([^\]]+)\][\s\S]*?:::/g, 'Folder: $1')
          .replace(/\[audio:([^\]]*)\]\([^)]+\)/g, 'Audio: $1')
          .replace(/\[file:([^\]]*)\]\([^)]+\)/g, 'File: $1')
          .replace(/!\[[^\]]*\]\([^)]+\)/g, 'Screenshot')
          .replace(/\s+/g, ' ')
          .trim();
        row.reply_to_id = orig.id;
        row.reply_to_author = String(orig.author_name || 'Teammate');
        row.reply_to_preview = !flat ? 'Attachment' : flat.length > 120 ? `${flat.slice(0, 117)}…` : flat;
      }
      const res = await supabaseJson('/rest/v1/chat_messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify(row),
      });
      return res.data?.[0] ?? row;
    }

    case 'list_attachments': {
      const cfg = readAuthConfig();
      const kindFilter = args.kind || 'all';
      const limit = Math.min(200, Math.max(1, Number(args.limit) || 50));
      const [chatRes, bugsRes, tasksRes] = await Promise.all([
        supabaseJson(
          `/rest/v1/chat_messages?team_id=eq.${encodeURIComponent(cfg.teamId)}&order=created_at.desc&limit=100`
        ),
        supabaseJson(
          `/rest/v1/bugs?team_id=eq.${encodeURIComponent(cfg.teamId)}&order=created_at.desc&limit=100`
        ),
        supabaseJson(
          `/rest/v1/tasks?team_id=eq.${encodeURIComponent(cfg.teamId)}&order=created_at.desc&limit=100`
        ),
      ]);

      const found = [];
      for (const m of chatRes.data || []) {
        const folder = parseFolderInfo(m.body);
        for (const att of parseAttachmentsFromText(m.body)) {
          if (kindFilter !== 'all' && att.kind !== kindFilter) continue;
          found.push({
            source: 'chat',
            messageId: m.id,
            author: m.author_name,
            folderName: folder?.name || null,
            createdAt: m.created_at,
            ...att,
          });
        }
      }
      for (const t of tasksRes.data || []) {
        if (t.ai_ignore) continue;
        const taskAtts = Array.isArray(t.attachments) ? t.attachments : [];
        for (const att of taskAtts) {
          const kind = att?.kind === 'audio' ? 'audio' : att?.kind === 'file' ? 'file' : 'image';
          if (kindFilter !== 'all' && kind !== kindFilter) continue;
          if (!att?.src) continue;
          found.push({
            source: 'task',
            taskId: t.id,
            taskTitle: t.title,
            createdAt: att.createdAt || t.created_at,
            kind,
            name: String(att.name || 'attachment'),
            path: String(att.src),
          });
        }
      }
      for (const b of bugsRes.data || []) {
        if (b.ai_ignore) continue;
        const bugAtts = [
          ...parseAttachmentsFromText(b.description || b.repro_steps || ''),
          ...(Array.isArray(b.comments_json) ? b.comments_json : []).flatMap((c) => {
            const list = parseAttachmentsFromText(String(c?.body || ''));
            if (c?.imageUrl) list.push({ kind: 'image', name: 'attachment', path: String(c.imageUrl) });
            return list;
          }),
        ];
        for (const att of bugAtts) {
          if (kindFilter !== 'all' && att.kind !== kindFilter) continue;
          found.push({
            source: 'bug',
            bugId: b.id,
            bugTitle: b.title,
            createdAt: b.created_at,
            ...att,
          });
        }
      }
      return found.slice(0, limit);
    }

    case 'download_attachment': {
      const objectPath = normalizeStoragePath(String(args.path || ''));
      if (!objectPath) {
        throw new Error('Expected a studio-media/... path');
      }
      const { res } = await supabaseFetch(
        `/storage/v1/object/authenticated/studio-media/${objectPath.split('/').map(encodeURIComponent).join('/')}`
      );
      if (!res.ok) {
        const msg = await res.text().catch(() => '');
        throw new Error(`Download failed (${res.status}): ${msg}`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      const contentType = res.headers.get('content-type') || 'application/octet-stream';
      const defaultDir = path.join(os.tmpdir(), 'hacktrack-mcp-media');
      fs.mkdirSync(defaultDir, { recursive: true });
      const fileName = path.basename(objectPath);
      const outPath = args.dest_path ? String(args.dest_path) : path.join(defaultDir, fileName);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, buf);
      return {
        savedPath: outPath,
        bytes: buf.length,
        contentType,
      };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function sendJson(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }

  const { id, method, params } = req;
  if (method === 'notifications/initialized' || id === undefined) {
    return;
  }

  try {
    if (method === 'initialize') {
      sendJson({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'hacktrack', version: '0.10.30' },
        },
      });
    } else if (method === 'ping') {
      sendJson({ jsonrpc: '2.0', id, result: {} });
    } else if (method === 'tools/list') {
      sendJson({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    } else if (method === 'tools/call') {
      const result = await handleToolCall(params?.name, params?.arguments || {});
      sendJson({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        },
      });
    } else {
      sendJson({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
    }
  } catch (err) {
    if (method === 'tools/call') {
      sendJson({
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        },
      });
    } else {
      sendJson({
        jsonrpc: '2.0',
        id,
        error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
      });
    }
  }
});
