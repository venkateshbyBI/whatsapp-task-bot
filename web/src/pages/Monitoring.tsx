import { Link, useSearchParams } from "react-router-dom";
import { api, NotificationRow, qs } from "../api";
import { fmtDateTime, KIND_LABELS, NOTIF_STATUS_LABELS } from "../format";
import { Empty, ErrorBox, PageHeader, Pager, Spinner, useLoad } from "../components/ui";

const LIMIT = 50;

export function Monitoring() {
  const [sp, setSp] = useSearchParams();
  const kind = sp.get("kind") ?? "all";
  const status = sp.get("status") ?? "";
  const from = sp.get("date_from") ?? "";
  const to = sp.get("date_to") ?? "";
  const offset = Number(sp.get("offset") ?? 0);
  const list = useLoad(() => api<{ total: number; rows: NotificationRow[] }>(
    `/notifications${qs({ kind, status, date_from: from, date_to: to, limit: LIMIT, offset })}`), [sp.toString()]);

  const set = (patch: Record<string, string>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k); }
    if (!("offset" in patch)) n.delete("offset");
    setSp(n, { replace: true });
  };

  return (
    <>
      <PageHeader title="Reminders & escalations"
        subtitle="Every WhatsApp message the system sent or tried to send: who it went to, when, and whether it was delivered." />
      <div className="tabs">
        {[["all", "All"], ["assignment", "Assignments"], ["reminder", "Reminders"], ["escalation", "Escalations"]].map(([v, l]) => (
          <button key={v} className={`tab${kind === v ? " active" : ""}`} onClick={() => set({ kind: v === "all" ? "" : v })}>{l}</button>
        ))}
      </div>
      <div className="filters">
        <select aria-label="Delivery status" value={status} onChange={(e) => set({ status: e.target.value })}>
          <option value="">Any status</option>
          {Object.entries(NOTIF_STATUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <label className="field field-inline"><span>From</span><input type="date" value={from} onChange={(e) => set({ date_from: e.target.value })} /></label>
        <label className="field field-inline"><span>To</span><input type="date" value={to} onChange={(e) => set({ date_to: e.target.value })} /></label>
      </div>
      <section className="card card-flush">
        {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> :
          !list.data?.rows.length ? <Empty title="Nothing to show">No WhatsApp notifications match these filters.</Empty> : (
            <>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Created</th><th>Task</th><th>Stage</th><th>To</th><th>Status</th><th>Sent as</th>
                    <th className="num">Attempts</th><th>Sent</th><th>Delivered</th><th>Read</th><th>Error</th><th>WhatsApp ID</th></tr></thead>
                  <tbody>
                    {list.data.rows.map((n) => (
                      <tr key={n.id}>
                        <td className="nowrap">{fmtDateTime(n.created_at)}</td>
                        <td className="title-cell">{n.task ? <Link className="link" to={`/tasks/${n.task.id}`}><span className="ref">{n.task.short_ref}</span> {n.task.title}</Link> : "—"}</td>
                        <td className="nowrap">{KIND_LABELS[n.kind] ?? n.kind}</td>
                        <td>{n.recipient?.name ?? "—"}</td>
                        <td><span className={`badge nb-${n.status}`}>{NOTIF_STATUS_LABELS[n.status] ?? n.status}</span></td>
                        <td>{n.channel === "template" ? "Template" : n.channel === "text" ? "Message" : "—"}</td>
                        <td className="num">{n.attempt_count}</td>
                        <td className="nowrap">{fmtDateTime(n.sent_at)}</td>
                        <td className="nowrap">{fmtDateTime(n.delivered_at)}</td>
                        <td className="nowrap">{fmtDateTime(n.read_at)}</td>
                        <td className="err-cell" title={n.last_error ?? ""}>{n.last_error ?? ""}</td>
                        <td className="mono small">{n.wa_message_id ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager total={list.data.total} limit={LIMIT} offset={offset} onChange={(o) => set({ offset: String(o) })} />
            </>
          )}
      </section>
    </>
  );
}
