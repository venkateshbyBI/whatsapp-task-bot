import { FormEvent, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence } from "framer-motion";
import { api, Employee, LoginAccount, qs, ReportRow, Role } from "../api";
import { fmtDateTime, relative, ROLE_LABELS, TEAM_LABELS } from "../format";
import { Icon } from "../components/icons";
import { Avatar, Confirm, Drawer, Empty, ErrorBox, Kpi, Modal, PageHeader, RoleBadge, SkeletonRows, Tabs, useLoad, useToast } from "../components/ui";

const ROLES: (Role | "")[] = ["", "admin", "manager", "team_leader", "employee"];

export function Employees() {
  const [tab, setTab] = useState<"people" | "logins">(() => (new URLSearchParams(location.search).get("tab") === "logins" ? "logins" : "people"));
  const [adding, setAdding] = useState(0);
  return (
    <>
      <PageHeader title="Employees & permissions" eyebrow="Administration"
        subtitle="Role and 'Reports to' decide who can see and assign whose tasks. WhatsApp numbers receive the notifications."
        actions={tab === "people" ? <button className="btn btn-primary" onClick={() => setAdding((n) => n + 1)}><Icon name="plus" size={16} /> Add employee</button> : undefined} />
      <div style={{ marginBottom: 16 }}>
        <Tabs id="emptab" value={tab} onChange={setTab} items={[
          { value: "people", label: "People" },
          { value: "logins", label: "Login accounts" },
        ]} />
      </div>
      {tab === "people" ? <People adding={adding} /> : <LoginAccounts />}
    </>
  );
}

function People({ adding }: { adding: number }) {
  const [inactive, setInactive] = useState(false);
  const list = useLoad(() => api<Employee[]>(`/employees${qs({ include_inactive: inactive })}`), [inactive]);
  const stats = useLoad(() => api<{ rows: ReportRow[] }>("/reports?group=employee"), []);
  const [edit, setEdit] = useState<Employee | "new" | null>(null);
  const [login, setLogin] = useState<Employee | null>(null);
  const [view, setView] = useState<Employee | null>(null);
  const [role, setRole] = useState<Role | "">("");
  const [q, setQ] = useState("");
  const all = list.data ?? [];
  const rows = useMemo(() => all.filter((e) => (!role || e.role === role)
    && (!q.trim() || [e.name, e.email, e.designation, e.whatsapp_number].some((v) => v?.toLowerCase().includes(q.trim().toLowerCase())))), [all, role, q]);
  const byId = useMemo(() => new Map((stats.data?.rows ?? []).map((r) => [r.key, r])), [stats.data]);
  const withLogin = all.filter((e) => e.has_login).length;
  useEffect(() => { if (adding) setEdit("new"); }, [adding]);

  return (
    <>

      <div className="kpis">
        <Kpi label="People" value={list.data ? all.length : undefined} tone="blue" icon="people" index={0} loading={list.loading} />
        <Kpi label="With login" value={list.data ? withLogin : undefined} tone="green" icon="key" hint={list.data ? `${all.length - withLogin} without` : undefined} index={1} loading={list.loading} />
        <Kpi label="Admins & managers" value={list.data ? all.filter((e) => e.role === "admin" || e.role === "manager").length : undefined} tone="orange" icon="shield" index={2} loading={list.loading} />
        <Kpi label="Team leaders & users" value={list.data ? all.filter((e) => e.role === "team_leader" || e.role === "employee").length : undefined} tone="purple" icon="user" index={3} loading={list.loading} />
      </div>

      <div className="toolbar">
        <div className="input-icon search"><Icon name="search" size={16} />
          <input type="search" placeholder="Search name, email, designation or number…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search employees" /></div>
        <div className="row wrap" style={{ gap: 6 }}>
          {ROLES.map((r) => (
            <button key={r || "all"} className={`chip${role === r ? " on" : ""}`} onClick={() => setRole(r)}>
              {r ? ROLE_LABELS[r] : "All roles"} <span className="faint">{r ? all.filter((e) => e.role === r).length : all.length}</span>
            </button>
          ))}
        </div>
        <label className="check" style={{ marginLeft: "auto" }}><input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> Show deactivated</label>
      </div>

      <section className="card flush">
        {list.loading && !list.data ? <SkeletonRows rows={7} /> : list.error ? <div style={{ padding: 16 }}><ErrorBox error={list.error} onRetry={list.reload} /></div> :
          !rows.length ? <Empty title={all.length ? "Nobody matches" : "No employees"} icon="people" /> : (
            <>
              <div className="table-wrap responsive">
                <table className="table">
                  <thead><tr><th>Name</th><th>Role</th><th>Team</th><th>Reports to</th><th>WhatsApp</th><th>Login email</th><th>Login</th><th className="num">Open tasks</th><th>Status</th><th>Actions</th></tr></thead>
                  <tbody>
                    {rows.map((e) => (
                      <tr key={e.id} className="clickable" onClick={() => setView(e)} style={{ opacity: e.is_active ? 1 : .6 }}>
                        <td><div className="person"><Avatar name={e.name} size="sm" /><div className="person-meta"><b>{e.name}</b><span>{e.designation ?? ""}</span></div></div></td>
                        <td><RoleBadge r={e.role} /></td>
                        <td>{e.team ? TEAM_LABELS[e.team] : <span className="faint">—</span>}</td>
                        <td>{e.reports_to?.name ?? <span className="faint">Top level</span>}</td>
                        <td className="nowrap">+{e.whatsapp_number}</td>
                        <td>{e.email ?? <span className="faint">Not set</span>}</td>
                        <td>{e.has_login ? <span className="badge badge-completed">Active</span> : <span className="badge nb-skipped">None</span>}</td>
                        <td className="num">{byId.get(e.id)?.pending ?? 0}</td>
                        <td>{e.is_active ? "Active" : <span className="faint">Deactivated</span>}</td>
                        <td className="nowrap" onClick={(x) => x.stopPropagation()}>
                          <div className="row" style={{ gap: 6 }}>
                            <button className="btn btn-xs" onClick={() => setEdit(e)}><Icon name="edit" size={13} /> Edit</button>
                            <button className="btn btn-xs btn-ghost" disabled={!e.email || !e.is_active} title={e.email ? "" : "Add an email first"}
                              onClick={() => setLogin(e)}><Icon name="key" size={13} /> {e.has_login ? "Reset password" : "Create login"}</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="cards-list">
                {rows.map((e) => (
                  <div key={e.id} className="rcard" role="button" tabIndex={0} onClick={() => setView(e)}>
                    <div className="rcard-top"><div className="person"><Avatar name={e.name} size="sm" /><div className="person-meta"><b>{e.name}</b><span>{e.designation ?? ""}</span></div></div><RoleBadge r={e.role} /></div>
                    <div className="rcard-meta" style={{ marginTop: 8 }}>
                      <span><Icon name="whatsapp" size={12} /> +{e.whatsapp_number}</span>
                      <span><Icon name="key" size={12} /> {e.has_login ? "Login active" : "No login"}</span>
                    </div>
                    <div className="rcard-actions" onClick={(x) => x.stopPropagation()}>
                      <button className="btn btn-xs" onClick={() => setEdit(e)}>Edit</button>
                      <button className="btn btn-xs btn-ghost" disabled={!e.email || !e.is_active} onClick={() => setLogin(e)}>{e.has_login ? "Reset password" : "Create login"}</button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
      </section>

      <Drawer open={!!view} onClose={() => setView(null)} title={view ? <div className="person"><Avatar name={view.name} size="lg" /><div className="person-meta"><h2>{view.name}</h2><span>{view.designation ?? ROLE_LABELS[view.role]}</span><div style={{ marginTop: 6 }}><RoleBadge r={view.role} /></div></div></div> : ""}
        footer={view ? <>
          <button className="btn" onClick={() => { setEdit(view); setView(null); }}><Icon name="edit" size={15} /> Edit</button>
          <button className="btn" disabled={!view.email || !view.is_active} onClick={() => { setLogin(view); setView(null); }}><Icon name="key" size={15} /> {view.has_login ? "Reset password" : "Create login"}</button>
          <Link to={`/tasks${qs({ assignee_id: view.id })}`} className="btn btn-blue"><Icon name="tasks" size={15} /> Tasks</Link>
        </> : undefined}>
        {view && (() => {
          const r = byId.get(view.id);
          return (
            <>
              <div className="info-tiles">
                {([["Tasks", r?.total ?? 0], ["Pending", r?.pending ?? 0], ["Overdue", r?.overdue ?? 0], ["Completed", r?.completed ?? 0]] as [string, number][]).map(([k, v]) => (
                  <div key={k} className="info-tile"><div className="t">{k}</div><div className="v" style={{ fontSize: 22, color: k === "Overdue" && v ? "var(--red)" : undefined }}>{v}</div></div>
                ))}
              </div>
              <div className="info-tiles">
                <div className="info-tile"><div className="t">WhatsApp</div><div className="v">+{view.whatsapp_number}</div></div>
                <div className="info-tile"><div className="t">Login email</div><div className="v">{view.email ?? "Not set"}</div></div>
                <div className="info-tile"><div className="t">Reports to</div><div className="v">{view.reports_to?.name ?? "Top level"}</div></div>
                <div className="info-tile"><div className="t">Login</div><div className="v">{view.has_login ? "Active" : "Not created"}</div></div>
                <div className="info-tile"><div className="t">Can assign to others</div><div className="v">{view.can_assign ? "Yes" : "No"}</div></div>
                <div className="info-tile"><div className="t">Status</div><div className="v">{view.is_active ? "Active" : "Deactivated"}</div></div>
              </div>
              {r && r.completed > 0 && (
                <div>
                  <div className="row" style={{ justifyContent: "space-between" }}><span className="muted small">Completed on time</span><b>{Math.round((100 * r.completed_on_time) / r.completed)}%</b></div>
                  <div className="progress" style={{ marginTop: 6 }}><i style={{ width: `${(100 * r.completed_on_time) / r.completed}%` }} /></div>
                </div>
              )}
            </>
          );
        })()}
      </Drawer>

      <AnimatePresence>
        {edit && <EmployeeForm key="e" e={edit === "new" ? null : edit} all={list.data ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); }} />}
        {login && <LoginForm key="l" e={login} onClose={() => setLogin(null)} onSaved={() => { setLogin(null); list.reload(); }} />}
      </AnimatePresence>
    </>
  );
}

function EmployeeForm({ e, all, onClose, onSaved }: { e: Employee | null; all: Employee[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: e?.name ?? "", whatsapp_number: e?.whatsapp_number ?? "", email: e?.email ?? "",
    role: (e?.role ?? "employee") as Role, reports_to: e?.reports_to?.id ?? "", designation: e?.designation ?? "",
    team: (e?.team ?? "") as string, is_active: e?.is_active ?? true });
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
        body: { ...f, whatsapp_number: digits, email: f.email.trim() || null, reports_to: f.reports_to || null, designation: f.designation || null, team: f.team || null } });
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
        <div className="form-grid">
          <label className="field"><span>Full name *</span><input value={f.name} maxLength={80} autoFocus onChange={(x) => setF({ ...f, name: x.target.value })} /></label>
          <label className="field"><span>Designation</span><input value={f.designation} maxLength={80} onChange={(x) => setF({ ...f, designation: x.target.value })} placeholder="Account Manager" /></label>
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
          <label className="field"><span>Team</span>
            <select value={f.team} onChange={(x) => setF({ ...f, team: x.target.value })}>
              <option value="">No team</option>
              <option value="management">Management</option>
              <option value="sales">Sales Team</option>
              <option value="operations">Operations Team</option>
            </select>
            <span className="hint">Groups people on the Organization chart.</span></label>
        </div>
        <label className="field"><span>WhatsApp number *</span>
          <input value={f.whatsapp_number} inputMode="tel" onChange={(x) => setF({ ...f, whatsapp_number: x.target.value })} placeholder="919876543210" />
          <small className="hint">With country code, digits only. Notifications go to this number.</small></label>
        <label className="field"><span>Login email</span>
          <input type="email" value={f.email} onChange={(x) => setF({ ...f, email: x.target.value })} placeholder="name@foresightconsulting.in" />
          <small className="hint">Changing the email removes the current login link; create the login again afterwards.</small></label>
        <label className="check"><input type="checkbox" checked={f.is_active} onChange={(x) => setF({ ...f, is_active: x.target.checked })} /> Active (deactivated employees can't log in or get tasks)</label>
      </form>
    </Modal>
  );
}

/** Sets a temporary password. The password stays masked on screen and is never stored by the app; Copy puts it on the clipboard to share privately. */
function LoginForm({ e, onClose, onSaved }: { e: Employee; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generate = () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
    const a = new Uint32Array(12);
    crypto.getRandomValues(a);
    setPw(Array.from(a, (n) => chars[n % chars.length]).join("") + "@1");
    setCopied(false);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(pw); setCopied(true); toast("info", "Password copied. Paste it into a private message to " + e.name + "."); }
    catch { toast("error", "Couldn't copy. Your browser blocked clipboard access."); }
  };
  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    if (pw.length < 8) { setError("Use at least 8 characters."); return; }
    setBusy(true);
    try {
      await api(`/employees/${e.id}/login`, { method: "POST", body: { password: pw } });
      setPw("");
      toast("success", `Login ready for ${e.email}. Share the password privately; they can change it with "Forgot password".`);
      onSaved();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  const close = () => { setPw(""); onClose(); };
  return (
    <Modal title={e.has_login ? `Reset password · ${e.name}` : `Create login · ${e.name}`} onClose={close} footer={<>
      <button className="btn" onClick={close}>Back</button>
      <button className="btn btn-primary" form="login-form" disabled={busy || pw.length < 8}>{busy ? "Saving…" : "Save password"}</button></>}>
      <form id="login-form" className="form" onSubmit={save} noValidate>
        {error && <div className="alert alert-error">{error}</div>}
        <div className="person"><Avatar name={e.name} /><div className="person-meta"><span>Login email</span><b>{e.email}</b></div></div>
        <label className="field"><span>Temporary password</span>
          <div className="row">
            <input type="password" value={pw} onChange={(x) => { setPw(x.target.value); setCopied(false); }} autoComplete="new-password" style={{ flex: 1 }} placeholder="Type one or click Generate" />
            <button type="button" className="btn" onClick={generate}><Icon name="refresh" size={15} /> Generate</button>
            <button type="button" className="btn" onClick={copy} disabled={!pw}><Icon name={copied ? "check" : "copy"} size={15} /> {copied ? "Copied" : "Copy"}</button>
          </div>
          <small className="hint">At least 8 characters. The password is hidden and isn't saved in this app — copy it and send it to {e.name} privately (not in a group).</small></label>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ login accounts (Admin)
type LoginStatus = "active" | "change" | "none" | "inactive";
function loginStatus(a: LoginAccount): LoginStatus {
  if (!a.is_active) return "inactive";
  if (!a.has_login) return "none";
  return a.must_change_password ? "change" : "active";
}
const LS_LABEL: Record<LoginStatus, string> = { active: "Active", change: "Must change password", none: "No login", inactive: "Inactive" };
const LS_CLASS: Record<LoginStatus, string> = { active: "badge-completed", change: "badge-in_progress", none: "nb-skipped", inactive: "badge-cancelled" };

function resetCell(a: LoginAccount) {
  if (!a.last_password_reset_at && !a.last_reset_email_at) {
    return <span className="faint" title={a.login_created_at ? `Login created ${fmtDateTime(a.login_created_at)}` : undefined}>{a.has_login ? "Not since login was created" : "—"}</span>;
  }
  return (
    <div className="stack-tight">
      {a.last_password_reset_at && <span title="Temporary password issued or password changed">{fmtDateTime(a.last_password_reset_at)}</span>}
      {a.last_reset_email_at && <span className="faint">Reset link emailed {relative(a.last_reset_email_at)}</span>}
    </div>
  );
}

function LoginAccounts() {
  const list = useLoad(() => api<{ rows: LoginAccount[]; auth_available: boolean }>("/employees/credentials"), []);
  const toast = useToast();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<LoginStatus | "">("");
  const [temp, setTemp] = useState<LoginAccount | null>(null);
  const [mail, setMail] = useState<LoginAccount | null>(null);
  const rows = (list.data?.rows ?? []).filter((a) => (!status || loginStatus(a) === status)
    && (!q.trim() || [a.name, a.email, a.role_label].some((v) => v?.toLowerCase().includes(q.trim().toLowerCase()))));
  const all = list.data?.rows ?? [];
  const count = (s: LoginStatus) => all.filter((a) => loginStatus(a) === s).length;

  const sendMail = async (a: LoginAccount) => {
    try {
      await api(`/employees/${a.id}/reset-email`, { method: "POST" });
      toast("success", `Reset link sent to ${a.email}.`);
      list.reload();
    } catch (e) { toast("error", (e as Error).message); }
    setMail(null);
  };

  const actions = (a: LoginAccount) => (
    <div className="row" style={{ gap: 6 }}>
      <button className="btn btn-xs" disabled={!a.email || !a.is_active} title={!a.email ? "Add an email first" : ""} onClick={() => setTemp(a)}>
        <Icon name="key" size={13} /> {a.has_login ? "Temporary password" : "Create login"}</button>
      <button className="btn btn-xs btn-ghost" disabled={!a.has_login || !a.is_active} onClick={() => setMail(a)}><Icon name="mail" size={13} /> Email reset link</button>
    </div>
  );

  return (
    <>
      <div className="alert alert-info" style={{ marginBottom: 16 }}><Icon name="lock" size={15} /><span className="alert-text">Passwords are never stored or shown in readable form, not even to Admins. To give someone access, create a <b>temporary password</b> (shown to you once; they must change it when they sign in) or email them a <b>reset link</b>.</span></div>
      {list.data && !list.data.auth_available && <div className="alert alert-warn" style={{ marginBottom: 16 }}>Couldn't reach Supabase Auth, so login dates are missing. Try Refresh in a minute.</div>}
      <div className="kpis">
        <Kpi label="Active logins" value={list.data ? count("active") : undefined} tone="green" icon="check" index={0} loading={list.loading} />
        <Kpi label="Must change password" value={list.data ? count("change") : undefined} tone="amber" icon="key" index={1} loading={list.loading} />
        <Kpi label="No login yet" value={list.data ? count("none") : undefined} tone="slate" icon="user" index={2} loading={list.loading} />
        <Kpi label="Inactive" value={list.data ? count("inactive") : undefined} tone="red" icon="ban" index={3} loading={list.loading} />
      </div>
      <div className="toolbar">
        <div className="input-icon search"><Icon name="search" size={16} />
          <input type="search" placeholder="Search name, email or role…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search logins" /></div>
        <select value={status} onChange={(e) => setStatus(e.target.value as LoginStatus | "")} aria-label="Account status">
          <option value="">All accounts</option>{(Object.keys(LS_LABEL) as LoginStatus[]).map((s) => <option key={s} value={s}>{LS_LABEL[s]}</option>)}</select>
        <button className="btn btn-sm" style={{ marginLeft: "auto" }} onClick={list.reload}><Icon name="refresh" size={14} /> Refresh</button>
      </div>
      <section className="card flush">
        {list.loading && !list.data ? <SkeletonRows rows={6} /> : list.error ? <div style={{ padding: 16 }}><ErrorBox error={list.error} onRetry={list.reload} /></div> :
          !rows.length ? <Empty title="Nobody matches" icon="people" /> : (
            <>
              <div className="table-wrap responsive">
                <table className="table">
                  <thead><tr><th>Employee</th><th>Email / login ID</th><th>Role</th><th>Account status</th><th>Last login</th><th>Last password reset</th><th>Account actions</th></tr></thead>
                  <tbody>
                    {rows.map((a) => (
                      <tr key={a.id} style={{ opacity: a.is_active ? 1 : .65 }}>
                        <td><div className="person"><Avatar name={a.name} size="sm" /><div className="person-meta"><b>{a.name}</b>{a.designation && <span>{a.designation}</span>}</div></div></td>
                        <td>{a.email ?? <span className="faint">Not set</span>}</td>
                        <td><RoleBadge r={a.role} /></td>
                        <td><span className={`badge ${LS_CLASS[loginStatus(a)]}`}>{LS_LABEL[loginStatus(a)]}</span></td>
                        <td className="nowrap small">{a.last_sign_in_at ? <span title={fmtDateTime(a.last_sign_in_at)}>{relative(a.last_sign_in_at)}</span> : <span className="faint">{a.has_login ? "Never" : "—"}</span>}</td>
                        <td className="nowrap small">{resetCell(a)}</td>
                        <td className="nowrap">{actions(a)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="cards-list">
                {rows.map((a) => (
                  <div key={a.id} className="rcard">
                    <div className="rcard-top"><div className="person"><Avatar name={a.name} size="sm" /><div className="person-meta"><b>{a.name}</b><span>{a.role_label}</span></div></div>
                      <span className={`badge ${LS_CLASS[loginStatus(a)]}`}>{LS_LABEL[loginStatus(a)]}</span></div>
                    <div className="rcard-meta" style={{ marginTop: 8 }}>
                      <span><Icon name="mail" size={12} /> {a.email ?? "No email"}</span>
                      <span><Icon name="clock" size={12} /> Last login {a.last_sign_in_at ? relative(a.last_sign_in_at) : "never"}</span>
                      <span><Icon name="key" size={12} /> Password reset {a.last_password_reset_at ? fmtDateTime(a.last_password_reset_at) : "not yet"}</span>
                    </div>
                    <div className="rcard-actions">{actions(a)}</div>
                  </div>
                ))}
              </div>
            </>
          )}
      </section>
      <AnimatePresence>
        {temp && <TempPassword key="t" a={temp} onClose={() => { setTemp(null); list.reload(); }} />}
        {mail && <Confirm key="m" title="Email a reset link?" confirmLabel="Send link" onClose={() => setMail(null)} onConfirm={() => sendMail(mail)}
          message={<>Supabase will email <b>{mail.email}</b> a secure link to choose a new password. Their current password keeps working until they use it.
            <br /><span className="faint small">Needs working email (custom SMTP) in Supabase; otherwise use a temporary password.</span></>} />}
      </AnimatePresence>
    </>
  );
}

function TempPassword({ a, onClose }: { a: LoginAccount; onClose: () => void }) {
  const toast = useToast();
  const [pw, setPw] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const create = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api<{ temporary_password: string }>(`/employees/${a.id}/temporary-password`, { method: "POST" });
      setPw(r.temporary_password);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const copy = async () => {
    if (!pw) return;
    try { await navigator.clipboard.writeText(pw); setCopied(true); toast("success", "Copied. Share it privately."); }
    catch { toast("error", "Couldn't copy. Select the text and copy it manually."); }
  };
  const close = () => { setPw(null); onClose(); };
  return (
    <Modal title={`${a.has_login ? "Temporary password" : "Create login"} · ${a.name}`} onClose={close} footer={pw
      ? <button className="btn btn-primary" onClick={close}>I've shared it, close</button>
      : <><button className="btn" onClick={close}>Back</button><button className="btn btn-primary" disabled={busy} onClick={() => void create()}>{busy ? "Creating…" : "Create temporary password"}</button></>}>
      <div className="form">
        {error && <div className="alert alert-error">{error}</div>}
        {!pw ? <>
          <p style={{ margin: 0 }}>This sets a new random password for <b>{a.email}</b>{a.has_login ? " and replaces their current one" : " and creates their login"}.</p>
          <ul className="muted small" style={{ margin: 0, paddingLeft: 18 }}>
            <li>It is shown to you <b>only once</b> and never stored in readable form.</li>
            <li>{a.name} must choose their own password right after signing in.</li>
            <li>Share it privately (in person or a direct message), never in a group.</li>
          </ul>
        </> : <>
          <div className="alert alert-success"><Icon name="check" size={15} /><span className="alert-text">Done. Give {a.name} this temporary password:</span></div>
          <div className="secret-box"><code>{pw}</code><button className="btn btn-sm" onClick={() => void copy()}><Icon name={copied ? "check" : "copy"} size={14} /> {copied ? "Copied" : "Copy"}</button></div>
          <p className="muted small" style={{ margin: 0 }}>Login: <b>{a.email}</b>. After you close this window the password can't be shown again; create a new one if it's lost.</p>
        </>}
      </div>
    </Modal>
  );
}
