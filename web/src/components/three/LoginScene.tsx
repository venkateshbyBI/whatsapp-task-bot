import { useMemo, useRef } from "react";
import { Canvas, useFrame, useLoader } from "@react-three/fiber";
import { Float, RoundedBox, Sparkles } from "@react-three/drei";
import * as THREE from "three";
import { BRAND, dprCap } from "./common";
import type { SceneFlags } from "./Lazy3D";

/** The real Foresight logo on a floating, glowing glass tile. */
function LogoTile() {
  const tex = useLoader(THREE.TextureLoader, "/foresight-mark.png");
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const glow = useMemo(() => glowTexture("#F15A24"), []);
  return (
    <Float speed={1.4} rotationIntensity={0.35} floatIntensity={0.6}>
      <group>
        {/* glow halo */}
        <mesh position={[0, 0, -0.32]}>
          <planeGeometry args={[3.6, 3.6]} />
          <meshBasicMaterial transparent opacity={0.55} depthWrite={false} blending={THREE.AdditiveBlending}
            map={glow} />
        </mesh>
        <RoundedBox args={[2.2, 2.2, 0.32]} radius={0.22} smoothness={5}>
          <meshPhysicalMaterial color="#ffffff" roughness={0.18} metalness={0.05} clearcoat={1} clearcoatRoughness={0.15} />
        </RoundedBox>
        <mesh position={[0, 0, 0.165]}>
          <planeGeometry args={[1.86, 1.86]} />
          <meshBasicMaterial map={tex} transparent toneMapped={false} />
        </mesh>
        {/* orange rim */}
        <mesh position={[0, 0, -0.02]}>
          <torusGeometry args={[1.62, 0.025, 12, 96]} />
          <meshBasicMaterial color={BRAND.orange} toneMapped={false} />
        </mesh>
      </group>
    </Float>
  );
}

function glowTexture(color: string): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, color);
  grd.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const SHAPES: { kind: "ico" | "torus" | "oct" | "cap" | "box"; pos: [number, number, number]; color: string; s: number; speed: number }[] = [
  { kind: "torus", pos: [-2.6, 1.9, -1.2], color: BRAND.blue, s: 0.62, speed: 1.1 },
  { kind: "ico", pos: [2.4, 1.9, -1.6], color: BRAND.purple, s: 0.62, speed: 1.4 },
  { kind: "oct", pos: [-2.7, -0.5, -0.6], color: BRAND.orange, s: 0.5, speed: 1.7 },
  { kind: "cap", pos: [2.3, -1.4, -0.4], color: BRAND.green, s: 0.38, speed: 1.2 },
  { kind: "box", pos: [0.9, 2.7, -2.6], color: BRAND.amber, s: 0.42, speed: 1.0 },
  { kind: "ico", pos: [1.4, -2.5, -2.2], color: BRAND.blue, s: 0.34, speed: 1.9 },
  { kind: "torus", pos: [3.1, 0.3, -3.2], color: BRAND.orange, s: 0.42, speed: 1.3 },
  { kind: "oct", pos: [-3.4, 2.6, -3.0], color: BRAND.purple, s: 0.44, speed: 1.5 },
];

function Shape({ kind, color, s }: { kind: string; color: string; s: number }) {
  const geo = (() => {
    switch (kind) {
      case "torus": return <torusGeometry args={[s, s * 0.34, 20, 48]} />;
      case "ico": return <icosahedronGeometry args={[s, 0]} />;
      case "oct": return <octahedronGeometry args={[s, 0]} />;
      case "cap": return <capsuleGeometry args={[s * 0.6, s * 1.4, 6, 16]} />;
      default: return <boxGeometry args={[s * 1.3, s * 1.3, s * 1.3]} />;
    }
  })();
  return (
    <mesh>
      {geo}
      <meshPhysicalMaterial color={color} roughness={0.25} metalness={0.35} clearcoat={0.8} emissive={color} emissiveIntensity={0.18}
        flatShading={kind === "ico" || kind === "oct"} />
    </mesh>
  );
}

/** Group that follows the pointer gently (parallax). */
function Rig({ children, still }: { children: React.ReactNode; still: boolean }) {
  const g = useRef<THREE.Group>(null);
  useFrame((state) => {
    if (!g.current || still) return;
    const { x, y } = state.pointer;
    g.current.rotation.y += (x * 0.28 - g.current.rotation.y) * 0.05;
    g.current.rotation.x += (-y * 0.18 - g.current.rotation.x) * 0.05;
    g.current.position.x += (x * 0.35 - g.current.position.x) * 0.04;
  });
  return <group ref={g}>{children}</group>;
}

export default function LoginScene({ active, still, compact }: SceneFlags & { compact?: boolean }) {
  return (
    <Canvas className="scene-canvas" dpr={dprCap()} frameloop={active && !still ? "always" : "demand"}
      camera={{ position: [0, 0, compact ? 9.5 : 7.4], fov: 45 }} gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
      eventSource={document.body} eventPrefix="client">
      <ambientLight intensity={0.55} />
      <directionalLight position={[4, 6, 6]} intensity={1.5} />
      <pointLight position={[-5, -2, 3]} intensity={30} color={BRAND.orange} />
      <pointLight position={[5, 3, 2]} intensity={24} color={BRAND.blue} />
      <Rig still={still}>
        <group scale={0.72} position={[0, 0.7, 0]}><LogoTile /></group>
        {SHAPES.map((s, i) => (
          <Float key={i} speed={still ? 0 : s.speed} rotationIntensity={still ? 0 : 1.2} floatIntensity={still ? 0 : 1.1} position={s.pos}>
            <Shape kind={s.kind} color={s.color} s={s.s} />
          </Float>
        ))}
        {!still && <Sparkles count={compact ? 40 : 80} scale={[12, 7, 6]} size={2.2} speed={0.35} color="#ffb48f" opacity={0.7} />}
      </Rig>
    </Canvas>
  );
}
