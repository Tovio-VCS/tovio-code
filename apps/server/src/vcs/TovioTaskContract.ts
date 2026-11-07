import type { VcsError } from "@t3tools/contracts";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const TaskContext = Schema.Struct({
  lane: Schema.String,
  change: Schema.NullOr(Schema.String),
  head: Schema.NullOr(Schema.String),
  target: Schema.NullOr(Schema.String),
  origin: Schema.NullOr(Schema.String),
  sync_enabled: Schema.Boolean,
  clean: Schema.Boolean,
  recent_subjects: Schema.optional(Schema.Array(Schema.String)),
});
export const TaskReceipt = Schema.Struct({
  change: Schema.String,
  commit: Schema.String,
  lane: Schema.String,
  transcript: Schema.Boolean,
  sealed: Schema.Boolean,
});
export const TaskReceiptLookup = Schema.Union([
  Schema.Struct({ found: Schema.Literal(false) }),
  Schema.Struct({
    found: Schema.Literal(true),
    result: Schema.NullOr(TaskReceipt),
    undo: Schema.optional(Schema.NullOr(TaskReceipt)),
  }),
]);
export const TaskSync = Schema.Struct({
  state: Schema.Literals([
    "synced",
    "deferred_dirty",
    "disabled",
    "no_remote",
    "needs_attention",
    "offline",
    "failed",
    "throttled",
  ]),
});
export type TaskReceipt = typeof TaskReceipt.Type;
export interface TovioTaskOps {
  readonly context: (cwd: string) => Effect.Effect<typeof TaskContext.Type, VcsError>;
  readonly prepare: (
    cwd: string,
    lane: string,
    target: string,
  ) => Effect.Effect<typeof TaskContext.Type, VcsError>;
  readonly save: (input: {
    cwd: string;
    id: string;
    checkpoint: string;
    message: string;
    transcript?: string;
  }) => Effect.Effect<TaskReceipt, VcsError>;
  readonly receipt: (
    cwd: string,
    id: string,
  ) => Effect.Effect<typeof TaskReceiptLookup.Type, VcsError>;
  readonly publish: (
    cwd: string,
    id: string,
    includeUndo?: boolean,
  ) => Effect.Effect<void, VcsError>;
  readonly sync: (cwd: string) => Effect.Effect<typeof TaskSync.Type, VcsError>;
  readonly undo: (cwd: string, id: string) => Effect.Effect<TaskReceipt, VcsError>;
}
