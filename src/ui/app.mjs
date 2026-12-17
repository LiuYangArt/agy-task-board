import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';

const app = new App({ name: 'Task Board', version: '0.1.0' }, {});

const ICONS = {
  plus: '<svg viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"/></svg>',
  refresh: '<svg viewBox="0 0 16 16"><path d="M13.5 8a5.5 5.5 0 1 1-1.35-3.6"/><path d="M13.5 2.5v3h-3"/></svg>',
  file: '<svg viewBox="0 0 16 16"><path d="M4 2.5h5.2L12.5 5.8V13.5H4Z"/><path d="M9 2.5V6h3.5"/></svg>',
  folder: '<svg viewBox="0 0 16 16"><path d="M2.5 4.5h4l1.3 1.5h5.7v6.5h-11Z"/></svg>',
  kanban: '<svg viewBox="0 0 16 16"><rect x="2.2" y="2.8" width="3.2" height="10.4" rx="0.8"/><rect x="6.4" y="2.8" width="3.2" height="7.4" rx="0.8"/><rect x="10.6" y="2.8" width="3.2" height="9" rx="0.8"/></svg>',
  list: '<svg viewBox="0 0 16 16"><path d="M3 4.5h10M3 8h10M3 11.5h7"/></svg>',
  search: '<svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.3"/><path d="M10.4 10.4 13.8 13.8"/></svg>',
  close: '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  sparkle: '<svg viewBox="0 0 16 16"><path d="M8 1.8 9.4 6.2 13.8 7.6 9.4 9 8 13.4 6.6 9 2.2 7.6 6.6 6.2Z"/></svg>',
  attach: '<svg viewBox="0 0 16 16"><path d="M10.8 4.8 6.2 9.4a1.6 1.6 0 0 0 2.3 2.3l5.1-5.1a3 3 0 1 0-4.2-4.2L4.2 7.6a4.3 4.3 0 0 0 6.1 6.1l4-4"/></svg>',
  edit: '<svg viewBox="0 0 16 16"><path d="M11.2 2.8 13.2 4.8 5.4 12.6 2.8 13.2 3.4 10.6Z"/></svg>',
  arrowRight: '<svg viewBox="0 0 16 16"><path d="M3.5 8h9"/><path d="M9 4.5 12.5 8 9 11.5"/></svg>',
  trash: '<svg viewBox="0 0 16 16"><path d="M3.2 4.5h9.6M6 4.5V3h4v1.5M5 4.5v8.2h6V4.5"/></svg>',
  caret: '<svg viewBox="0 0 16 16"><path d="M4.5 6.5 8 10l3.5-3.5"/></svg>',
  check: '<svg viewBox="0 0 16 16"><path d="M3.2 8.4 6.5 11.8 12.8 4.6"/></svg>',
  link: '<svg viewBox="0 0 16 16"><path d="M6.5 9.5 9.5 6.5"/><path d="M7.2 4.5 8.8 2.9a2.8 2.8 0 0 1 4 4l-1.6 1.6"/><path d="M8.8 11.5 7.2 13.1a2.8 2.8 0 0 1-4-4l1.6-1.6"/></svg>',
  sort: '<svg viewBox="0 0 16 16"><path d="M3 4.2h6.5M3 8h4.5M3 11.8h2.8"/><path d="M11.8 3.5v9"/><path d="M9.8 10.3 11.8 12.5 13.8 10.3"/></svg>',
  more: '<svg viewBox="0 0 16 16"><circle cx="4" cy="8" r="1"/><circle cx="8" cy="8" r="1"/><circle cx="12" cy="8" r="1"/></svg>',
};

const state = {
  ready: false,
  busy: false,
  hasBoardPath: false,
  exists: false,
  boardPath: '',
  workspaceRoot: '',
  relPath: '.agents/TASKS.md',
  mtimeMs: 0,
  hash: '',
  board: null,
  choices: [],
  uiPrefs: {
    viewMode: 'auto', // 'auto' | 'kanban' | 'list'
    hideDone: false,
  },

  search: '',
  priorityFilter: '',
  tagFilter: '',
  quickAddColId: '',
  quickAddPriority: 'p2',
  prioMenuTaskId: '',
  expandedSubtasks: new Set(),
  collapsedCols: new Set(),

  hostCaps: { message: false, updateModelContext: false, openLinks: false },
  viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 480,

  // Drag state
  dragTaskId: '',
  dragFromColId: '',
  dropTargetColId: '',
  dropTargetTaskId: '',
  dropPosition: 'after', // 'before' | 'after'

  // Editing modal state
  editingTask: null, // null | { mode: 'create'|'edit', id, title, column, priority, tagsText, due, note, subtasks }
};

let rootEl = null;
let toastTimer = null;
let pollTimer = null;
let pollInFlight = false;

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toFileUri(absPath) {
  const norm = String(absPath || '').replace(/\\/g, '/');
  if (/^[a-zA-Z]:\//.test(norm)) {
    return `file:///${encodeURI(norm)}`;
  }
  return `file://${encodeURI(norm)}`;
}

function getEffectiveViewMode() {
  if (state.uiPrefs.viewMode === 'kanban' || state.uiPrefs.viewMode === 'list') {
    return state.uiPrefs.viewMode;
  }
  return state.viewportWidth < 620 ? 'list' : 'kanban';
}

function getColumnDotClass(col) {
  const name = String(col?.name || '').toLowerCase();
  if (col?.isDone) return 'dot-done';
  if (/progress|doing|active|进行|开发/.test(name)) return 'dot-progress';
  if (/todo|ready|待办|计划/.test(name)) return 'dot-todo';
  return 'dot-backlog';
}

function isOverdue(due) {
  if (!due || !/^\d{4}-\d{2}-\d{2}$/.test(due)) return false;
  const today = new Date();
  const isoToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return due < isoToday;
}

function showToast(msg, tone = 'neutral') {
  const el = document.getElementById('tb-toast');
  if (!el) return;
  el.textContent = msg;
  el.className = `tb-toast is-visible${tone === 'error' ? ' is-error' : tone === 'success' ? ' is-success' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('is-visible');
  }, tone === 'error' ? 3800 : 2200);
}

async function callServer(name, args = {}) {
  const result = await app.callServerTool({ name, arguments: args });
  const data = result?.structuredContent || {};
  if (result?.isError || data.ok === false) {
    throw new Error(data.error || result?.content?.[0]?.text || `Tool ${name} failed`);
  }
  return data;
}

function applySnapshot(snap) {
  if (!snap || typeof snap !== 'object') return;
  state.hasBoardPath = Boolean(snap.hasBoardPath);
  state.exists = Boolean(snap.exists);
  state.boardPath = snap.boardPath || '';
  state.workspaceRoot = snap.workspaceRoot || '';
  state.relPath = snap.relPath || '.agents/TASKS.md';
  state.mtimeMs = Number(snap.mtimeMs || 0);
  state.hash = snap.hash || '';
  state.board = snap.board || null;
  if (Array.isArray(snap.choices)) state.choices = snap.choices;
  if (snap.uiPrefs) state.uiPrefs = { ...state.uiPrefs, ...snap.uiPrefs };
  state.ready = true;
}

async function openFileInHost(absPath) {
  if (!absPath) return;
  const uri = toFileUri(absPath);
  try {
    const res = await app.request(
      {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'fileView', uri },
      },
      z.object({ isError: z.boolean().optional() }).passthrough(),
    );
    if (res?.isError) {
      await copyTextFallback(absPath, `无法在当前视图打开文件，已复制路径: ${absPath}`);
    }
  } catch {
    await copyTextFallback(absPath, `已复制文件路径: ${absPath}`);
  }
}

async function copyTextFallback(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(msg);
  } catch {
    showToast(text);
  }
}

async function handleLinkClick(rawTarget) {
  const target = String(rawTarget || '').trim();
  if (!target) return;
  if (/^https?:\/\//i.test(target)) {
    if (state.hostCaps.openLinks) {
      try {
        await app.openLink({ url: target });
        return;
      } catch {
        // fallback below
      }
    }
    await copyTextFallback(target, `已复制链接: ${target}`);
    return;
  }

  try {
    const res = await callServer('task_app_resolve_link', {
      boardPath: state.boardPath,
      target,
    });
    if (res.kind === 'url') {
      await app.openLink({ url: res.target });
    } else if (res.ok && res.absolutePath) {
      await openFileInHost(res.absolutePath);
    } else {
      showToast(res.error || `未找到文件: ${target}`, 'error');
    }
  } catch (err) {
    showToast(err.message || `打开链接失败: ${target}`, 'error');
  }
}

/**
 * Render concise inline markdown (links [label](url), inline `code`, bold **text**) safely.
 */
function renderInlineMarkdown(text) {
  const src = String(text || '');
  const tokenRe = /(\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`|\*\*([^*]+)\*\*)/g;
  let out = '';
  let lastIdx = 0;
  let m;
  while ((m = tokenRe.exec(src)) !== null) {
    if (m.index > lastIdx) {
      out += esc(src.slice(lastIdx, m.index));
    }
    if (m[2] !== undefined && m[3] !== undefined) {
      const label = m[2];
      const href = m[3];
      const isExt = /^https?:\/\//i.test(href);
      out += `<button type="button" class="tb-md-link" data-link="${esc(href)}" title="${esc(href)}">${isExt ? '↗' : '📄'} ${esc(label)}</button>`;
    } else if (m[4] !== undefined) {
      out += `<code>${esc(m[4])}</code>`;
    } else if (m[5] !== undefined) {
      out += `<strong>${esc(m[5])}</strong>`;
    }
    lastIdx = tokenRe.lastIndex;
  }
  if (lastIdx < src.length) {
    out += esc(src.slice(lastIdx));
  }
  return out;
}

function getAllTags() {
  const set = new Set();
  for (const col of state.board?.columns || []) {
    for (const t of col.tasks || []) {
      for (const tg of t.tags || []) set.add(tg);
    }
  }
  return Array.from(set).sort();
}

function matchesFilters(task) {
  if (state.priorityFilter && task.priority !== state.priorityFilter) return false;
  if (state.tagFilter && !(task.tags || []).some((t) => t.toLowerCase() === state.tagFilter.toLowerCase())) {
    return false;
  }
  const q = state.search.trim().toLowerCase();
  if (q) {
    const hay = `${task.id} ${task.title} ${task.note} ${(task.tags || []).join(' ')} ${(task.subtasks || []).map((s) => s.text).join(' ')}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

function getTaskById(taskId) {
  for (const col of state.board?.columns || []) {
    const t = col.tasks.find((item) => item.id === taskId);
    if (t) return { col, task: t };
  }
  return null;
}

async function mutateBoard(op, payload, toastMsg = '') {
  try {
    const snap = await callServer('task_app_mutate', {
      boardPath: state.boardPath,
      op,
      payload,
    });
    applySnapshot(snap);
    render();
    if (toastMsg) showToast(toastMsg, 'success');
  } catch (err) {
    showToast(err.message || '保存失败', 'error');
  }
}

async function sendTaskToAgent(taskId) {
  const found = getTaskById(taskId);
  if (!found || !state.hostCaps.message) return;
  const { col, task } = found;
  const lines = [
    `[Task Board: Execute Task]`,
    `看板文件: ${state.boardPath}`,
    `任务: [${task.id}] ${task.title}（当前列: ${col.name}${task.priority ? `, 优先级: ${task.priority.toUpperCase()}` : ''}）`,
  ];
  if (task.tags?.length) lines.push(`标签: ${task.tags.map((t) => `#${t}`).join(' ')}`);
  if (task.note) lines.push(`说明:\n${task.note}`);
  if (task.subtasks?.length) {
    lines.push('子任务:');
    for (const s of task.subtasks) {
      lines.push(`- [${s.done ? 'x' : ' '}] ${s.text}`);
    }
  }
  lines.push('请查看该任务及关联文档后开始处理，并在进展变化时同步更新看板状态。');

  try {
    await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text: lines.join('\n') }],
    });
    showToast(`已将 ${task.id} 发送给当前 Agent`, 'success');
  } catch (err) {
    showToast(err.message || '发送给 Agent 失败', 'error');
  }
}

async function attachTaskContext(taskId) {
  const found = getTaskById(taskId);
  if (!found || !state.hostCaps.updateModelContext) return;
  const { col, task } = found;
  const lines = [
    `Task Board File: ${state.boardPath}`,
    `Task: [${task.id}] ${task.title} (${col.name})`,
  ];
  if (task.note) lines.push(`Note: ${task.note}`);
  if (task.subtasks?.length) {
    lines.push('Subtasks:\n' + task.subtasks.map((s) => `- [${s.done ? 'x' : ' '}] ${s.text}`).join('\n'));
  }
  try {
    await app.updateModelContext({
      content: [
        {
          type: 'text',
          text: lines.join('\n'),
          _meta: {
            'com.google.antigravity/ui': {
              label: `${task.id}: ${task.title}`,
            },
          },
        },
      ],
    });
    showToast(`已将 ${task.id} 附加到下条对话上下文`, 'success');
  } catch (err) {
    showToast(err.message || '附加上下文失败', 'error');
  }
}

// ==================== DIALOG MANAGEMENT (with light-dismiss fallback) ====================
function bindLightDismissFallback(dialog) {
  if (!dialog || dialog.dataset.ldBound === '1') return;
  dialog.dataset.ldBound = '1';
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    dialog.addEventListener('click', (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) dialog.close();
    });
  }
}

function openTaskDialog({ mode = 'create', colId = '', task = null } = {}) {
  const cols = state.board?.columns || [];
  const defaultCol = colId || cols.find((c) => !c.isDone)?.id || cols[0]?.id || 'todo';
  state.editingTask = {
    mode,
    id: task?.id || '',
    title: task?.title || '',
    column: colId || defaultCol,
    priority: mode === 'create' ? (task?.priority ?? 'p2') : (task?.priority || ''),
    tagsText: (task?.tags || []).join(', '),
    due: task?.due || '',
    note: task?.note || '',
    subtasks: (task?.subtasks || []).map((s) => ({ text: s.text, done: Boolean(s.done) })),
  };
  renderTaskDialogContent();
  const dlg = document.getElementById('tb-task-dialog');
  if (dlg) {
    bindLightDismissFallback(dlg);
    if (!dlg.open) dlg.showModal();
    setTimeout(() => {
      document.getElementById('tb-f-title')?.focus();
    }, 20);
  }
}

function renderTaskDialogContent() {
  const dlg = document.getElementById('tb-task-dialog');
  if (!dlg || !state.editingTask) return;
  const ed = state.editingTask;
  const cols = state.board?.columns || [];
  const existingTags = getAllTags();

  dlg.innerHTML = `
    <form class="tb-dlg-form" id="tb-task-form">
      <div class="tb-dlg-head">
        <h3 class="tb-dlg-title">
          ${ed.mode === 'edit' ? `<span class="tb-task-id">${esc(ed.id)}</span> 编辑任务` : '新建任务'}
        </h3>
        <button type="button" class="tb-icon-btn" data-dlg-close="tb-task-dialog" aria-label="关闭">${ICONS.close}</button>
      </div>
      <div class="tb-dlg-body tb-scroll">
        <div class="tb-field">
          <label for="tb-f-title">标题</label>
          <input id="tb-f-title" class="tb-input" type="text" required placeholder="简短明确的任务标题..." value="${esc(ed.title)}" />
        </div>

        <div class="tb-field-grid">
          <div class="tb-field">
            <label for="tb-f-col">状态列</label>
            <select id="tb-f-col" class="tb-select">
              ${cols.map((c) => `<option value="${esc(c.id)}" ${c.id === ed.column ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
            </select>
          </div>
          <div class="tb-field">
            <label for="tb-f-prio">优先级</label>
            <select id="tb-f-prio" class="tb-select">
              <option value="" ${!ed.priority ? 'selected' : ''}>无</option>
              <option value="p0" ${ed.priority === 'p0' ? 'selected' : ''}>P0 紧急</option>
              <option value="p1" ${ed.priority === 'p1' ? 'selected' : ''}>P1 高</option>
              <option value="p2" ${ed.priority === 'p2' ? 'selected' : ''}>P2 中</option>
              <option value="p3" ${ed.priority === 'p3' ? 'selected' : ''}>P3 低</option>
            </select>
          </div>
          <div class="tb-field">
            <label for="tb-f-due">截止日期</label>
            <input id="tb-f-due" class="tb-input" type="date" value="${esc(ed.due)}" />
          </div>
        </div>

        <div class="tb-field">
          <label for="tb-f-tags">
            <span>标签</span>
            <span class="tb-field-hint">逗号或空格分隔，无需 #</span>
          </label>
          <input id="tb-f-tags" class="tb-input" type="text" placeholder="例如: anim, ui, bug" value="${esc(ed.tagsText)}" />
          ${
            existingTags.length
              ? `<div class="tb-card-meta">${existingTags
                  .slice(0, 12)
                  .map((tg) => `<button type="button" class="tb-tag" data-pick-tag="${esc(tg)}">+ #${esc(tg)}</button>`)
                  .join('')}</div>`
              : ''
          }
        </div>

        <div class="tb-field">
          <label for="tb-f-note">
            <span>简短说明</span>
            <span class="tb-field-hint">详细文档用 [方案](../Docs/xxx.md)</span>
          </label>
          <textarea id="tb-f-note" class="tb-textarea" placeholder="一两句话写清要点，长文档直接放 Markdown 链接...">${esc(ed.note)}</textarea>
        </div>

        <div class="tb-field">
          <label>
            <span>子任务清单</span>
            <button type="button" class="tb-btn" id="tb-add-sub-btn" style="height:22px;padding:0 7px;font-size:11px;">${ICONS.plus} 添加子项</button>
          </label>
          <div class="tb-sub-editor" id="tb-sub-editor">
            ${ed.subtasks
              .map(
                (s, idx) => `
              <div class="tb-sub-edit-row" data-sub-idx="${idx}">
                <input type="checkbox" class="tb-check" data-sub-check="${idx}" ${s.done ? 'checked' : ''} />
                <input type="text" class="tb-input" data-sub-text="${idx}" value="${esc(s.text)}" placeholder="子任务内容..." />
                <button type="button" class="tb-icon-btn" data-sub-del="${idx}" title="移除">${ICONS.close}</button>
              </div>
            `,
              )
              .join('')}
          </div>
        </div>
      </div>

      <div class="tb-dlg-foot">
        ${
          ed.mode === 'edit'
            ? `<button type="button" class="tb-btn tb-btn-danger" id="tb-del-task-btn">${ICONS.trash} 删除</button>`
            : '<span></span>'
        }
        <div class="tb-dlg-foot-right">
          <button type="button" class="tb-btn" data-dlg-close="tb-task-dialog">取消</button>
          <button type="submit" class="tb-btn tb-btn-primary">${ed.mode === 'edit' ? '保存修改' : '创建任务'}</button>
        </div>
      </div>
    </form>
  `;

  const form = dlg.querySelector('#tb-task-form');
  const syncSubtasksFromDom = () => {
    const rows = Array.from(dlg.querySelectorAll('.tb-sub-edit-row'));
    ed.subtasks = rows.map((row) => ({
      done: Boolean(row.querySelector('[data-sub-check]')?.checked),
      text: String(row.querySelector('[data-sub-text]')?.value || ''),
    }));
  };
  const syncFieldsFromDom = () => {
    ed.title = dlg.querySelector('#tb-f-title')?.value || '';
    ed.column = dlg.querySelector('#tb-f-col')?.value || ed.column;
    ed.priority = dlg.querySelector('#tb-f-prio')?.value || '';
    ed.due = dlg.querySelector('#tb-f-due')?.value || '';
    ed.tagsText = dlg.querySelector('#tb-f-tags')?.value || '';
    ed.note = dlg.querySelector('#tb-f-note')?.value || '';
    syncSubtasksFromDom();
  };

  dlg.querySelectorAll('[data-pick-tag]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tg = btn.getAttribute('data-pick-tag');
      const input = dlg.querySelector('#tb-f-tags');
      const cur = input.value
        .split(/[\s,，]+/)
        .map((s) => s.trim().replace(/^#+/, ''))
        .filter(Boolean);
      if (!cur.some((x) => x.toLowerCase() === tg.toLowerCase())) {
        cur.push(tg);
        input.value = cur.join(', ');
      }
    });
  });

  dlg.querySelector('#tb-add-sub-btn')?.addEventListener('click', () => {
    syncFieldsFromDom();
    ed.subtasks.push({ text: '', done: false });
    renderTaskDialogContent();
    const inputs = dlg.querySelectorAll('[data-sub-text]');
    inputs[inputs.length - 1]?.focus();
  });

  dlg.querySelectorAll('[data-sub-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncFieldsFromDom();
      const idx = Number(btn.getAttribute('data-sub-del'));
      ed.subtasks.splice(idx, 1);
      renderTaskDialogContent();
    });
  });

  dlg.querySelector('#tb-del-task-btn')?.addEventListener('click', async () => {
    const id = ed.id;
    dlg.close();
    state.editingTask = null;
    await mutateBoard('delete_task', { id }, `已删除 ${id}`);
  });

  dlg.querySelectorAll('[data-dlg-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      dlg.close();
      state.editingTask = null;
    });
  });

  form.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      form.requestSubmit();
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    syncFieldsFromDom();
    const title = ed.title.trim();
    if (!title) return;
    const tags = ed.tagsText
      .split(/[\s,，]+/)
      .map((s) => s.trim().replace(/^#+/, ''))
      .filter(Boolean);
    const subtasks = ed.subtasks
      .map((s) => ({ text: s.text.trim(), done: Boolean(s.done) }))
      .filter((s) => s.text.length > 0);

    const payload = {
      ...(ed.mode === 'edit' ? { id: ed.id } : {}),
      title,
      column: ed.column,
      priority: ed.priority,
      tags,
      due: ed.due.trim(),
      note: ed.note.trim(),
      subtasks,
    };

    dlg.close();
    state.editingTask = null;
    await mutateBoard('upsert_task', payload, ed.mode === 'edit' ? `已保存 ${ed.id}` : '已创建任务');
  });
}

function openPathDialog() {
  const dlg = document.getElementById('tb-path-dialog');
  if (!dlg) return;
  bindLightDismissFallback(dlg);

  dlg.innerHTML = `
    <form class="tb-dlg-form" id="tb-path-form">
      <div class="tb-dlg-head">
        <h3 class="tb-dlg-title">切换或自定义看板路径</h3>
        <button type="button" class="tb-icon-btn" data-dlg-close="tb-path-dialog" aria-label="关闭">${ICONS.close}</button>
      </div>
      <div class="tb-dlg-body tb-scroll">
        <div class="tb-field">
          <label for="tb-custom-path">项目目录或 Markdown 文件路径</label>
          <input id="tb-custom-path" class="tb-input" type="text" value="${esc(state.boardPath)}" placeholder="例如: E:\\MyProject\\.agents\\TASKS.md 或 E:\\MyProject" />
          <span class="tb-field-hint">输入目录路径时默认指向该目录下的 .agents/TASKS.md；也可直接指定任意 .md 文件路径。</span>
        </div>

        ${
          state.choices.length
            ? `<div class="tb-field">
                <label>工作区与最近看板</label>
                <div class="tb-recent-list tb-scroll">
                  ${state.choices
                    .map(
                      (c) => `
                    <div class="tb-recent-item">
                      <button type="button" class="tb-recent-main" data-pick-board="${esc(c.boardPath)}">
                        <div class="tb-recent-label">${esc(c.label)} ${c.exists ? '' : '<span style="color:var(--tb-fg-3);font-weight:400">(未初始化)</span>'}</div>
                        <div class="tb-recent-path">${esc(c.boardPath)}</div>
                      </button>
                      ${
                        c.source === 'recent'
                          ? `<button type="button" class="tb-icon-btn" data-rm-recent="${esc(c.boardPath)}" title="从历史移除">${ICONS.close}</button>`
                          : ''
                      }
                    </div>
                  `,
                    )
                    .join('')}
                </div>
              </div>`
            : ''
        }
      </div>
      <div class="tb-dlg-foot">
        <span></span>
        <div class="tb-dlg-foot-right">
          <button type="button" class="tb-btn" data-dlg-close="tb-path-dialog">取消</button>
          <button type="submit" class="tb-btn tb-btn-primary">打开看板</button>
        </div>
      </div>
    </form>
  `;

  dlg.querySelectorAll('[data-dlg-close]').forEach((b) => b.addEventListener('click', () => dlg.close()));
  dlg.querySelectorAll('[data-pick-board]').forEach((b) => {
    b.addEventListener('click', async () => {
      const target = b.getAttribute('data-pick-board');
      dlg.close();
      await switchBoard(target);
    });
  });
  dlg.querySelectorAll('[data-rm-recent]').forEach((b) => {
    b.addEventListener('click', async () => {
      const target = b.getAttribute('data-rm-recent');
      try {
        const snap = await callServer('task_app_switch_board', { action: 'remove_recent', boardPath: target });
        applySnapshot(snap);
        openPathDialog();
        render();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  dlg.querySelector('#tb-path-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = dlg.querySelector('#tb-custom-path')?.value?.trim();
    if (!val) return;
    dlg.close();
    await switchBoard(val);
  });

  if (!dlg.open) dlg.showModal();
}

function openColumnDialog({ mode = 'add', col = null } = {}) {
  const dlg = document.getElementById('tb-col-dialog');
  if (!dlg) return;
  bindLightDismissFallback(dlg);

  const otherCols = (state.board?.columns || []).filter((c) => !col || c.id !== col.id);

  dlg.innerHTML = `
    <form class="tb-dlg-form" id="tb-col-form">
      <div class="tb-dlg-head">
        <h3 class="tb-dlg-title">${mode === 'add' ? '新增状态列' : `管理列：${esc(col.name)}`}</h3>
        <button type="button" class="tb-icon-btn" data-dlg-close="tb-col-dialog" aria-label="关闭">${ICONS.close}</button>
      </div>
      <div class="tb-dlg-body">
        <div class="tb-field">
          <label for="tb-col-name-input">列名称</label>
          <input id="tb-col-name-input" class="tb-input" type="text" required value="${esc(col?.name || '')}" placeholder="例如: Review / Blocked / 待验收" />
        </div>
        ${
          mode === 'edit' && otherCols.length > 0 && col.tasks.length > 0
            ? `<div class="tb-field">
                <label for="tb-col-move-to">若删除此列，将其中 ${col.tasks.length} 个任务移至</label>
                <select id="tb-col-move-to" class="tb-select">
                  ${otherCols.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}
                </select>
              </div>`
            : ''
        }
      </div>
      <div class="tb-dlg-foot">
        ${
          mode === 'edit' && otherCols.length > 0
            ? `<button type="button" class="tb-btn tb-btn-danger" id="tb-del-col-btn">${ICONS.trash} 删除此列</button>`
            : '<span></span>'
        }
        <div class="tb-dlg-foot-right">
          <button type="button" class="tb-btn" data-dlg-close="tb-col-dialog">取消</button>
          <button type="submit" class="tb-btn tb-btn-primary">${mode === 'add' ? '添加列' : '保存名称'}</button>
        </div>
      </div>
    </form>
  `;

  dlg.querySelectorAll('[data-dlg-close]').forEach((b) => b.addEventListener('click', () => dlg.close()));
  dlg.querySelector('#tb-del-col-btn')?.addEventListener('click', async () => {
    const moveTasksTo = dlg.querySelector('#tb-col-move-to')?.value || otherCols[0]?.id;
    dlg.close();
    await mutateBoard('delete_column', { columnId: col.id, moveTasksTo }, `已删除列 "${col.name}"`);
  });

  dlg.querySelector('#tb-col-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = dlg.querySelector('#tb-col-name-input')?.value?.trim();
    if (!name) return;
    dlg.close();
    if (mode === 'add') {
      await mutateBoard('add_column', { name }, `已新增列 "${name}"`);
    } else {
      await mutateBoard('rename_column', { columnId: col.id, name }, '列名已更新');
    }
  });

  if (!dlg.open) dlg.showModal();
  setTimeout(() => dlg.querySelector('#tb-col-name-input')?.focus(), 20);
}

async function switchBoard(targetPath) {
  try {
    const snap = await callServer('task_app_switch_board', {
      action: 'switch',
      boardPath: targetPath,
    });
    applySnapshot(snap);
    state.quickAddColId = '';
    render();
  } catch (err) {
    showToast(err.message || '切换看板失败', 'error');
  }
}

async function initBoardFile(seedSample = false) {
  try {
    const snap = await callServer('task_app_switch_board', {
      action: 'create',
      boardPath: state.boardPath,
      seedSample,
    });
    applySnapshot(snap);
    render();
    showToast(`已创建 ${state.relPath}`, 'success');
  } catch (err) {
    showToast(err.message || '初始化看板失败', 'error');
  }
}

async function updateUiPrefs(patch) {
  state.uiPrefs = { ...state.uiPrefs, ...patch };
  render();
  try {
    await callServer('task_app_switch_board', { action: 'prefs', uiPrefs: state.uiPrefs });
  } catch {
    // non-fatal
  }
}

async function refreshBoard(silent = false) {
  if (!state.boardPath) return;
  try {
    const snap = await callServer('task_app_init', { boardPath: state.boardPath });
    applySnapshot(snap);
    render();
    if (!silent) showToast('已同步最新 Markdown 内容');
  } catch (err) {
    if (!silent) showToast(err.message || '刷新失败', 'error');
  }
}

async function pollFileChanges() {
  if (pollInFlight || !state.ready || !state.boardPath) return;
  if (document.hidden) return;
  // Don't disrupt open editing dialog
  const taskDlg = document.getElementById('tb-task-dialog');
  if (taskDlg?.open) return;

  pollInFlight = true;
  try {
    const res = await callServer('task_app_check_mtime', {
      boardPath: state.boardPath,
      knownMtimeMs: state.mtimeMs,
      knownExists: state.exists,
    });
    if (res.changed && res.snapshot) {
      applySnapshot(res.snapshot);
      render();
    }
  } catch {
    // ignore transient poll errors
  } finally {
    pollInFlight = false;
  }
}

// ==================== RENDERING ====================
function renderTaskCard(task, col, colIdx, allCols) {
  const subs = task.subtasks || [];
  const subDone = subs.filter((s) => s.done).length;
  const subExpanded = state.expandedSubtasks.has(task.id);
  const nextCol = allCols[colIdx + 1] || null;
  const overdue = !task.done && isOverdue(task.due);

  return `
    <article
      class="tb-card${task.done ? ' is-done' : ''}"
      draggable="true"
      data-task-id="${esc(task.id)}"
      data-col-id="${esc(col.id)}"
    >
      <div class="tb-card-top">
        <input
          type="checkbox"
          class="tb-check"
          data-toggle-done="${esc(task.id)}"
          ${task.done ? 'checked' : ''}
          title="${task.done ? '标记为未完成' : '标记为完成'}"
        />
        <span class="tb-task-id">${esc(task.id)}</span>
        <span class="tb-prio-wrap">
          <button
            type="button"
            class="tb-prio ${task.priority ? `tb-prio-${esc(task.priority)}` : 'tb-prio-none'}"
            data-open-prio-menu="${esc(task.id)}"
            title="点击切换优先级"
          >${task.priority ? esc(task.priority) : 'P-'}</button>
          ${
            state.prioMenuTaskId === task.id
              ? `<div class="tb-prio-menu" role="menu">
                  ${['p0', 'p1', 'p2', 'p3']
                    .map(
                      (p) =>
                        `<button type="button" class="tb-prio-opt opt-${p}${task.priority === p ? ' is-selected' : ''}" data-set-task-prio="${esc(task.id)}" data-prio-val="${p}">${p.toUpperCase()}</button>`,
                    )
                    .join('')}
                  <button type="button" class="tb-prio-opt" data-set-task-prio="${esc(task.id)}" data-prio-val="" title="清除优先级">×</button>
                </div>`
              : ''
          }
        </span>
        <div class="tb-card-actions">
          ${
            state.hostCaps.message
              ? `<button type="button" class="tb-icon-btn" data-send-agent="${esc(task.id)}" title="交给当前 Agent 执行">${ICONS.sparkle}</button>`
              : ''
          }
          ${
            state.hostCaps.updateModelContext
              ? `<button type="button" class="tb-icon-btn" data-attach-ctx="${esc(task.id)}" title="附加到下条对话上下文">${ICONS.attach}</button>`
              : ''
          }
          ${
            nextCol
              ? `<button type="button" class="tb-icon-btn" data-advance="${esc(task.id)}" data-next-col="${esc(nextCol.id)}" title="移至 ${esc(nextCol.name)}">${ICONS.arrowRight}</button>`
              : ''
          }
          <button type="button" class="tb-icon-btn" data-edit-task="${esc(task.id)}" title="编辑任务">${ICONS.edit}</button>
        </div>
      </div>

      <div class="tb-card-title" data-edit-task="${esc(task.id)}">${renderInlineMarkdown(task.title)}</div>

      ${task.note ? `<div class="tb-card-note">${renderInlineMarkdown(task.note)}</div>` : ''}

      ${
        (task.tags?.length || subs.length || task.due)
          ? `<div class="tb-card-meta">
              ${
                subs.length
                  ? `<button type="button" class="tb-sub-pill${subDone === subs.length ? ' is-all-done' : ''}" data-expand-sub="${esc(task.id)}" title="展开/收起子任务">
                      ✓ ${subDone}/${subs.length}
                    </button>`
                  : ''
              }
              ${task.due ? `<span class="tb-due${overdue ? ' is-overdue' : ''}">${esc(task.due)}</span>` : ''}
              ${(task.tags || []).map((tg) => `<button type="button" class="tb-tag" data-filter-tag="${esc(tg)}">#${esc(tg)}</button>`).join('')}
            </div>`
          : ''
      }

      ${
        subs.length && subExpanded
          ? `<div class="tb-sub-list">
              ${subs
                .map(
                  (s, idx) => `
                <label class="tb-sub-item${s.done ? ' is-done' : ''}">
                  <input type="checkbox" class="tb-check" data-toggle-sub-task="${esc(task.id)}" data-sub-index="${idx}" ${s.done ? 'checked' : ''} />
                  <span>${renderInlineMarkdown(s.text)}</span>
                </label>
              `,
                )
                .join('')}
            </div>`
          : ''
      }
    </article>
  `;
}

function renderQuickAdd(colId) {
  if (state.quickAddColId !== colId) return '';
  const curPrio = state.quickAddPriority || 'p2';
  return `
    <article class="tb-draft-card" id="tb-draft-card">
      <textarea
        id="tb-quick-add-input"
        data-quick-col="${esc(colId)}"
        rows="2"
        placeholder="输入任务标题，回车创建（Shift+Enter 写说明）..."
      ></textarea>
      <div class="tb-draft-card-foot">
        <div class="tb-prio-picker" role="group" aria-label="选择优先级">
          ${['p0', 'p1', 'p2', 'p3']
            .map(
              (p) =>
                `<button type="button" class="tb-prio-opt opt-${p}${curPrio === p ? ' is-selected' : ''}" data-quick-prio="${p}" title="设为 ${p.toUpperCase()}">${p.toUpperCase()}</button>`,
            )
            .join('')}
        </div>
        <div style="display:flex;gap:4px;">
          <button type="button" class="tb-btn" style="height:23px;padding:0 7px;font-size:11px;" data-cancel-quick>取消</button>
          <button type="button" class="tb-btn tb-btn-primary" style="height:23px;padding:0 8px;font-size:11px;" data-submit-quick="${esc(colId)}">添加</button>
        </div>
      </div>
    </article>
  `;
}

function renderBoardContent() {
  if (!state.hasBoardPath) {
    return `
      <div class="tb-empty-wrap">
        <div class="tb-empty-card">
          <h2>选择一个项目看板</h2>
          <p>当前未检测到活动工作区。你可以指定任意项目目录或 Markdown 文件路径来打开任务看板。</p>
          <div class="tb-empty-actions">
            <button type="button" class="tb-btn tb-btn-primary" id="tb-open-path-empty">${ICONS.folder} 选择项目 / 路径</button>
          </div>
        </div>
      </div>
    `;
  }

  if (!state.exists) {
    return `
      <div class="tb-empty-wrap">
        <div class="tb-empty-card">
          <h2>初始化项目任务看板</h2>
          <p>任务数据以标准化 Markdown 保存在当前项目中，可直接跟随 Git / Lore 同步，并让 Agent 实时读写。</p>
          <div class="tb-empty-path">${esc(state.boardPath)}</div>
          <div class="tb-empty-actions">
            <button type="button" class="tb-btn tb-btn-primary" id="tb-init-clean">${ICONS.plus} 初始化空白看板</button>
            <button type="button" class="tb-btn" id="tb-init-sample">初始化并带示例任务</button>
            <button type="button" class="tb-btn" id="tb-change-path-empty">更改路径</button>
          </div>
        </div>
      </div>
    `;
  }

  const allCols = state.board?.columns || [];
  const visibleCols = allCols.filter((c) => !(state.uiPrefs.hideDone && c.isDone));
  const mode = getEffectiveViewMode();

  if (mode === 'list') {
    return `
      <div class="tb-list tb-scroll">
        ${visibleCols
          .map((col) => {
            const colIdx = allCols.indexOf(col);
            const tasks = col.tasks.filter(matchesFilters);
            const collapsed = state.collapsedCols.has(col.id);
            return `
              <section class="tb-group${collapsed ? ' is-collapsed' : ''}" data-drop-col="${esc(col.id)}">
                <div class="tb-group-header">
                  <button type="button" class="tb-group-toggle" data-toggle-col="${esc(col.id)}">
                    ${ICONS.caret}
                    <span class="tb-col-dot ${getColumnDotClass(col)}"></span>
                    <span class="tb-col-name">${esc(col.name)}</span>
                    <span class="tb-col-count">${tasks.length}</span>
                  </button>
                  <button type="button" class="tb-icon-btn" data-sort-col="${esc(col.id)}" title="按优先级排序 (P0→P3)" ${col.tasks.length < 2 ? 'disabled' : ''}>${ICONS.sort}</button>
                  <button type="button" class="tb-icon-btn" data-open-quick="${esc(col.id)}" title="快速添加任务">${ICONS.plus}</button>
                  <button type="button" class="tb-icon-btn" data-manage-col="${esc(col.id)}" title="管理列">${ICONS.more}</button>
                </div>
                <div class="tb-group-body">
                  ${tasks.length ? tasks.map((t) => renderTaskCard(t, col, colIdx, allCols)).join('') : (state.quickAddColId === col.id ? '' : '<div class="tb-col-empty">暂无任务，可拖拽卡片至此</div>')}
                  ${renderQuickAdd(col.id)}
                </div>
              </section>
            `;
          })
          .join('')}
        <button type="button" class="tb-add-col-btn" id="tb-add-col-btn">${ICONS.plus} 新增状态列</button>
      </div>
    `;
  }

  return `
    <div class="tb-kanban tb-scroll">
      ${visibleCols
        .map((col) => {
          const colIdx = allCols.indexOf(col);
          const tasks = col.tasks.filter(matchesFilters);
          return `
            <section class="tb-col" data-drop-col="${esc(col.id)}">
              <div class="tb-col-header">
                <span class="tb-col-dot ${getColumnDotClass(col)}"></span>
                <span class="tb-col-name" title="${esc(col.name)}">${esc(col.name)}</span>
                <span class="tb-col-count">${tasks.length}</span>
                <button type="button" class="tb-icon-btn" data-sort-col="${esc(col.id)}" title="按优先级排序 (P0→P3)" ${col.tasks.length < 2 ? 'disabled' : ''}>${ICONS.sort}</button>
                <button type="button" class="tb-icon-btn" data-open-quick="${esc(col.id)}" title="在此列快速添加任务">${ICONS.plus}</button>
                <button type="button" class="tb-icon-btn" data-manage-col="${esc(col.id)}" title="管理列">${ICONS.more}</button>
              </div>
              <div class="tb-col-body tb-scroll">
                ${tasks.length ? tasks.map((t) => renderTaskCard(t, col, colIdx, allCols)).join('') : (state.quickAddColId === col.id ? '' : '<div class="tb-col-empty">拖拽卡片到此列</div>')}
                ${renderQuickAdd(col.id)}
              </div>
            </section>
          `;
        })
        .join('')}
      <div class="tb-add-col-wrap">
        <button type="button" class="tb-add-col-btn" id="tb-add-col-btn">${ICONS.plus} 新增状态列</button>
      </div>
    </div>
  `;
}

function render() {
  if (!rootEl) return;

  const activeMode = getEffectiveViewMode();
  const totalTasks = (state.board?.columns || []).reduce((acc, c) => acc + c.tasks.length, 0);
  const doneTasks = (state.board?.columns || []).reduce(
    (acc, c) => acc + c.tasks.filter((t) => t.done).length,
    0,
  );

  // Preserve dialog nodes across renders so open modals don't reset
  const existingHtml = `
    <header class="tb-topbar">
      <div class="tb-top-row">
        <select id="tb-board-select" class="tb-select tb-board-select" title="${esc(state.boardPath || '选择项目看板')}">
          ${
            state.choices.length
              ? state.choices
                  .map(
                    (c) =>
                      `<option value="${esc(c.boardPath)}" ${c.boardPath.toLowerCase() === state.boardPath.toLowerCase() ? 'selected' : ''}>${esc(c.label)} · ${esc(c.relPath)}${c.exists ? '' : ' (新)'}</option>`,
                  )
                  .join('')
              : `<option value="">未选择看板</option>`
          }
        </select>

        <button type="button" class="tb-icon-btn" id="tb-path-btn" title="切换或自定义 .md 路径">${ICONS.folder}</button>

        <div class="tb-seg" role="group" aria-label="视图切换">
          <button type="button" class="${activeMode === 'kanban' ? 'is-active' : ''}" data-set-view="kanban" title="看板列视图">${ICONS.kanban}</button>
          <button type="button" class="${activeMode === 'list' ? 'is-active' : ''}" data-set-view="list" title="紧凑分组列表">${ICONS.list}</button>
        </div>

        <button type="button" class="tb-icon-btn" id="tb-open-md-btn" title="在编辑器打开源 Markdown 文件" ${state.exists ? '' : 'disabled'}>${ICONS.file}</button>
        <button type="button" class="tb-icon-btn" id="tb-refresh-btn" title="重新读取 Markdown 文件">${ICONS.refresh}</button>
      </div>

      ${
        state.exists
          ? `
        <div class="tb-filter-row">
          <div class="tb-search-wrap">
            ${ICONS.search}
            <input id="tb-search-input" class="tb-input tb-search" type="text" placeholder="搜索任务 / ID / 标签..." value="${esc(state.search)}" />
            ${state.search ? `<button type="button" class="tb-search-clear" id="tb-search-clear" title="清除搜索">${ICONS.close}</button>` : ''}
          </div>
          <select id="tb-prio-filter" class="tb-select tb-prio-filter" title="按优先级筛选">
            <option value="" ${!state.priorityFilter ? 'selected' : ''}>全部优先级</option>
            <option value="p0" ${state.priorityFilter === 'p0' ? 'selected' : ''}>P0 紧急</option>
            <option value="p1" ${state.priorityFilter === 'p1' ? 'selected' : ''}>P1 高</option>
            <option value="p2" ${state.priorityFilter === 'p2' ? 'selected' : ''}>P2 中</option>
            <option value="p3" ${state.priorityFilter === 'p3' ? 'selected' : ''}>P3 低</option>
          </select>
          <button type="button" class="tb-icon-btn${state.uiPrefs.hideDone ? ' is-active' : ''}" id="tb-hide-done-btn" title="${state.uiPrefs.hideDone ? '显示 Done 列' : '隐藏 Done 列'}">${ICONS.check}</button>
          <button type="button" class="tb-btn tb-btn-primary" id="tb-new-task-btn" title="新建任务 (快捷键 N)">${ICONS.plus} 新建</button>
        </div>

        <div class="tb-path-bar">
          <span class="tb-path-code" id="tb-open-md-path" title="点击打开源文件: ${esc(state.boardPath)}">${esc(state.relPath)}</span>
          <div class="tb-stats">
            ${
              state.tagFilter
                ? `<button type="button" class="tb-active-tag-pill" id="tb-clear-tag">#${esc(state.tagFilter)} ×</button>`
                : ''
            }
            <span>${doneTasks}/${totalTasks} 已完成</span>
          </div>
        </div>
      `
          : ''
      }
    </header>

    <main class="tb-main">
      ${renderBoardContent()}
    </main>
  `;

  let shell = document.getElementById('tb-shell');
  if (!shell) {
    rootEl.innerHTML = `
      <div id="tb-shell" style="display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;"></div>
      <dialog id="tb-task-dialog" class="tb-dialog" closedby="any" aria-label="编辑任务"></dialog>
      <dialog id="tb-path-dialog" class="tb-dialog" closedby="any" aria-label="切换看板路径"></dialog>
      <dialog id="tb-col-dialog" class="tb-dialog" closedby="any" aria-label="管理状态列"></dialog>
      <div id="tb-toast" class="tb-toast" role="status" aria-live="polite"></div>
    `;
    shell = document.getElementById('tb-shell');
  }

  // Remember search input caret if focused
  const activeEl = document.activeElement;
  const searchFocused = activeEl?.id === 'tb-search-input';
  const searchPos = searchFocused ? activeEl.selectionStart : null;

  shell.innerHTML = existingHtml;
  bindEvents(shell);

  if (searchFocused) {
    const nextSearch = document.getElementById('tb-search-input');
    if (nextSearch) {
      nextSearch.focus();
      if (searchPos !== null) nextSearch.setSelectionRange(searchPos, searchPos);
    }
  }

  if (state.quickAddColId) {
    const draftCard = document.getElementById('tb-draft-card');
    const quickInput = document.getElementById('tb-quick-add-input');
    draftCard?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    quickInput?.focus();
  }
}

async function submitQuickAdd(colId, { nextQuickAddColId = '' } = {}) {
  const input = document.getElementById('tb-quick-add-input');
  const raw = input?.value?.trim() || '';
  if (!raw) {
    state.quickAddColId = nextQuickAddColId;
    render();
    return;
  }

  const lines = raw.split(/\r?\n/);
  const firstLine = lines[0].trim();
  const note = lines.slice(1).join('\n').trim();

  // Parse inline #p0..#p3 and #tags convenience in quick-add first line
  let inlinePriority = '';
  const tags = [];
  const words = [];
  for (const tok of firstLine.split(/\s+/)) {
    const pm = tok.match(/^#(p[0-3])$/i);
    if (pm && !inlinePriority) {
      inlinePriority = pm[1].toLowerCase();
      continue;
    }
    const tm = tok.match(/^#([\p{L}\p{N}_/-]+)$/u);
    if (tm && /[\p{L}]/u.test(tm[1])) {
      tags.push(tm[1]);
      continue;
    }
    words.push(tok);
  }
  const priority = inlinePriority || state.quickAddPriority || 'p2';
  const title = words.join(' ').trim() || firstLine;
  state.quickAddColId = nextQuickAddColId;
  state.quickAddPriority = 'p2';
  await mutateBoard('upsert_task', { title, column: colId, priority, tags, note }, '已添加任务');
}

function bindEvents(shell) {
  shell.querySelector('#tb-board-select')?.addEventListener('change', (e) => {
    const val = e.target.value;
    if (val) switchBoard(val);
  });

  shell.querySelector('#tb-path-btn')?.addEventListener('click', openPathDialog);
  shell.querySelector('#tb-open-path-empty')?.addEventListener('click', openPathDialog);
  shell.querySelector('#tb-change-path-empty')?.addEventListener('click', openPathDialog);
  shell.querySelector('#tb-init-clean')?.addEventListener('click', () => initBoardFile(false));
  shell.querySelector('#tb-init-sample')?.addEventListener('click', () => initBoardFile(true));

  shell.querySelectorAll('[data-set-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-set-view');
      updateUiPrefs({ viewMode: mode });
    });
  });

  shell.querySelector('#tb-open-md-btn')?.addEventListener('click', () => openFileInHost(state.boardPath));
  shell.querySelector('#tb-open-md-path')?.addEventListener('click', () => openFileInHost(state.boardPath));
  shell.querySelector('#tb-refresh-btn')?.addEventListener('click', () => refreshBoard(false));

  shell.querySelector('#tb-search-input')?.addEventListener('input', (e) => {
    state.search = e.target.value;
    render();
  });
  shell.querySelector('#tb-search-clear')?.addEventListener('click', () => {
    state.search = '';
    render();
  });
  shell.querySelector('#tb-prio-filter')?.addEventListener('change', (e) => {
    state.priorityFilter = e.target.value;
    render();
  });
  shell.querySelector('#tb-hide-done-btn')?.addEventListener('click', () => {
    updateUiPrefs({ hideDone: !state.uiPrefs.hideDone });
  });
  shell.querySelector('#tb-clear-tag')?.addEventListener('click', () => {
    state.tagFilter = '';
    render();
  });

  shell.querySelector('#tb-new-task-btn')?.addEventListener('click', () => openTaskDialog({ mode: 'create' }));
  shell.querySelector('#tb-add-col-btn')?.addEventListener('click', () => openColumnDialog({ mode: 'add' }));

  // Column controls
  shell.querySelectorAll('[data-toggle-col]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const colId = btn.getAttribute('data-toggle-col');
      if (state.collapsedCols.has(colId)) state.collapsedCols.delete(colId);
      else state.collapsedCols.add(colId);
      render();
    });
  });

  shell.querySelectorAll('[data-sort-col]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const columnId = btn.getAttribute('data-sort-col');
      mutateBoard('sort_column', { columnId }, '已按优先级排序 (P0→P3)');
    });
  });

  shell.querySelectorAll('[data-open-quick]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const colId = btn.getAttribute('data-open-quick');
      state.collapsedCols.delete(colId);
      if (state.quickAddColId) {
        const curInput = document.getElementById('tb-quick-add-input');
        const hasDraft = Boolean(curInput?.value?.trim());
        if (hasDraft) {
          await submitQuickAdd(state.quickAddColId, { nextQuickAddColId: colId });
          return;
        }
        if (state.quickAddColId === colId) {
          curInput?.focus();
          return;
        }
      }
      state.quickAddColId = colId;
      state.quickAddPriority = 'p2';
      render();
    });
  });

  shell.querySelectorAll('[data-quick-prio]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const p = btn.getAttribute('data-quick-prio') || 'p2';
      state.quickAddPriority = p;
      shell.querySelectorAll('[data-quick-prio]').forEach((el) => {
        el.classList.toggle('is-selected', el.getAttribute('data-quick-prio') === p);
      });
      document.getElementById('tb-quick-add-input')?.focus();
    });
  });

  shell.querySelectorAll('[data-open-prio-menu]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-open-prio-menu');
      state.prioMenuTaskId = state.prioMenuTaskId === id ? '' : id;
      render();
    });
  });

  shell.querySelectorAll('[data-set-task-prio]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-set-task-prio');
      const priority = btn.getAttribute('data-prio-val') ?? '';
      state.prioMenuTaskId = '';
      mutateBoard('upsert_task', { id, priority });
    });
  });

  shell.querySelectorAll('[data-manage-col]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const colId = btn.getAttribute('data-manage-col');
      const col = state.board?.columns?.find((c) => c.id === colId);
      if (col) openColumnDialog({ mode: 'edit', col });
    });
  });

  shell.querySelector('[data-cancel-quick]')?.addEventListener('click', () => {
    state.quickAddColId = '';
    render();
  });
  shell.querySelector('[data-submit-quick]')?.addEventListener('click', (e) => {
    submitQuickAdd(e.currentTarget.getAttribute('data-submit-quick'));
  });
  shell.querySelector('#tb-quick-add-input')?.addEventListener('input', (e) => {
    const ta = e.currentTarget;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 140)}px`;
  });
  shell.querySelector('#tb-quick-add-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitQuickAdd(e.currentTarget.getAttribute('data-quick-col'));
    } else if (e.key === 'Escape') {
      state.quickAddColId = '';
      render();
    }
  });

  // Card interactions
  shell.querySelectorAll('[data-toggle-done]').forEach((cb) => {
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', (e) => {
      const id = cb.getAttribute('data-toggle-done');
      mutateBoard('toggle_task_done', { id, done: e.target.checked, moveBetweenDone: true });
    });
  });

  shell.querySelectorAll('[data-edit-task]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('.tb-md-link')) return;
      const id = el.getAttribute('data-edit-task');
      const found = getTaskById(id);
      if (found) openTaskDialog({ mode: 'edit', colId: found.col.id, task: found.task });
    });
  });

  shell.querySelectorAll('[data-send-agent]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      sendTaskToAgent(btn.getAttribute('data-send-agent'));
    });
  });

  shell.querySelectorAll('[data-attach-ctx]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      attachTaskContext(btn.getAttribute('data-attach-ctx'));
    });
  });

  shell.querySelectorAll('[data-advance]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-advance');
      const toColumn = btn.getAttribute('data-next-col');
      mutateBoard('move_task', { id, toColumn });
    });
  });

  shell.querySelectorAll('[data-expand-sub]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-expand-sub');
      if (state.expandedSubtasks.has(id)) state.expandedSubtasks.delete(id);
      else state.expandedSubtasks.add(id);
      render();
    });
  });

  shell.querySelectorAll('[data-toggle-sub-task]').forEach((cb) => {
    cb.addEventListener('change', (e) => {
      const id = cb.getAttribute('data-toggle-sub-task');
      const subtaskIndex = Number(cb.getAttribute('data-sub-index'));
      mutateBoard('toggle_subtask', { id, subtaskIndex, done: e.target.checked });
    });
  });

  shell.querySelectorAll('[data-filter-tag]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const tg = btn.getAttribute('data-filter-tag');
      state.tagFilter = state.tagFilter.toLowerCase() === tg.toLowerCase() ? '' : tg;
      render();
    });
  });

  shell.querySelectorAll('[data-link]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleLinkClick(btn.getAttribute('data-link'));
    });
  });

  // ==================== DRAG & DROP ====================
  const clearDropMarkers = () => {
    shell.querySelectorAll('.is-drag-over, .is-drop-before, .is-drop-after').forEach((el) => {
      el.classList.remove('is-drag-over', 'is-drop-before', 'is-drop-after');
    });
  };

  shell.querySelectorAll('.tb-card').forEach((card) => {
    card.addEventListener('dragstart', (e) => {
      state.dragTaskId = card.getAttribute('data-task-id') || '';
      state.dragFromColId = card.getAttribute('data-col-id') || '';
      card.classList.add('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', state.dragTaskId);
    });

    card.addEventListener('dragend', () => {
      card.classList.remove('is-dragging');
      state.dragTaskId = '';
      state.dragFromColId = '';
      state.dropTargetColId = '';
      state.dropTargetTaskId = '';
      clearDropMarkers();
    });

    card.addEventListener('dragover', (e) => {
      if (!state.dragTaskId) return;
      const targetTaskId = card.getAttribute('data-task-id');
      if (targetTaskId === state.dragTaskId) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = card.getBoundingClientRect();
      const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
      clearDropMarkers();
      card.classList.add(pos === 'before' ? 'is-drop-before' : 'is-drop-after');
      const colEl = card.closest('[data-drop-col]');
      colEl?.classList.add('is-drag-over');
      state.dropTargetColId = colEl?.getAttribute('data-drop-col') || '';
      state.dropTargetTaskId = targetTaskId || '';
      state.dropPosition = pos;
    });

    card.addEventListener('drop', (e) => {
      if (!state.dragTaskId) return;
      e.preventDefault();
      e.stopPropagation();
      const taskId = state.dragTaskId;
      const toColId = card.getAttribute('data-col-id');
      const targetTaskId = card.getAttribute('data-task-id');
      const pos = state.dropPosition;
      clearDropMarkers();
      if (!toColId || taskId === targetTaskId) return;

      const destCol = state.board?.columns?.find((c) => c.id === toColId);
      if (!destCol) return;
      // Compute target index after removal
      const withoutDragged = destCol.tasks.filter((t) => t.id !== taskId);
      let idx = withoutDragged.findIndex((t) => t.id === targetTaskId);
      if (idx === -1) idx = withoutDragged.length;
      else if (pos === 'after') idx += 1;

      mutateBoard('move_task', { id: taskId, toColumn: toColId, position: idx });
    });
  });

  shell.querySelectorAll('[data-drop-col]').forEach((colEl) => {
    colEl.addEventListener('dragover', (e) => {
      if (!state.dragTaskId) return;
      e.preventDefault();
      clearDropMarkers();
      colEl.classList.add('is-drag-over');
      state.dropTargetColId = colEl.getAttribute('data-drop-col') || '';
      state.dropTargetTaskId = '';
    });

    colEl.addEventListener('dragleave', (e) => {
      if (!colEl.contains(e.relatedTarget)) {
        colEl.classList.remove('is-drag-over');
      }
    });

    colEl.addEventListener('drop', (e) => {
      if (!state.dragTaskId) return;
      e.preventDefault();
      const taskId = state.dragTaskId;
      const toColId = colEl.getAttribute('data-drop-col');
      clearDropMarkers();
      if (!toColId) return;
      mutateBoard('move_task', { id: taskId, toColumn: toColId });
    });
  });
}

// ==================== GLOBAL SHORTCUTS & LIFECYCLE ====================
window.addEventListener('resize', () => {
  const prevWide = state.viewportWidth >= 620;
  state.viewportWidth = window.innerWidth;
  const nowWide = state.viewportWidth >= 620;
  if (state.uiPrefs.viewMode === 'auto' && prevWide !== nowWide) {
    render();
  }
});

window.addEventListener('click', (e) => {
  if (state.prioMenuTaskId && !e.target.closest('.tb-prio-wrap')) {
    state.prioMenuTaskId = '';
    render();
  }
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.prioMenuTaskId) {
    state.prioMenuTaskId = '';
    render();
    return;
  }
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (document.querySelector('dialog[open]')) return;
  if (e.key === 'n' || e.key === 'N') {
    if (state.exists) {
      e.preventDefault();
      openTaskDialog({ mode: 'create' });
    }
  } else if (e.key === '/') {
    const search = document.getElementById('tb-search-input');
    if (search) {
      e.preventDefault();
      search.focus();
    }
  }
});

window.addEventListener('focus', () => pollFileChanges());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) pollFileChanges();
});

// ==================== MCP APP BOOTSTRAP ====================
app.ontoolinput = () => {
  // Initial tool call in progress
};

app.ontoolresult = (result) => {
  if (result?.structuredContent && result.structuredContent.ok !== false) {
    applySnapshot(result.structuredContent);
    render();
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function boot() {
  rootEl = document.getElementById('root');
  render();

  await app.connect();

  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

  const caps = app.getHostCapabilities() || {};
  state.hostCaps = {
    message: Boolean(caps.message),
    updateModelContext: Boolean(caps.updateModelContext),
    openLinks: Boolean(caps.openLinks),
  };

  // Fallback init if opened directly and ontoolresult hasn't delivered snapshot yet
  if (!state.ready) {
    try {
      const snap = await callServer('task_app_init', {});
      applySnapshot(snap);
    } catch (err) {
      showToast(err.message || '初始化看板失败', 'error');
    }
  }
  render();

  pollTimer = setInterval(pollFileChanges, 3000);
}

boot().catch((err) => {
  if (rootEl) {
    rootEl.innerHTML = `<div class="tb-empty-wrap"><div class="tb-empty-card"><h2>Task Board 启动失败</h2><p>${esc(err?.message || String(err))}</p></div></div>`;
  }
});
