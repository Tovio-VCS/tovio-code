import {
  type ModelSelection,
  type ServerSettings,
  VcsUnsupportedOperationError,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { TextGeneration } from "../textGeneration/TextGeneration.ts";
import {
  conventionalCommitsTextGenerationPolicy,
  customTextGenerationPolicy,
  repositoryConventionsTextGenerationPolicy,
} from "../textGeneration/TextGenerationPresets.ts";

export const prepareTaskMessage = Effect.fn("TovioTaskMessage.prepare")(function* (input: {
  cwd: string;
  lane: string;
  title: string;
  modelSelection: ModelSelection;
  style: ServerSettings["sourceControlWritingStyle"];
  changes: ReadonlyArray<{ path: string; status: string }>;
  recentSubjects: ReadonlyArray<string>;
}) {
  const generation = yield* TextGeneration;
  const policy =
    input.style.mode === "conventional_commits"
      ? conventionalCommitsTextGenerationPolicy
      : input.style.mode === "custom"
        ? customTextGenerationPolicy({ commitInstructions: input.style.customInstructions })
        : {
            ...repositoryConventionsTextGenerationPolicy,
            commitInstructions: [
              repositoryConventionsTextGenerationPolicy.commitInstructions,
              "Recent commit subjects:",
              ...input.recentSubjects,
            ].join("\n"),
          };
  const generated = yield* generation.generateCommitMessage({
    cwd: input.cwd,
    branch: input.lane,
    modelSelection: input.modelSelection,
    policy,
    stagedSummary: [
      `Completed task: ${input.title}`,
      ...input.changes.map((file) => `${file.status} ${file.path}`),
    ]
      .join("\n")
      .slice(0, 6000),
    // File bodies, including protected content, are never provided to the additional writer model.
    stagedPatch: "",
    contextOnly: true,
  });
  const message = [generated.subject.trim(), generated.body.trim()].filter(Boolean).join("\n\n");
  if (!message || Buffer.byteLength(message) > 8192)
    return yield* new VcsUnsupportedOperationError({
      kind: "tovio",
      operation: "prepareTaskMessage",
      detail:
        "The writer produced an empty or oversized message. Ask the agent to prepare a concise task message before retrying.",
    });
  return message;
});
