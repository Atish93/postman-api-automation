// The dashboard's numbers in one call: headline figures, runs per day by outcome, open known bugs, latest runs.
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { DB } from "../db.ts";
import { KNOWN_BUG, collectionOfRun, descriptionsOf, failuresOf, isRecorded } from "../knownBugs.ts";
import { contractGaps } from "../debug.ts";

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

// A run's collection + environment, the way the latest-run query groups them.
const groupOf = (r: any) => `${r.collection_id ?? (r.contract_id != null ? `contract:${r.contract_id}` : `deleted:${r.collection_name}`)}|${r.environment_id ?? `deleted:${r.environment_label}`}`;
// The test case an issue is about: its collection and request name (marking it a known bug renames it, same issue).
const issueKey = (r: any, request: string) =>
  `${r.collection_id ?? (r.contract_id != null ? `contract:${r.contract_id}` : `deleted:${r.collection_name}`)}|${request.startsWith(KNOWN_BUG) ? request.slice(KNOWN_BUG.length) : request}`;

// The failing test cases of a run, each once: known if every failed check of it is recorded (strict rule), else new.
export function failingCases(run: any, collectionOf: (i: number) => any | null): Map<string, "new" | "known"> {
  const out = new Map<string, "new" | "known">();
  const result = run.result_json ? JSON.parse(run.result_json) : null;
  if (!result) return out;
  const n = Array.isArray(result.executions) ? 1 : (result.collections ?? []).length;
  for (let i = 0; i < n; i++) {
    const c = collectionOf(i), d = c ? descriptionsOf(c) : null;
    for (const f of failuresOf(result, Array.isArray(result.executions) ? undefined : i)) {
      const known = d ? isRecorded(d, f) : f.request.startsWith(KNOWN_BUG);
      const key = issueKey(run, f.request);
      out.set(key, out.get(key) === "new" || !known ? "new" : "known");
    }
  }
  return out;
}

// Open issues: distinct failing test cases in the latest run of each collection + environment (one test case failing
// in several environments is one issue). change: against each collection + environment's run before its latest.
// fixed: test cases that failed in this period and pass in the latest run of every collection + environment they failed in.
function openIssues(db: DB, latestAll: any[], periodRunIds: number[], periodFrom: string, env: string, envArgs: any[],
  collectionsOf: (r: any, result: any) => (i: number) => any | null) {
  const casesOf = (r: any) => failingCases(r, collectionsOf(r, r.result_json ? JSON.parse(r.result_json) : null));
  const merge = (rs: any[]) => {
    const m = new Map<string, "new" | "known">();
    for (const r of rs) for (const [k, v] of casesOf(r)) m.set(k, m.get(k) === "new" || v === "new" ? "new" : "known");
    return m;
  };
  // Runs that stopped early didn't run every test: their failures count, but nothing in them counts as passing.
  const STOPPED = new Set(["error", "server_issue", "circuit_breaker"]);
  const open = merge(latestAll);
  const previousRuns = latestAll.map((r) => db.prepare(`SELECT * FROM runs WHERE id < ? AND finished_at IS NOT NULL AND status != 'cancelled' ${env}
      AND COALESCE(collection_id, -1) = COALESCE(?, -1) AND COALESCE(contract_id, -1) = COALESCE(?, -1) AND collection_name = ?
      AND COALESCE(environment_id, -1) = COALESCE(?, -1) ORDER BY id DESC LIMIT 1`)
    .get(r.id, ...envArgs, r.collection_id ?? null, r.contract_id ?? null, r.collection_name, r.environment_id ?? null) as any)
    .filter(Boolean);
  const before = merge(previousRuns);

  const latestByGroup = new Map(latestAll.map((r) => [groupOf(r), r]));
  const inPeriod = periodRunIds.length
    ? db.prepare(`SELECT * FROM runs WHERE id IN (${periodRunIds.map(() => "?").join(",")}) AND finished_at >= ?`).all(...periodRunIds, periodFrom) as any[]
    : [];
  const fixed = new Set<string>();
  for (const r of inPeriod) {
    const latest = latestByGroup.get(groupOf(r));
    if (!latest || latest.id === r.id || STOPPED.has(latest.status)) continue;
    for (const k of casesOf(r).keys()) if (!open.has(k)) fixed.add(k);
  }
  const count = (m: Map<string, string>, v: string) => [...m.values()].filter((x) => x === v).length;
  return {
    open: open.size, new: count(open, "new"), known: count(open, "known"),
    change: previousRuns.length ? open.size - before.size : null,
    fixed: fixed.size,
  };
}

export function dashboardRoutes(app: FastifyInstance, db: DB) {
  app.get("/api/dashboard", async (req) => {
    const q = z.object({
      days: z.coerce.number().int().min(7).max(365).default(30),
      environment_id: z.coerce.number().int().optional(), // only this environment's runs
    }).parse(req.query);
    const { days } = q;
    const today = new Date();
    const dayAgo = (n: number) => day(new Date(today.getTime() - n * 86_400_000).toISOString());
    const since = new Date(today.getTime() - (days - 1) * 86_400_000);
    const env = q.environment_id ? "AND environment_id = ?" : "";
    const envArgs = q.environment_id ? [q.environment_id] : [];

    // Finished runs only (cancelled ones don't count towards pass rates), far enough back for this period and
    // the one before it (and for the last 7 days and the 7 before, which older clients read).
    const from = dayAgo(Math.max(2 * days, 14) - 1);
    const runs = db.prepare(`SELECT id, status, kind, cost_usd, finished_at, result_json, collection_id FROM runs
      WHERE finished_at IS NOT NULL AND status != 'cancelled' AND finished_at >= ? ${env}`).all(from, ...envArgs) as any[];

    // The dashboard's copy of each collection, read once (runs keep their own copy when they have one).
    const cache = new Map<number, any>();
    const collectionsOf = (r: any, result: any) => (i: number) => {
      const kept = result?.collections?.[i]?.collection ?? (i === 0 ? result?.contract?.collection : null);
      if (kept?.item) return kept;
      if (!r.collection_id) return null;
      if (!cache.has(r.collection_id)) cache.set(r.collection_id, collectionOfRun(db, { collection_id: r.collection_id }, null));
      return cache.get(r.collection_id);
    };
    for (const r of runs) {
      const result = r.result_json ? JSON.parse(r.result_json) : null;
      r.checks = checkCounts(r.result_json, collectionsOf(r, result));
    }

    // Per day, by outcome, with every day present (zeros included) so the chart has no gaps.
    const daily = Array.from({ length: days }, (_, i) => {
      const d = day(new Date(since.getTime() + i * 86_400_000).toISOString());
      return { date: d, passed: 0, known_bugs: 0, failed: 0, server_issue: 0, other: 0, total: 0, pass_rate: null as number | null,
        // Failed checks that day, in every run: a run that "passed with known bugs" still has failures.
        checks_known_bug: 0, checks_new: 0, server_errors: 0, cost_usd: 0 };
    });
    const byDay = new Map(daily.map((d) => [d.date, d]));
    for (const r of runs) {
      const d = byDay.get(day(r.finished_at));
      if (!d) continue;
      (d as any)[GROUP[r.status] ?? "other"]++;
      d.total++;
      d.checks_known_bug += r.checks.known_bug;
      d.checks_new += r.checks.new;
      d.server_errors += r.checks.server_errors;
      d.cost_usd = Number((d.cost_usd + (r.cost_usd ?? 0)).toFixed(4));
    }
    for (const d of daily) d.pass_rate = d.total ? (d.passed + d.known_bugs) / d.total : null;

    // Headline figures for a span of days, e.g. this period and the one before it.
    const window = (fromDaysAgo: number, toDaysAgo: number) => {
      const a = dayAgo(fromDaysAgo), b = dayAgo(toDaysAgo);
      const w = runs.filter((r) => day(r.finished_at) >= a && day(r.finished_at) <= b);
      return {
        runs: w.length,
        pass_rate: w.length ? w.filter((r) => PASSING.has(r.status)).length / w.length : null,
        ai_cost_usd: Number(w.reduce((n, r) => n + (r.cost_usd ?? 0), 0).toFixed(4)),
        ai_runs: w.filter((r) => r.kind === "ai").length,
        known_bug_runs: w.filter((r) => r.status === "passed_with_known_bugs").length,
        failed_checks: { known_bug: w.reduce((n, r) => n + r.checks.known_bug, 0), new: w.reduce((n, r) => n + r.checks.new, 0), server_errors: w.reduce((n, r) => n + r.checks.server_errors, 0) },
      };
    };
    const current = window(days - 1, 0), previous = window(2 * days - 1, days);

    // The latest finished run of each collection + environment: what's true now.
    const latestAll = db.prepare(`SELECT r.* FROM runs r WHERE r.id IN (
        SELECT MAX(id) FROM runs WHERE finished_at IS NOT NULL AND status NOT IN ('cancelled') ${env}
        -- by id, so two collections with the same name stay apart; by name only once a collection was deleted
        GROUP BY COALESCE(CAST(collection_id AS TEXT), CASE WHEN contract_id IS NOT NULL THEN 'contract:' || contract_id ELSE 'deleted:' || collection_name END),
                 COALESCE(CAST(environment_id AS TEXT), 'deleted:' || environment_label)) ORDER BY id DESC`).all(...envArgs) as any[];
    const latest = latestAll.filter((r) => !["error", "server_issue", "circuit_breaker"].includes(r.status));

    // Open known bugs: failing KNOWN BUG requests in the latest finished run of each collection + environment.
    const knownBugs = latest.flatMap((r) =>
      failingRequests(r.result_json)
        .filter((n) => n.startsWith("KNOWN BUG - "))
        .map((n) => ({ request: n.slice("KNOWN BUG - ".length), collection: r.collection_name, environment: r.environment_label, run_id: r.id, seen_at: r.finished_at })),
    );

    const issues = openIssues(db, latestAll, runs.map((r) => r.id), dayAgo(days - 1), env, envArgs, collectionsOf);

    // What needs a person, most urgent first, each with one action.
    const todos: { kind: string; title: string; detail: string; action: string; link: string; at: string | null }[] = [];
    for (const r of latestAll.filter((r) => r.status === "failed").slice(0, 3)) {
      const result = r.result_json ? JSON.parse(r.result_json) : null;
      const c = checkCounts(r.result_json, collectionsOf(r, result));
      // No new failed check: what failed is a known bug failing in a new way (e.g. a server error it doesn't record).
      todos.push({ kind: "failed_run", title: `${r.collection_name} failed`, detail: `${c.new ? `${c.new} new failure${c.new === 1 ? "" : "s"}` : "A known bug failed in a new way"} · ${r.environment_label}`,
        action: "Open", link: `/runs/${r.id}`, at: r.finished_at });
    }
    for (const r of latestAll.filter((r) => ["server_issue", "circuit_breaker", "error"].includes(r.status)).slice(0, 2))
      todos.push({ kind: "stopped_run", title: `${r.collection_name} stopped early`,
        detail: `${r.status === "server_issue" ? "Server problems" : r.status === "circuit_breaker" ? "Too many failures at once" : "An error"} · ${r.environment_label}`,
        action: "Open", link: `/runs/${r.id}`, at: r.finished_at });
    // Contract runs whose tests can go to Postman and haven't.
    const ready = db.prepare(`SELECT * FROM runs WHERE ai_mode = 'contract' AND status IN ('passed', 'passed_with_known_bugs') ${env}
      AND id NOT IN (SELECT run_id FROM contract_publications WHERE run_id IS NOT NULL)
      AND id IN (SELECT MAX(id) FROM runs WHERE ai_mode = 'contract' AND status IN ('passed', 'passed_with_known_bugs') GROUP BY contract_id)
      ORDER BY id DESC LIMIT 2`).all(...envArgs) as any[];
    for (const r of ready) {
      const n = JSON.parse(r.result_json ?? "null")?.contract?.plan?.cases?.length ?? null;
      todos.push({ kind: "ready", title: `Run #${r.id} is ready for Postman`, detail: `${r.collection_name}${n ? ` · ${n} tests` : ""}`, action: "Add", link: `/runs/${r.id}`, at: r.finished_at });
    }
    // Known bugs that passed in the latest run: maybe fixed.
    const maybeFixed = latest.flatMap((r) => (JSON.parse(r.result_json ?? "null")?.collections ?? []).flatMap((c: any) => c.known_bugs_now_passing ?? []).map((n: string) => ({ n, r })));
    if (maybeFixed.length)
      todos.push({ kind: "maybe_fixed", title: `${maybeFixed.length} known bug${maybeFixed.length === 1 ? "" : "s"} may be fixed`, detail: `${maybeFixed[0].r.collection_name} · passed in the latest run`,
        action: "Check", link: `/runs/${maybeFixed[0].r.id}`, at: maybeFixed[0].r.finished_at });
    // Contract gaps nobody has looked at.
    // With an environment picked: only contracts tested in it.
    const contracts = db.prepare(`SELECT id, name FROM contracts ${q.environment_id ? "WHERE id IN (SELECT contract_id FROM runs WHERE environment_id = ?)" : ""}
      ORDER BY updated_at DESC`).all(...envArgs) as any[];
    for (const c of contracts) {
      const g = contractGaps(db, c.id);
      const open = g.gaps.filter((x) => !x.intended).length;
      if (open && g.run) todos.push({ kind: "gaps", title: `${open} contract gap${open === 1 ? "" : "s"} not tested`, detail: c.name, action: "Review", link: `/contracts/${c.id}?gaps=${g.run.id}`, at: g.run.created_at });
      if (todos.length >= 8) break;
    }

    // The one answer: is it healthy?
    const lastRun = latestAll[0];
    const health = !current.runs
      ? { status: "none", message: `No runs in the last ${days} days.` }
      : current.failed_checks.new || latestAll.some((r) => r.status === "failed")
        ? { status: "attention", message: `${current.failed_checks.new} new failure${current.failed_checks.new === 1 ? "" : "s"} in the last ${days} days.${lastRun?.status === "failed" ? " The latest run failed." : ""}` }
        : { status: "good", message: current.failed_checks.known_bug ? "Only known bugs are failing." : "Every run passed." };

    const latestRuns = (db.prepare(`SELECT * FROM runs WHERE 1 = 1 ${env} ORDER BY id DESC LIMIT 8`).all(...envArgs) as any[]).map((r) => ({
      id: r.id, kind: r.kind, ai_mode: r.ai_mode ?? null, status: r.status, collection: r.collection_name, environment: r.environment_label,
      failed_assertions: r.failed_assertions, cost_usd: r.cost_usd, created_at: r.created_at, finished_at: r.finished_at,
    }));

    return {
      days, environment_id: q.environment_id ?? null,
      // Each with its count of finished runs, so the filter can say which have none.
      environments: db.prepare(`SELECT e.id, e.label, (SELECT COUNT(*) FROM runs r WHERE r.environment_id = e.id AND r.finished_at IS NOT NULL
        AND r.status != 'cancelled') AS runs FROM environments e ORDER BY label`).all(),
      current, previous, this_week: window(6, 0), last_week: window(13, 7),
      health, todos: todos.slice(0, 6), issues,
      daily, known_bugs: knownBugs, latest_runs: latestRuns,
    };
  });
}
