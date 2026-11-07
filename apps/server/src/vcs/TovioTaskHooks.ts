import type { RunId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

// Kept below the orchestrator to avoid a service cycle. Tests and non-Tovio hosts need no hooks.
export class TovioTaskHooks extends Context.Reference<{
  readonly beforeTurn: (threadId: ThreadId) => Effect.Effect<void>;
  readonly afterTurn: (threadId: ThreadId, runId: RunId) => Effect.Effect<void>;
  readonly instructions: (threadId: ThreadId) => Effect.Effect<string>;
}>("t3/vcs/TovioTaskHooks", {
  defaultValue: () => ({
    beforeTurn: () => Effect.void,
    afterTurn: () => Effect.void,
    instructions: () => Effect.succeed(""),
  }),
}) {}
