export function taskWorkflowInstructions(mode: "on-request" | "after-task") {
  return [
    "This checkout uses Tovio's task workflow. The server manages task lanes, checkpoints, commits and lane-scoped publication.",
    mode === "after-task"
      ? "Project mode: after completed tasks. A task-ready declaration saves and publishes completed work unless a task override keeps it local. The first proposal still requires a sharing request."
      : "Project mode: when asked to share. A task-ready declaration leaves work uncommitted until the user asks to save or share it.",
    "After the whole requested work is implemented and checked, call t3_tovio_task with intent ready and a concise accurate commit message, before your final response. The server waits for your final reply and checkpoint before acting.",
    "Do not declare work ready for a clarification, plan, intermediate update, failed run, or a subagent completion. If the user asks to share for review, use intent share with a prepared message. If the user asks to save locally, use intent save and publication local-only. Respect task transcript and publication overrides.",
    "Use this tool instead of raw commit, push, pull, sync or proposal-create commands. Do not approve or land proposals automatically. Never include protected file contents in a commit message.",
  ].join("\n");
}
