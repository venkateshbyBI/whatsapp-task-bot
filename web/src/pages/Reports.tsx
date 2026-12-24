import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { api, Client, download, qs, ReportRow } from "../api";
import { useMe } from "../auth";
import { ColumnChart, Donut, StackedBars } from "../components/charts";
import { DateRange, Preset, presetRange } from "../components/filters";
import { Icon } from "../components/icons";
import { BRAND } from "../components/brand";
import { Empty, ErrorBox, fadeUp, Kpi, PageHeader, SkeletonRows, Tabs, useLoad, useToast } from "../components/ui";

const GROUPS = [
  { value: "client", label: "Client-wise" }, { value: "employee", label: "Employee-wise" }, { value: "manager", label: "Manager-wise" },
  { value: "team_leader", label: "TL-wise" }, { value: "creator", label: "By creator" }, { value: "day", label: "Daily" },
  { value: "week", label: "Weekly" }, { value: "month", label: "Monthly" },
] as const;
type SortKey = "label" | "total" | "completed" | "pending" | "overdue" | "completion_rate" | "avg_completion_hours" | "escalations_sent";

export function Reports() {
  const me = useMe();
  const toast = useToast();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const group = sp.get("group") ?? "client";
  const from = sp.get("date_from") ?? "";
  const to = sp.get("date_to") ?? "";
  const client = sp.get("client_id") ?? "";
  const [preset, setPreset] = useState<Preset>(from || to ? "custom" : "all");
  const [sort, setSort] = useState<{ k: SortKey; desc: boolean }>({ k: "total", desc: true });
  const params = { group, date_from: from, date_to: to, client_id: client };
  const rep = useLoad(() => api<{ rows: ReportRow[] }>(`/reports${qs(params)}`), [sp.toString()]);
  const clients = useLoad(() => api<Client[]>("/clients?include_inactive=true"), []);

  const set = (patch: Record<string, string>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k); }
    setSp(n, { replace: true });
  };
  const choosePreset = (p: Preset) => {
    setPreset(p);
    if (p !== "custom") { const r = presetRange(p); set({ date_from: r.from, date_to: r.to }); }
  };
  const rows = rep.data?.rows ?? [];
  const timeGroup = ["day", "week", "month"].includes(group);
  const sum = (k: keyof ReportRow) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  // Manager / TL rows overlap (a task counts for the TL and the Manager), so they can't be summed.
  const additive = !["manager", "team_leader"].includes(group);
  const groups = GROUPS.filter((g) => me.role === "admin" || me.role === "manager" || g.value !== "manager");
  const totals = additive ? { total: sum("total"), completed: sum("completed"), pending: sum("pending"), overdue: sum("overdue"), cancelled: sum("cancelled"),
    late: sum("completed_late"), reminders: sum("reminders_sent"), escalations: sum("escalations_sent") } : null;
  const rate = totals && totals.total - totals.cancelled > 0 ? Math.round((100 * totals.completed) / (totals.total - totals.cancelled)) : null;

  const sorted = useMemo(() => {
    if (timeGroup) return rows;
    const r = [...rows];
    r.sort((a, b) => {
      const av = a[sort.k] ?? -1, bv = b[sort.k] ?? -1;
      const c = typeof av === "string" ? String(av).localeCompare(String(bv)) : (av as number) - (bv as number);
      return sort.desc ? -c : c;
    });
    return r;
  }, [rows, sort, timeGroup]);

  const drill = (r: ReportRow) => {
    const base = { date_from: from, date_to: to, client_id: client };
    if (group === "client") nav(`/tasks${qs({ ...base, client_id: r.key })}`);
    else if (group === "employee") nav(`/tasks${qs({ ...base, assignee_id: r.key })}`);
    else if (group === "creator") nav(`/tasks${qs({ ...base, creator_id: r.key })}`);
    else if (timeGroup) nav(`/tasks${qs({ client_id: client, date_from: r.key, date_to: periodEnd(r.key, group) })}`);
  };
  const clickable = ["client", "employee", "creator", "day", "week", "month"].includes(group);
  const Th = ({ k, children, num = true }: { k: SortKey; children: React.ReactNode; num?: boolean }) => (
    <th className={num ? "num" : undefined} aria-sort={sort.k === k ? (sort.desc ? "descending" : "ascending") : undefined}>
      {timeGroup ? children : (
        <button onClick={() => setSort((s) => ({ k, desc: s.k === k ? !s.desc : k !== "label" }))}>
          {children}{sort.k === k && <Icon name="chevronDown" size={12} className={sort.desc ? undefined : "flip"} />}
        </button>
      )}
    </th>
  );
  const best = useMemo(() => !timeGroup ? [...rows].filter((r) => r.completion_rate !== null && r.total >= 1)
    .sort((a, b) => (b.completion_rate ?? 0) - (a.completion_rate ?? 0) || b.completed - a.completed).slice(0, 5) : [], [rows, timeGroup]);

  return (
    <>
      <PageHeader title="Reports & analytics" eyebrow="Insights" subtitle="Built from live task data. Dates filter on the task's created date (IST). Click a row or bar to see its tasks."
        actions={<button className="btn" onClick={() => download(`/reports/export.csv${qs(params)}`, `foresight-report-${group}.csv`)
          .then(() => toast("success", "CSV export downloaded.")).catch((e) => toast("error", e.message))}><Icon name="download" size={16} /> Export CSV</button>} />

      <Tabs id="group" value={group} onChange={(g) => set({ group: g })} items={groups.map((g) => ({ value: g.value, label: g.label }))} />

      <div className="toolbar">
        <DateRange preset={preset} onPreset={choosePreset} from={from} to={to} onCustom={(r) => set({ date_from: r.from, date_to: r.to })} />
        <select aria-label="Client" value={client} onChange={(e) => set({ client_id: e.target.value })}>
          <option value="">All clients</option>
          {clients.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {(from || to || client) && <button className="btn btn-ghost" onClick={() => { setPreset("all"); set({ date_from: "", date_to: "", client_id: "" }); }}><Icon name="x" size={15} /> Clear</button>}
      </div>

      {rep.loading && !rep.data ? <div className="card"><SkeletonRows rows={8} /></div> : rep.error ? <ErrorBox error={rep.error} onRetry={rep.reload} /> : !rows.length ? (
        <section className="card"><Empty title="No tasks in this period" icon="chart">Try a wider date range.</Empty></section>
      ) : (
        <>
          {totals ? (
            <div className="kpis five">
              <Kpi label="Tasks" value={totals.total} tone="blue" icon="layers" index={0} />
              <Kpi label="Completed" value={totals.completed} tone="green" icon="check" hint={rate === null ? undefined : `${rate}% completion`} index={1} />
              <Kpi label="Overdue now" value={totals.overdue} tone="red" icon="alert" index={2} />
              <Kpi label="Reminders" value={totals.reminders} tone="orange" icon="bell" index={3} />
              <Kpi label="Escalations" value={totals.escalations} tone="purple" icon="zap" index={4} />
            </div>
          ) : (
            <div className="alert alert-info"><span className="row"><Icon name="info" /> Each row counts the tasks of that person and everyone who reports to them, so a task can appear under both a TL and a Manager. Totals aren't added up for this view.</span></div>
          )}

          <div className={`grid ${timeGroup || !totals ? "" : "g-side"}`}>
            <motion.section className="card" variants={fadeUp} initial="hidden" animate="show">
              <div className="card-head">
                <h2>{timeGroup ? "Tasks over time" : "Completed vs pending"}</h2>
                <div className="legend row">
                  <span className="legend-item"><span className="sw c-done" />Completed</span>
                  <span className="legend-item"><span className="sw c-pend" />Pending</span>
                  <span className="legend-item"><span className="sw c-over" />Overdue</span>
                  <span className="legend-item"><span className="sw c-canc" />Cancelled</span>
                </div>
              </div>
              {timeGroup ? (
                <ColumnChart labels={rows.map((r) => r.label.replace("Week of ", "Wk "))} height={260} series={[
                  { name: "Completed", color: BRAND.green, values: rows.map((r) => r.completed) },
                  { name: "Pending", color: BRAND.blue, values: rows.map((r) => r.pending - r.overdue) },
                  { name: "Overdue", color: BRAND.red, values: rows.map((r) => r.overdue) },
                  { name: "Cancelled", color: "#64748B", values: rows.map((r) => r.cancelled) },
                ]} />
              ) : (
                <StackedBars rows={sorted.slice(0, 15).map((r) => ({
                  key: r.key, label: r.label, total: r.total, onClick: clickable ? () => drill(r) : undefined,
                  parts: [
                    { name: "Completed", value: r.completed, cls: "c-done" },
                    { name: "Pending", value: r.pending - r.overdue, cls: "c-pend" },
                    { name: "Overdue", value: r.overdue, cls: "c-over" },
                    { name: "Cancelled", value: r.cancelled, cls: "c-canc" },
                  ],
                }))} />
              )}
              {!timeGroup && sorted.length > 15 && <p className="muted small" style={{ margin: "10px 0 0" }}>Showing the top 15 by the table's sort. All rows are in the table below.</p>}
            </motion.section>

            {!timeGroup && totals && (
              <div className="stack">
                <motion.section className="card" variants={fadeUp} initial="hidden" animate="show" custom={1}>
                  <div className="card-head"><h2>Status mix</h2></div>
                  <Donut size={150} thickness={18} center={rate === null ? "—" : `${rate}%`} sub="completed" data={[
                    { label: "Completed", value: totals.completed, color: BRAND.green },
                    { label: "Pending", value: totals.pending - totals.overdue, color: BRAND.blue },
                    { label: "Overdue", value: totals.overdue, color: BRAND.red },
                    { label: "Cancelled", value: totals.cancelled, color: "#64748B" },
                  ]} />
                </motion.section>
                {best.length > 0 && (
                  <motion.section className="card" variants={fadeUp} initial="hidden" animate="show" custom={2}>
                    <div className="card-head"><h2>Best completion rate</h2></div>
                    <ul className="mini-list">
                      {best.map((r, i) => (
                        <li key={r.key} className="mini-row" style={{ cursor: clickable ? "pointer" : undefined }} onClick={() => clickable && drill(r)}>
                          <div className="mini-title"><span className="badge no-dot" style={{ minWidth: 26, justifyContent: "center" }}>{i + 1}</span><strong>{r.label}</strong></div>
                          <div className="mini-side" style={{ minWidth: 110 }}>
                            <b>{r.completion_rate}%</b>
                            <div className="progress" style={{ width: 110 }}><i style={{ width: `${r.completion_rate}%` }} /></div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </motion.section>
                )}
              </div>
            )}
          </div>

          <section className="card flush">
            <div className="table-wrap">
              <table className="table">
                <thead><tr>
                  <Th k="label" num={false}>{GROUPS.find((g) => g.value === group)?.label.replace("-wise", "")}</Th>
                  <Th k="total">Total</Th><Th k="completed">Completed</Th><Th k="pending">Pending</Th>
                  <th className="num">Not started</th><th className="num">In progress</th><Th k="overdue">Overdue</Th>
                  <th className="num">Cancelled</th><th className="num">On time</th><th className="num">Late</th>
                  <Th k="completion_rate">Completion %</Th><Th k="avg_completion_hours">Avg. hours</Th>
                  <th className="num">Reminders</th><Th k="escalations_sent">Escalations</Th>
                </tr></thead>
                <tbody>
                  {sorted.map((r) => (
                    <tr key={r.key} className={clickable ? "clickable" : ""} onClick={() => clickable && drill(r)}>
                      <td><b>{r.label}</b></td><td className="num">{r.total}</td><td className="num">{r.completed}</td>
                      <td className="num">{r.pending}</td><td className="num">{r.not_started}</td><td className="num">{r.in_progress}</td>
                      <td className={`num${r.overdue ? " text-red" : ""}`}>{r.overdue}</td><td className="num">{r.cancelled}</td>
                      <td className="num">{r.completed_on_time}</td><td className="num">{r.completed_late}</td>
                      <td className="num">{r.completion_rate !== null ? (
                        <span className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
                          <span className="progress hide-sm" style={{ width: 54 }}><i style={{ width: `${r.completion_rate}%` }} /></span>{r.completion_rate}%
                        </span>) : "—"}</td>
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

/** Last day of the day/week/month period that starts on `key` (YYYY-MM-DD). */
function periodEnd(key: string, group: string): string {
  const d = new Date(`${key}T00:00:00Z`);
  if (group === "week") d.setUTCDate(d.getUTCDate() + 6);
  else if (group === "month") { d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); }
  return d.toISOString().slice(0, 10);
}
