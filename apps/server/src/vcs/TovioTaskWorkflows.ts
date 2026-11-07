import {
  type RunId,
  type ThreadId,
  type TovioTaskRequest,
  type TovioTaskState,
  type TovioTranscriptMode,
  type ServerSettings as TaskSettings,
  limitTovioTranscriptMode,
  tovioTranscriptModeFromLegacy,
  VcsUnsupportedOperationError,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { sanitizeFeatureBranchName } from "@t3tools/shared/git";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { taskCheckoutIsExclusive } from "./TovioTaskSafety.ts";
import * as ServerSettings from "../serverSettings.ts";
import { TextGeneration } from "../textGeneration/TextGeneration.ts";
import { withWorkspaceLease } from "../workspace/workspaceLease.ts";
import { VcsDriverRegistry } from "./VcsDriverRegistry.ts";
import { encodeTaskTranscript } from "./TovioTaskTranscript.ts";
import * as Store from "./TovioTaskStore.ts";
import { TovioTaskHooks } from "./TovioTaskHooks.ts";
import { prepareTaskMessage } from "./TovioTaskMessage.ts";
import { taskWorkflowInstructions } from "./TovioTaskInstructions.ts";

const refuse = (detail: string) =>
  new VcsUnsupportedOperationError({ kind: "tovio", operation: "TovioTaskWorkflows", detail });
const isTaskRefusal = Schema.is(VcsUnsupportedOperationError);
const failure = (error: unknown) =>
  isTaskRefusal(error)
    ? error
    : refuse(
        "The task could not finish safely. Your work is preserved. Check repository access and retry the pending action.",
      );

const projectTranscriptMode = (settings: TaskSettings) =>
  settings.tovioTranscriptMode ?? tovioTranscriptModeFromLegacy(settings.tovioAttachTranscript);

const taskTranscriptMode = (settings: TaskSettings, record?: Store.TaskRecord | null) =>
  record?.transcriptMode ??
  (record?.transcriptOverride === undefined && record
    ? tovioTranscriptModeFromLegacy(record.attachTranscript)
    : (record?.transcriptOverride ?? projectTranscriptMode(settings)));

export const make = Effect.gen(function* () {
  const registry = yield* VcsDriverRegistry;
  const projections = yield* ProjectionStoreV2;
  const projects = yield* ProjectStoreV2;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const sql = yield* SqlClient.SqlClient;
  const store = yield* Store.make;
  const updates = yield* PubSub.unbounded<ThreadId>();

  const resolve = Effect.fn("TovioTaskWorkflows.resolve")(function* (threadId: ThreadId) {
    const { thread } = yield* projections.getThreadRecords(threadId, []);
    const project = yield* projects.get(thread.projectId);
    if (Option.isNone(project)) return yield* refuse("This task's project is unavailable.");
    const cwd = yield* fileSystem.realPath(thread.worktreePath ?? project.value.workspaceRoot);
    const handle = yield* registry.resolve({ cwd });
    if (path.relative(cwd, handle.repository.rootPath) !== "")
      return yield* refuse("Open this chat at the Tovio checkout root.");
    const driver = handle.driver.tovio;
    if (!driver?.tasks)
      return yield* refuse("This checkout needs a Tovio CLI with the task workflow contract.");
    const native = yield* driver.tasks.context(cwd);
    const serverSettings = yield* settingsService.getSettings;
    const settings = resolveProjectSettings(serverSettings, thread.projectId).settings;
    return { thread, cwd, driver, tasks: driver.tasks, native, settings, serverSettings };
  });

  const state = (
    resolved: Effect.Success<ReturnType<typeof resolve>>,
    record: Store.TaskRecord | undefined,
    syncState = "idle",
    transcriptRecord: Store.TaskRecord | null | undefined = record,
  ): TovioTaskState => ({
    capable: true,
    mode: resolved.settings.tovioAutomation,
    attachTranscript: taskTranscriptMode(resolved.settings, transcriptRecord) !== "off",
    transcriptMode: taskTranscriptMode(resolved.settings, transcriptRecord),
    transcriptOverride: transcriptRecord?.transcriptOverride ?? null,
    transcriptConfigurable: transcriptRecord?.receipt == null,
    target: record?.target ?? (resolved.settings.tovioTargetLane || resolved.native.target),
    phase: record?.phase ?? "idle",
    operationId: record?.id ?? null,
    change: record?.receipt?.change ?? null,
    commit: record?.receipt?.commit ?? null,
    proposalId: record?.proposalId ?? null,
    proposalUrl: record?.proposalUrl ?? null,
    detail: record?.detail ?? null,
    syncState,
  });
  const status = Effect.fn("TovioTaskWorkflows.status")(function* (threadId: ThreadId) {
    const resolved = yield* resolve(threadId);
    const ledger = Option.getOrUndefined(yield* store.ledger(threadId));
    const record = Option.getOrUndefined(yield* store.latest(threadId));
    if (record?.receipt) {
      const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], {
        runStatuses: [],
        includeLatestRun: true,
      });
      if (runs[0] && runs[0].id !== record.runId && runs[0].delegatedTaskId === undefined)
        return state(resolved, record, ledger?.syncState, null);
    }
    return state(resolved, record, ledger?.syncState);
  }, Effect.mapError(failure));
  const persist = (record: Store.TaskRecord) =>
    store.save(record).pipe(Effect.tap(() => PubSub.publish(updates, record.threadId)));
  const isolated = (resolved: Effect.Success<ReturnType<typeof resolve>>) =>
    taskCheckoutIsExclusive(resolved.thread, resolved.cwd).pipe(
      Effect.provideService(ProjectionStoreV2, projections),
      Effect.provideService(ProjectStoreV2, projects),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );

  const execute = Effect.fn("TovioTaskWorkflows.execute")(function* (initial: Store.TaskRecord) {
    let record = initial;
    const resolved = yield* resolve(record.threadId);
    const { tasks, driver, cwd, thread } = resolved;
    const set = (patch: Partial<Store.TaskRecord>) => {
      record = { ...record, ...patch };
      return persist(record);
    };
    const perform = Effect.gen(function* () {
      const { runs } = yield* projections.getThreadRecords(record.threadId, ["runs"], {
        runIds: [record.runId],
      });
      const run = runs[0];
      const shell = yield* projections.getThreadShell(thread.id);
      if (run && ["interrupted", "failed", "cancelled", "rolled_back"].includes(run.status))
        return yield* set({
          phase: "blocked",
          detail:
            "The task did not complete. Ask the agent to finish the work before saving or sharing it.",
        });
      if (
        !run ||
        run.status !== "completed" ||
        (shell?.activeRunId != null && shell.activeRunId !== record.runId)
      ) {
        return yield* set({
          phase: "waiting",
          detail: "Waiting for the completed reply and checkpoint.",
        });
      }
      if (!(yield* isolated(resolved)))
        return yield* refuse(
          "Another chat shares this checkout. Use an isolated checkout before saving or sharing the task.",
        );
      let ledger = Option.getOrUndefined(yield* store.ledger(record.threadId));
      if (
        !ledger ||
        ledger.lane !== record.lane ||
        resolved.native.lane !== record.lane ||
        resolved.native.origin !== record.origin ||
        resolved.native.target !== record.target
      ) {
        return yield* refuse(
          "The checkout, task lane, or origin changed. Return to the task checkout before retrying.",
        );
      }
      // Recover the native commit/undo receipt before considering any new write.
      const prior = yield* tasks.receipt(cwd, record.id);
      if (prior.found && prior.result && record.receipt === null)
        yield* set({ receipt: prior.result, phase: "saved" });
      if (prior.found && prior.undo && record.receipt?.commit !== prior.undo.commit) {
        ledger = { ...ledger, undoPending: true };
        yield* store.saveLedger(thread.id, ledger);
        yield* set({ receipt: prior.undo, phase: "undone" });
      }
      if (record.undoRequested) {
        ledger = { ...ledger, undoPending: true };
        yield* store.saveLedger(thread.id, ledger);
        const undone = prior.found && prior.undo ? prior.undo : yield* tasks.undo(cwd, record.id);
        return yield* set({
          phase: "undone",
          receipt: undone,
          detail:
            "Task undone locally. Shared history is unchanged; sharing this reversal requires an explicit request.",
        });
      }
      if (record.receipt === null) {
        const context = yield* projections.getCheckpointContext(record.threadId);
        const checkpoint = context.checkpoints.find(
          (c) => c.runId === record.runId && c.status === "ready",
        );
        if (!checkpoint)
          return yield* set({
            phase: "waiting",
            detail: "Waiting for the completed task checkpoint.",
          });
        if (resolved.native.clean)
          return yield* set({ phase: "complete", detail: "No working changes to save." });
        const preferredTranscript = taskTranscriptMode(resolved.settings, record);
        const summary =
          record.message === null || preferredTranscript !== "off"
            ? yield* driver.status(cwd)
            : undefined;
        const transcriptMode = limitTovioTranscriptMode(
          preferredTranscript,
          summary?.transcript_capture,
        );
        let message = record.message;
        if (message === null) {
          message = yield* prepareTaskMessage({
            cwd,
            lane: record.lane,
            title: thread.title,
            changes: summary?.changes ?? [],
            recentSubjects: resolved.native.recent_subjects ?? [],
            style: resolved.settings.sourceControlWritingStyle,
            modelSelection: ServerSettings.resolveSourceControlWriterModelSelection(
              resolved.serverSettings,
              undefined,
              thread.projectId,
            ),
          }).pipe(Effect.provideService(TextGeneration, textGeneration));
        }
        yield* set({
          phase: "saving",
          checkpoint: checkpoint.ref,
          message,
          detail: null,
          transcriptMode,
          attachTranscript: transcriptMode !== "off",
        });
        let transcript: string | undefined;
        if (transcriptMode !== "off") {
          const history = yield* projections.getThreadRecords(record.threadId, ["runs"], {
            runStatuses: ["completed"],
          });
          const completed = history.runs.filter(
            (r) => r.ordinal > record.transcriptAfter && r.ordinal <= record.ordinal,
          );
          const eligible =
            transcriptMode === "prompt"
              ? completed.toSorted((a, b) => a.ordinal - b.ordinal).slice(0, 1)
              : completed;
          const { messages } = yield* projections.getThreadRecords(record.threadId, ["messages"], {
            messageRunIds: eligible.map((r) => r.id),
            messageRoles: transcriptMode === "prompt" ? ["user"] : ["user", "assistant"],
          });
          const nodes =
            transcriptMode === "prompt"
              ? []
              : (yield* projections.getThreadRecords(record.threadId, ["nodes"], {
                  nodeIds: messages.flatMap((message) =>
                    message.nodeId === null ? [] : [message.nodeId],
                  ),
                })).nodes;
          transcript = yield* encodeTaskTranscript({
            threadId: record.threadId,
            taskId: record.id,
            cwd,
            mode: transcriptMode,
            runs: eligible,
            messages,
            nodes,
          });
        }
        const receipt = yield* tasks.save({
          cwd,
          id: record.id,
          checkpoint: record.checkpoint!,
          message: record.message!,
          ...(transcript === undefined ? {} : { transcript }),
        });
        record = { ...record, receipt, phase: "saved" };
        ledger = { ...ledger, lastCommitOrdinal: record.ordinal };
        yield* sql.withTransaction(
          Effect.all([store.save(record), store.saveLedger(thread.id, ledger)]),
        );
        yield* PubSub.publish(updates, thread.id);
      }
      // A recovered commit advances the capture boundary too, without another commit.
      if (ledger.lastCommitOrdinal < record.ordinal) {
        ledger = { ...ledger, lastCommitOrdinal: record.ordinal };
        yield* store.saveLedger(thread.id, ledger);
      }
      if (!record.publish || (ledger.undoPending && !record.share)) {
        return yield* set({
          phase: "saved",
          detail: ledger.undoPending
            ? "Saved locally. Explicitly share the local reversal before publishing more work."
            : "Saved locally.",
        });
      }
      yield* set({ phase: "publishing", detail: null });
      yield* tasks.publish(cwd, record.id, prior.found && prior.undo != null);
      yield* set({ phase: "published" });
      if (ledger.undoPending) {
        ledger = { ...ledger, undoPending: false };
        yield* store.saveLedger(thread.id, ledger);
      }
      if (!record.share && !ledger.proposalId)
        return yield* set({ phase: "complete", detail: "Published. Share for review when ready." });
      if (ledger.proposalId) {
        const linked = yield* driver.inspect({
          cwd,
          operation: "review",
          proposal: ledger.proposalId,
        });
        if (linked.operation === "review" && ["closed", "landed"].includes(linked.proposal.state)) {
          ledger = { ...ledger, proposalId: null, proposalUrl: null };
          yield* store.saveLedger(thread.id, ledger);
          yield* set({ proposalId: null, proposalUrl: null });
          if (!record.share)
            return yield* set({
              phase: "complete",
              detail:
                "Published. The previous proposal is finished; share to start another review.",
            });
        }
      }
      if (!record.target || !record.receipt)
        return yield* refuse(
          "Select the repository's target lane in project settings before sharing for review.",
        );
      yield* set({ phase: "proposing" });
      const proposalId = ledger.proposalId ?? `prop:${record.id}`;
      // Native propose reconciles its durable draft before retrying; amendment uses the same exact receipt.
      yield* driver.mutate({
        cwd,
        action: {
          kind: "propose",
          change: record.receipt.change,
          commit: record.receipt.commit,
          ...(record.origin ? { origin: record.origin } : {}),
          target: record.target,
          requestId: `prop:${record.id}`,
          ...(ledger.proposalId ? { amend: ledger.proposalId } : {}),
        },
      });
      const review = yield* driver.inspect({ cwd, operation: "review", proposal: proposalId });
      if (
        review.operation !== "review" ||
        review.proposal.change_id !== record.receipt.change ||
        review.proposal.commit !== record.receipt.commit.replace(/^blake3:/u, "")
      )
        return yield* refuse(
          "The proposal could not be associated with this exact task commit. Refresh before retrying.",
        );
      ledger = { ...ledger, proposalId, proposalUrl: review.webUrl ?? null };
      yield* store.saveLedger(thread.id, ledger);
      yield* set({
        phase: "complete",
        proposalId,
        proposalUrl: review.webUrl ?? null,
        detail: "Published for review.",
      });
    });
    yield* perform.pipe(
      Effect.catch((error) =>
        set({
          phase: record.receipt ? "saved" : "blocked",
          detail: record.receipt
            ? `Saved locally · publication pending. ${failure(error).detail}`
            : failure(error).detail,
        }),
      ),
    );
    return record;
  });

  const request = Effect.fn("TovioTaskWorkflows.request")(function* (input: TovioTaskRequest) {
    const resolved = yield* resolve(input.threadId);
    return yield* withWorkspaceLease(
      resolved.cwd,
      Effect.gen(function* () {
        const current = yield* resolve(input.threadId);
        const { runs } = yield* projections.getThreadRecords(input.threadId, ["runs"], {
          runStatuses: [],
          includeLatestRun: true,
        });
        const run = runs[0];
        if (
          !run ||
          (input.runId !== undefined && input.runId !== run.id) ||
          run.delegatedTaskId !== undefined
        )
          return yield* refuse("This action requires the current top-level task.");
        let record = Option.getOrUndefined(yield* store.latest(input.threadId));
        const ledger = Option.getOrUndefined(yield* store.ledger(input.threadId));
        if (!ledger)
          return yield* refuse(
            "Set a target lane and start a new task before using the task workflow.",
          );
        const resumeSaved =
          record?.receipt != null &&
          (["undo", "retry", "publish"].includes(input.intent) ||
            (input.intent === "share" && current.native.clean));
        if (input.intent === "undo" && run.status !== "completed")
          return yield* refuse("Wait for the active task to finish before undoing saved work.");
        if (!resumeSaved && record?.runId !== run.id) {
          const id = (yield* random.uuidV4()).replaceAll("-", "");
          record = {
            id,
            threadId: input.threadId,
            projectId: current.thread.projectId,
            runId: run.id,
            ordinal: run.ordinal,
            cwd: current.cwd,
            lane: ledger.lane,
            origin: ledger.origin,
            target: input.target ?? ledger.target,
            phase: "waiting",
            request: input,
            message: input.message ?? null,
            checkpoint: null,
            transcriptAfter: ledger.lastCommitOrdinal,
            attachTranscript: projectTranscriptMode(current.settings) !== "off",
            transcriptOverride: null,
            publish: false,
            automate: current.settings.tovioAutomation === "after-task",
            share: false,
            receipt: null,
            proposalId: ledger.proposalId,
            proposalUrl: ledger.proposalUrl,
            detail: null,
            undoRequested: false,
          };
        }
        if (record === undefined) return yield* refuse("No saved task was found for this action.");
        if (
          record.receipt &&
          (input.message !== undefined ||
            input.includeTranscript !== undefined ||
            input.transcriptMode !== undefined)
        )
          return yield* refuse(
            "This task is already saved. Its message and transcript cannot change on a publication retry.",
          );
        const explicitShare = input.intent === "share" || input.intent === "publish";
        // A local repository may gain its first origin after saving. Only an explicit
        // sharing action may bind that destination; a background retry cannot choose it.
        if (
          explicitShare &&
          record.origin === null &&
          ledger.origin === null &&
          current.native.origin !== null
        ) {
          record = { ...record, origin: current.native.origin };
          yield* store.saveLedger(input.threadId, { ...ledger, origin: current.native.origin });
        }
        const publication =
          input.publication ?? (explicitShare ? "project-default" : record.request.publication);
        const local =
          publication === "local-only" || publication === "later" || input.intent === "save";
        const transcriptOverride: TovioTranscriptMode | null | undefined =
          input.transcriptMode === "project-default"
            ? null
            : (input.transcriptMode ??
              (input.includeTranscript === undefined
                ? undefined
                : tovioTranscriptModeFromLegacy(input.includeTranscript)));
        record = {
          ...record,
          request: { ...input, ...(publication === undefined ? {} : { publication }) },
          message: input.message ?? record.message,
          ...(transcriptOverride === undefined
            ? {}
            : {
                transcriptOverride,
                transcriptMode: undefined,
                attachTranscript:
                  (transcriptOverride ?? projectTranscriptMode(current.settings)) !== "off",
              }),
          publish: local
            ? false
            : record.publish ||
              explicitShare ||
              (input.intent === "ready" && current.settings.tovioAutomation === "after-task"),
          share: record.share || input.intent === "share",
          undoRequested:
            input.intent === "undo" || (input.intent === "retry" && record.undoRequested),
          detail: null,
          automate:
            input.intent === "ready"
              ? current.settings.tovioAutomation === "after-task"
              : record.automate,
        };
        if (input.intent === "configure") {
          yield* persist(record);
          return state(current, record);
        }
        if (
          input.intent === "ready" &&
          current.settings.tovioAutomation === "on-request" &&
          !record.publish
        ) {
          record = {
            ...record,
            phase: "waiting",
            detail: "Work ready. Share for review or save locally when you choose.",
          };
          yield* persist(record);
          return state(current, record);
        }
        yield* persist(record);
        return state(current, yield* execute(record));
      }),
    );
  }, Effect.mapError(failure));

  const beforeTurn = Effect.fn("TovioTaskWorkflows.beforeTurn")(
    function* (threadId: ThreadId) {
      const { thread } = yield* projections.getThreadRecords(threadId, []);
      const project = yield* projects.get(thread.projectId);
      if (Option.isNone(project)) return;
      const handle = yield* registry.detect({
        cwd: thread.worktreePath ?? project.value.workspaceRoot,
      });
      if (handle?.kind !== "tovio") return;
      const resolved = yield* resolve(threadId);
      if (!(yield* isolated(resolved))) return;
      const ledger = Option.getOrUndefined(yield* store.ledger(threadId));
      // No network mutations while dirty, or while another chat owns the checkout.
      if (resolved.native.clean) yield* resolved.tasks.sync(resolved.cwd).pipe(Effect.ignore);
      if (ledger) return;
      const target = resolved.settings.tovioTargetLane || resolved.native.target;
      if (!target) return;
      const lane = sanitizeFeatureBranchName(
        `${resolved.settings.branchNamePrefix}/${thread.title}-${thread.id.slice(-8)}`,
      );
      const prepared = yield* resolved.tasks.prepare(resolved.cwd, lane, target);
      const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], {
        runStatuses: ["completed"],
      });
      const previous = Math.max(0, ...runs.map((run) => run.ordinal));
      yield* store.saveLedger(threadId, {
        lane: prepared.lane,
        target,
        origin: prepared.origin,
        lastCommitOrdinal: previous,
        proposalId: null,
        proposalUrl: null,
        undoPending: false,
        syncState: "idle",
      });
    },
    (effect) => Effect.ignore(effect),
  );
  const afterTurn = Effect.fn("TovioTaskWorkflows.afterTurn")(
    function* (threadId: ThreadId, runId: RunId) {
      const record = Option.getOrUndefined(yield* store.latest(threadId));
      if (!record || record.runId !== runId || record.request.intent === "configure") return;
      if (record.request.intent === "ready" && !record.automate) {
        yield* persist({
          ...record,
          phase: "ready",
          detail: "Work ready. Share for review or save locally when you choose.",
        });
        return;
      }
      yield* withWorkspaceLease(record.cwd, execute(record));
    },
    (effect) => Effect.ignore(effect),
  );
  const recover = store.pending.pipe(
    Effect.flatMap((records) =>
      Effect.forEach(
        records,
        (record) =>
          record.request.intent === "configure" ||
          (record.request.intent === "ready" && !record.automate)
            ? Effect.void
            : withWorkspaceLease(record.cwd, execute(record)).pipe(Effect.ignore),
        { discard: true },
      ),
    ),
  );

  const refreshIdle = Effect.gen(function* () {
    for (const { threadId } of yield* store.ledgerEntries) {
      yield* Effect.gen(function* () {
        const resolved = yield* resolve(threadId);
        yield* withWorkspaceLease(
          resolved.cwd,
          Effect.gen(function* () {
            const ledger = Option.getOrUndefined(yield* store.ledger(threadId));
            if (!ledger) return;
            const shell = yield* projections.getThreadShell(threadId);
            if (!shell || shell.archivedAt !== null || shell.deletedAt !== null) return;
            const active = shell.activeRunId !== null || !(yield* isolated(resolved));
            const syncState = active
              ? "deferred_active"
              : (yield* resolved.tasks.sync(resolved.cwd)).state;
            if (syncState === ledger.syncState || syncState === "throttled") return;
            yield* store.saveLedger(threadId, { ...ledger, syncState });
            yield* PubSub.publish(updates, threadId);
          }),
        );
      }).pipe(Effect.ignore);
    }
  });
  const start = Effect.gen(function* () {
    yield* recover.pipe(Effect.ignore, Effect.forkScoped);
    yield* refreshIdle.pipe(Effect.repeat(Schedule.spaced("2 minutes")), Effect.forkScoped);
  });

  const instructions = Effect.fn("TovioTaskWorkflows.instructions")(
    function* (threadId: ThreadId) {
      if (Option.isNone(yield* store.ledger(threadId))) return "";
      const resolved = yield* resolve(threadId);
      return taskWorkflowInstructions(resolved.settings.tovioAutomation);
    },
    Effect.orElseSucceed(() => ""),
  );

  return {
    request,
    status,
    beforeTurn,
    afterTurn,
    instructions,
    recover,
    start,
    stream: (threadId: ThreadId) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const subscription = yield* PubSub.subscribe(updates);
          return Stream.concat(
            Stream.fromEffect(status(threadId)),
            Stream.fromSubscription(subscription).pipe(
              Stream.filter((id) => id === threadId),
              Stream.mapEffect(() => status(threadId)),
            ),
          );
        }),
      ),
  };
});

export class TovioTaskWorkflows extends Context.Service<
  TovioTaskWorkflows,
  Effect.Success<typeof make>
>()("t3/vcs/TovioTaskWorkflows") {}
export const layer = Layer.effect(TovioTaskWorkflows, make);
export const layerHooks = Layer.effect(
  TovioTaskHooks,
  Effect.gen(function* () {
    const service = yield* TovioTaskWorkflows;
    return {
      beforeTurn: service.beforeTurn,
      afterTurn: service.afterTurn,
      instructions: service.instructions,
    };
  }),
);
