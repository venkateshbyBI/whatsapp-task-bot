import { useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Float, Sparkles } from "@react-three/drei";
import * as THREE from "three";
import { dprCap } from "./common";
import type { SceneFlags } from "./Lazy3D";

/**
 * Restaurant food built from simple 3D shapes in code (no downloaded models or images):
 * burger, pizza slice, fries, sandwich, donut, soda and ice cream.
 */

const C = {
  bun: "#E09A45", bunDark: "#C97B2E", patty: "#5A2E1B", cheese: "#FFC72C", lettuce: "#62B83A", tomato: "#E2412D",
  sesame: "#FFF6E2", pizza: "#F7C948", crust: "#D48A3A", pepperoni: "#B5302A", basil: "#2F8F3A", fry: "#F6C344",
  carton: "#E63228", bread: "#F1D7A6", donut: "#D9A066", icing: "#FF7EB6", cup: "#E63946", white: "#F8F8F8",
  cone: "#D9A35B", scoop1: "#FFB3C7", scoop2: "#7A4A2A", 
};
const SPRINKLES = ["#43B0F1", "#FFD23F", "#7BD389", "#FFFFFF", "#8B5CF6"];

function mat(color: string, rough = 0.55, extra: Partial<THREE.MeshPhysicalMaterialParameters> = {}) {
  return <meshPhysicalMaterial color={color} roughness={rough} metalness={0} {...extra} />;
}

function Burger() {
  const seeds = useMemo(() => Array.from({ length: 16 }, (_, i) => {
    const a = (i / 16) * Math.PI * 2 + (i % 3) * 0.4;
    const r = 0.25 + (i % 4) * 0.15;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const y = 0.14 + Math.sqrt(Math.max(0, 0.95 * 0.95 - r * r)) * 0.62;
    return { p: [x, y, z] as [number, number, number], rot: a };
  }), []);
  return (
    <group>
      <mesh position={[0, -0.46, 0]}><cylinderGeometry args={[0.9, 0.82, 0.3, 40]} />{mat(C.bunDark, 0.6)}</mesh>
      <mesh position={[0, -0.22, 0]}><cylinderGeometry args={[0.97, 0.95, 0.24, 40]} />{mat(C.patty, 0.85)}</mesh>
      <mesh position={[0, -0.07, 0]} rotation={[0, Math.PI / 4, 0]}><boxGeometry args={[1.62, 0.05, 1.62]} />{mat(C.cheese, 0.35, { clearcoat: 0.4 })}</mesh>
      <mesh position={[0, 0.0, 0]}><cylinderGeometry args={[1.04, 1.0, 0.07, 14]} />{mat(C.lettuce, 0.5)}</mesh>
      <mesh position={[0, 0.07, 0]}><cylinderGeometry args={[0.86, 0.86, 0.08, 32]} />{mat(C.tomato, 0.35, { clearcoat: 0.6 })}</mesh>
      <mesh position={[0, 0.12, 0]} scale={[1, 0.62, 1]}>
        <sphereGeometry args={[0.95, 40, 24, 0, Math.PI * 2, 0, Math.PI / 2]} />{mat(C.bun, 0.42, { clearcoat: 0.5, clearcoatRoughness: 0.4 })}
      </mesh>
      {seeds.map((s, i) => (
        <mesh key={i} position={s.p} rotation={[Math.PI / 2, 0, s.rot]}><capsuleGeometry args={[0.025, 0.05, 4, 8]} />{mat(C.sesame, 0.4)}</mesh>
      ))}
    </group>
  );
}

function PizzaSlice() {
  const geo = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(0, -1.15);
    s.lineTo(-0.78, 0.72);
    s.quadraticCurveTo(0, 1.0, 0.78, 0.72);
    s.lineTo(0, -1.15);
    return new THREE.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2 });
  }, []);
  const tops: [number, number][] = [[0, 0.35], [-0.32, 0.45], [0.3, 0.42], [0.05, -0.2], [-0.12, 0.05], [0.18, 0.12]];
  return (
    <group>
      <mesh geometry={geo}>{mat(C.pizza, 0.45, { clearcoat: 0.35 })}</mesh>
      <mesh position={[0, 0.82, 0.07]} rotation={[0, 0, Math.PI / 2]}><capsuleGeometry args={[0.13, 1.42, 6, 16]} />{mat(C.crust, 0.6)}</mesh>
      {[0.15, -0.08].map((z) => (
        <group key={z}>
          {tops.slice(0, 4).map(([x, y], i) => (
            <mesh key={i} position={[x, y, z]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.15, 0.15, 0.04, 24]} />{mat(C.pepperoni, 0.5)}</mesh>
          ))}
          {tops.slice(4).map(([x, y], i) => (
            <mesh key={`b${i}`} position={[x, y, z]} rotation={[0, 0, i]} scale={[1, 0.55, 0.3]}><sphereGeometry args={[0.1, 12, 8]} />{mat(C.basil, 0.5)}</mesh>
          ))}
        </group>
      ))}
    </group>
  );
}

function Fries() {
  const fries = useMemo(() => Array.from({ length: 13 }, (_, i) => ({
    x: ((i % 5) - 2) * 0.16 + (i % 2 ? 0.04 : -0.03), z: (Math.floor(i / 5) - 1) * 0.15,
    h: 0.95 + ((i * 37) % 7) * 0.06, rz: ((i * 13) % 9 - 4) * 0.05, rx: ((i * 7) % 5 - 2) * 0.05,
  })), []);
  return (
    <group>
      {fries.map((f, i) => (
        <mesh key={i} position={[f.x, 0.35 + f.h / 2 - 0.4, f.z]} rotation={[f.rx, 0, f.rz]}><boxGeometry args={[0.1, f.h, 0.1]} />{mat(C.fry, 0.5)}</mesh>
      ))}
      <mesh position={[0, -0.25, 0]} rotation={[0, Math.PI / 4, 0]}><cylinderGeometry args={[0.66, 0.46, 1.0, 4, 1, true]} />{mat(C.carton, 0.4, { clearcoat: 0.5, side: THREE.DoubleSide })}</mesh>
      <mesh position={[0, -0.25, 0.012]} rotation={[0, Math.PI / 4, 0]}><cylinderGeometry args={[0.6, 0.47, 0.32, 4, 1, true]} />{mat(C.cheese, 0.4, { side: THREE.DoubleSide })}</mesh>
    </group>
  );
}

function Sandwich() {
  const tri = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(-0.85, -0.6); s.lineTo(0.85, -0.6); s.lineTo(0, 0.85); s.lineTo(-0.85, -0.6);
    const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.05, bevelSegments: 2 });
    g.rotateX(-Math.PI / 2);
    return g;
  }, []);
  const layers: [string, number, number][] = [[C.bread, 0, 0.2], [C.lettuce, 0.24, 0.05], [C.tomato, 0.3, 0.06], [C.cheese, 0.37, 0.05], [C.bread, 0.44, 0.2]];
  return (
    <group position={[0, -0.3, 0]}>
      {layers.map(([color, y, h], i) => (
        <mesh key={i} geometry={tri} position={[0, y, 0]} scale={[i === 1 ? 1.05 : 1, h, i === 1 ? 1.05 : 1]}>{mat(color, i % 4 === 0 ? 0.7 : 0.45)}</mesh>
      ))}
    </group>
  );
}

function Donut() {
  const sprinkles = useMemo(() => Array.from({ length: 22 }, (_, i) => {
    const a = (i / 22) * Math.PI * 2;
    const r = 0.58 + ((i * 7) % 5) * 0.06;
    return { p: [Math.cos(a) * r, Math.sin(a) * r, 0.34] as [number, number, number], rot: (i * 1.7) % Math.PI, c: SPRINKLES[i % SPRINKLES.length] };
  }), []);
  return (
    <group>
      <mesh><torusGeometry args={[0.66, 0.32, 24, 56]} />{mat(C.donut, 0.6)}</mesh>
      <mesh position={[0, 0, 0.07]} scale={[1, 1, 0.85]}><torusGeometry args={[0.66, 0.3, 24, 56]} />{mat(C.icing, 0.25, { clearcoat: 1, clearcoatRoughness: 0.15 })}</mesh>
      {sprinkles.map((s, i) => (
        <mesh key={i} position={s.p} rotation={[0, 0, s.rot]}><capsuleGeometry args={[0.02, 0.08, 4, 6]} />{mat(s.c, 0.4)}</mesh>
      ))}
    </group>
  );
}

function Soda() {
  return (
    <group>
      <mesh><cylinderGeometry args={[0.55, 0.42, 1.35, 36]} />{mat(C.cup, 0.3, { clearcoat: 0.8 })}</mesh>
      <mesh position={[0, 0.05, 0]}><cylinderGeometry args={[0.535, 0.505, 0.26, 36, 1, true]} />{mat(C.white, 0.35, { side: THREE.DoubleSide })}</mesh>
      <mesh position={[0, 0.72, 0]}><cylinderGeometry args={[0.6, 0.6, 0.09, 36]} />{mat(C.white, 0.3)}</mesh>
      <mesh position={[0, 0.79, 0]} scale={[1, 0.35, 1]}><sphereGeometry args={[0.45, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />{mat(C.white, 0.2, { transparent: true, opacity: 0.85, clearcoat: 1 })}</mesh>
      <mesh position={[0.14, 1.18, 0]} rotation={[0, 0, -0.22]}><cylinderGeometry args={[0.05, 0.05, 0.95, 12]} />{mat("#43B0F1", 0.35)}</mesh>
    </group>
  );
}

function IceCream() {
  return (
    <group>
      <mesh position={[0, -0.45, 0]} rotation={[Math.PI, 0, 0]}><coneGeometry args={[0.42, 1.15, 28]} />{mat(C.cone, 0.7)}</mesh>
      <mesh position={[0, 0.25, 0]}><sphereGeometry args={[0.44, 28, 20]} />{mat(C.scoop2, 0.45, { clearcoat: 0.4 })}</mesh>
      <mesh position={[0, 0.68, 0]}><sphereGeometry args={[0.38, 28, 20]} />{mat(C.scoop1, 0.4, { clearcoat: 0.5 })}</mesh>
      <mesh position={[0.05, 1.08, 0]}><sphereGeometry args={[0.09, 16, 12]} />{mat("#D7263D", 0.2, { clearcoat: 1 })}</mesh>
    </group>
  );
}

type Food = "burger" | "pizza" | "fries" | "sandwich" | "donut" | "soda" | "icecream";
const MODELS: Record<Food, () => JSX.Element> = { burger: Burger, pizza: PizzaSlice, fries: Fries, sandwich: Sandwich, donut: Donut, soda: Soda, icecream: IceCream };

/** nx / ny: position on screen from -1 (left / bottom) to 1 (right / top); z: depth. */
interface Item { f: Food; nx: number; ny: number; z: number; s: number; rot: [number, number, number]; speed: number }

// Laptops and desktops: food on the left and around the sign-in card, never behind it
// (the card covers roughly nx 0.25..0.95, ny -0.6..0.85).
const WIDE: Item[] = [
  { f: "burger", nx: -0.6, ny: 0.12, z: 0, s: 1.25, rot: [0.45, -0.4, 0.05], speed: 1.2 },
  { f: "pizza", nx: -0.16, ny: 0.58, z: -0.6, s: 0.95, rot: [-0.15, 0.2, -0.45], speed: 1.5 },
  { f: "fries", nx: -0.22, ny: -0.52, z: 0.2, s: 0.95, rot: [0.15, 0.6, 0.12], speed: 1.35 },
  { f: "donut", nx: -0.9, ny: 0.72, z: -1.2, s: 0.8, rot: [0.3, 0.5, 0.2], speed: 1.7 },
  { f: "soda", nx: -0.88, ny: -0.55, z: -0.8, s: 0.85, rot: [0.15, 0, 0.18], speed: 1.25 },
  { f: "sandwich", nx: 0.08, ny: 0.02, z: -1.6, s: 0.72, rot: [0.6, -0.7, 0.1], speed: 1.6 },
  { f: "icecream", nx: 0.1, ny: 0.84, z: -2.4, s: 0.62, rot: [0.1, 0, -0.35], speed: 1.4 },
  { f: "pizza", nx: 0.6, ny: -0.86, z: -2.2, s: 0.7, rot: [0.3, -0.3, 0.6], speed: 1.3 },
  { f: "donut", nx: -0.45, ny: -0.92, z: -2.6, s: 0.5, rot: [0.9, 0.2, 0], speed: 2.0 },
  { f: "burger", nx: 0.9, ny: -0.78, z: -3.0, s: 0.55, rot: [0.5, 0.4, 0.1], speed: 1.8 },
];

// Phones and tablets: the card fills the middle, so food sits above and below it.
const COMPACT: Item[] = [
  { f: "burger", nx: -0.55, ny: 0.93, z: -0.6, s: 0.72, rot: [0.45, -0.4, 0.05], speed: 1.2 },
  { f: "pizza", nx: 0.55, ny: 0.98, z: -1.2, s: 0.62, rot: [-0.2, 0.3, -0.5], speed: 1.5 },
  { f: "fries", nx: 0.55, ny: -0.9, z: -0.6, s: 0.62, rot: [0.15, 0.6, 0.12], speed: 1.35 },
  { f: "donut", nx: -0.55, ny: -0.88, z: -0.8, s: 0.55, rot: [0.3, 0.5, 0.2], speed: 1.7 },
  { f: "soda", nx: 0.95, ny: 0.2, z: -3.2, s: 0.55, rot: [0.15, 0, 0.18], speed: 1.25 },
  { f: "icecream", nx: -0.95, ny: -0.15, z: -3.4, s: 0.5, rot: [0.1, 0, -0.35], speed: 1.4 },
];

const CAM_Z = 9;

/** The whole plate follows the pointer gently (parallax). */
function Rig({ children, still }: { children: React.ReactNode; still: boolean }) {
  const g = useRef<THREE.Group>(null);
  useFrame((state) => {
    if (!g.current || still) return;
    const { x, y } = state.pointer;
    g.current.rotation.y += (x * 0.22 - g.current.rotation.y) * 0.04;
    g.current.rotation.x += (-y * 0.14 - g.current.rotation.x) * 0.04;
  });
  return <group ref={g}>{children}</group>;
}

/** Each item also turns slowly on its own axis. */
function Spin({ children, speed, still }: { children: React.ReactNode; speed: number; still: boolean }) {
  const g = useRef<THREE.Group>(null);
  useFrame((_, dt) => { if (g.current && !still) g.current.rotation.y += dt * 0.25 * speed; });
  return <group ref={g}>{children}</group>;
}

/** Places the food relative to the visible screen, so it fits any window size. */
function Plate({ items, still }: { items: Item[]; still: boolean }) {
  const { viewport } = useThree();
  return (
    <>
      {items.map((it, i) => {
        const Model = MODELS[it.f];
        const k = (CAM_Z - it.z) / CAM_Z;           // things further back cover more of the screen
        const pos: [number, number, number] = [it.nx * (viewport.width / 2) * k, it.ny * (viewport.height / 2) * k, it.z];
        return (
          <Float key={i} position={pos} speed={still ? 0 : it.speed} rotationIntensity={still ? 0 : 0.6} floatIntensity={still ? 0 : 1.2}>
            <group rotation={it.rot} scale={it.s}>
              <Spin speed={it.speed} still={still}><Model /></Spin>
            </group>
          </Float>
        );
      })}
    </>
  );
}

export default function FoodScene({ active, still, compact }: SceneFlags & { compact?: boolean }) {
  return (
    <Canvas className="scene-canvas" dpr={dprCap()} frameloop={active && !still ? "always" : "demand"}
      camera={{ position: [0, 0, CAM_Z], fov: 45 }} gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
      eventSource={document.body} eventPrefix="client">
      <hemisphereLight args={["#FFF4E6", "#2A1A3A", 0.9]} />
      <directionalLight position={[3, 6, 7]} intensity={2.1} />
      <pointLight position={[-6, -2, 4]} intensity={40} color="#F15A24" />
      <pointLight position={[6, 4, 3]} intensity={28} color="#438BFA" />
      <Rig still={still}>
        <Plate items={compact ? COMPACT : WIDE} still={still} />
        {!still && <Sparkles count={compact ? 30 : 70} scale={[16, 9, 6]} size={2.4} speed={0.3} color="#FFC48F" opacity={0.7} />}
      </Rig>
    </Canvas>
  );
}
