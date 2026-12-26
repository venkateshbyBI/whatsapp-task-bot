import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { api, Client, download, Employee, Kpis, qs, TaskRow } from "../api";
import { useMe } from "../auth";
import { fmtDateTime, relative } from "../format";

/** Date on the first line, time below: same value as before, narrower column. */
function DT({ v }: { v: string | null | undefined }) {
  const full = fmtDateTime(v);
  const m = /^(.*\d{4})[ ,]+(.+)$/.exec(full);
  return m ? <span className="dt">{m[1]}<span className="dt-time">{m[2]}</span></span> : <>{full}</>;
}
import { Icon } from "../components/icons";
import { Detail, Timeline, useTaskActions } from "../components/task-parts";
import { Drawer, Empty, ErrorBox, PageHeader, Pager, PriorityBadge, SkeletonRows, StatusBadge, Tabs, useLoad, useToast } from "../components/ui";
import { TaskTiles } from "./TaskDetail";

const TABS = [
  { value: "", label: "All", k: "total" }, { value: "not_started", label: "Not started", k: "not_started" },
  { value: "in_progress", label: "In progress", k: "in_progress" }, { value: "overdue", label: "Overdue", k: "overdue" },
  { value: "completed", label: "Completed", k: "completed" }, { value: "cancelled", label: "Cancelled", k: "cancelled" },
] as const;
const KEYS = ["scope", "status", "client_id", "assignee_id", "creator_id", "priority", "date_field", "date_from",
  "date_to", "overdue", "q", "sort"] as const;
const SIZES = [25, 50, 100];

export function Tasks() {
  const me = useMe();
  const nav = useNavigate();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const [qDraft, setQDraft] = useState(sp.get("q") ?? "");
  const [showFilters, setShowFilters] = useState(KEYS.some((k) => !["status", "q", "scope", "sort"].includes(k) && sp.get(k)));
  const [wide, setWide] = useState(() => { try { return localStorage.getItem("ft-task-cols") === "all"; } catch { return false; } });
  const [limit, setLimit] = useState(25);
  const [openId, setOpenId] = useState<string | null>(null);
  const filters = Object.fromEntries(KEYS.map((k) => [k, sp.get(k) ?? ""])) as Record<(typeof KEYS)[number], string>;
  const offset = Number(sp.get("offset") ?? 0);
  const key = sp.toString();
  const { status: _s, sort: _o, ...countFilters } = filters;

  const list = useLoad(() => api<{ total: number; rows: TaskRow[] }>(`/tasks${qs({ ...filters, limit, offset })}`), [key, limit]);
  const counts = useLoad(() => api<Kpis>(`/dashboard${qs(countFilters)}`), [JSON.stringify(countFilters)]);
  const clients = useLoad(() => api<Client[]>("/clients?include_inactive=true"), []);
  const people = useLoad(() => me.role === "employee" ? Promise.resolve([] as Employee[]) : api<Employee[]>("/employees"), []);

  useEffect(() => { try { localStorage.setItem("ft-task-cols", wide ? "all" : "compact"); } catch { /* ignore */ } }, [wide]);

  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k); }
    if (!("offset" in patch)) next.delete("offset");
    setSp(next, { replace: true });
  };
  // live search, 400 ms after typing stops
  useEffect(() => {
    const v = qDraft.trim();
    if (v === (sp.get("q") ?? "")) return;
    const h = setTimeout(() => set({ q: v }), 400);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qDraft]);

  const anyFilter = KEYS.some((k) => k !== "sort" && k !== "status" && sp.get(k));
  const advCount = KEYS.filter((k) => !["status", "q", "scope", "sort"].includes(k) && sp.get(k)).length;

  const changeStatus = async (t: TaskRow, status: "in_progress" | "completed") => {
    try {
      await api(`/tasks/${t.id}/status`, { method: "POST", body: { status } });
      toast("success", status === "completed" ? `${t.short_ref} marked completed. Reminders stopped.` : `${t.short_ref} is now in progress.`);
      list.reload(); counts.reload();
    } catch (e) { toast("error", (e as Error).message); }
  };
  const sortBy = (col: "due" | "created" | "priority") => {
    const cur = filters.sort;
    if (col === "due") set({ sort: cur === "due_asc" ? "due_desc" : "due_asc" });
    else if (col === "priority") set({ sort: cur === "priority" ? "" : "priority" });
    else set({ sort: "" });
  };
  const sortIcon = (col: "due" | "created" | "priority") => {
    const s = filters.sort;
    const on = (col === "due" && s.startsWith("due")) || (col === "priority" && s === "priority") || (col === "created" && !s);
    if (!on) return null;
    return <Icon name="chevronDown" size={12} className={col === "due" && s === "due_asc" ? "flip" : undefined} />;
  };
  const c = counts.data;

  return (
    <>
      <PageHeader title={me.role === "employee" ? "My tasks" : "Tasks"} eyebrow="Workspace"
        subtitle={me.role === "employee" ? "Tasks assigned to you and the personal tasks you created." : "Every task you're allowed to see. Click a row for a quick view."}
        actions={<>
          <button className="btn" onClick={() => download(`/tasks/export.csv${qs(filters)}`, "foresight-tasks.csv")
            .then(() => toast("success", "CSV export downloaded.")).catch((e) => toast("error", e.message))}><Icon name="download" size={16} /> Export CSV</button>
          <Link to="/tasks/new" className="btn btn-primary"><Icon name="plus" size={16} /> Create task</Link>
        </>} />

      <Tabs id="status" value={filters.status} onChange={(v) => set({ status: v })}
        items={TABS.map((t) => ({ value: t.value, label: t.label, count: c ? (c as unknown as Record<string, number>)[t.k] : undefined }))} />

      <div className="toolbar">
        <div className="input-icon search">
          <Icon name="search" size={16} />
          <input type="search" placeholder="Search Task ID or title…" value={qDraft} onChange={(e) => setQDraft(e.target.value)} aria-label="Search tasks" />
        </div>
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
        <button className={`btn${showFilters || advCount ? " btn-blue" : ""}`} onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters}>
          <Icon name="filter" size={15} /> Filters{advCount ? ` (${advCount})` : ""}
        </button>
        <button className="btn btn-ghost hide-sm" onClick={() => setWide((w) => !w)} title="Show or hide the extra date and reminder columns">
          <Icon name={wide ? "list" : "grid"} size={15} /> {wide ? "Compact columns" : "All columns"}
        </button>
        {(anyFilter || filters.status) && <button className="btn btn-ghost" onClick={() => { setQDraft(""); setSp(new URLSearchParams(), { replace: true }); }}><Icon name="x" size={15} /> Clear</button>}
      </div>

      <AnimatePresence initial={false}>
        {showFilters && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} style={{ overflow: "hidden" }}>
            <div className="filter-panel">
              <label className="field"><span>Client</span>
                <select value={filters.client_id} onChange={(e) => set({ client_id: e.target.value })}>
                  <option value="">Any client</option>
                  {clients.data?.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}{cl.is_active ? "" : " (inactive)"}</option>)}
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
              <label className="field"><span>Date type</span>
                <select value={filters.date_field} onChange={(e) => set({ date_field: e.target.value })}>
                  <option value="">Created</option><option value="start_at">Start</option>
                  <option value="due_at">Due</option><option value="completed_at">Completed</option>
                </select></label>
              <label className="field"><span>From</span><input type="date" value={filters.date_from} onChange={(e) => set({ date_from: e.target.value })} /></label>
              <label className="field"><span>To</span><input type="date" value={filters.date_to} onChange={(e) => set({ date_to: e.target.value })} /></label>
              <label className="check" style={{ height: 42 }}><input type="checkbox" checked={filters.overdue === "true"}
                onChange={(e) => set({ overdue: e.target.checked ? "true" : "" })} /> Overdue only</label>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <section className="card flush">
        {list.loading && !list.data ? <SkeletonRows rows={8} /> : list.error ? <div style={{ padding: 16 }}><ErrorBox error={list.error} onRetry={list.reload} /></div> :
          !list.data?.rows.length ? (
            <Empty title={anyFilter || filters.status ? "No tasks match these filters" : "No tasks yet"} icon="tasks">
              {anyFilter || filters.status ? <span>Try clearing a filter.</span> : <Link to="/tasks/new" className="btn btn-primary">Create the first task</Link>}
            </Empty>
          ) : (
            <>
              <div className="table-wrap responsive" style={{ opacity: list.loading ? .6 : 1, transition: "opacity .2s" }}>
                <table className="table table-tasks">
                  <thead>
                    <tr>
                      <th>Task ID</th><th>Task</th>{wide && <th>Client</th>}<th>Assigned to</th>{wide && <th>Created by</th>}
                      <th><button onClick={() => sortBy("created")}>Created {sortIcon("created")}</button></th>
                      {wide && <th>Start</th>}
                      <th><button onClick={() => sortBy("due")}>Due {sortIcon("due")}</button></th>
                      {wide && <th>Completed</th>}
                      <th>Status</th>
                      <th><button onClick={() => sortBy("priority")}>Priority {sortIcon("priority")}</button></th>
                      {wide ? <><th className="num" title="Reminders sent">Rem.</th><th className="num" title="Escalations sent">Esc.</th></> : <th className="num" title="Reminders · escalations sent">Rem · Esc</th>}
                      {wide && <><th>Last reminder</th><th>Last escalation</th></>}
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.data.rows.map((t) => (
                      <tr key={t.id} className={`clickable${openId === t.id ? " selected" : ""}`} onClick={() => setOpenId(t.id)}>
                        <td><Link to={`/tasks/${t.id}`} className="ref" onClick={(e) => e.stopPropagation()}>{t.short_ref}</Link></td>
                        <td className="title-cell">{t.title}{!wide && <div className="muted small" style={{ fontWeight: 500 }}>{t.client?.name ?? "No client"}</div>}</td>
                        {wide && <td>{t.client?.name ?? "—"}</td>}
                        <td className="nowrap">{t.assigned_to.name}{!wide && <div className="muted small">by {t.created_by.name}</div>}</td>
                        {wide && <td className="nowrap">{t.created_by.name}</td>}
                        <td className="nowrap"><DT v={t.created_at} /></td>
                        {wide && <td className="nowrap"><DT v={t.start_at} /></td>}
                        <td className={`nowrap${t.display_status === "overdue" ? " text-red" : ""}`}><DT v={t.due_at} /></td>
                        {wide && <td className="nowrap"><DT v={t.completed_at} /></td>}
                        <td><StatusBadge s={t.display_status} /></td>
                        <td><PriorityBadge p={t.priority} /></td>
                        {wide ? <><td className="num">{t.reminder_count}</td><td className="num">{t.escalation_count}</td></>
                          : <td className="num nowrap">{t.reminder_count} · {t.escalation_count}</td>}
                        {wide && <><td className="nowrap"><DT v={t.last_reminder_at} /></td><td className="nowrap"><DT v={t.last_escalation_at} /></td></>}
                        <td className="nowrap" onClick={(e) => e.stopPropagation()}>
                          <div className="row" style={{ gap: 6 }}>
                            {t.can_manage && t.status === "pending" && t.progress === "not_started" &&
                              <button className="btn btn-xs" onClick={() => changeStatus(t, "in_progress")}>Start</button>}
                            {t.can_manage && t.status === "pending" &&
                              <button className="btn btn-xs btn-success" onClick={() => changeStatus(t, "completed")}>Complete</button>}
                            <button className="btn btn-xs btn-ghost" onClick={() => nav(`/tasks/${t.id}`)}>Open</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="cards-list">
                {list.data.rows.map((t) => (
                  <div key={t.id} className="rcard" role="button" tabIndex={0} onClick={() => setOpenId(t.id)} onKeyDown={(e) => { if (e.key === "Enter") setOpenId(t.id); }}>
                    <div className="rcard-top"><span className="ref">{t.short_ref}</span><div className="row" style={{ gap: 6 }}><StatusBadge s={t.display_status} /><PriorityBadge p={t.priority} /></div></div>
                    <div className="rcard-title">{t.title}</div>
                    <div className="rcard-meta">
                      <span><Icon name="clients" size={12} /> {t.client?.name ?? "No client"}</span>
                      <span><Icon name="user" size={12} /> {t.assigned_to.name}</span>
                      {t.due_at && <span className={t.display_status === "overdue" ? "text-red" : ""}><Icon name="clock" size={12} /> Due {relative(t.due_at)}</span>}
                      <span><Icon name="bell" size={12} /> {t.reminder_count} · <Icon name="zap" size={12} /> {t.escalation_count}</span>
                    </div>
                    {t.can_manage && t.status === "pending" && (
                      <div className="rcard-actions" onClick={(e) => e.stopPropagation()}>
                        {t.progress === "not_started" && <button className="btn btn-xs" onClick={() => changeStatus(t, "in_progress")}>Start</button>}
                        <button className="btn btn-xs btn-success" onClick={() => changeStatus(t, "completed")}>Complete</button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", borderTop: "1px solid var(--line-2)" }}>
                <label className="field field-inline" style={{ padding: "8px 16px" }}><span className="small">Rows</span>
                  <select value={limit} onChange={(e) => { setLimit(Number(e.target.value)); set({ offset: "" }); }} style={{ height: 34 }}>
                    {SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
                  </select></label>
                <div style={{ flex: 1 }}><Pager total={list.data.total} limit={limit} offset={offset} onChange={(o) => set({ offset: String(o) })} /></div>
              </div>
            </>
          )}
      </section>

      <TaskDrawer id={openId} onClose={() => setOpenId(null)} onChanged={() => { list.reload(); counts.reload(); }} />
    </>
  );
}

/** Quick view of a task: key facts, recent activity and the same actions as the task page. */
function TaskDrawer({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: () => void }) {
  const d = useLoad(() => id ? api<Detail>(`/tasks/${id}`) : Promise.resolve(null), [id]);
  const t = d.data?.task;
  const actions = useTaskActions(t, () => { d.reload(); onChanged(); });
  const ready = !!t && t.id === id;
  return (
    <>
      <Drawer open={!!id} onClose={onClose}
        title={ready ? <div><div className="row wrap" style={{ marginBottom: 6 }}><span className="ref">{t!.short_ref}</span><StatusBadge s={t!.display_status} /><PriorityBadge p={t!.priority} /></div><h2 style={{ overflowWrap: "anywhere" }}>{t!.title}</h2></div> : "Task"}
        subtitle={ready ? `${t!.client?.name ?? "No client"} · ${t!.assignee.name}` : undefined}
        footer={ready ? <>{actions.buttons}<Link to={`/tasks/${t!.id}`} className="btn btn-blue"><Icon name="external" size={15} /> Open full page</Link></> : undefined}>
        {d.error ? <ErrorBox error={d.error} onRetry={d.reload} /> : !ready ? <SkeletonRows rows={8} /> : (
          <>
            <TaskTiles t={t!} />
            <div>
              <h3 style={{ marginTop: 0 }}>Description</h3>
              {t!.description ? <p className="pre" style={{ color: "var(--text-2)" }}>{t!.description}</p> : <p className="faint">No description.</p>}
            </div>
            <div>
              <h3 style={{ marginTop: 0 }}>Recent activity</h3>
              {d.data!.activity.length ? <Timeline activity={d.data!.activity} t={t!} limit={5} /> : <p className="faint">No activity yet.</p>}
            </div>
          </>
        )}
      </Drawer>
      {actions.dialogs}
    </>
  );
}
