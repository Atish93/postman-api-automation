// API contracts: a separate feature. Add a contract (OpenAPI/Swagger, a link, a Postman spec, or a
// PDF/Word/Markdown document); the Contract Analyst agent writes test cases for you to review; the team
// builds and checks a collection; you choose the Postman workspace and collection it goes to.
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { api, type ContractCheck, type ContractDetail, type ContractGap, type Endpoint, type Environment } from "../api.ts";
import { EndpointChips } from "../RunParts.tsx";
import { RUN_RESULT, ResultPill } from "../runLook.tsx";
import { dateTime, money, relativeTime } from "../format.ts";
import { GroupCheckbox, ReadyToPublish } from "../ContractRun.tsx";
import { Button, Card, EmptyState, ErrorNote, Field, Icon, MethodBadge, Modal, PageHeader, Spinner, StatusBadge, inputClass, useToast, InfoTip, StatusDot } from "../ui.tsx";

const SOURCE: Record<string, string> = { file: "Uploaded", url: "From a link", postman: "From Postman" };
const formatLabel = (c: { format: string; spec_version: string | null }) =>
  c.format === "openapi" ? (c.spec_version === "2.0" ? "Swagger 2.0" : `OpenAPI ${c.spec_version}`) : "Document";

async function toBase64(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function ContractsPage() {
  const q = useQuery({ queryKey: ["contracts"], queryFn: api.contracts });
  const [adding, setAdding] = useState(false);
  const add = <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>Add contract</Button>;
  return (
    <>
      <PageHeader title="Contracts" help="Test an API against its contract: the Contract Analyst agent writes test cases for you to review, the team builds and checks them, and you choose where they go in Postman." actions={add} />
      <ErrorNote error={q.error} />
      {q.isPending ? <div className="flex justify-center py-20 text-muted"><Spinner size={24} /></div> : !q.data?.length ? (
        <Card><EmptyState icon="file" title="No contracts yet" action={add}>
          Add an OpenAPI or Swagger file, a link to one, a spec from Postman, or the API's documentation as PDF, Word, Markdown or text.
        </EmptyState></Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {q.data.map((c) => (
            <Link key={c.id} to={`/contracts/${c.id}`} className="rounded-xl border border-line bg-card p-4 hover:border-accent">
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0"><span className="block truncate font-medium">{c.name}</span>
                  <span className="block truncate text-xs text-muted">{c.title}{c.api_version ? ` · v${c.api_version}` : ""}</span></span>
                {c.last_run && <StatusBadge status={c.last_run.status} />}
              </div>
              <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-2">
                <span className="flex items-center gap-1"><Icon name="file" size={12} />{formatLabel(c)}</span>
                <span>{c.format === "openapi" || c.endpoint_count ? `${c.endpoint_count} endpoint${c.endpoint_count === 1 ? "" : "s"}` : "endpoints found by the agent"}</span>
                <span>{SOURCE[c.source_kind]}</span>
                {c.publications > 0 && <span className="flex items-center gap-1 text-good-ink"><Icon name="check" size={12} />in Postman</span>}
                <span className="text-muted">updated {relativeTime(c.updated_at)}</span>
              </div>
            </Link>
          ))}
        </div>
      )}
      <AddContractDialog open={adding} onClose={() => setAdding(false)} />
    </>
  );
}

function AddContractDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [tab, setTab] = useState<"file" | "url" | "postman">("file");
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [ws, setWs] = useState("");
  const [spec, setSpec] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings, enabled: open && tab === "postman" });
  const connected = !!settings.data?.postman.connected;
  const workspaces = useQuery({ queryKey: ["workspaces"], queryFn: api.workspaces, enabled: open && tab === "postman" && connected });
  const chosenWs = ws || workspaces.data?.[0]?.id || "";
  const specs = useQuery({ queryKey: ["postman-specs", chosenWs], queryFn: () => api.postmanSpecs(chosenWs), enabled: open && tab === "postman" && !!chosenWs });
  const chosenSpec = spec || specs.data?.[0]?.id || "";

  const add = useMutation({
    mutationFn: async () => {
      if (tab === "file") {
        if (file!.size > 10 * 1024 * 1024) throw new Error("The file is larger than 10 MB.");
        return api.uploadContract(file!.name, await toBase64(file!), name || undefined);
      }
      if (tab === "url") return api.contractFromUrl(url.trim(), name || undefined);
      return api.contractFromPostman(chosenWs, chosenSpec, name || undefined);
    },
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: ["contracts"] });
      onClose();
      setFile(null); setUrl(""); setName("");
      navigate(`/contracts/${c.id}`);
    },
  });
  const ready = tab === "file" ? !!file : tab === "url" ? /^https?:\/\/\S+$/.test(url.trim()) : !!chosenSpec;
  const tabBtn = (t: typeof tab, label: string, icon: string) => (
    <button type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
      className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm ${tab === t ? "bg-card font-medium text-ink shadow-sm ring-1 ring-line" : "text-ink-2 hover:text-ink"}`}>
      <Icon name={icon} size={14} />{label}
    </button>
  );
  return (
    <Modal open={open} onClose={onClose} title="Add a contract"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" busy={add.isPending} disabled={!ready} onClick={() => add.mutate()}>Add contract</Button></>}>
      <div className="space-y-4">
        <div role="tablist" className="inline-flex flex-wrap gap-1 rounded-lg bg-page p-1 ring-1 ring-line">
          {tabBtn("file", "Upload a file", "upload")}{tabBtn("url", "From a link", "globe")}{tabBtn("postman", "From Postman", "plug")}
        </div>
        {tab === "file" && (
          <div>
            <input ref={input} type="file" className="sr-only" aria-label="Choose a contract file"
              accept=".json,.yaml,.yml,.pdf,.docx,.md,.markdown,.txt,.html,.htm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <button type="button" onClick={() => input.current?.click()}
              className="flex w-full flex-col items-center gap-1 rounded-lg border-2 border-dashed border-line px-4 py-6 text-sm text-ink-2 hover:border-accent hover:text-ink">
              <Icon name="upload" size={20} />
              {file ? <span className="font-medium text-ink">{file.name} <span className="font-normal text-muted">({Math.max(1, Math.round(file.size / 1024))} KB)</span></span> : "Choose a file"}
              <span className="text-xs text-muted">OpenAPI 3 or Swagger 2 (JSON or YAML), or documentation: PDF, Word (.docx), Markdown, text or HTML. Up to 10 MB.</span>
            </button>
          </div>
        )}
        {tab === "url" && (
          <Field label="Link to the contract" hint="A spec (openapi.json, swagger.yaml) or a documentation page or PDF. It can be fetched again later to see what changed.">
            <input className={`${inputClass} font-mono`} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://api.example.com/openapi.json" />
          </Field>
        )}
        {tab === "postman" && (!connected ? (
          <p className="text-sm text-ink-2">Connect Postman in <Link to="/settings" className="text-accent hover:underline" onClick={onClose}>Settings</Link> first.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Workspace">
              <select className={inputClass} value={chosenWs} onChange={(e) => { setWs(e.target.value); setSpec(""); }}>{workspaces.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
            </Field>
            <Field label="API spec" hint={specs.data?.length === 0 ? "This workspace has no specs in Postman's Spec Hub." : undefined}>
              <select className={inputClass} value={chosenSpec} onChange={(e) => setSpec(e.target.value)} disabled={!specs.data?.length}>
                {specs.data?.map((s) => <option key={s.id} value={s.id}>{s.name}{s.type ? ` (${s.type})` : ""}</option>)}
              </select>
            </Field>
          </div>
        ))}
        <Field label="Name (optional)" hint="Defaults to the API's title."><input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Payments API v2" /></Field>
        <ErrorNote error={add.error} />
      </div>
    </Modal>
  );
}

export function ContractPage() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["contracts", id], queryFn: () => api.contract(id) });
  const [selected, setSelected] = useState<Set<string> | null>(null); // null: all
  const [filter, setFilter] = useState("");
  const [onlyGaps, setOnlyGaps] = useState(false);
  const [generating, setGenerating] = useState(false);
  // Opened from a run (?gaps=<run id>): that run's gaps in the contract, at the top, and on the endpoints.
  const gapsRun = Number(useSearchParams()[0].get("gaps")) || undefined;
  const gapsQ = useQuery({ queryKey: ["contract-gaps", id, gapsRun], queryFn: () => api.contractGaps(id, gapsRun), enabled: !!gapsRun });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const refresh = useMutation({
    mutationFn: () => api.refreshContract(id),
    onSuccess: (r) => {
      qc.setQueryData(["contracts", id], r.contract);
      qc.invalidateQueries({ queryKey: ["contracts"] });
      toast("ok", r.changed ? "The contract changed: see what's different below" : "No changes since last time");
    },
    onError: (e) => toast("error", e.message),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteContract(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["contracts"] }); navigate("/contracts"); toast("ok", "Contract deleted. Its runs and what was published stay."); },
  });
  const c = q.data;
  // Each endpoint's open gaps, numbered as they are listed (G1, G2, …).
  const gapsByEndpoint = useMemo(() => {
    const m = new Map<string, string[]>();
    (gapsQ.data?.gaps ?? []).forEach((g, k) => { if (!g.intended) for (const e of g.endpoints) m.set(e, [...(m.get(e) ?? []), `G${k + 1}`]); });
    return m;
  }, [gapsQ.data]);
  const shown = useMemo(() => (c?.endpoints ?? []).filter((e) => (!filter || `${e.key} ${e.summary ?? ""} ${e.tags.join(" ")}`.toLowerCase().includes(filter.toLowerCase())) && (!onlyGaps || gapsByEndpoint.has(e.key))), [c, filter, onlyGaps, gapsByEndpoint]);
  // Groups: the spec's first tag (e.g. pet, store, user), or else the path's first part.
  const groups = useMemo(() => {
    const m = new Map<string, Endpoint[]>();
    for (const e of shown) {
      const g = e.tags[0] ?? `/${e.path.split("/").filter(Boolean)[0] ?? ""}`;
      m.set(g, [...(m.get(g) ?? []), e]);
    }
    return [...m];
  }, [shown]);
  const lastClicked = useRef<string | null>(null); // for shift-click ranges
  // When some endpoints already have tests, start with only the others selected: "Generate tests" then adds
  // tests for what's new, instead of rebuilding everything.
  const untested = useMemo(() => (c?.endpoints ?? []).filter((e) => !c?.coverage?.[e.key]).map((e) => e.key), [c]);
  const preselected = useRef<number | null>(null);
  useEffect(() => {
    if (!c || preselected.current === c.id) return;
    preselected.current = c.id;
    if (untested.length > 0 && untested.length < c.endpoints.length) setSelected(new Set(untested));
  }, [c, untested]);

  if (q.isPending) return <div className="flex justify-center py-20 text-muted"><Spinner size={24} /></div>;
  if (q.error || !c) return <ErrorNote error={q.error} />;
  const all = c.endpoints.map((e) => e.key);
  const isOn = (k: string) => (selected ? selected.has(k) : true);
  // Click one endpoint, then shift-click another: everything between them gets the same state.
  const setMany = (keys: string[], on: boolean) => setSelected((s) => {
    const n = new Set(s ?? all);
    for (const k of keys) on ? n.add(k) : n.delete(k);
    return n.size === all.length ? null : n;
  });
  const toggle = (k: string, shift: boolean) => {
    const on = !isOn(k);
    const order = shown.map((e) => e.key);
    const from = lastClicked.current ? order.indexOf(lastClicked.current) : -1;
    const to = order.indexOf(k);
    setMany(shift && from >= 0 ? order.slice(Math.min(from, to), Math.max(from, to) + 1) : [k], on);
    lastClicked.current = k;
  };

  // Select all / Deselect all act on the endpoints shown (all of them, or those matching the filter).
  const visible = shown.map((e) => e.key);
  const selectShown = (on: boolean) => setSelected((s) => {
    const n = new Set(s ?? all);
    for (const k of visible) on ? n.add(k) : n.delete(k);
    return n.size === all.length ? null : n;
  });
  const allShownOn = visible.every(isOn), noneShownOn = !visible.some(isOn);
  const count = selected ? selected.size : all.length;
  const publishedRuns = new Set(c.published.map((p) => p.run_id));
  const ready = c.runs.filter((r) => ["passed", "passed_with_known_bugs"].includes(r.status) && !publishedRuns.has(r.id)).slice(0, 3);
  const chosen = selected && selected.size < all.length ? [...selected] : undefined;

  return (
    <>
      <div className="mb-2 text-sm"><Link to="/contracts" className="text-ink-2 hover:text-ink">Contracts</Link></div>
      <PageHeader title={c.name}
        subtitle={<>{c.title}{c.api_version ? ` v${c.api_version}` : ""} · {formatLabel(c)} · {SOURCE[c.source_kind]}{c.source_kind === "url" ? <> (<span className="break-all font-mono text-xs">{c.source_ref}</span>)</> : c.filename ? ` (${c.filename})` : ""} · updated {relativeTime(c.updated_at)}</>}
        actions={<>
          {c.source_kind !== "file" && <Button icon="refresh" busy={refresh.isPending} onClick={() => refresh.mutate()}>Check for changes</Button>}
          <a href={api.contractSourceUrl(c.id)}><Button icon="download">Original</Button></a>
          <Button variant="danger" icon="trash" onClick={() => setConfirmDelete(true)}>Delete</Button>
          <Button variant="primary" icon="sparkle" disabled={c.format === "openapi" && count === 0} onClick={() => setGenerating(true)}>Generate tests</Button>
        </>} />

      <div className="space-y-4">
        {gapsRun && <GapsSection contractId={c.id} runId={gapsRun} q={gapsQ} />}
        {c.last_changes && <ChangesNote ch={c.last_changes} />}
        {c.warnings.length > 0 && (
          <div className="rounded-xl border border-line bg-card px-4 py-3 text-sm">
            {c.warnings.map((w, i) => <p key={i} className="flex gap-2"><Icon name="alert" className="mt-0.5 shrink-0 text-warn-ink" />{w}</p>)}
          </div>
        )}
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-5">
          <div className="lg:col-span-3">
            {c.format === "document" ? <DocumentCard c={c} /> : (
              <Card title={<span className="flex flex-wrap items-center gap-x-1.5">Endpoints<InfoTip align="left" text="Tick a group to select it all, or click one endpoint and shift-click another to select everything between. Endpoints that already have tests are marked; only the others are selected at first." /><span className="font-normal text-muted">· {count} of {all.length} selected for testing{all.length - untested.length > 0 ? ` · ${all.length - untested.length} already have tests` : ""}</span></span>}
                actions={<div className="flex flex-wrap gap-1">
                  {untested.length > 0 && untested.length < all.length && <Button size="sm" variant="ghost" icon="plus" onClick={() => setSelected(new Set(untested))}>Select untested ({untested.length})</Button>}
                  {gapsByEndpoint.size > 0 && <Button size="sm" variant={onlyGaps ? "secondary" : "ghost"} icon="alert" aria-pressed={onlyGaps} onClick={() => setOnlyGaps((v) => !v)}>With gaps ({gapsByEndpoint.size})</Button>}
                  <Button size="sm" variant="ghost" icon="check" disabled={allShownOn} onClick={() => selectShown(true)}>{filter ? "Select shown" : "Select all"}</Button>
                  <Button size="sm" variant="ghost" icon="x" disabled={noneShownOn} onClick={() => selectShown(false)}>{filter ? "Deselect shown" : "Deselect all"}</Button>
                </div>}>
                {all.length > 8 && <div className="px-4 pt-3"><input className={inputClass} aria-label="Filter endpoints" placeholder="Filter by path, summary or tag" value={filter} onChange={(e) => setFilter(e.target.value)} /></div>}
                {groups.map(([g, eps]) => {
                  const on = eps.filter((e) => isOn(e.key)).length;
                  return (
                    <div key={g} className="mt-2">
                      <label className="flex cursor-pointer items-center gap-3 border-b border-line bg-raised px-4 py-2 text-sm font-medium">
                        <GroupCheckbox checked={on === eps.length} partial={on > 0 && on < eps.length} label={`All endpoints in ${g}`} onChange={(v) => setMany(eps.map((e) => e.key), v)} />
                        {g} <span className="font-normal text-muted">({on}/{eps.length})</span>
                      </label>
                      <ul className="divide-y divide-line">
                        {eps.map((e) => <EndpointRow key={e.key} e={e} on={isOn(e.key)} gaps={gapsByEndpoint.get(e.key)} tested={c.coverage?.[e.key]} isNew={!!c.last_changes?.added?.includes(e.key)} toggle={(shift) => toggle(e.key, shift)} />)}
                      </ul>
                    </div>
                  );
                })}
                {shown.length === 0 && <p className="px-4 py-4 text-sm text-ink-2">{filter ? `No endpoint matches "${filter}"${onlyGaps ? " among those with gaps" : ""}.` : "No endpoint has an open gap."}</p>}
                {count === 0 && <p className="border-t border-line px-4 py-3 text-sm text-ink-2">Select at least one endpoint to generate tests.</p>}
                {untested.length === 0 && all.length > 0 && <p className="flex items-center gap-1.5 border-t border-line px-4 py-3 text-sm text-ink-2">Every endpoint has tests.<InfoTip align="left" text="Generate again only to rebuild them. When the contract gains endpoints (upload a new version, or check for changes), they are selected here on their own." /></p>}
                {untested.length > 0 && untested.length < all.length && <p className="flex items-center gap-1.5 border-t border-line px-4 py-3 text-sm text-ink-2">Only untested endpoints are selected.<InfoTip align="left" text="When their tests pass, add them to your existing collection as a folder." /></p>}
              </Card>
            )}
          </div>
          <div className="space-y-4 lg:col-span-2">
            <Card title="Test runs">
              {c.runs.length === 0 ? <p className="px-4 py-4 text-sm text-ink-2">None yet. <strong>Generate tests</strong> starts one: you'll review the test cases before anything is built.</p> : (
                <ul className="divide-y divide-line">
                  {c.runs.map((r) => (
                    <li key={r.id}><Link to={`/runs/${r.id}`} className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-raised">
                      <StatusDot color={(RUN_RESULT[r.status] ?? RUN_RESULT.error).color} /><span className="min-w-0 flex-1 truncate"><span className="tabular text-muted">#{r.id}</span> {r.environment_label}</span><ResultPill status={r.status} failed={null} />
                      <span className="text-xs text-muted">{r.cost_usd != null ? `${money(r.cost_usd)} · ` : ""}{relativeTime(r.created_at)}</span>
                    </Link></li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title="In Postman">
              {/* Runs whose tests can be added (passed, or only known bugs left) and haven't been yet: newest first. */}
              {ready.length > 0 && <div className="divide-y divide-line border-b border-line">{ready.map((r) => <ReadyToPublish key={r.id} runId={r.id} />)}</div>}
              {c.published.length === 0 ? (ready.length ? null : <p className="px-4 py-4 text-sm text-ink-2">Nothing yet. When a run passes (or its only failures are known bugs), you can add its tests here or on the run's page.</p>) : (
                <ul className="divide-y divide-line">
                  {c.published.map((p) => (
                    <li key={p.id} className="px-4 py-2.5 text-sm">
                      <div className="flex items-center gap-2"><Icon name="check" className="shrink-0 text-good" />
                        <span className="min-w-0 truncate">{p.workspace_name ?? p.workspace_id} → {p.collection_name}{p.folder_name ? ` → ${p.folder_name}` : ""}</span></div>
                      <div className="pl-6 text-xs text-muted">{p.requests} requests · {dateTime(p.published_at)}{p.run_id ? <> · <Link to={`/runs/${p.run_id}`} className="hover:text-accent">run #{p.run_id}</Link></> : ""}</div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      </div>

      <GenerateDialog c={c} open={generating} onClose={() => setGenerating(false)} endpoints={chosen} count={count} />
      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Delete this contract?"
        footer={<><Button variant="ghost" onClick={() => setConfirmDelete(false)}>Keep it</Button><Button variant="danger" icon="trash" busy={remove.isPending} onClick={() => remove.mutate()}>Delete</Button></>}>
        <p className="text-sm text-ink-2">"{c.name}" is removed from the dashboard. Its runs stay in the history, and collections already in Postman aren't touched.</p>
      </Modal>
    </>
  );
}

function EndpointRow({ e, on, gaps, tested, isNew, toggle }: { e: Endpoint; on: boolean; gaps?: string[]; tested?: { run_id: number; published: boolean }; isNew?: boolean; toggle: (shift: boolean) => void }) {
  return (
    <li>
      <label className={`flex cursor-pointer select-none items-start gap-3 px-4 py-2.5 hover:bg-raised ${on ? "" : "opacity-60"}`}>
        <input type="checkbox" className="mt-1 accent-[var(--accent)]" checked={on} aria-label={`Test ${e.key}`}
          onClick={(ev) => toggle(ev.shiftKey)} onChange={() => {}} />
        <MethodBadge method={e.method} />
        <span className="min-w-0 flex-1">
          <span className={`block break-all font-mono text-xs ${e.deprecated ? "line-through" : ""}`}>{e.path}</span>
          <span className="block truncate text-xs text-ink-2">{e.summary ?? <span className="text-muted">No summary</span>}</span>
        </span>
        <span className="flex shrink-0 flex-wrap justify-end gap-1">
          {isNew && <span className="rounded-full px-2 text-[11px] font-medium text-accent" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)" }}>New</span>}
          {tested && (
            <Link to={`/runs/${tested.run_id}`} onClick={(ev) => ev.stopPropagation()} title={`Tests from run #${tested.run_id}`}
              className="inline-flex items-center gap-1 rounded-full px-2 text-[11px] font-medium text-good-ink" style={{ background: "color-mix(in srgb, var(--status-good) 14%, transparent)" }}>
              <Icon name="check" size={11} />{tested.published ? "In Postman" : "Tests ready"}
            </Link>
          )}
          {gaps && (
            <a href={`#gap-${gaps[0]}`} onClick={(ev) => { ev.preventDefault(); document.getElementById(`gap-${gaps[0]}`)?.scrollIntoView({ behavior: "smooth", block: "center" }); }}
              title={`Contract gap${gaps.length === 1 ? "" : "s"} ${gaps.join(", ")}`}
              className="inline-flex items-center gap-1 rounded-full px-2 text-[11px] font-medium text-warn-ink" style={{ background: "color-mix(in srgb, var(--warn-ink) 14%, transparent)" }}>
              <Icon name="alert" size={11} />{gaps.length === 1 ? `1 gap · ${gaps[0]}` : `${gaps.length} gaps · ${gaps.join(", ")}`}
            </a>
          )}
          {e.secured && <span title="Needs authentication" className="text-muted"><Icon name="lock" size={13} /><span className="sr-only">needs authentication</span></span>}
          {e.responses.slice(0, 4).map((r) => <span key={r} className="rounded bg-raised px-1 font-mono text-[11px] text-ink-2 ring-1 ring-line">{r}</span>)}
        </span>
      </label>
    </li>
  );
}

function DocumentCard({ c }: { c: ContractDetail }) {
  return (
    <Card title="Document">
      <div className="space-y-3 p-4 text-sm">
        <p className="text-ink-2">The Contract Analyst reads the whole document ({(c.text_length ?? 0).toLocaleString("en")} characters) to find the endpoints, their rules and errors. {c.endpoints.length > 0 && "Endpoints it found last time:"}</p>
        {c.endpoints.length > 0 && (
          <ul className="space-y-1">{c.endpoints.map((e) => <li key={e.key} className="flex items-center gap-2"><MethodBadge method={e.method} /><span className="break-all font-mono text-xs">{e.path}</span><span className="truncate text-xs text-ink-2">{e.summary}</span></li>)}</ul>
        )}
        <details>
          <summary className="cursor-pointer text-xs text-accent">Show the text that was read</summary>
          <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-raised p-3 text-xs ring-1 ring-line">{c.text_preview}{(c.text_length ?? 0) > (c.text_preview?.length ?? 0) && "\n…"}</pre>
        </details>
      </div>
    </Card>
  );
}

function ChangesNote({ ch }: { ch: NonNullable<ContractDetail["last_changes"]> }) {
  const none = !ch.added.length && !ch.removed.length && !ch.changed.length;
  return (
    <div className="rounded-xl border px-4 py-3 text-sm" style={{ borderColor: "color-mix(in srgb, var(--status-warning) 60%, transparent)", background: "color-mix(in srgb, var(--status-warning) 8%, var(--card))" }}>
      <p className="flex items-center gap-2 font-medium"><Icon name="alert" className="text-warn-ink" />The contract changed {ch.at ? relativeTime(ch.at) : ""}{ch.from_version !== ch.to_version && ch.to_version ? ` (v${ch.from_version ?? "?"} → v${ch.to_version})` : ""}. Generate the tests again to cover it.</p>
      {none ? <p className="mt-1 text-ink-2">{ch.text_changed ? "The document's text changed." : "Only details changed."}</p> : (
        <ul className="mt-2 space-y-0.5 text-xs">
          {ch.added.map((k) => <li key={k}><span className="text-good-ink">+ added</span> <span className="font-mono">{k}</span></li>)}
          {ch.removed.map((k) => <li key={k}><span className="text-bad-ink">− removed</span> <span className="font-mono">{k}</span></li>)}
          {ch.changed.map((x) => <li key={x.key}><span className="text-warn-ink">~ changed</span> <span className="font-mono">{x.key}</span>: {x.what.join(", ")}</li>)}
        </ul>
      )}
    </div>
  );
}

function GenerateDialog({ c, open, onClose, endpoints, count }: { c: ContractDetail; open: boolean; onClose: () => void; endpoints?: string[]; count: number }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const envs = useQuery({ queryKey: ["environments"], queryFn: api.environments, enabled: open });
  const [envId, setEnvId] = useState<number | null>(null);
  const [focus, setFocus] = useState("");
  const [creating, setCreating] = useState(false);
  const [anyway, setAnyway] = useState(false);
  const chosenEnv = envId ?? envs.data?.[0]?.id ?? null;
  const env = envs.data?.find((e) => e.id === chosenEnv);
  const isSpec = c.format === "openapi";
  const check = useQuery({
    queryKey: ["contract-check", c.id, chosenEnv, env?.updated_at, endpoints?.join(",")],
    queryFn: () => api.contractCheck(c.id, chosenEnv!, endpoints),
    enabled: open && isSpec && !!chosenEnv && !creating, retry: false,
  });
  const verdict = check.data?.probe?.verdict;
  const blocked = isSpec && (verdict === "not_found" || verdict === "unreachable") && !anyway;
  const start = useMutation({
    mutationFn: () => api.startRun({ kind: "ai", ai_mode: "contract", contract_id: c.id, environment_id: chosenEnv!, ...(endpoints && { endpoints }), ...(focus.trim() && { request: focus.trim() }) }),
    onSuccess: (run) => { qc.invalidateQueries({ queryKey: ["runs"] }); qc.invalidateQueries({ queryKey: ["contracts"] }); onClose(); navigate(`/runs/${run.id}`); },
  });
  useEffect(() => setAnyway(false), [chosenEnv]);

  return (
    <Modal open={open} onClose={onClose} title={`Generate tests for "${c.name}"`} wide
      footer={creating ? null : <>
        {/* Say why Start is held, so it isn't mistaken for missing credentials (those never block it). */}
        {(blocked || !chosenEnv) && (
          <span className="mr-auto flex items-center gap-1.5 text-xs text-bad-ink">
            <Icon name="alert" size={12} />
            {!chosenEnv ? "Choose or create an environment first." : verdict === "not_found"
              ? "Held: the contract's endpoint isn't at this base URL. Fix the base URL above, or tick Start anyway."
              : "Held: nothing answered at this base URL. Check it above, or tick Start anyway."}
          </span>
        )}
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="sparkle" busy={start.isPending} disabled={!chosenEnv || blocked} onClick={() => start.mutate()}>Start</Button>
      </>}>
      <div className="space-y-4">
        <ol className="space-y-1.5 text-sm text-ink-2">
          <li><strong className="text-ink">1. Analyse.</strong> The Contract Analyst reads {isSpec ? `${count === c.endpoints.length ? "every endpoint" : `the ${count} selected endpoint${count === 1 ? "" : "s"}`}` : "the document"} and writes test cases, each tied to what the contract says.</li>
          <li><strong className="text-ink">2. You review them.</strong> Keep, edit, remove or add cases, or send them back with feedback. Nothing is built before you approve.</li>
          <li><strong className="text-ink">3. Build and check.</strong> The collection logs in once (if the API has a login) and shares the credentials with every request; it runs on the environment, test mistakes are fixed, and contract violations are marked as known bugs.</li>
          <li><strong className="text-ink">4. You choose where it goes.</strong> Nothing reaches Postman until you pick the workspace and collection and confirm.</li>
        </ol>
        {creating ? (
          <NewEnvironmentForm c={c} suggested={check.data?.suggested_base_url ?? c.servers.find((s) => /^https?:/.test(s)) ?? ""}
            onCancel={() => setCreating(false)} onCreated={(id) => { setEnvId(id); setCreating(false); }} />
        ) : envs.data?.length === 0 ? (
          <div className="text-sm">No environments yet. <button className="text-accent hover:underline" onClick={() => setCreating(true)}>Create one for this API</button>.</div>
        ) : (
          <>
            <Field label="Environment to check the tests on">
              <div className="flex flex-col gap-2 sm:flex-row">
                <select className={inputClass} value={chosenEnv ?? ""} onChange={(e) => setEnvId(Number(e.target.value))}>{envs.data?.map((e) => <option key={e.id} value={e.id}>{e.label} ({e.base_url})</option>)}</select>
                <Button icon="plus" onClick={() => setCreating(true)}>New for this API</Button>
              </div>
            </Field>
            {isSpec && env && <PreRunCheck c={c} env={env} check={check} anyway={anyway} setAnyway={setAnyway} />}
          </>
        )}
        {!creating && <>
          <Field label="Anything to focus on? (optional)" hint="e.g. 'Mostly error handling', 'Skip the admin endpoints', 'Use the sandbox card numbers from section 4'.">
            <textarea className={inputClass} rows={2} value={focus} onChange={(e) => setFocus(e.target.value)} />
          </Field>
          <p className="text-xs text-muted">An AI run: usually well under a dollar for a small API; the cost is shown on the run.</p>
          <ErrorNote error={start.error} />
        </>}
      </div>
    </Modal>
  );
}

// "Before you start": is this environment the API the contract describes, and are its credentials set?
function PreRunCheck({ c, env, check, anyway, setAnyway }: { c: ContractDetail; env: Environment; check: ReturnType<typeof useQuery<ContractCheck>>; anyway: boolean; setAnyway: (v: boolean) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [values, setValues] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: (patch: { base_url?: string; vars?: Record<string, string> }) => {
      const kept = env.variables.map((v) => ({ key: v.key, value: v.secret ? (patch.vars?.[v.key] ?? null) : (patch.vars?.[v.key] ?? v.value), secret: v.secret }));
      const added = Object.entries(patch.vars ?? {}).filter(([k]) => !env.variables.some((v) => v.key === k))
        .map(([key, value]) => ({ key, value, secret: !!check.data?.credentials.find((x) => x.key === key)?.secret }));
      return api.updateEnvironment(env.id, { name: env.name, label: env.label, base_url: patch.base_url ?? env.base_url, health_path: env.health_path, variables: [...kept, ...added] });
    },
    onSuccess: (e) => { toast("ok", `Saved to ${e.label}`); setValues({}); qc.invalidateQueries({ queryKey: ["environments"] }); },
    onError: (e) => toast("error", e.message),
  });
  if (check.isPending) return <div className="flex items-center gap-2 text-sm text-muted"><Spinner size={14} />Checking the environment against the contract…</div>;
  if (check.error) return <ErrorNote error={check.error} />;
  const d = check.data!;
  const p = d.probe;
  const bad = p && (p.verdict === "not_found" || p.verdict === "unreachable");
  const line = (ok: boolean | null, children: React.ReactNode) => (
    <li className="flex gap-2"><Icon name={ok === null ? "alert" : ok ? "check" : "x"} className={`mt-0.5 shrink-0 ${ok === null ? "text-warn-ink" : ok ? "text-good" : "text-bad-ink"}`} /><span className="min-w-0">{children}</span></li>
  );
  const missing = d.credentials.filter((v) => !v.present && !v.auto);
  return (
    <div className="space-y-3 rounded-lg bg-page p-3 text-sm ring-1 ring-line">
      <div className="text-xs font-medium text-muted">Before you start</div>
      <ul className="space-y-2">
        {p && line(p.verdict === "ok" || p.verdict === "needs_auth" ? true : p.verdict === "server_error" ? null : false, <>
          <span className="font-mono text-xs">{p.endpoint}</span> {p.status ? <>answered <strong>{p.status}</strong></> : <>got no answer ({p.error})</>} at <span className="break-all font-mono text-xs">{p.url}</span>.{" "}
          {p.verdict === "ok" ? "The API is there." : p.verdict === "needs_auth" ? "The API is there; it wants credentials." : p.verdict === "server_error" ? "The server answered with an error; the run may stop on server issues." :
            p.verdict === "not_found" ? <strong>The contract's endpoint isn't at this base URL, so every test would fail.</strong> : <strong>Nothing answered at this address.</strong>}
        </>)}
        {d.base_url_matches === false && d.suggested_base_url && line(bad ? false : null, <>
          The contract says the API is at <span className="break-all font-mono text-xs">{d.suggested_base_url}</span>; {env.label} uses <span className="break-all font-mono text-xs">{env.base_url}</span>.{" "}
          <button className="text-accent hover:underline" disabled={save.isPending} onClick={() => save.mutate({ base_url: d.suggested_base_url! })}>Use the contract's base URL in {env.label}</button>
        </>)}
        {d.credentials.map((v) => line(v.auto || v.present ? true : null, <>
          <span className="font-mono text-xs">{`{{${v.key}}}`}</span> <span className="text-ink-2">{v.purpose}</span>{" "}
          {v.auto ? <span className="text-xs text-muted">(fetched by the tests: no need to set it)</span> : v.present ? <span className="text-xs text-good-ink">set in {env.label}</span> : <span className="text-xs text-warn-ink">not set in {env.label}</span>}
          {!v.auto && !v.present && v.how && <span className="mt-0.5 block text-xs text-muted">{v.how}</span>}
        </>))}
        {d.login && line(true, <>The tests log in once with <span className="font-mono text-xs">{d.login.endpoint}</span> ({d.login.why}) and share the token with every request.</>)}
        {!d.credentials.length && line(true, "The contract doesn't ask for credentials.")}
      </ul>
      {missing.length > 0 && (
        <form className="space-y-2 border-t border-line pt-3" onSubmit={(e) => { e.preventDefault(); save.mutate({ vars: Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim())) }); }}>
          <div className="text-xs text-ink-2">Missing credentials don't stop the run: tests of endpoints that check them will fail with 401/403 until they're set. Add them to {env.label} here (secrets are stored encrypted). For the demo Petstore, the api_key <span className="font-mono">special-key</span> works.</div>
          <div className="grid gap-2 sm:grid-cols-2">
            {missing.map((v) => (
              <input key={v.key} className={`${inputClass} font-mono`} aria-label={`Value for ${v.key}`} placeholder={v.key} type={v.secret ? "password" : "text"} autoComplete="off"
                value={values[v.key] ?? ""} onChange={(e) => setValues((x) => ({ ...x, [v.key]: e.target.value }))} />
            ))}
          </div>
          <Button type="submit" size="sm" busy={save.isPending} disabled={!Object.values(values).some((v) => v.trim())}>Save to {env.label}</Button>
        </form>
      )}
      {bad && (
        <label className="flex items-start gap-2 border-t border-line pt-3 text-xs text-ink-2">
          <input type="checkbox" className="mt-0.5 accent-[var(--accent)]" checked={anyway} onChange={(e) => setAnyway(e.target.checked)} />
          Start anyway (for example, if this endpoint is turned off on purpose)
        </label>
      )}
    </div>
  );
}

// A new environment for this API, prefilled from the contract: base URL and the credentials it needs.
function NewEnvironmentForm({ c, suggested, onCancel, onCreated }: { c: ContractDetail; suggested: string; onCancel: () => void; onCreated: (id: number) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const vars = (c.auth?.variables ?? []).filter((v) => !v.auto);
  const [label, setLabel] = useState(`${c.title.replace(/swagger\s*/i, "").split(/[-–(]/)[0].trim().slice(0, 30) || "API"} Test`);
  const [baseUrl, setBaseUrl] = useState(suggested);
  const [values, setValues] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: () => {
      const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "api";
      return api.createEnvironment({ name: /^[a-z0-9]/.test(slug) ? slug : `e${slug}`, label: label.trim(), base_url: baseUrl.trim().replace(/\/+$/, ""), health_path: "/",
        variables: vars.map((v) => ({ key: v.key, value: values[v.key] ?? "", secret: v.secret })) });
    },
    onSuccess: (e) => { toast("ok", `Created ${e.label}`); qc.invalidateQueries({ queryKey: ["environments"] }); onCreated(e.id); },
  });
  return (
    <form className="space-y-3 rounded-lg bg-page p-3 ring-1 ring-line" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
      <div className="text-sm font-medium">New environment for {c.name}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name"><input className={inputClass} required value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
        <Field label="Base URL" hint={suggested ? "From the contract's servers" : "Where the API lives, including any path prefix like /api/v3"}>
          <input className={`${inputClass} font-mono`} required type="url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.example.com/v1" />
        </Field>
        {vars.map((v) => (
          <Field key={v.key} label={v.key} hint={v.purpose}>
            <input className={`${inputClass} font-mono`} type={v.secret ? "password" : "text"} autoComplete="off" value={values[v.key] ?? ""} onChange={(e) => setValues((x) => ({ ...x, [v.key]: e.target.value }))} placeholder="optional now, needed for the tests" />
          </Field>
        ))}
      </div>
      <ErrorNote error={create.error} />
      <div className="flex gap-2"><Button type="submit" variant="primary" busy={create.isPending}>Create and use it</Button><Button type="button" variant="ghost" onClick={onCancel}>Back</Button></div>
    </form>
  );
}

// ---- Gaps a contract run found: where the contract is silent or unclear, so nothing was tested ----
function GapsSection({ contractId, runId, q }: { contractId: number; runId: number; q: ReturnType<typeof useQuery<{ run: { id: number } | null; gaps: ContractGap[] }>> }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const decide = useMutation({
    mutationFn: ({ key, intended }: { key: string; intended: boolean }) => api.setGapIntended(contractId, key, intended),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["contract-gaps", contractId] }); toast("ok", r.intended ? "Marked as intended: future runs won't raise it" : "Reopened"); },
    onError: (e) => toast("error", e.message),
  });
  // Arriving with #gap-<key> (from the run page): open that gap and bring it into view.
  useEffect(() => {
    const key = location.hash.match(/^#gap-([0-9a-f]{12})$/)?.[1];
    if (!key || !q.data) return;
    setOpen((s) => new Set(s).add(key));
    requestAnimationFrame(() => document.getElementById(`gap-${key}`)?.scrollIntoView({ block: "center" }));
  }, [q.data]);
  const gaps = q.data?.gaps ?? [];
  const openCount = gaps.filter((g) => !g.intended).length;
  const suggestions = gaps.filter((g) => !g.intended && g.suggestion);
  const copyAll = () => navigator.clipboard.writeText(suggestions.map((g) => `# ${g.text}\n${g.endpoints.length ? `(${g.endpoints.join(", ")})\n` : ""}${g.suggestion}`).join("\n\n"))
    .then(() => toast("ok", "Suggestions copied"), () => toast("error", "Couldn't copy: your browser blocked it"));
  const toggle = (key: string) => setOpen((s) => { const n = new Set(s); n.has(key) ? n.delete(key) : n.add(key); return n; });
  return (
    <section aria-labelledby="gaps-title" className="rounded-xl border bg-card" style={{ borderColor: "color-mix(in srgb, var(--warn-ink) 45%, transparent)" }}>
      <header className="flex flex-wrap items-center justify-between gap-2 rounded-t-xl border-b border-line px-4 py-3" style={{ background: "color-mix(in srgb, var(--warn-ink) 6%, transparent)" }}>
        <div className="flex flex-wrap items-center gap-2">
          <Icon name="alert" className="text-warn-ink" />
          <h2 id="gaps-title" className="font-semibold">Gaps found in <Link to={`/runs/${runId}`} className="text-accent hover:underline">Run #{runId}</Link></h2>
          {q.data && <span className="rounded-full px-2 py-0.5 text-xs text-warn-ink" style={{ background: "color-mix(in srgb, var(--warn-ink) 14%, transparent)" }}>{openCount} open</span>}
          <span className="text-sm text-ink-2">not tested because the contract is silent or unclear</span>
        </div>
        <Link to={`/runs/${runId}`} className="text-sm text-accent hover:underline">← Back to Run #{runId}</Link>
      </header>
      {q.isPending ? <div className="flex justify-center py-8 text-muted"><Spinner /></div> : q.error ? <div className="p-4"><ErrorNote error={q.error} /></div>
        : !q.data?.run ? <p className="px-4 py-4 text-sm text-ink-2">That run isn't a run of this contract.</p>
        : gaps.length === 0 ? <p className="px-4 py-4 text-sm text-ink-2">The analyst found nothing silent or unclear in what it tested.</p> : (
        <ul className="divide-y divide-line">
          {gaps.map((g, k) => {
            const expanded = open.has(g.key);
            const canSuggest = !!(g.contract_now || g.suggestion);
            return (
              <li key={g.key} id={`gap-${g.key}`} className={`scroll-mt-24 px-4 py-3 ${g.intended ? "opacity-60" : ""}`}>
                <span id={`gap-G${k + 1}`} className="scroll-mt-24" />
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 basis-96">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-muted">G{k + 1}</span>
                      {g.endpoints.length > 0 && <EndpointChips keys={g.endpoints} />}
                      {g.intended && <span className="rounded-full bg-raised px-2 py-0.5 text-xs text-ink-2 ring-1 ring-line">Marked as intended</span>}
                    </div>
                    <p className="mt-1.5 text-sm">{g.text}</p>
                    {g.not_tested && <p className="mt-0.5 text-xs text-muted">Not tested: {g.not_tested}</p>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {canSuggest && <Button size="sm" aria-expanded={expanded} onClick={() => toggle(g.key)}>{expanded ? "Hide suggestion" : "Suggest a fix"}</Button>}
                    <Button size="sm" variant="ghost" busy={decide.isPending && decide.variables?.key === g.key} onClick={() => decide.mutate({ key: g.key, intended: !g.intended })}>{g.intended ? "Reopen" : "This is intended"}</Button>
                  </div>
                </div>
                {expanded && canSuggest && (
                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    <div><div className="text-xs font-semibold uppercase tracking-wide text-muted">Contract today</div>
                      <pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded-lg bg-page p-3 font-mono text-xs text-ink-2 ring-1 ring-line">{g.contract_now ?? "(not quoted by the analyst)"}</pre></div>
                    <div>
                      <div className="flex justify-between gap-2"><span className="text-xs font-semibold uppercase tracking-wide text-muted">Suggested wording</span>
                        {g.suggestion && <button className="text-xs text-accent hover:underline" onClick={() => navigator.clipboard.writeText(g.suggestion!).then(() => toast("ok", "Suggestion copied"))}>Copy</button>}</div>
                      <pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded-lg border p-3 font-mono text-xs" style={{ background: "color-mix(in srgb, var(--status-good) 8%, var(--page))", borderColor: "color-mix(in srgb, var(--status-good) 35%, transparent)" }}>{g.suggestion ?? "(no suggestion)"}</pre>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {gaps.length > 0 && (
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm text-ink-2">
          <span>Fix them in the contract, then upload a new version. The next run tests what the contract now answers.</span>
          {suggestions.length > 0 && <Button size="sm" icon="copy" onClick={copyAll}>Copy all suggestions</Button>}
        </footer>
      )}
    </section>
  );
}
