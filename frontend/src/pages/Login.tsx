import { FormEvent, ReactNode, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { api, getRemember, sb } from "../api";
import { useAuth } from "../auth";
import { Icon } from "../components/icons";
import { ThemeToggle } from "../components/Layout";
import { PasswordInput } from "../components/ui";

/** Subtle abstract geometry behind the brand panel (static SVG, no animation). */
function GeoBackdrop() {
  return (
    <svg className="auth-geo" viewBox="0 0 800 800" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <defs>
        <pattern id="geo-grid" width="40" height="40" patternUnits="userSpaceOnUse">
          <path d="M40 0H0V40" fill="none" stroke="currentColor" strokeOpacity=".06" />
        </pattern>
        <linearGradient id="geo-o" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#F97316" stopOpacity=".28" /><stop offset="1" stopColor="#F97316" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="geo-b" x1="1" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#3B82F6" stopOpacity=".22" /><stop offset="1" stopColor="#3B82F6" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="800" height="800" fill="url(#geo-grid)" />
      <polygon points="520,40 800,40 800,360" fill="url(#geo-b)" />
      <polygon points="0,520 0,800 320,800" fill="url(#geo-o)" />
      <circle cx="640" cy="560" r="150" fill="none" stroke="#3B82F6" strokeOpacity=".16" />
      <circle cx="640" cy="560" r="96" fill="none" stroke="#F97316" strokeOpacity=".18" />
      <path d="M80 200 L260 120 L420 220" fill="none" stroke="#F97316" strokeOpacity=".22" strokeWidth="1.5" />
      <circle cx="80" cy="200" r="3.5" fill="#F97316" fillOpacity=".5" />
      <circle cx="260" cy="120" r="3.5" fill="#3B82F6" fillOpacity=".55" />
      <circle cx="420" cy="220" r="3.5" fill="#F97316" fillOpacity=".5" />
    </svg>
  );
}

const FEATURES: [string, string, string][] = [
  ["tasks", "Task assignment", "Clear owners, start times and deadlines for every task."],
  ["whatsapp", "WhatsApp automation", "Reminders, escalations and status replies on WhatsApp."],
  ["chart", "Live reporting", "Client, team and employee performance in one place."],
];

export function AuthCard({ title, subtitle, children, icon }: { title: string; subtitle?: ReactNode; children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="auth-page">
      <div className="auth-theme"><ThemeToggle /></div>
      <aside className="auth-hero">
        <GeoBackdrop />
        <div className="auth-hero-inner">
          <div className="auth-hero-brand">
            <img src="/foresight-mark.png" alt="" className="auth-hero-mark" />
            <div className="auth-wordmark">
              <div className="brand-name">FORESIGHT</div>
              <div className="brand-sub">CONSULTING</div>
            </div>
          </div>
          <div className="auth-hero-copy">
            <div className="eyebrow">Internal Operations Management System</div>
            <h2 className="auth-hero-title">Intelligent Operations.<br />Better Business Performance.</h2>
            <p className="auth-hero-text">
              The Foresight Consulting workspace for assigning work, tracking deadlines across restaurant
              partner accounts and keeping every team accountable, with WhatsApp reminders and escalations built in.
            </p>
          </div>
          <ul className="auth-features">
            {FEATURES.map(([ic, t, d]) => (
              <li key={t}><span className="auth-feature-ico"><Icon name={ic} size={16} /></span><div><b>{t}</b><span>{d}</span></div></li>
            ))}
          </ul>
          <p className="auth-hero-foot">foresightconsulting.in</p>
        </div>
      </aside>
      <div className="auth-side">
        <motion.div className="auth-card" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: [0.2, 0.8, 0.2, 1] }}>
          <div className="auth-brand">
            {icon ?? <img src="/foresight-mark.png" alt="Foresight Consulting" className="auth-logo-mark" />}
          </div>
          <h1>{title}</h1>
          {subtitle && <p className="muted center" style={{ margin: 0 }}>{subtitle}</p>}
          {children}
        </motion.div>
        <p className="auth-foot">© {new Date().getFullYear()} Foresight Consulting Pvt Ltd · Internal use only</p>
      </div>
    </div>
  );
}

export function Login() {
  const { signIn, me, error: authError } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRememberState] = useState(getRemember());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const notice = (loc.state as { reset?: boolean } | null)?.reset ? "Your password was updated. Sign in with the new password." : null;

  useEffect(() => { if (me) nav((loc.state as { from?: string } | null)?.from ?? "/", { replace: true }); }, [me, nav, loc.state]);
  useEffect(() => { if (authError) setError(authError); }, [authError]);

  const emailBad = touched && !/^\S+@\S+\.\S+$/.test(email.trim());
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!email.trim() || !password) { setError("Enter your email and password."); return; }
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password, remember);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard title="Welcome back" subtitle="Sign in to your workspace.">
      <form onSubmit={submit} className="form" noValidate>
        {notice && !error && <div className="alert alert-success" role="status">{notice}</div>}
        {error && <motion.div className="alert alert-error" role="alert" initial={{ x: -8 }} animate={{ x: [8, -6, 4, 0] }} transition={{ duration: .35 }}>{error}</motion.div>}
        <label className="field">
          <span>Email address</span>
          <div className="input-icon">
            <Icon name="mail" size={17} />
            <input type="email" autoComplete="username" value={email} autoFocus aria-invalid={emailBad || undefined}
              onChange={(e) => setEmail(e.target.value)} placeholder="name@foresightconsulting.in" />
          </div>
          {emailBad && <span className="err">Enter a valid email address.</span>}
        </label>
        <label className="field">
          <span>Password</span>
          <PasswordInput value={password} onChange={setPassword} autoComplete="current-password" placeholder="Your password" />
        </label>
        <div className="auth-row">
          <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRememberState(e.target.checked)} /> Remember me</label>
          <Link to="/forgot-password" className="link orange">Forgot password?</Link>
        </div>
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? <><span className="spin" style={{ width: 16, height: 16, borderTopColor: "#fff" }} /> Signing in…</> : <>Sign in <Icon name="arrowRight" size={17} /></>}
        </button>
        <div className="auth-notice">
          <Icon name="shield" size={15} />
          <span>Authorised Foresight Consulting staff only. Accounts are created by your Admin; activity is logged.</span>
        </div>
      </form>
    </AuthCard>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setError("Enter a valid email address."); return; }
    setBusy(true);
    setError(null);
    const { error: err } = await sb().auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    setBusy(false);
    if (err) setError(err.message.includes("rate") ? "Too many requests. Please wait a few minutes and try again." : err.message);
    else setSent(true);
  };

  if (sent) {
    return (
      <AuthCard title="Check your inbox" icon={<div className="big-ico green"><Icon name="mail" size={32} /></div>}
        subtitle={<>If <b>{email}</b> is registered, a reset link is on its way.</>}>
        <div className="form">
          <div className="alert alert-info">Open the link on this device to choose a new password. It expires after a short time.</div>
          <p className="muted small center" style={{ margin: 0 }}>No email after a few minutes? Check spam, or ask your Admin to reset your password.</p>
          <button className="btn btn-block" onClick={() => setSent(false)}><Icon name="refresh" size={16} /> Send again</button>
          <Link to="/login" className="link center"><Icon name="arrowLeft" size={14} /> Back to sign in</Link>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Forgot your password?" icon={<div className="big-ico orange"><Icon name="key" size={32} /></div>}
      subtitle="Enter your work email and we'll send you a link to set a new one.">
      <form onSubmit={submit} className="form" noValidate>
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <label className="field">
          <span>Email address</span>
          <div className="input-icon">
            <Icon name="mail" size={17} />
            <input type="email" value={email} autoFocus autoComplete="username" placeholder="name@foresightconsulting.in"
              onChange={(e) => setEmail(e.target.value)} />
          </div>
        </label>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "Sending…" : <>Send reset link <Icon name="send" size={16} /></>}</button>
        <Link to="/login" className="link center"><Icon name="arrowLeft" size={14} /> Back to sign in</Link>
      </form>
    </AuthCard>
  );
}

const RULES: { test: (p: string) => boolean; label: string; required?: boolean }[] = [
  { test: (p) => p.length >= 8, label: "At least 8 characters", required: true },
  { test: (p) => /[A-Z]/.test(p), label: "One uppercase letter" },
  { test: (p) => /\d/.test(p), label: "One number" },
  { test: (p) => /[^A-Za-z0-9]/.test(p), label: "One symbol" },
];

export function ResetPassword() {
  const nav = useNavigate();
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Supabase signs the user in from the link (PASSWORD_RECOVERY) before they choose a new password.
    const { data } = sb().auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" || session) setReady(true);
    });
    sb().auth.getSession().then(({ data: d }) => { if (d.session) setReady(true); });
    return () => data.subscription.unsubscribe();
  }, []);

  const score = RULES.filter((r) => r.test(password)).length;
  const meterColor = ["var(--red)", "var(--red)", "var(--amber)", "var(--blue)", "var(--green)"][score];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 8) { setError("Use at least 8 characters."); return; }
    if (password !== confirm) { setError("The two passwords don't match."); return; }
    setBusy(true);
    setError(null);
    const { error: err } = await sb().auth.updateUser({ password });
    setBusy(false);
    if (err) { setError(err.message); return; }
    await sb().auth.signOut();
    nav("/login", { replace: true, state: { reset: true } });
  };

  return (
    <AuthCard title="Set a new password" icon={<div className="big-ico"><Icon name="lock" size={32} /></div>}
      subtitle={ready ? "Choose a strong password you don't use anywhere else." : undefined}>
      {!ready ? (
        <div className="form">
          <div className="spinner" style={{ justifyContent: "center", padding: 8 }}><span className="spin" /> Checking your reset link…</div>
          <p className="muted small center" style={{ margin: 0 }}>If nothing happens, the link may have expired.</p>
          <Link to="/forgot-password" className="btn btn-block">Request a new link</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="form" noValidate>
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          <label className="field">
            <span>New password</span>
            <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" autoFocus />
          </label>
          <div className="pw-meter" aria-hidden>{[0, 1, 2, 3].map((i) => <i key={i} style={{ background: i < score ? meterColor : undefined }} />)}</div>
          <ul className="pw-rules">
            {RULES.map((r) => (
              <li key={r.label} className={r.test(password) ? "ok" : ""}>
                <Icon name={r.test(password) ? "check" : "x"} size={14} strokeWidth={2.6} /> {r.label}{r.required ? "" : " (recommended)"}
              </li>
            ))}
          </ul>
          <label className="field">
            <span>Confirm new password</span>
            <PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" invalid={!!confirm && confirm !== password} />
            {!!confirm && confirm !== password && <span className="err">The passwords don't match yet.</span>}
          </label>
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "Saving…" : "Update password"}</button>
          <Link to="/login" className="link center"><Icon name="arrowLeft" size={14} /> Back to sign in</Link>
        </form>
      )}
    </AuthCard>
  );
}

/** After an Admin issued a temporary password, the employee must choose their own before using the app. */
export function ForceChangePassword() {
  const { me, refreshMe, signOut } = useAuth();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const score = RULES.filter((r) => r.test(password)).length;
  const meterColor = ["var(--red)", "var(--red)", "var(--amber)", "var(--blue)", "var(--green)"][score];
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (score < RULES.length) { setError("Meet all four rules: 8+ characters, an uppercase letter, a number and a symbol."); return; }
    if (password !== confirm) { setError("The two passwords don't match."); return; }
    setBusy(true);
    setError(null);
    const { error: err } = await sb().auth.updateUser({ password });
    if (err) { setBusy(false); setError(err.message.includes("different") ? "Choose a password different from the temporary one." : err.message); return; }
    try { await api("/me/password-changed", { method: "POST" }); } catch { /* flag clears next time */ }
    await refreshMe();
    setBusy(false);
  };
  return (
    <AuthCard title="Choose your own password" icon={<div className="big-ico orange"><Icon name="lock" size={32} /></div>}
      subtitle={<>Hi {me?.name?.split(" ")[0]}, you signed in with a temporary password. Set a private one to continue.</>}>
      <form onSubmit={submit} className="form" noValidate>
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <label className="field"><span>New password</span>
          <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" autoFocus /></label>
        <div className="pw-meter" aria-hidden>{[0, 1, 2, 3].map((i) => <i key={i} style={{ background: i < score ? meterColor : undefined }} />)}</div>
        <ul className="pw-rules">
          {RULES.map((r) => <li key={r.label} className={r.test(password) ? "ok" : ""}><Icon name={r.test(password) ? "check" : "x"} size={14} strokeWidth={2.6} /> {r.label}</li>)}
        </ul>
        <label className="field"><span>Confirm new password</span>
          <PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" invalid={!!confirm && confirm !== password} /></label>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "Saving…" : "Save and continue"}</button>
        <button type="button" className="link center" onClick={() => void signOut()}><Icon name="logout" size={14} /> Sign out</button>
      </form>
    </AuthCard>
  );
}
