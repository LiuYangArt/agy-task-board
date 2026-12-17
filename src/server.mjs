import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import {
  addColumn,
  createDefaultBoard,
  DEFAULT_REL_PATH,
  deleteColumn,
  deleteTask,
  deriveProjectRoot,
  deriveProjectTitle,
  formatBoardSummaryForModel,
  loadBoardFile,
  moveTask,
  renameColumn,
  saveBoardFile,
  sortColumnByPriority,
  toggleSubtask,
  toggleTaskDone,
  upsertTask,
} from './markdown-board.mjs';
import { BoardStateStore } from './store.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const APP_RESOURCE_URI = 'ui://task-board/app.html';
const APP_MIME_TYPE = 'text/html;profile=mcp-app';

const APP_ONLY_META = { ui: { visibility: ['app'] } };
const MODEL_ONLY_META = { ui: { visibility: ['model'] } };

function resolveDataDir() {
  for (let i = 2; i < process.argv.length; i += 1) {
    const arg = process.argv[i];
    if (arg.startsWith('--data-dir=')) {
      const val = arg.slice('--data-dir='.length).trim();
      if (val) return val;
    } else if (arg === '--data-dir' && process.argv[i + 1]) {
      const val = process.argv[i + 1].trim();
      if (val) return val;
    }
  }
  if (process.env.TASK_BOARD_DATA_DIR) {
    return process.env.TASK_BOARD_DATA_DIR;
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'task-board');
}

const DATA_DIR = resolveDataDir();
const store = new BoardStateStore(DATA_DIR);

let htmlCache = { path: '', mtimeMs: 0, text: '' };
function loadAppHtml() {
  const htmlPath = process.env.TASK_BOARD_APP_HTML || path.resolve(__dirname, 'app.html');
  const st = fs.statSync(htmlPath);
  if (htmlCache.path === htmlPath && htmlCache.mtimeMs === st.mtimeMs && htmlCache.text) {
    return htmlCache.text;
  }
  const text = fs.readFileSync(htmlPath, 'utf8');
  htmlCache = { path: htmlPath, mtimeMs: st.mtimeMs, text };
  return text;
}

function makeToolResponse(text, structuredContent, isError = false) {
  const res = {
    content: [{ type: 'text', text: String(text || '') }],
  };
  if (structuredContent !== undefined) {
    res.structuredContent = structuredContent;
  }
  if (isError) {
    res.isError = true;
  }
  return res;
}

function pathKey(p) {
  const norm = path.resolve(String(p || ''));
  return process.platform === 'win32' ? norm.toLowerCase() : norm;
}

function isInsideDir(filePath, dirPath) {
  if (!filePath || !dirPath) return false;
  const rel = path.relative(path.resolve(dirPath), path.resolve(filePath));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

const PLUGIN_ROOT_DIR = path.resolve(__dirname, '..');
const GEMINI_CONFIG_DIR = path.resolve(os.homedir(), '.gemini');

function isInternalPluginPath(dirPath) {
  if (!dirPath) return true;
  const norm = path.resolve(dirPath);
  const key = pathKey(norm);
  if (key === pathKey(PLUGIN_ROOT_DIR) || isInsideDir(norm, PLUGIN_ROOT_DIR)) return true;
  if (key === pathKey(GEMINI_CONFIG_DIR) || isInsideDir(norm, GEMINI_CONFIG_DIR)) return true;
  return false;
}

async function listWorkspaceRoots(server) {
  const roots = [];
  const seen = new Set();
  const addRoot = (dirPath, name = '') => {
    if (!dirPath) return;
    try {
      const norm = path.resolve(dirPath);
      if (isInternalPluginPath(norm)) return;
      if (!fs.existsSync(norm) || !fs.statSync(norm).isDirectory()) return;
      const key = pathKey(norm);
      if (seen.has(key)) return;
      seen.add(key);
      roots.push({
        path: norm,
        name: name || path.basename(norm) || norm,
      });
    } catch {
      // ignore invalid path
    }
  };

  try {
    const caps = server.getClientCapabilities?.();
    if (caps?.roots) {
      const res = await server.listRoots();
      for (const r of Array.isArray(res?.roots) ? res.roots : []) {
        if (!r?.uri || !r.uri.startsWith('file://')) continue;
        try {
          addRoot(fileURLToPath(r.uri), r.name || '');
        } catch {
          // ignore malformed URI
        }
      }
    }
  } catch {
    // roots/list unsupported or timed out
  }

  // Fallback to cwd only if no MCP roots were returned and cwd is a real project directory
  if (roots.length === 0) {
    const cwd = process.cwd();
    const home = os.homedir();
    if (!isInternalPluginPath(cwd) && pathKey(cwd) !== pathKey(home) && path.dirname(cwd) !== cwd) {
      addRoot(cwd);
    }
  }

  return roots;
}

function discoverBoardInWorkspace(workspaceRoot) {
  const preferredRel = store.getWorkspaceRelPath(workspaceRoot);
  if (preferredRel) {
    const preferredAbs = path.resolve(workspaceRoot, preferredRel);
    return {
      boardPath: preferredAbs,
      relPath: preferredRel,
      exists: fs.existsSync(preferredAbs),
    };
  }

  const candidates = [DEFAULT_REL_PATH, '.tasks/TASKS.md', 'TASKS.md', 'Docs/TASKS.md'];
  for (const rel of candidates) {
    const abs = path.resolve(workspaceRoot, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      return { boardPath: abs, relPath: rel, exists: true };
    }
  }

  return {
    boardPath: path.resolve(workspaceRoot, DEFAULT_REL_PATH),
    relPath: DEFAULT_REL_PATH,
    exists: false,
  };
}

function resolveExplicitBoardPath(inputPath, workspaceRoots) {
  const raw = String(inputPath || '').trim();
  if (!raw) return null;

  let resolved;
  if (path.isAbsolute(raw)) {
    resolved = path.resolve(raw);
  } else {
    const base = workspaceRoots[0]?.path || deriveProjectRoot(store.getActiveBoardPath() || process.cwd());
    resolved = path.resolve(base, raw);
  }

  // If it's an existing directory or doesn't look like a markdown file, treat as project directory
  const isDir = fs.existsSync(resolved) && fs.statSync(resolved).isDirectory();
  const looksLikeMd = /\.md$/i.test(resolved);
  if (isDir || !looksLikeMd) {
    const found = discoverBoardInWorkspace(resolved);
    return { boardPath: found.boardPath, workspaceRoot: resolved };
  }

  const matchingRoot = workspaceRoots.find((r) => isInsideDir(resolved, r.path))?.path || deriveProjectRoot(resolved);
  return { boardPath: resolved, workspaceRoot: matchingRoot };
}

async function resolveActiveBoard(server, requestedPath = '') {
  const workspaceRoots = await listWorkspaceRoots(server);

  if (requestedPath) {
    const resolved = resolveExplicitBoardPath(requestedPath, workspaceRoots);
    if (resolved) {
      store.setActiveBoardPath(resolved.boardPath, {
        workspaceRoot: resolved.workspaceRoot,
      });
      return { ...resolved, workspaceRoots };
    }
  }

  const savedActive = store.getActiveBoardPath();
  const validSavedActive = savedActive && !isInternalPluginPath(savedActive) ? savedActive : '';
  if (validSavedActive && workspaceRoots.length > 0) {
    const match = workspaceRoots.find((r) => isInsideDir(validSavedActive, r.path));
    if (match) {
      return { boardPath: validSavedActive, workspaceRoot: match.path, workspaceRoots };
    }
  }

  // Prefer the first workspace that already has a board file; otherwise first workspace's default path
  if (workspaceRoots.length > 0) {
    let firstDiscovered = null;
    for (const r of workspaceRoots) {
      const d = discoverBoardInWorkspace(r.path);
      if (!firstDiscovered) {
        firstDiscovered = { boardPath: d.boardPath, workspaceRoot: r.path };
      }
      if (d.exists) {
        store.setActiveBoardPath(d.boardPath, { workspaceRoot: r.path });
        return { boardPath: d.boardPath, workspaceRoot: r.path, workspaceRoots };
      }
    }
    if (firstDiscovered) {
      store.setActiveBoardPath(firstDiscovered.boardPath, { workspaceRoot: firstDiscovered.workspaceRoot });
      return { ...firstDiscovered, workspaceRoots };
    }
  }

  if (validSavedActive) {
    return {
      boardPath: validSavedActive,
      workspaceRoot: deriveProjectRoot(validSavedActive),
      workspaceRoots,
    };
  }

  const recent = store.getRecentBoards().find((b) => b?.boardPath && !isInternalPluginPath(b.boardPath));
  if (recent?.boardPath) {
    return {
      boardPath: recent.boardPath,
      workspaceRoot: recent.workspaceRoot || deriveProjectRoot(recent.boardPath),
      workspaceRoots,
    };
  }

  return { boardPath: '', workspaceRoot: '', workspaceRoots };
}

function buildBoardChoices(workspaceRoots, activeBoardPath) {
  const choices = [];
  const seen = new Set();

  for (const r of workspaceRoots) {
    const d = discoverBoardInWorkspace(r.path);
    const key = pathKey(d.boardPath);
    if (seen.has(key)) continue;
    seen.add(key);
    choices.push({
      boardPath: d.boardPath,
      workspaceRoot: r.path,
      relPath: d.relPath,
      label: r.name,
      exists: d.exists,
      source: 'workspace',
    });
  }

  for (const rec of store.getRecentBoards()) {
    if (!rec?.boardPath || isInternalPluginPath(rec.boardPath)) continue;
    const key = pathKey(rec.boardPath);
    if (seen.has(key)) continue;
    seen.add(key);
    const exists = fs.existsSync(rec.boardPath);
    const relPath = rec.workspaceRoot
      ? path.relative(rec.workspaceRoot, rec.boardPath).replace(/\\/g, '/')
      : path.basename(rec.boardPath);
    choices.push({
      boardPath: rec.boardPath,
      workspaceRoot: rec.workspaceRoot || deriveProjectRoot(rec.boardPath),
      relPath,
      label: rec.label || deriveProjectTitle(rec.boardPath),
      exists,
      source: 'recent',
    });
  }

  if (activeBoardPath) {
    const key = pathKey(activeBoardPath);
    if (!seen.has(key)) {
      const root = deriveProjectRoot(activeBoardPath);
      choices.unshift({
        boardPath: activeBoardPath,
        workspaceRoot: root,
        relPath: path.relative(root, activeBoardPath).replace(/\\/g, '/'),
        label: deriveProjectTitle(activeBoardPath),
        exists: fs.existsSync(activeBoardPath),
        source: 'active',
      });
    }
  }

  return choices;
}

function buildSnapshot({ boardPath, workspaceRoot, workspaceRoots }) {
  const choices = buildBoardChoices(workspaceRoots, boardPath);
  const uiPrefs = store.getUiPrefs();

  if (!boardPath) {
    return {
      ok: true,
      hasBoardPath: false,
      exists: false,
      boardPath: '',
      workspaceRoot: '',
      relPath: DEFAULT_REL_PATH,
      mtimeMs: 0,
      hash: '',
      board: null,
      choices,
      uiPrefs,
    };
  }

  const loaded = loadBoardFile(boardPath, {
    fallbackTitle: workspaceRoot ? path.basename(workspaceRoot) : deriveProjectTitle(boardPath),
  });
  const relPath = workspaceRoot
    ? path.relative(workspaceRoot, boardPath).replace(/\\/g, '/')
    : path.basename(boardPath);

  return {
    ok: true,
    hasBoardPath: true,
    exists: loaded.exists,
    boardPath,
    workspaceRoot: workspaceRoot || deriveProjectRoot(boardPath),
    relPath,
    mtimeMs: loaded.mtimeMs,
    hash: loaded.hash,
    board: loaded.board,
    choices,
    uiPrefs,
  };
}

function resolveLinkTarget(boardPath, workspaceRoot, target) {
  const raw = String(target || '').trim();
  if (!raw) return { ok: false, error: 'Empty link target' };
  if (/^https?:\/\//i.test(raw)) {
    return { ok: true, kind: 'url', target: raw };
  }
  const cleanTarget = raw.split('#')[0].split('?')[0];
  if (!cleanTarget) return { ok: false, error: 'Invalid link target' };

  const candidates = [];
  if (path.isAbsolute(cleanTarget)) {
    candidates.push(path.resolve(cleanTarget));
  } else {
    if (boardPath) candidates.push(path.resolve(path.dirname(boardPath), cleanTarget));
    if (workspaceRoot) candidates.push(path.resolve(workspaceRoot, cleanTarget));
  }

  for (const abs of candidates) {
    if (fs.existsSync(abs)) {
      return { ok: true, kind: 'file', absolutePath: abs };
    }
  }

  // Return best-guess path even if not yet created
  return {
    ok: false,
    kind: 'file',
    absolutePath: candidates[0] || cleanTarget,
    error: `文件不存在: ${cleanTarget}`,
  };
}

const TOOLS = [
  {
    name: 'task_board_open',
    title: 'Task Board',
    description:
      'Open or refresh the interactive local Markdown Task Board (.agents/TASKS.md) in the side pane.',
    inputSchema: {
      type: 'object',
      properties: {
        boardPath: {
          type: 'string',
          description:
            'Optional workspace directory or path to a Markdown task board file (defaults to active workspace .agents/TASKS.md).',
        },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { resourceUri: APP_RESOURCE_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Tasks', hideFloatingComposer: true },
        ],
      },
    },
  },
  {
    name: 'task_board_list',
    title: 'List Task Board Items',
    description:
      'Read the project Markdown task board (.agents/TASKS.md) and return all tasks grouped by column, with optional filtering by column, tag, priority, or keyword.',
    inputSchema: {
      type: 'object',
      properties: {
        boardPath: {
          type: 'string',
          description: 'Optional project directory or .md path (defaults to current workspace board).',
        },
        column: { type: 'string', description: 'Optional column name or slug filter (e.g. Todo, In Progress).' },
        tag: { type: 'string', description: 'Optional tag filter without # (e.g. ui, anim).' },
        priority: {
          type: 'string',
          enum: ['p0', 'p1', 'p2', 'p3'],
          description: 'Optional priority filter.',
        },
        query: { type: 'string', description: 'Optional keyword search across ID, title, note, tags, and subtasks.' },
        includeDone: {
          type: 'boolean',
          description: 'Whether to include completed/Done column tasks (default true).',
        },
        sortByPriority: {
          type: 'boolean',
          description: 'When true, sort tasks within each column by priority (P0 -> P1 -> P2 -> P3 -> none).',
        },
      },
      additionalProperties: false,
    },
    _meta: MODEL_ONLY_META,
  },
  {
    name: 'task_board_upsert_task',
    title: 'Create or Update Board Task',
    description:
      'Create a new task card or update an existing task (by ID like T-3) in the project Markdown task board (.agents/TASKS.md). Automatically initializes the file if missing.',
    inputSchema: {
      type: 'object',
      properties: {
        boardPath: { type: 'string', description: 'Optional project directory or .md path.' },
        id: { type: 'string', description: 'Existing task ID (e.g. T-3) to update; omit to create a new task.' },
        title: { type: 'string', description: 'Short task title (required when creating).' },
        column: { type: 'string', description: 'Target column name or slug (e.g. Backlog, Todo, In Progress, Done).' },
        priority: {
          type: 'string',
          enum: ['', 'p0', 'p1', 'p2', 'p3'],
          description: 'Priority level: p0 (urgent), p1 (high), p2 (medium, default for new tasks), p3 (low), or empty to clear.',
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Short tags without # (e.g. ["anim", "ue59"]).',
        },
        due: { type: 'string', description: 'Optional due date in YYYY-MM-DD format (or empty string to clear).' },
        note: {
          type: 'string',
          description:
            'Short description or summary; link to detailed specs using standard relative Markdown links like [方案](../Docs/spec.md).',
        },
        subtasks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              text: { type: 'string' },
              done: { type: 'boolean' },
            },
            required: ['text'],
          },
          description: 'Optional lightweight checklist subtasks.',
        },
        done: { type: 'boolean', description: 'Optional checkbox completion override.' },
      },
      additionalProperties: false,
    },
    _meta: MODEL_ONLY_META,
  },
  {
    name: 'task_board_move_task',
    title: 'Move Board Task',
    description: 'Move a task card (by ID like T-3) to another column or position on the Markdown task board.',
    inputSchema: {
      type: 'object',
      properties: {
        boardPath: { type: 'string', description: 'Optional project directory or .md path.' },
        id: { type: 'string', description: 'Task ID (e.g. T-3).' },
        toColumn: { type: 'string', description: 'Destination column name or slug.' },
        position: { type: 'number', description: 'Optional 0-based index in the destination column.' },
      },
      required: ['id', 'toColumn'],
      additionalProperties: false,
    },
    _meta: MODEL_ONLY_META,
  },
  {
    name: 'task_board_toggle_subtask',
    title: 'Toggle Task Subtask',
    description: 'Check or uncheck a specific subtask item (by 0-based index) on a task card.',
    inputSchema: {
      type: 'object',
      properties: {
        boardPath: { type: 'string', description: 'Optional project directory or .md path.' },
        id: { type: 'string', description: 'Task ID (e.g. T-3).' },
        subtaskIndex: { type: 'number', description: '0-based subtask index.' },
        done: { type: 'boolean', description: 'Explicit completion state; omit to toggle.' },
      },
      required: ['id', 'subtaskIndex'],
      additionalProperties: false,
    },
    _meta: MODEL_ONLY_META,
  },
  {
    name: 'task_board_delete_task',
    title: 'Delete Board Task',
    description: 'Remove a task card (by ID like T-3) from the project Markdown task board.',
    inputSchema: {
      type: 'object',
      properties: {
        boardPath: { type: 'string', description: 'Optional project directory or .md path.' },
        id: { type: 'string', description: 'Task ID (e.g. T-3).' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    _meta: MODEL_ONLY_META,
  },

  // ==================== APP-ONLY TOOLS (Zero LLM cost) ====================
  {
    name: 'task_app_init',
    title: 'Init Task Board UI',
    description: 'Load active board snapshot, detected workspaces, and UI preferences.',
    inputSchema: {
      type: 'object',
      properties: {
        boardPath: { type: 'string' },
      },
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'task_app_check_mtime',
    title: 'Check Board File Changes',
    description: 'Check if the Markdown board file changed on disk and return updated snapshot if changed.',
    inputSchema: {
      type: 'object',
      properties: {
        boardPath: { type: 'string' },
        knownMtimeMs: { type: 'number' },
        knownExists: { type: 'boolean' },
      },
      required: ['boardPath'],
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'task_app_switch_board',
    title: 'Switch or Initialize Board',
    description: 'Switch active workspace/board file, initialize a new .agents/TASKS.md, or remove a recent entry.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['switch', 'create', 'remove_recent', 'prefs'] },
        boardPath: { type: 'string' },
        seedSample: { type: 'boolean' },
        uiPrefs: {
          type: 'object',
          properties: {
            viewMode: { type: 'string', enum: ['auto', 'kanban', 'list'] },
            hideDone: { type: 'boolean' },
          },
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'task_app_mutate',
    title: 'Mutate Task Board',
    description: 'Apply an atomic board mutation (tasks or columns) directly to the Markdown file.',
    inputSchema: {
      type: 'object',
      properties: {
        boardPath: { type: 'string' },
        op: {
          type: 'string',
          enum: [
            'upsert_task',
            'move_task',
            'delete_task',
            'toggle_task_done',
            'toggle_subtask',
            'add_column',
            'rename_column',
            'delete_column',
            'sort_column',
            'update_board_meta',
          ],
        },
        payload: { type: 'object' },
      },
      required: ['op'],
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'task_app_resolve_link',
    title: 'Resolve Markdown Link',
    description: 'Resolve a relative file link in a task note against the board directory or workspace root.',
    inputSchema: {
      type: 'object',
      properties: {
        boardPath: { type: 'string' },
        target: { type: 'string' },
      },
      required: ['target'],
      additionalProperties: false,
    },
    _meta: APP_ONLY_META,
  },
];

const server = new Server(
  { name: 'task-board', version: '0.1.0' },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  },
);

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_RESOURCE_URI,
      name: 'Task Board App',
      description: 'Local Markdown Kanban task board UI',
      mimeType: APP_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
  if (req.params.uri !== APP_RESOURCE_URI) {
    throw new Error(`Unknown resource: ${req.params.uri}`);
  }
  return {
    contents: [
      {
        uri: APP_RESOURCE_URI,
        mimeType: APP_MIME_TYPE,
        text: loadAppHtml(),
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  };
});

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOLS,
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: rawArgs } = req.params;
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

  try {
    // 1. Open / init board
    if (name === 'task_board_open' || name === 'task_app_init') {
      const ctx = await resolveActiveBoard(server, args.boardPath || '');
      const snapshot = buildSnapshot(ctx);
      const summary = snapshot.board
        ? formatBoardSummaryForModel(snapshot.board, { filePath: snapshot.boardPath })
        : 'Task Board opened. No workspace path detected yet.';
      return makeToolResponse(summary, snapshot);
    }

    // 2. Model read list
    if (name === 'task_board_list') {
      const ctx = await resolveActiveBoard(server, args.boardPath || '');
      if (!ctx.boardPath) {
        return makeToolResponse('No active workspace or boardPath provided.', { ok: false, error: 'No boardPath' }, true);
      }
      const loaded = loadBoardFile(ctx.boardPath, {
        fallbackTitle: ctx.workspaceRoot ? path.basename(ctx.workspaceRoot) : deriveProjectTitle(ctx.boardPath),
      });
      if (!loaded.exists) {
        return makeToolResponse(
          `Board file does not exist yet at ${ctx.boardPath}. Use task_board_upsert_task or open the Task Board panel to initialize it.`,
          { ok: true, exists: false, boardPath: ctx.boardPath, columns: [] },
        );
      }
      const text = formatBoardSummaryForModel(loaded.board, {
        filePath: ctx.boardPath,
        includeDone: args.includeDone !== false,
        column: args.column,
        tag: args.tag,
        priority: args.priority,
        query: args.query,
        sortByPriority: Boolean(args.sortByPriority),
      });
      return makeToolResponse(text, {
        ok: true,
        exists: true,
        boardPath: ctx.boardPath,
        title: loaded.board.title,
        columns: loaded.board.columns,
      });
    }

    // 3. Model write tools
    if (name === 'task_board_upsert_task') {
      const ctx = await resolveActiveBoard(server, args.boardPath || '');
      if (!ctx.boardPath) {
        return makeToolResponse('No workspace or boardPath available.', { ok: false, error: 'No boardPath' }, true);
      }
      const loaded = loadBoardFile(ctx.boardPath, {
        fallbackTitle: ctx.workspaceRoot ? path.basename(ctx.workspaceRoot) : deriveProjectTitle(ctx.boardPath),
      });
      const res = upsertTask(loaded.board, args);
      const saved = saveBoardFile(ctx.boardPath, loaded.board);
      return makeToolResponse(
        `${res.action === 'created' ? 'Created' : 'Updated'} [${res.task.id}] ${res.task.title} in ${ctx.boardPath}`,
        { ok: true, action: res.action, task: res.task, boardPath: ctx.boardPath, mtimeMs: saved.mtimeMs },
      );
    }

    if (name === 'task_board_move_task') {
      const ctx = await resolveActiveBoard(server, args.boardPath || '');
      if (!ctx.boardPath) {
        return makeToolResponse('No workspace or boardPath available.', { ok: false, error: 'No boardPath' }, true);
      }
      const loaded = loadBoardFile(ctx.boardPath);
      if (!loaded.exists) {
        return makeToolResponse(`Board file not found: ${ctx.boardPath}`, { ok: false, error: 'Board not found' }, true);
      }
      const res = moveTask(loaded.board, { id: args.id, toColumn: args.toColumn, position: args.position });
      const saved = saveBoardFile(ctx.boardPath, loaded.board);
      return makeToolResponse(
        `Moved [${res.task.id}] "${res.task.title}" from ${res.fromColumn} -> ${res.toColumn}`,
        { ok: true, ...res, boardPath: ctx.boardPath, mtimeMs: saved.mtimeMs },
      );
    }

    if (name === 'task_board_toggle_subtask') {
      const ctx = await resolveActiveBoard(server, args.boardPath || '');
      if (!ctx.boardPath) {
        return makeToolResponse('No workspace or boardPath available.', { ok: false, error: 'No boardPath' }, true);
      }
      const loaded = loadBoardFile(ctx.boardPath);
      if (!loaded.exists) {
        return makeToolResponse(`Board file not found: ${ctx.boardPath}`, { ok: false, error: 'Board not found' }, true);
      }
      const res = toggleSubtask(loaded.board, {
        id: args.id,
        subtaskIndex: args.subtaskIndex,
        done: args.done,
      });
      const saved = saveBoardFile(ctx.boardPath, loaded.board);
      return makeToolResponse(
        `Subtask #${args.subtaskIndex} of [${res.task.id}] is now ${res.subtask.done ? 'done' : 'todo'}: ${res.subtask.text}`,
        { ok: true, task: res.task, subtask: res.subtask, boardPath: ctx.boardPath, mtimeMs: saved.mtimeMs },
      );
    }

    if (name === 'task_board_delete_task') {
      const ctx = await resolveActiveBoard(server, args.boardPath || '');
      if (!ctx.boardPath) {
        return makeToolResponse('No workspace or boardPath available.', { ok: false, error: 'No boardPath' }, true);
      }
      const loaded = loadBoardFile(ctx.boardPath);
      if (!loaded.exists) {
        return makeToolResponse(`Board file not found: ${ctx.boardPath}`, { ok: false, error: 'Board not found' }, true);
      }
      const removed = deleteTask(loaded.board, args.id);
      const saved = saveBoardFile(ctx.boardPath, loaded.board);
      return makeToolResponse(`Deleted [${removed.id}] ${removed.title}`, {
        ok: true,
        removed,
        boardPath: ctx.boardPath,
        mtimeMs: saved.mtimeMs,
      });
    }

    // ==================== APP-ONLY HANDLERS ====================
    if (name === 'task_app_check_mtime') {
      const boardPath = String(args.boardPath || '').trim();
      if (!boardPath) {
        return makeToolResponse('No path', { ok: true, changed: false });
      }
      const exists = fs.existsSync(boardPath);
      const mtimeMs = exists ? fs.statSync(boardPath).mtimeMs : 0;
      const knownExists = Boolean(args.knownExists);
      const knownMtimeMs = Number(args.knownMtimeMs || 0);
      if (exists === knownExists && Math.abs(mtimeMs - knownMtimeMs) < 1) {
        return makeToolResponse('Unchanged', { ok: true, changed: false, exists, mtimeMs });
      }
      const ctx = await resolveActiveBoard(server, boardPath);
      const snapshot = buildSnapshot(ctx);
      return makeToolResponse('Changed', { ok: true, changed: true, snapshot });
    }

    if (name === 'task_app_switch_board') {
      const action = args.action;
      if (action === 'prefs') {
        const uiPrefs = store.updateUiPrefs(args.uiPrefs || {});
        return makeToolResponse('Preferences updated', { ok: true, uiPrefs });
      }
      if (action === 'remove_recent' && args.boardPath) {
        store.removeRecentBoard(args.boardPath);
        const ctx = await resolveActiveBoard(server, '');
        return makeToolResponse('Removed', buildSnapshot(ctx));
      }
      if (action === 'create') {
        const ctx = await resolveActiveBoard(server, args.boardPath || '');
        if (!ctx.boardPath) {
          return makeToolResponse('No target path', { ok: false, error: '请先指定一个项目目录或 .md 路径' }, true);
        }
        if (!fs.existsSync(ctx.boardPath)) {
          const title = ctx.workspaceRoot ? path.basename(ctx.workspaceRoot) : deriveProjectTitle(ctx.boardPath);
          const board = createDefaultBoard({ title, seedSample: Boolean(args.seedSample) });
          saveBoardFile(ctx.boardPath, board);
        }
        const snapshot = buildSnapshot(ctx);
        return makeToolResponse('Board created', snapshot);
      }
      // switch
      const ctx = await resolveActiveBoard(server, args.boardPath || '');
      const snapshot = buildSnapshot(ctx);
      return makeToolResponse('Switched', snapshot);
    }

    if (name === 'task_app_mutate') {
      const ctx = await resolveActiveBoard(server, args.boardPath || '');
      if (!ctx.boardPath) {
        return makeToolResponse('No boardPath', { ok: false, error: '当前没有选中的看板文件' }, true);
      }
      const loaded = loadBoardFile(ctx.boardPath, {
        fallbackTitle: ctx.workspaceRoot ? path.basename(ctx.workspaceRoot) : deriveProjectTitle(ctx.boardPath),
      });
      const board = loaded.board;
      const p = args.payload && typeof args.payload === 'object' ? args.payload : {};

      switch (args.op) {
        case 'upsert_task':
          upsertTask(board, p);
          break;
        case 'move_task':
          moveTask(board, p);
          break;
        case 'delete_task':
          deleteTask(board, p.id);
          break;
        case 'toggle_task_done':
          toggleTaskDone(board, p);
          break;
        case 'toggle_subtask':
          toggleSubtask(board, p);
          break;
        case 'add_column':
          addColumn(board, p.name);
          break;
        case 'rename_column':
          renameColumn(board, p);
          break;
        case 'delete_column':
          deleteColumn(board, p);
          break;
        case 'sort_column':
          sortColumnByPriority(board, p);
          break;
        case 'update_board_meta':
          if (p.title !== undefined && String(p.title).trim()) {
            board.title = String(p.title).trim();
          }
          break;
        default:
          throw new Error(`Unsupported mutation op: ${args.op}`);
      }

      saveBoardFile(ctx.boardPath, board);
      const snapshot = buildSnapshot(ctx);
      return makeToolResponse('Saved', snapshot);
    }

    if (name === 'task_app_resolve_link') {
      const ctx = await resolveActiveBoard(server, args.boardPath || '');
      const res = resolveLinkTarget(ctx.boardPath, ctx.workspaceRoot, args.target);
      return makeToolResponse(res.ok ? 'Resolved' : res.error || 'Not found', res, !res.ok && res.kind !== 'file');
    }

    return makeToolResponse(`Unknown tool: ${name}`, { ok: false, error: `Unknown tool: ${name}` }, true);
  } catch (err) {
    const msg = err?.message || String(err);
    return makeToolResponse(msg, { ok: false, error: msg }, true);
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
