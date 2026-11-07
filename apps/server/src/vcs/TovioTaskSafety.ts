import type { OrchestrationV2AppThread } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import * as Option from "effect/Option";

// Task saving is admitted only while every other potentially overlapping writer is idle.
// The native checkpoint check independently proves the completed task's exact file basis.
export const taskCheckoutIsExclusive = Effect.fn("TovioTaskSafety.exclusive")(function* (
  thread: Pick<OrchestrationV2AppThread, "id">,
  cwd: string,
) {
  const projections = yield* ProjectionStoreV2;
  const projects = yield* ProjectStoreV2;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const snapshot = yield* projections.getShellSnapshot();
  const contains = (a: string, b: string) => {
    const relative = path.relative(a, b);
    return (
      relative === "" ||
      (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`))
    );
  };
  for (const other of [...snapshot.threads, ...snapshot.archivedThreads]) {
    if (other.id === thread.id || other.deletedAt !== null || other.activeRunId === null) continue;
    const project = yield* projects.get(other.projectId, { includeDeleted: true });
    if (Option.isNone(project)) return false;
    const root = yield* fs.realPath(other.worktreePath ?? project.value.workspaceRoot);
    const checkpoints = yield* projections.getCheckpointContext(other.id);
    const roots = [root, ...checkpoints.checkpointScopes.map((s) => s.cwd)];
    for (const candidate of roots) {
      const resolved = yield* fs.realPath(candidate);
      if (contains(resolved, cwd) || contains(cwd, resolved)) return false;
    }
  }
  return true;
});
