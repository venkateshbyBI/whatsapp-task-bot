import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { DisplayStatus, Priority, Role } from "../api";
import { PRIORITY_LABELS, ROLE_LABELS, STATUS_LABELS, initials, priorityClass, statusClass } from "../format";
import { prefersReducedMotion } from "../theme";
import { Icon } from "./icons";

// ---------------------------------------------------------------- badges
export function StatusBadge({ s }: { s: DisplayStatus | string }) {
  return <span className={statusClass(s)}>{STATUS_LABELS[s] ?? s}</span>;
}
export function PriorityBadge({ p }: { p: Priority | string }) {
  return <span className={`${priorityClass(p)} no-dot`}>{PRIORITY_LABELS[p as Priority] ?? p}</span>;
}
export function RoleBadge({ r }: { r: Role }) {
  return <span className={`badge no-dot role-${r}`}>{ROLE_LABELS[r]}</span>;
}
export function Avatar({ name, size, tone }: { name: string; size?: "sm" | "lg"; tone?: "blue" }) {
  return <span className={`avatar${size ? ` ${size}` : ""}${tone ? ` ${tone}` : ""}`} aria-hidden>{initials(name)}</span>;
}

// ---------------------------------------------------------------- states
export function Spinner({ label = "Loading…" }: { label?: string }) {
  return <div className="spinner" role="status"><span className="spin" aria-hidden />{label}</div>;
}
export function Skeleton({ h = 16, w = "100%", style }: { h?: number; w?: number | string; style?: React.CSSProperties }) {
  return <span className="skel" style={{ height: h, width: w, ...style }} aria-hidden />;
}
export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <div style={{ padding: 18, display: "grid", gap: 12 }} role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} h={18} w={`${92 - (i % 3) * 14}%`} />)}
    </div>
  );
}
export function ErrorBox({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="alert alert-error" role="alert">
      <span className="row"><Icon name="alert" /> {error}</span>
      {onRetry && <button className="btn btn-sm" onClick={onRetry}><Icon name="refresh" size={15} /> Try again</button>}
    </div>
  );
}
export function Empty({ title, children, icon = "sparkle" }: { title: string; children?: ReactNode; icon?: string }) {
  return (
    <div className="empty">
      <div className="empty-ico"><Icon name={icon} size={24} /></div>
      <div className="empty-title">{title}</div>
      {children && <div className="empty-body">{children}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- layout bits
export function PageHeader({ title, subtitle, actions, eyebrow }: { title: string; subtitle?: ReactNode; actions?: ReactNode; eyebrow?: string }) {
  return (
    <div className="page-header">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

/** Pill tabs with a sliding highlight. */
export function Tabs<T extends string>({ value, onChange, items, id }: {
  value: T; onChange: (v: T) => void; items: { value: T; label: string; count?: number }[]; id: string;
}) {
  return (
    <div className="tabs" role="tablist">
      {items.map((it) => {
        const on = it.value === value;
        return (
          <button key={it.value} role="tab" aria-selected={on} className={`tab${on ? " active" : ""}`} onClick={() => onChange(it.value)}>
            {on && <motion.span layoutId={`tabpill-${id}`} className="tab-pill" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
            {it.label}
            {it.count !== undefined && <span className="count">{it.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function PasswordInput({ value, onChange, autoComplete, id, invalid, autoFocus, placeholder }: {
  value: string; onChange: (v: string) => void; autoComplete: string; id?: string; invalid?: boolean; autoFocus?: boolean; placeholder?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="pw">
      <input id={id} type={show ? "text" : "password"} value={value} autoComplete={autoComplete} autoFocus={autoFocus}
        placeholder={placeholder} aria-invalid={invalid || undefined} onChange={(e) => onChange(e.target.value)} />
      <button type="button" className="icon-btn plain" aria-label={show ? "Hide password" : "Show password"} onClick={() => setShow((s) => !s)}>
        <Icon name={show ? "eyeOff" : "eye"} size={17} />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- overlays
export function Modal({ title, onClose, children, footer, wide }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <motion.div className="modal-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <motion.div className={`modal${wide ? " modal-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}
        initial={{ opacity: 0, y: 24, scale: .97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 16, scale: .98 }}
        transition={{ type: "spring", stiffness: 380, damping: 32 }}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn plain" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </motion.div>
    </motion.div>
  );
}

export function Drawer({ open, onClose, title, subtitle, children, footer }: {
  open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div key="bd" className="drawer-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.aside key="dr" className="drawer" role="dialog" aria-modal="true" initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 340, damping: 36 }}>
            <div className="drawer-head">
              <div style={{ minWidth: 0 }}>{typeof title === "string" ? <h2>{title}</h2> : title}{subtitle && <div className="muted small" style={{ marginTop: 4 }}>{subtitle}</div>}</div>
              <button className="icon-btn plain" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
            </div>
            <div className="drawer-body">{children}</div>
            {footer && <div className="drawer-foot">{footer}</div>}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

export function Confirm({ title, message, confirmLabel, danger, onConfirm, onClose, children }: {
  title: string; message: ReactNode; confirmLabel: string; danger?: boolean;
  onConfirm: () => Promise<void> | void; onClose: () => void; children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose} disabled={busy}>Back</button>
      <button className={`btn ${danger ? "btn-danger" : "btn-success"}`} disabled={busy}
        onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }}>
        {busy ? "Working…" : confirmLabel}
      </button>
    </>}>
      <p className="muted" style={{ marginBottom: children ? 14 : 0 }}>{message}</p>
      {children}
    </Modal>
  );
}

export function Pager({ total, limit, offset, onChange }: {
  total: number; limit: number; offset: number; onChange: (offset: number) => void;
}) {
  if (total <= limit) return <div className="pager muted small">{total} {total === 1 ? "row" : "rows"}</div>;
  const page = Math.floor(offset / limit) + 1;
  const pages = Math.ceil(total / limit);
  return (
    <div className="pager">
      <span className="muted small">{offset + 1}–{Math.min(offset + limit, total)} of {total}</span>
      <button className="icon-btn" aria-label="Previous page" disabled={page <= 1} onClick={() => onChange(offset - limit)}><Icon name="chevronLeft" /></button>
      <span className="muted small">Page {page} / {pages}</span>
      <button className="icon-btn" aria-label="Next page" disabled={page >= pages} onClick={() => onChange(offset + limit)}><Icon name="chevronRight" /></button>
    </div>
  );
}

// ---------------------------------------------------------------- toasts
interface Toast { id: number; kind: "success" | "error" | "info"; text: string }
const ToastCtx = createContext<(kind: Toast["kind"], text: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((kind: Toast["kind"], text: string) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, kind, text }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), kind === "error" ? 7000 : 4200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        <AnimatePresence initial={false}>
          {items.map((t) => (
            <motion.div key={t.id} layout className={`toast toast-${t.kind}`} onClick={() => setItems((x) => x.filter((y) => y.id !== t.id))}
              initial={{ opacity: 0, x: 40, scale: .96 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, x: 40, scale: .96 }}>
              <span className="toast-ico"><Icon name={t.kind === "success" ? "check" : t.kind === "error" ? "x" : "info"} size={13} strokeWidth={3} /></span>
              <span>{t.text}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastCtx.Provider>
  );
}
export function useToast() { return useContext(ToastCtx); }

// ---------------------------------------------------------------- data loading
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    fn().then((d) => { if (alive) { setData(d); setError(null); } })
      .catch((e: Error) => { if (alive) setError(e.message || "Something went wrong."); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, loading, reload: () => setTick((t) => t + 1), setData };
}

// ---------------------------------------------------------------- motion helpers
/** Counts up to the value (or from the previous value) in ~0.8 s. */
export function CountUp({ value, decimals = 0, suffix = "" }: { value: number; decimals?: number; suffix?: string }) {
  const [shown, setShown] = useState(prefersReducedMotion() ? value : 0);
  const from = useRef(0);
  useEffect(() => {
    if (prefersReducedMotion()) { setShown(value); return; }
    const start = performance.now(), a = from.current, dur = 800;
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - k, 3);
      setShown(a + (value - a) * eased);
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{shown.toFixed(decimals)}{suffix}</>;
}

export const fadeUp = {
  hidden: { opacity: 0, y: 14 },
  show: (i = 0) => ({ opacity: 1, y: 0, transition: { delay: Math.min(i, 10) * 0.045, duration: 0.4, ease: [0.2, 0.8, 0.2, 1] } }),
};

/** A KPI tile: label, animated value, optional hint, icon and accent colour. Clickable when onClick is given. */
export function Kpi({ label, value, hint, tone = "blue", icon, onClick, index = 0, loading }: {
  label: string; value: number | undefined; hint?: string; tone?: string; icon?: string; onClick?: () => void; index?: number; loading?: boolean;
}) {
  const Tag = onClick ? motion.button : motion.div;
  return (
    <Tag className={`kpi k-${tone}`} onClick={onClick} variants={fadeUp} initial="hidden" animate="show" custom={index}
      whileHover={onClick ? { y: -3 } : undefined}>
      <div className="kpi-top">
        <span className="kpi-label">{label}</span>
        {icon && <span className="kpi-icon"><Icon name={icon} size={16} /></span>}
      </div>
      <span className="kpi-value">{loading && value === undefined ? <Skeleton h={28} w={56} /> : <CountUp value={value ?? 0} />}</span>
      {hint && <span className="kpi-hint">{hint}</span>}
    </Tag>
  );
}
