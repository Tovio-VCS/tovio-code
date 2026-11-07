import { assert, it } from "@effect/vitest";
import { MessageId, NodeId, RunId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { encodeTaskTranscript } from "./TovioTaskTranscript.ts";

const threadId = ThreadId.make("local-chat");
const run = (ordinal: number) => ({
  id: RunId.make(`run-${ordinal}`),
  ordinal,
  threadId,
  userMessageId: MessageId.make(`prompt-${ordinal}`),
  rootNodeId: NodeId.make(`root-${ordinal}`),
  status: "completed" as const,
});
const turn = (ordinal: number) => [
  {
    id: MessageId.make(`prompt-${ordinal}`),
    threadId,
    runId: RunId.make(`run-${ordinal}`),
    nodeId: null,
    role: "user" as const,
    text: `Prompt ${ordinal}`,
    streaming: false,
  },
  {
    id: MessageId.make(`reply-${ordinal}`),
    threadId,
    runId: RunId.make(`run-${ordinal}`),
    nodeId: NodeId.make(`reply-node-${ordinal}`),
    role: "assistant" as const,
    text: `Reply ${ordinal}`,
    streaming: false,
  },
];
it.effect(
  "captures ordered local visible turns without inherited, hidden, delegated, or failed output",
  () =>
    Effect.gen(function* () {
      const input = {
        threadId,
        taskId: "task",
        cwd: "/repo",
        runs: [run(2), run(1), { ...run(3), status: "failed" as const }],
        nodes: [1, 2, 3].map((ordinal) => ({
          id: NodeId.make(`reply-node-${ordinal}`),
          threadId,
          runId: run(ordinal).id,
          parentNodeId: run(ordinal).rootNodeId,
          rootNodeId: run(ordinal).rootNodeId,
          kind: "assistant_message" as const,
        })),
        messages: [
          ...turn(2),
          ...turn(1),
          ...turn(3),
          {
            ...turn(1)[1]!,
            id: MessageId.make("inherited"),
            threadId: ThreadId.make("parent-chat"),
            text: "INHERITED_BODY",
          },
          {
            ...turn(1)[1]!,
            id: MessageId.make("hidden"),
            role: "system" as const,
            text: "HIDDEN_BODY",
          },
          {
            ...turn(1)[1]!,
            id: MessageId.make("delegated"),
            nodeId: NodeId.make("child-node"),
            text: "CHILD_TOOL_DUMP",
          },
        ],
      };
      const encoded = yield* encodeTaskTranscript(input);
      assert.deepEqual(
        encoded
          .trim()
          .split("\n")
          .slice(1)
          .map((line) => JSON.parse(line).text),
        ["Prompt 1", "Reply 1", "Prompt 2", "Reply 2"],
      );
      assert.equal(/INHERITED|HIDDEN|CHILD/u.test(encoded), false);
      const promptOnly = yield* encodeTaskTranscript({ ...input, mode: "prompt" });
      assert.deepEqual(
        promptOnly
          .trim()
          .split("\n")
          .slice(1)
          .map((line) => JSON.parse(line)),
        [{ role: "human", kind: "prompt", text: "Prompt 1" }],
      );
    }),
);
it.effect("refuses streaming or incomplete turns rather than attaching a partial reply", () =>
  Effect.gen(function* () {
    for (const messages of [[turn(1)[0]!], [turn(1)[0]!, { ...turn(1)[1]!, streaming: true }]]) {
      const error = yield* encodeTaskTranscript({
        threadId,
        taskId: "task",
        cwd: "/repo",
        runs: [run(1)],
        nodes: [
          {
            id: NodeId.make("reply-node-1"),
            threadId,
            runId: run(1).id,
            parentNodeId: run(1).rootNodeId,
            rootNodeId: run(1).rootNodeId,
            kind: "assistant_message" as const,
          },
        ],
        messages,
      }).pipe(Effect.flip);
      assert.equal(error._tag, "VcsUnsupportedOperationError");
    }
  }),
);
