import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, Client, download, Employee, qs, TaskRow } from "../api";
import { useMe } from "../auth";
import { fmtDateTime } from "../format";
import { Empty, ErrorBox, PageHeader, Pager, PriorityBadge, Spinner, StatusBadge, useLoad, useToast } from "../components/ui";

const TABS: [string, string][] = [
  ["", "All"], ["not_started", "Not started"], ["in_progress", "In progress"], ["overdue", "Overdue"],
  ["completed", "Completed"], ["cancelled", "Cancelled"],
];
const KEYS = ["scope", "status", "client_id", "assignee_id", "creator_id", "priority", "date_field", "date_from",
  "date_to", "overdue", "q", "sort"] as const;
const LIMIT = 25;

export function Tasks() {
  const me = useMe();
  const nav = useNavigate();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const [qDraft, setQDraft] = useState(sp.get("q") ?? "");
  const [showFilters, setShowFilters] = useState(KEYS.some((k) => !["status", "q", "scope"].includes(k) && sp.get(k)));
  const filters = Object.fromEntries(KEYS.map((k) => [k, sp.get(k) ?? ""])) as Record<(typeof KEYS)[number], string>;
  const offset = Number(sp.get("offset") ?? 0);
  const key = sp.toString();

  const list = useLoad(() => api<{ total: number; rows: TaskRow[] }>(`/tasks${qs({ ...filters, limit: LIMIT, offset })}`), [key]);
  const clients = useLoad(() => api<Client[]>("/clients?include_inactive=true"), []);
  const people = useLoad(() => api<Employee[]>("/employees"), []);

  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k); }
    if (!("offset" in patch)) next.delete("offset");
    setSp(next, { replace: true });
  };
  const anyFilter = KEYS.some((k) => k !== "sort" && sp.get(k));

  const changeStatus = async (t: TaskRow, status: "in_progress" | "completed") => {
    try {
      await api(`/tasks/${t.id}/status`, { method: "POST", body: { status } });
      toast("success", status === "completed" ? `${t.short_ref} marked completed. Reminders stopped.` : `${t.short_ref} is now in progress.`);
      list.reload();
    } catch (e) { toast("error", (e as Error).message); }
  };

  return (
    <>
      <PageHeader title={me.role === "employee" ? "My tasks" : "Tasks"}
        subtitle={me.role === "employee" ? "Tasks assigned to you and the personal tasks you created." : "Every task you're allowed to see."}
        actions={<>
          <button className="btn" onClick={() => download(`/tasks/export.csv${qs(filters)}`, "foresight-tasks.csv")
            .catch((e) => toast("error", e.message))}>Export CSV</button>
          <Link to="/tasks/new" className="btn btn-accent">+ Create task</Link>
        </>} />

      <div className="tabs" role="tablist">
        {TABS.map(([v, label]) => (
          <button key={v} role="tab" aria-selected={filters.status === v}
            className={`tab${filters.status === v ? " active" : ""}`} onClick={() => set({ status: v })}>{label}</button>
        ))}
      </div>

      <div className="filters">
        <form className="search" onSubmit={(e) => { e.preventDefault(); set({ q: qDraft.trim() }); }}>
          <input type="search" placeholder="Search Task ID or title" value={qDraft} onChange={(e) => setQDraft(e.target.value)} />
          <button className="btn">Search</button>
        </form>
        {me.role !== "employee" && (
          <select aria-label="Show" value={filters.scope} onChange={(e) => set({ scope: e.target.value })}>
            <option value="">{me.role === "admin" ? "All tasks" : "Mine + my team"}</option>
            <option value="mine">Assigned to me</option>
            <option value="assigned_by_me">Created by me</option>
            <option value="team">My team only</option>
          </select>
        )}
        <select aria-label="Sort" value={filters.sort} onChange={(e) => set({ sort: e.target.value })}>
          <option value="">Newest first</option>
          <option value="due_asc">Due soonest</option>
          <option value="due_desc">Due latest</option>
          <option value="priority">Priority</option>
        </select>
        <button className="btn" onClick={() => setShowFilters((s) => !s)}>{showFilters ? "Hide filters" : "More filters"}</button>
        {anyFilter && <button className="btn btn-ghost" onClick={() => { setQDraft(""); setSp(new URLSearchParams(), { replace: true }); }}>Clear all</button>}
      </div>

      {showFilters && (
        <div className="filter-panel">
          <label className="field"><span>Client</span>
            <select value={filters.client_id} onChange={(e) => set({ client_id: e.target.value })}>
              <option value="">Any client</option>
              {clients.data?.map((c) => <option key={c.id} value={c.id}>{c.name}{c.is_active ? "" : " (inactive)"}</option>)}
            </select></label>
          {me.role !== "employee" && <>
            <label className="field"><span>Assigned to</span>
              <select value={filters.assignee_id} onChange={(e) => set({ assignee_id: e.target.value })}>
                <option value="">Anyone</option>
                {people.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select></label>
            <label className="field"><span>Created by</span>
              <select value={filters.creator_id} onChange={(e) => set({ creator_id: e.target.value })}>
                <option value="">Anyone</option>
                {people.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select></label>
          </>}
          <label className="field"><span>Priority</span>
            <select value={filters.priority} onChange={(e) => set({ priority: e.target.value })}>
              <option value="">Any</option><option value="urgent">Urgent</option><option value="high">High</option>
              <option value="medium">Medium</option><option value="low">Low</option>
            </select></label>
          <label className="field"><span>Date</span>
            <select value={filters.date_field} onChange={(e) => set({ date_field: e.target.value })}>
              <option value="">Created</option><option value="start_at">Start</option>
              <option value="due_at">Due</option><option value="completed_at">Completed</option>
            </select></label>
          <label className="field"><span>From</span><input type="date" value={filters.date_from} onChange={(e) => set({ date_from: e.target.value })} /></label>
          <label className="field"><span>To</span><input type="date" value={filters.date_to} onChange={(e) => set({ date_to: e.target.value })} /></label>
          <label className="check"><input type="checkbox" checked={filters.overdue === "true"}
            onChange={(e) => set({ overdue: e.target.checked ? "true" : "" })} /> Overdue only</label>
        </div>
      )}

      <section className="card card-flush">
        {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> :
          !list.data?.rows.length ? (
            <Empty title={anyFilter ? "No tasks match these filters" : "No tasks yet"}>
              {anyFilter ? "Try clearing a filter." : <Link to="/tasks/new" className="btn btn-accent">Create the first task</Link>}
            </Empty>
          ) : (
            <>
              <div className="table-wrap">
                <table className="table table-tasks">
                  <thead>
                    <tr>
                      <th>Task ID</th><th>Client</th><th>Task title</th><th>Created by</th><th>Assigned to</th>
                      <th>Created</th><th>Start</th><th>Due</th><th>Completed</th><th>Status</th><th>Priority</th>
                      <th className="num" title="Reminders sent">Rem.</th><th className="num" title="Escalations sent">Esc.</th>
                      <th>Last reminder</th><th>Last escalation</th><th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.data.rows.map((t) => (
                      <tr key={t.id} className="clickable" onClick={() => nav(`/tasks/${t.id}`)}>
                        <td><span className="ref">{t.short_ref}</span></td>
                        <td>{t.client?.name ?? "—"}</td>
                        <td className="title-cell">{t.title}</td>
                        <td>{t.created_by.name}</td>
                        <td>{t.assigned_to.name}</td>
                        <td className="nowrap">{fmtDateTime(t.created_at)}</td>
                        <td className="nowrap">{fmtDateTime(t.start_at)}</td>
                        <td className={`nowrap${t.display_status === "overdue" ? " text-red" : ""}`}>{fmtDateTime(t.due_at)}</td>
                        <td className="nowrap">{fmtDateTime(t.completed_at)}</td>
                        <td><StatusBadge s={t.display_status} /></td>
                        <td><PriorityBadge p={t.priority} /></td>
                        <td className="num">{t.reminder_count}</td>
                        <td className="num">{t.escalation_count}</td>
                        <td className="nowrap">{fmtDateTime(t.last_reminder_at)}</td>
                        <td className="nowrap">{fmtDateTime(t.last_escalation_at)}</td>
                        <td className="nowrap" onClick={(e) => e.stopPropagation()}>
                          {t.can_manage && t.progress === "not_started" &&
                            <button className="btn btn-xs" onClick={() => changeStatus(t, "in_progress")}>Start</button>}
                          {t.can_manage &&
                            <button className="btn btn-xs btn-success" onClick={() => changeStatus(t, "completed")}>Complete</button>}
                          <Link className="btn btn-xs btn-ghost" to={`/tasks/${t.id}`}>View</Link>
                        </td>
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
