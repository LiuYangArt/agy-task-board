# Antigravity Task Board Plugin (`agy-task-board`)

面向 Antigravity 的本地 Markdown 任务看板插件（MCP App）。

## 特性

- **项目内单文件落盘**：默认存于当前项目的 `.agents/TASKS.md`（支持按项目自定义路径），标准 Markdown 格式，跟随 Git / Lore 同步 diff 极干净。
- **侧边栏无缝嵌入**：通过 Antigravity 右侧边栏（`aux_pane`）打开，不占满对话区；窄屏自动切紧凑分组列表、宽屏自动切多列看板，也可手动切换。
- **简洁卡片 + 文档外链**：任务说明保持精简，长文档直接写标准 Markdown 链接（如 `[设计稿](../Docs/spec.md)`），点击可直接在 Antigravity 侧边栏打开对应 `.md`。
- **人机双向协作**：
  - 看板中支持拖拽换列与排序、子任务原地勾选、筛选搜索，以及一键将任务发送给当前 Agent 执行或附加为上下文。
  - Agent 可通过 `task_board_list` / `task_board_upsert_task` / `task_board_move_task` / `task_board_toggle_subtask` / `task_board_delete_task` 直接读写看板，文件改动后界面自动同步。

## 开发与安装

```bash
npm install
npm run build
npm test
npm run install-plugin
```
