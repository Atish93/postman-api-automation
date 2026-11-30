import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api.ts";
import { EmailSettingsCard } from "../EmailSettingsCard.tsx";
import { BackupsCard, PasswordCard, RunsCard } from "../AdminCards.tsx";
import { Button, Card, ErrorNote, Field, Icon, InfoTip, PageHeader, Spinner, inputClass, useToast } from "../ui.tsx";

// Who pays for AI runs. With a key here they're billed to its Claude Platform account; without one, the
// server's ANTHROPIC_API_KEY or the Claude Code login on the server is used.
function ClaudeCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const [key, setKey] = useState("");
  const save = useMutation({
    mutationFn: (k: string | null) => api.saveClaudeKey(k),
    onSuccess: (_r, k) => {
      setKey("");
      qc.invalidateQueries({ queryKey: ["settings"] });
      toast("ok", k ? "Saved: AI runs are billed to this key's Claude Platform account" : "Claude API key removed");
    },
  });
  const c = settings.data?.claude;
  const now = !c ? null
    : c.source === "saved" ? <>Billed to the key ending <span className="font-mono">{c.key_hint}</span></>
    : c.source === "environment" ? <>Billed to the server's <code className="font-mono">ANTHROPIC_API_KEY</code></>
    : <>No API key: runs use the server's Claude Code login, not billed to the Claude Platform</>;
  return (
    <Card title={<span className="flex items-center gap-2">Claude (AI runs)<InfoTip align="left" text="With a key here, AI runs are billed to its Claude Platform account. Without one they use the server's ANTHROPIC_API_KEY, or else the Claude Code login on the server (a claude.ai plan's limits, not billed per token). The AI cost on runs is an estimate at API prices; the Claude Console has what was charged." /></span>}>
      <div className="space-y-4 p-4">
        {settings.isPending ? <Spinner /> : c && <p className="flex items-start gap-2 text-sm"><Icon name={c?.source === "login" ? "alert" : "check"} className={`mt-0.5 shrink-0 ${c?.source === "login" ? "text-warn-ink" : "text-good"}`} /><span>{now}</span></p>}
        <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); if (key.trim()) save.mutate(key.trim()); }}>
          <div className="flex-1">
            <Field label={c?.source === "saved" ? "Replace the API key" : "Claude API key"} hint="From the Claude Console. Stored encrypted.">
              <input className={`${inputClass} font-mono`} type="password" autoComplete="off" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} />
            </Field>
          </div>
          <Button type="submit" variant="primary" busy={save.isPending && save.variables !== null} disabled={!key.trim()} className="sm:mb-5" aria-label="Save the Claude key">Save key</Button>
        </form>
        <ErrorNote error={save.error} />
        {c?.source === "saved" && <Button variant="danger" size="sm" busy={save.isPending && save.variables === null} onClick={() => save.mutate(null)}>Remove the key</Button>}
      </div>
    </Card>
  );
}

export function SettingsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const [key, setKey] = useState("");
  const save = useMutation({
    mutationFn: (k: string | null) => api.savePostmanKey(k),
    onSuccess: (s, k) => {
      setKey("");
      qc.setQueryData(["settings"], s);
      qc.invalidateQueries({ queryKey: ["workspaces"] });
      toast("ok", k ? `Connected to Postman${s.postman.user ? ` as ${s.postman.user}` : ""}` : "Postman key removed");
    },
  });
  const p = settings.data?.postman;
  const s = settings.data?.secrets;

  return (
    <>
      <PageHeader title="Settings" />
      {/* Two columns on wide screens: connections on the left, the server's own settings on the right. */}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="space-y-4">
        <Card title={<span className="flex items-center gap-2">Postman<InfoTip align="left" text="Create a key in Postman: your avatar → Settings → API keys. It's checked with Postman, then stored encrypted on this machine only." /></span>}>
          <div className="space-y-4 p-4">
            {settings.isPending ? <Spinner /> : (
              <div className="flex items-center gap-2 text-sm">
                <Icon name={p?.connected ? "check" : "x"} className={p?.connected ? "text-good" : "text-muted"} />
                {p?.connected ? <>Connected · key ending <span className="font-mono">{p.key_hint}</span></> : "Not connected"}
              </div>
            )}
            <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); if (key.trim()) save.mutate(key.trim()); }}>
              <div className="flex-1">
                <Field label={p?.connected ? "Replace the API key" : "Postman API key"}>
                  <input className={`${inputClass} font-mono`} type="password" autoComplete="off" placeholder="PMAK-…" value={key} onChange={(e) => setKey(e.target.value)} />
                </Field>
              </div>
              <Button type="submit" variant="primary" busy={save.isPending && save.variables !== null} disabled={!key.trim()} className="sm:mb-5" aria-label="Save the Postman key">Save key</Button>
            </form>
            <ErrorNote error={save.error} />
            {p?.connected && <Button variant="danger" size="sm" busy={save.isPending && save.variables === null} onClick={() => save.mutate(null)}>Remove the key</Button>}
          </div>
        </Card>
        <ClaudeCard />
        <EmailSettingsCard />
        </div>
        <div className="space-y-4">
        <PasswordCard />
        <RunsCard />
        <BackupsCard />
        <Card title={<span className="flex items-center gap-2">Saved secrets<InfoTip align="left" text="Secret variables, the Postman and Claude keys and the email password are stored encrypted (AES-256-GCM) and decrypted only when a run or an email needs them. This protects copies of the database; anyone who can read every file on this computer can read the key too." /></span>}>
          <div className="space-y-2 p-4 text-sm text-ink-2">
            <p className="flex items-start gap-2"><Icon name="lock" className="mt-0.5 shrink-0 text-good" /><span>Stored encrypted.</span></p>
            {s?.key_source === "file" && <p>Back up the key with the database: <code className="break-all font-mono text-xs text-ink">{s.key_file}</code></p>}
            {s?.key_source === "env" && <p>The key is the <code className="font-mono text-ink">QA_SECRET_KEY</code> environment variable. Keep it safe.</p>}
            {s?.key_source === "memory" && <p className="text-warn-ink">Temporary key: secrets saved now are lost when the server stops.</p>}
          </div>
        </Card>
        </div>
      </div>
    </>
  );
}
