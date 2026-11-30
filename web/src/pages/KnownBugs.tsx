import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api, type KnownBug } from "../api.ts";
import { dateTime, relativeTime } from "../format.ts";
import { Card, EmptyState, ErrorNote, Icon, PageHeader, Spinner, StatusDot, TONE, inputClass } from "../ui.tsx";

type Filter = "open" | "may_be_fixed" | "all";

export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; count?: number }[] }) {
  return (
    <div className="inline-flex flex-wrap rounded-lg bg-page p-0.5 ring-1 ring-line" role="radiogroup">
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={`rounded-md px-3 py-1 text-sm ${value === o.value ? "bg-raised font-medium text-ink shadow-sm ring-1 ring-line" : "text-ink-2 hover:text-ink"}`}>
          {o.label}{o.count != null && <span className="tabular ml-1.5 text-xs text-muted">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

// One known bug as a row; its evidence opens below it.
function BugRow({ b }: { b: KnownBug }) {
  const [open, setOpen] = useState(false);
  const fixed = b.status === "may_be_fixed";
  return (
    <li>
      <div className="flex items-center gap-3 px-4 py-2.5">
        <StatusDot color={fixed ? TONE.good : TONE.known} label={fixed ? "May be fixed" : "Open"} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{b.request}</div>
          <div className="truncate text-xs text-muted">
            Failed in {b.times_failed} run{b.times_failed === 1 ? "" : "s"} · last <Link to={`/runs/${b.last_failed.run_id}`} className="hover:text-accent" title={dateTime(b.last_failed.at)}>{relativeTime(b.last_failed.at)}</Link> · since {relativeTime(b.first_seen.at)}
          </div>
        </div>
        {fixed && <span className="shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold" style={{ color: TONE.good, background: `color-mix(in srgb, ${TONE.good} 14%, transparent)` }}>May be fixed</span>}
        {(b.evidence || fixed) && <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="shrink-0 text-xs text-accent hover:underline">{open ? "Hide" : "Details"}</button>}
        <Link to={`/runs/${b.latest_run_id}`} className="shrink-0 text-xs text-ink-2 hover:text-ink">#{b.latest_run_id}</Link>
      </div>
      {open && (
        <div className="space-y-2 px-4 pb-3 pl-10 text-sm text-ink-2">
          {fixed && <p className="text-good-ink">Its check passed in the latest run. If the API was fixed, remove "KNOWN BUG - " from the request name in Postman.</p>}
          {b.evidence && <p className="whitespace-pre-line">{b.evidence}</p>}
        </div>
      )}
    </li>
  );
}

export function KnownBugsPage() {
  const q = useQuery({ queryKey: ["known-bugs"], queryFn: api.knownBugs });
  const [filter, setFilter] = useState<Filter>("open");
  const [search, setSearch] = useState("");
  // Groups start open only when the list is short; otherwise each shows its count until opened.
  const [toggled, setToggled] = useState<Set<string>>(new Set());
  const [full, setFull] = useState<Set<string>>(new Set());
  const bugs = q.data ?? [];
  const count = (s: KnownBug["status"]) => bugs.filter((b) => b.status === s).length;
  const needle = search.trim().toLowerCase();
  const shown = bugs.filter((b) => (filter === "all" || b.status === filter) && (!needle || `${b.request} ${b.collection.name} ${b.environment}`.toLowerCase().includes(needle)));
  // Grouped by collection and environment, largest group first.
  const groups = [...shown.reduce((m, b) => {
    const k = `${b.collection.name} · ${b.environment}`;
    return m.set(k, [...(m.get(k) ?? []), b]);
  }, new Map<string, KnownBug[]>())].sort((a, b) => b[1].length - a[1].length);
  const startOpen = shown.length <= 10;
  const toggle = (k: string) => setToggled((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const ROWS = 10;

  return (
    <>
      <PageHeader title="Known bugs" help="API bugs confirmed by the agents or marked by you. Their checks keep failing until the API is fixed; a known bug that fails in a new way is reported as a new failure." />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented value={filter} onChange={setFilter} options={[{ value: "open", label: "Open", count: count("open") }, { value: "may_be_fixed", label: "May be fixed", count: count("may_be_fixed") }, { value: "all", label: "All", count: bugs.length }]} />
        <label className="min-w-0 flex-1 sm:max-w-xs"><span className="sr-only">Search known bugs</span>
          <input className={inputClass} placeholder="Search by name, collection or environment" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      </div>
      <ErrorNote error={q.error} />
      {q.isPending ? <div className="flex justify-center py-20 text-muted"><Spinner size={24} /></div> : shown.length === 0 ? (
        <Card>
          <EmptyState icon="bug" title={needle ? "Nothing matches" : filter === "may_be_fixed" ? "Nothing looks fixed yet" : "No known bugs"}>
            {needle ? `No known bug matches "${search.trim()}".` : filter === "may_be_fixed" ? "A known bug shows here when its check passes again." : "Confirmed API bugs are listed here."}
          </EmptyState>
        </Card>
      ) : (
        <div className="space-y-3">
          {groups.map(([k, list]) => {
            const isOpen = startOpen !== toggled.has(k);
            const rows = full.has(k) ? list : list.slice(0, ROWS);
            const c = list[0].collection;
            return (
              <Card key={k}>
                <button onClick={() => toggle(k)} aria-expanded={isOpen} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-raised">
                  <Icon name="chevron" size={13} className={`shrink-0 text-muted transition ${isOpen ? "rotate-90" : ""}`} />
                  <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{c.name}</span><span className="block text-xs text-muted">{list[0].environment}</span></span>
                  <span className="tabular font-semibold">{list.length}</span>
                </button>
                {isOpen && (<>
                  <ul className="divide-y divide-line border-t border-line">{rows.map((b) => <BugRow key={b.request} b={b} />)}</ul>
                  <div className="flex justify-between gap-2 border-t border-line px-4 py-2">
                    {list.length > ROWS && !full.has(k) ? <button className="text-xs text-accent hover:underline" onClick={() => setFull((s) => new Set(s).add(k))}>Show all {list.length}</button> : <span />}
                    {c.id && <Link to={`/collections/${c.id}`} className="text-xs text-accent hover:underline">Open the collection</Link>}
                  </div>
                </>)}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
