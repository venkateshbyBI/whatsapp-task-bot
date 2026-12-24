import { useMemo, useRef, useState } from "react";
import { motion, Variants } from "framer-motion";
import { prefersReducedMotion } from "../theme";

export interface Slice { label: string; value: number; color: string; onClick?: () => void }

/** Donut with an animated sweep, hover highlight and a centre label. */
export function Donut({ data, size = 170, thickness = 22, center, sub }: {
  data: Slice[]; size?: number; thickness?: number; center?: string; sub?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const total = data.reduce((a, d) => a + d.value, 0);
  const r = (size - thickness) / 2, c = 2 * Math.PI * r;
  let acc = 0;
  const reduce = prefersReducedMotion();
  return (
    <div className="donut-wrap">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={data.map((d) => `${d.label} ${d.value}`).join(", ")}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-hover)" strokeWidth={thickness} />
        {total > 0 && data.map((d, i) => {
          const len = (d.value / total) * c;
          const off = acc;
          acc += len;
          if (d.value === 0) return null;
          return (
            <motion.circle key={d.label} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={d.color}
              strokeWidth={hover === i ? thickness + 6 : thickness} strokeLinecap="butt"
              strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-off} transform={`rotate(-90 ${size / 2} ${size / 2})`}
              initial={reduce ? false : { strokeDasharray: `0 ${c}` }} animate={{ strokeDasharray: `${len} ${c - len}` }}
              transition={{ duration: 0.9, delay: i * 0.08, ease: [0.2, 0.8, 0.2, 1] }}
              style={{ cursor: d.onClick ? "pointer" : "default", transition: "stroke-width .15s" }}
              onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={d.onClick} />
          );
        })}
        <text x="50%" y="48%" textAnchor="middle" className="donut-center" style={{ fontSize: size * 0.17, fill: "var(--text)", fontFamily: "var(--font-display)", fontWeight: 700 }}>
          {hover !== null ? data[hover].value : center ?? total}
        </text>
        <text x="50%" y="62%" textAnchor="middle" style={{ fontSize: 11.5, fill: "var(--muted)" }}>
          {hover !== null ? data[hover].label : sub ?? "Total"}
        </text>
      </svg>
      <div className="legend">
        {data.map((d, i) => (
          <div key={d.label} className="legend-item" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
            style={{ cursor: d.onClick ? "pointer" : "default", opacity: hover === null || hover === i ? 1 : .55 }} onClick={d.onClick}>
            <span className="sw" style={{ background: d.color }} /> {d.label}
            <b>{d.value}{total ? <span className="muted" style={{ fontWeight: 500 }}> · {Math.round((100 * d.value) / total)}%</span> : null}</b>
          </div>
        ))}
      </div>
    </div>
  );
}

const DRAW = { hidden: { pathLength: 0 }, show: { pathLength: 1 } } as unknown as Variants;

export interface Series { name: string; color: string; values: number[] }

/** Smooth multi-series area/line chart with a hover crosshair and tooltip. */
export function LineChart({ labels, series, height = 220 }: { labels: string[]; series: Series[]; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const W = 640, H = height, pl = 34, pr = 12, pt = 12, pb = 28;
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const nice = Math.ceil(max / 4) * 4 || 4;
  const n = Math.max(labels.length, 1);
  const x = (i: number) => pl + (n === 1 ? (W - pl - pr) / 2 : (i * (W - pl - pr)) / (n - 1));
  const y = (v: number) => pt + (H - pt - pb) * (1 - v / nice);
  const path = (vals: number[]) => {
    if (!vals.length) return "";
    let d = `M ${x(0)} ${y(vals[0])}`;
    for (let i = 1; i < vals.length; i++) {
      const x0 = x(i - 1), x1 = x(i), cx = (x0 + x1) / 2;
      d += ` C ${cx} ${y(vals[i - 1])}, ${cx} ${y(vals[i])}, ${x1} ${y(vals[i])}`;
    }
    return d;
  };
  const step = Math.max(1, Math.ceil(n / 8));
  const reduce = prefersReducedMotion();
  const onMove = (e: React.PointerEvent) => {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - pl) / (W - pl - pr)) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };
  return (
    <div className="chart-box" ref={box}>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img"
        aria-label={series.map((s) => `${s.name}: ${s.values.join(", ")}`).join("; ")}>
        <defs>
          {series.map((s, i) => (
            <linearGradient key={i} id={`lg-${i}-${s.name.replace(/\W/g, "")}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity=".35" />
              <stop offset="100%" stopColor={s.color} stopOpacity="0" />
            </linearGradient>
          ))}
        </defs>
        {[0, 1, 2, 3, 4].map((k) => {
          const v = (nice / 4) * k;
          return (
            <g key={k}>
              <line className="grid-line" x1={pl} x2={W - pr} y1={y(v)} y2={y(v)} />
              <text x={pl - 8} y={y(v) + 4} textAnchor="end">{v}</text>
            </g>
          );
        })}
        {labels.map((l, i) => (i % step === 0 || i === n - 1) && (
          <text key={i} x={x(i)} y={H - 8} textAnchor="middle">{l}</text>
        ))}
        {series.map((s, si) => (
          <g key={s.name}>
            {si === 0 && s.values.length > 1 && (
              <motion.path d={`${path(s.values)} L ${x(n - 1)} ${y(0)} L ${x(0)} ${y(0)} Z`} fill={`url(#lg-${si}-${s.name.replace(/\W/g, "")})`}
                initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: .8 }} />
            )}
            <motion.path d={path(s.values)} fill="none" stroke={s.color} strokeWidth={2.6} strokeLinecap="round"
              variants={DRAW} initial={reduce ? false : "hidden"} animate="show" transition={{ duration: 1.1, delay: si * .15, ease: "easeInOut" }} />
            {s.values.map((v, i) => (
              <circle key={i} cx={x(i)} cy={y(v)} r={hover === i ? 5 : n <= 14 ? 3 : 0} fill={s.color} stroke="var(--surface-solid)" strokeWidth={2} />
            ))}
          </g>
        ))}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={pt} y2={H - pb} stroke="var(--line-strong)" />}
      </svg>
      {hover !== null && (
        <div className="chart-tip" style={{ left: `${(x(hover) / W) * 100}%`, top: `${(Math.min(...series.map((s) => y(s.values[hover] ?? 0))) / H) * 100}%` }}>
          <div className="muted small">{labels[hover]}</div>
          {series.map((s) => <div key={s.name}><span className="dot" style={{ color: s.color }} /> {s.name}: <b>{s.values[hover] ?? 0}</b></div>)}
        </div>
      )}
    </div>
  );
}

/** Half-ring gauge for a percentage. */
export function Gauge({ value, label, size = 180, color = "url(#gauge-grad)" }: { value: number | null; label: string; size?: number; color?: string }) {
  const v = value === null ? 0 : Math.max(0, Math.min(100, value));
  const r = size / 2 - 14, cx = size / 2, cy = size / 2 + 4;
  const arc = Math.PI * r;
  return (
    <svg width={size} height={size / 2 + 34} viewBox={`0 0 ${size} ${size / 2 + 34}`} role="img" aria-label={`${label} ${value ?? "no data"}%`}>
      <defs>
        <linearGradient id="gauge-grad" x1="0" x2="1">
          <stop offset="0%" stopColor="#F15A24" /><stop offset="55%" stopColor="#8B5CF6" /><stop offset="100%" stopColor="#10B981" />
        </linearGradient>
      </defs>
      <path d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`} fill="none" stroke="var(--surface-hover)" strokeWidth={16} strokeLinecap="round" />
      <motion.path d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`} fill="none" stroke={color} strokeWidth={16} strokeLinecap="round"
        strokeDasharray={arc} initial={{ strokeDashoffset: arc }} animate={{ strokeDashoffset: arc * (1 - v / 100) }} transition={{ duration: 1.1, ease: [0.2, 0.8, 0.2, 1] }} />
      <text x={cx} y={cy - 8} textAnchor="middle" style={{ fontSize: 28, fontWeight: 700, fill: "var(--text)", fontFamily: "var(--font-display)" }}>
        {value === null ? "—" : `${Math.round(v)}%`}
      </text>
      <text x={cx} y={cy + 22} textAnchor="middle" style={{ fontSize: 12, fill: "var(--muted)" }}>{label}</text>
    </svg>
  );
}

export interface StackRow { key: string; label: string; parts: { value: number; cls: string; name: string }[]; total: number; onClick?: () => void }

/** Horizontal stacked bars with hover tooltips. */
export function StackedBars({ rows, max: maxIn }: { rows: StackRow[]; max?: number }) {
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const max = useMemo(() => maxIn ?? Math.max(1, ...rows.map((r) => r.total)), [rows, maxIn]);
  const box = useRef<HTMLDivElement>(null);
  const reduce = prefersReducedMotion();
  return (
    <div className="hbars chart-box" ref={box} onPointerLeave={() => setTip(null)}>
      {rows.map((r, i) => (
        <div key={r.key} className="hbar-row" style={{ cursor: r.onClick ? "pointer" : "default" }} onClick={r.onClick}>
          <div className="hbar-label" title={r.label}>{r.label}</div>
          <div className="hbar-track">
            <motion.div className="hbar" initial={reduce ? false : { width: 0 }} animate={{ width: `${(100 * r.total) / max}%` }}
              transition={{ duration: .8, delay: Math.min(i, 12) * .04, ease: [0.2, 0.8, 0.2, 1] }}>
              {r.parts.map((p) => p.value > 0 && (
                <span key={p.name} className={p.cls} style={{ flex: p.value }}
                  onPointerMove={(e) => {
                    const b = box.current!.getBoundingClientRect();
                    setTip({ x: e.clientX - b.left, y: e.clientY - b.top, text: `${r.label} · ${p.name}: ${p.value}` });
                  }} />
              ))}
            </motion.div>
          </div>
          <div className="hbar-num">{r.total}</div>
        </div>
      ))}
      {tip && <div className="chart-tip" style={{ left: tip.x, top: tip.y }}>{tip.text}</div>}
    </div>
  );
}

/** Vertical bars for a time series (daily / weekly / monthly). */
export function ColumnChart({ labels, series, height = 230 }: { labels: string[]; series: Series[]; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 640, H = height, pl = 34, pr = 10, pt = 12, pb = 30;
  const totals = labels.map((_, i) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0));
  const max = Math.max(1, ...totals);
  const nice = Math.ceil(max / 4) * 4 || 4;
  const n = Math.max(labels.length, 1);
  const bw = Math.min(42, ((W - pl - pr) / n) * 0.62);
  const cx = (i: number) => pl + ((i + 0.5) * (W - pl - pr)) / n;
  const y = (v: number) => pt + (H - pt - pb) * (1 - v / nice);
  const step = Math.max(1, Math.ceil(n / 10));
  const reduce = prefersReducedMotion();
  return (
    <div className="chart-box">
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} onPointerLeave={() => setHover(null)} role="img" aria-label="Tasks over time">
        {[0, 1, 2, 3, 4].map((k) => {
          const v = (nice / 4) * k;
          return <g key={k}><line className="grid-line" x1={pl} x2={W - pr} y1={y(v)} y2={y(v)} /><text x={pl - 8} y={y(v) + 4} textAnchor="end">{v}</text></g>;
        })}
        {labels.map((l, i) => {
          let base = 0;
          return (
            <g key={i} onPointerEnter={() => setHover(i)}>
              <rect x={cx(i) - (W - pl - pr) / n / 2} y={pt} width={(W - pl - pr) / n} height={H - pt - pb} fill={hover === i ? "var(--surface-hover)" : "transparent"} />
              {series.map((s, si) => {
                const v = s.values[i] ?? 0;
                const y0 = y(base), y1 = y(base + v);
                base += v;
                return v > 0 && (
                  <motion.rect key={si} x={cx(i) - bw / 2} width={bw} rx={si === series.length - 1 ? 5 : 0} fill={s.color}
                    initial={reduce ? false : { y: y(0), height: 0 }} animate={{ y: y1, height: Math.max(0, y0 - y1) }}
                    transition={{ duration: .7, delay: Math.min(i, 20) * .03, ease: [0.2, 0.8, 0.2, 1] }} />
                );
              })}
              {(i % step === 0 || i === n - 1) && <text x={cx(i)} y={H - 10} textAnchor="middle">{l}</text>}
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="chart-tip" style={{ left: `${(cx(hover) / W) * 100}%`, top: `${(y(totals[hover]) / H) * 100}%` }}>
          <div className="muted small">{labels[hover]}</div>
          {series.map((s) => <div key={s.name}><span className="dot" style={{ color: s.color }} /> {s.name}: <b>{s.values[hover] ?? 0}</b></div>)}
        </div>
      )}
    </div>
  );
}
