import type { DisplayStatus, Priority, Role } from "./api";

let TZ = "Asia/Kolkata";
export function setTimezone(tz: string) { TZ = tz || "Asia/Kolkata"; }

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Admin", manager: "Manager", team_leader: "Team Leader", employee: "User",
};
export const STATUS_LABELS: Record<string, string> = {
  not_started: "Not Started", in_progress: "In Progress", completed: "Completed", overdue: "Overdue",
  cancelled: "Cancelled", pending: "Pending",
};
export const PRIORITY_LABELS: Record<Priority, string> = { low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };
export const KIND_LABELS: Record<string, string> = {
  assignment: "Assignment", assignment_confirmation: "Assigner confirmation", reminder_1: "Reminder 1", reminder_2: "Reminder 2", reminder_3: "Final reminder",
  escalation: "Escalation", completion_ack: "Completion reply",
  completion_creator: "Completed (to creator)", completion_manager: "Completed (to manager)",
};
export const NOTIF_STATUS_LABELS: Record<string, string> = {
  queued: "Queued", sending: "Sending", sent: "Sent", delivered: "Delivered", read: "Read", failed: "Failed",
  cancelled: "Cancelled", skipped: "Skipped",
};

const dtf = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-IN", { timeZone: TZ, ...opts });

export function fmtDateTime(v: string | null | undefined): string {
  if (!v) return "—";
  return dtf({ day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true })
    .format(new Date(v)).replace(",", "");
}
export function fmtDate(v: string | null | undefined): string {
  if (!v) return "—";
  return dtf({ day: "2-digit", month: "short", year: "numeric" }).format(new Date(v));
}

/** "2 h 5 min ago" / "in 3 h" */
export function relative(v: string | null | undefined): string {
  if (!v) return "";
  const diff = new Date(v).getTime() - Date.now();
  const mins = Math.round(Math.abs(diff) / 60000);
  let s: string;
  if (mins < 1) return "just now";
  if (mins < 60) s = `${mins} min`;
  else if (mins < 60 * 48) s = `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ""}`;
  else s = `${Math.round(mins / 1440)} days`;
  return diff < 0 ? `${s} ago` : `in ${s}`;
}

// ---------------------------------------------------------------- org-timezone <-> ISO for date/time inputs
function partsIn(d: Date) {
  const p = Object.fromEntries(dtf({ year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
    minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  return p as Record<string, string>;
}

function offsetMinutes(d: Date): number {
  const p = partsIn(d);
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return Math.round((asUtc - d.getTime()) / 60000);
}

/** date "2026-12-21" + time "17:00" in the org timezone -> ISO string with offset. */
export function toIso(date: string, time: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = (time || "00:00").split(":").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm));
  const off = offsetMinutes(new Date(guess.getTime() - offsetMinutes(guess) * 60000));
  return new Date(guess.getTime() - off * 60000).toISOString();
}

/** ISO -> {date, time} in the org timezone, for filling inputs. */
export function fromIso(v: string | null | undefined): { date: string; time: string } {
  const d = v ? new Date(v) : new Date();
  const p = partsIn(d);
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour.padStart(2, "0")}:${p.minute}` };
}

export function todayIso(addDays = 0): string {
  return fromIso(new Date(Date.now() + addDays * 86400000).toISOString()).date;
}

export function statusClass(s: DisplayStatus | string): string {
  return `badge badge-${s}`;
}
export function priorityClass(p: Priority | string): string {
  return `badge prio-${p}`;
}
export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]!.toUpperCase()).join("");
}

export const TEAM_LABELS: Record<string, string> = {
  management: "Management", sales: "Sales Team", operations: "Operations Team",
};
