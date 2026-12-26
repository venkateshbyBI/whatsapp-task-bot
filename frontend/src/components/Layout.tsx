import { ReactNode, useEffect, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate, useOutlet } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { useAuth, useMe } from "../auth";
import { useTheme } from "../theme";
import { Avatar, RoleBadge } from "./ui";
import { Icon } from "./icons";

export { Icon } from "./icons";

const PANEL: Record<string, string> = {
  admin: "Admin panel", manager: "Manager panel", team_leader: "Team Leader panel", employee: "My workspace",
};

/** Page titles for the top bar, keyed by the first path segment. */
const TITLES: Record<string, string> = {
  "": "Dashboard", tasks: "Tasks", monitoring: "Reminders & escalations", reports: "Reports", team: "Organization",
  clients: "Clients", employees: "Employees", settings: "System settings", profile: "My profile",
};

/** Breadcrumb section for each page (matches the sidebar groups). */
const SECTION: Record<string, string> = {
  "": "Workspace", tasks: "Workspace", team: "Workspace", monitoring: "Insights", reports: "Insights",
  clients: "Administration", employees: "Administration", settings: "Administration", profile: "Account",
};

function Item({ to, icon, children, end, not }: { to: string; icon: string; children: ReactNode; end?: boolean; not?: string }) {
  const loc = useLocation();
  return (
    <NavLink to={to} end={end} title={typeof children === "string" ? children : undefined}
      className={({ isActive }) => `nav-item${isActive && !(not && loc.pathname.startsWith(not)) ? " active" : ""}`}>
      <Icon name={icon} /> <span className="nav-label">{children}</span>
    </NavLink>
  );
}

export function ThemeToggle() {
  const { theme, toggle } = useTheme();
  return (
    <button className="icon-btn" onClick={toggle} aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
      title={theme === "dark" ? "Light theme" : "Dark theme"}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={theme} initial={{ rotate: -90, opacity: 0, scale: .6 }} animate={{ rotate: 0, opacity: 1, scale: 1 }}
          exit={{ rotate: 90, opacity: 0, scale: .6 }} transition={{ duration: .2 }} style={{ display: "grid" }}>
          <Icon name={theme === "dark" ? "sun" : "moon"} />
        </motion.span>
      </AnimatePresence>
    </button>
  );
}

function ProfileMenu() {
  const me = useMe();
  const { signOut } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className="rel" ref={ref}>
      <button className="icon-btn plain" style={{ width: "auto", padding: 2, borderRadius: 99 }} aria-label="Account menu" aria-expanded={open}
        onClick={() => setOpen((o) => !o)}>
        <Avatar name={me.name} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="menu" initial={{ opacity: 0, y: -6, scale: .97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: .97 }} transition={{ duration: .15 }}>
            <div className="menu-head">
              <div style={{ fontWeight: 650 }}>{me.name}</div>
              <div className="muted small" style={{ marginBottom: 6 }}>{me.email ?? me.whatsapp_number}</div>
              <RoleBadge r={me.role} />
            </div>
            <button className="menu-item" onClick={() => { setOpen(false); nav("/profile"); }}><Icon name="user" /> My profile</button>
            <button className="menu-item" onClick={() => { setOpen(false); nav("/tasks"); }}><Icon name="tasks" /> {me.role === "employee" ? "My tasks" : "Tasks"}</button>
            <div className="divider" style={{ margin: "6px 0" }} />
            <button className="menu-item" style={{ color: "var(--red)" }} onClick={async () => { await signOut(); nav("/login"); }}>
              <Icon name="logout" /> Log out
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function Layout() {
  const me = useMe();
  const nav = useNavigate();
  const loc = useLocation();
  const outlet = useOutlet();
  const [open, setOpen] = useState(false);
  const [mini, setMini] = useState(() => { try { return localStorage.getItem("ft-sidebar") === "mini"; } catch { return false; } });
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => { try { localStorage.setItem("ft-sidebar", mini ? "mini" : "full"); } catch { /* ignore */ } }, [mini]);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [loc.pathname]);
  const p = me.permissions;
  const seg = loc.pathname.split("/")[1] ?? "";
  let title = TITLES[seg] ?? "Foresight";
  if (seg === "tasks" && loc.pathname === "/tasks/new") title = me.role === "employee" ? "Create personal task" : "Create task";
  else if (seg === "tasks" && loc.pathname !== "/tasks") title = "Task details";
  else if (seg === "tasks" && me.role === "employee") title = "My tasks";
  if (seg === "team" && me.role !== "admin") title = "My team";

  return (
    <div className={`shell${open ? " nav-open" : ""}${mini ? " mini" : ""}`}>
      <aside className="sidebar" aria-label="Main navigation">
        <NavLink to="/" className="brand" aria-label="Foresight Consulting — dashboard">
          <img src="/foresight-mark.png" alt="" className="brand-mark" />
          <div className="brand-text">
            <div className="brand-name">FORESIGHT</div>
            <div className="brand-sub">CONSULTING</div>
          </div>
        </NavLink>
        <button className="collapse-btn" onClick={() => setMini((m) => !m)} aria-label={mini ? "Expand sidebar" : "Collapse sidebar"}>
          <Icon name="chevronLeft" size={14} strokeWidth={2.4} />
        </button>
        <div className="panel-label">{PANEL[me.role]}</div>
        <nav className="nav">
          <div className="nav-section">Workspace</div>
          <Item to="/" icon="dashboard" end>Dashboard</Item>
          <Item to="/tasks" icon="tasks" not="/tasks/new">{me.role === "employee" ? "My tasks" : "Tasks"}</Item>
          <Item to="/tasks/new" icon="plus">{me.role === "employee" ? "Create personal task" : "Create task"}</Item>
          {p.view_team && <Item to="/team" icon="org">{me.role === "admin" ? "Organization" : "My team"}</Item>}
          <div className="nav-section">Insights</div>
          {p.view_monitoring && <Item to="/monitoring" icon="bell">Reminders &amp; escalations</Item>}
          <Item to="/reports" icon="chart">Reports</Item>
          {(p.manage_clients || p.manage_employees || p.view_settings) && <div className="nav-section">Administration</div>}
          {p.manage_clients && <Item to="/clients" icon="clients">Clients</Item>}
          {p.manage_employees && <Item to="/employees" icon="people">Employees</Item>}
          {p.view_settings && <Item to="/settings" icon="settings">System settings</Item>}
        </nav>
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" aria-label="Open menu" onClick={() => setOpen((o) => !o)}>
            <Icon name="menu" size={20} />
          </button>
          <img src="/foresight-mark.png" alt="" className="topbar-mark" />
          <nav className="crumb" aria-label="Breadcrumb">
            <span className="crumb-part hide-sm">Foresight</span>
            <Icon name="chevronRight" size={13} className="crumb-sep hide-sm" />
            <span className="crumb-part hide-sm">{SECTION[seg] ?? "Workspace"}</span>
            {seg === "tasks" && loc.pathname !== "/tasks" && (
              <>
                <Icon name="chevronRight" size={13} className="crumb-sep hide-sm" />
                <NavLink to="/tasks" className="crumb-part crumb-link hide-sm">{me.role === "employee" ? "My tasks" : "Tasks"}</NavLink>
              </>
            )}
            <Icon name="chevronRight" size={13} className="crumb-sep hide-sm" />
            <b aria-current="page">{title}</b>
          </nav>
          <div className="topbar-actions">
            {seg !== "tasks" || loc.pathname === "/tasks" ? (
              <button className="btn btn-primary btn-sm hide-xs" onClick={() => nav("/tasks/new")}><Icon name="plus" size={16} /> New task</button>
            ) : null}
            <ThemeToggle />
            <ProfileMenu />
          </div>
        </header>
        <main className="content">
          {/* enter-only transition: route exits are instant so navigation can never get stuck */}
          <motion.div key={loc.pathname} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
            transition={{ duration: .25, ease: [0.2, 0.8, 0.2, 1] }}>
            {outlet}
          </motion.div>
        </main>
      </div>
      <div className="scrim" onClick={() => setOpen(false)} />
    </div>
  );
}
