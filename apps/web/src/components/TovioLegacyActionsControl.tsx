import {
  TOVIO_FORGE_PROVIDER_KIND,
  VcsUnsupportedOperationError,
  type EnvironmentId,
  type ThreadId,
  type TovioInspectResult,
  type TovioMutateInput,
  type TovioStatus,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { Check, Copy } from "lucide";
import { useState, useTransition } from "react";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { useEnvironmentQuery } from "../state/query";
import { sourceControlEnvironment } from "../state/sourceControl";
import { useAtomCommand } from "../state/use-atom-command";
import { vcsEnvironment } from "../state/vcs";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { MorphIcon } from "./MorphIcon";
import { TovioProposals } from "./TovioProposals";

const isTovioRefusal = Schema.is(VcsUnsupportedOperationError);

export function TovioLegacyActionsControl({
  cwd,
  environmentId,
  threadId,
  status,
  canWrite,
  showActions,
  showChanges,
}: {
  cwd: string;
  environmentId: EnvironmentId;
  threadId?: ThreadId | undefined;
  status: TovioStatus;
  canWrite: boolean;
  showActions: boolean;
  showChanges: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [inspection, setInspection] = useState<TovioInspectResult | null>(null);
  const [message, setMessage] = useState("");
  const [includeTranscript, setIncludeTranscript] = useState(false);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [lane, setLane] = useState("");
  const { copyToClipboard, isCopied } = useCopyToClipboard({ target: "change ID" });
  const inspect = useAtomCommand(vcsEnvironment.inspectTovio);
  const mutate = useAtomCommand(vcsEnvironment.mutateTovio);
  const disabled = !canWrite || pending;
  const capture = status.transcript_capture;
  const canAttach = threadId !== undefined && (capture === "full" || capture === "prompt");
  const discovery = useEnvironmentQuery(
    showActions ? sourceControlEnvironment.discovery({ environmentId, input: {} }) : null,
  );
  const canReview = discovery.data?.sourceControlProviders.some(
    ({ kind, status }) => kind === TOVIO_FORGE_PROVIDER_KIND && status === "available",
  );

  const load = (operation: "lanes" | "diff") =>
    startTransition(async () => {
      setNotice(null);
      const result = await inspect({ environmentId, input: { cwd, operation } });
      if (result._tag === "Success") setInspection(result.value);
      else setNotice({ kind: "error", text: "Tovio could not load this view. Try again." });
    });
  const run = (action: TovioMutateInput["action"]) =>
    startTransition(async () => {
      setNotice(null);
      const result = await mutate({ environmentId, input: { cwd, action } });
      if (result._tag !== "Success") {
        const error = Cause.squash(result.cause);
        setNotice({
          kind: "error",
          text: isTovioRefusal(error)
            ? error.detail
            : "Tovio could not complete the operation. Refresh the change before retrying.",
        });
        return;
      }
      setInspection(null);
      if (action.kind === "commit") {
        setMessage("");
        setIncludeTranscript(false);
        setNotice({
          kind: "success",
          text: action.transcript ? "Change committed with an agent session." : "Change committed.",
        });
      }
      if (action.kind === "createLane") setLane("");
    });

  return (
    <section
      className="space-y-3 border-t border-border px-3 py-3 text-sm"
      aria-label="TOVIO source control"
    >
      <p className="wrap-anywhere text-sm font-semibold">TOVIO · {status.lane}</p>
      <dl className="grid gap-1.5">
        <div className="grid min-w-0 grid-cols-[4.25rem_minmax(0,1fr)] items-baseline gap-2">
          <dt className="text-xs text-muted-foreground">Change</dt>
          <dd className="flex min-w-0 items-center gap-1">
            <span className="overflow-x-auto font-mono text-xs whitespace-nowrap select-text">
              {status.change ?? "Unborn"}
            </span>
            {status.change && (
              <Button
                size="icon-xs"
                variant="ghost"
                className="shrink-0"
                aria-label={isCopied ? "Change ID copied" : "Copy change ID"}
                onClick={() => {
                  if (status.change) void copyToClipboard(status.change, undefined);
                }}
              >
                <MorphIcon className="size-3.5" icon={isCopied ? Check : Copy} />
              </Button>
            )}
          </dd>
        </div>
        <div className="grid min-w-0 grid-cols-[4.25rem_minmax(0,1fr)] items-baseline gap-2">
          <dt className="text-xs text-muted-foreground">Lane tip</dt>
          <dd className="overflow-x-auto font-mono text-xs whitespace-nowrap select-text">
            {status.head ?? "No commit"}
          </dd>
        </div>
      </dl>
      {status.behind_tip && <p>The working copy is behind the lane tip.</p>}
      {showChanges && (
        <div className="space-y-1">
          <p>
            {status.changes.length} changed · {status.conflicts.length} conflicted
          </p>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => load("diff")}>
            View diff
          </Button>
          {inspection?.operation === "diff" && (
            <pre className="max-h-52 overflow-auto rounded-md bg-muted px-2.5 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">
              {inspection.changes.join("\n")}
            </pre>
          )}
        </div>
      )}
      {showActions && (
        <>
          <div className="grid grid-cols-3 gap-1.5">
            <Button size="sm" variant="outline" disabled={pending} onClick={() => load("lanes")}>
              Lanes
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => run({ kind: "pull" })}
            >
              Pull
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => run({ kind: "push" })}
            >
              Push
            </Button>
          </div>
          {inspection?.operation === "lanes" && (
            <div className="space-y-1">
              {inspection.lanes.map((entry) => (
                <div className="flex items-center justify-between gap-2" key={entry.name}>
                  <span>{entry.name}</span>
                  {entry.current ? (
                    <span>Current</span>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={disabled}
                      onClick={() => run({ kind: "switchLane", lane: entry.name })}
                    >
                      Switch
                    </Button>
                  )}
                </div>
              ))}
              <form
                className="flex flex-wrap items-center gap-1.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!disabled && lane.trim()) run({ kind: "createLane", lane: lane.trim() });
                }}
              >
                <Input
                  className="min-w-28 flex-1"
                  aria-label="New lane"
                  placeholder="New lane"
                  value={lane}
                  onChange={(event) => setLane(event.target.value)}
                />
                <Button size="sm" type="submit" disabled={disabled || !lane.trim()}>
                  Create lane
                </Button>
              </form>
            </div>
          )}
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (disabled || status.clean || !message.trim() || (includeTranscript && !canAttach))
                return;
              run({
                kind: "commit",
                message: message.trim(),
                ...(includeTranscript && canAttach
                  ? { transcript: { threadId, includeReplies: capture === "full" } }
                  : {}),
              });
            }}
          >
            <Input
              aria-label="Commit message"
              placeholder="Commit message"
              value={message}
              onChange={(event) => setMessage(event.target.value)}
            />
            {(canAttach || includeTranscript) && (
              <label className="flex items-start gap-2 text-xs">
                <input
                  type="checkbox"
                  className="mt-0.5 size-3.5 shrink-0 accent-primary"
                  checked={includeTranscript}
                  disabled={disabled || (!canAttach && !includeTranscript)}
                  onChange={(event) => setIncludeTranscript(event.target.checked)}
                />
                <span className="space-y-0.5">
                  <span className="block font-medium">Attach latest agent turn</span>
                  <span className="block text-muted-foreground">
                    {capture === "prompt"
                      ? "Tovio policy keeps only the prompt in repository history."
                      : "Save the last completed turn’s prompt and reply in repository history, subject to Tovio policy."}
                  </span>
                </span>
              </label>
            )}
            {threadId !== undefined && !canAttach && (
              <p className="text-xs text-muted-foreground">
                {capture === "off"
                  ? "Tovio policy disables transcript capture."
                  : "Transcript attachment requires a compatible Tovio CLI and readable policy."}
              </p>
            )}
            <Button
              size="sm"
              type="submit"
              disabled={
                disabled || status.clean || !message.trim() || (includeTranscript && !canAttach)
              }
            >
              Commit change
            </Button>
          </form>
        </>
      )}
      {notice && (
        <p
          role={notice.kind === "error" ? "alert" : "status"}
          className={
            notice.kind === "error" ? "text-xs text-destructive" : "text-xs text-foreground"
          }
        >
          {notice.text}
        </p>
      )}
      {showActions && canReview && (
        <TovioProposals cwd={cwd} environmentId={environmentId} canWrite={canWrite && !pending} />
      )}
    </section>
  );
}
