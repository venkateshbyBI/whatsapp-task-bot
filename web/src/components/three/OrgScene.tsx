import { useMemo, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { BRAND, dprCap } from "./common";
import type { SceneFlags } from "./Lazy3D";

export interface OrgNode3D { id: string; name: string; role: "admin" | "manager" | "team_leader" | "employee"; parent: string | null; sub?: string }

const ROLE_COLOR: Record<OrgNode3D["role"], string> = {
  admin: BRAND.orange, manager: BRAND.purple, team_leader: BRAND.blue, employee: BRAND.slate,
};

/** Lays the hierarchy out as tiers: roots on top, each tier spread on an arc so the view has depth. */
function layout(nodes: OrgNode3D[]) {
  const ids = new Set(nodes.map((n) => n.id));
  const kids = new Map<string, OrgNode3D[]>();
  const roots: OrgNode3D[] = [];
  for (const n of nodes) {
    if (n.parent && ids.has(n.parent) && n.parent !== n.id) {
      if (!kids.has(n.parent)) kids.set(n.parent, []);
      kids.get(n.parent)!.push(n);
    } else roots.push(n);
  }
  // leaf-count widths so subtrees don't overlap
  const width = new Map<string, number>();
  const seen = new Set<string>();
  const w = (n: OrgNode3D): number => {
    if (seen.has(n.id)) return 1;
    seen.add(n.id);
    const c = kids.get(n.id) ?? [];
    const v = c.length ? c.reduce((a, k) => a + w(k), 0) : 1;
    width.set(n.id, v);
    return v;
  };
  const total = roots.reduce((a, r) => a + w(r), 0) || 1;
  const pos = new Map<string, THREE.Vector3>();
  const place = (n: OrgNode3D, depth: number, from: number, visited: Set<string>) => {
    if (visited.has(n.id)) return;
    visited.add(n.id);
    const wn = width.get(n.id) ?? 1;
    const x = (from + wn / 2 - total / 2) * 4.4;
    pos.set(n.id, new THREE.Vector3(x, 3 - depth * 2.4, -(x * x) / 80));
    let f = from;
    for (const k of kids.get(n.id) ?? []) { place(k, depth + 1, f, visited); f += width.get(k.id) ?? 1; }
  };
  let f = 0;
  const visited = new Set<string>();
  for (const r of roots) { place(r, 0, f, visited); f += width.get(r.id) ?? 1; }
  const maxDepth = Math.max(0, ...[...pos.values()].map((p) => (3 - p.y) / 2.4));
  return { pos, maxDepth, total };
}

function Links({ nodes, pos }: { nodes: OrgNode3D[]; pos: Map<string, THREE.Vector3> }) {
  const geo = useMemo(() => {
    const pts: number[] = [];
    for (const n of nodes) {
      const a = n.parent ? pos.get(n.parent) : undefined, b = pos.get(n.id);
      if (a && b) pts.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [nodes, pos]);
  return (
    <lineSegments geometry={geo}>
      <lineBasicMaterial color="#7f93b3" transparent opacity={0.55} />
    </lineSegments>
  );
}

export default function OrgScene({ nodes, onSelect, active, still }: SceneFlags & { nodes: OrgNode3D[]; onSelect?: (id: string) => void }) {
  const { pos, maxDepth, total } = useMemo(() => layout(nodes), [nodes]);
  const [hover, setHover] = useState<string | null>(null);
  const cy = 3 - maxDepth * 1.2;
  const dist = Math.max(8, total * 3.4, maxDepth * 3 + 4);
  return (
    <Canvas className="scene-canvas" dpr={dprCap()} frameloop={active ? "demand" : "never"}
      camera={{ position: [0, cy + 1.2, dist], fov: 45 }} gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
      onPointerMissed={() => setHover(null)}>
      <ambientLight intensity={0.75} />
      <directionalLight position={[4, 8, 8]} intensity={1.4} />
      <pointLight position={[-6, 2, 4]} intensity={22} color={BRAND.orange} />
      <pointLight position={[6, -2, 4]} intensity={18} color={BRAND.blue} />
      <Links nodes={nodes} pos={pos} />
      {nodes.map((n) => {
        const p = pos.get(n.id);
        if (!p) return null;
        const c = ROLE_COLOR[n.role];
        const big = n.role === "admin" ? 0.5 : n.role === "manager" ? 0.42 : n.role === "team_leader" ? 0.36 : 0.3;
        const on = hover === n.id;
        return (
          <group key={n.id} position={p}>
            <mesh scale={on ? 1.25 : 1}
              onPointerOver={(e) => { e.stopPropagation(); setHover(n.id); document.body.style.cursor = "pointer"; }}
              onPointerOut={() => { setHover(null); document.body.style.cursor = ""; }}
              onClick={(e) => { e.stopPropagation(); onSelect?.(n.id); }}>
              <sphereGeometry args={[big, 32, 24]} />
              <meshPhysicalMaterial color={c} roughness={0.25} metalness={0.3} clearcoat={1} emissive={c} emissiveIntensity={on ? 0.55 : 0.2} />
            </mesh>
            <Html position={[0, -big - 0.12, 0]} center distanceFactor={14} zIndexRange={[5, 0]} style={{ pointerEvents: "none" }}>
              <div className="org-label"><b>{n.name}</b><span>{n.sub}</span></div>
            </Html>
          </group>
        );
      })}
      <OrbitControls makeDefault enablePan={false} enableDamping={!still} minDistance={4} maxDistance={60}
        target={[0, cy, -1]} maxPolarAngle={Math.PI * 0.62} minPolarAngle={Math.PI * 0.25} />
    </Canvas>
  );
}
