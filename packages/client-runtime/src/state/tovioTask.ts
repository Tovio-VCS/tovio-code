import type { TovioStatus, TovioTaskState } from "@t3tools/contracts";

export function tovioTaskPresentation(
  task: TovioTaskState | null,
  working: TovioStatus,
  pending: boolean,
) {
  const busy =
    pending || ["preparing", "saving", "publishing", "proposing"].includes(task?.phase ?? "");
  const url = task?.phase === "complete" && working.clean ? task.proposalUrl : null;
  const label = url ? "Open proposal" : task?.proposalId ? "Update proposal" : "Share for review";
  let status = working.clean ? "Up to date" : "Local changes";
  if (task?.syncState === "offline") status = "Offline";
  if (task?.syncState === "failed" || task?.syncState === "needs_attention")
    status = "Needs attention";
  switch (task?.phase) {
    case "ready":
      status = "Ready to share";
      break;
    case "waiting":
      status = "Finishing task";
      break;
    case "preparing":
      status = "Preparing task";
      break;
    case "saving":
      status = "Saving locally";
      break;
    case "publishing":
      status = "Publishing";
      break;
    case "proposing":
      status = task.proposalId ? "Updating proposal" : "Creating proposal";
      break;
    case "saved":
      status = task.detail?.includes("publication pending")
        ? "Saved locally · publication pending"
        : "Saved locally";
      break;
    case "undone":
      status = "Undone locally";
      break;
    case "blocked":
      status = "Needs attention";
      break;
    case "complete":
      if (task.commit) status = "Published";
      break;
  }
  return { busy, url, label, status };
}
