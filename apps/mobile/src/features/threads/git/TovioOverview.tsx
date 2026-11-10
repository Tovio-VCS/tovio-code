import {
  type EnvironmentId,
  type ThreadId,
  type TovioStatus,
  type TovioTaskRequest,
  limitTovioTranscriptMode,
  tovioTranscriptLabels,
  tovioTranscriptModeFromLegacy,
} from "@t3tools/contracts";
import { useState, useTransition } from "react";
import { Linking, View } from "react-native";
import { AppText as Text } from "../../../components/ui/AppText";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useEnvironmentQuery } from "../../../state/query";
import { vcsEnvironment } from "../../../state/vcs";
import { tovioTaskPresentation } from "@t3tools/client-runtime/state/tovioTask";
import { TovioLegacyOverview } from "./TovioLegacyOverview";

type Props = {
  cwd: string;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  status: TovioStatus;
  canWrite: boolean;
  canReview: boolean;
  onOpenChanges: () => void;
};
export function TovioOverview(props: Props) {
  return props.status.task_workflow ? (
    <TaskOverview {...props} />
  ) : (
    <TovioLegacyOverview {...props} />
  );
}
function TaskOverview(props: Props) {
  const { environmentId, threadId, status, canWrite, onOpenChanges } = props;
  const task = useEnvironmentQuery(
    vcsEnvironment.tovioTaskStatus({ environmentId, input: { threadId } }),
  );
  const workflow = task.data;
  const [pending, startTransition] = useTransition();
  const [more, setMore] = useState(false);
  const [transcriptOptions, setTranscriptOptions] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runTask = useAtomCommand(vcsEnvironment.runTovioTask);
  const presentation = tovioTaskPresentation(workflow, status, pending);
  const { busy, url: openUrl } = presentation;
  const transcriptMode =
    workflow?.transcriptMode ?? tovioTranscriptModeFromLegacy(workflow?.attachTranscript ?? false);
  const effectiveTranscript = limitTovioTranscriptMode(transcriptMode, status.transcript_capture);
  const canSetTranscript =
    workflow != null && (workflow.transcriptConfigurable ?? workflow.commit == null);
  const run = (
    intent: TovioTaskRequest["intent"],
    options?: Pick<TovioTaskRequest, "publication" | "transcriptMode">,
  ) =>
    startTransition(async () => {
      setError(null);
      const result = await runTask({ environmentId, input: { threadId, intent, ...options } });
      if (result._tag !== "Success")
        setError("The task action could not finish. Your files are preserved.");
      else setTranscriptOptions(false);
    });
  return (
    <ListSection>
      <ListRow
        label={presentation.label}
        description={workflow?.detail ?? presentation.status}
        disabled={busy || (!canWrite && !openUrl) || !workflow}
        onPress={() => {
          if (openUrl) void Linking.openURL(openUrl);
          else run("share");
        }}
      />
      <ListRow
        label="Changes"
        description={`${status.changes.length} changed · ${status.conflicts.length} conflicted`}
        onPress={onOpenChanges}
      />
      <ListRow label="More actions" onPress={() => setMore(!more)} />
      {(task.error || error) && (
        <View className="px-3 py-2">
          <Text>{error ?? task.error}</Text>
        </View>
      )}
      {more && (
        <>
          <ListRow label="Save locally" disabled={busy || !canWrite} onPress={() => run("save")} />
          <ListRow
            label="Retry pending publication"
            disabled={busy || !canWrite || !workflow?.commit}
            onPress={() => run("retry")}
          />
          <ListRow
            label="Undo task locally"
            description="Leave shared history intact. The reversal stays local until explicitly shared."
            disabled={busy || !canWrite || !workflow?.commit || workflow.phase === "undone"}
            onPress={() => run("undo")}
          />
          <ListRow
            label="Keep this task local"
            disabled={busy || !canWrite}
            onPress={() => run("configure", { publication: "local-only" })}
          />
          <ListRow
            label="Task transcript"
            description={
              canSetTranscript
                ? tovioTranscriptLabels[effectiveTranscript] +
                  (effectiveTranscript !== transcriptMode ? " · Limited by repository policy" : "")
                : "Available before the task is saved"
            }
            disabled={busy || !canWrite || !canSetTranscript}
            onPress={() => setTranscriptOptions(!transcriptOptions)}
          />
          {transcriptOptions && canSetTranscript && (
            <>
              <ListRow
                label="Use project default"
                disabled={busy}
                onPress={() => run("configure", { transcriptMode: "project-default" })}
              />
              {(["off", "prompt", "full"] as const).map((mode) => (
                <ListRow
                  key={mode}
                  label={tovioTranscriptLabels[mode]}
                  disabled={busy}
                  onPress={() => run("configure", { transcriptMode: mode })}
                />
              ))}
            </>
          )}
          <View className="px-3 py-2">
            <Text>Lane {status.lane}</Text>
            <Text>Target {workflow?.target ?? "Choose in project settings"}</Text>
            <Text>Change {workflow?.change ?? status.change}</Text>
            <Text>Commit {workflow?.commit ?? status.head}</Text>
          </View>
          <TovioLegacyOverview {...props} />
        </>
      )}
    </ListSection>
  );
}
