// The dashboard answers three questions, in order: is it healthy, what changed, and what needs me?
// Short labels; details are in (i) tips and on the pages each item links to.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api, type Dashboard } from "../api.ts";
import { RunRow } from "../runLook.tsx";
import { ResultsChart } from "../charts.tsx";
import { money, percent, relativeTime } from "../format.ts";
import { Card, EmptyState, ErrorNote, Icon, PageHeader, Segmented, Spinner, StatCard, StatusDot, TONE } from "../ui.tsx";

const RANGES = [{ value: "7", label: "7 days" }, { value: "14", label: "14 days" }, { value: "30", label: "30 days" }] as const;
type Range = (typeof RANGES)[number]["value"];

function stored<T extends string>(key: string, fallback: T): T {
  try { return (localStorage.getItem(key) as T) || fallback; } catch { return fallback; }
}
function store(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* private mode: not remembered */ }
}

export function DashboardPage() {
  const [range, setRange] = useState<Range>(() => stored("dash.range", "14"));
  const [envId, setEnvId] = useState<number | null>(null);
  const q = useQuery({ queryKey: ["dashboard", range, envId], queryFn: () => api.dashboard(Number(range), envId), refetchInterval: 15_000, placeholderData: (p) => p });
  const pick = (r: Range) => { setRange(r); store("dash.range", r); };

  const header = (
    <PageHeader title="Dashboard" actions={<>
      <Segmented label="Time range" value={range} onChange={pick} options={RANGES.map((r) => ({ ...r }))} />
      {q.data && q.data.environments.length > 1 && (
        <label className="relative inline-flex">
          <span className="sr-only">Environment</span>
          <select value={envId ?? ""} onChange={(e) => setEnvId(e.target.value ? Number(e.target.value) : null)}
            className="min-h-9 max-w-[14rem] appearance-none truncate rounded-lg border border-line bg-card py-1.5 pl-3 pr-8 text-sm text-ink focus:border-accent focus:outline-none">
            <option value="">All environments</option>
            {q.data.environments.map((e) => <option key={e.id} value={e.id}>{e.label}{e.runs ? "" : " (no runs yet)"}</option>)}
          </select>
          <Icon name="chevron" size={12} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rotate-90 text-muted" />
        </label>
      )}
      <Link to="/collections" className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink hover:opacity-90"><Icon name="play" size={14} />Run tests</Link>
    </>} />
  );

  if (q.isPending) return <>{header}<div className="flex justify-center py-20 text-muted"><Spinner size={24} /></div></>;
  if (q.error) return <>{header}<ErrorNote error={q.error} /></>;
  const d = q.data;
  if (!d.latest_runs.length && !envId) return <>{header}<GettingStarted /></>;
  // An environment nothing has run in: say so, and offer the ones that have runs, rather than a page of zeros.
  if (!d.latest_runs.length && envId) {
    const picked = d.environments.find((e) => e.id === envId);
    const withRuns = d.environments.filter((e) => e.runs > 0);
    return (
      <>{header}
        <Card>
          <EmptyState icon="globe" title={`No tests have run in ${picked?.label ?? "this environment"} yet`}
            action={<div className="flex flex-wrap justify-center gap-2">
              <button onClick={() => setEnvId(null)} className="inline-flex min-h-9 items-center rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink hover:opacity-90">Show all environments</button>
              {withRuns.map((e) => (
                <button key={e.id} onClick={() => setEnvId(e.id)} className="inline-flex min-h-9 items-center rounded-lg border border-line px-3 text-sm hover:border-ink-2">{e.label}</button>
              ))}
            </div>}>
            Pick it when you start a run and its results show here.{withRuns.length ? " Environments with runs:" : ""}
          </EmptyState>
        </Card>
      </>
    );
  }

  return (
    <>
      {header}
      <div className="space-y-5">
        <Health d={d} />
        <Numbers d={d} />
        <div className="grid items-stretch gap-4 lg:grid-cols-5">
          <Chart d={d} />
          <ToDo d={d} />
        </div>
        <div className="grid items-stretch gap-4 lg:grid-cols-2">
          <RecentRuns d={d} />
          <KnownBugs d={d} />
        </div>
      </div>
    </>
  );
}

// ---- 1. Is it healthy? One answer, and three counts that lead to the details ----
function Health({ d }: { d: Dashboard }) {
  const h = d.health;
  const look = h.status === "attention" ? { title: "Needs attention", color: TONE.bad } : h.status === "good" ? { title: "All good", color: TONE.good } : { title: "No recent runs", color: TONE.neutral };
  const rate = d.current.pass_rate;
  const circ = 2 * Math.PI * 36;
  const signals = [
    { value: d.current.failed_checks.new, label: "new failures", color: TONE.bad, to: "/runs?status=failed" },
    { value: d.known_bugs.length, label: "known bugs", color: TONE.known, to: "/known-bugs" },
    { value: d.current.failed_checks.server_errors, label: "server errors", color: TONE.server, to: "/runs" },
  ];
  return (
    <section aria-label="Health" className="flex flex-wrap items-center gap-5 rounded-2xl border p-5"
      style={{ borderColor: `color-mix(in srgb, ${look.color} 35%, var(--line))`, background: `color-mix(in srgb, ${look.color} 6%, var(--card))` }}>
      <div className="relative size-[84px] shrink-0">
        <svg width="84" height="84" viewBox="0 0 84 84" role="img" aria-label={rate == null ? "No runs" : `${percent(rate)} of runs passed`}>
          <circle cx="42" cy="42" r="36" fill="none" stroke="var(--line)" strokeWidth="8" />
          {rate != null && <circle cx="42" cy="42" r="36" fill="none" stroke={TONE.good} strokeWidth="8" strokeLinecap="round" strokeDasharray={`${circ * rate} ${circ}`} transform="rotate(-90 42 42)" />}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-bold tabular">{rate == null ? "–" : percent(rate)}</span>
          <span className="text-[10px] text-ink-2">passed</span>
        </div>
      </div>
      <div className="min-w-0 flex-1 basis-64">
        <div className="flex items-center gap-2"><StatusDot color={look.color} /><h2 className="text-lg font-semibold">{look.title}</h2></div>
        <p className="mt-1 text-ink-2">{h.message}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {signals.map((s) => (
          <Link key={s.label} to={s.to} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-line bg-page px-3.5 hover:border-ink-2">
            <StatusDot color={s.color} /><span className="text-lg font-bold tabular">{s.value}</span><span className="text-sm text-ink-2">{s.label}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

// ---- 2. What changed: four numbers against the period before ----
function Numbers({ d }: { d: Dashboard }) {
  const c = d.current, p = d.previous, days = d.days;
  const rateDiff = c.pass_rate != null && p.pass_rate != null ? Math.round((c.pass_rate - p.pass_rate) * 100) : null;
  const runDiff = c.runs - p.runs;
  const costDiff = c.ai_cost_usd - p.ai_cost_usd;
  const before = `the ${days} days before`;
  const is = d.issues;
  return (
    <section aria-label={`Last ${days} days`} className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <StatCard label="Open issues" value={is.open}
        delta={is.change == null ? undefined : is.change === 0 ? { text: "same", tone: "neutral" } : { text: `${is.change > 0 ? "▲" : "▼"} ${Math.abs(is.change)}`, tone: is.change > 0 ? "bad" : "good" }}
        help="Failing test cases in the latest run of each collection. A test case failing in several runs or environments counts once. The change is since each collection's run before."
        split={[{ value: is.new, color: TONE.bad }, { value: is.known, color: TONE.known }]}
        note={`${is.new} new · ${is.known} known bug${is.known === 1 ? "" : "s"}`} />
      <StatCard label="Fixed" value={is.fixed} delta={{ text: "this period", tone: is.fixed ? "good" : "neutral" }}
        help={`Test cases that failed in the last ${days} days and pass in their collection's latest run.`}
        split={[{ value: is.fixed ? 1 : 0, color: TONE.good }]} note={`stopped failing in ${days} days`} />
      <StatCard label="Pass rate" value={percent(c.pass_rate)}
        delta={rateDiff == null ? undefined : { text: `${rateDiff > 0 ? "+" : ""}${rateDiff} pts`, tone: rateDiff > 0 ? "good" : rateDiff < 0 ? "bad" : "neutral" }}
        help={`Runs that passed in the last ${days} days, including ${c.known_bug_runs} whose only failures are known bugs. Compared with ${before}.`}
        trend={d.daily.map((x) => (x.pass_rate == null ? null : x.pass_rate * 100))} trendColor={TONE.good} />
      <StatCard label="Runs" value={c.runs} delta={{ text: runDiff === 0 ? "same" : `${runDiff > 0 ? "+" : "−"}${Math.abs(runDiff)}`, tone: "neutral" }}
        help={`Finished runs in the last ${days} days (${p.runs} ${before}). Cancelled runs aren't counted.`} trend={d.daily.map((x) => x.total)} />
      <StatCard label="AI cost" value={money(c.ai_cost_usd) || "$0"}
        delta={Math.abs(costDiff) < 0.005 ? undefined : { text: `${costDiff > 0 ? "+" : "−"}${money(Math.abs(costDiff))}`, tone: costDiff > 0 ? "bad" : "good" }}
        help={`Estimated at API prices for ${c.ai_runs} AI run${c.ai_runs === 1 ? "" : "s"} (${money(p.ai_cost_usd) || "$0"} ${before}). Your Claude Console has the billed amount.`}
        trend={d.daily.map((x) => x.cost_usd)} />
    </section>
  );
}

// ---- One chart, switchable ----
function Chart({ d }: { d: Dashboard }) {
  const [mode, setMode] = useState<"runs" | "checks">("runs");
  return (
    <Card className="min-w-0 lg:col-span-3" title="Results over time"
      actions={<Segmented label="Show" value={mode} onChange={setMode} options={[{ value: "runs", label: "Runs" }, { value: "checks", label: "Failed checks" }]} />}>
      <div className="p-4"><ResultsChart daily={d.daily} mode={mode} /></div>
    </Card>
  );
}

// ---- 3. What needs me: one action each ----
const TODO_LOOK: Record<Dashboard["todos"][number]["kind"], { icon: string; color: string }> = {
  failed_run: { icon: "x", color: TONE.bad },
  stopped_run: { icon: "pause", color: TONE.server },
  ready: { icon: "upload", color: TONE.accent },
  maybe_fixed: { icon: "check", color: TONE.good },
  gaps: { icon: "alert", color: TONE.known },
};
function ToDo({ d }: { d: Dashboard }) {
  return (
    <Card className="min-w-0 lg:col-span-2" title={<span className="flex items-center gap-2">To do{d.todos.length > 0 && <span className="rounded-full bg-warn-ink px-2 text-xs font-semibold text-page">{d.todos.length}</span>}</span>}>
      {d.todos.length === 0 ? <p className="px-4 py-10 text-center text-sm text-ink-2">Nothing needs you right now.</p> : (
        <ul className="divide-y divide-line">
          {d.todos.map((t, i) => {
            const look = TODO_LOOK[t.kind];
            return (
              <li key={i} className="flex items-center gap-3 px-4 py-3">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg" style={{ color: look.color, background: `color-mix(in srgb, ${look.color} 15%, transparent)` }}><Icon name={look.icon} size={15} /></span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{t.title}</div>
                  <div className="truncate text-xs text-muted">{t.detail}{t.at ? ` · ${relativeTime(t.at)}` : ""}</div>
                </div>
                <Link to={t.link} className="inline-flex min-h-8 shrink-0 items-center rounded-lg px-3 text-sm font-medium ring-1 ring-line hover:bg-raised">{t.action}</Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

// The two lists at the bottom are the same size, side by side: a fixed height on wide screens, the list scrolling
// inside it when it's longer (on phones they stack and keep their natural height).
const PANEL = "flex flex-col lg:h-[26rem]";
const PANEL_LIST = "min-h-0 flex-1 divide-y divide-line overflow-y-auto";

// ---- Recent runs: a dot, a name, one result (the same rows as the runs page) ----
function RecentRuns({ d }: { d: Dashboard }) {
  return (
    <Card className={PANEL} title="Recent runs" actions={<Link to="/runs" className="text-sm text-accent hover:underline">All runs</Link>}>
      {d.latest_runs.length === 0 ? <p className="px-4 py-8 text-sm text-ink-2">No runs for this environment yet.</p> : (
        <ul className={PANEL_LIST}>
          {d.latest_runs.map((r) => <li key={r.id}><RunRow r={r} /></li>)}
        </ul>
      )}
    </Card>
  );
}

// ---- Known bugs, grouped by collection, largest first ----
function KnownBugs({ d }: { d: Dashboard }) {
  const groups = [...d.known_bugs.reduce((m, b) => {
    const k = `${b.collection} · ${b.environment}`;
    const g = m.get(k) ?? { name: b.collection, environment: b.environment, run: b.run_id, items: new Set<string>(), count: 0 };
    g.items.add(b.request); g.count++;
    return m.set(k, g);
  }, new Map<string, { name: string; environment: string; run: number; items: Set<string>; count: number }>()).values()].sort((a, b) => b.count - a.count);
  const [open, setOpen] = useState<string | null>(groups[0] ? `${groups[0].name} · ${groups[0].environment}` : null);
  const max = groups[0]?.count ?? 1;
  return (
    <Card className={PANEL} title={<span>Known bugs <span className="font-normal text-muted">{d.known_bugs.length}</span></span>} actions={<Link to="/known-bugs" className="text-sm text-accent hover:underline">All known bugs</Link>}>
      {groups.length === 0 ? <p className="px-4 py-8 text-sm text-ink-2">No known bugs are failing in the latest runs.</p> : (
        <ul className={PANEL_LIST}>
          {groups.map((g) => {
            const k = `${g.name} · ${g.environment}`, isOpen = open === k;
            const names = [...g.items];
            return (
              <li key={k}>
                <button onClick={() => setOpen(isOpen ? null : k)} aria-expanded={isOpen} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-raised">
                  <Icon name="chevron" size={13} className={`shrink-0 text-muted transition ${isOpen ? "rotate-90" : ""}`} />
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium">{g.name}</span><span className="block text-xs text-muted">{g.environment}</span></span>
                  <span className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-line"><span className="block h-full" style={{ width: `${(g.count / max) * 100}%`, background: TONE.known }} /></span>
                  <span className="w-7 text-right font-semibold tabular">{g.count}</span>
                </button>
                {isOpen && (
                  <ul className="space-y-1 px-4 pb-3 pl-11 text-sm text-ink-2">
                    {names.slice(0, 4).map((n) => <li key={n} className="truncate">{n}</li>)}
                    <li><Link to={`/runs/${g.run}`} className="text-sm text-accent hover:underline">{names.length > 4 ? `See all ${names.length}` : "Open the run"}</Link></li>
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function GettingStarted() {
  const steps = [
    { to: "/settings", icon: "key", title: "Connect Postman", text: "Save your API key." },
    { to: "/collections", icon: "folder", title: "Add a collection", text: "Import or upload one." },
    { to: "/environments", icon: "globe", title: "Add an environment", text: "Its base URL and variables." },
    { to: "/collections", icon: "play", title: "Run it", text: "Plain or with AI agents." },
  ];
  return (
    <Card>
      <EmptyState icon="sparkle" title="No runs yet">Four steps to your first run.</EmptyState>
      <ol className="grid gap-3 px-4 pb-6 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((s, i) => (
          <li key={s.title}>
            <Link to={s.to} className="flex h-full gap-3 rounded-lg border border-line bg-raised p-3 hover:border-accent">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-page text-xs font-semibold ring-1 ring-line">{i + 1}</span>
              <span><span className="block text-sm font-medium">{s.title}</span><span className="block text-xs text-ink-2">{s.text}</span></span>
            </Link>
          </li>
        ))}
      </ol>
    </Card>
  );
}
