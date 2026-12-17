import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_COLUMNS = ['Backlog', 'Todo', 'In Progress', 'Done'];
export const DEFAULT_REL_PATH = '.agents/TASKS.md';
export const VALID_PRIORITIES = ['p0', 'p1', 'p2', 'p3'];
export const DEFAULT_PRIORITY = 'p2';

const PRIORITY_RANK = { p0: 0, p1: 1, p2: 2, p3: 3 };

export function priorityRank(p) {
  const key = String(p || '').toLowerCase();
  return key in PRIORITY_RANK ? PRIORITY_RANK[key] : 99;
}

const DONE_COL_RE = /^(done|completed|finished|closed|archived|已完成|完成|已关闭)$/i;
const TASK_LINE_RE = /^-\s+\[([ xX])\]\s+(.+)$/;
const SUBTASK_LINE_RE = /^(?:\t| {2,})-\s+\[([ xX])\]\s+(.+)$/;
const TASK_ID_RE = /^\[([A-Za-z][A-Za-z0-9]*-\d+)\]\s*/;

export function isDoneColumnName(name) {
  return DONE_COL_RE.test(String(name || '').trim());
}

export function slugifyColumn(name, used = new Set()) {
  const base = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9\u4e00-\u9fa5-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'column';
  let candidate = base;
  let i = 2;
  while (used.has(candidate)) {
    candidate = `${base}-${i}`;
    i += 1;
  }
  used.add(candidate);
  return candidate;
}

export function normalizeColumnKey(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

export function computeHash(text) {
  return crypto.createHash('sha1').update(String(text || ''), 'utf8').digest('hex').slice(0, 12);
}

/**
 * Parse inline metadata tokens (#p0..#p3, #tag, @YYYY-MM-DD) from task title line
 * while ignoring markdown links [text](url) and inline code `...`.
 */
function parseTaskHeading(rawRest) {
  let rest = String(rawRest || '').trim();
  let id = '';
  const idMatch = rest.match(TASK_ID_RE);
  if (idMatch) {
    id = idMatch[1].toUpperCase();
    rest = rest.slice(idMatch[0].length).trim();
  }

  // Mask code spans and markdown links so #anchors inside URLs/code aren't treated as tags
  const maskedSpans = [];
  const mask = (str) =>
    str
      .replace(/`[^`]+`/g, (m) => {
        const idx = maskedSpans.push(m) - 1;
        return `\u0000M${idx}\u0000`;
      })
      .replace(/\[[^\]]+\]\([^)]+\)/g, (m) => {
        const idx = maskedSpans.push(m) - 1;
        return `\u0000M${idx}\u0000`;
      });

  const unmask = (str) =>
    str.replace(/\u0000M(\d+)\u0000/g, (_, idx) => maskedSpans[Number(idx)] ?? '');

  const masked = mask(rest);
  let priority = '';
  let due = '';
  const tags = [];
  const seenTags = new Set();

  const tokens = masked.split(/\s+/);
  const titleTokens = [];

  for (const tok of tokens) {
    if (!tok) continue;
    const prioMatch = tok.match(/^#(p[0-3])$/i);
    if (prioMatch && !priority) {
      priority = prioMatch[1].toLowerCase();
      continue;
    }
    const dueMatch = tok.match(/^@(\d{4}-\d{2}-\d{2})$/);
    if (dueMatch && !due) {
      due = dueMatch[1];
      continue;
    }
    // Tag: # followed by at least one letter/CJK char (avoid pure numeric #123 issue refs)
    const tagMatch = tok.match(/^#([\p{L}\p{N}_/-]+)$/u);
    if (tagMatch && /[\p{L}]/u.test(tagMatch[1])) {
      const tag = tagMatch[1];
      const key = tag.toLowerCase();
      if (!seenTags.has(key)) {
        seenTags.add(key);
        tags.push(tag);
      }
      continue;
    }
    titleTokens.push(tok);
  }

  const title = unmask(titleTokens.join(' ')).trim();
  return { id, title: title || unmask(rest), priority, due, tags };
}

export function extractMarkdownLinks(text) {
  const links = [];
  const seen = new Set();
  const re = /\[([^\]]+)\]\(([^)\s]+)\)/g;
  let m;
  while ((m = re.exec(String(text || ''))) !== null) {
    const label = m[1].trim();
    const target = m[2].trim();
    const key = `${label}|${target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const isExternal = /^https?:\/\//i.test(target);
    links.push({ label, target, isExternal });
  }
  return links;
}

function parseFrontmatter(content) {
  const lines = content.split('\n');
  if (lines[0]?.trim() !== '---') {
    return { meta: {}, extraMeta: [], bodyLines: lines };
  }
  let endIdx = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '---') {
      endIdx = i;
      break;
    }
  }
  if (endIdx === -1) {
    return { meta: {}, extraMeta: [], bodyLines: lines };
  }

  const meta = {};
  const extraMeta = [];
  for (let i = 1; i < endIdx; i += 1) {
    const line = lines[i];
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) {
      if (line.trim()) extraMeta.push(line);
      continue;
    }
    const key = kv[1].trim();
    let val = kv[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key === 'title') {
      meta.title = val;
    } else if (key === 'next_id') {
      const n = Number.parseInt(val, 10);
      if (Number.isFinite(n) && n > 0) meta.nextId = n;
    } else if (key === 'default_column') {
      meta.defaultColumn = val;
    } else {
      extraMeta.push(line);
    }
  }

  return {
    meta,
    extraMeta,
    bodyLines: lines.slice(endIdx + 1),
  };
}

function parseNumericSuffix(id) {
  const m = String(id || '').match(/-(\d+)$/);
  return m ? Number.parseInt(m[1], 10) : 0;
}

export function parseBoardMarkdown(rawText, { fallbackTitle = 'Project Tasks' } = {}) {
  const eol = rawText.includes('\r\n') ? '\r\n' : '\n';
  const normalized = String(rawText || '').replace(/\r\n/g, '\n');
  const { meta, extraMeta, bodyLines } = parseFrontmatter(normalized);

  const usedSlugs = new Set();
  const columns = [];
  const preambleLines = [];
  let currentColumn = null;
  let currentTask = null;

  const finalizeTask = () => {
    if (!currentTask) return;
    while (currentTask._noteLines.length > 0 && currentTask._noteLines[0].trim() === '') {
      currentTask._noteLines.shift();
    }
    while (
      currentTask._noteLines.length > 0 &&
      currentTask._noteLines[currentTask._noteLines.length - 1].trim() === ''
    ) {
      currentTask._noteLines.pop();
    }
    currentTask.note = currentTask._noteLines.join('\n');
    delete currentTask._noteLines;
    currentTask.links = extractMarkdownLinks(
      `${currentTask.title}\n${currentTask.note}\n${currentTask.subtasks.map((s) => s.text).join('\n')}`,
    );
    currentTask = null;
  };

  for (let i = 0; i < bodyLines.length; i += 1) {
    const line = bodyLines[i];

    // Column heading: ## Column Name
    const colMatch = line.match(/^##\s+(.+?)\s*$/);
    if (colMatch) {
      finalizeTask();
      const name = colMatch[1].trim();
      currentColumn = {
        id: slugifyColumn(name, usedSlugs),
        name,
        isDone: isDoneColumnName(name),
        tasks: [],
      };
      columns.push(currentColumn);
      continue;
    }

    if (!currentColumn) {
      preambleLines.push(line);
      continue;
    }

    // Top-level task line
    const taskMatch = line.match(TASK_LINE_RE);
    if (taskMatch) {
      finalizeTask();
      const checked = taskMatch[1].toLowerCase() === 'x';
      const parsed = parseTaskHeading(taskMatch[2]);
      currentTask = {
        id: parsed.id,
        title: parsed.title,
        done: checked,
        priority: parsed.priority,
        tags: parsed.tags,
        due: parsed.due,
        note: '',
        subtasks: [],
        links: [],
        _noteLines: [],
      };
      currentColumn.tasks.push(currentTask);
      continue;
    }

    // Subtask or indented note under currentTask
    if (currentTask) {
      const subMatch = line.match(SUBTASK_LINE_RE);
      if (subMatch) {
        currentTask.subtasks.push({
          text: subMatch[2].trim(),
          done: subMatch[1].toLowerCase() === 'x',
        });
        continue;
      }
      if (/^(?:\t| {2})/.test(line)) {
        const stripped = line.startsWith('\t') ? line.slice(1) : line.slice(2);
        currentTask._noteLines.push(stripped);
        continue;
      }
      if (line.trim() === '') {
        if (currentTask._noteLines.length > 0) {
          currentTask._noteLines.push('');
        }
        continue;
      }
      // Stray non-indented text inside a column while a task is open: preserve in note
      currentTask._noteLines.push(line.trim());
    }
  }

  finalizeTask();

  // Compute max ID and assign IDs to any untagged tasks cleanly (deterministic in-memory)
  let maxId = 0;
  for (const col of columns) {
    for (const task of col.tasks) {
      const n = parseNumericSuffix(task.id);
      if (n > maxId) maxId = n;
    }
  }
  let nextId = Math.max(meta.nextId || 1, maxId + 1);
  let assignedMissingIds = false;
  for (const col of columns) {
    for (const task of col.tasks) {
      if (!task.id) {
        task.id = `T-${nextId}`;
        nextId += 1;
        assignedMissingIds = true;
      }
    }
  }

  // Trim preamble blank edges
  while (preambleLines.length > 0 && preambleLines[0].trim() === '') preambleLines.shift();
  while (preambleLines.length > 0 && preambleLines[preambleLines.length - 1].trim() === '') {
    preambleLines.pop();
  }

  // If file had no ## columns at all, initialize default columns
  if (columns.length === 0) {
    for (const name of DEFAULT_COLUMNS) {
      columns.push({
        id: slugifyColumn(name, usedSlugs),
        name,
        isDone: isDoneColumnName(name),
        tasks: [],
      });
    }
  }

  const titleFromPreamble =
    !meta.title && preambleLines[0]?.startsWith('# ')
      ? preambleLines[0].slice(2).trim()
      : '';

  return {
    title: meta.title || titleFromPreamble || fallbackTitle,
    defaultColumn: meta.defaultColumn || 'todo',
    nextId,
    extraMeta,
    preamble: preambleLines.join('\n'),
    eol,
    assignedMissingIds,
    columns,
  };
}

function yamlScalar(val) {
  const s = String(val ?? '');
  if (!s) return '""';
  if (/[:#[\]{}&*!|>'"%@`\n\r]/.test(s) || /^\s|\s$/.test(s)) {
    return JSON.stringify(s);
  }
  return s;
}

export function serializeBoardMarkdown(board) {
  const eol = board.eol === '\r\n' ? '\r\n' : '\n';
  const lines = [];

  // Recompute nextId safety floor
  let maxId = 0;
  for (const col of board.columns || []) {
    for (const t of col.tasks || []) {
      const n = parseNumericSuffix(t.id);
      if (n > maxId) maxId = n;
    }
  }
  const nextId = Math.max(Number(board.nextId) || 1, maxId + 1);

  lines.push('---');
  lines.push(`title: ${yamlScalar(board.title || 'Project Tasks')}`);
  if (board.defaultColumn) {
    lines.push(`default_column: ${yamlScalar(board.defaultColumn)}`);
  }
  lines.push(`next_id: ${nextId}`);
  for (const extra of board.extraMeta || []) {
    if (String(extra).trim()) lines.push(extra);
  }
  lines.push('---');

  if (board.preamble && board.preamble.trim()) {
    lines.push('');
    lines.push(...board.preamble.replace(/\r\n/g, '\n').split('\n'));
  }

  for (const col of board.columns || []) {
    lines.push('');
    lines.push(`## ${col.name}`);
    const tasks = col.tasks || [];
    if (tasks.length > 0) {
      lines.push('');
    }
    for (const task of tasks) {
      const checkbox = task.done ? 'x' : ' ';
      const parts = [`- [${checkbox}]`];
      if (task.id) parts.push(`[${task.id}]`);
      parts.push(String(task.title || 'Untitled').replace(/\r?\n/g, ' ').trim());

      if (task.priority && VALID_PRIORITIES.includes(String(task.priority).toLowerCase())) {
        parts.push(`#${String(task.priority).toLowerCase()}`);
      }
      for (const rawTag of task.tags || []) {
        const cleanTag = String(rawTag || '')
          .trim()
          .replace(/^#+/, '')
          .replace(/\s+/g, '-');
        if (cleanTag && !/^p[0-3]$/i.test(cleanTag)) {
          parts.push(`#${cleanTag}`);
        }
      }
      if (task.due && /^\d{4}-\d{2}-\d{2}$/.test(String(task.due).trim())) {
        parts.push(`@${String(task.due).trim()}`);
      }

      lines.push(parts.join(' '));

      const noteText = String(task.note || '').replace(/\r\n/g, '\n').trim();
      if (noteText) {
        for (const nLine of noteText.split('\n')) {
          lines.push(nLine.trim() === '' ? '' : `  ${nLine}`);
        }
      }

      for (const sub of task.subtasks || []) {
        const subText = String(sub.text || '').replace(/\r?\n/g, ' ').trim();
        if (!subText) continue;
        lines.push(`  - [${sub.done ? 'x' : ' '}] ${subText}`);
      }
    }
  }

  lines.push('');
  return lines.join(eol);
}

export function createDefaultBoard({ title = 'Project Tasks', seedSample = false } = {}) {
  const used = new Set();
  const columns = DEFAULT_COLUMNS.map((name) => ({
    id: slugifyColumn(name, used),
    name,
    isDone: isDoneColumnName(name),
    tasks: [],
  }));

  const board = {
    title,
    defaultColumn: 'todo',
    nextId: 1,
    extraMeta: [],
    preamble: '',
    eol: '\n',
    assignedMissingIds: false,
    columns,
  };

  if (seedSample) {
    board.columns[1].tasks.push({
      id: 'T-1',
      title: '梳理当前阶段核心目标',
      done: false,
      priority: 'p1',
      tags: ['plan'],
      due: '',
      note: '长文档直接用 Markdown 链接指向项目内的 `.md` 即可。',
      subtasks: [
        { text: '补充关键任务卡', done: false },
        { text: '设置优先级与标签', done: false },
      ],
      links: [],
    });
    board.nextId = 2;
  }

  return board;
}

export function loadBoardFile(filePath, { fallbackTitle } = {}) {
  if (!fs.existsSync(filePath)) {
    return {
      exists: false,
      filePath,
      mtimeMs: 0,
      hash: '',
      board: createDefaultBoard({ title: fallbackTitle || deriveProjectTitle(filePath) }),
    };
  }
  const st = fs.statSync(filePath);
  const raw = fs.readFileSync(filePath, 'utf8');
  const board = parseBoardMarkdown(raw, {
    fallbackTitle: fallbackTitle || deriveProjectTitle(filePath),
  });
  return {
    exists: true,
    filePath,
    mtimeMs: st.mtimeMs,
    hash: computeHash(raw),
    board,
  };
}

export function saveBoardFile(filePath, board) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const text = serializeBoardMarkdown(board);
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, text, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    fs.writeFileSync(filePath, text, 'utf8');
  }
  const st = fs.statSync(filePath);
  return {
    exists: true,
    filePath,
    mtimeMs: st.mtimeMs,
    hash: computeHash(text),
    text,
    board: parseBoardMarkdown(text, { fallbackTitle: board.title }),
  };
}

export function deriveProjectTitle(boardFilePath) {
  const dir = path.dirname(boardFilePath);
  const base = path.basename(dir);
  if (base === '.agents' || base === '.tasks' || base.toLowerCase() === 'docs') {
    const parent = path.basename(path.dirname(dir));
    if (parent) return parent;
  }
  return base || 'Project Tasks';
}

export function deriveProjectRoot(boardFilePath) {
  const dir = path.dirname(boardFilePath);
  const base = path.basename(dir);
  if (base === '.agents' || base === '.tasks') {
    return path.dirname(dir);
  }
  return dir;
}

export function findColumn(board, ref) {
  if (!ref) return null;
  const target = normalizeColumnKey(ref);
  return (
    board.columns.find((c) => c.id === ref || normalizeColumnKey(c.id) === target || normalizeColumnKey(c.name) === target) ||
    null
  );
}

export function findTaskLocation(board, taskId) {
  const target = String(taskId || '').trim().toUpperCase();
  for (let colIdx = 0; colIdx < board.columns.length; colIdx += 1) {
    const col = board.columns[colIdx];
    const taskIdx = col.tasks.findIndex((t) => String(t.id || '').toUpperCase() === target);
    if (taskIdx !== -1) {
      return { col, colIdx, task: col.tasks[taskIdx], taskIdx };
    }
  }
  return null;
}

export function sanitizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of tags) {
    const cleaned = String(raw || '')
      .trim()
      .replace(/^#+/, '')
      .replace(/\s+/g, '-');
    if (!cleaned || /^p[0-3]$/i.test(cleaned)) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

export function sanitizeSubtasks(subtasks) {
  if (!Array.isArray(subtasks)) return [];
  return subtasks
    .map((s) => ({
      text: String(s?.text ?? '').replace(/\r?\n/g, ' ').trim(),
      done: Boolean(s?.done),
    }))
    .filter((s) => s.text.length > 0);
}

export function upsertTask(board, input) {
  const idInput = String(input.id || '').trim().toUpperCase();
  if (idInput) {
    const loc = findTaskLocation(board, idInput);
    if (!loc) {
      throw new Error(`Task not found: ${idInput}`);
    }
    const { task, col } = loc;
    if (input.title !== undefined) {
      const nextTitle = String(input.title).trim();
      if (!nextTitle) throw new Error('Task title cannot be empty');
      task.title = nextTitle;
    }
    if (input.priority !== undefined) {
      const p = String(input.priority || '').trim().toLowerCase();
      task.priority = VALID_PRIORITIES.includes(p) ? p : '';
    }
    if (input.tags !== undefined) {
      task.tags = sanitizeTags(input.tags);
    }
    if (input.due !== undefined) {
      const d = String(input.due || '').trim();
      task.due = /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '';
    }
    if (input.note !== undefined) {
      task.note = String(input.note || '').replace(/\r\n/g, '\n').trim();
    }
    if (input.subtasks !== undefined) {
      task.subtasks = sanitizeSubtasks(input.subtasks);
    }
    if (input.done !== undefined) {
      task.done = Boolean(input.done);
    }

    if (input.column) {
      const targetCol = findColumn(board, input.column);
      if (!targetCol) throw new Error(`Column not found: ${input.column}`);
      if (targetCol !== col) {
        col.tasks.splice(loc.taskIdx, 1);
        const pos =
          typeof input.position === 'number' && Number.isFinite(input.position)
            ? Math.max(0, Math.min(targetCol.tasks.length, input.position))
            : targetCol.tasks.length;
        targetCol.tasks.splice(pos, 0, task);
        if (input.done === undefined) {
          task.done = targetCol.isDone;
        }
      }
    }

    task.links = extractMarkdownLinks(
      `${task.title}\n${task.note}\n${task.subtasks.map((s) => s.text).join('\n')}`,
    );
    return { action: 'updated', task };
  }

  // Create new task
  const title = String(input.title || '').trim();
  if (!title) {
    throw new Error('Task title is required');
  }
  let targetCol =
    findColumn(board, input.column) ||
    findColumn(board, board.defaultColumn) ||
    board.columns[0];
  if (!targetCol) {
    targetCol = { id: 'todo', name: 'Todo', isDone: false, tasks: [] };
    board.columns.push(targetCol);
  }

  let maxId = 0;
  for (const c of board.columns) {
    for (const t of c.tasks) {
      const n = parseNumericSuffix(t.id);
      if (n > maxId) maxId = n;
    }
  }
  const nextNum = Math.max(Number(board.nextId) || 1, maxId + 1);
  const newId = `T-${nextNum}`;
  board.nextId = nextNum + 1;

  const rawPrio = input.priority === undefined ? DEFAULT_PRIORITY : String(input.priority || '').trim().toLowerCase();
  const p = VALID_PRIORITIES.includes(rawPrio) ? rawPrio : '';
  const d = String(input.due || '').trim();
  const note = String(input.note || '').replace(/\r\n/g, '\n').trim();
  const subtasks = sanitizeSubtasks(input.subtasks);

  const task = {
    id: newId,
    title,
    done: input.done !== undefined ? Boolean(input.done) : targetCol.isDone,
    priority: p,
    tags: sanitizeTags(input.tags),
    due: /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '',
    note,
    subtasks,
    links: extractMarkdownLinks(`${title}\n${note}\n${subtasks.map((s) => s.text).join('\n')}`),
  };

  if (input.prepend) {
    targetCol.tasks.unshift(task);
  } else if (typeof input.position === 'number' && Number.isFinite(input.position)) {
    const pos = Math.max(0, Math.min(targetCol.tasks.length, input.position));
    targetCol.tasks.splice(pos, 0, task);
  } else {
    targetCol.tasks.push(task);
  }

  return { action: 'created', task, column: targetCol };
}

export function moveTask(board, { id, toColumn, position }) {
  const loc = findTaskLocation(board, id);
  if (!loc) throw new Error(`Task not found: ${id}`);
  const targetCol = findColumn(board, toColumn);
  if (!targetCol) throw new Error(`Column not found: ${toColumn}`);

  const [task] = loc.col.tasks.splice(loc.taskIdx, 1);
  let targetIndex = targetCol.tasks.length;
  if (typeof position === 'number' && Number.isFinite(position)) {
    targetIndex = Math.max(0, Math.min(targetCol.tasks.length, position));
  }
  targetCol.tasks.splice(targetIndex, 0, task);

  if (targetCol.isDone && !loc.col.isDone) {
    task.done = true;
  } else if (!targetCol.isDone && loc.col.isDone) {
    task.done = false;
  }

  return { task, fromColumn: loc.col.name, toColumn: targetCol.name };
}

export function deleteTask(board, id) {
  const loc = findTaskLocation(board, id);
  if (!loc) throw new Error(`Task not found: ${id}`);
  const [removed] = loc.col.tasks.splice(loc.taskIdx, 1);
  return removed;
}

export function toggleSubtask(board, { id, subtaskIndex, done }) {
  const loc = findTaskLocation(board, id);
  if (!loc) throw new Error(`Task not found: ${id}`);
  const sub = loc.task.subtasks[subtaskIndex];
  if (!sub) throw new Error(`Subtask index out of range: ${subtaskIndex}`);
  sub.done = done === undefined ? !sub.done : Boolean(done);
  return { task: loc.task, subtask: sub };
}

export function toggleTaskDone(board, { id, done, moveBetweenDone = true }) {
  const loc = findTaskLocation(board, id);
  if (!loc) throw new Error(`Task not found: ${id}`);
  const nextDone = done === undefined ? !loc.task.done : Boolean(done);
  loc.task.done = nextDone;

  if (moveBetweenDone) {
    if (nextDone && !loc.col.isDone) {
      const doneCol = board.columns.find((c) => c.isDone);
      if (doneCol) {
        loc.col.tasks.splice(loc.taskIdx, 1);
        doneCol.tasks.unshift(loc.task);
      }
    } else if (!nextDone && loc.col.isDone) {
      const targetCol =
        findColumn(board, board.defaultColumn) ||
        board.columns.find((c) => !c.isDone);
      if (targetCol) {
        loc.col.tasks.splice(loc.taskIdx, 1);
        targetCol.tasks.push(loc.task);
      }
    }
  }
  return loc.task;
}

export function addColumn(board, name) {
  const clean = String(name || '').trim();
  if (!clean) throw new Error('Column name cannot be empty');
  if (findColumn(board, clean)) throw new Error(`Column already exists: ${clean}`);
  const used = new Set(board.columns.map((c) => c.id));
  const col = {
    id: slugifyColumn(clean, used),
    name: clean,
    isDone: isDoneColumnName(clean),
    tasks: [],
  };
  board.columns.push(col);
  return col;
}

export function renameColumn(board, { columnId, name }) {
  const clean = String(name || '').trim();
  if (!clean) throw new Error('Column name cannot be empty');
  const col = findColumn(board, columnId);
  if (!col) throw new Error(`Column not found: ${columnId}`);
  const clash = findColumn(board, clean);
  if (clash && clash !== col) throw new Error(`Column already exists: ${clean}`);
  col.name = clean;
  col.isDone = isDoneColumnName(clean);
  return col;
}

export function deleteColumn(board, { columnId, moveTasksTo }) {
  const col = findColumn(board, columnId);
  if (!col) throw new Error(`Column not found: ${columnId}`);
  if (board.columns.length <= 1) throw new Error('Cannot delete the last column');
  const idx = board.columns.indexOf(col);

  if (col.tasks.length > 0) {
    const dest =
      findColumn(board, moveTasksTo) ||
      board.columns.find((c) => c !== col);
    dest.tasks.push(...col.tasks);
  }
  board.columns.splice(idx, 1);
  return col;
}

export function sortColumnByPriority(board, { columnId }) {
  const col = findColumn(board, columnId);
  if (!col) throw new Error(`Column not found: ${columnId}`);
  col.tasks = col.tasks
    .map((task, idx) => ({ task, idx }))
    .sort((a, b) => {
      const diff = priorityRank(a.task.priority) - priorityRank(b.task.priority);
      return diff !== 0 ? diff : a.idx - b.idx;
    })
    .map((x) => x.task);
  return col;
}

export function formatBoardSummaryForModel(
  board,
  { filePath, includeDone = true, column, tag, priority, query, sortByPriority = false } = {},
) {
  const lines = [];
  lines.push(`Board: ${board.title} (${filePath})`);

  const colFilter = column ? normalizeColumnKey(column) : '';
  const tagFilter = tag ? String(tag).replace(/^#+/, '').toLowerCase() : '';
  const prioFilter = priority ? String(priority).toLowerCase() : '';
  const qFilter = query ? String(query).trim().toLowerCase() : '';

  let totalMatched = 0;

  for (const col of board.columns) {
    if (!includeDone && col.isDone && !colFilter) continue;
    if (colFilter && normalizeColumnKey(col.id) !== colFilter && normalizeColumnKey(col.name) !== colFilter) {
      continue;
    }

    let filtered = col.tasks.filter((t) => {
      if (prioFilter && t.priority !== prioFilter) return false;
      if (tagFilter && !t.tags.some((x) => x.toLowerCase() === tagFilter)) return false;
      if (qFilter) {
        const hay = `${t.id} ${t.title} ${t.note} ${t.tags.join(' ')} ${t.subtasks.map((s) => s.text).join(' ')}`.toLowerCase();
        if (!hay.includes(qFilter)) return false;
      }
      return true;
    });

    if (sortByPriority && filtered.length > 1) {
      filtered = filtered
        .map((task, idx) => ({ task, idx }))
        .sort((a, b) => {
          const diff = priorityRank(a.task.priority) - priorityRank(b.task.priority);
          return diff !== 0 ? diff : a.idx - b.idx;
        })
        .map((x) => x.task);
    }

    lines.push(`\n## ${col.name} (${filtered.length})`);
    if (filtered.length === 0) {
      lines.push('(empty)');
      continue;
    }

    for (const t of filtered) {
      totalMatched += 1;
      const meta = [];
      if (t.priority) meta.push(`#${t.priority}`);
      for (const tg of t.tags) meta.push(`#${tg}`);
      if (t.due) meta.push(`@${t.due}`);
      if (t.subtasks.length > 0) {
        const doneCount = t.subtasks.filter((s) => s.done).length;
        meta.push(`[subtasks ${doneCount}/${t.subtasks.length}]`);
      }
      lines.push(`- [${t.done ? 'x' : ' '}] [${t.id}] ${t.title}${meta.length ? ' ' + meta.join(' ') : ''}`);
      if (t.note) {
        for (const nl of t.note.split('\n')) {
          lines.push(`  ${nl}`);
        }
      }
      for (let i = 0; i < t.subtasks.length; i += 1) {
        const s = t.subtasks[i];
        lines.push(`  - [${s.done ? 'x' : ' '}] (#${i}) ${s.text}`);
      }
    }
  }

  if (totalMatched === 0 && (colFilter || tagFilter || prioFilter || qFilter)) {
    lines.push('\n(No tasks matched the filter.)');
  }
  return lines.join('\n');
}
