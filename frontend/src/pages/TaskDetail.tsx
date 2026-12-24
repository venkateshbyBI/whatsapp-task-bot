import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { motion } from "framer-motion";
import { api } from "../api";
import { fmtDateTime, KIND_LABELS, relative } from "../format";
import { Icon } from "../components/icons";
import { Detail, DeliverySteps, TaskFull, Timeline, useTaskActions } from "../components/task-parts";
import { Avatar, Empty, ErrorBox, fadeUp, PriorityBadge, SkeletonRows, StatusBadge, Tabs, useLoad } from "../components/ui";

export function TaskDetail() {
  const { id } = useParams();
  const d = useLoad(() => api<Detail>(`/tasks/${id}`), [id]);
  const [tab, setTab] = useState<"overview" | "activity" | "whatsapp">("overview");
  const actions = useTaskActions(d.data?.task, d.reload);

  if (d.loading && !d.data) return <div className="card"><SkeletonRows rows={8} /></div>;
  if (d.error) return <><div className="crumbs"><Link to="/tasks" className="link"><Icon name="arrowLeft" size={14} /> Tasks</Link></div><ErrorBox error={d.error} onRetry={d.reload} /></>;
  const { task: t, notifications, activity, messages } = d.data!;

  return (
    <>
      <div className="crumbs"><Link to="/tasks" className="link"><Icon name="arrowLeft" size={14} /> Tasks</Link></div>
      <motion.div className="card glow" variants={fadeUp} initial="hidden" animate="show">
        <div className="page-header" style={{ marginBottom: 12 }}>
          <div style={{ minWidth: 0 }}>
            <div className="row wrap" style={{ marginBottom: 8 }}>
              <span className="ref">{t.short_ref}</span><StatusBadge s={t.display_status} /><PriorityBadge p={t.priority} />
            </div>
            <h1 style={{ overflowWrap: "anywhere" }}>{t.title}</h1>
            <p>{t.client?.name ?? "No client"} · created {relative(t.created_at)} by {t.assigner.name}</p>
          </div>
          <div className="page-actions">{actions.buttons}</div>
        </div>
        <TaskTiles t={t} />
      </motion.div>

      <Tabs id="task" value={tab} onChange={setTab} items={[
        { value: "overview", label: "Overview" },
        { value: "activity", label: "Activity", count: activity.length },
        { value: "whatsapp", label: "WhatsApp", count: notifications.length },
      ]} />

      <motion.div key={tab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .2 }}>
        {tab === "overview" && (
          <div className="grid g-detail">
            <section className="card">
              <div className="card-head"><h2>People</h2></div>
              <div className="stack" style={{ gap: 14 }}>
                <PersonRow label="Assigned to" p={t.assignee} />
                <PersonRow label="Created by" p={t.assigner} />
                {t.client && (
                  <div className="person">
                    <span className="avatar blue"><Icon name="clients" size={16} /></span>
                    <div className="person-meta"><span>Client</span><b>{t.client.name}</b>
                      {t.client.contact_person && <span>{t.client.contact_person}{t.client.contact_phone ? ` · ${t.client.contact_phone}` : ""}</span>}</div>
                  </div>
                )}
              </div>
              <h3>Description</h3>
              {t.description ? <p className="pre" style={{ color: "var(--text-2)" }}>{t.description}</p> : <p className="faint">No description.</p>}
            </section>
            <section className="card">
              <div className="card-head"><h2>Recent activity</h2><button className="link" onClick={() => setTab("activity")}>View all</button></div>
              {!activity.length ? <Empty title="No activity yet" /> : <Timeline activity={activity} t={t} limit={6} />}
            </section>
          </div>
        )}

        {tab === "activity" && (
          <section className="card">
            <div className="card-head"><h2>Activity timeline</h2><span className="sub">{activity.length} events</span></div>
            {!activity.length ? <Empty title="No activity yet" /> : <Timeline activity={activity} t={t} />}
          </section>
        )}

        {tab === "whatsapp" && (
          <>
            <section className="card flush">
              <div className="card-head pad"><h2>WhatsApp notifications</h2><span className="sub">One row per stage: assignment, three reminders, escalation</span></div>
              {!notifications.length ? <Empty title="No notifications yet" icon="whatsapp" /> : (
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>Stage</th><th>To</th><th>Delivery</th><th>Sent as</th><th className="num">Attempts</th><th>Sent</th><th>Delivered</th><th>Read</th><th>Error</th><th>Message ID</th></tr></thead>
                    <tbody>
                      {notifications.map((n) => (
                        <tr key={n.id}>
                          <td><b>{KIND_LABELS[n.kind] ?? n.kind}</b></td>
                          <td>{n.recipient?.name ?? "—"}</td>
                          <td><DeliverySteps n={n} /></td>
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
                <div className="card-head"><h2>WhatsApp messages</h2></div>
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
          </>
        )}
      </motion.div>
      {actions.dialogs}
    </>
  );
}

function PersonRow({ label, p }: { label: string; p: TaskFull["assignee"] }) {
  return (
    <div className="person">
      <Avatar name={p.name} />
      <div className="person-meta">
        <span>{label}</span>
        <b>{p.name}{p.designation && <span className="muted" style={{ fontWeight: 500 }}> · {p.designation}</span>}</b>
        <span>WhatsApp +{p.whatsapp_number}{p.email ? ` · ${p.email}` : ""}</span>
      </div>
    </div>
  );
}

export function TaskTiles({ t }: { t: TaskFull }) {
  const tiles: [string, React.ReactNode][] = [
    ["Start", fmtDateTime(t.start_at)],
    ["Due", <span className={t.display_status === "overdue" ? "text-red" : ""}>{fmtDateTime(t.due_at)}{t.status === "pending" && t.due_at ? <span className="muted small" style={{ display: "block", fontWeight: 500 }}>{relative(t.due_at)}</span> : null}</span>],
    ["Completed", fmtDateTime(t.completed_at)],
    ["Reminders", <>{t.reminder_count} sent{t.last_reminder_at && <span className="muted small" style={{ display: "block", fontWeight: 500 }}>last {relative(t.last_reminder_at)}</span>}</>],
    ["Escalations", <>{t.escalation_count} sent{t.escalation_sent_at && <span className="muted small" style={{ display: "block", fontWeight: 500 }}>to {t.assigner.id === t.assignee.id ? "reporting manager" : t.assigner.name}</span>}</>],
    ["Created from", t.channel === "web" ? "Task Manager app" : `WhatsApp (${t.channel})`],
  ];
  if (t.cancelled_at) tiles.splice(3, 0, ["Cancelled", fmtDateTime(t.cancelled_at)]);
  if (t.overdue_at) tiles.splice(2, 0, ["Overdue since", <span className="text-red">{fmtDateTime(t.overdue_at)}</span>]);
  return (
    <div className="info-tiles">
      {tiles.map(([k, v]) => <div key={k} className="info-tile"><div className="t">{k}</div><div className="v">{v}</div></div>)}
    </div>
  );
}
