import { useEffect } from "react";
import { useThree } from "@react-three/fiber";

export { BRAND } from "../brand";

/** Re-render a "demand" canvas whenever the theme changes (materials read CSS-driven props). */
export function useInvalidateOn(dep: unknown) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => { invalidate(); }, [dep, invalidate]);
}

/** Smoothly approaches target; returns true while still moving (so the caller keeps requesting frames). */
export function approach(cur: { value: number }, target: number, k: number, eps = 1e-3): boolean {
  const d = target - cur.value;
  if (Math.abs(d) < eps) { cur.value = target; return false; }
  cur.value += d * k;
  return true;
}

/** Device-aware pixel ratio cap. */
export function dprCap(): [number, number] {
  const mobile = typeof window !== "undefined" && window.innerWidth < 760;
  return mobile ? [1, 1.25] : [1, 1.75];
}
