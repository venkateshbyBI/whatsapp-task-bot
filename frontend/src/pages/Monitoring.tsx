import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, NotificationRow, qs } from "../api";
import { fmtDateTime, KIND_LABELS, NOTIF_STATUS_LABELS, relative } from "../format";
import { Icon } from "../components/icons";
import { DeliverySteps } from "../components/task-parts";
import { CountUp, Drawer, Empty, ErrorBox, PageHeader, Pager, SkeletonRows, Tabs, useLoad } from "../components/ui";

const LIMIT = 50;
const KINDS = [["all", "All"], ["assignment", "Assignments"], ["reminder", "Reminders"], ["escalation", "Escalations"], ["completion", "Completions"]] as const;
const STATS = [
  { s: "sent", tone: "#438BFA", icon: "send" }, { s: "delivered", tone: "#8B5CF6", icon: "check" },
  { s: "read", tone: "#10B981", icon: "read" }, { s: "failed", tone: "#EF4444", icon: "alert" }, { s: "skipped", tone: "#94A3B8", icon: "ban" },
] as const;

/** Plain-language cause and fix for the WhatsApp errors we see most. */
function failureHelp(err: string): string | null {
  if (err.includes("131047")) return "This person hasn't messaged the WhatsApp number in the last 24 hours, so WhatsApp only accepts an approved template. Fix: set TEMPLATE_MODE=auto in Railway (templates must be approved in Meta). Until then, ask them to send “Hi”.";
  if (err.includes("TEST_ALLOWED_RECIPIENTS")) return "Blocked by the app, not WhatsApp: the server runs in Test mode and this number isn't in TEST_ALLOWED_RECIPIENTS. Fix: add the number to that Railway variable, or set APP_ENV=production when you're ready to go live.";
  if (err.includes("131030")) return "This number isn't on the WhatsApp test number's recipient list in Meta. Add it in Meta → WhatsApp → API Setup, or use your real business number.";
  if (/\b190\b|access token|OAuthException/i.test(err)) return "The WhatsApp access token has expired or is invalid. Create a permanent System User token in Meta Business settings and update WHATSAPP_ACCESS_TOKEN in Railway.";
  if (err.includes("132001")) return "Meta doesn't have this template (name or language). Check the template names in System settings match approved templates in WhatsApp Manager.";
  if (err.includes("132000") || err.includes("132012")) return "The template's placeholders don't match what Meta approved. Check the template wording in WhatsApp Manager.";
  if (err.includes("131026")) return "This number can't receive WhatsApp messages (not on WhatsApp, or an old WhatsApp version).";
  if (err.includes("130472")) return "Meta held the message back as part of a marketing experiment; it wasn't delivered. Use a Utility template.";
  return null;
}

export function Monitoring() {
  const [sp, setSp] = useSearchParams();
  const kind = sp.get("kind") ?? "all";
  const status = sp.get("status") ?? "";
  const from = sp.get("date_from") ?? "";
  const to = sp.get("date_to") ?? "";
  const offset = Number(sp.get("offset") ?? 0);
  const [open, setOpen] = useState<NotificationRow | null>(null);
  const list = useLoad(() => api<{ total: number; rows: NotificationRow[] }>(
    `/notifications${qs({ kind, status, date_from: from, date_to: to, limit: LIMIT, offset })}`), [sp.toString()]);
  // Counts per tab and per delivery status (limit=1 reads only the totals).
  const kindCounts = useLoad(async () => {
    const r = await Promise.all(KINDS.map(([k]) => api<{ total: number }>(`/notifications${qs({ kind: k, status, date_from: from, date_to: to, limit: 1 })}`)));
    return Object.fromEntries(KINDS.map(([k], i) => [k, r[i].total])) as Record<string, number>;
  }, [status, from, to]);
  const statusCounts = useLoad(async () => {
    const r = await Promise.all(STATS.map((x) => api<{ total: number }>(`/notifications${qs({ kind, status: x.s, date_from: from, date_to: to, limit: 1 })}`)));
    return Object.fromEntries(STATS.map((x, i) => [x.s, r[i].total])) as Record<string, number>;
  }, [kind, from, to]);

  const set = (patch: Record<string, string>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k); }
    if (!("offset" in patch)) n.delete("offset");
    setSp(n, { replace: true });
  };
  const sc = statusCounts.data;

  return (
    <>
      <PageHeader title="Reminders & escalations" eyebrow="WhatsApp automation"
        subtitle="Every WhatsApp message the system sent or tried to send: who it went to, when, whether it was delivered, and why it failed."
        actions={<button className="btn" onClick={() => { list.reload(); kindCounts.reload(); statusCounts.reload(); }}><Icon name="refresh" size={15} /> Refresh</button>} />

      <Tabs id="kind" value={kind} onChange={(v) => set({ kind: v === "all" ? "" : v })}
        items={KINDS.map(([v, l]) => ({ value: v, label: l, count: kindCounts.data?.[v] }))} />

      <div className="kpis five">
        {STATS.map((x, i) => (
          <button key={x.s} className="kpi" style={{ "--k": x.tone, outline: status === x.s ? `2px solid ${x.tone}` : undefined } as React.CSSProperties}
            onClick={() => set({ status: status === x.s ? "" : x.s })} aria-pressed={status === x.s}>
            <div className="kpi-top"><span className="kpi-label">{NOTIF_STATUS_LABELS[x.s]}</span><span className="kpi-icon"><Icon name={x.icon} size={15} /></span></div>
            <span className="kpi-value">{sc ? <CountUp value={sc[x.s]} /> : "—"}</span>
            <span className="kpi-hint">{i === 3 ? "Click to review failures" : status === x.s ? "Filter on · click to clear" : "Click to filter"}</span>
          </button>
        ))}
      </div>

      <div className="toolbar">
        <select aria-label="Delivery status" value={status} onChange={(e) => set({ status: e.target.value })}>
          <option value="">Any status</option>
          {Object.entries(NOTIF_STATUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <label className="field field-inline"><span>From</span><input type="date" value={from} max={to || undefined} onChange={(e) => set({ date_from: e.target.value })} /></label>
        <label className="field field-inline"><span>To</span><input type="date" value={to} min={from || undefined} onChange={(e) => set({ date_to: e.target.value })} /></label>
        {(status || from || to) && <button className="btn btn-ghost" onClick={() => set({ status: "", date_from: "", date_to: "" })}><Icon name="x" size={15} /> Clear</button>}
      </div>

      <section className="card flush">
        {list.loading && !list.data ? <SkeletonRows rows={8} /> : list.error ? <div style={{ padding: 16 }}><ErrorBox error={list.error} onRetry={list.reload} /></div> :
          !list.data?.rows.length ? <Empty title="Nothing to show" icon="whatsapp">No WhatsApp notifications match these filters.</Empty> : (
            <>
              <div className="table-wrap responsive">
                <table className="table">
                  <thead><tr><th>Created</th><th>Task</th><th>Stage</th><th>To</th><th>Delivery</th><th>Sent as</th>
                    <th className="num">Attempts</th><th>Retry / failure</th><th>Message ID</th></tr></thead>
                  <tbody>
                    {list.data.rows.map((n) => (
                      <tr key={n.id} className="clickable" onClick={() => setOpen(n)}>
                        <td className="nowrap" title={fmtDateTime(n.created_at)}>{fmtDateTime(n.created_at)}</td>
                        <td className="title-cell">{n.task ? <Link className="link" to={`/tasks/${n.task.id}`} onClick={(e) => e.stopPropagation()}><span className="ref">{n.task.short_ref}</span> {n.task.title}</Link> : "—"}</td>
                        <td className="nowrap"><b>{KIND_LABELS[n.kind] ?? n.kind}</b></td>
                        <td className="nowrap">{n.recipient?.name ?? "—"}</td>
                        <td><DeliverySteps n={n} /></td>
                        <td>{n.channel === "template" ? "Template" : n.channel === "text" ? "Message" : "—"}</td>
                        <td className="num">{n.attempt_count}</td>
                        <td className="err-cell" title={n.last_error ?? ""} style={!n.last_error ? { color: "var(--muted)" } : undefined}>
                          {n.last_error ?? (n.next_attempt_at && ["queued", "sending"].includes(n.status) ? `Next try ${relative(n.next_attempt_at)}` : "—")}
                        </td>
                        <td className="mono small">{n.wa_message_id ? `…${n.wa_message_id.slice(-10)}` : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="cards-list">
                {list.data.rows.map((n) => (
                  <div key={n.id} className="rcard" role="button" tabIndex={0} onClick={() => setOpen(n)}>
                    <div className="rcard-top"><b>{KIND_LABELS[n.kind] ?? n.kind}</b><span className={`badge nb-${n.status}`}>{NOTIF_STATUS_LABELS[n.status] ?? n.status}</span></div>
                    <div className="rcard-title">{n.task ? <><span className="ref">{n.task.short_ref}</span> {n.task.title}</> : "—"}</div>
                    <div className="rcard-meta">
                      <span><Icon name="user" size={12} /> {n.recipient?.name ?? "—"}</span>
                      <span><Icon name="clock" size={12} /> {relative(n.created_at)}</span>
                      <span>Attempts {n.attempt_count}</span>
                    </div>
                    {n.last_error && <div className="err" style={{ marginTop: 6 }}>{n.last_error}</div>}
                  </div>
                ))}
              </div>
              <Pager total={list.data.total} limit={LIMIT} offset={offset} onChange={(o) => set({ offset: String(o) })} />
            </>
          )}
      </section>

      <Drawer open={!!open} onClose={() => setOpen(null)} title={open ? `${KIND_LABELS[open.kind] ?? open.kind} · ${open.recipient?.name ?? ""}` : ""}
        subtitle={open?.task ? `${open.task.short_ref} · ${open.task.title}` : undefined}
        footer={open?.task ? <Link to={`/tasks/${open.task.id}`} className="btn btn-blue"><Icon name="external" size={15} /> Open task</Link> : undefined}>
        {open && (
          <>
            <div><DeliverySteps n={open} /></div>
            {open.last_error && <div className="alert alert-error"><span><b>Failure reason</b><br />{open.last_error}</span></div>}
            {open.last_error && failureHelp(open.last_error) && (
              <div className="alert alert-info">{failureHelp(open.last_error)}</div>
            )}
            <div className="info-tiles">
              {([
                ["Status", NOTIF_STATUS_LABELS[open.status] ?? open.status],
                ["Sent as", open.channel === "template" ? "Approved template" : open.channel === "text" ? "Message" : "—"],
                ["Attempts", String(open.attempt_count)],
                ["Next retry", open.next_attempt_at && ["queued", "sending"].includes(open.status) ? fmtDateTime(open.next_attempt_at) : "—"],
                ["Created", fmtDateTime(open.created_at)],
                ["Sent", fmtDateTime(open.sent_at)],
                ["Delivered", fmtDateTime(open.delivered_at)],
                ["Read", fmtDateTime(open.read_at)],
                ["Failed", fmtDateTime(open.failed_at)],
                ["To number", open.recipient_number ? `+${open.recipient_number}` : "—"],
              ] as [string, string][]).map(([k, v]) => <div key={k} className="info-tile"><div className="t">{k}</div><div className="v">{v}</div></div>)}
            </div>
            <div className="info-tile"><div className="t">WhatsApp message ID</div><div className="v mono small">{open.wa_message_id ?? "—"}</div></div>
          </>
        )}
      </Drawer>
    </>
  );
}
