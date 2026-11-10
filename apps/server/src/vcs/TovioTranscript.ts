import { type TovioMutateInput, VcsUnsupportedOperationError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { threadWorkspaceRoot } from "../project/threadWorkspaceRoot.ts";

// Bound the input before spawning the CLI. Reject oversize chat instead of storing a partial turn.
const MAX_MESSAGE_BYTES = 256 * 1024;
const MAX_TRANSCRIPT_BYTES = 512 * 1024;
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const refusal = (detail: string) =>
  new VcsUnsupportedOperationError({ kind: "tovio", operation: "TovioTranscript.capture", detail });

type TranscriptSelection = NonNullable<
  Extract<TovioMutateInput["action"], { kind: "commit" }>["transcript"]
>;

export const capture = Effect.fn("TovioTranscript.capture")(function* (
  { threadId, includeReplies }: TranscriptSelection,
  root: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const threads = yield* ThreadManagementService;
  const wrongWorkspace = () => refusal("The selected chat does not belong to this Tovio checkout.");
  const cwd = yield* threadWorkspaceRoot(threadId);
  if (cwd === undefined) return yield* wrongWorkspace();
  const [threadRoot, repositoryRoot] = yield* Effect.all([
    fs.realPath(cwd),
    fs.realPath(root),
  ]).pipe(Effect.mapError(wrongWorkspace));
  if (path.relative(repositoryRoot, threadRoot) !== "") return yield* wrongWorkspace();

  const unavailable = () => refusal("The selected chat's latest turn could not be read.");
  // Read only the latest run and its own conversation messages. No inherited chat history,
  // hidden context, tool traffic, reasoning, or attachment bodies leave the T3 store.
  const { runs } = yield* threads
    .getThreadRecords(threadId, ["runs"], { runStatuses: [], includeLatestRun: true })
    .pipe(Effect.mapError(unavailable));
  const run = runs[0];
  if (run?.status !== "completed") {
    return yield* refusal("Complete an agent turn in this chat before attaching it.");
  }
  const { messages } = yield* threads
    .getThreadRecords(threadId, ["messages"], {
      messageRunIds: [run.id],
      messageRoles: includeReplies ? ["user", "assistant"] : ["user"],
    })
    .pipe(Effect.mapError(unavailable));
  const prompt = messages.find(
    (message) => message.id === run.userMessageId && message.role === "user",
  );
  const replies = messages.filter(
    (message) => message.role === "assistant" && !message.streaming && message.text.trim() !== "",
  );
  if (
    prompt === undefined ||
    prompt.text.trim() === "" ||
    (includeReplies && replies.length === 0)
  ) {
    return yield* refusal(
      includeReplies
        ? "The latest turn needs a text prompt and a completed agent reply."
        : "The latest turn has no text prompt to attach.",
    );
  }

  const header = yield* encodeJson({
    tovio_open_transcript: 1,
    session_id: run.id,
    cwd: repositoryRoot,
  }).pipe(Effect.mapError(unavailable));
  const lines = [header];
  let bytes = Buffer.byteLength(header) + 1;
  for (const message of [prompt, ...replies]) {
    if (Buffer.byteLength(message.text) > MAX_MESSAGE_BYTES) {
      return yield* refusal("The latest agent turn is too large to attach. Commit without it.");
    }
    const line = yield* encodeJson({
      role: message.role === "user" ? "human" : "agent",
      kind: message.role === "user" ? "prompt" : "output",
      text: message.text,
    }).pipe(Effect.mapError(unavailable));
    bytes += Buffer.byteLength(line) + 1;
    if (bytes > MAX_TRANSCRIPT_BYTES) {
      return yield* refusal("The latest agent turn is too large to attach. Commit without it.");
    }
    lines.push(line);
  }
  return lines.join("\n") + "\n";
});
