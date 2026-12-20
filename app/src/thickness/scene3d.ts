// 3D view of a thickness grid (three.js; loaded only when a 3D view is shown).
//
// Each reading is drawn as its own tile, so what's shown is exactly what was
// measured — nothing is smoothed or invented between points.
//   Plate: tiles stand up from a base; the thinner the reading, the lower the tile.
//   Pipe:  curved panels round the pipe; wall loss pushes a panel in towards the bore.
// Height / depth differences are exaggerated so pitting is visible; the
// exaggeration is stated on screen and on the report.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { type GridSpec, type Scale, colourFor, NO_READING } from './grid';

export interface Scene3DInput { spec: GridSpec; values: (number | null)[][]; scale: Scale; exaggeration: number; /** Pipe: look from the other side. */ side?: 'front' | 'back' }

interface Built { scene: THREE.Scene; camera: THREE.PerspectiveCamera; target: THREE.Vector3; tiles: THREE.Mesh[]; factor: number; dispose: () => void }

function label(text: string, size: number, colour = '#344054') {
  const c = document.createElement('canvas'); const ctx = c.getContext('2d')!;
  const px = 48; ctx.font = `600 ${px}px "Segoe UI", system-ui, sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + 16;
  c.width = w; c.height = px + 16;
  ctx.font = `600 ${px}px "Segoe UI", system-ui, sans-serif`; ctx.fillStyle = colour; ctx.textBaseline = 'middle'; ctx.fillText(text, 8, c.height / 2);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  s.scale.set((size * w) / c.height, size, 1);
  return s;
}

/** Reference thickness the relief is measured from: nominal, else the thickest reading. */
function reference(values: (number | null)[][], scale: Scale) {
  const v = values.flat().filter((x): x is number => x !== null);
  return scale.nominal ?? (v.length ? Math.max(...v) : 0);
}
function maxLoss(values: (number | null)[][], ref: number) {
  const v = values.flat().filter((x): x is number => x !== null);
  return v.length ? Math.max(0.0001, ...v.map((x) => Math.abs(ref - x))) : 1;
}

function build({ spec, values, scale, exaggeration, side }: Scene3DInput): Built {
  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8); sun.position.set(0.4, 1, 0.8); scene.add(sun);
  const back = new THREE.DirectionalLight(0xffffff, 0.6); back.position.set(-0.6, -0.4, -1); scene.add(back);
  const tiles: THREE.Mesh[] = [];
  const disposables: { dispose: () => void }[] = [];
  const keep = <T extends { dispose: () => void }>(x: T) => { disposables.push(x); return x; };
  const ref = reference(values, scale);
  const edge = keep(new THREE.LineBasicMaterial({ color: 0x1d2939, transparent: true, opacity: 0.35 }));
  const material = (v: number | null) => keep(new THREE.MeshStandardMaterial({ color: new THREE.Color(colourFor(v, scale)).convertSRGBToLinear(), roughness: 0.7, metalness: 0.05, side: THREE.DoubleSide }));
  let factor = 0;
  let target: THREE.Vector3; let radius: number;

  if (spec.shape === 'plate') {
    const cw = spec.colSpacing || 100, rh = spec.rowSpacing || 100;
    const W = spec.cols * cw, H = spec.rows * rh;
    const size = Math.min(W, H);
    const base = size * 0.06;
    factor = ((size * 0.18) / maxLoss(values, ref)) * exaggeration;
    for (let r = 0; r < spec.rows; r++) for (let c = 0; c < spec.cols; c++) {
      const v = values[r]?.[c] ?? null;
      const h = v === null ? base * 0.25 : Math.max(base * 0.15, base + (v - ref) * factor + size * 0.04);
      const g = keep(new THREE.BoxGeometry(cw * 0.94, rh * 0.94, h));
      const m = new THREE.Mesh(g, material(v));
      m.position.set(c * cw + cw / 2, -(r * rh + rh / 2), h / 2);
      m.userData = { r, c, v };
      scene.add(m); tiles.push(m);
      const e = new THREE.LineSegments(keep(new THREE.EdgesGeometry(g)), edge); e.position.copy(m.position); scene.add(e);
    }
    const plate = new THREE.Mesh(keep(new THREE.PlaneGeometry(W, H)), keep(new THREE.MeshStandardMaterial({ color: 0xeaecf0, side: THREE.DoubleSide })));
    plate.position.set(W / 2, -H / 2, -0.5); scene.add(plate);
    const ls = size * 0.07;
    spec.colLabels.forEach((t, c) => { const s = label(t, ls); s.position.set(c * cw + cw / 2, ls * 0.9, size * 0.12); scene.add(s); });
    spec.rowLabels.forEach((t, r) => { const s = label(t, ls); s.position.set(-ls * 1.2, -(r * rh + rh / 2), 0); scene.add(s); });
    target = new THREE.Vector3(W / 2, -H / 2, 0);
    radius = Math.hypot(W, H) / 2;
  } else {
    const R = (spec.od || 168.3) / 2;
    const step = spec.rowSpacing || R;
    const L = spec.rows * step;
    const sector = (Math.PI * 2) / spec.cols;
    factor = ((R * 0.25) / maxLoss(values, ref)) * exaggeration;
    // A point on the pipe: angle 0 = 12 o'clock, increasing clockwise looking along the pipe from station 1.
    const at = (a: number, rad: number, x: number) => new THREE.Vector3(x, rad * Math.cos(a), -rad * Math.sin(a));
    for (let r = 0; r < spec.rows; r++) for (let c = 0; c < spec.cols; c++) {
      const v = values[r]?.[c] ?? null;
      const rad = v === null ? R : R - Math.max(0, ref - v) * factor + Math.max(0, v - ref) * factor * 0.3;
      const a0 = (c - 0.5) * sector + sector * 0.03, a1 = (c + 0.5) * sector - sector * 0.03;
      const x0 = r * step + step * 0.03, x1 = (r + 1) * step - step * 0.03;
      const seg = Math.max(2, Math.ceil(((a1 - a0) / Math.PI) * 24));
      const pos: number[] = []; const idx: number[] = [];
      for (let i = 0; i <= seg; i++) {
        const a = a0 + ((a1 - a0) * i) / seg;
        for (const x of [x0, x1]) { const p = at(a, rad, x); pos.push(p.x, p.y, p.z); }
      }
      for (let i = 0; i < seg; i++) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
      const g = keep(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
      const m = new THREE.Mesh(g, material(v)); m.userData = { r, c, v };
      scene.add(m); tiles.push(m);
      const outline = [at(a0, rad, x0), at(a1, rad, x0), at(a1, rad, x1), at(a0, rad, x1), at(a0, rad, x0)];
      scene.add(new THREE.Line(keep(new THREE.BufferGeometry().setFromPoints(outline)), edge));
    }
    // Faint full-size pipe for reference (nominal outside surface).
    const ghost = new THREE.Mesh(keep(new THREE.CylinderGeometry(R * 0.995, R * 0.995, L, 64, 1, true)),
      keep(new THREE.MeshBasicMaterial({ color: 0x98a2b3, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false })));
    ghost.rotation.z = Math.PI / 2; ghost.position.x = L / 2; scene.add(ghost);
    const ls = R * 0.16;
    spec.colLabels.forEach((t, c) => { const s = label(t, ls); s.position.copy(at(c * sector, R * 1.22, -ls * 0.4)); scene.add(s); });
    const rl = Math.min(ls * 0.85, step * 0.3);
    spec.rowLabels.forEach((t, r) => { const s = label(step > rl * 6 ? `${spec.rowName} ${t}` : t, rl); s.position.copy(at(0, R * 1.35, r * step + step / 2)); scene.add(s); });
    target = new THREE.Vector3(L / 2, 0, 0);
    radius = Math.hypot(L / 2, R * 1.3);
  }

  const camera = new THREE.PerspectiveCamera(35, 1.5, radius / 100, radius * 50);
  const d = radius / Math.sin((35 * Math.PI) / 360) * 1.05;
  if (spec.shape === 'plate') camera.position.set(target.x + d * 0.25, target.y - d * 0.7, d * 0.65);
  else { const dir = new THREE.Vector3(-0.45, 0.5, side === 'back' ? -1 : 1).normalize(); camera.position.copy(target).addScaledVector(dir, d); }
  camera.up.set(0, spec.shape === 'plate' ? 0 : 1, spec.shape === 'plate' ? 1 : 0);
  camera.lookAt(target);
  scene.background = new THREE.Color(0xffffff);
  return {
    scene, camera, target, tiles, factor,
    dispose: () => { disposables.forEach((x) => x.dispose()); scene.traverse((o) => { if (o instanceof THREE.Sprite) { o.material.map?.dispose(); o.material.dispose(); } }); },
  };
}

/** Depth / height exaggeration actually used, as "× n" relative to true scale. */
export function exaggerationNote(input: Scene3DInput) {
  const b = build(input); const f = b.factor; b.dispose();
  return f > 0 ? `Wall loss drawn ×${f >= 10 ? Math.round(f) : f.toFixed(1)} true scale` : '';
}

/** Interactive view in a container. Returns a handle to update or remove it. */
export function mountViewer(el: HTMLElement, input: Scene3DInput, onHover?: (hit: { r: number; c: number; v: number | null } | null) => void) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  el.appendChild(renderer.domElement);
  let b = build(input);
  const controls = new OrbitControls(b.camera, renderer.domElement);
  controls.target.copy(b.target); controls.enableDamping = true; controls.update();
  const ray = new THREE.Raycaster(); const mouse = new THREE.Vector2();
  const size = () => { const w = el.clientWidth || 600, h = el.clientHeight || 400; renderer.setSize(w, h); b.camera.aspect = w / h; b.camera.updateProjectionMatrix(); };
  size();
  const ro = new ResizeObserver(size); ro.observe(el);
  let raf = 0;
  const loop = () => { controls.update(); renderer.render(b.scene, b.camera); raf = requestAnimationFrame(loop); };
  loop();
  const move = (e: PointerEvent) => {
    if (!onHover) return;
    const rect = renderer.domElement.getBoundingClientRect();
    mouse.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(mouse, b.camera);
    const hit = ray.intersectObjects(b.tiles)[0];
    onHover(hit ? (hit.object.userData as { r: number; c: number; v: number | null }) : null);
  };
  renderer.domElement.addEventListener('pointermove', move);
  return {
    update(next: Scene3DInput) {
      const cam = b.camera.position.clone(); const tgt = controls.target.clone();
      b.dispose(); b = build(next);
      b.camera.position.copy(cam); controls.object = b.camera; controls.target.copy(tgt); size(); controls.update();
    },
    reset() { const fresh = build(input); b.camera.position.copy(fresh.camera.position); controls.target.copy(fresh.target); fresh.dispose(); controls.update(); },
    dispose() { cancelAnimationFrame(raf); ro.disconnect(); renderer.domElement.removeEventListener('pointermove', move); controls.dispose(); b.dispose(); renderer.dispose(); renderer.domElement.remove(); },
  };
}

/** A still picture for reports and PDFs (PNG data URL), or null where WebGL isn't available. */
export function renderImage(input: Scene3DInput, width = 1200, height = 760, type: 'image/png' | 'image/jpeg' = 'image/png'): string | null {
  let renderer: THREE.WebGLRenderer | null = null;
  try {
    const canvas = document.createElement('canvas');
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setSize(width, height, false);
    const b = build(input);
    b.camera.aspect = width / height; b.camera.updateProjectionMatrix();
    renderer.render(b.scene, b.camera);
    const url = canvas.toDataURL(type, 0.92);
    b.dispose();
    return url;
  } catch { return null; } finally { renderer?.dispose(); renderer?.forceContextLoss(); }
}

export { NO_READING };
