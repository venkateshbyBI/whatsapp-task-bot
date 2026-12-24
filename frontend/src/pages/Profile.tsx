import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { useAuth, useMe } from "../auth";
import { Icon } from "../components/icons";
import { Avatar, fadeUp, PageHeader, RoleBadge } from "../components/ui";
import { useTheme } from "../theme";

const PERMS: [keyof ReturnType<typeof useMe>["permissions"], string][] = [
  ["assign_to_others", "Assign tasks to other people"],
  ["view_team", "See your team's tasks and organization"],
  ["view_monitoring", "See WhatsApp reminders and escalations"],
  ["view_reports", "Open reports and analytics"],
  ["manage_clients", "Add and edit clients"],
  ["manage_employees", "Add employees and manage logins"],
  ["view_settings", "View system settings"],
];

/** Read-only profile: who you are, what you can do, and the theme switch. */
export function Profile() {
  const me = useMe();
  const { signOut } = useAuth();
  const { theme, setTheme } = useTheme();
  const nav = useNavigate();
  return (
    <>
      <PageHeader title="My profile" eyebrow="Account" subtitle="Your details are managed by your Admin. To change your password, sign out and use “Forgot password”." />
      <div className="grid g-detail">
        <motion.section className="card glow" variants={fadeUp} initial="hidden" animate="show">
          <div className="profile-hero">
            <Avatar name={me.name} size="lg" />
            <div>
              <h2 style={{ fontSize: 22 }}>{me.name}</h2>
              <div className="muted" style={{ margin: "4px 0 8px" }}>{me.designation ?? me.role_label}</div>
              <RoleBadge r={me.role} />
            </div>
          </div>
          <div className="info-tiles" style={{ marginTop: 20 }}>
            <div className="info-tile"><div className="t">Email</div><div className="v">{me.email ?? "—"}</div></div>
            <div className="info-tile"><div className="t">WhatsApp</div><div className="v">+{me.whatsapp_number}</div></div>
            <div className="info-tile"><div className="t">Role</div><div className="v">{me.role_label}</div></div>
          </div>
          <div className="form-actions" style={{ marginTop: 20, justifyContent: "flex-start" }}>
            <button className="btn btn-danger-ghost" onClick={async () => { await signOut(); nav("/login"); }}><Icon name="logout" size={15} /> Log out</button>
          </div>
        </motion.section>

        <div className="stack">
          <motion.section className="card" variants={fadeUp} initial="hidden" animate="show" custom={1}>
            <div className="card-head"><h2>Appearance</h2><span className="sub">Saved on this device</span></div>
            <div className="theme-cards">
              {(["dark", "light"] as const).map((t) => (
                <button key={t} className={`theme-card${theme === t ? " on" : ""}`} onClick={() => setTheme(t)} aria-pressed={theme === t}>
                  <div className={`theme-prev ${t}`}><i /><b /></div>
                  <div className="row" style={{ justifyContent: "space-between" }}><b style={{ textTransform: "capitalize" }}>{t}</b>{theme === t && <Icon name="check" size={16} />}</div>
                </button>
              ))}
            </div>
          </motion.section>
          <motion.section className="card" variants={fadeUp} initial="hidden" animate="show" custom={2}>
            <div className="card-head"><h2>What you can do</h2></div>
            <ul className="pw-rules" style={{ fontSize: 13.5, gap: 10 }}>
              {PERMS.map(([k, label]) => (
                <li key={k} className={me.permissions[k] ? "ok" : ""}><Icon name={me.permissions[k] ? "check" : "x"} size={15} strokeWidth={2.6} /> {label}</li>
              ))}
            </ul>
          </motion.section>
        </div>
      </div>
    </>
  );
}
