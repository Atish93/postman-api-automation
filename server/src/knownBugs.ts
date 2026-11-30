// Known bugs, strictly: a failure counts as a known bug only if its request is named "KNOWN BUG - …" AND that same
// check is recorded in the request's description ("- <check>: <evidence>"), as the agents and the dashboard's
// "Mark as known bug" write it. A known bug that fails in a new way (another check, or a server error) is a new
// failure until its evidence is recorded too. The agents use the same rule (agent/tools.ts isRepeat).
import type { DB } from "./db.ts";

export const KNOWN_BUG = "KNOWN BUG - ";
export type Failure = { request: string; assertion: string };
// A request that got a server error (or no response) with no failing check of its own: the agents' name for it.
export const SERVER_ERROR_CHECK = "Server responded without error";

// Request name -> description, for every request in a collection (folders included).
export function descriptionsOf(collection: any): Map<string, string> {
  const m = new Map<string, string>();
  const walk = (items: any[] = []) => {
    for (const it of items) {
      if (it.item) walk(it.item);
      else {
        const d = it.request?.description;
        m.set(it.name, `${m.get(it.name) ?? ""}${typeof d === "string" ? d : d?.content ?? ""}`);
      }
    }
  };
  walk(collection?.item);
  return m;
}

export const isRecorded = (descriptions: Map<string, string>, f: Failure) =>
  f.request.startsWith(KNOWN_BUG) && (descriptions.get(f.request) ?? "").includes(`- ${f.assertion}:`);

// A run's failures, one per failed check (plain runs: from their executions; AI runs: from each collection).
export function failuresOf(result: any, collection?: number): Failure[] {
  if (Array.isArray(result?.executions)) {
    return result.executions.flatMap((e: any) => {
      const failed = (e.assertions ?? []).filter((a: any) => a.error).map((a: any) => ({ request: e.request, assertion: a.name }));
      return failed.length ? failed : e.error || (e.status ?? 0) >= 500 ? [{ request: e.request, assertion: SERVER_ERROR_CHECK }] : [];
    });
  }
  return (result?.collections ?? []).flatMap((c: any, i: number) => (collection === undefined || collection === i ? c.failures ?? [] : []));
}

// The status a finished run's failures give it.
export function strictStatus(failures: Failure[], collection: any | null): { status: string; newInKnownBugs: string[] } {
  // Without the collection (a deleted one), only names can be checked.
  if (!collection) return { status: !failures.length ? "passed" : failures.every((f) => f.request.startsWith(KNOWN_BUG)) ? "passed_with_known_bugs" : "failed", newInKnownBugs: [] };
  if (!failures.length) return { status: "passed", newInKnownBugs: [] };
  const d = descriptionsOf(collection);
  const unrecorded = failures.filter((f) => !isRecorded(d, f));
  return {
    status: unrecorded.length ? "failed" : "passed_with_known_bugs",
    newInKnownBugs: [...new Set(unrecorded.filter((f) => f.request.startsWith(KNOWN_BUG)).map((f) => f.request))],
  };
}

// The words a run gets when known bugs fail in a new way (and nothing else fails).
export function newWayMessage(names: string[], onlyThese: boolean) {
  if (!names.length || !onlyThese) return null;
  const list = names.map((n) => n.slice(KNOWN_BUG.length));
  return `${list.length} known bug${list.length === 1 ? "" : "s"} failed in a new way: ${list.slice(0, 3).join(", ")}${list.length > 3 ? ` and ${list.length - 3} more` : ""}. Open each to check it; if it's the same API bug, mark it again to record the new evidence.`;
}

// The collection a run's checks belong to: the copy kept with the result (AI runs, contract runs), or the
// dashboard's copy of the collection it ran (plain runs, older AI runs). Null if it's gone.
export function collectionOfRun(db: DB, run: any, result: any, collection = 0): any | null {
  const kept = result?.collections?.[collection]?.collection ?? (collection === 0 ? result?.contract?.collection : null);
  if (kept?.item) return kept;
  const row = run.collection_id ? (db.prepare("SELECT json FROM collections WHERE id = ?").get(run.collection_id) as any) : null;
  return row ? JSON.parse(row.json) : null;
}

// A finished run's status from its stored result, every collection of it.
export function runStatusFrom(db: DB, run: any, result: any) {
  const groups = Array.isArray(result?.executions) ? [0] : (result?.collections ?? []).map((_: any, i: number) => i);
  let anyFailure = false, unexplained = false;
  const newInKnownBugs: string[] = [];
  for (const i of groups) {
    const f = failuresOf(result, Array.isArray(result?.executions) ? undefined : i);
    const s = strictStatus(f, collectionOfRun(db, run, result, i));
    if (f.length) anyFailure = true;
    if (s.status === "failed") unexplained = true;
    newInKnownBugs.push(...s.newInKnownBugs);
  }
  const status = unexplained ? "failed" : anyFailure ? "passed_with_known_bugs" : "passed";
  const others = failuresOf(result).filter((f) => !f.request.startsWith(KNOWN_BUG)).length;
  return { status, newInKnownBugs, message: newWayMessage(newInKnownBugs, unexplained && others === 0) };
}
