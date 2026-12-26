import { createClient, SupabaseClient } from "@supabase/supabase-js";

// ------------------------------------------------------------------ types
export type Role = "admin" | "manager" | "team_leader" | "employee";
export type Priority = "low" | "medium" | "high" | "urgent";
export type DisplayStatus = "not_started" | "in_progress" | "completed" | "overdue" | "cancelled";

export interface PublicConfig {
  supabase_url: string;
  supabase_publishable_key: string;
  org_name: string;
  timezone: string;
  app_url: string;
  env: string;
}

export interface Ref { id: string; name: string }

export interface Me {
  id: string;
  name: string;
  role: Role;
  role_label: string;
  email: string | null;
  whatsapp_number: string;
  designation: string | null;
  must_change_password?: boolean;
  permissions: {
    manage_logins?: boolean;
    manage_employees: boolean;
    manage_clients: boolean;
    view_settings: boolean;
    assign_to_others: boolean;
    view_team: boolean;
    view_monitoring: boolean;
    view_reports: boolean;
  };
}

export interface TaskRow {
  id: string;
  short_ref: string;
  title: string;
  status: "pending" | "completed" | "cancelled";
  progress: "not_started" | "in_progress";
  display_status: DisplayStatus;
  priority: Priority;
  client: Ref | null;
  created_by: Ref;
  assigned_to: Ref;
  created_at: string;
  start_at: string;
  due_at: string | null;
  completed_at: string | null;
  overdue_at: string | null;
  reminder_count: number;
  last_reminder_at: string | null;
  escalation_count: number;
  last_escalation_at: string | null;
  channel: string;
  can_manage: boolean;
}

export type Team = "management" | "sales" | "operations";

export interface Employee {
  id: string;
  name: string;
  whatsapp_number: string;
  email: string | null;
  role: Role;
  designation: string | null;
  team?: Team | null;
  is_active: boolean;
  team_leader_id: string | null;
  reports_to: Ref | null;
  has_login: boolean;
  can_assign: boolean;
}

export interface Client {
  id: string;
  name: string;
  contact_person: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  notes: string | null;
  is_active: boolean;
  open_tasks?: number;
  total_tasks?: number;
  outlet_count?: number;
  brand_count?: number;
  swiggy_count?: number;
  zomato_count?: number;
  cities?: string[];
  assigned_users?: string[];
  created_by?: Ref | null;
  created_at?: string;
  updated_at?: string;
}

export interface Outlet {
  id: string;
  client_id: string;
  client_name: string;
  brand_name: string;
  swiggy_id: string | null;
  zomato_id: string | null;
  area: string | null;
  city: string | null;
  notes: string | null;
  is_active: boolean;
  assigned_to: Ref | null;
  created_by: Ref | null;
  created_at: string;
  updated_at: string;
}

export interface LoginAccount {
  id: string; name: string; email: string | null; role: Role; role_label: string;
  designation: string | null; is_active: boolean; has_login: boolean; login_created_at: string | null;
  last_sign_in_at: string | null; email_confirmed: boolean; login_blocked: boolean; must_change_password: boolean;
  last_password_reset_at: string | null; last_reset_email_at: string | null;
}

export interface Kpis {
  total: number; not_started: number; in_progress: number; completed: number; pending: number;
  overdue: number; cancelled: number; completed_late: number; due_today: number;
  reminders_sent: number; escalations_sent: number; notifications_failed: number;
}

export interface NotificationRow {
  id: string;
  kind: string;
  status: string;
  channel: string | null;
  attempt_count: number;
  last_error: string | null;
  wa_message_id: string | null;
  created_at: string;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  failed_at: string | null;
  next_attempt_at?: string | null;
  recipient: Ref | null;
  recipient_number?: string;
  task?: { id: string; short_ref: string; title: string };
}

export interface ReportRow {
  key: string; label: string; total: number; completed: number; pending: number; not_started: number;
  in_progress: number; overdue: number; cancelled: number; completed_on_time: number; completed_late: number;
  reminders_sent: number; escalations_sent: number; tasks_with_escalation: number;
  avg_completion_hours: number | null; completion_rate: number | null;
}

// ------------------------------------------------------------------ client
let config: PublicConfig | null = null;
let supabase: SupabaseClient | null = null;

export async function loadConfig(): Promise<PublicConfig> {
  if (config) return config;
  const r = await fetch("/api/public-config");
  if (!r.ok) throw new Error("The server is not reachable. Please try again in a minute.");
  config = (await r.json()) as PublicConfig;
  return config;
}

export function getConfig(): PublicConfig {
  if (!config) throw new Error("config not loaded");
  return config;
}

export function sb(): SupabaseClient {
  if (supabase) return supabase;
  const c = getConfig();
  if (!c.supabase_url || !c.supabase_publishable_key) {
    throw new Error("Login is not configured yet (SUPABASE_PUBLISHABLE_KEY is missing on the server).");
  }
  supabase = createClient(c.supabase_url, c.supabase_publishable_key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storage: sessionStore },
  });
  return supabase;
}

// "Remember me": keep the login in localStorage (survives closing the browser) or only in
// sessionStorage (ends with the tab). Purely client-side; the backend is unaffected.
const REMEMBER_KEY = "ft-remember";
function safe<T>(fn: () => T, fallback: T): T { try { return fn(); } catch { return fallback; } }
export function getRemember(): boolean { return safe(() => localStorage.getItem(REMEMBER_KEY) !== "0", true); }
export function setRemember(v: boolean) { safe(() => localStorage.setItem(REMEMBER_KEY, v ? "1" : "0"), undefined); }
const sessionStore = {
  getItem: (k: string) => safe(() => localStorage.getItem(k) ?? sessionStorage.getItem(k), null),
  setItem: (k: string, v: string) => safe(() => {
    if (getRemember()) { localStorage.setItem(k, v); sessionStorage.removeItem(k); }
    else { sessionStorage.setItem(k, v); localStorage.removeItem(k); }
  }, undefined),
  removeItem: (k: string) => safe(() => { localStorage.removeItem(k); sessionStorage.removeItem(k); }, undefined),
};

/** Public readiness probe served by the backend (outside /api). Read-only. */
export async function healthReady(): Promise<{ ok: boolean; status: number; body: Record<string, unknown> | null }> {
  try {
    const r = await fetch("/health/ready");
    let body: Record<string, unknown> | null = null;
    try { body = await r.json(); } catch { /* not JSON */ }
    return { ok: r.ok, status: r.status, body };
  } catch {
    return { ok: false, status: 0, body: null };
  }
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(fn: () => void) { onUnauthorized = fn; }

async function token(): Promise<string | null> {
  const { data } = await sb().auth.getSession();
  return data.session?.access_token ?? null;
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const t = await token();
  const r = await fetch(`/api${path}`, {
    method: opts.method ?? "GET",
    headers: {
      ...(t ? { Authorization: `Bearer ${t}` } : {}),
      ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (r.status === 401) onUnauthorized();
  if (!r.ok) {
    let code = "error";
    let message = `Request failed (${r.status}).`;
    try {
      const j = await r.json();
      const d = j.detail;
      if (d && typeof d === "object" && !Array.isArray(d)) { code = d.code ?? code; message = d.message ?? message; }
      else if (Array.isArray(d) && d.length) { code = "validation"; message = d.map((x: { msg: string }) => x.msg).join("; "); }
      else if (typeof d === "string") message = d;
    } catch { /* not JSON */ }
    throw new ApiError(r.status, code, message);
  }
  if (r.status === 204) return undefined as T;
  return (await r.json()) as T;
}

/** Downloads a CSV export with the login token (a plain link can't send it). */
export async function download(path: string, filename: string) {
  const t = await token();
  const r = await fetch(`/api${path}`, { headers: t ? { Authorization: `Bearer ${t}` } : {} });
  if (!r.ok) throw new ApiError(r.status, "error", "The export could not be created.");
  const blob = await r.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "" && v !== false) p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}
