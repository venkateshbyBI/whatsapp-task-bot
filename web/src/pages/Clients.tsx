import { FormEvent, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence } from "framer-motion";
import { api, Client, qs, TaskRow } from "../api";
import { relative } from "../format";
import { Icon } from "../components/icons";
import { Avatar, Drawer, Empty, ErrorBox, Kpi, Modal, PageHeader, PriorityBadge, SkeletonRows, StatusBadge, Tabs, useLoad, useToast } from "../components/ui";

type Show = "active" | "all" | "inactive";

export function Clients() {
  const list = useLoad(() => api<Client[]>(`/clients${qs({ include_inactive: true })}`), []);
  const [edit, setEdit] = useState<Client | "new" | null>(null);
  const [view, setView] = useState<Client | null>(null);
  const [show, setShow] = useState<Show>("active");
  const [q, setQ] = useState("");
  const all = list.data ?? [];
  const rows = useMemo(() => all.filter((c) => (show === "all" || (show === "active") === c.is_active)
    && (!q.trim() || [c.name, c.contact_person, c.contact_email, c.contact_phone].some((v) => v?.toLowerCase().includes(q.trim().toLowerCase())))), [all, show, q]);
  const active = all.filter((c) => c.is_active).length;
  const open = all.reduce((a, c) => a + (c.open_tasks ?? 0), 0);
  const total = all.reduce((a, c) => a + (c.total_tasks ?? 0), 0);

  return (
    <>
      <PageHeader title="Clients" eyebrow="Administration"
        subtitle="Every task belongs to a client. Deactivated clients can't get new tasks but keep their history."
        actions={<button className="btn btn-primary" onClick={() => setEdit("new")}><Icon name="plus" size={16} /> Add client</button>} />

      <div className="kpis">
        <Kpi label="Clients" value={list.data ? all.length : undefined} tone="blue" icon="clients" index={0} loading={list.loading} />
        <Kpi label="Active" value={list.data ? active : undefined} tone="green" icon="check" hint={list.data ? `${all.length - active} deactivated` : undefined} index={1} loading={list.loading} />
        <Kpi label="Open tasks" value={list.data ? open : undefined} tone="amber" icon="clock" index={2} loading={list.loading} />
        <Kpi label="All tasks" value={list.data ? total : undefined} tone="purple" icon="layers" index={3} loading={list.loading} />
      </div>

      <div className="toolbar">
        <div className="input-icon search"><Icon name="search" size={16} />
          <input type="search" placeholder="Search name, contact, email or phone…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search clients" /></div>
        <Tabs id="cshow" value={show} onChange={setShow} items={[
          { value: "active", label: "Active", count: list.data ? active : undefined },
          { value: "inactive", label: "Deactivated", count: list.data ? all.length - active : undefined },
          { value: "all", label: "All", count: list.data ? all.length : undefined },
        ]} />
      </div>

      <section className="card flush">
        {list.loading && !list.data ? <SkeletonRows rows={6} /> : list.error ? <div style={{ padding: 16 }}><ErrorBox error={list.error} onRetry={list.reload} /></div> :
          !all.length ? <Empty title="No clients yet" icon="clients"><button className="btn btn-primary" onClick={() => setEdit("new")}>Add the first client</button></Empty> :
          !rows.length ? <Empty title="No clients match" icon="search">Try another search or filter.</Empty> : (
            <>
              <div className="table-wrap responsive">
                <table className="table">
                  <thead><tr><th>Client</th><th>Contact person</th><th>Email</th><th>Phone</th><th className="num">Open tasks</th><th className="num">All tasks</th><th>Status</th><th>Actions</th></tr></thead>
                  <tbody>
                    {rows.map((c) => (
                      <tr key={c.id} className="clickable" onClick={() => setView(c)}>
                        <td><div className="person"><span className="avatar blue sm">{c.name.slice(0, 1).toUpperCase()}</span><div className="person-meta"><b>{c.name}</b>{c.notes && <span>{c.notes.length > 60 ? `${c.notes.slice(0, 60)}…` : c.notes}</span>}</div></div></td>
                        <td>{c.contact_person ?? "—"}</td><td>{c.contact_email ?? "—"}</td><td className="nowrap">{c.contact_phone ?? "—"}</td>
                        <td className="num">{c.open_tasks ?? 0}</td><td className="num">{c.total_tasks ?? 0}</td>
                        <td>{c.is_active ? <span className="badge badge-completed">Active</span> : <span className="badge nb-skipped">Deactivated</span>}</td>
                        <td className="nowrap" onClick={(e) => e.stopPropagation()}>
                          <div className="row" style={{ gap: 6 }}>
                            <Link className="btn btn-xs btn-ghost" to={`/tasks${qs({ client_id: c.id })}`}>Tasks</Link>
                            <button className="btn btn-xs" onClick={() => setEdit(c)}><Icon name="edit" size={13} /> Edit</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="cards-list">
                {rows.map((c) => (
                  <div key={c.id} className="rcard" role="button" tabIndex={0} onClick={() => setView(c)}>
                    <div className="rcard-top"><b>{c.name}</b>{c.is_active ? <span className="badge badge-completed">Active</span> : <span className="badge nb-skipped">Deactivated</span>}</div>
                    <div className="rcard-meta" style={{ marginTop: 6 }}>
                      {c.contact_person && <span><Icon name="user" size={12} /> {c.contact_person}</span>}
                      <span>{c.open_tasks ?? 0} open · {c.total_tasks ?? 0} total</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
      </section>

      <ClientDrawer c={view} onClose={() => setView(null)} onEdit={(c) => { setView(null); setEdit(c); }} />
      <AnimatePresence>
        {edit && <ClientForm key="f" c={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); }} />}
      </AnimatePresence>
    </>
  );
}

function ClientDrawer({ c, onClose, onEdit }: { c: Client | null; onClose: () => void; onEdit: (c: Client) => void }) {
  const tasks = useLoad(() => c ? api<{ total: number; rows: TaskRow[] }>(`/tasks${qs({ client_id: c.id, sort: "created_desc", limit: 6 })}`) : Promise.resolve(null), [c?.id]);
  return (
    <Drawer open={!!c} onClose={onClose} title={c?.name ?? ""} subtitle={c ? (c.is_active ? "Active client" : "Deactivated") : undefined}
      footer={c ? <>
        <button className="btn" onClick={() => onEdit(c)}><Icon name="edit" size={15} /> Edit</button>
        <Link to={`/tasks${qs({ client_id: c.id })}`} className="btn btn-blue"><Icon name="tasks" size={15} /> All tasks</Link>
      </> : undefined}>
      {c && (
        <>
          <div className="info-tiles">
            <div className="info-tile"><div className="t">Open tasks</div><div className="v" style={{ fontSize: 22 }}>{c.open_tasks ?? 0}</div></div>
            <div className="info-tile"><div className="t">All tasks</div><div className="v" style={{ fontSize: 22 }}>{c.total_tasks ?? 0}</div></div>
          </div>
          <div className="stack" style={{ gap: 12 }}>
            <div className="person"><Avatar name={c.contact_person ?? c.name} tone="blue" /><div className="person-meta"><span>Contact person</span><b>{c.contact_person ?? "Not set"}</b></div></div>
            <div className="info-tiles">
              <div className="info-tile"><div className="t">Email</div><div className="v">{c.contact_email ? <a href={`mailto:${c.contact_email}`}>{c.contact_email}</a> : "—"}</div></div>
              <div className="info-tile"><div className="t">Phone</div><div className="v">{c.contact_phone ? <a href={`tel:${c.contact_phone}`}>{c.contact_phone}</a> : "—"}</div></div>
            </div>
          </div>
          {c.notes && <div><h3 style={{ marginTop: 0 }}>Notes</h3><p className="pre" style={{ color: "var(--text-2)" }}>{c.notes}</p></div>}
          <div>
            <h3 style={{ marginTop: 0 }}>Latest tasks</h3>
            {tasks.error ? <ErrorBox error={tasks.error} /> : !tasks.data ? <SkeletonRows rows={3} /> : !tasks.data.rows.length ? <p className="faint">No tasks yet.</p> : (
              <ul className="mini-list">
                {tasks.data.rows.map((t) => (
                  <li key={t.id}><Link to={`/tasks/${t.id}`} className="mini-row">
                    <div className="mini-main"><div className="mini-title"><span className="ref">{t.short_ref}</span><strong>{t.title}</strong></div>
                      <div className="muted small">{t.assigned_to.name} · {relative(t.created_at)}</div></div>
                    <div className="mini-side"><StatusBadge s={t.display_status} /><PriorityBadge p={t.priority} /></div>
                  </Link></li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </Drawer>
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
      <button className="btn btn-primary" form="client-form" disabled={busy}>{busy ? "Saving…" : "Save client"}</button></>}>
      <form id="client-form" className="form" onSubmit={save} noValidate>
        {error && <div className="alert alert-error">{error}</div>}
        <label className="field"><span>Client name *</span><input value={f.name} maxLength={120} autoFocus onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="field"><span>Contact person</span><input value={f.contact_person} maxLength={120} onChange={(e) => setF({ ...f, contact_person: e.target.value })} /></label>
        <div className="form-grid">
          <label className="field"><span>Contact email</span><input type="email" value={f.contact_email} onChange={(e) => setF({ ...f, contact_email: e.target.value })} /></label>
          <label className="field"><span>Contact phone</span><input value={f.contact_phone} maxLength={40} inputMode="tel" onChange={(e) => setF({ ...f, contact_phone: e.target.value })} /></label>
        </div>
        <label className="field"><span>Notes</span><textarea rows={3} maxLength={2000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Active (can receive new tasks)</label>
      </form>
    </Modal>
  );
}
