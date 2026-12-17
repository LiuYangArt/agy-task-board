import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  addColumn,
  deleteColumn,
  deleteTask,
  loadBoardFile,
  moveTask,
  parseBoardMarkdown,
  renameColumn,
  saveBoardFile,
  serializeBoardMarkdown,
  sortColumnByPriority,
  toggleSubtask,
  toggleTaskDone,
  upsertTask,
} from '../src/markdown-board.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function runUnitTests() {
  // 1. Standard Markdown round-trip + link with #anchor must not become a tag
  const sample = `---
title: MechaGame 看板
default_column: todo
next_id: 4
---

> 本文件跟随版本控制同步

## Backlog

- [ ] [T-3] 机甲受击反馈调研 #p2 #combat #手感 @2026-12-30
  详见 [设计方案](../Docs/Plans/spec.md#impact) 和 \`AnimNode\`。

## Todo

- [ ] [T-2] 补齐骨骼动画状态机 #p1 #anim
  - [x] 核对 Pose Sheet
  - [ ] 接入 C++ 节点

## In Progress

- [ ] [T-1] 任务看板插件 #p0 #tooling

## Done
`;

  const parsed = parseBoardMarkdown(sample);
  assert.equal(parsed.title, 'MechaGame 看板');
  assert.equal(parsed.nextId, 4);
  assert.equal(parsed.preamble, '> 本文件跟随版本控制同步');
  assert.equal(parsed.columns.length, 4);

  const t3 = parsed.columns[0].tasks[0];
  assert.equal(t3.id, 'T-3');
  assert.equal(t3.priority, 'p2');
  assert.deepEqual(t3.tags, ['combat', '手感']);
  assert.equal(t3.due, '2026-12-30');
  assert.equal(t3.links.length, 1);
  assert.equal(t3.links[0].target, '../Docs/Plans/spec.md#impact');

  const t2 = parsed.columns[1].tasks[0];
  assert.equal(t2.subtasks.length, 2);
  assert.equal(t2.subtasks[0].done, true);
  assert.equal(t2.subtasks[1].done, false);

  const reserialized = serializeBoardMarkdown(parsed);
  const reparsed = parseBoardMarkdown(reserialized);
  assert.deepEqual(
    reparsed.columns.map((c) => ({ name: c.name, ids: c.tasks.map((t) => t.id) })),
    parsed.columns.map((c) => ({ name: c.name, ids: c.tasks.map((t) => t.id) })),
  );

  // 2. Plain hand-written Markdown without frontmatter or IDs
  const handWritten = `## Todo\n- [ ] 先把图标画出来 #ui\n- [x] 建仓库\n`;
  const hwBoard = parseBoardMarkdown(handWritten, { fallbackTitle: 'Demo' });
  assert.equal(hwBoard.columns.length, 1);
  assert.equal(hwBoard.columns[0].tasks[0].id, 'T-1');
  assert.equal(hwBoard.columns[0].tasks[1].id, 'T-2');
  assert.equal(hwBoard.columns[0].tasks[0].tags[0], 'ui');

  // 3. Mutations
  const created = upsertTask(parsed, {
    title: '新增回归脚本',
    column: 'Todo',
    priority: 'p1',
    tags: ['qa'],
    subtasks: [{ text: '写单测', done: false }],
  });
  assert.equal(created.task.id, 'T-4');

  toggleSubtask(parsed, { id: 'T-4', subtaskIndex: 0, done: true });
  assert.equal(created.task.subtasks[0].done, true);

  moveTask(parsed, { id: 'T-4', toColumn: 'Done' });
  assert.equal(created.task.done, true);

  toggleTaskDone(parsed, { id: 'T-4', done: false, moveBetweenDone: true });
  assert.equal(created.task.done, false);
  assert.ok(parsed.columns[1].tasks.some((t) => t.id === 'T-4'));

  const revCol = addColumn(parsed, 'Review');
  renameColumn(parsed, { columnId: revCol.id, name: 'Code Review' });
  assert.equal(revCol.name, 'Code Review');
  deleteColumn(parsed, { columnId: revCol.id });
  assert.equal(parsed.columns.length, 4);

  deleteTask(parsed, 'T-4');
  assert.ok(!parsed.columns.some((c) => c.tasks.some((t) => t.id === 'T-4')));

  // 4. Default priority p2 + sortColumnByPriority stability
  const defPrioTask = upsertTask(parsed, { title: '默认中优先级任务', column: 'Todo' });
  assert.equal(defPrioTask.task.priority, 'p2');
  const p3Task = upsertTask(parsed, { title: '低优任务', column: 'Todo', priority: 'p3' });
  const p0Task = upsertTask(parsed, { title: '紧急任务', column: 'Todo', priority: 'p0' });
  sortColumnByPriority(parsed, { columnId: 'Todo' });
  const todoPrios = parsed.columns[1].tasks.map((t) => t.priority);
  assert.deepEqual(todoPrios, ['p0', 'p1', 'p2', 'p3']);
  assert.equal(parsed.columns[1].tasks[0].id, p0Task.task.id);
  assert.equal(parsed.columns[1].tasks[3].id, p3Task.task.id);

  console.log('✓ Unit tests passed (markdown parser, serializer, mutations, priority sort)');
}

async function runMcpEndToEndTest() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-tb-test-'));
  const dataDir = path.join(tmpRoot, '_data');
  const projectDir = path.join(tmpRoot, 'SampleProject');
  const docsDir = path.join(projectDir, 'Docs');
  fs.mkdirSync(docsDir, { recursive: true });
  fs.writeFileSync(path.join(docsDir, 'design.md'), '# Design Spec\n', 'utf8');

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(rootDir, 'dist', 'server.mjs'), `--data-dir=${dataDir}`],
  });
  const client = new Client({ name: 'task-board-test', version: '0.1.0' }, { capabilities: {} });

  try {
    await client.connect(transport);

    const { tools } = await client.listTools();
    const openTool = tools.find((t) => t.name === 'task_board_open');
    assert.ok(openTool, 'task_board_open tool must exist');
    assert.equal(openTool._meta?.ui?.resourceUri, 'ui://task-board/app.html');
    const entrypoints = openTool._meta?.['com.google.antigravity/ui']?.entrypoints || [];
    assert.equal(entrypoints.length, 1);
    assert.equal(entrypoints[0].type, 'aux_pane');

    const { resources } = await client.listResources();
    assert.equal(resources.length, 1);
    assert.equal(resources[0].mimeType, 'text/html;profile=mcp-app');

    const resData = await client.readResource({ uri: 'ui://task-board/app.html' });
    const html = resData.contents[0]?.text || '';
    assert.ok(html.includes('<!doctype html>') && html.includes('Task Board'), 'HTML resource valid');

    // Create task via model tool -> auto creates .agents/TASKS.md
    const createRes = await client.callTool({
      name: 'task_board_upsert_task',
      arguments: {
        boardPath: projectDir,
        title: '接入基础物理测试',
        column: 'Todo',
        priority: 'p0',
        tags: ['physics', 'ue59'],
        note: '参数详见 [设计文档](../Docs/design.md)',
        subtasks: [
          { text: '准备测试关卡', done: false },
          { text: '跑通回归脚本', done: false },
        ],
      },
    });
    assert.equal(createRes.isError, undefined);
    assert.equal(createRes.structuredContent.task.id, 'T-1');

    const expectedFile = path.join(projectDir, '.agents', 'TASKS.md');
    assert.ok(fs.existsSync(expectedFile), '.agents/TASKS.md should be created');

    // List tasks
    const listRes = await client.callTool({
      name: 'task_board_list',
      arguments: { boardPath: projectDir, priority: 'p0' },
    });
    assert.ok(listRes.content[0].text.includes('[T-1] 接入基础物理测试'));

    // Toggle subtask
    const subRes = await client.callTool({
      name: 'task_board_toggle_subtask',
      arguments: { boardPath: projectDir, id: 'T-1', subtaskIndex: 0, done: true },
    });
    assert.equal(subRes.structuredContent.subtask.done, true);

    // Move task to Done
    const moveRes = await client.callTool({
      name: 'task_board_move_task',
      arguments: { boardPath: projectDir, id: 'T-1', toColumn: 'Done' },
    });
    assert.equal(moveRes.structuredContent.task.done, true);

    // Resolve relative markdown link (both ../Docs/design.md and Docs/design.md)
    const link1 = await client.callTool({
      name: 'task_app_resolve_link',
      arguments: { boardPath: expectedFile, target: '../Docs/design.md' },
    });
    assert.equal(link1.structuredContent.ok, true);
    assert.equal(path.normalize(link1.structuredContent.absolutePath), path.join(docsDir, 'design.md'));

    const link2 = await client.callTool({
      name: 'task_app_resolve_link',
      arguments: { boardPath: expectedFile, target: 'Docs/design.md' },
    });
    assert.equal(link2.structuredContent.ok, true);

    // Verify clean markdown file on disk
    const loaded = loadBoardFile(expectedFile);
    assert.equal(loaded.exists, true);
    assert.equal(loaded.board.columns.find((c) => c.isDone).tasks.length, 1);

    // Save/reload disk sanity
    saveBoardFile(expectedFile, loaded.board);
    const mdRaw = fs.readFileSync(expectedFile, 'utf8');
    assert.ok(mdRaw.includes('- [x] [T-1] 接入基础物理测试 #p0 #physics #ue59'));

    console.log('✓ End-to-end MCP server tests passed');
  } finally {
    await client.close().catch(() => {});
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runUnitTests();
await runMcpEndToEndTest();
console.log('All Task Board checks passed!');
