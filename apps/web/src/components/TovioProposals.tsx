import type { EnvironmentId, TovioInspectResult } from "@t3tools/contracts";
import { useState, useTransition } from "react";
import { randomUUID } from "../lib/utils";
import { useAtomCommand } from "../state/use-atom-command";
import { vcsEnvironment } from "../state/vcs";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

export function TovioProposals({
  cwd,
  environmentId,
  canWrite,
  taskTarget,
}: {
  cwd: string;
  environmentId: EnvironmentId;
  canWrite: boolean;
  taskTarget?: string | undefined;
}) {
  const [pending, startTransition] = useTransition();
  const [target, setTarget] = useState(taskTarget ?? "main");
  const [change, setChange] = useState("");
  const [list, setList] = useState<Extract<TovioInspectResult, { operation: "proposals" }> | null>(
    null,
  );
  const [review, setReview] = useState<Extract<TovioInspectResult, { operation: "review" }> | null>(
    null,
  );
  const [request, setRequest] = useState<{ id: string; change: string; target: string } | null>(
    null,
  );
  const inspect = useAtomCommand(vcsEnvironment.inspectTovio);
  const mutate = useAtomCommand(vcsEnvironment.mutateTovio);

  const load = async (lane: string) => {
    const result = await inspect({
      environmentId,
      input: { cwd, operation: "proposals", target: lane },
    });
    setList(
      result._tag === "Success" && result.value.operation === "proposals" ? result.value : null,
    );
  };
  const loadReview = async (proposal: string) => {
    setReview(null);
    const result = await inspect({
      environmentId,
      input: { cwd, operation: "review", proposal },
    });
    if (result._tag === "Success" && result.value.operation === "review") setReview(result.value);
  };
  const propose = () =>
    startTransition(async () => {
      const attempted = request ?? {
        id: `prop:${randomUUID().replaceAll("-", "")}`,
        change: change.trim(),
        target: target.trim(),
      };
      setRequest(attempted);
      const result = await mutate({
        environmentId,
        input: {
          cwd,
          action: {
            kind: "propose",
            change: attempted.change,
            target: attempted.target,
            requestId: attempted.id,
          },
        },
      });
      if (result._tag === "Success") {
        setRequest(null);
        setChange("");
      }
      await load(attempted.target);
    });
  const decide = (decision: "approve" | "request-changes") => {
    if (!review) return;
    const { proposal } = review;
    startTransition(async () => {
      setReview(null);
      const result = await mutate({
        environmentId,
        input: { cwd, action: { kind: "decide", proposal, decision } },
      });
      await load(proposal.target);
      if (result._tag !== "Success") await loadReview(proposal.id);
    });
  };

  return (
    <details className="space-y-3 border-t border-border pt-2">
      <summary className="cursor-pointer rounded-sm py-1 font-semibold focus-visible:outline-2 focus-visible:outline-ring">
        Tovio Cloud proposals
      </summary>
      <div className="space-y-1.5">
        <label className="block text-xs font-medium text-muted-foreground">
          Target lane
          <Input
            className="mt-1"
            font="mono"
            aria-label="Proposal target lane"
            value={target}
            disabled={request !== null}
            onChange={(event) => setTarget(event.target.value)}
          />
        </label>
        <Button
          size="sm"
          variant="outline"
          disabled={pending || !target.trim()}
          onClick={() => startTransition(() => load(target.trim()))}
        >
          List proposals
        </Button>
      </div>
      {taskTarget === undefined && (
        <form
          className="space-y-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (canWrite && !pending && change.trim() && target.trim()) propose();
          }}
        >
          <label className="block text-xs font-medium text-muted-foreground">
            Committed change ID
            <Input
              className="mt-1"
              font="mono"
              aria-label="Committed change ID"
              placeholder="Committed change ID"
              value={change}
              disabled={request !== null}
              onChange={(event) => setChange(event.target.value)}
            />
          </label>
          <Button
            size="sm"
            type="submit"
            disabled={!canWrite || pending || !change.trim() || !target.trim()}
          >
            {request ? "Retry proposal" : "Create proposal"}
          </Button>
        </form>
      )}
      {request && <p className="break-all">Proposal request {request.id}</p>}
      {list?.proposals.map((proposal) => (
        <div
          key={proposal.id}
          className="flex min-w-0 items-center justify-between gap-2 border-t border-border py-2"
        >
          <div className="min-w-0">
            <p className="text-xs font-medium capitalize">{proposal.state}</p>
            <p className="truncate font-mono text-xs text-muted-foreground select-text">
              {proposal.id}
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => startTransition(() => loadReview(proposal.id))}
          >
            Review
          </Button>
        </div>
      ))}
      {list?.proposals.length === 0 && <p>No proposals for this lane.</p>}
      {review && (
        <section className="space-y-2 border-t border-border pt-2" aria-label="Proposal review">
          <p className="flex min-w-0 gap-1 text-xs font-semibold">
            <span className="truncate font-mono select-text">{review.proposal.id}</span>
            <span className="shrink-0"> · Revision {review.proposal.revision}</span>
          </p>
          <p className="overflow-x-auto font-mono text-xs whitespace-nowrap text-muted-foreground select-text">
            Commit {review.proposal.commit}
          </p>
          {review.webUrl && (
            <a
              className="text-xs underline underline-offset-4"
              href={review.webUrl}
              target="_blank"
              rel="noreferrer"
            >
              Open in Tovio Cloud
            </a>
          )}
          {review.review.files.map((file) => (
            <details key={file.path} className="border-t border-border py-1.5">
              <summary className="cursor-pointer rounded-sm py-1 text-xs font-medium wrap-anywhere focus-visible:outline-2 focus-visible:outline-ring">
                {file.path} · {file.marker}
              </summary>
              {file.hunks ? (
                <pre className="mt-1 max-h-52 overflow-auto rounded-md bg-muted px-2.5 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">
                  {file.hunks.map((line) => `${line.sign}${line.text}`).join("\n")}
                </pre>
              ) : (
                <p className="mt-1 rounded-md bg-muted px-2.5 py-2 text-xs text-muted-foreground">
                  Content is unavailable to this identity.
                </p>
              )}
            </details>
          ))}
          <div className="flex flex-wrap gap-1">
            <Button size="sm" disabled={!canWrite || pending} onClick={() => decide("approve")}>
              Approve
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!canWrite || pending}
              onClick={() => decide("request-changes")}
            >
              Request changes
            </Button>
          </div>
        </section>
      )}
    </details>
  );
}
