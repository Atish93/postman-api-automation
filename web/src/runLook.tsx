// How a run reads in a list, the same everywhere (dashboard, runs page, a collection's runs): a status dot,
// its name, one line of details, and one result.
import { Link } from "react-router";
import type { RunStatus } from "./api.ts";
import { duration, money, relativeTime } from "./format.ts";
import { STATUS, Spinner, StatusDot, TONE } from "./ui.tsx";

// The same words and colours as the status badges (ui.tsx STATUS); a failed run says how many checks failed.
export const RUN_RESULT = Object.fromEntries((Object.keys(STATUS) as RunStatus[]).map((s) => [s, {
  label: (failed: number | null) => (s === "failed" && failed ? `${failed} failed` : STATUS[s].label),
  color: STATUS[s].color,
}])) as Record<RunStatus, { label: (failed: number | null) => string; color: string }>;

export const kindLabel = (kind: "plain" | "ai", mode: string | null | undefined) =>
  kind === "plain" ? "Plain" : mode === "contract" ? "AI contract" : mode === "build" ? "AI build" : "AI";

export function ResultPill({ status, failed }: { status: RunStatus; failed: number | null }) {
  const look = RUN_RESULT[status] ?? { label: () => status, color: TONE.neutral };
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold"
      style={{ color: look.color, background: `color-mix(in srgb, ${look.color} 14%, transparent)` }}>
      {status === "running" && <Spinner size={10} />}{look.label(failed)}
    </span>
  );
}

export type RunLike = {
  id: number; kind: "plain" | "ai"; ai_mode: string | null; status: RunStatus; collection: string; environment: string;
  failed_assertions: number | null; cost_usd?: number | null; duration_ms?: number | null; created_at: string; finished_at?: string | null;
};

// One run as a row. withId: show "#12" before the name (the runs page, where people refer to runs by number).
export function RunRow({ r, withId, hideCollection }: { r: RunLike; withId?: boolean; hideCollection?: boolean }) {
  const look = RUN_RESULT[r.status] ?? { label: () => r.status, color: TONE.neutral };
  const details = [
    hideCollection ? null : kindLabel(r.kind, r.ai_mode), r.environment, relativeTime(r.finished_at ?? r.created_at),
    r.duration_ms != null ? duration(r.duration_ms) : null, r.kind === "ai" && r.cost_usd ? money(r.cost_usd) : null,
  ].filter(Boolean).join(" · ");
  return (
    <Link to={`/runs/${r.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-raised">
      <StatusDot color={look.color} label={look.label(r.failed_assertions)} />
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{withId && <span className="tabular mr-1.5 font-normal text-muted">#{r.id}</span>}{hideCollection ? kindLabel(r.kind, r.ai_mode) : r.collection}</div>
        <div className="truncate text-xs text-muted">{details}</div>
      </div>
      <ResultPill status={r.status} failed={r.failed_assertions} />
    </Link>
  );
}
