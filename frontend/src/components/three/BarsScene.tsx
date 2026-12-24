import { useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html, RoundedBox } from "@react-three/drei";
import * as THREE from "three";
import { dprCap } from "./common";
import type { SceneFlags } from "./Lazy3D";

export interface Bar3D { label: string; value: number; color: string }

/** One bar that grows to its height; asks for frames only while it is moving (demand rendering). */
function Bar({ x, h, color, label, value, still }: { x: number; h: number; color: string; label: string; value: number; still: boolean }) {
  const ref = useRef<THREE.Group>(null);
  const cur = useRef(still ? h : 0.001);
  const invalidate = useThree((s) => s.invalidate);
  useFrame(() => {
    if (!ref.current) return;
    const d = h - cur.current;
    if (Math.abs(d) > 0.002) { cur.current += d * 0.12; invalidate(); } else cur.current = h;
    ref.current.scale.y = Math.max(cur.current, 0.001);
  });
  return (
    <group position={[x, 0, 0]}>
      <group ref={ref} scale={[1, still ? h : 0.001, 1]}>
        <RoundedBox args={[0.7, 1, 0.7]} radius={0.08} smoothness={4} position={[0, 0.5, 0]}>
          <meshPhysicalMaterial color={color} roughness={0.28} metalness={0.25} clearcoat={0.9} emissive={color} emissiveIntensity={0.22} />
        </RoundedBox>
      </group>
      <Html position={[0, h + 0.38, 0]} center distanceFactor={7} zIndexRange={[5, 0]} style={{ pointerEvents: "none" }}>
        <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 15, color: "var(--text)", textShadow: "0 2px 10px var(--bg)" }}>{value}</div>
      </Html>
      <Html position={[0, -0.3, 0.75]} center distanceFactor={6} zIndexRange={[5, 0]} style={{ pointerEvents: "none" }}>
        <div style={{ fontSize: 10, fontWeight: 650, color: "var(--muted)", textAlign: "center", lineHeight: 1.1, maxWidth: 70, whiteSpace: "normal" }}>{label}</div>
      </Html>
    </group>
  );
}

/** Tilts toward the pointer; renders only while the tilt is settling. */
function Tilt({ children, still }: { children: React.ReactNode; still: boolean }) {
  const g = useRef<THREE.Group>(null);
  const target = useRef({ x: 0, y: 0 });
  const invalidate = useThree((s) => s.invalidate);
  const el = useThree((s) => s.gl.domElement);
  useEffect(() => {
    if (still) return;
    const host = el.parentElement?.parentElement ?? el;
    const on = () => invalidate();
    host.addEventListener("pointermove", on);
    host.addEventListener("pointerleave", on);
    return () => { host.removeEventListener("pointermove", on); host.removeEventListener("pointerleave", on); };
  }, [el, invalidate, still]);
  useFrame((state) => {
    if (!g.current || still) return;
    target.current = { x: state.pointer.x, y: state.pointer.y };
    const ry = -0.35 + target.current.x * 0.25, rx = 0.32 - target.current.y * 0.1;
    const dy = ry - g.current.rotation.y, dx = rx - g.current.rotation.x;
    if (Math.abs(dy) + Math.abs(dx) > 0.001) {
      g.current.rotation.y += dy * 0.08;
      g.current.rotation.x += dx * 0.08;
      invalidate();
    }
  });
  return <group ref={g} rotation={[0.32, -0.35, 0]}>{children}</group>;
}

export default function BarsScene({ bars, still, active }: SceneFlags & { bars: Bar3D[] }) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  const items = useMemo(() => bars.map((b, i) => ({ ...b, x: (i - (bars.length - 1) / 2) * 1.35, h: 0.12 + (2.0 * b.value) / max })), [bars, max]);
  return (
    <Canvas className="scene-canvas" dpr={dprCap()} frameloop={active ? "demand" : "never"} camera={{ position: [0, 2.6, 8.2], fov: 38 }}
      gl={{ antialias: true, alpha: true, powerPreference: "low-power" }} onCreated={({ camera }) => camera.lookAt(0, 0.9, 0)}>
      <ambientLight intensity={0.7} />
      <directionalLight position={[3, 6, 5]} intensity={1.6} />
      <pointLight position={[-4, 3, 3]} intensity={18} color="#F15A24" />
      <pointLight position={[4, 2, 3]} intensity={14} color="#438BFA" />
      <Tilt still={still}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]}>
          <circleGeometry args={[3.1, 64]} />
          <meshStandardMaterial color="#438BFA" transparent opacity={0.10} />
        </mesh>
        <gridHelper args={[6, 12, "#5F7089", "#33435c"]} position={[0, 0, 0]} material-transparent material-opacity={0.25} />
        {items.map((b) => <Bar key={b.label} {...b} still={still} />)}
      </Tilt>
    </Canvas>
  );
}
