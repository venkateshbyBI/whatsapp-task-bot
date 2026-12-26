import { FormEvent, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { api, ApiError, Client, Priority, TaskRow } from "../api";
import { useMe } from "../auth";
import { fmtDateTime, fromIso, PRIORITY_LABELS, ROLE_LABELS, toIso } from "../format";
import { Icon } from "../components/icons";
import { Avatar, ErrorBox, fadeUp, PageHeader, PriorityBadge, SkeletonRows, useLoad, useToast } from "../components/ui";

interface Assignable { id: string; name: string; role: keyof typeof ROLE_LABELS; is_self: boolean }

function defaultDue() {
  // Today 6:00 PM, or tomorrow 6:00 PM if that has passed.
  const now = fromIso(new Date().toISOString());
  const todayDue = toIso(now.date, "18:00");
  if (new Date(todayDue).getTime() - Date.now() > 60 * 60 * 1000) return { date: now.date, time: "18:00" };
  return { date: fromIso(new Date(Date.now() + 86400000).toISOString()).date, time: "18:00" };
}

export function TaskNew() {
  const me = useMe();
  const nav = useNavigate();
  const toast = useToast();
  const clients = useLoad(() => api<Client[]>("/clients"), []);
  const people = useLoad(() => api<Assignable[]>("/assignable"), []);
  const requestId = useMemo(() => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random())), []);
  const start = useMemo(() => fromIso(new Date().toISOString()), []);
  const due = useMemo(defaultDue, []);

  const [f, setF] = useState({
    client_id: "", title: "", description: "", assignee_id: me.role === "employee" ? me.id : "",
    start_date: start.date, start_time: start.time, due_date: due.date, due_time: due.time, priority: "medium" as Priority,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const upd = (k: keyof typeof f, v: string) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: "", start: "", due: "" })); };

  const validate = () => {
    const e: Record<string, string> = {};
    if (!f.client_id) e.client_id = "Choose a client.";
    if (!f.title.trim()) e.title = "Enter a task title.";
    if (!f.assignee_id) e.assignee_id = "Choose who does this task.";
    if (!f.start_date || !f.start_time) e.start = "Enter the start date and time.";
    if (!f.due_date || !f.due_time) e.due = "Enter the due date and time.";
    if (!e.start && !e.due && new Date(toIso(f.due_date, f.due_time)) < new Date(toIso(f.start_date, f.start_time)))
      e.due = "The due date and time must be after the start.";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!validate()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ task: TaskRow & { short_ref: string }; whatsapp: string | null; duplicate: boolean }>("/tasks", {
        method: "POST",
        body: {
          client_id: f.client_id, assignee_id: f.assignee_id, title: f.title.trim(),
          description: f.description.trim() || null, priority: f.priority, request_id: requestId,
          start_at: toIso(f.start_date, f.start_time), due_at: toIso(f.due_date, f.due_time),
        },
      });
      const wa = res.whatsapp === "sent" ? "WhatsApp notification sent."
        : res.whatsapp === "retry" || res.whatsapp === "queued" ? "WhatsApp notification will be retried automatically."
        : res.whatsapp === "failed" ? "The WhatsApp notification failed — see the task's notification log." : "";
      toast(res.whatsapp === "failed" ? "error" : "success", `Task ${res.task.short_ref} created. ${wa}`);
      nav(`/tasks/${res.task.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "The task could not be created.");
    } finally {
      setBusy(false);
    }
  };

  // live preview of the follow-up schedule: reminders 1/2/3 h after the DEADLINE, escalation at 4 h
  const startIso = f.start_date && f.start_time ? toIso(f.start_date, f.start_time) : null;
  const dueIso = f.due_date && f.due_time ? toIso(f.due_date, f.due_time) : null;
  const base = dueIso ? Math.max(new Date(dueIso).getTime(), Date.now()) : null;
  const selfTask = !!f.assignee_id && f.assignee_id === me.id;
  const sched = base ? [
    { label: "Assignment message", at: new Date(Date.now()).toISOString(), icon: "send", tone: "blue", note: "As soon as you save" },
    { label: "Reminder 1 (1 h after the deadline)", at: new Date(base + 3600e3).toISOString(), icon: "bell", tone: "purple" },
    { label: "Reminder 2", at: new Date(base + 2 * 3600e3).toISOString(), icon: "bell", tone: "purple" },
    { label: "Final reminder", at: new Date(base + 3 * 3600e3).toISOString(), icon: "bell", tone: "amber" },
    { label: selfTask ? "Escalation to you (self-escalation)" : "Escalation to you (the creator)", at: new Date(base + 4 * 3600e3).toISOString(), icon: "zap", tone: "orange" },
  ] : [];

  if (clients.loading || people.loading) return <div className="card"><SkeletonRows rows={10} /></div>;
  if (clients.error || people.error) return <ErrorBox error={(clients.error || people.error)!} />;
  const noClients = !clients.data?.length;
  const assignee = people.data?.find((p) => p.id === f.assignee_id);
  const client = clients.data?.find((c) => c.id === f.client_id);

  return (
    <>
      <div className="crumbs"><Link to="/tasks" className="link"><Icon name="arrowLeft" size={14} /> Tasks</Link></div>
      <PageHeader title={me.role === "employee" ? "Create personal task" : "Create task"} eyebrow="New task"
        subtitle="The assignee gets a WhatsApp notification as soon as you save. If it is not completed by the deadline, reminders follow 1, 2 and 3 hours after it, then an escalation." />
      {noClients && (
        <div className="alert alert-warn">
          There are no active clients yet. {me.permissions.manage_clients
            ? <Link to="/clients" className="link">Add a client first.</Link> : "Ask your Admin to add one."}
        </div>
      )}
      <div className="grid g-side">
        <motion.form className="card form" onSubmit={submit} noValidate variants={fadeUp} initial="hidden" animate="show">
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          <div className="form-grid">
            <label className="field">
              <span>Client *</span>
              <select value={f.client_id} onChange={(e) => upd("client_id", e.target.value)} aria-invalid={!!errors.client_id}>
                <option value="">Select a client</option>
                {clients.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              {errors.client_id && <small className="err">{errors.client_id}</small>}
            </label>

            <label className="field">
              <span>Assigned to *</span>
              <select value={f.assignee_id} onChange={(e) => upd("assignee_id", e.target.value)}
                disabled={me.role === "employee"} aria-invalid={!!errors.assignee_id}>
                <option value="">Select a person</option>
                {people.data?.map((p) => (
                  <option key={p.id} value={p.id}>{p.is_self ? `Myself (${p.name})` : `${p.name} · ${ROLE_LABELS[p.role]}`}</option>
                ))}
              </select>
              {me.role === "employee" && <small className="hint">Users can create tasks for themselves only.</small>}
              {errors.assignee_id && <small className="err">{errors.assignee_id}</small>}
            </label>

            <label className="field span-2">
              <span>Task title *</span>
              <input value={f.title} maxLength={200} onChange={(e) => upd("title", e.target.value)}
                placeholder="e.g. Create Beta Report" aria-invalid={!!errors.title} />
              {errors.title && <small className="err">{errors.title}</small>}
            </label>

            <label className="field span-2">
              <span>Task description</span>
              <textarea rows={5} maxLength={4000} value={f.description} onChange={(e) => upd("description", e.target.value)}
                placeholder="Detailed instructions, links, expected output" />
              <small className="hint" style={{ textAlign: "right" }}>{f.description.length}/4000</small>
            </label>

            <fieldset className="field">
              <legend>Start date and time *</legend>
              <div className="row">
                <input type="date" value={f.start_date} onChange={(e) => upd("start_date", e.target.value)} style={{ flex: 1.3 }} aria-label="Start date" />
                <input type="time" value={f.start_time} onChange={(e) => upd("start_time", e.target.value)} style={{ flex: 1 }} aria-label="Start time" />
              </div>
              {errors.start && <small className="err">{errors.start}</small>}
            </fieldset>

            <fieldset className="field">
              <legend>Due date and time *</legend>
              <div className="row">
                <input type="date" value={f.due_date} onChange={(e) => upd("due_date", e.target.value)} style={{ flex: 1.3 }} aria-label="Due date" aria-invalid={!!errors.due} />
                <input type="time" value={f.due_time} onChange={(e) => upd("due_time", e.target.value)} style={{ flex: 1 }} aria-label="Due time" aria-invalid={!!errors.due} />
              </div>
              {errors.due && <small className="err">{errors.due}</small>}
            </fieldset>

            <fieldset className="field span-2">
              <legend>Priority *</legend>
              <div className="seg">
                {(["low", "medium", "high", "urgent"] as Priority[]).map((p) => (
                  <button type="button" key={p} className={`seg-btn p-${p}${f.priority === p ? " on" : ""}`} aria-pressed={f.priority === p}
                    onClick={() => upd("priority", p)}><span className="dot" /> {PRIORITY_LABELS[p]}</button>
                ))}
              </div>
            </fieldset>
          </div>

          <div className="form-actions">
            <span className="muted small" style={{ marginRight: "auto", alignSelf: "center" }}>Created by {me.name} · times in IST</span>
            <Link to="/tasks" className="btn">Cancel</Link>
            <button className="btn btn-primary" disabled={busy || noClients}>{busy ? "Creating…" : <><Icon name="send" size={15} /> Create task</>}</button>
          </div>
        </motion.form>

        <div className="stack">
          <motion.section className="card glow" variants={fadeUp} initial="hidden" animate="show" custom={1}>
            <div className="card-head"><h2>Preview</h2><PriorityBadge p={f.priority} /></div>
            <div className="rcard-title" style={{ fontSize: 16, overflowWrap: "anywhere" }}>{f.title.trim() || <span className="faint">Task title</span>}</div>
            <div className="muted small" style={{ marginBottom: 14 }}>{client?.name ?? "No client selected"}</div>
            <div className="person">
              <Avatar name={assignee?.name ?? "?"} tone="blue" />
              <div className="person-meta"><span>Assigned to</span><b>{assignee ? assignee.name : "Not chosen yet"}</b></div>
            </div>
            <div className="info-tiles" style={{ marginTop: 14 }}>
              <div className="info-tile"><div className="t">Start</div><div className="v">{startIso ? fmtDateTime(startIso) : "—"}</div></div>
              <div className="info-tile"><div className="t">Due</div><div className="v">{f.due_date && f.due_time ? fmtDateTime(toIso(f.due_date, f.due_time)) : "—"}</div></div>
            </div>
          </motion.section>
          <motion.section className="card" variants={fadeUp} initial="hidden" animate="show" custom={2}>
            <div className="card-head"><h2>What happens next</h2><span className="sub">Default schedule</span></div>
            <ol className="timeline">
              {sched.map((s) => (
                <li key={s.label} className={`tl tl-${s.tone}`}>
                  <span className="tl-ico"><Icon name={s.icon} size={11} strokeWidth={2.6} /></span>
                  <div className="tl-time">{s.note ?? fmtDateTime(s.at)}</div>
                  <div className="tl-text"><b>{s.label}</b></div>
                </li>
              ))}
            </ol>
            <p className="muted small" style={{ margin: "10px 0 0" }}>Reminders and escalation stop as soon as the task is In Progress or Completed — in the app, or by replying IN PROGRESS or DONE on WhatsApp.</p>
          </motion.section>
        </div>
      </div>
    </>
  );
}
