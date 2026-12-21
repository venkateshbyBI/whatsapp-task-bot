import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, Kpis, qs, ReportRow, TaskRow } from "../api";
import { useMe } from "../auth";
import { fmtDateTime, relative } from "../format";
import { CountUp, Empty, ErrorBox, PageHeader, PriorityBadge, Spinner, StatusBadge, useLoad, useTilt } from "../components/ui";

const TITLES: Record<string, [string, string]> = {
  admin: ["Organization overview", "Every task across Foresight Consulting."],
  manager: ["Team dashboard", "Your tasks and your reporting team's tasks."],
  team_leader: ["Team overview", "Your tasks and your team members' tasks."],
  employee: ["My dashboard", "Your tasks, deadlines and reminders."],
};

export function Dashboard() {
  const me = useMe();
  const nav = useNavigate();
  const [scope, setScope] = useState(me.role === "employee" ? "mine" : "all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const filter = { scope, date_from: from, date_to: to };

  const kpi = useLoad(() => api<Kpis>(`/dashboard${qs(filter)}`), [scope, from, to]);
  const overdue = useLoad(() => api<{ rows: TaskRow[] }>(`/tasks${qs({ ...filter, status: "overdue", sort: "due_asc", limit: 6 })}`), [scope, from, to]);
  const dueSoon = useLoad(() => api<{ rows: TaskRow[] }>(`/tasks${qs({ ...filter, status: "pending", sort: "due_asc", limit: 8 })}`), [scope, from, to]);
  const team = useLoad(() => me.permissions.view_team
    ? api<{ rows: ReportRow[] }>(`/reports${qs({ group: "employee", date_from: from, date_to: to })}`)
    : Promise.resolve({ rows: [] as ReportRow[] }), [from, to]);

  const [title, subtitle] = TITLES[me.role];
  const go = (params: Record<string, string>) => nav(`/tasks${qs({ ...params, scope, date_from: from, date_to: to })}`);
  const k = kpi.data;
  const cards: { label: string; value: number | undefined; tone: string; hint?: string; onClick?: () => void }[] = [
    { label: "Total tasks", value: k?.total, tone: "blue", onClick: () => go({}) },
    { label: "Not started", value: k?.not_started, tone: "slate", onClick: () => go({ status: "not_started" }) },
    { label: "In progress", value: k?.in_progress, tone: "indigo", onClick: () => go({ status: "in_progress" }) },
    { label: "Completed", value: k?.completed, tone: "green", hint: k?.completed_late ? `${k.completed_late} late` : undefined, onClick: () => go({ status: "completed" }) },
    { label: "Pending", value: k?.pending, tone: "amber", hint: "Not started + in progress", onClick: () => go({ status: "pending" }) },
    { label: "Overdue", value: k?.overdue, tone: "red", hint: "Part of pending", onClick: () => go({ status: "overdue" }) },
    { label: "Reminders sent", value: k?.reminders_sent, tone: "orange", onClick: () => nav("/monitoring?kind=reminder") },
    { label: "Escalations sent", value: k?.escalations_sent, tone: "red", onClick: () => nav("/monitoring?kind=escalation") },
  ];

  return (
    <>
      <PageHeader title={title} subtitle={`Hello ${me.name.split(" ")[0]}. ${subtitle}`}
        actions={<Link to="/tasks/new" className="btn btn-accent">+ {me.role === "employee" ? "Personal task" : "Create task"}</Link>} />

      <div className="filters">
        {me.role !== "employee" && (
          <label className="field field-inline"><span>Show</span>
            <select value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="all">{me.role === "admin" ? "All tasks" : "Mine + my team"}</option>
              <option value="mine">Assigned to me</option>
              <option value="assigned_by_me">Created by me</option>
              <option value="team">My team only</option>
            </select>
          </label>
        )}
        <label className="field field-inline"><span>Created from</span>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field field-inline"><span>to</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        {(from || to) && <button className="btn btn-sm" onClick={() => { setFrom(""); setTo(""); }}>Clear dates</button>}
      </div>

      {kpi.error ? <ErrorBox error={kpi.error} onRetry={kpi.reload} /> : (
        <div className="kpis">
          {cards.map((c, i) => (
            <KpiCard key={c.label} {...c} index={i} loading={kpi.loading && !k} />
          ))}
        </div>
      )}
      {k && k.notifications_failed > 0 && me.permissions.view_monitoring && (
        <div className="alert alert-warn">
          {k.notifications_failed} WhatsApp {k.notifications_failed === 1 ? "message" : "messages"} failed to send.{" "}
          <Link to="/monitoring?status=failed" className="link">Review them</Link>
        </div>
      )}

      <div className="grid-2">
        <section className="card">
          <div className="card-head"><h2>Overdue</h2><button className="link" onClick={() => go({ status: "overdue" })}>View all</button></div>
          <TaskMiniList state={overdue} empty="Nothing is overdue." showDue />
        </section>
        <section className="card">
          <div className="card-head"><h2>Due next</h2><button className="link" onClick={() => go({ status: "pending", sort: "due_asc" })}>View all</button></div>
          <TaskMiniList state={dueSoon} empty="No pending tasks." showDue />
        </section>
      </div>

      {me.permissions.view_team && (
        <section className="card">
          <div className="card-head"><h2>{me.role === "admin" ? "Employee performance" : "Team performance"}</h2>
            <Link to="/reports?group=employee" className="link">Open reports</Link></div>
          {team.loading ? <Spinner /> : team.error ? <ErrorBox error={team.error} /> : !team.data?.rows.length ? <Empty title="No tasks yet" /> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Employee</th><th className="num">Total</th><th className="num">Pending</th><th className="num">Overdue</th><th className="num">Completed</th><th className="num">On time</th><th className="num">Escalations</th></tr></thead>
                <tbody>
                  {team.data.rows.map((r) => (
                    <tr key={r.key} className="clickable" onClick={() => nav(`/tasks${qs({ assignee_id: r.key })}`)}>
                      <td>{r.label}</td><td className="num">{r.total}</td><td className="num">{r.pending}</td>
                      <td className={`num${r.overdue ? " text-red" : ""}`}>{r.overdue}</td><td className="num">{r.completed}</td>
                      <td className="num">{r.completed ? `${Math.round((100 * r.completed_on_time) / r.completed)}%` : "—"}</td>
                      <td className="num">{r.escalations_sent}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </>
  );
}

function TaskMiniList({ state, empty, showDue }: {
  state: { data: { rows: TaskRow[] } | null; error: string | null; loading: boolean };
  empty: string; showDue?: boolean;
}) {
  if (state.loading && !state.data) return <Spinner />;
  if (state.error) return <ErrorBox error={state.error} />;
  if (!state.data?.rows.length) return <Empty title={empty} />;
  return (
    <ul className="mini-list">
      {state.data.rows.map((t) => (
        <li key={t.id}>
          <Link to={`/tasks/${t.id}`} className="mini-row">
            <div className="mini-main">
              <span className="ref">{t.short_ref}</span> <strong>{t.title}</strong>
              <div className="muted small">{t.client?.name ?? "—"} · {t.assigned_to.name}</div>
            </div>
            <div className="mini-side">
              <StatusBadge s={t.display_status} /> <PriorityBadge p={t.priority} />
              {showDue && t.due_at && <div className="muted small" title={fmtDateTime(t.due_at)}>Due {relative(t.due_at)}</div>}
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function KpiCard({ label, value, tone, hint, onClick, index, loading }: {
  label: string; value: number | undefined; tone: string; hint?: string; onClick?: () => void; index: number; loading: boolean;
}) {
  const tilt = useTilt<HTMLButtonElement>(10);
  return (
    <button ref={tilt} className={`kpi kpi-${tone} tilt rise`} style={{ animationDelay: `${index * 45}ms` }} onClick={onClick}>
      <span className="glare" aria-hidden />
      <span className="kpi-label">{label}</span>
      <span className="kpi-value">{loading ? "…" : <CountUp value={value ?? 0} />}</span>
      {hint && <span className="kpi-hint">{hint}</span>}
    </button>
  );
}
