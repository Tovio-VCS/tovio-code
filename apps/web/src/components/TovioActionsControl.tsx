import {
  type EnvironmentId,
  type ThreadId,
  type TovioStatus,
  type TovioTaskRequest,
  limitTovioTranscriptMode,
  tovioTranscriptLabels,
  tovioTranscriptModeFromLegacy,
} from "@t3tools/contracts";
import { ChevronDownIcon, FileDiffIcon, Share2Icon, LoaderCircleIcon } from "lucide-react";
import { useState, useTransition } from "react";
import { useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { vcsEnvironment } from "../state/vcs";
import { tovioTaskPresentation } from "@t3tools/client-runtime/state/tovioTask";
import { ThreadDetailsControl } from "./chat/ThreadDetailsControl";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuTrigger } from "./ui/menu";
import { TovioLegacyActionsControl } from "./TovioLegacyActionsControl";
import { TovioProposals } from "./TovioProposals";

type Props = {
  cwd: string;
  environmentId: EnvironmentId;
  threadId?: ThreadId | undefined;
  status: TovioStatus;
  canWrite: boolean;
  showActions: boolean;
  showChanges: boolean;
  onOpenChanges?: (() => void) | undefined;
};
export function TovioActionsControl(props: Props) {
  return props.status.task_workflow && props.threadId ? (
    <TaskControls {...props} threadId={props.threadId} />
  ) : (
    <TovioLegacyActionsControl {...props} />
  );
}
function TaskControls({
  cwd,
  environmentId,
  threadId,
  status,
  canWrite,
  showActions,
  showChanges,
  onOpenChanges,
}: Props & { threadId: ThreadId }) {
  const query = useEnvironmentQuery(
    vcsEnvironment.tovioTaskStatus({ environmentId, input: { threadId } }),
  );
  const workflow = query.data;
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [reviews, setReviews] = useState(false);
  const [transcriptDraft, setTranscriptDraft] = useState<TovioTaskRequest["transcriptMode"]>();
  const [publication, setPublication] = useState<TovioTaskRequest["publication"]>(undefined);
  const runTask = useAtomCommand(vcsEnvironment.runTovioTask);
  const presentation = tovioTaskPresentation(workflow, status, pending);
  const { busy } = presentation;
  const transcriptMode =
    workflow?.transcriptMode ?? tovioTranscriptModeFromLegacy(workflow?.attachTranscript ?? false);
  const effectiveTranscript = limitTovioTranscriptMode(transcriptMode, status.transcript_capture);
  const canSetTranscript =
    workflow != null && (workflow.transcriptConfigurable ?? workflow.commit == null);
  const run = (intent: TovioTaskRequest["intent"]) =>
    startTransition(async () => {
      setError(null);
      const result = await runTask({
        environmentId,
        input: {
          threadId,
          intent,
          ...(canSetTranscript &&
          transcriptDraft !== undefined &&
          ["configure", "share", "save"].includes(intent)
            ? { transcriptMode: transcriptDraft }
            : {}),
          ...(publication === undefined ? {} : { publication }),
        },
      });
      if (result._tag !== "Success")
        setError(
          "The action could not complete. Your working files are preserved; check task status before retrying.",
        );
      else setTranscriptDraft(undefined);
    });
  const openUrl = presentation.url;
  const label = presentation.label;
  const quiet = error || query.error ? "Needs attention" : presentation.status;
  const detail = error ?? query.error ?? workflow?.detail;
  const showDetail = detail && detail !== quiet && detail !== `${quiet}.`;
  return (
    <div className="space-y-1" aria-label="Tovio source control">
      {showActions && (
        <>
          <div className="flex w-full items-center">
            <ThreadDetailsControl
              size="sm"
              variant="ghost"
              part="primary"
              disabled={busy || (!canWrite && !openUrl) || !workflow}
              onClick={() => {
                if (openUrl) window.open(openUrl, "_blank", "noopener,noreferrer");
                else run("share");
              }}
            >
              {busy ? (
                <LoaderCircleIcon className="size-3.5 animate-spin" />
              ) : (
                <Share2Icon className="size-3.5" />
              )}
              <span>{label}</span>
            </ThreadDetailsControl>
            <Menu>
              <MenuTrigger
                render={
                  <ThreadDetailsControl
                    size="sm"
                    variant="ghost"
                    part="secondary"
                    aria-label="More Tovio actions"
                  />
                }
                disabled={busy}
              >
                <ChevronDownIcon className="size-3.5" />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem disabled={!canWrite} onClick={() => run("save")}>
                  <MenuItemLabel>Save locally</MenuItemLabel>
                </MenuItem>
                <MenuItem disabled={!canWrite || !workflow?.commit} onClick={() => run("retry")}>
                  <MenuItemLabel>Retry pending publication</MenuItemLabel>
                </MenuItem>
                <MenuItem
                  disabled={!canWrite || !workflow?.commit || workflow.phase === "undone"}
                  onClick={() => run("undo")}
                >
                  <MenuItemLabel>Undo task locally</MenuItemLabel>
                </MenuItem>
                <MenuItem onClick={() => setReviews(!reviews)}>
                  <MenuItemLabel>Review proposals</MenuItemLabel>
                </MenuItem>
                <MenuItem onClick={() => setAdvanced(!advanced)}>
                  <MenuItemLabel>Task options and details</MenuItemLabel>
                </MenuItem>
              </MenuPopup>
            </Menu>
          </div>
          <p className="px-2.5 text-2xs text-muted-foreground" aria-live="polite">
            {quiet}
          </p>
        </>
      )}
      {showChanges && (
        <ThreadDetailsControl
          variant="ghost"
          size="sm"
          part="row"
          onClick={onOpenChanges}
          disabled={!onOpenChanges}
        >
          <FileDiffIcon className="size-3.5" />
          <span>Changes</span>
          <span className="ml-auto text-xs text-muted-foreground">
            {status.changes.length}
            {status.conflicts.length > 0 ? ` · ${status.conflicts.length} conflicts` : ""}
          </span>
        </ThreadDetailsControl>
      )}
      {showDetail && (
        <p className="px-2.5 text-xs leading-relaxed text-muted-foreground" role="status">
          {detail}
        </p>
      )}
      {advanced && (
        <div className="space-y-2 border-t border-border px-2.5 py-2 text-xs">
          <label className="flex items-center justify-between gap-2">
            Publication
            <select
              aria-label="Task publication"
              value={publication ?? "project-default"}
              onChange={(e) => setPublication(e.target.value as TovioTaskRequest["publication"])}
              className="max-w-44 rounded border border-input bg-background px-2 py-1"
            >
              <option value="project-default">Project default</option>
              <option value="local-only">Keep task local</option>
              <option value="later">Publish later</option>
            </select>
          </label>
          <label className="flex items-center justify-between gap-2">
            Task transcript
            <select
              aria-label="Task transcript"
              value={transcriptDraft ?? workflow?.transcriptOverride ?? "project-default"}
              onChange={(e) =>
                setTranscriptDraft(e.target.value as TovioTaskRequest["transcriptMode"])
              }
              className="min-w-0 max-w-[65%] rounded border border-input bg-background px-2 py-1"
              disabled={!canSetTranscript}
            >
              <option value="project-default">Project default</option>
              {Object.entries(tovioTranscriptLabels).map(([mode, label]) => (
                <option key={mode} value={mode}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <p className="text-muted-foreground">
            {workflow?.mode === "after-task"
              ? "Completed tasks publish automatically."
              : "Work stays local until you ask to share."}{" "}
            {canSetTranscript &&
              `Transcript for this task: ${tovioTranscriptLabels[effectiveTranscript]}.`}
            {canSetTranscript &&
              effectiveTranscript !== transcriptMode &&
              " Repository policy limits capture."}
          </p>
          <ThreadDetailsControl
            size="sm"
            variant="ghost"
            disabled={busy || !canWrite}
            onClick={() => run("configure")}
          >
            Apply task options
          </ThreadDetailsControl>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-muted-foreground">
            <dt>Lane</dt>
            <dd className="break-all font-mono">{status.lane}</dd>
            <dt>Target</dt>
            <dd>{workflow?.target ?? "Choose in project settings"}</dd>
            <dt>Change</dt>
            <dd className="break-all font-mono">{workflow?.change ?? status.change}</dd>
            <dt>Commit</dt>
            <dd className="break-all font-mono">{workflow?.commit ?? status.head}</dd>
          </dl>
          <details>
            <summary className="cursor-pointer py-1">Manual repository controls</summary>
            <TovioLegacyActionsControl
              cwd={cwd}
              environmentId={environmentId}
              threadId={threadId}
              status={status}
              canWrite={canWrite}
              showActions
              showChanges={false}
            />
          </details>
        </div>
      )}
      {reviews && (
        <TovioProposals
          cwd={cwd}
          environmentId={environmentId}
          canWrite={canWrite}
          taskTarget={workflow?.target ?? ""}
        />
      )}
    </div>
  );
}
