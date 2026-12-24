import { FormEvent, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence } from "framer-motion";
import { api, Client, Employee, Outlet, qs, TaskRow } from "../api";
import { fmtDate, fmtDateTime, relative } from "../format";
import { Icon } from "../components/icons";
import { Avatar, Drawer, Empty, ErrorBox, Kpi, Modal, PageHeader, PriorityBadge, SkeletonRows, StatusBadge, Tabs, useLoad, useToast } from "../components/ui";
import { Col, exportExcel, readSheet } from "../lib/sheets";

type Show = "active" | "all" | "inactive";
type View = "clients" | "outlets";

const DEFAULT_CITIES = ["Chennai", "Bengaluru", "Central Goa", "North Goa", "South Goa", "Vadodara", "Hyderabad", "Mumbai", "Pune", "Delhi"];
const ID_RE = /^\d{3,12}$/;

/** Columns in the same order and with the same names as the client Excel sheet. */
const OUTLET_COLS: Col<Outlet>[] = [
  { header: "client_Name", width: 24, value: (o) => o.client_name },
  { header: "Brands Info", width: 34, value: (o) => o.brand_name },
  { header: "Swiggy ID", width: 13, value: (o) => o.swiggy_id },
  { header: "Zomato ID", width: 13, value: (o) => o.zomato_id },
  { header: "Area", width: 24, value: (o) => o.area },
  { header: "Location or City", width: 18, value: (o) => o.city },
  { header: "Assigned User", width: 18, value: (o) => o.assigned_to?.name },
  { header: "Created By_name", width: 18, value: (o) => o.created_by?.name },
  { header: "Created on Date_time", width: 20, value: (o) => fmtDateTime(o.created_at) },
  { header: "Status", width: 10, value: (o) => (o.is_active ? "Active" : "Inactive") },
];

export function Clients() {
  const list = useLoad(() => api<Client[]>(`/clients${qs({ include_inactive: true })}`), []);
  const outlets = useLoad(() => api<Outlet[]>(`/outlets${qs({ include_inactive: true })}`), []);
  const people = useLoad(() => api<Employee[]>("/employees"), []);
  const [edit, setEdit] = useState<Client | "new" | null>(null);
  const [editOutlet, setEditOutlet] = useState<{ outlet: Outlet | null; clientId?: string } | null>(null);
  const [importing, setImporting] = useState(false);
  const [viewId, setViewId] = useState<string | null>(null);
  const [view, setView] = useState<View>("clients");
  const [show, setShow] = useState<Show>("active");
  const [q, setQ] = useState("");
  const [city, setCity] = useState("");
  const [assignee, setAssignee] = useState("");
  const [platform, setPlatform] = useState<"" | "swiggy" | "zomato" | "both" | "missing">("");

  const all = list.data ?? [];
  const allOutlets = outlets.data ?? [];
  const reload = () => { list.reload(); outlets.reload(); };
  const needle = q.trim().toLowerCase();

  const outletsByClient = useMemo(() => {
    const m = new Map<string, Outlet[]>();
    for (const o of allOutlets) m.set(o.client_id, [...(m.get(o.client_id) ?? []), o]);
    return m;
  }, [allOutlets]);

  const rows = useMemo(() => all.filter((c) => (show === "all" || (show === "active") === c.is_active)
    && (!city || (c.cities ?? []).includes(city))
    && (!assignee || (c.assigned_users ?? []).includes(assignee))
    && (!needle || [c.name, c.contact_person, c.contact_email, c.contact_phone].some((v) => v?.toLowerCase().includes(needle))
      || (outletsByClient.get(c.id) ?? []).some((o) => [o.brand_name, o.area, o.swiggy_id, o.zomato_id].some((v) => v?.toLowerCase().includes(needle))))),
  [all, show, city, assignee, needle, outletsByClient]);

  const outletRows = useMemo(() => allOutlets.filter((o) => (show === "all" || (show === "active") === o.is_active)
    && (!city || o.city === city) && (!assignee || o.assigned_to?.name === assignee)
    && (!platform || (platform === "swiggy" ? !!o.swiggy_id : platform === "zomato" ? !!o.zomato_id
      : platform === "both" ? !!(o.swiggy_id && o.zomato_id) : !(o.swiggy_id && o.zomato_id)))
    && (!needle || [o.client_name, o.brand_name, o.area, o.city, o.swiggy_id, o.zomato_id, o.assigned_to?.name].some((v) => v?.toLowerCase().includes(needle)))),
  [allOutlets, show, city, assignee, platform, needle]);

  const cities = useMemo(() => Array.from(new Set(allOutlets.map((o) => o.city).filter(Boolean) as string[])).sort(), [allOutlets]);
  const assignees = useMemo(() => Array.from(new Set(allOutlets.map((o) => o.assigned_to?.name).filter(Boolean) as string[])).sort(), [allOutlets]);
  const active = all.filter((c) => c.is_active).length;
  const activeOutlets = allOutlets.filter((o) => o.is_active);
  const viewing = all.find((c) => c.id === viewId) ?? null;
  const filtered = !!(q || city || assignee || platform);

  const doExport = () => exportExcel(`foresight-client-outlets-${new Date().toISOString().slice(0, 10)}.xlsx`, "Clients",
    OUTLET_COLS, outletRows, "Foresight Consulting · Client outlets");

  return (
    <>
      <PageHeader title="Clients" eyebrow="Administration"
        subtitle="Clients, their brands and outlets with Swiggy and Zomato IDs. Deactivated clients can't get new tasks but keep their history."
        actions={<>
          <button className="btn" onClick={() => setImporting(true)}><Icon name="upload" size={16} /> Import Excel</button>
          <button className="btn" onClick={() => setEditOutlet({ outlet: null })} disabled={!all.length}><Icon name="plus" size={16} /> Add outlet</button>
          <button className="btn btn-primary" onClick={() => setEdit("new")}><Icon name="plus" size={16} /> Add client</button>
        </>} />

      <div className="kpis six">
        <Kpi label="Clients" value={list.data ? all.length : undefined} tone="blue" icon="clients" index={0} loading={list.loading}
          hint={list.data ? `${active} active` : undefined} />
        <Kpi label="Outlets" value={outlets.data ? activeOutlets.length : undefined} tone="purple" icon="home" index={1} loading={outlets.loading}
          hint={outlets.data ? `${new Set(activeOutlets.map((o) => o.brand_name.toLowerCase())).size} brands` : undefined} />
        <Kpi label="On Swiggy" value={outlets.data ? activeOutlets.filter((o) => o.swiggy_id).length : undefined} tone="orange" icon="check" index={2} loading={outlets.loading} />
        <Kpi label="On Zomato" value={outlets.data ? activeOutlets.filter((o) => o.zomato_id).length : undefined} tone="red" icon="check" index={3} loading={outlets.loading} />
        <Kpi label="Cities" value={outlets.data ? cities.length : undefined} tone="green" icon="globe" index={4} loading={outlets.loading}
          hint={cities.slice(0, 3).join(", ") || undefined} />
        <Kpi label="Open tasks" value={list.data ? all.reduce((a, c) => a + (c.open_tasks ?? 0), 0) : undefined} tone="amber" icon="clock" index={5} loading={list.loading} />
      </div>

      <div className="toolbar wrap-gap">
        <Tabs id="cview" value={view} onChange={setView} items={[
          { value: "clients", label: "Clients", count: list.data ? rows.length : undefined },
          { value: "outlets", label: "Outlets (Excel view)", count: outlets.data ? outletRows.length : undefined },
        ]} />
        <div className="input-icon search"><Icon name="search" size={16} />
          <input type="search" placeholder="Search client, brand, area, Swiggy / Zomato ID…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search clients" /></div>
        <select value={city} onChange={(e) => setCity(e.target.value)} aria-label="City"><option value="">All cities</option>{cities.map((c) => <option key={c}>{c}</option>)}</select>
        <select value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="Assigned user"><option value="">Any assigned user</option>{assignees.map((c) => <option key={c}>{c}</option>)}</select>
        {view === "outlets" && <select value={platform} onChange={(e) => setPlatform(e.target.value as typeof platform)} aria-label="Platform">
          <option value="">Any platform</option><option value="swiggy">Has Swiggy ID</option><option value="zomato">Has Zomato ID</option>
          <option value="both">On both</option><option value="missing">Missing an ID</option></select>}
        <select value={show} onChange={(e) => setShow(e.target.value as Show)} aria-label="Status">
          <option value="active">Active</option><option value="inactive">Deactivated</option><option value="all">All</option></select>
        {filtered && <button className="btn btn-ghost btn-sm" onClick={() => { setQ(""); setCity(""); setAssignee(""); setPlatform(""); }}><Icon name="x" size={14} /> Clear</button>}
        {view === "outlets" && <button className="btn btn-sm push-right" onClick={() => void doExport()} disabled={!outletRows.length}>
          <Icon name="download" size={14} /> Download Excel</button>}
      </div>

      {view === "clients" ? (
        <section className="card flush">
          {list.loading && !list.data ? <SkeletonRows rows={6} /> : list.error ? <div style={{ padding: 16 }}><ErrorBox error={list.error} onRetry={list.reload} /></div> :
            !all.length ? <Empty title="No clients yet" icon="clients">
              <div className="row" style={{ justifyContent: "center", gap: 8 }}>
                <button className="btn btn-primary" onClick={() => setEdit("new")}>Add the first client</button>
                <button className="btn" onClick={() => setImporting(true)}>Import from Excel</button></div></Empty> :
            !rows.length ? <Empty title="No clients match" icon="search">Try another search or filter.</Empty> : (
              <>
                <div className="table-wrap responsive">
                  <table className="table">
                    <thead><tr><th>Client</th><th className="num">Brands</th><th className="num">Outlets</th><th>Platforms</th><th>Cities</th><th>Assigned users</th><th className="num">Open tasks</th><th>Status</th><th>Actions</th></tr></thead>
                    <tbody>
                      {rows.map((c) => (
                        <tr key={c.id} className="clickable" onClick={() => setViewId(c.id)}>
                          <td><div className="person"><span className="avatar blue sm">{c.name.slice(0, 1).toUpperCase()}</span><div className="person-meta"><b>{c.name}</b><span>{c.contact_person ?? (c.created_by ? `Added by ${c.created_by.name}` : "")}</span></div></div></td>
                          <td className="num">{c.brand_count ?? 0}</td><td className="num">{c.outlet_count ?? 0}</td>
                          <td className="nowrap">{(c.swiggy_count ?? 0) > 0 && <span className="pill pill-swiggy">Swiggy {c.swiggy_count}</span>} {(c.zomato_count ?? 0) > 0 && <span className="pill pill-zomato">Zomato {c.zomato_count}</span>}{!c.swiggy_count && !c.zomato_count && <span className="faint">—</span>}</td>
                          <td>{(c.cities ?? []).join(", ") || "—"}</td>
                          <td>{(c.assigned_users ?? []).join(", ") || <span className="faint">—</span>}</td>
                          <td className="num">{c.open_tasks ?? 0}</td>
                          <td>{c.is_active ? <span className="badge badge-completed">Active</span> : <span className="badge nb-skipped">Deactivated</span>}</td>
                          <td className="nowrap" onClick={(e) => e.stopPropagation()}>
                            <div className="row" style={{ gap: 6 }}>
                              <button className="btn btn-xs btn-ghost" onClick={() => setEditOutlet({ outlet: null, clientId: c.id })}><Icon name="plus" size={13} /> Outlet</button>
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
                    <div key={c.id} className="rcard" role="button" tabIndex={0} onClick={() => setViewId(c.id)}>
                      <div className="rcard-top"><b>{c.name}</b>{c.is_active ? <span className="badge badge-completed">Active</span> : <span className="badge nb-skipped">Deactivated</span>}</div>
                      <div className="rcard-meta" style={{ marginTop: 6 }}>
                        <span>{c.brand_count ?? 0} brands · {c.outlet_count ?? 0} outlets</span>
                        {(c.cities ?? []).length > 0 && <span><Icon name="globe" size={12} /> {(c.cities ?? []).join(", ")}</span>}
                        <span>{c.open_tasks ?? 0} open tasks</span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
        </section>
      ) : (
        <section className="card flush">
          {outlets.loading && !outlets.data ? <SkeletonRows rows={6} /> : outlets.error ? <div style={{ padding: 16 }}><ErrorBox error={outlets.error} onRetry={outlets.reload} /></div> :
            !outletRows.length ? <Empty title={allOutlets.length ? "No outlets match" : "No outlets yet"} icon="home">
              {allOutlets.length ? "Try another search or filter." : <button className="btn btn-primary" onClick={() => setImporting(true)}>Import from Excel</button>}</Empty> : (
              <>
                <div className="table-wrap responsive">
                  <table className="table table-excel">
                    <thead><tr>{["client_Name", "Brands Info", "Swiggy ID", "Zomato ID", "Area", "Location or City", "Assigned User", "Created By", "Created on"].map((h) => <th key={h}>{h}</th>)}<th /></tr></thead>
                    <tbody>
                      {outletRows.map((o) => (
                        <tr key={o.id} className={`clickable ${o.is_active ? "" : "row-muted"}`} onClick={() => setEditOutlet({ outlet: o })}>
                          <td><button className="link" onClick={(e) => { e.stopPropagation(); setViewId(o.client_id); }}>{o.client_name}</button></td>
                          <td><b>{o.brand_name}</b></td>
                          <td className="mono">{o.swiggy_id ?? <span className="faint">—</span>}</td>
                          <td className="mono">{o.zomato_id ?? <span className="faint">—</span>}</td>
                          <td>{o.area ?? "—"}</td><td>{o.city ?? "—"}</td>
                          <td>{o.assigned_to?.name ?? <span className="faint">—</span>}</td>
                          <td>{o.created_by?.name ?? "—"}</td>
                          <td className="nowrap small">{fmtDateTime(o.created_at)}</td>
                          <td><Icon name="edit" size={14} className="faint" /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="cards-list">
                  {outletRows.map((o) => (
                    <div key={o.id} className="rcard" role="button" tabIndex={0} onClick={() => setEditOutlet({ outlet: o })}>
                      <div className="rcard-top"><b>{o.brand_name}</b><span className="muted small">{o.client_name}</span></div>
                      <div className="rcard-meta" style={{ marginTop: 6 }}>
                        <span>{[o.area, o.city].filter(Boolean).join(", ") || "—"}</span>
                        {o.swiggy_id && <span className="pill pill-swiggy">S {o.swiggy_id}</span>}
                        {o.zomato_id && <span className="pill pill-zomato">Z {o.zomato_id}</span>}
                        {o.assigned_to && <span><Icon name="user" size={12} /> {o.assigned_to.name}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
        </section>
      )}

      <ClientDrawer c={viewing} outlets={viewing ? outletsByClient.get(viewing.id) ?? [] : []} onClose={() => setViewId(null)}
        onEdit={(c) => setEdit(c)} onOutlet={(o, clientId) => setEditOutlet({ outlet: o, clientId })} />
      <AnimatePresence>
        {edit && <ClientForm key="f" c={edit === "new" ? null : edit} people={people.data ?? []} cities={[...new Set([...cities, ...DEFAULT_CITIES])]}
          onClose={() => setEdit(null)} onSaved={(id) => { setEdit(null); reload(); if (id) setViewId(id); }} />}
        {editOutlet && <OutletForm key="o" outlet={editOutlet.outlet} clientId={editOutlet.clientId} clients={all} people={people.data ?? []}
          cities={[...new Set([...cities, ...DEFAULT_CITIES])]} onClose={() => setEditOutlet(null)} onSaved={() => { setEditOutlet(null); reload(); }} />}
        {importing && <ImportModal key="i" onClose={() => setImporting(false)} onDone={() => { reload(); }} />}
      </AnimatePresence>
    </>
  );
}

function ClientDrawer({ c, outlets, onClose, onEdit, onOutlet }: {
  c: Client | null; outlets: Outlet[]; onClose: () => void; onEdit: (c: Client) => void; onOutlet: (o: Outlet | null, clientId: string) => void;
}) {
  const [tab, setTab] = useState<"outlets" | "contact" | "tasks">("outlets");
  const tasks = useLoad(() => c && tab === "tasks" ? api<{ total: number; rows: TaskRow[] }>(`/tasks${qs({ client_id: c.id, sort: "created_desc", limit: 8 })}`) : Promise.resolve(null), [c?.id, tab]);
  const live = outlets.filter((o) => o.is_active);
  return (
    <Drawer open={!!c} onClose={onClose} title={c?.name ?? ""} subtitle={c ? `${c.is_active ? "Active client" : "Deactivated"}${c.created_by ? ` · added by ${c.created_by.name}` : ""}${c.created_at ? ` on ${fmtDate(c.created_at)}` : ""}` : undefined}
      footer={c ? <>
        <button className="btn" onClick={() => onEdit(c)}><Icon name="edit" size={15} /> Edit client</button>
        <button className="btn btn-primary" onClick={() => onOutlet(null, c.id)}><Icon name="plus" size={15} /> Add outlet</button>
      </> : undefined}>
      {c && (
        <>
          <div className="info-tiles four">
            <div className="info-tile"><div className="t">Brands</div><div className="v big">{new Set(live.map((o) => o.brand_name.toLowerCase())).size}</div></div>
            <div className="info-tile"><div className="t">Outlets</div><div className="v big">{live.length}</div></div>
            <div className="info-tile"><div className="t">Swiggy</div><div className="v big">{live.filter((o) => o.swiggy_id).length}</div></div>
            <div className="info-tile"><div className="t">Zomato</div><div className="v big">{live.filter((o) => o.zomato_id).length}</div></div>
          </div>
          <Tabs id="cdtab" value={tab} onChange={setTab} items={[
            { value: "outlets", label: "Brands & outlets", count: outlets.length },
            { value: "contact", label: "Contact" },
            { value: "tasks", label: "Tasks", count: c.total_tasks ?? 0 },
          ]} />
          {tab === "outlets" && (!outlets.length ? <Empty title="No outlets yet" icon="home"><button className="btn btn-primary btn-sm" onClick={() => onOutlet(null, c.id)}>Add an outlet</button></Empty> : (
            <ul className="outlet-list">
              {outlets.map((o) => (
                <li key={o.id} className={o.is_active ? "" : "row-muted"}>
                  <button className="outlet-card" onClick={() => onOutlet(o, c.id)}>
                    <div className="outlet-top"><b>{o.brand_name}</b>{!o.is_active && <span className="badge nb-skipped">Inactive</span>}<Icon name="edit" size={13} className="faint" /></div>
                    <div className="muted small"><Icon name="globe" size={12} /> {[o.area, o.city].filter(Boolean).join(", ") || "No area"}</div>
                    <div className="outlet-ids">
                      <span className={`pill ${o.swiggy_id ? "pill-swiggy" : "pill-empty"}`}>Swiggy {o.swiggy_id ?? "—"}</span>
                      <span className={`pill ${o.zomato_id ? "pill-zomato" : "pill-empty"}`}>Zomato {o.zomato_id ?? "—"}</span>
                    </div>
                    <div className="faint small">{o.assigned_to ? `Assigned to ${o.assigned_to.name} · ` : ""}Added {o.created_by ? `by ${o.created_by.name} ` : ""}{relative(o.created_at)}</div>
                  </button>
                </li>
              ))}
            </ul>
          ))}
          {tab === "contact" && (
            <div className="stack" style={{ gap: 12 }}>
              <div className="person"><Avatar name={c.contact_person ?? c.name} tone="blue" /><div className="person-meta"><span>Contact person</span><b>{c.contact_person ?? "Not set"}</b></div></div>
              <div className="info-tiles">
                <div className="info-tile"><div className="t">Email</div><div className="v">{c.contact_email ? <a href={`mailto:${c.contact_email}`}>{c.contact_email}</a> : "—"}</div></div>
                <div className="info-tile"><div className="t">Phone</div><div className="v">{c.contact_phone ? <a href={`tel:${c.contact_phone}`}>{c.contact_phone}</a> : "—"}</div></div>
              </div>
              {c.notes && <div><h3 style={{ marginTop: 0 }}>Notes</h3><p className="pre" style={{ color: "var(--text-2)" }}>{c.notes}</p></div>}
            </div>
          )}
          {tab === "tasks" && (
            <div>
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
              <Link to={`/tasks${qs({ client_id: c.id })}`} className="btn btn-sm" style={{ marginTop: 12 }}><Icon name="tasks" size={14} /> All tasks</Link>
            </div>
          )}
        </>
      )}
    </Drawer>
  );
}

interface OutletDraft { brand_name: string; swiggy_id: string; zomato_id: string; area: string; city: string; assigned_to: string }
const emptyDraft = (): OutletDraft => ({ brand_name: "", swiggy_id: "", zomato_id: "", area: "", city: "", assigned_to: "" });

function outletErrors(o: OutletDraft): string | null {
  if (!o.brand_name.trim()) return "Enter the brand name for every outlet row (or remove the row).";
  if (o.swiggy_id && !ID_RE.test(o.swiggy_id.trim())) return `Swiggy ID "${o.swiggy_id}" must be 3–12 digits.`;
  if (o.zomato_id && !ID_RE.test(o.zomato_id.trim())) return `Zomato ID "${o.zomato_id}" must be 3–12 digits.`;
  return null;
}

function ClientForm({ c, people, cities, onClose, onSaved }: { c: Client | null; people: Employee[]; cities: string[]; onClose: () => void; onSaved: (id?: string) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: c?.name ?? "", contact_person: c?.contact_person ?? "", contact_email: c?.contact_email ?? "",
    contact_phone: c?.contact_phone ?? "", notes: c?.notes ?? "", is_active: c?.is_active ?? true });
  const [drafts, setDrafts] = useState<OutletDraft[]>(c ? [] : [emptyDraft()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const filled = drafts.filter((d) => Object.values(d).some((v) => v.trim()));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) { setError("Enter the client name."); return; }
    if (f.contact_email && !/^\S+@\S+\.\S+$/.test(f.contact_email)) { setError("Enter a valid contact email or leave it empty."); return; }
    for (const d of filled) { const err = outletErrors(d); if (err) { setError(err); return; } }
    setBusy(true);
    setError(null);
    try {
      const saved = await api<Client>(c ? `/clients/${c.id}` : "/clients", { method: c ? "PUT" : "POST", body: f });
      const failures: string[] = [];
      for (const d of filled) {
        try {
          await api("/outlets", { method: "POST", body: { client_id: saved.id, brand_name: d.brand_name.trim(), swiggy_id: d.swiggy_id.trim() || null,
            zomato_id: d.zomato_id.trim() || null, area: d.area.trim() || null, city: d.city.trim() || null, assigned_to: d.assigned_to || null } });
        } catch (err) { failures.push(`${d.brand_name}: ${(err as Error).message}`); }
      }
      if (failures.length) toast("error", `Client saved, but ${failures.length} outlet(s) were not: ${failures.join("; ")}`);
      else toast("success", c ? "Client updated." : `Client added${filled.length ? ` with ${filled.length} outlet${filled.length > 1 ? "s" : ""}` : ""}.`);
      onSaved(saved.id);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  const setD = (i: number, patch: Partial<OutletDraft>) => setDrafts(drafts.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  return (
    <Modal wide title={c ? `Edit ${c.name}` : "Add client"} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Back</button>
      <button className="btn btn-primary" form="client-form" disabled={busy}>{busy ? "Saving…" : "Save client"}</button></>}>
      <form id="client-form" className="form" onSubmit={save} noValidate>
        {error && <div className="alert alert-error">{error}</div>}
        <label className="field"><span>Client name * <small className="faint">(client_Name)</small></span><input value={f.name} maxLength={120} autoFocus onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <div className="form-grid three">
          <label className="field"><span>Contact person</span><input value={f.contact_person} maxLength={120} onChange={(e) => setF({ ...f, contact_person: e.target.value })} /></label>
          <label className="field"><span>Contact email</span><input type="email" value={f.contact_email} onChange={(e) => setF({ ...f, contact_email: e.target.value })} /></label>
          <label className="field"><span>Contact phone</span><input value={f.contact_phone} maxLength={40} inputMode="tel" onChange={(e) => setF({ ...f, contact_phone: e.target.value })} /></label>
        </div>
        <label className="field"><span>Notes</span><textarea rows={2} maxLength={2000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Active (can receive new tasks)</label>

        {c ? <div className="alert alert-info"><Icon name="info" size={15} /><span className="alert-text">Brands and outlets for this client are managed in the client's details (click the client, then <b>Add outlet</b>).</span></div> : (
          <div className="outlet-repeater">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div><b>Brands &amp; outlets</b><div className="muted small">One row per outlet, as in your Excel sheet. Optional, you can add them later.</div></div>
              <button type="button" className="btn btn-sm" onClick={() => setDrafts([...drafts, emptyDraft()])}><Icon name="plus" size={14} /> Add row</button>
            </div>
            <datalist id="city-list">{cities.map((x) => <option key={x} value={x} />)}</datalist>
            {drafts.map((d, i) => (
              <div className="outlet-row" key={i}>
                <label className="field"><span>Brands Info</span><input value={d.brand_name} maxLength={150} placeholder={f.name || "Brand name"} onChange={(e) => setD(i, { brand_name: e.target.value })} /></label>
                <label className="field"><span>Swiggy ID</span><input value={d.swiggy_id} inputMode="numeric" maxLength={12} aria-invalid={!!d.swiggy_id && !ID_RE.test(d.swiggy_id) || undefined} onChange={(e) => setD(i, { swiggy_id: e.target.value.replace(/\D/g, "") })} /></label>
                <label className="field"><span>Zomato ID</span><input value={d.zomato_id} inputMode="numeric" maxLength={12} aria-invalid={!!d.zomato_id && !ID_RE.test(d.zomato_id) || undefined} onChange={(e) => setD(i, { zomato_id: e.target.value.replace(/\D/g, "") })} /></label>
                <label className="field"><span>Area</span><input value={d.area} maxLength={120} onChange={(e) => setD(i, { area: e.target.value })} /></label>
                <label className="field"><span>Location or City</span><input value={d.city} maxLength={80} list="city-list" onChange={(e) => setD(i, { city: e.target.value })} /></label>
                <label className="field"><span>Assigned User</span><select value={d.assigned_to} onChange={(e) => setD(i, { assigned_to: e.target.value })}>
                  <option value="">—</option>{people.filter((p) => p.is_active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
                <button type="button" className="icon-btn" aria-label="Remove row" onClick={() => setDrafts(drafts.filter((_, j) => j !== i))}><Icon name="x" size={15} /></button>
              </div>
            ))}
          </div>
        )}
      </form>
    </Modal>
  );
}

function OutletForm({ outlet, clientId, clients, people, cities, onClose, onSaved }: {
  outlet: Outlet | null; clientId?: string; clients: Client[]; people: Employee[]; cities: string[]; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast();
  const [f, setF] = useState({
    client_id: outlet?.client_id ?? clientId ?? "", brand_name: outlet?.brand_name ?? "", swiggy_id: outlet?.swiggy_id ?? "",
    zomato_id: outlet?.zomato_id ?? "", area: outlet?.area ?? "", city: outlet?.city ?? "", assigned_to: outlet?.assigned_to?.id ?? "",
    notes: outlet?.notes ?? "", is_active: outlet?.is_active ?? true,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clientName = clients.find((c) => c.id === f.client_id)?.name ?? "";
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.client_id) { setError("Choose the client."); return; }
    const err = outletErrors({ ...f, brand_name: f.brand_name || clientName });
    if (err) { setError(err); return; }
    setBusy(true);
    setError(null);
    try {
      await api(outlet ? `/outlets/${outlet.id}` : "/outlets", { method: outlet ? "PUT" : "POST", body: {
        ...f, brand_name: (f.brand_name || clientName).trim(), swiggy_id: f.swiggy_id || null, zomato_id: f.zomato_id || null,
        area: f.area || null, city: f.city || null, assigned_to: f.assigned_to || null, notes: f.notes || null } });
      toast("success", outlet ? "Outlet updated." : "Outlet added.");
      onSaved();
    } catch (er) { setError((er as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title={outlet ? `Edit outlet · ${outlet.brand_name}` : "Add outlet"} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Back</button>
      <button className="btn btn-primary" form="outlet-form" disabled={busy}>{busy ? "Saving…" : "Save outlet"}</button></>}>
      <form id="outlet-form" className="form" onSubmit={save} noValidate>
        {error && <div className="alert alert-error">{error}</div>}
        <label className="field"><span>Client (client_Name) *</span>
          <select value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value })}>
            <option value="">Choose a client…</option>{clients.filter((c) => c.is_active || c.id === f.client_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="field"><span>Brand (Brands Info) *</span><input value={f.brand_name} maxLength={150} placeholder={clientName} onChange={(e) => setF({ ...f, brand_name: e.target.value })} /></label>
        <div className="form-grid">
          <label className="field"><span>Swiggy ID</span><input value={f.swiggy_id} inputMode="numeric" maxLength={12} placeholder="e.g. 740715"
            aria-invalid={!!f.swiggy_id && !ID_RE.test(f.swiggy_id) || undefined} onChange={(e) => setF({ ...f, swiggy_id: e.target.value.replace(/\D/g, "") })} />
            <span className="hint">Digits only. Must be unique.</span></label>
          <label className="field"><span>Zomato ID</span><input value={f.zomato_id} inputMode="numeric" maxLength={12} placeholder="e.g. 22775623"
            aria-invalid={!!f.zomato_id && !ID_RE.test(f.zomato_id) || undefined} onChange={(e) => setF({ ...f, zomato_id: e.target.value.replace(/\D/g, "") })} />
            <span className="hint">Digits only. Must be unique.</span></label>
          <label className="field"><span>Area</span><input value={f.area} maxLength={120} placeholder="e.g. Adyar" onChange={(e) => setF({ ...f, area: e.target.value })} /></label>
          <label className="field"><span>Location or City</span><input value={f.city} maxLength={80} list="city-list-o" placeholder="e.g. Chennai" onChange={(e) => setF({ ...f, city: e.target.value })} />
            <datalist id="city-list-o">{cities.map((x) => <option key={x} value={x} />)}</datalist></label>
        </div>
        <label className="field"><span>Assigned User</span><select value={f.assigned_to} onChange={(e) => setF({ ...f, assigned_to: e.target.value })}>
          <option value="">Not assigned</option>{people.filter((p) => p.is_active || p.id === f.assigned_to).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="field"><span>Notes</span><textarea rows={2} maxLength={1000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> Active outlet</label>
        {outlet && <p className="faint small" style={{ margin: 0 }}>Created by {outlet.created_by?.name ?? "—"} on {fmtDateTime(outlet.created_at)} · last change {relative(outlet.updated_at)}</p>}
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ Excel import
type Field = "client_name" | "brand_name" | "swiggy_id" | "zomato_id" | "area" | "city" | "assigned_user";
interface ImportRow { client_name: string; brand_name: string; swiggy_id: string; zomato_id: string; area: string; city: string; assigned_user: string }

function mapHeaders(header: string[]): Partial<Record<Field, number>> {
  const norm = header.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const m: Partial<Record<Field, number>> = {};
  const ids: number[] = [];
  norm.forEach((h, i) => {
    if (!h) return;
    if (m.client_name === undefined && (h === "clientname" || h === "client")) m.client_name = i;
    else if (m.brand_name === undefined && h.startsWith("brand")) m.brand_name = i;
    else if (m.swiggy_id === undefined && h.includes("swiggy")) m.swiggy_id = i;
    else if (m.zomato_id === undefined && h.includes("zomato")) m.zomato_id = i;
    else if (h === "id" || h === "resid" || h === "restaurantid") ids.push(i);
    else if (m.area === undefined && (h === "area" || h === "locality")) m.area = i;
    else if (m.city === undefined && (h.startsWith("location") || h === "city")) m.city = i;
    else if (m.assigned_user === undefined && h.startsWith("assigned")) m.assigned_user = i;
  });
  // The sheet has two columns both called "ID": the first is Swiggy, the second Zomato.
  if (m.swiggy_id === undefined && ids.length) m.swiggy_id = ids.shift();
  if (m.zomato_id === undefined && ids.length) m.zomato_id = ids.shift();
  return m;
}

function ImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [map, setMap] = useState<Partial<Record<Field, number>>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ clients_created: number; outlets_created: number; outlets_updated: number; errors: { row: number; message: string }[] } | null>(null);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setError(null); setResult(null); setRows(null); setName(f.name);
    try {
      const data = await readSheet(f);
      const headerAt = data.findIndex((r) => r.some((c) => /client/i.test(c)));
      if (headerAt < 0) throw new Error("Couldn't find a header row with a client_Name column.");
      const m = mapHeaders(data[headerAt]);
      if (m.client_name === undefined) throw new Error("Couldn't find the client_Name column.");
      setMap(m);
      const get = (r: string[], k: Field) => (m[k] !== undefined ? (r[m[k]!] ?? "").trim() : "");
      const out = data.slice(headerAt + 1).filter((r) => r.some((c) => c.trim())).map((r) => ({
        client_name: get(r, "client_name"), brand_name: get(r, "brand_name"), swiggy_id: get(r, "swiggy_id").replace(/\.0+$/, ""),
        zomato_id: get(r, "zomato_id").replace(/\.0+$/, ""), area: get(r, "area"), city: get(r, "city"), assigned_user: get(r, "assigned_user") }));
      if (!out.length) throw new Error("The sheet has no data rows.");
      if (out.length > 2000) throw new Error("Import up to 2,000 rows at a time.");
      setRows(out);
    } catch (e) { setError((e as Error).message); }
  };

  const problems = (rows ?? []).map((r, i) => ({ i, msg: !r.client_name ? "client name missing"
    : r.swiggy_id && !ID_RE.test(r.swiggy_id) ? "Swiggy ID not digits" : r.zomato_id && !ID_RE.test(r.zomato_id) ? "Zomato ID not digits" : "" })).filter((p) => p.msg);

  const run = async () => {
    if (!rows) return;
    setBusy(true); setError(null);
    try {
      const res = await api<NonNullable<typeof result>>("/clients/import", { method: "POST", body: { rows: rows.map((r) => ({
        ...r, swiggy_id: ID_RE.test(r.swiggy_id) ? r.swiggy_id : null, zomato_id: ID_RE.test(r.zomato_id) ? r.zomato_id : null })) } });
      setResult(res);
      toast("success", `Imported: ${res.clients_created} new clients, ${res.outlets_created} new outlets, ${res.outlets_updated} updated.`);
      onDone();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const template = () => exportExcel("client-import-template.xlsx", "Clients", [
    { header: "client_Name", width: 22, value: (r: ImportRow) => r.client_name }, { header: "Brands Info", width: 28, value: (r) => r.brand_name },
    { header: "Swiggy ID", width: 12, value: (r) => r.swiggy_id }, { header: "Zomato ID", width: 12, value: (r) => r.zomato_id },
    { header: "Area", width: 18, value: (r) => r.area }, { header: "Location or City", width: 16, value: (r) => r.city },
    { header: "Assigned User", width: 16, value: (r) => r.assigned_user }],
    [{ client_name: "Ajantha Bakery", brand_name: "Ajantha Bakery", swiggy_id: "740715", zomato_id: "22775623", area: "Kolathur", city: "Chennai", assigned_user: "" }]);

  const LABEL: Record<Field, string> = { client_name: "client_Name", brand_name: "Brands Info", swiggy_id: "Swiggy ID", zomato_id: "Zomato ID", area: "Area", city: "Location or City", assigned_user: "Assigned User" };
  return (
    <Modal wide title="Import clients from Excel" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>{result ? "Done" : "Back"}</button>
      {!result && <button className="btn btn-primary" disabled={!rows || busy} onClick={() => void run()}>{busy ? "Importing…" : `Import ${rows?.length ?? ""} rows`}</button>}</>}>
      <div className="form">
        <div className="alert alert-info"><Icon name="info" size={15} /><span className="alert-text">Use your client sheet as it is: <b>client_Name, Brands Info, ID (Swiggy), ID (Zomato), Area, Location or City, Assigned User</b>.
          New clients are created; outlets are matched by Swiggy ID, then Zomato ID, then brand + area, and updated. Nothing is deleted. Created by / Created on are filled in automatically.</span></div>
        <div className="dropzone" role="button" tabIndex={0} onClick={() => file.current?.click()} onKeyDown={(e) => e.key === "Enter" && file.current?.click()}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void pick(e.dataTransfer.files[0]); }}>
          <Icon name="upload" size={26} />
          <b>{name || "Choose or drop an .xlsx or .csv file"}</b>
          <span className="muted small">Only the first sheet is read · up to 2,000 rows</span>
          <input ref={file} type="file" accept=".xlsx,.csv" hidden onChange={(e) => void pick(e.target.files?.[0])} />
        </div>
        <button className="link small" type="button" onClick={() => void template()}><Icon name="download" size={13} /> Download a blank template</button>
        {error && <div className="alert alert-error">{error}</div>}
        {rows && !result && <>
          <div className="row wrap-gap small">{(Object.keys(LABEL) as Field[]).map((k) => (
            <span key={k} className={`pill ${map[k] !== undefined ? "pill-ok" : "pill-empty"}`}>{map[k] !== undefined ? <Icon name="check" size={11} /> : <Icon name="x" size={11} />} {LABEL[k]}</span>))}</div>
          {problems.length > 0 && <div className="alert alert-warn">{problems.length} row(s) have problems and will be skipped or imported without the bad ID: {problems.slice(0, 5).map((p) => `row ${p.i + 1} (${p.msg})`).join(", ")}{problems.length > 5 ? "…" : ""}</div>}
          <div className="table-wrap" style={{ maxHeight: 300 }}>
            <table className="table table-excel small">
              <thead><tr><th>#</th>{(Object.values(LABEL)).map((h) => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>{rows.slice(0, 200).map((r, i) => (
                <tr key={i} className={problems.some((p) => p.i === i) ? "row-warn" : ""}><td className="faint">{i + 1}</td>
                  <td>{r.client_name}</td><td>{r.brand_name}</td><td className="mono">{r.swiggy_id}</td><td className="mono">{r.zomato_id}</td><td>{r.area}</td><td>{r.city}</td><td>{r.assigned_user}</td></tr>))}</tbody>
            </table>
          </div>
          {rows.length > 200 && <p className="faint small">Showing the first 200 of {rows.length} rows.</p>}
        </>}
        {result && <div className="stack" style={{ gap: 10 }}>
          <div className="info-tiles three">
            <div className="info-tile"><div className="t">New clients</div><div className="v big">{result.clients_created}</div></div>
            <div className="info-tile"><div className="t">New outlets</div><div className="v big">{result.outlets_created}</div></div>
            <div className="info-tile"><div className="t">Updated outlets</div><div className="v big">{result.outlets_updated}</div></div>
          </div>
          {result.errors.length > 0 && <div className="alert alert-warn"><span className="alert-text"><b>{result.errors.length} row(s) not imported:</b> {result.errors.slice(0, 8).map((e) => `row ${e.row}: ${e.message}`).join("; ")}</span></div>}
        </div>}
      </div>
    </Modal>
  );
}
