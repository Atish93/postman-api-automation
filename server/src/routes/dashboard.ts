// The dashboard's numbers in one call: headline figures, runs per day by outcome, open known bugs, latest runs.
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { DB } from "../db.ts";
import { KNOWN_BUG, collectionOfRun, descriptionsOf, isRecorded } from "../knownBugs.ts";

// Run statuses grouped the way the dashboard shows them.
const GROUP: Record<string, string> = {
  passed: "passed",
  passed_with_known_bugs: "known_bugs",
  failed: "failed",
  server_issue: "server_issue",
  circuit_breaker: "other",
  error: "other",
};
const PASSING = new Set(["passed", "passed_with_known_bugs"]);
const day = (iso: string) => iso.slice(0, 10);

// The names of failing requests in a run's stored results (plain or AI).
export function failingRequests(resultJson: string | null): string[] {
  if (!resultJson) return [];
  const r = JSON.parse(resultJson);
  if (Array.isArray(r.executions))
    return r.executions.filter((e: any) => e.assertions.some((a: any) => a.error) || e.error || (e.status ?? 0) >= 500).map((e: any) => e.request);
  return [...new Set((r.collections ?? []).flatMap((c: any) => (c.failures ?? []).map((f: any) => f.request)))] as string[];
}

// A run's failed checks, split the way the dashboard shows them: in KNOWN BUG requests, or new. They add up to the
// run's own "failed checks" (for AI runs that includes a request's server error with no failing check of its own,
// as the agents count it). server_errors: requests that got a 5xx or no response.
// Known bugs strictly (knownBugs.ts): a failing check counts as "in known bugs" only if its KNOWN BUG request
// records it; collectionOf gives each collection of the run (without it, only names are checked).
export function checkCounts(resultJson: string | null, collectionOf?: (i: number) => any | null) {
  const out = { known_bug: 0, new: 0, server_errors: 0 };
  if (!resultJson) return out;
  const r = JSON.parse(resultJson);
  const known = (descriptions: Map<string, string> | null, f: { request: string; assertion: string }) =>
    descriptions ? isRecorded(descriptions, f) : f.request.startsWith(KNOWN_BUG);
  const descriptionsAt = (i: number) => { const c = collectionOf?.(i); return c ? descriptionsOf(c) : null; };
  if (Array.isArray(r.executions)) {
    const d = descriptionsAt(0);
    for (const e of r.executions) {
      if (!!e.error || (e.status ?? 0) >= 500) out.server_errors++;
      for (const a of (e.assertions ?? []).filter((a: any) => a.error)) known(d, { request: e.request, assertion: a.name }) ? out.known_bug++ : out.new++;
    }
    return out;
  }
  (r.collections ?? []).forEach((c: any, i: number) => {
    const d = descriptionsAt(i);
    for (const f of c.failures ?? []) known(d, f) ? out.known_bug++ : out.new++;
    out.server_errors += (c.executions ?? []).filter((e: any) => !!e.error || (e.status ?? 0) >= 500).length;
  });
  return out;
}

export function dashboardRoutes(app: FastifyInstance, db: DB) {
  app.get("/api/dashboard", async (req) => {
    const { days } = z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }).parse(req.query);
    const today = new Date();
    const since = new Date(today.getTime() - (days - 1) * 86_400_000);
    const sinceDay = day(since.toISOString());

    // Finished runs only (cancelled ones don't count towards pass rates), far enough back for the
    // chart and for last week's figures, whichever reaches further.
    const twoWeeksAgo = day(new Date(today.getTime() - 13 * 86_400_000).toISOString());
    const runs = db.prepare(`SELECT id, status, kind, cost_usd, finished_at, result_json, collection_id FROM runs
      WHERE finished_at IS NOT NULL AND status != 'cancelled' AND finished_at >= ?`).all(twoWeeksAgo < sinceDay ? twoWeeksAgo : sinceDay) as any[];

    // Runs per day, by outcome, with every day present (zeros included) so the chart has no gaps.
    const daily = Array.from({ length: days }, (_, i) => {
      const d = day(new Date(since.getTime() + i * 86_400_000).toISOString());
      return { date: d, passed: 0, known_bugs: 0, failed: 0, server_issue: 0, other: 0, total: 0, pass_rate: null as number | null,
        // Failed checks that day, in every run: a run that "passed with known bugs" still has failures.
        checks_known_bug: 0, checks_new: 0, server_errors: 0 };
    });
    const byDay = new Map(daily.map((d) => [d.date, d]));
    // The dashboard's copy of each collection, read once (runs keep their own copy when they have one).
    const cache = new Map<number, any>();
    for (const r of runs) {
      const result = r.result_json ? JSON.parse(r.result_json) : null;
      r.checks = checkCounts(r.result_json, (i) => {
        const kept = result?.collections?.[i]?.collection ?? (i === 0 ? result?.contract?.collection : null);
        if (kept?.item) return kept;
        if (!r.collection_id) return null;
        if (!cache.has(r.collection_id)) cache.set(r.collection_id, collectionOfRun(db, { collection_id: r.collection_id }, null));
        return cache.get(r.collection_id);
      });
    }
    for (const r of runs) {
      const d = byDay.get(day(r.finished_at));
      if (!d) continue;
      (d as any)[GROUP[r.status] ?? "other"]++;
      d.total++;
      d.checks_known_bug += r.checks.known_bug;
      d.checks_new += r.checks.new;
      d.server_errors += r.checks.server_errors;
    }
    for (const d of daily) d.pass_rate = d.total ? (d.passed + d.known_bugs) / d.total : null;

    // Headline figures: the last 7 days, compared with the 7 before.
    const window = (fromDaysAgo: number, toDaysAgo: number) => {
      const from = day(new Date(today.getTime() - fromDaysAgo * 86_400_000).toISOString());
      const to = day(new Date(today.getTime() - toDaysAgo * 86_400_000).toISOString());
      const w = runs.filter((r) => day(r.finished_at) >= from && day(r.finished_at) <= to);
      return {
        runs: w.length,
        pass_rate: w.length ? w.filter((r) => PASSING.has(r.status)).length / w.length : null,
        ai_cost_usd: Number(w.reduce((n, r) => n + (r.cost_usd ?? 0), 0).toFixed(4)),
        ai_runs: w.filter((r) => r.kind === "ai").length,
        known_bug_runs: w.filter((r) => r.status === "passed_with_known_bugs").length,
        failed_checks: { known_bug: w.reduce((n, r) => n + r.checks.known_bug, 0), new: w.reduce((n, r) => n + r.checks.new, 0), server_errors: w.reduce((n, r) => n + r.checks.server_errors, 0) },
      };
    };

    // Open known bugs: failing KNOWN BUG requests in the latest finished run of each collection + environment.
    const latest = db.prepare(`SELECT r.* FROM runs r WHERE r.id IN (
        SELECT MAX(id) FROM runs WHERE finished_at IS NOT NULL AND status NOT IN ('cancelled', 'error', 'server_issue', 'circuit_breaker')
        -- by id, so two collections with the same name stay apart; by name only once a collection was deleted
        GROUP BY COALESCE(CAST(collection_id AS TEXT), 'deleted:' || collection_name), COALESCE(CAST(environment_id AS TEXT), 'deleted:' || environment_label))`).all() as any[];
    const knownBugs = latest.flatMap((r) =>
      failingRequests(r.result_json)
        .filter((n) => n.startsWith("KNOWN BUG - "))
        .map((n) => ({ request: n.slice("KNOWN BUG - ".length), collection: r.collection_name, environment: r.environment_label, run_id: r.id, seen_at: r.finished_at })),
    );

    const latestRuns = (db.prepare("SELECT * FROM runs ORDER BY id DESC LIMIT 8").all() as any[]).map((r) => ({
      id: r.id, kind: r.kind, ai_mode: r.ai_mode ?? null, status: r.status, collection: r.collection_name, environment: r.environment_label,
      failed_assertions: r.failed_assertions, cost_usd: r.cost_usd, created_at: r.created_at, finished_at: r.finished_at,
    }));

    return { days, this_week: window(6, 0), last_week: window(13, 7), daily, known_bugs: knownBugs, latest_runs: latestRuns };
  });
}
