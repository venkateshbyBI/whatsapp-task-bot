import { useState } from "react";
import { todayIso } from "../format";
import { Icon } from "./icons";

export type Preset = "7d" | "30d" | "90d" | "month" | "all" | "custom";
export const PRESET_LABELS: Record<Preset, string> = {
  "7d": "Last 7 days", "30d": "Last 30 days", "90d": "Last 90 days", month: "This month", all: "All time", custom: "Custom",
};

/** Turns a preset into the created-date range the API expects (YYYY-MM-DD in the org timezone). */
export function presetRange(p: Preset, custom?: { from: string; to: string }): { from: string; to: string } {
  switch (p) {
    case "7d": return { from: todayIso(-6), to: todayIso() };
    case "30d": return { from: todayIso(-29), to: todayIso() };
    case "90d": return { from: todayIso(-89), to: todayIso() };
    case "month": return { from: `${todayIso().slice(0, 8)}01`, to: todayIso() };
    case "custom": return custom ?? { from: "", to: "" };
    default: return { from: "", to: "" };
  }
}

/** Date-range picker: preset select plus from/to inputs when "Custom" is chosen. */
export function DateRange({ preset, onPreset, from, to, onCustom, presets = ["7d", "30d", "90d", "month", "all", "custom"] }: {
  preset: Preset; onPreset: (p: Preset) => void; from: string; to: string; onCustom: (r: { from: string; to: string }) => void; presets?: Preset[];
}) {
  return (
    <div className="row wrap" style={{ gap: 8 }}>
      <div className="input-icon" style={{ minWidth: 170 }}>
        <Icon name="calendar" size={16} />
        <select value={preset} onChange={(e) => onPreset(e.target.value as Preset)} aria-label="Date range" style={{ paddingLeft: 38, width: "100%" }}>
          {presets.map((p) => <option key={p} value={p}>{PRESET_LABELS[p]}</option>)}
        </select>
      </div>
      {preset === "custom" && (
        <>
          <input type="date" value={from} max={to || undefined} aria-label="From date" onChange={(e) => onCustom({ from: e.target.value, to })} />
          <input type="date" value={to} min={from || undefined} aria-label="To date" onChange={(e) => onCustom({ from, to: e.target.value })} />
        </>
      )}
    </div>
  );
}

/** Preset + custom range state in one hook. */
export function useDateRange(initial: Preset = "30d") {
  const [preset, setPreset] = useState<Preset>(initial);
  const [custom, setCustom] = useState<{ from: string; to: string }>({ from: todayIso(-29), to: todayIso() });
  const range = presetRange(preset, custom);
  return { preset, setPreset, custom, setCustom, ...range };
}

/** Lists each day/week/month between from and to so charts show empty periods too. */
export function fillPeriods(keys: Map<string, number[]>, from: string, to: string, group: "day" | "week" | "month", width: number): { key: string; vals: number[] }[] {
  if (!from || !to) return [...keys.entries()].sort().map(([key, vals]) => ({ key, vals }));
  const out: { key: string; vals: number[] }[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  if (group === "week") { const dow = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - dow); }
  if (group === "month") d.setUTCDate(1);
  for (let i = 0; d <= end && i < 400; i++) {
    const key = d.toISOString().slice(0, 10);
    out.push({ key, vals: keys.get(key) ?? Array(width).fill(0) });
    if (group === "day") d.setUTCDate(d.getUTCDate() + 1);
    else if (group === "week") d.setUTCDate(d.getUTCDate() + 7);
    else d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function shortPeriod(key: string, group: "day" | "week" | "month"): string {
  const [y, m, d] = key.split("-").map(Number);
  if (group === "month") return `${MONTHS[m - 1]} ${String(y).slice(2)}`;
  return `${d} ${MONTHS[m - 1]}`;
}
