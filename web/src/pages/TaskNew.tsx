import { FormEvent, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError, Client, Priority, TaskRow } from "../api";
import { useMe } from "../auth";
import { fromIso, ROLE_LABELS, toIso } from "../format";
import { ErrorBox, PageHeader, Spinner, useLoad, useToast } from "../components/ui";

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
  const start = fromIso(new Date().toISOString());
  const due = defaultDue();

  const [f, setF] = useState({
    client_id: "", title: "", description: "", assignee_id: me.role === "employee" ? me.id : "",
    start_date: start.date, start_time: start.time, due_date: due.date, due_time: due.time, priority: "medium" as Priority,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const upd = (k: keyof typeof f, v: string) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: "" })); };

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

  if (clients.loading || people.loading) return <Spinner />;
  if (clients.error || people.error) return <ErrorBox error={(clients.error || people.error)!} />;
  const noClients = !clients.data?.length;

  return (
    <>
      <PageHeader title={me.role === "employee" ? "Create personal task" : "Create task"}
        subtitle="The assignee gets a WhatsApp notification as soon as you save. Reminders start 1 hour after the start time." />
      {noClients && (
        <div className="alert alert-warn">
          There are no active clients yet. {me.permissions.manage_clients
            ? <Link to="/clients" className="link">Add a client first.</Link> : "Ask your Admin to add one."}
        </div>
      )}
      <form className="card form form-grid" onSubmit={submit} noValidate>
        {error && <div className="alert alert-error span-2" role="alert">{error}</div>}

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
          {me.role === "employee" && <small className="muted">Users can create tasks for themselves only.</small>}
          {errors.assignee_id && <small className="err">{errors.assignee_id}</small>}
        </label>

        <label className="field span-2">
          <span>Task title *</span>
          <input value={f.title} maxLength={200} onChange={(e) => upd("title", e.target.value)}
            placeholder="Create Beta Report" aria-invalid={!!errors.title} />
          {errors.title && <small className="err">{errors.title}</small>}
        </label>

        <label className="field span-2">
          <span>Task description</span>
          <textarea rows={4} maxLength={4000} value={f.description} onChange={(e) => upd("description", e.target.value)}
            placeholder="Detailed instructions, links, expected output" />
          <small className="muted">{f.description.length}/4000</small>
        </label>

        <fieldset className="field">
          <span>Start date and time *</span>
          <div className="row">
            <input type="date" value={f.start_date} onChange={(e) => upd("start_date", e.target.value)} />
            <input type="time" value={f.start_time} onChange={(e) => upd("start_time", e.target.value)} />
          </div>
          {errors.start && <small className="err">{errors.start}</small>}
        </fieldset>

        <fieldset className="field">
          <span>Due date and time *</span>
          <div className="row">
            <input type="date" value={f.due_date} onChange={(e) => upd("due_date", e.target.value)} />
            <input type="time" value={f.due_time} onChange={(e) => upd("due_time", e.target.value)} />
          </div>
          {errors.due && <small className="err">{errors.due}</small>}
        </fieldset>

        <fieldset className="field">
          <span>Priority *</span>
          <div className="seg">
            {(["low", "medium", "high", "urgent"] as Priority[]).map((p) => (
              <button type="button" key={p} className={`seg-btn seg-${p}${f.priority === p ? " on" : ""}`}
                onClick={() => upd("priority", p)}>{p[0].toUpperCase() + p.slice(1)}</button>
            ))}
          </div>
        </fieldset>

        <div className="field">
          <span>Created by</span>
          <div className="static">{me.name} · {me.role_label}</div>
          <small className="muted">Task ID, created date and time are added automatically. Times are in IST.</small>
        </div>

        <div className="form-actions span-2">
          <Link to="/tasks" className="btn">Cancel</Link>
          <button className="btn btn-accent" disabled={busy || noClients}>{busy ? "Creating…" : "Create task"}</button>
        </div>
      </form>
    </>
  );
}
