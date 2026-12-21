import { useEffect, useRef } from "react";
import * as THREE from "three";

/**
 * Interactive 3D backdrop for the sign-in pages, in Foresight colours.
 * Floating task cards (assigned → reminder → completed), glossy brand shapes and a particle field that
 * follow the mouse / touch. Loaded lazily, so the inside pages never download three.js.
 * Pauses when the tab is hidden; renders one still frame when the user prefers reduced motion.
 */
const ORANGE = 0xf04e23, RED = 0xaf280a, BLUE = 0x094368, SKY = 0x3d8fc4;

function cardTexture(ref: string, title: string, status: string, color: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 300;
  const g = c.getContext("2d")!;
  const r = 34;
  g.fillStyle = "rgba(255,255,255,0.96)";
  g.beginPath();
  g.moveTo(r, 0); g.arcTo(512, 0, 512, 300, r); g.arcTo(512, 300, 0, 300, r); g.arcTo(0, 300, 0, 0, r); g.arcTo(0, 0, 512, 0, r);
  g.fill();
  g.fillStyle = color; g.fillRect(0, 40, 12, 220);
  g.font = "700 30px ui-monospace, Menlo, Consolas, monospace";
  g.fillStyle = "#094368"; g.fillText(ref, 44, 72);
  g.font = "700 40px Segoe UI, Inter, Arial, sans-serif";
  g.fillStyle = "#16202b"; g.fillText(title, 44, 140);
  g.fillStyle = color;
  g.beginPath(); g.roundRect(44, 190, 260, 62, 31); g.fill();
  g.font = "700 30px Segoe UI, Inter, Arial, sans-serif";
  g.fillStyle = "#fff"; g.fillText(status, 72, 232);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export default function Scene3D() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
    } catch {
      return; // no WebGL: the CSS gradient behind stays as the background
    }
    const small = window.innerWidth < 760;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, small ? 1.5 : 1.75));
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x061a29, 14, 34);
    const camera = new THREE.PerspectiveCamera(45, el.clientWidth / el.clientHeight, 0.1, 100);
    camera.position.set(0, 0, 16);

    scene.add(new THREE.AmbientLight(0xffffff, 0.55));
    const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(6, 8, 10); scene.add(key);
    const warm = new THREE.PointLight(ORANGE, 60, 30); warm.position.set(-6, -3, 6); scene.add(warm);
    const cool = new THREE.PointLight(SKY, 50, 30); cool.position.set(7, 4, 4); scene.add(cool);

    const disposables: { dispose: () => void }[] = [];
    const track = <T extends { dispose: () => void }>(x: T) => { disposables.push(x); return x; };
    const world = new THREE.Group();
    scene.add(world);

    // Glossy brand shapes
    const knot = new THREE.Mesh(
      track(new THREE.TorusKnotGeometry(1.6, 0.48, 220, 32, 2, 3)),
      track(new THREE.MeshPhysicalMaterial({ color: ORANGE, metalness: 0.35, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.15 })));
    knot.position.set(small ? 0 : 0.4, small ? 5.2 : 0.9, small ? -2 : -4.5);
    if (!small) knot.scale.setScalar(0.85);
    world.add(knot);

    const ico = new THREE.Mesh(
      track(new THREE.IcosahedronGeometry(1.7, 1)),
      track(new THREE.MeshStandardMaterial({ color: SKY, wireframe: true, transparent: true, opacity: 0.55 })));
    ico.position.set(small ? 2.6 : 6.2, small ? -5.6 : 4.9, small ? -3 : -5);
    world.add(ico);

    const orbMat = track(new THREE.MeshPhysicalMaterial({ color: RED, metalness: 0.2, roughness: 0.25, clearcoat: 1 }));
    const orbGeo = track(new THREE.SphereGeometry(1, 48, 48));
    const orbs = [[5.6, 3.6, -5, 0.75], [-5.2, -4.2, -4, 0.55], [1.5, 5.4, -8, 0.45], [-1.6, -6, -7, 0.6]].map(([x, y, z, s]) => {
      const m = new THREE.Mesh(orbGeo, orbMat);
      m.position.set(x, y, z); m.scale.setScalar(s);
      world.add(m);
      return m;
    });

    const ring = new THREE.Mesh(
      track(new THREE.TorusGeometry(3.4, 0.05, 16, 160)),
      track(new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0.35 })));
    ring.position.set(small ? 0 : 0.4, small ? 5.2 : 0.9, small ? -2.5 : -5);
    world.add(ring);

    // Floating task cards: the workflow in three steps
    const cards = [
      cardTexture("T-0142", "Create beta report", "Assigned", "#094368"),
      cardTexture("T-0142", "Reminder 1 of 3", "Pending", "#F04E23"),
      cardTexture("T-0142", "Create beta report", "Completed ✓", "#17804a"),
    ].map((tex, i) => {
      track(tex);
      const m = new THREE.Mesh(track(new THREE.PlaneGeometry(3.4, 2)),
        track(new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide })));
      const pos = small
        ? [[-2.2, -3.8, 1], [2.4, 3.2, 0], [0.4, -7.2, -1]][i]
        : [[-5.4, 4.3, -1], [0.9, -4.4, 0], [-5.2, -4.5, 0.5]][i];
      m.position.set(pos[0], pos[1], pos[2]);
      m.rotation.y = i === 2 ? 0.35 : -0.35;
      world.add(m);
      return m;
    });

    // Particle field
    const count = small ? 500 : 1100;
    const pts = new Float32Array(count * 3);
    const cols = new Float32Array(count * 3);
    const palette = [new THREE.Color(0xffffff), new THREE.Color(ORANGE), new THREE.Color(SKY), new THREE.Color(BLUE).offsetHSL(0, 0, 0.35)];
    for (let i = 0; i < count; i++) {
      pts[i * 3] = (Math.random() - 0.5) * 40;
      pts[i * 3 + 1] = (Math.random() - 0.5) * 26;
      pts[i * 3 + 2] = (Math.random() - 0.5) * 22 - 4;
      const c = palette[i % 9 === 0 ? 1 : i % 5 === 0 ? 2 : i % 7 === 0 ? 3 : 0];
      cols.set([c.r, c.g, c.b], i * 3);
    }
    const pGeo = track(new THREE.BufferGeometry());
    pGeo.setAttribute("position", new THREE.BufferAttribute(pts, 3));
    pGeo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    const particles = new THREE.Points(pGeo, track(new THREE.PointsMaterial({
      size: 0.06, vertexColors: true, transparent: true, opacity: 0.8, depthWrite: false })));
    scene.add(particles);

    // Pointer: camera drifts toward the pointer, shapes lean
    const target = { x: 0, y: 0 };
    const onMove = (x: number, y: number) => {
      target.x = (x / window.innerWidth) * 2 - 1;
      target.y = (y / window.innerHeight) * 2 - 1;
    };
    const mouse = (e: PointerEvent) => onMove(e.clientX, e.clientY);
    window.addEventListener("pointermove", mouse, { passive: true });

    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    window.addEventListener("resize", resize);

    const clock = new THREE.Clock();
    let frame = 0;
    const render = () => {
      const t = clock.getElapsedTime();
      camera.position.x += (target.x * 1.6 - camera.position.x) * 0.04;
      camera.position.y += (-target.y * 1.1 - camera.position.y) * 0.04;
      camera.lookAt(0, 0, 0);
      knot.rotation.x = t * 0.18; knot.rotation.y = t * 0.26;
      ring.rotation.x = 1.1 + Math.sin(t * 0.4) * 0.15; ring.rotation.z = t * 0.1;
      ico.rotation.x = -t * 0.12; ico.rotation.y = t * 0.2;
      orbs.forEach((o, i) => { o.position.y += Math.sin(t * 0.8 + i * 1.7) * 0.004; });
      cards.forEach((c, i) => {
        c.position.y += Math.sin(t * 0.9 + i * 2.1) * 0.006;
        c.rotation.y = (i === 2 ? 0.35 : -0.35) + target.x * 0.25 + Math.sin(t * 0.5 + i) * 0.05;
        c.rotation.x = target.y * 0.15;
      });
      particles.rotation.y = t * 0.015 + target.x * 0.05;
      world.rotation.y = target.x * 0.08;
      renderer.render(scene, camera);
    };
    const loop = () => { render(); frame = requestAnimationFrame(loop); };
    const visibility = () => {
      cancelAnimationFrame(frame);
      if (!document.hidden && !reduce) frame = requestAnimationFrame(loop);
    };
    document.addEventListener("visibilitychange", visibility);
    if (reduce) render(); else frame = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", mouse);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", visibility);
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return <div ref={host} className="scene3d" aria-hidden="true" />;
}
