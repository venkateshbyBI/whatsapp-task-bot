import { FormEvent, lazy, ReactNode, Suspense, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { sb } from "../api";
import { useAuth } from "../auth";
import { useTilt } from "../components/ui";

const Scene3D = lazy(() => import("../components/Scene3D"));

export function AuthCard({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  const tilt = useTilt<HTMLDivElement>(6);
  return (
    <div className="auth-page">
      <Suspense fallback={null}><Scene3D /></Suspense>
      <div className="auth-intro">
        <span className="auth-kicker">Foresight Consulting</span>
        <h2>Every task assigned, reminded and closed.</h2>
        <p>Create tasks, track deadlines and let WhatsApp reminders and escalations do the follow-up.</p>
      </div>
      <div className="auth-card tilt" ref={tilt}>
        <span className="glare" aria-hidden />
        <img src="/foresight-logo.png" alt="Foresight Consulting" className="auth-logo" />
        <h1>{title}</h1>
        {subtitle && <p className="muted center">{subtitle}</p>}
        {children}
      </div>
      <p className="auth-foot">© {new Date().getFullYear()} Foresight Consulting Pvt Ltd · Internal use only</p>
    </div>
  );
}

export function Login() {
  const { signIn, me, error: authError } = useAuth();
  const nav = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (me) nav("/", { replace: true }); }, [me, nav]);
  useEffect(() => { if (authError) setError(authError); }, [authError]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) { setError("Enter your email and password."); return; }
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard title="Sign in to Task Manager" subtitle="Use the email your Admin registered for you.">
      <form onSubmit={submit} className="form" noValidate>
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <label className="field">
          <span>Email</span>
          <input type="email" autoComplete="username" value={email} autoFocus
            onChange={(e) => setEmail(e.target.value)} placeholder="name@foresightconsulting.in" />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" autoComplete="current-password" value={password}
            onChange={(e) => setPassword(e.target.value)} />
        </label>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        <Link to="/forgot-password" className="link center">Forgot password?</Link>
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

  return (
    <AuthCard title="Reset your password">
      {sent ? (
        <div className="form">
          <div className="alert alert-success">
            If {email} is registered, a reset link is on its way. Open it on this device to choose a new password.
          </div>
          <p className="muted small">No email after a few minutes? Check spam, or ask your Admin to reset your password.</p>
          <Link to="/login" className="btn btn-block">Back to sign in</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="form" noValidate>
          <p className="muted">Enter your work email and we'll send you a link to set a new password.</p>
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          <label className="field">
            <span>Email</span>
            <input type="email" value={email} autoFocus onChange={(e) => setEmail(e.target.value)} />
          </label>
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "Sending…" : "Send reset link"}</button>
          <Link to="/login" className="link center">Back to sign in</Link>
        </form>
      )}
    </AuthCard>
  );
}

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

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 8) { setError("Use at least 8 characters."); return; }
    if (password !== confirm) { setError("The two passwords don't match."); return; }
    setBusy(true);
    const { error: err } = await sb().auth.updateUser({ password });
    setBusy(false);
    if (err) { setError(err.message); return; }
    await sb().auth.signOut();
    nav("/login", { replace: true });
  };

  return (
    <AuthCard title="Choose a new password">
      {!ready ? (
        <div className="form">
          <p className="muted">Checking your reset link… If nothing happens, the link may have expired.</p>
          <Link to="/forgot-password" className="btn btn-block">Request a new link</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="form" noValidate>
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          <label className="field">
            <span>New password</span>
            <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <label className="field">
            <span>Confirm new password</span>
            <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </label>
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "Saving…" : "Save password"}</button>
        </form>
      )}
    </AuthCard>
  );
}
