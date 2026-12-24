import { FormEvent, ReactNode, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { api, getRemember, sb } from "../api";
import { useAuth } from "../auth";
import { Icon } from "../components/icons";
import { ThemeToggle } from "../components/Layout";
import { PasswordInput } from "../components/ui";
import { Lazy3D } from "../components/three/Lazy3D";

/** Shown while the 3D scene loads, and on devices without WebGL. */
function FoodFallback() {
  const items = ["🍔", "🍕", "🍟", "🥪", "🍩", "🥤", "🌮", "🍦"];
  return (
    <div className="food-fallback" aria-hidden>
      {items.map((f, i) => <span key={i} style={{ ["--i" as string]: i }}>{f}</span>)}
    </div>
  );
}

const loadScene = () => import("../components/three/FoodScene");

export function AuthCard({ title, subtitle, children, icon }: { title: string; subtitle?: ReactNode; children: ReactNode; icon?: ReactNode }) {
  const compact = typeof window !== "undefined" && window.innerWidth < 1024;
  return (
    <div className="auth-page">
      <div className="auth-theme"><ThemeToggle /></div>
      <div className="auth-scene">
        <Lazy3D load={loadScene} props={{ compact }} label="Burgers, pizza, fries and other restaurant food floating in 3D" fallback={<FoodFallback />}
          style={{ position: "absolute", inset: 0 }} />
      </div>
      <div className="auth-side">
        <motion.div className="auth-card" initial={{ opacity: 0, y: 24, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: "spring", stiffness: 260, damping: 26 }}>
          <div className="auth-brand">
            {icon ?? <img src="/foresight-mark.png" alt="" className="auth-logo-mark" />}
            <div className="auth-wordmark">
              <div className="brand-name">FORESIGHT</div>
              <div className="brand-sub">CONSULTING</div>
            </div>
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
    <AuthCard title="Welcome back" subtitle="Sign in with the email your Admin registered for you.">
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
        <p className="muted small center" style={{ margin: 0 }}>
          <Icon name="shield" size={13} /> Accounts are created by your Admin. Sign-ups are closed.
        </p>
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
