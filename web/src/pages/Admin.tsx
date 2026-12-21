import { FormEvent, Fragment, useState } from "react";
import { Link } from "react-router-dom";
import { api, Client, Employee, qs, ReportRow, Role } from "../api";
import { useMe } from "../auth";
import { ROLE_LABELS } from "../format";
import { Empty, ErrorBox, Modal, PageHeader, Spinner, useLoad, useToast } from "../components/ui";

// ================================================================ clients
export function Clients() {
  const [inactive, setInactive] = useState(false);
  const list = useLoad(() => api<Client[]>(`/clients${qs({ include_inactive: inactive })}`), [inactive]);
  const [edit, setEdit] = useState<Client | "new" | null>(null);
  return (
    <>
      <PageHeader title="Clients" subtitle="Every task belongs to a client. Deactivated clients can't get new tasks but keep their history."
        actions={<button className="btn btn-accent" onClick={() => setEdit("new")}>+ Add client</button>} />
      <div className="filters"><label className="check"><input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> Show deactivated clients</label></div>
      <section className="card card-flush">
        {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> :
          !list.data?.length ? <Empty title="No clients yet"><button className="btn btn-accent" onClick={() => setEdit("new")}>Add the first client</button></Empty> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Client</th><th>Contact person</th><th>Email</th><th>Phone</th><th className="num">Open tasks</th><th className="num">All tasks</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>
                  {list.data.map((c) => (
                    <tr key={c.id}>
                      <td><strong>{c.name}</strong>{c.notes && <div className="muted small">{c.notes}</div>}</td>
                      <td>{c.contact_person ?? "—"}</td><td>{c.contact_email ?? "—"}</td><td>{c.contact_phone ?? "—"}</td>
                      <td className="num">{c.open_tasks}</td><td className="num">{c.total_tasks}</td>
                      <td>{c.is_active ? <span className="badge badge-completed">Active</span> : <span className="badge badge-cancelled">Deactivated</span>}</td>
                      <td className="nowrap">
                        <Link className="btn btn-xs btn-ghost" to={`/tasks${qs({ client_id: c.id })}`}>Tasks</Link>
                        <button className="btn btn-xs" onClick={() => setEdit(c)}>Edit</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>
      {edit && <ClientForm c={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); }} />}
    </>
  );
}

function ClientForm({ c, onClose, onSaved }: { c: Client | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: c?.name ?? "", contact_person: c?.contact_person ?? "", contact_email: c?.contact_email ?? "",
    contact_phone: c?.contact_phone ?? "", notes: c?.notes ?? "", is_active: c?.is_active ?? true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) { setError("Enter the client name."); return; }
    if (f.contact_email && !/^\S+@\S+\.\S+$/.test(f.contact_email)) { setError("Enter a valid contact email or leave it empty."); return; }
    setBusy(true);
    try {
      await api(c ? `/clients/${c.id}` : "/clients", { method: c ? "PUT" : "POST", body: f });
      toast("success", c ? "Client updated." : "Client added.");
      onSaved();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title={c ? `Edit ${c.name}` : "Add client"} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Back</button>
      <button className="btn btn-primary" form="client-form" disabled={busy}>{busy ? "Saving…" : "Save"}</button></>}>
      <form id="client-form" className="form" onSubmit={save} noValidate>
        {error && <div className="alert alert-error">{error}</div>}
        <label className="field"><span>Client name *</span><input value={f.name} maxLength={120} autoFocus onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="field"><span>Contact person</span><input value={f.contact_person} maxLength={120} onChange={(e) => setF({ ...f, contact_person: e.target.value })} /></label>
        <div className="row">
          <label className="field"><span>Contact email</span><input type="email" value={f.contact_email} onChange={(e) => setF({ ...f, contact_email: e.target.value })} /></label>
          <label className="field"><span>Contact phone</span><input value={f.contact_phone} maxLength={40} onChange={(e) => setF({ ...f, contact_phone: e.target.value })} /></label>
        </div>
        <label className="field"><span>Notes</span><textarea rows={3} maxLength={2000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Active (can receive new tasks)</label>
      </form>
    </Modal>
  );
}

// ================================================================ employees (Admin)
export function Employees() {
  const [inactive, setInactive] = useState(false);
  const list = useLoad(() => api<Employee[]>(`/employees${qs({ include_inactive: inactive })}`), [inactive]);
  const [edit, setEdit] = useState<Employee | "new" | null>(null);
  const [login, setLogin] = useState<Employee | null>(null);
  return (
    <>
      <PageHeader title="Employees & permissions"
        subtitle="Role and 'Reports to' decide who can see and assign whose tasks. WhatsApp numbers receive the notifications."
        actions={<button className="btn btn-accent" onClick={() => setEdit("new")}>+ Add employee</button>} />
      <div className="filters"><label className="check"><input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> Show deactivated employees</label></div>
      <section className="card card-flush">
        {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> :
          !list.data?.length ? <Empty title="No employees" /> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Name</th><th>Role</th><th>Reports to</th><th>WhatsApp</th><th>Login email</th><th>Login</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>
                  {list.data.map((e) => (
                    <tr key={e.id}>
                      <td><strong>{e.name}</strong>{e.designation && <div className="muted small">{e.designation}</div>}</td>
                      <td><span className={`badge role-${e.role}`}>{ROLE_LABELS[e.role]}</span></td>
                      <td>{e.reports_to?.name ?? "—"}</td>
                      <td className="nowrap">+{e.whatsapp_number}</td>
                      <td>{e.email ?? <span className="muted">Not set</span>}</td>
                      <td>{e.has_login ? <span className="badge badge-completed">Active</span> : <span className="muted">None</span>}</td>
                      <td>{e.is_active ? "Active" : <span className="muted">Deactivated</span>}</td>
                      <td className="nowrap">
                        <button className="btn btn-xs" onClick={() => setEdit(e)}>Edit</button>
                        <button className="btn btn-xs btn-ghost" disabled={!e.email || !e.is_active} title={e.email ? "" : "Add an email first"}
                          onClick={() => setLogin(e)}>{e.has_login ? "Reset password" : "Create login"}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>
      {edit && <EmployeeForm e={edit === "new" ? null : edit} all={list.data ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); }} />}
      {login && <LoginForm e={login} onClose={() => setLogin(null)} onSaved={() => { setLogin(null); list.reload(); }} />}
    </>
  );
}

function EmployeeForm({ e, all, onClose, onSaved }: { e: Employee | null; all: Employee[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: e?.name ?? "", whatsapp_number: e?.whatsapp_number ?? "", email: e?.email ?? "",
    role: (e?.role ?? "employee") as Role, reports_to: e?.reports_to?.id ?? "", designation: e?.designation ?? "", is_active: e?.is_active ?? true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    const digits = f.whatsapp_number.replace(/\D/g, "");
    if (!f.name.trim()) { setError("Enter the name."); return; }
    if (digits.length !== 10 && (digits.length < 11 || digits.length > 15)) { setError("Enter the WhatsApp number with country code, e.g. 919876543210 (10 digits are taken as India)."); return; }
    if (f.email && !/^\S+@\S+\.\S+$/.test(f.email)) { setError("Enter a valid email address."); return; }
    setBusy(true);
    try {
      await api(e ? `/employees/${e.id}` : "/employees", { method: e ? "PUT" : "POST",
        body: { ...f, whatsapp_number: digits, email: f.email.trim() || null, reports_to: f.reports_to || null, designation: f.designation || null } });
      toast("success", e ? "Employee updated." : "Employee added. Create a login so they can sign in.");
      onSaved();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  const bosses = all.filter((x) => x.id !== e?.id && x.is_active && x.role !== "employee");
  return (
    <Modal title={e ? `Edit ${e.name}` : "Add employee"} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Back</button>
      <button className="btn btn-primary" form="emp-form" disabled={busy}>{busy ? "Saving…" : "Save"}</button></>}>
      <form id="emp-form" className="form" onSubmit={save} noValidate>
        {error && <div className="alert alert-error">{error}</div>}
        <div className="row">
          <label className="field"><span>Full name *</span><input value={f.name} maxLength={80} autoFocus onChange={(x) => setF({ ...f, name: x.target.value })} /></label>
          <label className="field"><span>Designation</span><input value={f.designation} maxLength={80} onChange={(x) => setF({ ...f, designation: x.target.value })} placeholder="Account Manager" /></label>
        </div>
        <div className="row">
          <label className="field"><span>Role *</span>
            <select value={f.role} onChange={(x) => setF({ ...f, role: x.target.value as Role })}>
              <option value="employee">User</option><option value="team_leader">Team Leader</option>
              <option value="manager">Manager</option><option value="admin">Admin</option>
            </select></label>
          <label className="field"><span>Reports to</span>
            <select value={f.reports_to} onChange={(x) => setF({ ...f, reports_to: x.target.value })}>
              <option value="">Nobody (top level)</option>
              {bosses.map((b) => <option key={b.id} value={b.id}>{b.name} · {ROLE_LABELS[b.role]}</option>)}
            </select></label>
        </div>
        <label className="field"><span>WhatsApp number *</span>
          <input value={f.whatsapp_number} inputMode="tel" onChange={(x) => setF({ ...f, whatsapp_number: x.target.value })} placeholder="919876543210" />
          <small className="muted">With country code, digits only. Notifications go to this number.</small></label>
        <label className="field"><span>Login email</span>
          <input type="email" value={f.email} onChange={(x) => setF({ ...f, email: x.target.value })} placeholder="name@foresightconsulting.in" />
          <small className="muted">Changing the email removes the current login link; create the login again afterwards.</small></label>
        <label className="check"><input type="checkbox" checked={f.is_active} onChange={(x) => setF({ ...f, is_active: x.target.checked })} /> Active (deactivated employees can't log in or get tasks)</label>
      </form>
    </Modal>
  );
}

function LoginForm({ e, onClose, onSaved }: { e: Employee; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generate = () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
    const a = new Uint32Array(12);
    crypto.getRandomValues(a);
    setPw(Array.from(a, (n) => chars[n % chars.length]).join("") + "@1");
  };
  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    if (pw.length < 8) { setError("Use at least 8 characters."); return; }
    setBusy(true);
    try {
      await api(`/employees/${e.id}/login`, { method: "POST", body: { password: pw } });
      toast("success", `Login ready for ${e.email}. Share the password privately; they can change it with "Forgot password".`);
      onSaved();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title={e.has_login ? `Reset password · ${e.name}` : `Create login · ${e.name}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Back</button>
      <button className="btn btn-primary" form="login-form" disabled={busy}>{busy ? "Saving…" : "Save password"}</button></>}>
      <form id="login-form" className="form" onSubmit={save} noValidate>
        {error && <div className="alert alert-error">{error}</div>}
        <p>Login email: <strong>{e.email}</strong></p>
        <label className="field"><span>Temporary password</span>
          <div className="row"><input value={pw} onChange={(x) => setPw(x.target.value)} autoComplete="new-password" />
            <button type="button" className="btn" onClick={generate}>Generate</button></div>
          <small className="muted">At least 8 characters. Send it to {e.name} privately (not in a group).</small></label>
      </form>
    </Modal>
  );
}

// ================================================================ team (Admin / Manager / TL)
export function Team() {
  const me = useMe();
  const people = useLoad(() => api<Employee[]>("/employees"), []);
  const stats = useLoad(() => api<{ rows: ReportRow[] }>("/reports?group=employee"), []);
  if (people.loading || stats.loading) return <Spinner />;
  if (people.error || stats.error) return <ErrorBox error={(people.error || stats.error)!} />;
  const byId = new Map(stats.data!.rows.map((r) => [r.key, r]));
  const list = people.data!;
  const children = (id: string | null) => list.filter((p) => (p.reports_to?.id ?? null) === id || (id === null && p.reports_to && !list.some((x) => x.id === p.reports_to!.id)));
  const roots = me.role === "admin" ? children(null) : list.filter((p) => p.id === me.id);

  const Node = ({ p, depth }: { p: Employee; depth: number }) => {
    const r = byId.get(p.id);
    const kids = list.filter((x) => x.reports_to?.id === p.id);
    return (
      <>
        <tr>
          <td style={{ paddingLeft: 12 + depth * 22 }}>{depth > 0 && <span className="tree">└</span>}<strong>{p.name}</strong>
            <span className="muted small"> · {ROLE_LABELS[p.role]}{p.designation ? `, ${p.designation}` : ""}</span></td>
          <td className="num">{r?.total ?? 0}</td><td className="num">{r?.not_started ?? 0}</td><td className="num">{r?.in_progress ?? 0}</td>
          <td className={`num${r?.overdue ? " text-red" : ""}`}>{r?.overdue ?? 0}</td><td className="num">{r?.completed ?? 0}</td>
          <td className="num">{r?.completed ? `${Math.round((100 * r.completed_on_time) / r.completed)}%` : "—"}</td>
          <td className="num">{r?.reminders_sent ?? 0}</td><td className="num">{r?.escalations_sent ?? 0}</td>
          <td><Link className="btn btn-xs btn-ghost" to={`/tasks${qs({ assignee_id: p.id })}`}>Tasks</Link></td>
        </tr>
        {kids.map((k) => <Node key={k.id} p={k} depth={depth + 1} />)}
      </>
    );
  };

  return (
    <>
      <PageHeader title={me.role === "admin" ? "Organization" : "My team"}
        subtitle="Reporting structure with each person's own tasks (all time)."
        actions={me.permissions.manage_employees ? <Link to="/employees" className="btn">Manage employees</Link> : undefined} />
      <section className="card card-flush">
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Person</th><th className="num">Tasks</th><th className="num">Not started</th><th className="num">In progress</th>
              <th className="num">Overdue</th><th className="num">Completed</th><th className="num">On time</th><th className="num">Reminders</th><th className="num">Escalations</th><th /></tr></thead>
            <tbody>{roots.map((p) => <Node key={p.id} p={p} depth={0} />)}</tbody>
          </table>
        </div>
      </section>
    </>
  );
}

// ================================================================ settings (Admin, read-only)
interface SettingsData {
  environment: string; timezone: string; org_name: string; app_url: string; database: Record<string, string>;
  workflow: Record<string, string | number>; whatsapp: Record<string, unknown> & { templates: Record<string, string> };
}

export function Settings() {
  const s = useLoad(() => api<SettingsData>("/settings"), []);
  if (s.loading) return <Spinner />;
  if (s.error) return <ErrorBox error={s.error} />;
  const d = s.data!;
  const w = d.whatsapp;
  const yes = (v: unknown) => (v ? "On" : "Off");
  return (
    <>
      <PageHeader title="System settings" subtitle="Read-only. These come from the server's environment variables (Railway → Variables) and change on redeploy." />
      <div className="grid-2">
        <section className="card"><h2>Environment</h2>
          <dl className="dl">
            <dt>Environment</dt><dd><span className={`badge ${d.environment === "production" ? "badge-completed" : "badge-in_progress"}`}>{d.environment}</span></dd>
            <dt>Database marker</dt><dd>{d.database.environment ?? "—"}</dd>
            <dt>Organization</dt><dd>{d.org_name}</dd>
            <dt>Timezone</dt><dd>{d.timezone}</dd>
            <dt>App URL</dt><dd>{d.app_url || <span className="muted">PUBLIC_APP_URL not set</span>}</dd>
          </dl></section>
        <section className="card"><h2>Reminder workflow</h2>
          <dl className="dl">
            <dt>Reminder 1</dt><dd>{d.workflow.reminder_1_minutes} min after start</dd>
            <dt>Reminder 2</dt><dd>{d.workflow.reminder_2_minutes} min after start</dd>
            <dt>Final reminder</dt><dd>{d.workflow.reminder_3_minutes} min after start</dd>
            <dt>Escalation</dt><dd>{d.workflow.escalation_minutes} min after start, to the task creator</dd>
            <dt>Counted from</dt><dd>{d.workflow.reference}</dd>
            <dt>Scheduler</dt><dd>{d.workflow.scheduler}</dd>
            <dt>Overdue</dt><dd>Separate rule: a pending task past its due time</dd>
          </dl></section>
        <section className="card"><h2>WhatsApp</h2>
          <dl className="dl">
            <dt>Template mode</dt><dd>{String(w.template_mode)}</dd>
            <dt>Template language</dt><dd>{String(w.template_language)}</dd>
            <dt>Retries per message</dt><dd>{String(w.max_send_attempts)}</dd>
            <dt>"Done" replies on WhatsApp</dt><dd>{yes(w.done_replies)}</dd>
            <dt>Create tasks by WhatsApp message</dt><dd>{yes(w.whatsapp_task_creation)}</dd>
            <dt>Dry run (no real sends)</dt><dd>{yes(w.dry_run)}</dd>
          </dl></section>
        <section className="card"><h2>Message templates (Meta)</h2>
          <dl className="dl">{Object.entries(w.templates).map(([k, v]) => <Fragment key={k}><dt>{k.replace("_", " ")}</dt><dd className="mono">{v}</dd></Fragment>)}</dl>
          <p className="muted small">Templates are used when someone hasn't messaged the business number in the last 24 hours. Each must be approved in WhatsApp Manager.</p>
        </section>
      </div>
    </>
  );
}
