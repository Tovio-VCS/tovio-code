import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE tovio_task_workflows (
      operation_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      phase TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      UNIQUE (thread_id, run_id)
    )
  `;
  yield* sql`CREATE INDEX tovio_task_pending ON tovio_task_workflows (phase)`;
  yield* sql`
    CREATE TABLE tovio_thread_workflows (
      thread_id TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL
    )
  `;
});
