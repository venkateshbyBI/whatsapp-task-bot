import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { loadConfig } from "./api";
import { AuthProvider, useAuth } from "./auth";
import { setTimezone } from "./format";
import { Layout } from "./components/Layout";
import { ErrorBox, Spinner, ToastProvider } from "./components/ui";
import { Dashboard } from "./pages/Dashboard";
import { ForceChangePassword, ForgotPassword, Login, ResetPassword } from "./pages/Login";
import { Tasks } from "./pages/Tasks";
import { TaskNew } from "./pages/TaskNew";
import { TaskDetail } from "./pages/TaskDetail";
import { Monitoring } from "./pages/Monitoring";
import { Reports } from "./pages/Reports";
import { Clients } from "./pages/Clients";
import { Employees } from "./pages/Employees";
import { Team } from "./pages/Team";
import { Settings } from "./pages/Settings";
import { Profile } from "./pages/Profile";
import { AccessDenied, NotFound } from "./pages/Status";
import { ThemeProvider } from "./theme";
import "./styles.css";

function Protected({ allow, children }: { allow?: boolean; children: JSX.Element }) {
  const { me, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <div className="center-page"><Spinner /></div>;
  if (!me) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  if (me.must_change_password) return <ForceChangePassword />;
  if (allow === false) return <AccessDenied />;
  return children;
}

function AppRoutes() {
  const { me } = useAuth();
  const p = me?.permissions;
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route element={<Protected><Layout /></Protected>}>
        <Route index element={<Dashboard />} />
        <Route path="tasks" element={<Tasks />} />
        <Route path="tasks/new" element={<TaskNew />} />
        <Route path="tasks/:id" element={<TaskDetail />} />
        <Route path="monitoring" element={<Protected allow={p?.view_monitoring}><Monitoring /></Protected>} />
        <Route path="reports" element={<Reports />} />
        <Route path="team" element={<Protected allow={p?.view_team}><Team /></Protected>} />
        <Route path="clients" element={<Protected allow={p?.manage_clients}><Clients /></Protected>} />
        <Route path="employees" element={<Protected allow={p?.manage_employees}><Employees /></Protected>} />
        <Route path="settings" element={<Protected allow={p?.view_settings}><Settings /></Protected>} />
        <Route path="profile" element={<Profile />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

function Boot() {
  const [state, setState] = useState<"loading" | "ready" | string>("loading");
  useEffect(() => {
    loadConfig().then((c) => {
      setTimezone(c.timezone);
      if (!c.supabase_url || !c.supabase_publishable_key) {
        setState("Login isn't configured yet: add SUPABASE_PUBLISHABLE_KEY to the server's environment variables.");
      } else setState("ready");
    }).catch((e: Error) => setState(e.message));
  }, []);
  if (state === "loading") return <div className="center-page"><img src="/foresight-mark.png" alt="" className="auth-logo-mark" /><Spinner label="Starting…" /></div>;
  if (state !== "ready") return <div className="center-page"><img src="/foresight-mark.png" alt="Foresight Consulting" className="auth-logo-mark" /><ErrorBox error={state} onRetry={() => location.reload()} /></div>;
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><ThemeProvider><Boot /></ThemeProvider></StrictMode>);
