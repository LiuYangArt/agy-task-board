# Task Board Plugin Workflow

- When the user asks to open the task board / kanban panel, call `task_board_open` (pass `boardPath` if a specific workspace directory or `.md` file is mentioned).
- When reading or updating project tasks on the board, prefer the structured `task_board_*` MCP tools (`task_board_list`, `task_board_upsert_task`, `task_board_move_task`, `task_board_toggle_subtask`, `task_board_delete_task`) so `.agents/TASKS.md` stays cleanly formatted and IDs stay consistent.
- Keep task notes short and scannable; put long specs or plans in separate project `.md` files and link to them using standard relative Markdown links (e.g. `[设计方案](../Docs/Plans/spec.md)`).
- When the user triggers a task from the board UI (`[Task Board: Execute Task]`), inspect the task details (and any linked `.md` files), move the task to `In Progress` if appropriate, execute the work, check off completed subtasks, and move it to `Done` (or report progress) when finished.
