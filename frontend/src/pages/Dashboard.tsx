import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { api, Kpis, NotificationRow, qs, ReportRow, TaskRow } from "../api";
import { useMe } from "../auth";
import { fmtDateTime, KIND_LABELS, NOTIF_STATUS_LABELS, relative, todayIso } from "../format";
import { Donut, Gauge, LineChart, StackedBars } from "../components/charts";
import { DateRange, fillPeriods, shortPeriod, useDateRange } from "../components/filters";
import { Icon } from "../components/icons";
import { BRAND } from "../components/brand";
import { Avatar, CountUp, Empty, ErrorBox, fadeUp, Kpi, PriorityBadge, SkeletonRows, StatusBadge, Tabs, useLoad } from "../components/ui";

const SUBTITLES: Record<string, string> = {
  admin: "Here's everything happening across Foresight Consulting.",
  manager: "Your tasks and your reporting team's tasks at a glance.",
  team_leader: "Your tasks and your team members' tasks at a glance.",
  employee: "Your tasks, deadlines and reminders at a glance.",
};

function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

const WA_STATUSES = ["sent", "delivered", "read", "failed", "skipped"] as const;
const WA_TONE: Record<string, string> = { sent: BRAND.blue, delivered: BRAND.purple, read: BRAND.green, failed: BRAND.red, skipped: BRAND.slate };

export function Dashboard() {
  const me = useMe();
  const nav = useNavigate();
  const [scope, setScope] = useState(me.role === "employee" ? "mine" : "all");
  const dr = useDateRange("all");
  const { from, to } = dr;
  const filter = { scope, date_from: from, date_to: to };
  const deps = [scope, from, to];

  const kpi = useLoad(() => api<Kpis>(`/dashboard${qs(filter)}`), deps);
  const trend = useLoad(() => api<{ rows: ReportRow[] }>(`/reports${qs({ ...filter, group: "day" })}`), deps);
  const overdue = useLoad(() => api<{ rows: TaskRow[] }>(`/tasks${qs({ ...filter, status: "overdue", sort: "due_asc", limit: 6 })}`), deps);
  const dueSoon = useLoad(() => api<{ rows: TaskRow[] }>(`/tasks${qs({ ...filter, status: "pending", sort: "due_asc", limit: 6 })}`), deps);
  const recent = useLoad(() => api<{ rows: TaskRow[] }>(`/tasks${qs({ ...filter, sort: "created_desc", limit: 6 })}`), deps);
  const team = useLoad(() => me.permissions.view_team
    ? api<{ rows: ReportRow[] }>(`/reports${qs({ group: "employee", date_from: from, date_to: to })}`)
    : Promise.resolve({ rows: [] as ReportRow[] }), [from, to]);
  const wa = useLoad(async () => {
    if (!me.permissions.view_monitoring) return null;
    const res = await Promise.all(WA_STATUSES.map((s) => api<{ total: number }>(`/notifications${qs({ status: s, date_from: from, date_to: to, limit: 1 })}`)));
    return Object.fromEntries(WA_STATUSES.map((s, i) => [s, res[i].total])) as Record<string, number>;
  }, [from, to]);
  const activity = useLoad(() => me.permissions.view_monitoring
    ? api<{ rows: NotificationRow[] }>(`/notifications${qs({ date_from: from, date_to: to, limit: 7 })}`)
    : Promise.resolve({ rows: [] as NotificationRow[] }), [from, to]);

  const go = (params: Record<string, string>) => nav(`/tasks${qs({ ...params, scope, date_from: from, date_to: to })}`);
  const k = kpi.data;
  const active = k ? k.total - k.cancelled : 0;
  const rate = k && active > 0 ? (100 * k.completed) / active : null;
  const onTime = k && k.completed > 0 ? (100 * (k.completed - k.completed_late)) / k.completed : null;

  // Daily rows from the API, rolled up client-side to weeks or months when the range is long.
  const trendData = useMemo(() => {
    const days = trend.data?.rows ?? [];
    const end = to || todayIso();
    let start = from || days[0]?.key || "";
    // show at least a week so a single day doesn't render as a lone dot
    const weekBefore = new Date(new Date(`${end}T00:00:00Z`).getTime() - 6 * 86400000).toISOString().slice(0, 10);
    if (!start || start > weekBefore) start = from && from > weekBefore ? from : weekBefore;
    const span = start ? (new Date(end).getTime() - new Date(start).getTime()) / 86400000 : 0;
    const g: "day" | "week" | "month" = span > 180 ? "month" : span > 45 ? "week" : "day";
    const m = new Map<string, number[]>();
    for (const r of days) {
      const key = bucketKey(r.key, g);
      const v = m.get(key) ?? [0, 0, 0];
      m.set(key, [v[0] + r.total, v[1] + r.completed, v[2] + r.overdue]);
    }
    const rows = start ? fillPeriods(m, start, end, g, 3) : [];
    return { g, labels: rows.map((r) => shortPeriod(r.key, g)), created: rows.map((r) => r.vals[0]), completed: rows.map((r) => r.vals[1]), overdue: rows.map((r) => r.vals[2]) };
  }, [trend.data, from, to]);
  const g = trendData.g;

  const bars = useMemo(() => k ? [
    { label: "Not started", value: k.not_started, color: "#64748B" },
    { label: "In progress", value: k.in_progress, color: BRAND.blue },
    { label: "Completed", value: k.completed, color: BRAND.green },
    { label: "Overdue", value: k.overdue, color: BRAND.red },
  ] : null, [k]);

  const cards = [
    { label: "Total tasks", value: k?.total, tone: "blue", icon: "layers", onClick: () => go({}) },
    { label: "Not started", value: k?.not_started, tone: "slate", icon: "clock", onClick: () => go({ status: "not_started" }) },
    { label: "In progress", value: k?.in_progress, tone: "indigo", icon: "play", onClick: () => go({ status: "in_progress" }) },
    { label: "Completed", value: k?.completed, tone: "green", icon: "check", hint: k?.completed_late ? `${k.completed_late} completed late` : "On schedule", onClick: () => go({ status: "completed" }) },
    { label: "Pending", value: k?.pending, tone: "amber", icon: "target", hint: "Not started + in progress", onClick: () => go({ status: "pending" }) },
    { label: "Overdue", value: k?.overdue, tone: "red", icon: "alert", hint: "Part of pending", onClick: () => go({ status: "overdue" }) },
    { label: "Reminders sent", value: k?.reminders_sent, tone: "orange", icon: "bell", onClick: me.permissions.view_monitoring ? () => nav("/monitoring?kind=reminder") : undefined },
    { label: "Escalations sent", value: k?.escalations_sent, tone: "purple", icon: "zap", onClick: me.permissions.view_monitoring ? () => nav("/monitoring?kind=escalation") : undefined },
  ];

  return (
    <>
      {/* ------------------------------------------------ hero */}
      <motion.section className="hero" variants={fadeUp} initial="hidden" animate="show">
        <div className="hero-copy">
          <div className="hello">{greeting()}, {me.name.split(" ")[0]} 👋</div>
          <h1>{me.role === "employee" ? "Your workspace" : me.role === "admin" ? "Organization overview" : "Team overview"}</h1>
          <p className="muted" style={{ margin: 0 }}>{SUBTITLES[me.role]}</p>
          <div className="row wrap" style={{ marginTop: 10 }}>
            {me.role !== "employee" && (
              <select value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Which tasks to show">
                <option value="all">{me.role === "admin" ? "All tasks" : "Mine + my team"}</option>
                <option value="mine">Assigned to me</option>
                <option value="assigned_by_me">Created by me</option>
                <option value="team">My team only</option>
              </select>
            )}
            <DateRange preset={dr.preset} onPreset={dr.setPreset} from={from} to={to} onCustom={dr.setCustom} />
          </div>
          <div className="hero-stats">
            <div className="hero-stat"><b>{k ? <CountUp value={k.due_today} /> : "—"}</b><span>Due today</span></div>
            <div className="hero-stat"><b>{rate === null ? "—" : <CountUp value={rate} suffix="%" />}</b><span>Completion rate</span></div>
            <div className="hero-stat"><b style={{ color: k?.overdue ? "var(--red)" : undefined }}>{k ? <CountUp value={k.overdue} /> : "—"}</b><span>Overdue now</span></div>
          </div>
        </div>
        <div className="hero-status" aria-label="Task status breakdown">
          <div className="hero-status-head"><span>Status breakdown</span><b>{k ? k.total : "—"} tasks</b></div>
          {bars ? (
            <>
              {/* Overdue is part of pending, so these are separate bars (share of total), not one stacked bar. */}
              <ul className="status-bars">
                {bars.map((b) => {
                  const pct = k && k.total ? Math.round((100 * b.value) / k.total) : 0;
                  return (
                    <li key={b.label}>
                      <span className="sb-label"><span className="sw" style={{ background: b.color }} />{b.label}</span>
                      <span className="sb-track"><i style={{ width: `${pct}%`, background: b.color }} /></span>
                      <b className="sb-num">{b.value}</b>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : <SkeletonRows rows={3} />}
        </div>
      </motion.section>

      {/* ------------------------------------------------ KPIs */}
      {kpi.error ? <ErrorBox error={kpi.error} onRetry={kpi.reload} /> : (
        <div className="kpis">
          {cards.map((c, i) => <Kpi key={c.label} {...c} index={i} loading={kpi.loading} />)}
        </div>
      )}
      {k && k.notifications_failed > 0 && me.permissions.view_monitoring && (
        <div className="alert alert-warn">
          <span className="row"><Icon name="alert" /> {k.notifications_failed} WhatsApp {k.notifications_failed === 1 ? "message" : "messages"} failed to send.</span>
          <Link to="/monitoring?status=failed" className="btn btn-sm">Review</Link>
        </div>
      )}

      {/* ------------------------------------------------ charts */}
      <div className="grid g-dash">
        <section className="card">
          <div className="card-head"><h2>Completion overview</h2><span className="sub">{active} active tasks</span></div>
          {!k ? <SkeletonRows rows={4} /> : (
            <Donut center={rate === null ? "—" : `${Math.round(rate)}%`} sub="completed" data={[
              { label: "Completed", value: k.completed, color: BRAND.green, onClick: () => go({ status: "completed" }) },
              { label: "In progress", value: k.in_progress, color: BRAND.blue, onClick: () => go({ status: "in_progress" }) },
              { label: "Not started", value: k.not_started, color: "#64748B", onClick: () => go({ status: "not_started" }) },
              { label: "Cancelled", value: k.cancelled, color: "#475569", onClick: () => go({ status: "cancelled" }) },
            ]} />
          )}
          {k && onTime !== null && (
            <div style={{ marginTop: 14 }}>
              <div className="row" style={{ justifyContent: "space-between" }}><span className="muted small">Completed on time</span><b>{Math.round(onTime)}%</b></div>
              <div className="progress" style={{ marginTop: 6 }}><motion.i initial={{ width: 0 }} animate={{ width: `${onTime}%` }} transition={{ duration: 1 }} /></div>
            </div>
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <h2>Tasks trend</h2>
            <div className="legend row">
              <span className="legend-item"><span className="sw" style={{ background: BRAND.orange }} />Created</span>
              <span className="legend-item"><span className="sw" style={{ background: BRAND.green }} />Completed</span>
              <span className="legend-item"><span className="sw" style={{ background: BRAND.red }} />Overdue</span>
            </div>
          </div>
          {trend.error ? <ErrorBox error={trend.error} onRetry={trend.reload} /> : trend.loading && !trend.data ? <SkeletonRows rows={6} /> :
            !trendData.labels.length ? <Empty title="No tasks in this period" icon="chart" /> : (
              <LineChart labels={trendData.labels} series={[
                { name: "Created", color: BRAND.orange, values: trendData.created },
                { name: "Completed", color: BRAND.green, values: trendData.completed },
                { name: "Overdue", color: BRAND.red, values: trendData.overdue },
              ]} />
            )}
          <p className="muted small" style={{ margin: "6px 0 0" }}>By {g} the task was created; completed and overdue counts are for those tasks.</p>
        </section>

        {me.permissions.view_monitoring ? (
          <section className="card">
            <div className="card-head"><h2>WhatsApp automation</h2><Link to="/monitoring" className="link">Open</Link></div>
            {wa.error ? <ErrorBox error={wa.error} onRetry={wa.reload} /> : !wa.data ? <SkeletonRows rows={4} /> : (() => {
              const d = wa.data;
              const total = WA_STATUSES.reduce((a, s) => a + d[s], 0);
              const okPct = total ? (100 * (d.sent + d.delivered + d.read)) / total : null;
              return (
                <>
                  <div className="center"><Gauge value={okPct} label="Delivery health" size={190} /></div>
                  <div className="health">
                    {WA_STATUSES.map((s) => (
                      <Link key={s} to={`/monitoring?status=${s}`} className="health-tile" style={{ "--k": WA_TONE[s] } as React.CSSProperties}>
                        <div className="v"><CountUp value={d[s]} /></div><div className="t">{NOTIF_STATUS_LABELS[s]}</div>
                      </Link>
                    ))}
                  </div>
                </>
              );
            })()}
          </section>
        ) : (
          <section className="card">
            <div className="card-head"><h2>Recently assigned</h2><button className="link" onClick={() => go({ sort: "created_desc" })}>View all</button></div>
            <TaskMiniList state={recent} empty="No tasks yet." />
          </section>
        )}
      </div>

      {/* ------------------------------------------------ task lists */}
      <div className="grid g-2">
        <section className="card">
          <div className="card-head"><h2><span className="dot" style={{ color: "var(--red)", marginRight: 8 }} />Overdue</h2><button className="link" onClick={() => go({ status: "overdue" })}>View all</button></div>
          <TaskMiniList state={overdue} empty="Nothing is overdue. Nice work!" showDue />
        </section>
        <section className="card">
          <div className="card-head"><h2><span className="dot" style={{ color: "var(--blue)", marginRight: 8 }} />Upcoming</h2><button className="link" onClick={() => go({ status: "pending", sort: "due_asc" })}>View all</button></div>
          <TaskMiniList state={dueSoon} empty="No pending tasks." showDue />
        </section>
      </div>

      {(me.permissions.view_team || me.permissions.view_monitoring) && (
        <div className="grid g-side">
          {me.permissions.view_team ? <TeamPerformance rows={team.data?.rows} loading={team.loading} error={team.error} isAdmin={me.role === "admin"} />
            : <section className="card"><div className="card-head"><h2>Recently assigned</h2></div><TaskMiniList state={recent} empty="No tasks yet." /></section>}
          {me.permissions.view_monitoring && (
            <section className="card">
              <div className="card-head"><h2>Recent activity</h2><Link to="/monitoring" className="link">View all</Link></div>
              {activity.error ? <ErrorBox error={activity.error} /> : !activity.data ? <SkeletonRows /> : !activity.data.rows.length ? <Empty title="No WhatsApp activity yet" icon="whatsapp" /> : (
                <ul className="timeline">
                  {activity.data.rows.map((n) => (
                    <li key={n.id} className={`tl tl-${n.status === "failed" ? "red" : n.kind === "escalation" ? "orange" : n.kind === "assignment" ? "blue" : n.status === "read" ? "green" : "purple"}`}>
                      <span className="tl-ico"><Icon name={n.kind === "escalation" ? "zap" : n.kind === "assignment" ? "send" : "bell"} size={11} strokeWidth={2.6} /></span>
                      <div className="tl-time" title={fmtDateTime(n.created_at)}>{relative(n.created_at)} · <span className={`badge nb-${n.status}`} style={{ height: 20 }}>{NOTIF_STATUS_LABELS[n.status] ?? n.status}</span></div>
                      <div className="tl-text">
                        <b>{KIND_LABELS[n.kind] ?? n.kind}</b> to {n.recipient?.name ?? "—"}
                        {n.task && <> · <Link to={`/tasks/${n.task.id}`} className="link">{n.task.short_ref}</Link></>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      )}
    </>
  );
}

function TeamPerformance({ rows, loading, error, isAdmin }: { rows?: ReportRow[]; loading: boolean; error: string | null; isAdmin: boolean }) {
  const nav = useNavigate();
  const [view, setView] = useState<"chart" | "table">("chart");
  const sorted = useMemo(() => [...(rows ?? [])].sort((a, b) => b.total - a.total), [rows]);
  return (
    <section className="card">
      <div className="card-head">
        <h2>{isAdmin ? "Employee performance" : "Team performance"}</h2>
        <div className="row">
          <Tabs id="perf" value={view} onChange={setView} items={[{ value: "chart", label: "Chart" }, { value: "table", label: "Table" }]} />
        </div>
      </div>
      {error ? <ErrorBox error={error} /> : loading && !rows ? <SkeletonRows /> : !sorted.length ? <Empty title="No tasks yet" icon="people" /> : view === "chart" ? (
        <>
          <StackedBars rows={sorted.slice(0, 10).map((r) => ({
            key: r.key, label: r.label, total: r.total, onClick: () => nav(`/tasks${qs({ assignee_id: r.key })}`),
            parts: [
              { name: "Completed", value: r.completed, cls: "c-done" },
              { name: "Pending (on time)", value: r.pending - r.overdue, cls: "c-pend" },
              { name: "Overdue", value: r.overdue, cls: "c-over" },
              { name: "Cancelled", value: r.cancelled, cls: "c-canc" },
            ],
          }))} />
          <div className="legend row" style={{ marginTop: 14 }}>
            <span className="legend-item"><span className="sw c-done" />Completed</span>
            <span className="legend-item"><span className="sw c-pend" />Pending</span>
            <span className="legend-item"><span className="sw c-over" />Overdue</span>
            <span className="legend-item"><span className="sw c-canc" />Cancelled</span>
            <Link to="/reports?group=employee" className="link" style={{ marginLeft: "auto" }}>Full report →</Link>
          </div>
        </>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Employee</th><th className="num">Total</th><th className="num">Pending</th><th className="num">Overdue</th><th className="num">Done</th><th className="num">On time</th></tr></thead>
            <tbody>
              {sorted.map((r) => (
                <tr key={r.key} className="clickable" onClick={() => nav(`/tasks${qs({ assignee_id: r.key })}`)}>
                  <td><div className="person"><Avatar name={r.label} size="sm" /><b>{r.label}</b></div></td>
                  <td className="num">{r.total}</td><td className="num">{r.pending}</td>
                  <td className={`num${r.overdue ? " text-red" : ""}`}>{r.overdue}</td><td className="num">{r.completed}</td>
                  <td className="num">{r.completed ? `${Math.round((100 * r.completed_on_time) / r.completed)}%` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Monday-of-week or first-of-month key for a YYYY-MM-DD day. */
function bucketKey(day: string, g: "day" | "week" | "month"): string {
  if (g === "day") return day;
  if (g === "month") return `${day.slice(0, 8)}01`;
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export function TaskMiniList({ state, empty, showDue }: {
  state: { data: { rows: TaskRow[] } | null; error: string | null; loading: boolean };
  empty: string; showDue?: boolean;
}) {
  if (state.loading && !state.data) return <SkeletonRows rows={4} />;
  if (state.error) return <ErrorBox error={state.error} />;
  if (!state.data?.rows.length) return <Empty title={empty} icon="check" />;
  return (
    <ul className="mini-list">
      {state.data.rows.map((t, i) => (
        <motion.li key={t.id} variants={fadeUp} initial="hidden" animate="show" custom={i}>
          <Link to={`/tasks/${t.id}`} className="mini-row">
            <div className="mini-main">
              <div className="mini-title"><span className="ref">{t.short_ref}</span> <strong>{t.title}</strong></div>
              <div className="muted small">{t.client?.name ?? "No client"} · {t.assigned_to.name}</div>
            </div>
            <div className="mini-side">
              <div className="row" style={{ gap: 6 }}><StatusBadge s={t.display_status} /> <PriorityBadge p={t.priority} /></div>
              {showDue && t.due_at && <div className={`small ${t.display_status === "overdue" ? "text-red" : "muted"}`} title={fmtDateTime(t.due_at)}>Due {relative(t.due_at)}</div>}
            </div>
          </Link>
        </motion.li>
      ))}
    </ul>
  );
}
