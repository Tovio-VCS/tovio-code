import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  DEFAULT_SERVER_SETTINGS,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
  type TovioTranscriptMode,
  VcsUnsupportedOperationError,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { TextGeneration } from "../textGeneration/TextGeneration.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { VcsDriverRegistry } from "./VcsDriverRegistry.ts";
import type { TaskReceipt, TovioTaskOps } from "./TovioTaskContract.ts";
import * as Workflows from "./TovioTaskWorkflows.ts";

const threadId = ThreadId.make("task-workflow-test");
const runId = RunId.make("task-run-2");
const messageId = MessageId.make("task-prompt-2");
const projectId = ProjectId.make("task-project");
const withFixture = (
  mode: "after-task" | "on-request",
  test: (input: {
    events: string[];
    finish: () => void;
    checkpoint: () => void;
    failPublish: (value: boolean) => void;
    clearReceipt: () => void;
    transcript: () => string | undefined;
    setOrigin: (origin: string | null) => void;
  }) => Effect.Effect<void, VcsUnsupportedOperationError, Workflows.TovioTaskWorkflows>,
  policy: TovioTranscriptMode = "full",
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-task-workflow-" });
    let lane = "trunk";
    let completed = false;
    let checkpointReady = false;
    let dirty = false;
    let publicationFails = false;
    let saved: TaskReceipt | null = null;
    let origin: string | null = "bound-origin";
    let transcript: string | undefined;
    const events: string[] = [];
    const thread = { id: threadId, projectId, title: "Update greeting", worktreePath: cwd };
    const native: TovioTaskOps = {
      context: () =>
        Effect.succeed({
          lane,
          change: "chg:test",
          head: null,
          target: "trunk",
          origin,
          clean: !dirty,
          sync_enabled: true,
        }),
      prepare: (_, name, target) =>
        Effect.sync(() => {
          assert.equal(target, "trunk");
          lane = name;
          events.push("prepare");
          return {
            lane,
            change: "chg:test",
            head: null,
            target,
            origin,
            clean: true,
            sync_enabled: true,
          };
        }),
      receipt: () =>
        Effect.succeed(saved ? { found: true as const, result: saved } : { found: false as const }),
      save: (input) =>
        Effect.sync(() => {
          assert.equal(input.checkpoint, "checkpoint-2");
          events.push("commit");
          transcript = input.transcript;
          dirty = false;
          saved = {
            change: "chg:saved",
            commit: `blake3:${"a".repeat(64)}`,
            lane,
            transcript: input.transcript !== undefined,
            sealed: true,
          };
          return saved;
        }),
      publish: () =>
        publicationFails
          ? Effect.fail(
              new VcsUnsupportedOperationError({
                kind: "tovio",
                operation: "publish",
                detail: "Offline fixture",
              }),
            )
          : Effect.sync(() => {
              events.push("publish");
            }),
      sync: () =>
        Effect.sync(() => {
          events.push("pull");
          return { state: "synced" as const };
        }),
      undo: () =>
        Effect.sync(() => {
          events.push("undo");
          return {
            change: "chg:reversal",
            commit: `blake3:${"b".repeat(64)}`,
            lane,
            transcript: false,
            sealed: false,
          };
        }),
    };
    const driver = {
      tasks: native,
      status: () =>
        Effect.succeed({
          changes: [{ path: "note.txt", status: "modified" }],
          transcript_capture: policy,
        } as never),
      mutate: () =>
        Effect.sync(() => {
          events.push("proposal");
        }),
      inspect: () =>
        Effect.succeed({
          operation: "review",
          proposal: { change_id: "chg:saved", commit: "a".repeat(64) },
          webUrl: "https://example.test/proposal",
        }),
    };
    const layer = Workflows.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(VcsDriverRegistry)({
            resolve: () =>
              Effect.succeed({
                kind: "tovio",
                repository: { rootPath: cwd },
                driver: { tovio: driver },
              } as never),
            detect: () => Effect.succeed({ kind: "tovio" } as never),
          }),
          Layer.mock(ProjectStoreV2)({
            get: () => Effect.succeedSome({ projectId, workspaceRoot: cwd } as never),
          }),
          Layer.mock(ProjectionStoreV2)({
            getThreadRecords: (_threadId, _fields, filter) =>
              Effect.succeed({
                thread,
                runs:
                  filter?.runStatuses?.length &&
                  !filter.runStatuses.includes(completed ? "completed" : "running")
                    ? []
                    : [
                        {
                          id: runId,
                          threadId,
                          userMessageId: messageId,
                          rootNodeId: null,
                          ordinal: 2,
                          status: completed ? "completed" : "running",
                        },
                      ],
                messages: [
                  {
                    id: messageId,
                    threadId,
                    runId,
                    nodeId: null,
                    role: "user",
                    text: "Update the greeting",
                    streaming: false,
                  },
                  {
                    id: MessageId.make("task-reply-2"),
                    threadId,
                    runId,
                    nodeId: null,
                    role: "assistant",
                    text: "The greeting is updated and checked.",
                    streaming: false,
                  },
                ],
              }) as never,
            getThreadShell: () =>
              Effect.succeed({ activeRunId: completed ? null : runId } as never),
            getShellSnapshot: () => Effect.succeed({ threads: [], archivedThreads: [] } as never),
            getCheckpointContext: () =>
              Effect.succeed({
                runs: [],
                checkpointScopes: [],
                checkpoints: checkpointReady
                  ? [{ runId, status: "ready", ref: "checkpoint-2" }]
                  : [],
              } as never),
          }),
          Layer.mock(ServerSettingsService)({
            getSettings: Effect.succeed({
              ...DEFAULT_SERVER_SETTINGS,
              tovioAutomation: mode,
              tovioAttachTranscript: true,
              tovioTargetLane: "trunk",
            }),
          }),
          Layer.mock(TextGeneration)({
            generateCommitMessage: (input) =>
              Effect.sync(() => {
                assert.equal(input.contextOnly, true);
                assert.equal(input.stagedPatch, "");
                assert.ok(input.stagedSummary.includes("note.txt"));
                events.push("writer");
                return { subject: "Update greeting", body: "" };
              }),
          }),
          Sqlite.layerMemory,
        ),
      ),
    );
    yield* test({
      events,
      finish: () => {
        completed = true;
        dirty = true;
      },
      checkpoint: () => {
        checkpointReady = true;
      },
      failPublish: (value) => {
        publicationFails = value;
      },
      clearReceipt: () => {
        saved = null;
      },
      transcript: () => transcript,
      setOrigin: (value) => {
        origin = value;
      },
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

it.effect(
  "completed turns and clarifications do not publish without an explicit ready intent",
  () =>
    withFixture("after-task", (f) =>
      Effect.gen(function* () {
        const service = yield* Workflows.TovioTaskWorkflows;
        yield* service.beforeTurn(threadId);
        f.finish();
        f.checkpoint();
        yield* service.afterTurn(threadId, runId);
        assert.deepEqual(f.events, ["pull", "prepare"]);
      }),
    ),
);

it.effect("an explicit share can bind the first origin of an already saved local task", () =>
  withFixture("on-request", (f) =>
    Effect.gen(function* () {
      const service = yield* Workflows.TovioTaskWorkflows;
      f.setOrigin(null);
      yield* service.beforeTurn(threadId);
      f.finish();
      f.checkpoint();
      yield* service.request({ threadId, intent: "save", message: "Local task" });
      f.setOrigin("first-origin");
      const shared = yield* service.request({ threadId, intent: "share" });
      assert.equal(shared.phase, "complete");
      assert.equal(f.events.filter((event) => event === "commit").length, 1);
    }),
  ),
);

it.effect(
  "automatic completion waits for both final reply and checkpoint; retries reuse the saved receipt",
  () =>
    withFixture("after-task", (f) =>
      Effect.gen(function* () {
        const service = yield* Workflows.TovioTaskWorkflows;
        yield* service.beforeTurn(threadId);
        const waiting = yield* service.request({
          threadId,
          runId,
          intent: "ready",
          message: "Update greeting",
        });
        assert.equal(waiting.phase, "waiting");
        f.finish();
        yield* service.afterTurn(threadId, runId);
        assert.equal((yield* service.status(threadId)).phase, "waiting");
        f.checkpoint();
        f.failPublish(true);
        yield* service.afterTurn(threadId, runId);
        const failed = yield* service.status(threadId);
        assert.equal(failed.phase, "saved", JSON.stringify({ failed, events: f.events }));
        assert.deepEqual(f.events, ["pull", "prepare", "commit"]);
        assert.ok(f.transcript()?.includes("The greeting is updated and checked."));
        f.failPublish(false);
        yield* service.request({ threadId, intent: "retry" });
        yield* service.request({ threadId, intent: "retry" });
        assert.equal(f.events.filter((e) => e === "commit").length, 1);
        assert.equal(f.events.includes("proposal"), false);
      }),
    ),
);

it.effect(
  "on-request mode retains work locally until an explicit share and uses the agent message",
  () =>
    withFixture("on-request", (f) =>
      Effect.gen(function* () {
        const service = yield* Workflows.TovioTaskWorkflows;
        yield* service.beforeTurn(threadId);
        yield* service.request({ threadId, intent: "ready", message: "Update greeting" });
        f.finish();
        f.checkpoint();
        yield* service.afterTurn(threadId, runId);
        assert.equal(f.events.includes("commit"), false);
        const shared = yield* service.request({ threadId, intent: "share" });
        assert.equal(shared.phase, "complete", JSON.stringify({ shared, events: f.events }));
        assert.deepEqual(f.events, ["pull", "prepare", "commit", "publish", "proposal"]);
      }),
    ),
);

it.effect("a direct share uses the configured context-only writer", () =>
  withFixture("on-request", (f) =>
    Effect.gen(function* () {
      const service = yield* Workflows.TovioTaskWorkflows;
      yield* service.beforeTurn(threadId);
      f.finish();
      f.checkpoint();
      const shared = yield* service.request({ threadId, intent: "share" });
      assert.equal(shared.phase, "complete", JSON.stringify({ shared, events: f.events }));
      assert.deepEqual(f.events, ["pull", "prepare", "writer", "commit", "publish", "proposal"]);
    }),
  ),
);

it.effect.each([
  { policy: "full", requested: "prompt", expected: "prompt" },
  { policy: "prompt", requested: "full", expected: "prompt" },
  { policy: "off", requested: "full", expected: "off" },
  { policy: "full", requested: "project-default", expected: "full" },
] as const)(
  "uses $expected for a $requested override under $policy repository policy",
  ({ policy, requested, expected }) =>
    withFixture(
      "on-request",
      (f) =>
        Effect.gen(function* () {
          const service = yield* Workflows.TovioTaskWorkflows;
          yield* service.beforeTurn(threadId);
          f.finish();
          f.checkpoint();
          yield* service.request({ threadId, intent: "configure", transcriptMode: "off" });
          yield* service.request({ threadId, intent: "configure", transcriptMode: requested });
          const saved = yield* service.request({
            threadId,
            intent: "save",
            message: "Update greeting",
          });
          assert.equal(saved.transcriptMode, expected);
          assert.equal(f.transcript() !== undefined, expected !== "off");
          assert.equal(
            f.transcript()?.includes("The greeting is updated and checked.") ?? false,
            expected === "full",
          );
        }),
      policy,
    ),
);

it.effect(
  "a local-only task override suppresses automatic publication and transcript capture",
  () =>
    withFixture("after-task", (f) =>
      Effect.gen(function* () {
        const service = yield* Workflows.TovioTaskWorkflows;
        yield* service.beforeTurn(threadId);
        yield* service.request({
          threadId,
          intent: "configure",
          publication: "local-only",
          includeTranscript: false,
        });
        yield* service.request({ threadId, intent: "ready", message: "Update greeting" });
        f.finish();
        f.checkpoint();
        yield* service.afterTurn(threadId, runId);
        assert.equal(f.events.filter((event) => event === "commit").length, 1);
        assert.equal(f.events.includes("publish"), false);
        assert.equal(f.transcript(), undefined);
      }),
    ),
);
