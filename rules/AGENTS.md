# Task Board

- **Scope guard**: Only use `task_board_*` tools when the user explicitly mentions the task board / kanban, or when the current project already has a board file (e.g. `.agents/TASKS.md`). Skip completely in projects without one (no probing calls).
- **Open & query**: Call `task_board_open` to open the panel; when asked for next tasks/priorities on a project with a board, call `task_board_list(includeDone=false, sortByPriority=true)` (`In Progress` first, then `P0`→`P3`).
- **Format**: Prefer `task_board_*` tools over raw edits; keep notes short and link long specs via relative Markdown links.
- **Lifecycle sync**: For a board task (via `[Task Board: Execute Task]` or clear ID/title match), move it to `In Progress` on start, check off subtasks as completed, and move to `Done` once verified (keep `In Progress` if awaiting review/follow-up).
