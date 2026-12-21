import { FormEvent, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, Client, NotificationRow, Priority, Ref } from "../api";
import { fmtDateTime, fromIso, KIND_LABELS, NOTIF_STATUS_LABELS, relative, STATUS_LABELS, toIso } from "../format";
import { Confirm, Empty, ErrorBox, Modal, PageHeader, PriorityBadge, Spinner, StatusBadge, useLoad, useToast } from "../components/ui";

interface Person { id: string; name: string; role: string; whatsapp_number: string; email: string | null; designation: string | null }
interface TaskFull {
  id: string; short_ref: string; title: string; description: string | null; status: string; progress: string;
  display_status: string; priority: Priority; channel: string; created_at: string; start_at: string;
  due_at: string | null; completed_at: string | null; cancelled_at: string | null; overdue_at: string | null;
  reminder_count: number; last_reminder_at: string | null; escalation_count: number; escalation_sent_at: string | null;
  client: Client | null; assignee: Person; assigner: Person; can_manage: boolean; can_edit: boolean;
}
interface Activity { id: string; action: string; metadata: Record<string, unknown>; created_at: string; actor: Ref | null }
interface Message { id: string; direction: string; type: string; body: string | null; wa_message_id: string | null; at: string }
interface Detail { task: TaskFull; notifications: NotificationRow[]; activity: Activity[]; messages: Message[] }

function describe(a: Activity, t: TaskFull): { text: string; tone: string } {
  const m = a.metadata || {};
  const who = a.actor?.name ?? "System";
  const kind = KIND_LABELS[String(m.kind)] ?? String(m.kind ?? "");
  switch (a.action) {
    case "task_created": return { text: `${who} created the task and assigned it to ${t.assignee.name}${m.channel === "web" ? "" : ` (via WhatsApp ${m.channel})`}.`, tone: "blue" };
    case "status_changed": return { text: `${who} changed the status from ${STATUS_LABELS[String(m.from)]} to ${STATUS_LABELS[String(m.to)]}.`, tone: "indigo" };
    case "notification_sent": return { text: `WhatsApp ${kind.toLowerCase()} sent${m.channel ? ` (${m.channel === "template" ? "approved template" : "message"})` : ""}.`, tone: m.kind === "escalation" ? "red" : "orange" };
    case "notification_retry_scheduled": return { text: `WhatsApp ${kind.toLowerCase()} failed on attempt ${m.attempt}; it will be retried. ${m.error ?? ""}`, tone: "amber" };
    case "notification_failed": return { text: `WhatsApp ${kind.toLowerCase()} failed: ${m.error ?? "unknown error"}`, tone: "red" };
    case "notification_cancelled": return { text: `WhatsApp ${kind.toLowerCase()} cancelled.`, tone: "slate" };
    case "delivery_failed": return { text: `WhatsApp reported that the ${kind.toLowerCase()} could not be delivered: ${m.error ?? ""}`, tone: "red" };
    case "task_overdue": return { text: `The task passed its due time (${fmtDateTime(String(m.due_at))}) and is now overdue.`, tone: "red" };
    case "task_completed": return { text: `${who} marked the task completed${m.source === "whatsapp" ? " by replying on WhatsApp" : " in the app"}${m.was_overdue ? " (after the due time)" : ""}. All remaining reminders stopped.`, tone: "green" };
    case "task_cancelled": return { text: `${who} cancelled the task${m.reason ? `: ${m.reason}` : ""}. All remaining reminders stopped.`, tone: "slate" };
    case "task_updated": return { text: `${who} edited the task details.`, tone: "blue" };
    case "completion_rejected_unauthorized": return { text: `${who} tried to complete the task but isn't allowed to.`, tone: "amber" };
    case "test_age_simulated": return { text: `Test: task age set to ${m.minutes} minutes.`, tone: "slate" };
    default: return { text: `${a.action.replace(/_/g, " ")}${a.actor ? ` · ${who}` : ""}`, tone: "slate" };
  }
}

export function TaskDetail() {
  const { id } = useParams();
  const toast = useToast();
  const d = useLoad(() => api<Detail>(`/tasks/${id}`), [id]);
  const [confirm, setConfirm] = useState<null | "complete" | "cancel">(null);
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState(false);

  if (d.loading && !d.data) return <Spinner />;
  if (d.error) return <><PageHeader title="Task" /><ErrorBox error={d.error} onRetry={d.reload} /></>;
  const { task: t, notifications, activity, messages } = d.data!;

  const setStatus = async (status: "in_progress" | "not_started" | "completed") => {
    try {
      await api(`/tasks/${t.id}/status`, { method: "POST", body: { status } });
      toast("success", status === "completed" ? "Task completed. All future reminders and escalations are stopped." : `Status set to ${STATUS_LABELS[status]}.`);
      d.reload();
    } catch (e) { toast("error", (e as Error).message); }
  };

  return (
    <>
      <div className="crumbs"><Link to="/tasks" className="link">← Tasks</Link></div>
      <PageHeader title={t.title} subtitle={`${t.short_ref} · ${t.client?.name ?? "No client"}`}
        actions={<>
          {t.can_manage && t.progress === "not_started" && <button className="btn" onClick={() => setStatus("in_progress")}>Start task</button>}
          {t.can_manage && t.progress === "in_progress" && <button className="btn" onClick={() => setStatus("not_started")}>Back to not started</button>}
          {t.can_edit && <button className="btn" onClick={() => setEditing(true)}>Edit</button>}
          {t.can_edit && <button className="btn btn-danger-ghost" onClick={() => setConfirm("cancel")}>Cancel task</button>}
          {t.can_manage && <button className="btn btn-success" onClick={() => setConfirm("complete")}>Mark completed</button>}
        </>} />

      <div className="status-strip">
        <StatusBadge s={t.display_status} /> <PriorityBadge p={t.priority} />
        {t.status === "pending" && t.due_at && <span className={t.display_status === "overdue" ? "text-red" : "muted"}>Due {relative(t.due_at)}</span>}
        {t.status === "completed" && <span className="muted">Completed {fmtDateTime(t.completed_at)}</span>}
      </div>

      <div className="grid-detail">
        <section className="card">
          <h2>Details</h2>
          <dl className="dl">
            <dt>Task ID</dt><dd><span className="ref">{t.short_ref}</span></dd>
            <dt>Client</dt><dd>{t.client ? <>{t.client.name}{t.client.contact_person && <div className="muted small">{t.client.contact_person}{t.client.contact_phone ? ` · ${t.client.contact_phone}` : ""}</div>}</> : "—"}</dd>
            <dt>Created by</dt><dd>{t.assigner.name}{t.assigner.designation && <span className="muted"> · {t.assigner.designation}</span>}</dd>
            <dt>Assigned to</dt><dd>{t.assignee.name}<div className="muted small">WhatsApp +{t.assignee.whatsapp_number}{t.assignee.email ? ` · ${t.assignee.email}` : ""}</div></dd>
            <dt>Created</dt><dd>{fmtDateTime(t.created_at)}</dd>
            <dt>Start</dt><dd>{fmtDateTime(t.start_at)}</dd>
            <dt>Due</dt><dd className={t.display_status === "overdue" ? "text-red" : ""}>{fmtDateTime(t.due_at)}{t.overdue_at && <div className="small">Overdue since {fmtDateTime(t.overdue_at)}</div>}</dd>
            <dt>Completed</dt><dd>{fmtDateTime(t.completed_at)}</dd>
            {t.cancelled_at && <><dt>Cancelled</dt><dd>{fmtDateTime(t.cancelled_at)}</dd></>}
            <dt>Reminders</dt><dd>{t.reminder_count} sent{t.last_reminder_at && <span className="muted"> · last {fmtDateTime(t.last_reminder_at)}</span>}</dd>
            <dt>Escalations</dt><dd>{t.escalation_count} sent{t.escalation_sent_at && <span className="muted"> · {fmtDateTime(t.escalation_sent_at)} to {t.assigner.id === t.assignee.id ? "reporting manager" : t.assigner.name}</span>}</dd>
            <dt>Created from</dt><dd>{t.channel === "web" ? "Task Manager app" : `WhatsApp (${t.channel})`}</dd>
          </dl>
          {t.description && <><h3>Description</h3><p className="pre">{t.description}</p></>}
        </section>

        <section className="card">
          <h2>Activity timeline</h2>
          {!activity.length ? <Empty title="No activity yet" /> : (
            <ol className="timeline">
              {activity.map((a) => {
                const x = describe(a, t);
                return (
                  <li key={a.id} className={`tl tl-${x.tone}`}>
                    <div className="tl-time">{fmtDateTime(a.created_at)}</div>
                    <div className="tl-text">{x.text}</div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>

      <section className="card card-flush">
        <div className="card-head pad"><h2>WhatsApp notifications</h2><span className="muted small">One row per stage: assignment, three reminders, escalation</span></div>
        {!notifications.length ? <Empty title="No notifications yet" /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Stage</th><th>To</th><th>Status</th><th>Sent as</th><th className="num">Attempts</th><th>Sent</th><th>Delivered</th><th>Read</th><th>Error</th><th>WhatsApp message ID</th></tr></thead>
              <tbody>
                {notifications.map((n) => (
                  <tr key={n.id}>
                    <td>{KIND_LABELS[n.kind] ?? n.kind}</td>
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
        )}
      </section>

      {messages.length > 0 && (
        <section className="card">
          <h2>WhatsApp messages</h2>
          <ul className="messages">
            {messages.map((m) => (
              <li key={m.id} className={`msg msg-${m.direction}`}>
                <div className="msg-meta">{m.direction === "outbound" ? "Sent" : "Received"} · {fmtDateTime(m.at)}{m.type ? ` · ${m.type}` : ""}</div>
                <div className="pre">{m.body ?? "(no text)"}</div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {confirm === "complete" && (
        <Confirm title="Mark this task completed?" confirmLabel="Mark completed" onClose={() => setConfirm(null)}
          message={`${t.short_ref} will be closed now and no more reminders or escalations will be sent.`}
          onConfirm={async () => { await setStatus("completed"); setConfirm(null); }} />
      )}
      {confirm === "cancel" && (
        <Confirm title="Cancel this task?" confirmLabel="Cancel task" danger onClose={() => setConfirm(null)}
          message={`${t.short_ref} will be closed as cancelled. This can't be undone; create a new task if it's needed again.`}
          onConfirm={async () => {
            try {
              await api(`/tasks/${t.id}/cancel`, { method: "POST", body: { reason: reason || null } });
              toast("success", "Task cancelled.");
              setConfirm(null);
              d.reload();
            } catch (e) { toast("error", (e as Error).message); }
          }}>
          <label className="field"><span>Reason (optional)</span>
            <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>
        </Confirm>
      )}
      {editing && <EditTask t={t} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); d.reload(); }} />}
    </>
  );
}

function EditTask({ t, onClose, onSaved }: { t: TaskFull; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const clients = useLoad(() => api<Client[]>("/clients"), []);
  const due = fromIso(t.due_at);
  const [f, setF] = useState({ title: t.title, description: t.description ?? "", priority: t.priority,
    client_id: t.client?.id ?? "", due_date: due.date, due_time: due.time });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) { setError("Enter a task title."); return; }
    setBusy(true);
    try {
      await api(`/tasks/${t.id}`, { method: "PATCH", body: {
        title: f.title.trim(), description: f.description, priority: f.priority, client_id: f.client_id || undefined,
        due_at: toIso(f.due_date, f.due_time) } });
      toast("success", "Task updated.");
      onSaved();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Edit ${t.short_ref}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Back</button>
      <button className="btn btn-primary" form="edit-task" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
    </>}>
      <form id="edit-task" className="form" onSubmit={save} noValidate>
        {error && <div className="alert alert-error">{error}</div>}
        <label className="field"><span>Client</span>
          <select value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value })}>
            {clients.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            {t.client && !clients.data?.some((c) => c.id === t.client!.id) && <option value={t.client.id}>{t.client.name}</option>}
          </select></label>
        <label className="field"><span>Title</span><input value={f.title} maxLength={200} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
        <label className="field"><span>Description</span><textarea rows={4} maxLength={4000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
        <label className="field"><span>Priority</span>
          <select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as Priority })}>
            <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="urgent">Urgent</option>
          </select></label>
        <fieldset className="field"><span>Due date and time</span>
          <div className="row">
            <input type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} />
            <input type="time" value={f.due_time} onChange={(e) => setF({ ...f, due_time: e.target.value })} />
          </div></fieldset>
        <p className="muted small">To give the task to someone else, cancel it and create a new one, so each person's reminder history stays accurate.</p>
      </form>
    </Modal>
  );
}
