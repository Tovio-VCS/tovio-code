import {
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2Run,
  type ThreadId,
  type TovioTranscriptMode,
  VcsUnsupportedOperationError,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const refuse = () =>
  new VcsUnsupportedOperationError({
    kind: "tovio",
    operation: "TovioTaskTranscript",
    detail:
      "This task's visible transcript is incomplete or too large. Choose a task-level transcript override before sharing.",
  });

export const encodeTaskTranscript = Effect.fn("TovioTaskTranscript.encode")(function* (input: {
  threadId: ThreadId;
  taskId: string;
  cwd: string;
  mode?: Exclude<TovioTranscriptMode, "off">;
  nodes?: ReadonlyArray<
    Pick<
      OrchestrationV2ExecutionNode,
      "id" | "threadId" | "runId" | "parentNodeId" | "rootNodeId" | "kind"
    >
  >;
  runs: ReadonlyArray<
    Pick<
      OrchestrationV2Run,
      "id" | "threadId" | "status" | "ordinal" | "userMessageId" | "rootNodeId"
    >
  >;
  messages: ReadonlyArray<
    Pick<
      OrchestrationV2ConversationMessage,
      | "id"
      | "threadId"
      | "runId"
      | "role"
      | "text"
      | "streaming"
      | "nodeId"
      | "senderThreadId"
      | "notification"
    >
  >;
}) {
  const header = yield* encodeJson({
    tovio_open_transcript: 1,
    session_id: input.taskId,
    cwd: input.cwd,
  }).pipe(Effect.mapError(refuse));
  const lines = [header];
  let bytes = Buffer.byteLength(header) + 1;
  let count = 0;
  for (const run of input.runs.toSorted((a, b) => a.ordinal - b.ordinal)) {
    if (run.threadId !== input.threadId || run.status !== "completed") continue;
    // Provider replies have their own assistant_message node beneath the root turn.
    // Tool, reasoning and delegated nodes cannot become transcript text merely by sharing a run.
    const replyNodes = new Set(
      (input.nodes ?? [])
        .filter(
          (node) =>
            node.kind === "assistant_message" &&
            node.threadId === input.threadId &&
            node.runId === run.id &&
            node.rootNodeId === run.rootNodeId &&
            node.parentNodeId === run.rootNodeId,
        )
        .map((node) => node.id),
    );
    const messages = input.messages.filter(
      (m) =>
        m.threadId === input.threadId &&
        m.runId === run.id &&
        m.senderThreadId === undefined &&
        m.notification === undefined &&
        (m.nodeId === null ||
          m.nodeId === run.rootNodeId ||
          (m.role === "assistant" && replyNodes.has(m.nodeId))) &&
        (m.role === "user" || m.role === "assistant"),
    );
    const prompt = messages.find((m) => m.id === run.userMessageId && m.role === "user");
    const promptOnly = input.mode === "prompt";
    if (
      !prompt ||
      prompt.streaming ||
      prompt.text.trim() === "" ||
      (!promptOnly && messages.some((m) => m.streaming))
    )
      return yield* refuse();
    const replies = messages.filter((m) => m.role === "assistant" && m.text.trim() !== "");
    if (!promptOnly && replies.length === 0) return yield* refuse();
    for (const message of promptOnly ? [prompt] : [prompt, ...replies]) {
      if (Buffer.byteLength(message.text) > 256 * 1024 || ++count > 512) return yield* refuse();
      const line = yield* encodeJson({
        role: message.role === "user" ? "human" : "agent",
        kind: message.role === "user" ? "prompt" : "output",
        text: message.text,
      }).pipe(Effect.mapError(refuse));
      bytes += Buffer.byteLength(line) + 1;
      if (bytes > 512 * 1024) return yield* refuse();
      lines.push(line);
    }
    if (promptOnly) break;
  }
  if (count === 0) return yield* refuse();
  return lines.join("\n") + "\n";
});
