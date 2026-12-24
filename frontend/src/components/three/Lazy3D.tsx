import { ComponentType, lazy, ReactNode, Suspense, useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "../../theme";

/** True when the browser can create a WebGL context (cached). */
let webgl: boolean | null = null;
export function canWebGL(): boolean {
  if (webgl !== null) return webgl;
  try {
    const c = document.createElement("canvas");
    webgl = !!(window.WebGLRenderingContext && (c.getContext("webgl2") || c.getContext("webgl")));
  } catch { webgl = false; }
  return webgl;
}

/** Soft gradient orbs: the static stand-in when 3D is unavailable or still loading. */
export function StaticFallback({ variant = "brand" }: { variant?: "brand" | "cool" }) {
  const orbs = variant === "brand"
    ? [["#F15A24", "18%", "28%", 220], ["#438BFA", "62%", "58%", 260], ["#8B5CF6", "78%", "18%", 150]]
    : [["#438BFA", "30%", "40%", 200], ["#8B5CF6", "70%", "55%", 180], ["#F15A24", "55%", "20%", 110]];
  return (
    <div className="fallback-3d" aria-hidden>
      {orbs.map(([c, l, t, s], i) => (
        <span key={i} className="orb" style={{ left: l as string, top: t as string, width: s as number, height: s as number,
          background: `radial-gradient(circle at 35% 30%, ${c}, transparent 70%)`, opacity: .45 }} />
      ))}
    </div>
  );
}

/**
 * Mounts a 3D scene only when: WebGL works, it scrolls into view, and the code chunk has loaded.
 * Passes `active` (visible + tab focused) so scenes can stop rendering when unseen,
 * and `still` when the user prefers reduced motion.
 */
export function Lazy3D<P extends object>({ load, props, fallback, className, style, label }: {
  load: () => Promise<{ default: ComponentType<P & SceneFlags> }>;
  props: P; fallback?: ReactNode; className?: string; style?: React.CSSProperties; label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const [visible, setVisible] = useState(false);
  const [tabOn, setTabOn] = useState(!document.hidden);
  const [Comp] = useState(() => lazy(load) as unknown as ComponentType<Record<string, unknown>>);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => { setVisible(e.isIntersecting); if (e.isIntersecting) setSeen(true); }, { rootMargin: "120px" });
    io.observe(el);
    const vis = () => setTabOn(!document.hidden);
    document.addEventListener("visibilitychange", vis);
    return () => { io.disconnect(); document.removeEventListener("visibilitychange", vis); };
  }, []);
  const ok = canWebGL();
  const fb = fallback ?? <StaticFallback />;
  return (
    <div ref={box} className={className} style={{ position: "relative", ...style }} role="img" aria-label={label}>
      {!ok || !seen ? fb : (
        <Suspense fallback={fb}>
          <Comp {...(props as Record<string, unknown>)} active={visible && tabOn} still={prefersReducedMotion()} />
        </Suspense>
      )}
    </div>
  );
}

export interface SceneFlags { active: boolean; still: boolean }
