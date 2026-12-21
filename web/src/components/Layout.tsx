import { ReactNode, useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth, useMe } from "../auth";
import { initials } from "../format";

const ICONS: Record<string, string> = {
  dashboard: "M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z",
  tasks: "M9 11l3 3L22 4M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11",
  plus: "M12 5v14M5 12h14",
  bell: "M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0",
  chart: "M3 3v18h18M7 16v-5m5 5V8m5 8v-3",
  clients: "M3 21h18M5 21V7l7-4 7 4v14M9 9h1m4 0h1M9 13h1m4 0h1M9 17h1m4 0h1",
  people: "M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zm14 10v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8",
  team: "M12 12a4 4 0 100-8 4 4 0 000 8zm-7 9a7 7 0 0114 0",
  settings: "M12 15a3 3 0 100-6 3 3 0 000 6zm7.4-3a7.4 7.4 0 00-.1-1.2l2.1-1.6-2-3.5-2.5 1a7.3 7.3 0 00-2-1.2L14.5 3h-4l-.4 2.5a7.3 7.3 0 00-2 1.2l-2.5-1-2 3.5 2.1 1.6a7.4 7.4 0 000 2.4L3.6 14.8l2 3.5 2.5-1a7.3 7.3 0 002 1.2l.4 2.5h4l.4-2.5a7.3 7.3 0 002-1.2l2.5 1 2-3.5-2.1-1.6c.1-.4.1-.8.1-1.2z",
  logout: "M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4m7 14l5-5-5-5m5 5H9",
  menu: "M3 6h18M3 12h18M3 18h18",
};

export function Icon({ name, size = 18 }: { name: keyof typeof ICONS | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name] ?? ""} />
    </svg>
  );
}

function Item({ to, icon, children, end, not }: { to: string; icon: string; children: ReactNode; end?: boolean; not?: string }) {
  const loc = useLocation();
  return (
    <NavLink to={to} end={end}
      className={({ isActive }) => `nav-item${isActive && !(not && loc.pathname.startsWith(not)) ? " active" : ""}`}>
      <Icon name={icon} /> <span>{children}</span>
    </NavLink>
  );
}

const PANEL: Record<string, string> = {
  admin: "Admin panel", manager: "Manager panel", team_leader: "Team Leader panel", employee: "My workspace",
};

export function Layout() {
  const me = useMe();
  const { signOut } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [loc.pathname]);
  const p = me.permissions;

  return (
    <div className={`shell${open ? " nav-open" : ""}`}>
      <aside className="sidebar">
        <div className="brand">
          <img src="/foresight-mark.png" alt="" className="brand-mark" />
          <div>
            <div className="brand-name">FORESIGHT</div>
            <div className="brand-sub">CONSULTING</div>
          </div>
        </div>
        <div className="panel-label">{PANEL[me.role]}</div>
        <nav>
          <Item to="/" icon="dashboard" end>Dashboard</Item>
          <Item to="/tasks" icon="tasks" not="/tasks/new">{me.role === "employee" ? "My tasks" : "Tasks"}</Item>
          <Item to="/tasks/new" icon="plus">{me.role === "employee" ? "Create personal task" : "Create task"}</Item>
          {p.view_team && <Item to="/team" icon="team">{me.role === "admin" ? "Organization" : "My team"}</Item>}
          {p.view_monitoring && <Item to="/monitoring" icon="bell">Reminders &amp; escalations</Item>}
          <Item to="/reports" icon="chart">Reports</Item>
          {p.manage_clients && <Item to="/clients" icon="clients">Clients</Item>}
          {p.manage_employees && <Item to="/employees" icon="people">Employees</Item>}
          {p.view_settings && <Item to="/settings" icon="settings">System settings</Item>}
        </nav>
        <div className="sidebar-foot">
          <div className="user-chip">
            <span className="avatar">{initials(me.name)}</span>
            <div className="user-meta">
              <div className="user-name">{me.name}</div>
              <div className="user-role">{me.role_label}{me.designation && me.designation !== me.role_label ? ` · ${me.designation}` : ""}</div>
            </div>
          </div>
          <button className="nav-item logout" onClick={async () => { await signOut(); nav("/login"); }}>
            <Icon name="logout" /> <span>Log out</span>
          </button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" aria-label="Menu" onClick={() => setOpen((o) => !o)}>
            <Icon name="menu" size={22} />
          </button>
          <img src="/foresight-mark.png" alt="Foresight Consulting" className="topbar-mark" />
          <span className="topbar-title">Foresight Consulting · Task Manager</span>
        </header>
        <main className="content">
          <div className="page-enter" key={loc.pathname}>
            <Outlet />
          </div>
        </main>
      </div>
      <div className="scrim" onClick={() => setOpen(false)} />
    </div>
  );
}
