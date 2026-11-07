import { OrchestratorMcpFailure, TovioTaskRequest, TovioTaskState } from "@t3tools/contracts";
import { Tool, Toolkit } from "effect/ai";
import * as Schema from "effect/Schema";
import { TovioTaskWorkflows } from "../../../vcs/TovioTaskWorkflows.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { McpInvocationContext } from "../../McpInvocationContext.ts";

export const TovioTaskToolkit = Toolkit.make(
  Tool.make("t3_tovio_task", {
    description:
      "Coordinate THIS chat's Tovio task. Call ready with your commit message ONLY when the complete requested task is finished, validated, and ready for the user's review. Call before your final reply; saving waits for that reply and its checkpoint. Never call ready for clarifications, plans, progress replies, an intermediate turn, failed work, or subagent completion. Use share when the user requests sharing for review; save for an explicitly local save. Respect publication and transcript overrides. Do not run raw push or commit commands around this workflow. Automatic mode may publish completed tasks; it never approves or lands proposals.",
    parameters: Schema.Struct({
      intent: Schema.Literals(["ready", "share", "save"]),
      message: TovioTaskRequest.fields.message,
      includeTranscript: TovioTaskRequest.fields.includeTranscript,
      publication: TovioTaskRequest.fields.publication,
    }),
    success: TovioTaskState,
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [McpInvocationContext, ThreadManagementService, TovioTaskWorkflows],
  })
    .annotate(Tool.Title, "Prepare Tovio task")
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, true),
);
