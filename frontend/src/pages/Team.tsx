import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { api, Employee, qs, ReportRow } from "../api";
import { useMe } from "../auth";
import { ROLE_LABELS, TEAM_LABELS } from "../format";
import { Icon } from "../components/icons";
import { Avatar, Empty, ErrorBox, PageHeader, RoleBadge, SkeletonRows, Tabs, useLoad } from "../components/ui";

type View = "chart" | "tree" | "list";
const TEAM_ORDER = ["sales", "operations"] as const;
const ROLE_COLOR: Record<string, string> = { admin: "#F97316", manager: "#8B5CF6", team_leader: "#3B82F6", employee: "#94A3B8" };

export function Team() {
  const me = useMe();
  const nav = useNavigate();
  const people = useLoad(() => api<Employee[]>("/employees"), []);
  const stats = useLoad(() => api<{ rows: ReportRow[] }>("/reports?group=employee"), []);
  const [view, setView] = useState<View>(() => (typeof window !== "undefined" && window.innerWidth < 760 ? "tree" : "chart"));
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");

  const list = people.data ?? [];
  const byId = useMemo(() => new Map((stats.data?.rows ?? []).map((r) => [r.key, r])), [stats.data]);
  const kidsOf = useMemo(() => {
    const m = new Map<string, Employee[]>();
    for (const p of list) if (p.reports_to?.id) { if (!m.has(p.reports_to.id)) m.set(p.reports_to.id, []); m.get(p.reports_to.id)!.push(p); }
    return m;
  }, [list]);
  // Same roots as before: Admin sees the whole tree; Managers and TLs start at themselves.
  const roots = useMemo(() => me.role === "admin"
    ? list.filter((p) => !p.reports_to || !list.some((x) => x.id === p.reports_to!.id))
    : list.filter((p) => p.id === me.id), [list, me]);
  // Visible people (reachable from the roots) for the 3D view and list view.
  const visible = useMemo(() => {
    const out: Employee[] = []; const seen = new Set<string>();
    const walk = (p: Employee) => { if (seen.has(p.id)) return; seen.add(p.id); out.push(p); (kidsOf.get(p.id) ?? []).forEach(walk); };
    roots.forEach(walk);
    return out;
  }, [roots, kidsOf]);
  // Org chart sections, built only from the real reporting lines and each person's Team field.
  const chart = useMemo(() => {
    const vis = new Set(visible.map((p) => p.id));
    const inTeam = (p: Employee, t: string) => p.team === t;
    const leaders = me.role === "admin"
      ? (visible.some((p) => p.team === "management") ? visible.filter((p) => p.team === "management")
        : roots)
      : [];
    const teams = TEAM_ORDER.map((t) => ({
      team: t,
      heads: visible.filter((p) => inTeam(p, t) && !(p.reports_to && vis.has(p.reports_to.id) && list.find((x) => x.id === p.reports_to!.id)?.team === t)),
    })).filter((x) => x.heads.length > 0);
    // Everyone already drawn (leaders + team subtrees); the rest go under "Other".
    const drawn = new Set<string>(leaders.map((p) => p.id));
    const mark = (p: Employee, seen = new Set<string>()) => {
      if (seen.has(p.id)) return; seen.add(p.id); drawn.add(p.id); (kidsOf.get(p.id) ?? []).forEach((k) => mark(k, seen));
    };
    teams.forEach((t) => t.heads.forEach((h) => mark(h)));
    const rest = visible.filter((p) => !drawn.has(p.id));
    const restIds = new Set(rest.map((p) => p.id));
    const otherHeads = rest.filter((p) => !(p.reports_to && restIds.has(p.reports_to.id)));
    return { leaders, teams, otherHeads, own: me.role === "admin" ? [] : roots };
  }, [visible, roots, list, kidsOf, me.role]);

  if (people.loading || stats.loading) return <div className="card"><SkeletonRows rows={8} /></div>;
  if (people.error || stats.error) return <ErrorBox error={(people.error || stats.error)!} onRetry={() => { people.reload(); stats.reload(); }} />;

  const toggle = (id: string) => setCollapsed((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allIds = visible.filter((p) => kidsOf.get(p.id)?.length).map((p) => p.id);
  const ql = q.trim().toLowerCase();
  const matches = (p: Employee) => !ql || p.name.toLowerCase().includes(ql) || (p.designation ?? "").toLowerCase().includes(ql);
  const subtreeMatches = (p: Employee, seen = new Set<string>()): boolean => {
    if (seen.has(p.id)) return false; seen.add(p.id);
    return matches(p) || (kidsOf.get(p.id) ?? []).some((k) => subtreeMatches(k, seen));
  };

  const statsFor = (id: string) => {
    const r = byId.get(id);
    return (
      <div className="org-stats">
        <div className="org-stat"><b>{r?.total ?? 0}</b><span>Tasks</span></div>
        <div className="org-stat"><b>{r?.pending ?? 0}</b><span>Open</span></div>
        <div className="org-stat"><b style={{ color: r?.overdue ? "var(--red)" : undefined }}>{r?.overdue ?? 0}</b><span>Overdue</span></div>
        <div className="org-stat"><b>{r?.completed ? `${Math.round((100 * r.completed_on_time) / r.completed)}%` : "—"}</b><span>On time</span></div>
        <Link className="btn btn-xs btn-ghost" to={`/tasks${qs({ assignee_id: id })}`} onClick={(e) => e.stopPropagation()}>Tasks</Link>
      </div>
    );
  };

  const renderNode = (p: Employee, depth: number, path: Set<string>): React.ReactNode => {
    if (path.has(p.id) || !subtreeMatches(p)) return null;
    const kids = kidsOf.get(p.id) ?? [];
    const open = !collapsed.has(p.id) || !!ql;
    const next = new Set(path).add(p.id);
    return (
      <motion.div key={p.id} layout="position" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: .2, delay: Math.min(depth * 0.04, .2) }}>
        <div className="org-node" style={matches(p) && ql ? { borderColor: "var(--orange)" } : undefined}>
          <button className={`org-toggle${kids.length ? "" : " none"}`} onClick={() => toggle(p.id)} aria-label={open ? `Collapse ${p.name}` : `Expand ${p.name}`} aria-expanded={open}>
            <Icon name={open ? "chevronDown" : "chevronRight"} size={14} strokeWidth={2.4} />
          </button>
          <div className="person">
            <Avatar name={p.name} tone={p.role === "admin" ? undefined : "blue"} />
            <div className="person-meta">
              <b>{p.name}{p.id === me.id && <span className="badge no-dot" style={{ marginLeft: 8, height: 20 }}>You</span>}</b>
              <span><RoleBadge r={p.role} />{p.designation && p.designation !== ROLE_LABELS[p.role] ? ` ${p.designation}` : ""}{kids.length ? ` · ${kids.length} direct` : ""}</span>
            </div>
          </div>
          {statsFor(p.id)}
        </div>
        <AnimatePresence initial={false}>
          {open && kids.length > 0 && (
            <motion.div className="org-children" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} style={{ overflow: "hidden" }}>
              {kids.map((k) => renderNode(k, depth + 1, next))}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    );
  };

  const PersonCard = ({ p }: { p: Employee }) => {
    const r = byId.get(p.id);
    const hit = !!ql && matches(p);
    return (
      <button type="button" className={`ocard${hit ? " hit" : ""}`} style={{ ["--role" as string]: ROLE_COLOR[p.role] }}
        onClick={() => nav(`/tasks${qs({ assignee_id: p.id })}`)} title={`Open ${p.name}'s tasks`}>
        <Avatar name={p.name} size="sm" tone={p.role === "admin" ? undefined : "blue"} />
        <span className="ocard-meta">
          <b>{p.name}{p.id === me.id && <span className="you">You</span>}</b>
          <span>{p.designation && p.designation !== ROLE_LABELS[p.role] ? p.designation : ROLE_LABELS[p.role]}</span>
        </span>
        <span className="ocard-count" title="Open tasks"><b className={r?.overdue ? "text-red" : undefined}>{r?.pending ?? 0}</b><i>open</i></span>
      </button>
    );
  };

  const ChartNode = ({ p, path }: { p: Employee; path: Set<string> }) => {
    if (path.has(p.id)) return null;
    const kids = kidsOf.get(p.id) ?? [];
    const next = new Set(path).add(p.id);
    const leads = p.role === "manager" || p.role === "team_leader";
    return (
      <li>
        <PersonCard p={p} />
        {kids.length > 0 ? (
          <ul>{kids.map((k) => <ChartNode key={k.id} p={k} path={next} />)}</ul>
        ) : leads ? (
          <ul><li><div className="ocard placeholder">Team members to be added</div></li></ul>
        ) : null}
      </li>
    );
  };

  return (
    <>
      <PageHeader title={me.role === "admin" ? "Organization" : "My team"} eyebrow="People"
        subtitle="Reporting structure with each person's own tasks (all time). Expand a person to see who reports to them."
        actions={me.permissions.manage_employees ? <Link to="/employees" className="btn"><Icon name="people" size={15} /> Manage employees</Link> : undefined} />

      <div className="toolbar">
        <Tabs id="orgview" value={view} onChange={setView} items={[{ value: "chart", label: "Org chart" }, { value: "tree", label: "Hierarchy" }, { value: "list", label: "List" }]} />
        <div className="input-icon search"><Icon name="search" size={16} />
          <input type="search" placeholder="Find a person…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a person" /></div>
        {view === "tree" && allIds.length > 0 && (
          <div className="row" style={{ gap: 6 }}>
            <button className="btn btn-sm btn-ghost" onClick={() => setCollapsed(new Set())}>Expand all</button>
            <button className="btn btn-sm btn-ghost" onClick={() => setCollapsed(new Set(allIds))}>Collapse all</button>
          </div>
        )}
        <div className="legend row" style={{ marginLeft: "auto" }}>
          {(["admin", "manager", "team_leader", "employee"] as const).map((r) => <span key={r} className="legend-item"><span className="sw" style={{ background: ROLE_COLOR[r] }} />{ROLE_LABELS[r]}</span>)}
        </div>
      </div>

      {!visible.length ? <section className="card"><Empty title="Nobody to show" icon="org" /></section> : view === "chart" ? (
        <section className="card ochart-card">
          <div className="ochart-scroll">
            <div className="ochart-root">
              {chart.leaders.length > 0 ? (
                <ul className="otop">
                  <li>
                    <div className="ochart-level">
                      <div className="ochart-label">Leadership</div>
                      <div className="ochart-row">{chart.leaders.map((p) => <PersonCard key={p.id} p={p} />)}</div>
                    </div>
                    {chart.teams.length > 0 && (
                      <ul className="oteams">
                        {chart.teams.map((t) => (
                          <li key={t.team}>
                            <div className={`ochart-team team-${t.team}`}>
                              <div className="ochart-team-head">{TEAM_LABELS[t.team]}</div>
                              <ul className="ochart">{t.heads.map((h) => <ChartNode key={h.id} p={h} path={new Set()} />)}</ul>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                </ul>
              ) : chart.teams.length > 0 && (
                <div className="ochart-teams">
                  {chart.teams.map((t) => (
                    <div key={t.team} className={`ochart-team team-${t.team}`}>
                      <div className="ochart-team-head">{TEAM_LABELS[t.team]}</div>
                      <ul className="ochart">{t.heads.map((h) => <ChartNode key={h.id} p={h} path={new Set()} />)}</ul>
                    </div>
                  ))}
                </div>
              )}
              {chart.own.length > 0 && <ul className="ochart">{chart.own.map((h) => <ChartNode key={h.id} p={h} path={new Set()} />)}</ul>}
              {chart.otherHeads.length > 0 && (
                <div className="ochart-level other">
                  <div className="ochart-label">{chart.teams.length || chart.leaders.length ? "Not assigned to a team" : "Organization"}</div>
                  <ul className="ochart">{chart.otherHeads.map((h) => <ChartNode key={h.id} p={h} path={new Set()} />)}</ul>
                </div>
              )}
            </div>
          </div>
          {me.permissions.manage_employees && !list.some((p) => p.team) && (
            <p className="muted small" style={{ margin: "12px 0 0" }}>
              Tip: set each person's <b>Team</b> (Management, Sales or Operations) in Employees to group the chart by team.
            </p>
          )}
        </section>
      ) : view === "tree" ? (
        <section className="card">
          <div className="org-tree">{roots.map((p) => renderNode(p, 0, new Set()))}</div>
        </section>
      ) : (
        <section className="card flush">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Person</th><th>Role</th><th>Team</th><th>Reports to</th><th className="num">Tasks</th><th className="num">Not started</th><th className="num">In progress</th>
                <th className="num">Overdue</th><th className="num">Completed</th><th className="num">On time</th><th className="num">Reminders</th><th className="num">Escalations</th></tr></thead>
              <tbody>
                {visible.filter(matches).map((p) => {
                  const r = byId.get(p.id);
                  return (
                    <tr key={p.id} className="clickable" onClick={() => nav(`/tasks${qs({ assignee_id: p.id })}`)}>
                      <td><div className="person"><Avatar name={p.name} size="sm" /><b>{p.name}</b></div></td>
                      <td><RoleBadge r={p.role} /></td><td>{p.team ? TEAM_LABELS[p.team] : "—"}</td><td>{p.reports_to?.name ?? "—"}</td>
                      <td className="num">{r?.total ?? 0}</td><td className="num">{r?.not_started ?? 0}</td><td className="num">{r?.in_progress ?? 0}</td>
                      <td className={`num${r?.overdue ? " text-red" : ""}`}>{r?.overdue ?? 0}</td><td className="num">{r?.completed ?? 0}</td>
                      <td className="num">{r?.completed ? `${Math.round((100 * r.completed_on_time) / r.completed)}%` : "—"}</td>
                      <td className="num">{r?.reminders_sent ?? 0}</td><td className="num">{r?.escalations_sent ?? 0}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
