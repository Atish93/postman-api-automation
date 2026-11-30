import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { api, type Run, type RunStatus } from "../api.ts";
import { Button, Card, EmptyState, ErrorNote, PageHeader, STATUS, Spinner, inputClass } from "../ui.tsx";
import { RunRow } from "../runLook.tsx";

const PAGE = 25;
const COMPACT = 8; // the short list on a collection's page
const active = (runs: Run[] | undefined) => runs?.some((r) => r.status === "queued" || r.status === "running");

// The run history, newest first. Refreshes itself while any listed run is still going.
export function RunsTable({ filters, compact }: { filters: Record<string, string | number | undefined>; compact?: boolean }) {
  const q = useInfiniteQuery({
    queryKey: ["runs", filters],
    queryFn: ({ pageParam }) => api.runs({ ...filters, limit: compact ? COMPACT : PAGE, before_id: pageParam }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => (!compact && last.length === PAGE ? last[last.length - 1].id : undefined),
    refetchInterval: (query) => (active(query.state.data?.pages.flat()) ? 3000 : false),
  });
  const runs = q.data?.pages.flat();
  if (q.isPending) return <div className="flex justify-center py-10 text-muted"><Spinner /></div>;
  if (q.error) return <div className="p-4"><ErrorNote error={q.error} /></div>;
  if (!runs?.length) return <EmptyState icon="list" title="No runs yet">Start one from the Collections page.</EmptyState>;

  const rows = (
    <ul className="divide-y divide-line">
      {runs.map((r) => (
        <li key={r.id}>
          <RunRow withId={!compact} hideCollection={compact}
            r={{ ...r, collection: r.collection.name, environment: r.environment.label }} />
        </li>
      ))}
    </ul>
  );
  if (compact)
    return (
      <>
        {rows}
        {runs.length === COMPACT && (
          <div className="border-t border-line p-2 text-center">
            <Link to={`/runs?${new URLSearchParams(Object.entries(filters).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]))}`} className="text-xs text-accent hover:underline">All runs</Link>
          </div>
        )}
      </>
    );
  return (
    <>
      {rows}
      {q.hasNextPage && <div className="border-t border-line p-2 text-center"><Button size="sm" variant="ghost" busy={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Show older runs</Button></div>}
    </>
  );
}

export function RunsPage() {
  const [params, setParams] = useSearchParams();
  const collections = useQuery({ queryKey: ["collections"], queryFn: api.collections });
  const envs = useQuery({ queryKey: ["environments"], queryFn: api.environments });
  const filters = {
    collection_id: params.get("collection_id") ?? undefined,
    environment_id: params.get("environment_id") ?? undefined,
    status: params.get("status") ?? undefined,
    kind: params.get("kind") ?? undefined,
  };
  const setFilter = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };
  const select = (k: keyof typeof filters, label: string, options: { value: string; label: string }[]) => (
    <label className="min-w-0 flex-1 sm:flex-none">
      <span className="sr-only">{label}</span>
      <select className={`${inputClass} w-full truncate sm:w-auto sm:max-w-[16rem]`} value={filters[k] ?? ""} onChange={(e) => setFilter(k, e.target.value)}>
        <option value="">{label}: all</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
  return (
    <>
      <PageHeader title="Runs" />
      <div className="mb-3 flex flex-wrap gap-2">
        {select("collection_id", "Collection", (collections.data ?? []).map((c) => ({ value: String(c.id), label: c.name })))}
        {select("environment_id", "Environment", (envs.data ?? []).map((e) => ({ value: String(e.id), label: e.label })))}
        {select("status", "Status", (Object.keys(STATUS) as RunStatus[]).map((s) => ({ value: s, label: STATUS[s].label })))}
        {select("kind", "Kind", [{ value: "plain", label: "Plain" }, { value: "ai", label: "AI" }])}
      </div>
      <Card><RunsTable filters={filters} /></Card>
    </>
  );
}
