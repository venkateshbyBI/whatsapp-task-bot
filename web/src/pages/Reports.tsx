import { useNavigate, useSearchParams } from "react-router-dom";
import { api, Client, download, qs, ReportRow } from "../api";
import { useMe } from "../auth";
import { CountUp, Empty, ErrorBox, PageHeader, Spinner, useLoad, useToast } from "../components/ui";

const GROUPS: [string, string][] = [
  ["client", "Client-wise"], ["employee", "Employee-wise"], ["manager", "Manager-wise"], ["team_leader", "TL-wise"],
  ["creator", "By creator"], ["day", "Daily"], ["week", "Weekly"], ["month", "Monthly"],
];

export function Reports() {
  const me = useMe();
  const toast = useToast();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const group = sp.get("group") ?? "client";
  const from = sp.get("date_from") ?? "";
  const to = sp.get("date_to") ?? "";
  const client = sp.get("client_id") ?? "";
  const params = { group, date_from: from, date_to: to, client_id: client };
  const rep = useLoad(() => api<{ rows: ReportRow[] }>(`/reports${qs(params)}`), [sp.toString()]);
  const clients = useLoad(() => api<Client[]>("/clients?include_inactive=true"), []);

  const set = (patch: Record<string, string>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k); }
    setSp(n, { replace: true });
  };
  const rows = rep.data?.rows ?? [];
  const sum = (k: keyof ReportRow) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const max = Math.max(1, ...rows.map((r) => r.total));
  // Manager / TL rows overlap (a task counts for the TL and the Manager), so they can't be summed.
  const additive = !["manager", "team_leader"].includes(group);
  const groups = GROUPS.filter(([g]) => me.role === "admin" || me.role === "manager" || !["manager"].includes(g));

  const drill = (r: ReportRow) => {
    const base = { date_from: from, date_to: to, client_id: client };
    if (group === "client") nav(`/tasks${qs({ ...base, client_id: r.key })}`);
    else if (group === "employee") nav(`/tasks${qs({ ...base, assignee_id: r.key })}`);
    else if (group === "creator") nav(`/tasks${qs({ ...base, creator_id: r.key })}`);
  };

  return (
    <>
      <PageHeader title="Reports & analytics" subtitle="Built from live task data. Dates filter on the task's created date (IST)."
        actions={<button className="btn" onClick={() => download(`/reports/export.csv${qs(params)}`, `foresight-report-${group}.csv`)
          .catch((e) => toast("error", e.message))}>Export CSV</button>} />
      <div className="tabs">
        {groups.map(([g, l]) => <button key={g} className={`tab${group === g ? " active" : ""}`} onClick={() => set({ group: g })}>{l}</button>)}
      </div>
      <div className="filters">
        <label className="field field-inline"><span>From</span><input type="date" value={from} onChange={(e) => set({ date_from: e.target.value })} /></label>
        <label className="field field-inline"><span>To</span><input type="date" value={to} onChange={(e) => set({ date_to: e.target.value })} /></label>
        <select aria-label="Client" value={client} onChange={(e) => set({ client_id: e.target.value })}>
          <option value="">All clients</option>
          {clients.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {(from || to || client) && <button className="btn btn-ghost" onClick={() => set({ date_from: "", date_to: "", client_id: "" })}>Clear</button>}
      </div>

      {rep.loading && !rep.data ? <Spinner /> : rep.error ? <ErrorBox error={rep.error} onRetry={rep.reload} /> : !rows.length ? (
        <section className="card"><Empty title="No tasks in this period" /></section>
      ) : (
        <>
          <div className="kpis kpis-sm">
            <div className="kpi kpi-blue"><span className="kpi-label">Tasks</span><span className="kpi-value">{additive ? <CountUp value={sum("total")} /> : "—"}</span></div>
            <div className="kpi kpi-green"><span className="kpi-label">Completed</span><span className="kpi-value">{additive ? <CountUp value={sum("completed")} /> : "—"}</span></div>
            <div className="kpi kpi-red"><span className="kpi-label">Overdue now</span><span className="kpi-value">{additive ? <CountUp value={sum("overdue")} /> : "—"}</span></div>
            <div className="kpi kpi-orange"><span className="kpi-label">Reminders</span><span className="kpi-value">{additive ? <CountUp value={sum("reminders_sent")} /> : "—"}</span></div>
            <div className="kpi kpi-red"><span className="kpi-label">Escalations</span><span className="kpi-value">{additive ? <CountUp value={sum("escalations_sent")} /> : "—"}</span></div>
          </div>
          {(group === "manager" || group === "team_leader") &&
            <p className="muted small">Each row counts the tasks of that person and everyone who reports to them, so a task can appear under both a TL and a Manager.</p>}

          <section className="card">
            <div className="card-head"><h2>Completed vs pending</h2>
              <div className="legend"><span className="sw sw-done" /> Completed <span className="sw sw-pend" /> Pending <span className="sw sw-over" /> Overdue <span className="sw sw-canc" /> Cancelled</div></div>
            <div className="bars">
              {rows.map((r) => (
                <div key={r.key} className="bar-row">
                  <div className="bar-label" title={r.label}>{r.label}</div>
                  <div className="bar-track">
                    <div className="bar" style={{ width: `${(100 * r.total) / max}%` }}>
                      <span className="seg-done" style={{ flex: r.completed }} />
                      <span className="seg-pend" style={{ flex: r.pending - r.overdue }} />
                      <span className="seg-over" style={{ flex: r.overdue }} />
                      <span className="seg-canc" style={{ flex: r.cancelled }} />
                    </div>
                  </div>
                  <div className="bar-num">{r.total}</div>
                </div>
              ))}
            </div>
          </section>

          <section className="card card-flush">
            <div className="table-wrap">
              <table className="table">
                <thead><tr>
                  <th>{GROUPS.find(([g]) => g === group)?.[1].replace("-wise", "")}</th>
                  <th className="num">Total</th><th className="num">Completed</th><th className="num">Pending</th>
                  <th className="num">Not started</th><th className="num">In progress</th><th className="num">Overdue</th>
                  <th className="num">Cancelled</th><th className="num">On time</th><th className="num">Late</th>
                  <th className="num">Completion %</th><th className="num">Avg. hours to complete</th>
                  <th className="num">Reminders</th><th className="num">Escalations</th>
                </tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key} className={["client", "employee", "creator"].includes(group) ? "clickable" : ""} onClick={() => drill(r)}>
                      <td>{r.label}</td><td className="num">{r.total}</td><td className="num">{r.completed}</td>
                      <td className="num">{r.pending}</td><td className="num">{r.not_started}</td><td className="num">{r.in_progress}</td>
                      <td className={`num${r.overdue ? " text-red" : ""}`}>{r.overdue}</td><td className="num">{r.cancelled}</td>
                      <td className="num">{r.completed_on_time}</td><td className="num">{r.completed_late}</td>
                      <td className="num">{r.completion_rate ?? "—"}{r.completion_rate !== null ? "%" : ""}</td>
                      <td className="num">{r.avg_completion_hours ?? "—"}</td>
                      <td className="num">{r.reminders_sent}</td><td className="num">{r.escalations_sent}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}
