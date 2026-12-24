export { BRAND } from "../brand";

/** Device-aware pixel ratio cap. */
export function dprCap(): [number, number] {
  const mobile = typeof window !== "undefined" && window.innerWidth < 760;
  return mobile ? [1, 1.25] : [1, 1.75];
}
