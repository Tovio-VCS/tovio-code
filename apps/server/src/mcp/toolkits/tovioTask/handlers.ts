import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { TovioTaskWorkflows } from "../../../vcs/TovioTaskWorkflows.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readCaller, unavailable } from "../../threadAccess.ts";
import { TovioTaskToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(TovioTaskToolkit, {
  t3_tovio_task: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { scope, caller } = yield* readCaller();
      if (
        !caller ||
        !scope.thread ||
        scope.thread.subagent ||
        caller.interactionMode === "plan" ||
        caller.activeRunId === null
      ) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "Only the active top-level work agent can prepare this task; planning and delegated tasks cannot publish work.",
        });
      }
      if (input.intent === "ready" && !input.message?.trim())
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Provide the completed task's commit message when declaring work ready.",
        });
      const service = yield* TovioTaskWorkflows;
      return yield* service
        .request({ ...input, threadId: caller.id, runId: caller.activeRunId })
        .pipe(Effect.mapError(unavailable));
    }),
  ),
});
