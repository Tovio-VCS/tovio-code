import {
  ProjectId,
  RunId,
  ThreadId,
  TovioTaskRequest,
  TovioTaskState,
  TovioTranscriptMode,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { TaskReceipt } from "./TovioTaskContract.ts";

export const TaskRecord = Schema.Struct({
  id: Schema.String,
  threadId: ThreadId,
  projectId: ProjectId,
  runId: RunId,
  ordinal: Schema.Number,
  cwd: Schema.String,
  lane: Schema.String,
  origin: Schema.NullOr(Schema.String),
  target: Schema.NullOr(Schema.String),
  phase: TovioTaskState.fields.phase,
  request: TovioTaskRequest,
  message: Schema.NullOr(Schema.String),
  checkpoint: Schema.NullOr(Schema.String),
  transcriptAfter: Schema.Number,
  attachTranscript: Schema.Boolean,
  transcriptMode: Schema.optional(TovioTranscriptMode),
  transcriptOverride: Schema.optional(Schema.NullOr(TovioTranscriptMode)),
  publish: Schema.Boolean,
  automate: Schema.Boolean,
  share: Schema.Boolean,
  receipt: Schema.NullOr(TaskReceipt),
  proposalId: Schema.NullOr(Schema.String),
  proposalUrl: Schema.NullOr(Schema.String),
  detail: Schema.NullOr(Schema.String),
  undoRequested: Schema.Boolean,
});
export type TaskRecord = typeof TaskRecord.Type;
export const ThreadLedger = Schema.Struct({
  lane: Schema.String,
  target: Schema.NullOr(Schema.String),
  origin: Schema.NullOr(Schema.String),
  lastCommitOrdinal: Schema.Number,
  proposalId: Schema.NullOr(Schema.String),
  proposalUrl: Schema.NullOr(Schema.String),
  undoPending: Schema.Boolean,
  syncState: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed("idle"))),
});
export type ThreadLedger = typeof ThreadLedger.Type;

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const readRecord = Schema.decodeUnknownEffect(Schema.fromJsonString(TaskRecord));
  const encodeRecord = Schema.encodeEffect(Schema.fromJsonString(TaskRecord));
  const readLedger = Schema.decodeUnknownEffect(Schema.fromJsonString(ThreadLedger));
  const encodeLedger = Schema.encodeEffect(Schema.fromJsonString(ThreadLedger));
  return {
    latest: (threadId: ThreadId) =>
      sql<{ payload_json: string }>`
      SELECT payload_json FROM tovio_task_workflows WHERE thread_id = ${threadId}
      ORDER BY rowid DESC LIMIT 1
    `.pipe(
        Effect.flatMap((rows) =>
          rows[0]
            ? readRecord(rows[0].payload_json).pipe(Effect.asSome)
            : Effect.succeed(Option.none<TaskRecord>()),
        ),
      ),
    pending: sql<{ payload_json: string }>`
      SELECT payload_json FROM tovio_task_workflows
      WHERE phase IN ('waiting', 'preparing', 'saving', 'saved', 'publishing', 'proposing')
      ORDER BY rowid LIMIT 64
    `.pipe(Effect.flatMap((rows) => Effect.forEach(rows, (row) => readRecord(row.payload_json)))),
    ledgerEntries: sql<{
      thread_id: string;
      payload_json: string;
    }>`SELECT thread_id, payload_json FROM tovio_thread_workflows ORDER BY rowid LIMIT 128`.pipe(
      Effect.flatMap((rows) =>
        Effect.forEach(rows, (row) =>
          readLedger(row.payload_json).pipe(
            Effect.map((ledger) => ({ threadId: ThreadId.make(row.thread_id), ledger })),
          ),
        ),
      ),
    ),
    save: Effect.fn("TovioTaskStore.save")(function* (record: TaskRecord) {
      const encoded = yield* encodeRecord(record);
      yield* sql`INSERT INTO tovio_task_workflows (operation_id, thread_id, run_id, phase, payload_json)
        VALUES (${record.id}, ${record.threadId}, ${record.runId}, ${record.phase}, ${encoded})
        ON CONFLICT(operation_id) DO UPDATE SET phase=excluded.phase, payload_json=excluded.payload_json`;
    }),
    ledger: (threadId: ThreadId) =>
      sql<{ payload_json: string }>`
      SELECT payload_json FROM tovio_thread_workflows WHERE thread_id = ${threadId}
    `.pipe(
        Effect.flatMap((rows) =>
          rows[0]
            ? readLedger(rows[0].payload_json).pipe(Effect.asSome)
            : Effect.succeed(Option.none<ThreadLedger>()),
        ),
      ),
    saveLedger: Effect.fn("TovioTaskStore.saveLedger")(function* (
      threadId: ThreadId,
      ledger: ThreadLedger,
    ) {
      const encoded = yield* encodeLedger(ledger);
      yield* sql`INSERT INTO tovio_thread_workflows(thread_id, payload_json) VALUES (${threadId}, ${encoded})
        ON CONFLICT(thread_id) DO UPDATE SET payload_json=excluded.payload_json`;
    }),
  };
});
