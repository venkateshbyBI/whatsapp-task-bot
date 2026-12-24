import { Fragment } from "react";
import { motion } from "framer-motion";
import { api, healthReady } from "../api";
import { Icon } from "../components/icons";
import { ErrorBox, fadeUp, PageHeader, SkeletonRows, useLoad } from "../components/ui";

interface SettingsData {
  environment: string; timezone: string; org_name: string; app_url: string; database: Record<string, string>;
  workflow: Record<string, string | number>; whatsapp: Record<string, unknown> & { templates: Record<string, string> };
  delivery?: { test_mode: boolean; allowed_count: number; blocked_employees: string[] };
}

const mins = (v: unknown) => {
  const n = Number(v);
  return n % 60 === 0 ? `${n / 60} h` : `${n} min`;
};

export function Settings() {
  const s = useLoad(() => api<SettingsData>("/settings"), []);
  const health = useLoad(() => healthReady(), []);
  if (s.loading && !s.data) return <div className="card"><SkeletonRows rows={10} /></div>;
  if (s.error) return <ErrorBox error={s.error} onRetry={s.reload} />;
  const d = s.data!;
  const w = d.whatsapp;
  const On = ({ v }: { v: unknown }) => v ? <span className="badge badge-completed">On</span> : <span className="badge nb-skipped">Off</span>;
  const h = health.data;

  return (
    <>
      <PageHeader title="System settings" eyebrow="Administration"
        subtitle="Read-only. These values come from the server's environment variables (Railway → Variables) and change only on redeploy."
        actions={<button className="btn" onClick={() => { s.reload(); health.reload(); }}><Icon name="refresh" size={15} /> Refresh</button>} />

      <div className="alert alert-info"><span className="row"><Icon name="lock" /> Nothing on this page can be edited here, by design — it shows how the live system is configured.</span></div>

      {d.delivery?.test_mode && !w.dry_run && d.delivery.blocked_employees.length > 0 && (
        <div className="alert alert-warn"><span className="row" style={{ alignItems: "flex-start" }}><Icon name="alert" size={16} />
          <span><b>{d.delivery.blocked_employees.length} active employee{d.delivery.blocked_employees.length > 1 ? "s" : ""} can't get WhatsApp messages:</b>{" "}
            {d.delivery.blocked_employees.join(", ")}. The server is in Test mode and only sends to the {d.delivery.allowed_count} number{d.delivery.allowed_count === 1 ? "" : "s"} in
            TEST_ALLOWED_RECIPIENTS. Add their numbers there in Railway, or set APP_ENV=production to go live.</span></span></div>
      )}
      {String(w.template_mode) === "never" && !w.dry_run && (
        <div className="alert alert-warn"><span className="row" style={{ alignItems: "flex-start" }}><Icon name="alert" size={16} />
          <span><b>Templates are off (TEMPLATE_MODE=never).</b> WhatsApp only delivers free-text messages to people who messaged the number in the last 24 hours;
            everyone else gets error 131047. Once the templates below are approved in Meta, set TEMPLATE_MODE=auto in Railway.</span></span></div>
      )}

      <div className="kpis">
        <div className="kpi" style={{ "--k": h?.ok ? "#10B981" : h ? "#EF4444" : "#94A3B8" } as React.CSSProperties}>
          <div className="kpi-top"><span className="kpi-label">Server & database</span><span className="kpi-icon"><Icon name="database" size={15} /></span></div>
          <span className="kpi-value" style={{ fontSize: 22 }}>{!h ? "Checking…" : h.ok ? "Healthy" : "Unavailable"}</span>
          <span className="kpi-hint">{h?.ok ? "Live readiness check passed" : h ? `Readiness check returned ${h.status || "no response"}` : ""}</span>
        </div>
        <div className="kpi k-blue">
          <div className="kpi-top"><span className="kpi-label">Environment</span><span className="kpi-icon"><Icon name="globe" size={15} /></span></div>
          <span className="kpi-value" style={{ fontSize: 22, textTransform: "capitalize" }}>{d.environment}</span>
          <span className="kpi-hint">{d.timezone}</span>
        </div>
        <div className="kpi k-orange">
          <div className="kpi-top"><span className="kpi-label">Template mode</span><span className="kpi-icon"><Icon name="whatsapp" size={15} /></span></div>
          <span className="kpi-value" style={{ fontSize: 22, textTransform: "capitalize" }}>{String(w.template_mode)}</span>
          <span className="kpi-hint">Language {String(w.template_language)}</span>
        </div>
        <div className="kpi" style={{ "--k": w.dry_run ? "#F59E0B" : "#10B981" } as React.CSSProperties}>
          <div className="kpi-top"><span className="kpi-label">Sending</span><span className="kpi-icon"><Icon name="send" size={15} /></span></div>
          <span className="kpi-value" style={{ fontSize: 22 }}>{w.dry_run ? "Dry run" : "Live"}</span>
          <span className="kpi-hint">{w.dry_run ? "Messages are not really sent" : "Real WhatsApp messages"}</span>
        </div>
      </div>

      <div className="grid g-2">
        <motion.section className="card" variants={fadeUp} initial="hidden" animate="show">
          <div className="card-head"><h2><Icon name="globe" size={16} /> Environment</h2></div>
          <dl className="dl">
            <dt>Environment</dt><dd><span className={`badge ${d.environment === "production" ? "badge-completed" : "badge-in_progress"}`}>{d.environment}</span></dd>
            <dt>Database marker</dt><dd>{d.database.environment ?? "—"}</dd>
            <dt>Organization</dt><dd>{d.org_name}</dd>
            <dt>Timezone</dt><dd>{d.timezone}</dd>
            <dt>App URL</dt><dd>{d.app_url ? <a href={d.app_url} target="_blank" rel="noreferrer">{d.app_url}</a> : <span className="muted">PUBLIC_APP_URL not set</span>}</dd>
          </dl>
        </motion.section>

        <motion.section className="card" variants={fadeUp} initial="hidden" animate="show" custom={1}>
          <div className="card-head"><h2><Icon name="bell" size={16} /> Reminder workflow</h2><span className="sub">{String(d.workflow.scheduler)}</span></div>
          <ol className="timeline">
            {([
              ["Reminder 1", d.workflow.reminder_1_minutes, "purple", "bell"],
              ["Reminder 2", d.workflow.reminder_2_minutes, "purple", "bell"],
              ["Final reminder", d.workflow.reminder_3_minutes, "amber", "bell"],
              ["Escalation to the task creator", d.workflow.escalation_minutes, "orange", "zap"],
            ] as [string, number, string, string][]).map(([l, m, tone, icon]) => (
              <li key={l} className={`tl tl-${tone}`}><span className="tl-ico"><Icon name={icon} size={11} strokeWidth={2.6} /></span>
                <div className="tl-time">{mins(m)} after start</div><div className="tl-text"><b>{l}</b></div></li>
            ))}
          </ol>
          <p className="muted small" style={{ margin: "10px 0 0" }}>Counted from the {String(d.workflow.reference)}. Overdue is a separate rule: a pending task past its due time.</p>
        </motion.section>

        <motion.section className="card" variants={fadeUp} initial="hidden" animate="show" custom={2}>
          <div className="card-head"><h2><Icon name="whatsapp" size={16} /> WhatsApp</h2></div>
          <dl className="dl">
            <dt>Template mode</dt><dd className="mono">{String(w.template_mode)}</dd>
            <dt>Template language</dt><dd className="mono">{String(w.template_language)}</dd>
            <dt>Retries per message</dt><dd>{String(w.max_send_attempts)}</dd>
            <dt>"Done" replies</dt><dd><On v={w.done_replies} /></dd>
            <dt>Tasks by WhatsApp</dt><dd><On v={w.whatsapp_task_creation} /></dd>
            <dt>Group messages</dt><dd><On v={w.groups_enabled} /></dd>
            <dt>Dry run</dt><dd><On v={w.dry_run} /></dd>
          </dl>
        </motion.section>

        <motion.section className="card" variants={fadeUp} initial="hidden" animate="show" custom={3}>
          <div className="card-head"><h2><Icon name="layers" size={16} /> Message templates (Meta)</h2></div>
          <dl className="dl">{Object.entries(w.templates).map(([k, v]) => <Fragment key={k}><dt style={{ textTransform: "capitalize" }}>{k.replace(/_/g, " ")}</dt><dd className="mono small">{v}</dd></Fragment>)}</dl>
          <p className="muted small" style={{ margin: "12px 0 0" }}>Templates are used when someone hasn't messaged the business number in the last 24 hours. Each must be approved in WhatsApp Manager.</p>
        </motion.section>
      </div>
    </>
  );
}
