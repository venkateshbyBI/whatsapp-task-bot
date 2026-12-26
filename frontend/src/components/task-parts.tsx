import { FormEvent, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { api, Client, NotificationRow, Priority, Ref } from "../api";
import { fmtDateTime, fromIso, KIND_LABELS, NOTIF_STATUS_LABELS, STATUS_LABELS, toIso } from "../format";
import { Icon } from "./icons";
import { Confirm, Modal, useLoad, useToast } from "./ui";

export interface Person { id: string; name: string; role: string; whatsapp_number: string; email: string | null; designation: string | null }
export interface TaskFull {
  id: string; short_ref: string; title: string; description: string | null; status: string; progress: string;
  display_status: string; priority: Priority; channel: string; created_at: string; start_at: string;
  due_at: string | null; completed_at: string | null; cancelled_at: string | null; overdue_at: string | null;
  reminder_count: number; last_reminder_at: string | null; escalation_count: number; escalation_sent_at: string | null;
  client: Client | null; assignee: Person; assigner: Person; can_manage: boolean; can_edit: boolean;
}
export interface Activity { id: string; action: string; metadata: Record<string, unknown>; created_at: string; actor: Ref | null }
export interface Message { id: string; direction: string; type: string; body: string | null; wa_message_id: string | null; at: string }
export interface Detail { task: TaskFull; notifications: NotificationRow[]; activity: Activity[]; messages: Message[] }

export function describe(a: Activity, t: TaskFull): { text: string; tone: string; icon: string } {
  const m = a.metadata || {};
  const who = a.actor?.name ?? "System";
  const kind = KIND_LABELS[String(m.kind)] ?? String(m.kind ?? "");
  switch (a.action) {
    case "task_created": return { icon: "plus", text: `${who} created the task and assigned it to ${t.assignee.name}${m.channel === "web" ? "" : ` (via WhatsApp ${m.channel})`}.`, tone: "blue" };
    case "status_changed": return { icon: "refresh", text: `${who} changed the status from ${STATUS_LABELS[String(m.from)]} to ${STATUS_LABELS[String(m.to)]}${m.source === "whatsapp" ? " by replying on WhatsApp" : ""}.${m.to === "in_progress" ? " Reminders paused." : ""}`, tone: "indigo" };
    case "notification_sent": return { icon: m.kind === "escalation" ? "zap" : "send", text: `WhatsApp ${kind.toLowerCase()} sent${m.channel ? ` (${m.channel === "template" ? "approved template" : "message"})` : ""}.`, tone: m.kind === "escalation" ? "red" : "orange" };
    case "notification_retry_scheduled": return { icon: "refresh", text: `WhatsApp ${kind.toLowerCase()} failed on attempt ${m.attempt}; it will be retried. ${m.error ?? ""}`, tone: "amber" };
    case "notification_failed": return { icon: "x", text: `WhatsApp ${kind.toLowerCase()} failed: ${m.error ?? "unknown error"}`, tone: "red" };
    case "notification_cancelled": return { icon: "ban", text: `WhatsApp ${kind.toLowerCase()} cancelled.`, tone: "slate" };
    case "delivery_failed": return { icon: "alert", text: `WhatsApp reported that the ${kind.toLowerCase()} could not be delivered: ${m.error ?? ""}`, tone: "red" };
    case "task_overdue": return { icon: "clock", text: `The task passed its due time (${fmtDateTime(String(m.due_at))}) and is now overdue.`, tone: "red" };
    case "task_completed": return { icon: "check", text: `${who} marked the task completed${m.source === "whatsapp" ? " by replying on WhatsApp" : " in the app"}${m.was_overdue ? " (after the due time)" : ""}. All remaining reminders stopped.`, tone: "green" };
    case "task_cancelled": return { icon: "ban", text: `${who} cancelled the task${m.reason ? `: ${m.reason}` : ""}. All remaining reminders stopped.`, tone: "slate" };
    case "task_updated": return { icon: "edit", text: `${who} edited the task details.`, tone: "blue" };
    case "progress_rejected_unauthorized": return { icon: "shield", text: `${who} tried to mark the task In Progress on WhatsApp but isn't the assignee.`, tone: "amber" };
    case "completion_rejected_unauthorized": return { icon: "shield", text: `${who} tried to complete the task but isn't allowed to.`, tone: "amber" };
    case "test_age_simulated": return { icon: "clock", text: `Test: task age set to ${m.minutes} minutes.`, tone: "slate" };
    default: return { icon: "info", text: `${a.action.replace(/_/g, " ")}${a.actor ? ` · ${who}` : ""}`, tone: "slate" };
  }
}

export function Timeline({ activity, t, limit }: { activity: Activity[]; t: TaskFull; limit?: number }) {
  const rows = limit ? activity.slice(-limit) : activity;
  return (
    <ol className="timeline">
      {rows.map((a) => {
        const x = describe(a, t);
        return (
          <li key={a.id} className={`tl tl-${x.tone}`}>
            <span className="tl-ico"><Icon name={x.icon} size={11} strokeWidth={2.6} /></span>
            <div className="tl-time">{fmtDateTime(a.created_at)}</div>
            <div className="tl-text">{x.text}</div>
          </li>
        );
      })}
    </ol>
  );
}

/** Sent → Delivered → Read progress (or the failure) for one WhatsApp notification. */
export function DeliverySteps({ n }: { n: NotificationRow }) {
  if (n.status === "failed") return <span className="delivery"><span className="step fail"><Icon name="x" size={13} strokeWidth={2.6} /> Failed</span></span>;
  if (["skipped", "cancelled"].includes(n.status)) return <span className={`badge nb-${n.status}`}>{NOTIF_STATUS_LABELS[n.status]}</span>;
  if (["queued", "sending"].includes(n.status)) return <span className={`badge nb-${n.status}`}>{NOTIF_STATUS_LABELS[n.status]}</span>;
  const s = [!!n.sent_at || ["sent", "delivered", "read"].includes(n.status), !!n.delivered_at || ["delivered", "read"].includes(n.status), !!n.read_at || n.status === "read"];
  return (
    <span className="delivery" aria-label={NOTIF_STATUS_LABELS[n.status]}>
      {["Sent", "Delivered", "Read"].map((l, i) => (
        <span key={l} style={{ display: "contents" }}>
          {i > 0 && <span className="sep" />}
          <span className={`step${s[i] ? " done" : ""}`}><Icon name={i === 2 ? "read" : "check"} size={13} strokeWidth={2.6} /> {l}</span>
        </span>
      ))}
    </span>
  );
}

/** Status / complete / cancel / edit actions shared by the task page and the task drawer. */
export function useTaskActions(t: TaskFull | undefined, reload: () => void) {
  const toast = useToast();
  const [confirm, setConfirm] = useState<null | "complete" | "cancel">(null);
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState(false);

  const setStatus = async (status: "in_progress" | "not_started" | "completed") => {
    if (!t) return;
    try {
      await api(`/tasks/${t.id}/status`, { method: "POST", body: { status } });
      toast("success", status === "completed" ? "Task completed. All future reminders and escalations are stopped." : `Status set to ${STATUS_LABELS[status]}.`);
      reload();
    } catch (e) { toast("error", (e as Error).message); }
  };

  const buttons = t && (
    <>
      {t.can_manage && t.progress === "not_started" && t.status === "pending" && <button className="btn" onClick={() => setStatus("in_progress")}><Icon name="play" size={15} /> Start</button>}
      {t.can_manage && t.progress === "in_progress" && t.status === "pending" && <button className="btn" onClick={() => setStatus("not_started")}>Back to not started</button>}
      {t.can_edit && <button className="btn" onClick={() => setEditing(true)}><Icon name="edit" size={15} /> Edit</button>}
      {t.can_edit && <button className="btn btn-danger-ghost" onClick={() => setConfirm("cancel")}><Icon name="ban" size={15} /> Cancel task</button>}
      {t.can_manage && <button className="btn btn-success" onClick={() => setConfirm("complete")}><Icon name="check" size={15} /> Mark completed</button>}
    </>
  );

  const dialogs = t && (
    <>
      <AnimatePresence>
        {confirm === "complete" && (
          <Confirm key="c" title="Mark this task completed?" confirmLabel="Mark completed" onClose={() => setConfirm(null)}
            message={`${t.short_ref} will be closed now and no more reminders or escalations will be sent.`}
            onConfirm={async () => { await setStatus("completed"); setConfirm(null); }} />
        )}
        {confirm === "cancel" && (
          <Confirm key="x" title="Cancel this task?" confirmLabel="Cancel task" danger onClose={() => setConfirm(null)}
            message={`${t.short_ref} will be closed as cancelled. This can't be undone; create a new task if it's needed again.`}
            onConfirm={async () => {
              try {
                await api(`/tasks/${t.id}/cancel`, { method: "POST", body: { reason: reason || null } });
                toast("success", "Task cancelled.");
                setConfirm(null);
                reload();
              } catch (e) { toast("error", (e as Error).message); }
            }}>
            <label className="field"><span>Reason (optional)</span>
              <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>
          </Confirm>
        )}
        {editing && <EditTask key="e" t={t} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />}
      </AnimatePresence>
    </>
  );

  return { buttons, dialogs, setStatus };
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
        <fieldset className="field"><legend>Priority</legend>
          <div className="seg">
            {(["low", "medium", "high", "urgent"] as Priority[]).map((p) => (
              <button type="button" key={p} className={`seg-btn p-${p}${f.priority === p ? " on" : ""}`} onClick={() => setF({ ...f, priority: p })}>
                {p[0].toUpperCase() + p.slice(1)}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset className="field"><legend>Due date and time</legend>
          <div className="row">
            <input type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} style={{ flex: 1 }} />
            <input type="time" value={f.due_time} onChange={(e) => setF({ ...f, due_time: e.target.value })} style={{ flex: 1 }} />
          </div></fieldset>
        <p className="muted small" style={{ margin: 0 }}>To give the task to someone else, cancel it and create a new one, so each person's reminder history stays accurate.</p>
      </form>
    </Modal>
  );
}
