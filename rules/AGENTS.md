# Task Board Plugin Workflow

- **Open panel**: When the user asks to open the task board / kanban panel, call `task_board_open` (pass `boardPath` if a specific workspace directory or `.md` file is mentioned).
- **Use structured MCP tools**: Prefer `task_board_list`, `task_board_upsert_task`, `task_board_move_task`, `task_board_toggle_subtask`, and `task_board_delete_task` so `.agents/TASKS.md` stays cleanly formatted and task IDs stay consistent.
- **Short notes + Markdown links**: Keep task notes short and scannable; put long specs or plans in separate project `.md` files and link to them using standard relative Markdown links (e.g. `[设计方案](../Docs/Plans/spec.md)`).
- **Querying backlog & recommending next work**: When the user asks what tasks exist, what can be worked on next, or asks about priorities, call `task_board_list(includeDone=false, sortByPriority=true)`. Present active `In Progress` items first, then recommend `Todo` / `Backlog` tasks ordered by priority (`P0` → `P1` → `P2` → `P3` → unprioritized).
- **Automatic task lifecycle sync**:
  - **Start**: Whenever you start working on a board task—either triggered from the board UI (`[Task Board: Execute Task]`) or matched unambiguously by task ID (e.g. `T-3`) or title in chat—automatically move it to `In Progress` via `task_board_move_task` (if it is not already there).
  - **Progress**: As subtasks are completed, check them off via `task_board_toggle_subtask`.
  - **Wrap-up**: Once the task is genuinely finished and verified, automatically move the card to `Done` via `task_board_move_task` and briefly mention the status update (e.g. `已将 [T-3] 移至 Done`). If the task is still awaiting user review, external action, or follow-up steps, keep it in `In Progress` and state what remains.
