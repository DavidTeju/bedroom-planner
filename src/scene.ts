import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { $, buildSelForm, BUILTIN, clearances, currentPlan, draw, esc, formField, frontDir, giltFrame, HINGE_SET, hooks, initPlanner, isBad, kelvinRGB, kindOf, lightSources, moveTo, n, openAngle, openPlan, OPPOSITE, opSeg, parts, photoPanes, PRINTS, sel, select, selId, state, swingGeom, THEME, THROW_DROP, targetOf, throwRoom, topOf, turnOf, wallLight, wardrobeSwings, type BandTone, type Part, type Swing } from "./core.ts";
import { drapePoint, pillowPoint, type DrapeBed, type Point } from "./cloth.ts";
import { kuwahara } from "./kuwahara.ts";
import { stepDoor, type DoorSwing } from "./doors.ts";
import type { Item, Kind, OpeningKind, Wall, Opening } from "./types.ts";

const fmt = n; // the core's one-decimal formatter
// ?shot shows only the room; it is how the link-preview pictures are taken.
const shot = /[?&]shot\b/.test(location.search);
document.body.classList.toggle("shot", shot);
const stage = $("#stage");
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const ACCENT = css("--accent"), WARN = css("--warn"), MUTED = css("--muted");
const SWING_COLOR: Partial<Record<OpeningKind, string>> = { door: css("--door"), closet: css("--closet") };

/* ---------- renderer, camera, lights ---------- */
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.05;
stage.prepend(renderer.domElement);
const canvas = renderer.domElement;
const labelRenderer = new CSS2DRenderer({ element: $("#labels") });

const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.5;
const camera = new THREE.PerspectiveCamera(40, 1, 2, 4000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.12;
controls.maxPolarAngle = Math.PI / 2 - 0.03;
controls.minDistance = 10;
controls.maxDistance = 1400;

const hemi = new THREE.HemisphereLight(0xffffff, 0xb9a88a, 0.85);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff0dc, 2.3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.6;
scene.add(sun, sun.target);

/* ---------- small helpers ---------- */
const col = (c: THREE.ColorRepresentation) => new THREE.Color(c);
const shade = (c: THREE.ColorRepresentation, k: number) => col(c).lerp(col(k >= 0 ? "#ffffff" : "#000000"), Math.abs(k));
// A repeatable random stream, so a piece keeps the same books and shoes each time it is redrawn.
type Rand = () => number;
function rng(seed: string | number): Rand {
  let h = 2166136261;
  for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6D2B79F5) | 0;
    let t = Math.imul(h ^ (h >>> 15), h | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <const T>(r: Rand, list: readonly T[]): T => list[Math.floor(r() * list.length)]!;
type Paint = (g: CanvasRenderingContext2D, w: number, h: number) => void;
function canvasTex(w: number, h: number, paint: Paint): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  paint(cv.getContext("2d")!, w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
const matCache = new Map<string, THREE.Material>();
function cached<T extends THREE.Material>(key: string, make: () => T): T {
  if (!matCache.has(key)) matCache.set(key, make());
  return matCache.get(key) as T;
}
// Plain painted or fabric surface.
const M = (c: THREE.ColorRepresentation, rough = 0.8, metal = 0) => cached(`m${col(c).getHexString()}/${rough}/${metal}`,
  () => new THREE.MeshStandardMaterial({ color: col(c), roughness: rough, metalness: metal }));
const grainTex = canvasTex(256, 256, (g, w, h) => {
  const r = rng("grain");
  g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 70; i++) {
    g.strokeStyle = `rgba(60,35,10,${0.03 + r() * 0.09})`;
    g.lineWidth = 0.5 + r() * 1.5;
    const y = r() * h;
    g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(w * 0.3, y + (r() - 0.5) * 14, w * 0.7, y + (r() - 0.5) * 14, w, y + (r() - 0.5) * 6); g.stroke();
  }
});
const wood = (c: THREE.ColorRepresentation) => cached("w" + col(c).getHexString(), () => new THREE.MeshStandardMaterial({ color: col(c), roughness: 0.62, map: grainTex }));
const METAL = M("#b9bdc2", 0.3, 0.9), DARK_METAL = M("#3a3b3f", 0.4, 0.8), BRASS = M("#b08d57", 0.35, 0.85);
const TRIM = M("#fbfaf6", 0.55), WALL = M(THEME.walls, 0.95);
const MIRROR = new THREE.MeshStandardMaterial({ color: 0xe6edf2, roughness: 0.03, metalness: 1, envMapIntensity: 2.2 });
const GLASS = new THREE.MeshStandardMaterial({ color: 0xcfe8f5, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.28 });
const SKY = new THREE.MeshBasicMaterial({ color: 0xd9ecf7 });
const SHADE = new THREE.MeshStandardMaterial({ color: 0xfff3d6, emissive: 0xffcf7a, emissiveIntensity: 0.55, roughness: 1 });
// VARMBLIXT's orange glass, lit from inside by its own LED.
const AMBER_GLASS = new THREE.MeshStandardMaterial({ color: 0xe0651f, emissive: 0xff7a2a, emissiveIntensity: 0.35, roughness: 0.15 });

// Box whose (x, z) is its centre and y its underside.
function bxm(g: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material, round = 0): THREE.Mesh | null {
  if (!(w > 0 && h > 0 && d > 0)) return null;
  const rr = Math.min(round, w / 2 - 0.02, h / 2 - 0.02, d / 2 - 0.02);
  const geo = rr > 0.05 ? new RoundedBoxGeometry(w, h, d, 2, rr) : new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(geo, m);
  mesh.position.set(x, y + h / 2, z);
  g.add(mesh);
  return mesh;
}
// Cylinder centred on (x, y, z), running along the given axis.
function cyl(g: THREE.Object3D, rTop: number, rBot: number, len: number, x: number, y: number, z: number, m: THREE.Material, axis: "x" | "y" | "z" = "y", sides = 16) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, len, sides), m);
  if (axis === "x") mesh.rotation.z = Math.PI / 2;
  if (axis === "z") mesh.rotation.x = Math.PI / 2;
  mesh.position.set(x, y, z);
  g.add(mesh);
  return mesh;
}
function ball(g: THREE.Object3D, r: number, x: number, y: number, z: number, m: THREE.Material) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), m);
  mesh.position.set(x, y, z);
  g.add(mesh);
  return mesh;
}
// Ring standing upright, facing the front.
function ring(g: THREE.Object3D, R: number, tube: number, x: number, y: number, z: number, m: THREE.Material, sides = 8, around = 28) {
  const mesh = new THREE.Mesh(new THREE.TorusGeometry(R, tube, sides, around), m);
  mesh.position.set(x, y, z);
  g.add(mesh);
  return mesh;
}
// Empty a group, freeing its geometry and taking its labels off the page.
function wipe(group: THREE.Object3D) {
  for (const ch of [...group.children]) {
    ch.traverse(o => {
      if (o instanceof CSS2DObject) o.element.remove();
      if ("geometry" in o && o.geometry instanceof THREE.BufferGeometry && !o.geometry.userData.shared) o.geometry.dispose();
    });
    group.remove(ch);
  }
}
function tag(text: string, cls: string, x: number, y: number, z: number) {
  const el = document.createElement("div");
  el.className = "tag " + cls;
  el.textContent = text;
  const o = new CSS2DObject(el);
  o.position.set(x, y, z);
  return o;
}

/* ---------- pictures and patterns ---------- */
function skyFill(g: CanvasRenderingContext2D, w: number, h: number, top: string, bottom: string) {
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, top); grad.addColorStop(1, bottom);
  g.fillStyle = grad; g.fillRect(0, 0, w, h);
}
function ridge(g: CanvasRenderingContext2D, w: number, h: number, base: number, rough: number, r: Rand, fill: string) {
  g.fillStyle = fill;
  g.beginPath(); g.moveTo(0, h);
  for (let x = 0; x <= w; x += w / 14) g.lineTo(x, base - r() * rough);
  g.lineTo(w, h); g.fill();
}
type Painter = (g: CanvasRenderingContext2D, w: number, h: number, r: Rand) => void;
const PICTURES = {
  valley(g, w, h, r) {
    skyFill(g, w, h, "#8fc1e3", "#f3e3c8");
    ridge(g, w, h, h * 0.55, h * 0.1, r, "#9db0bd");
    g.fillStyle = "#8d8f93"; // sheer wall on the left
    g.beginPath(); g.moveTo(0, h * 0.2); g.lineTo(w * 0.2, h * 0.16); g.lineTo(w * 0.3, h * 0.75); g.lineTo(0, h * 0.8); g.fill();
    g.fillStyle = "#a3a5a8"; // dome on the right
    g.beginPath(); g.moveTo(w * 0.62, h * 0.75); g.lineTo(w * 0.66, h * 0.34); g.quadraticCurveTo(w * 0.8, h * 0.12, w * 0.88, h * 0.4); g.lineTo(w * 0.94, h * 0.75); g.fill();
    g.fillStyle = "#5d8052"; g.fillRect(0, h * 0.72, w, h * 0.28);
    g.fillStyle = "#2f4a36";
    for (let i = 0; i < 46; i++) {
      const x = r() * w, y = h * (0.7 + r() * 0.26), s = h * (0.05 + r() * 0.06);
      g.beginPath(); g.moveTo(x, y - s); g.lineTo(x + s * 0.3, y); g.lineTo(x - s * 0.3, y); g.fill();
    }
  },
  summit(g, w, h, r) {
    skyFill(g, w, h, "#3f7fc0", "#bcdcf2");
    ridge(g, w, h, h * 0.6, h * 0.12, r, "#7c8ea3");
    const px = w * (0.4 + r() * 0.2);
    g.fillStyle = "#59606b"; g.beginPath(); g.moveTo(px, h * 0.15); g.lineTo(w * 0.95, h); g.lineTo(w * 0.05, h); g.fill();
    g.fillStyle = "#f4f7fa"; g.beginPath(); g.moveTo(px, h * 0.15); g.lineTo(px + w * 0.13, h * 0.42); g.lineTo(px + w * 0.04, h * 0.36); g.lineTo(px - w * 0.03, h * 0.45); g.lineTo(px - w * 0.12, h * 0.4); g.fill();
    ridge(g, w, h, h * 0.88, h * 0.08, r, "#2b3440");
  },
  topo(g, w, h, r) {
    g.fillStyle = "#f1e8d2"; g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(90,110,90,.25)"; g.lineWidth = 1;
    for (let x = 0; x < w; x += w / 6) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    for (let y = 0; y < h; y += w / 6) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    g.strokeStyle = "#9a6a3c";
    for (let k = 0; k < 3; k++) {
      const cx = w * (0.2 + r() * 0.6), cy = h * (0.2 + r() * 0.6), wob = [r(), r(), r(), r()] as const;
      for (let i = 1; i < 9; i++) {
        g.lineWidth = i % 4 === 0 ? 2 : 1;
        g.beginPath();
        for (let a = 0; a <= 6.3; a += 0.2) {
          const rad = i * w * 0.035 * (1 + 0.22 * Math.sin(a * 2 + wob[0] * 6) + 0.15 * Math.sin(a * 3 + wob[1] * 6));
          g.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad * (0.7 + wob[2] * 0.5));
        }
        g.stroke();
      }
    }
  },
  grid(g, w, h, r) {
    g.fillStyle = "#f7f4ed"; g.fillRect(0, 0, w, h);
    const cols = 3, rows = Math.max(2, Math.round(3 * h / w)), gap = w * 0.03, cw = (w - gap * (cols + 1)) / cols, ch = (h - gap * (rows + 1)) / rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const x = gap + i * (cw + gap), y = gap + j * (ch + gap), hue = 190 + r() * 40;
      g.save(); g.beginPath(); g.rect(x, y, cw, ch); g.clip(); g.translate(x, y);
      skyFill(g, cw, ch, `hsl(${hue} 55% ${55 + r() * 20}%)`, `hsl(${30 + r() * 20} 70% 85%)`);
      ridge(g, cw, ch, ch * (0.5 + r() * 0.2), ch * 0.3, r, `hsl(${r() < 0.5 ? 130 : 25} ${20 + r() * 25}% ${30 + r() * 20}%)`);
      g.restore();
    }
  },
  poster(g, w, h, r) {
    const sky = pick(r, [["#f2a65a", "#f7d9a4"], ["#3d7a8c", "#bfe0d5"], ["#e4674a", "#f6c98c"]]);
    skyFill(g, w, h, sky[0], sky[1]);
    g.fillStyle = "#fdf3d0"; g.beginPath(); g.arc(w * (0.3 + r() * 0.4), h * 0.3, w * 0.13, 0, 7); g.fill();
    const tones = pick(r, [["#b5533c", "#8c3b2f", "#5c2a26"], ["#5f8f72", "#3e6b58", "#27463d"], ["#8a7ab8", "#5f518f", "#3b3160"]]);
    ridge(g, w, h, h * 0.52, h * 0.16, r, tones[0]);
    ridge(g, w, h, h * 0.66, h * 0.12, r, tones[1]);
    ridge(g, w, h, h * 0.8, h * 0.07, r, tones[2]);
    g.fillStyle = "#f6efdc"; g.fillRect(0, h * 0.86, w, h * 0.14);
    g.fillStyle = tones[2]; g.font = `bold ${h * 0.055}px sans-serif`; g.textAlign = "center"; g.fillText("NATIONAL PARK", w / 2, h * 0.95);
  },
  abstract(g, w, h, r) {
    g.fillStyle = "#efe6d3"; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 6; i++) {
      g.fillStyle = pick(r, ["#c2622d", "#2f4858", "#e3b23c", "#7a9e7e", "#33658a"]);
      g.beginPath(); g.ellipse(r() * w, r() * h, w * (0.1 + r() * 0.2), h * (0.08 + r() * 0.18), r() * 3, 0, 7); g.fill();
    }
  }
} satisfies Record<string, Painter>;
function pictureFor(name: string): keyof typeof PICTURES {
  if (/grid/.test(name)) return "grid";
  if (/panorama|yosemite|valley/.test(name)) return "valley";
  if (/topo|map/.test(name)) return "topo";
  if (/summit|photo|peak/.test(name)) return "summit";
  if (/print|poster|park/.test(name)) return "poster";
  return "abstract";
}
const pictureMat = (name: string, seed: string, aspect: number) => cached(`pic${name}/${seed}/${aspect.toFixed(2)}`, () => {
  const w = aspect >= 1 ? 512 : Math.round(512 * aspect), h = aspect >= 1 ? Math.round(512 / aspect) : 512;
  return new THREE.MeshStandardMaterial({ map: canvasTex(w, h, (g, cw, ch) => PICTURES[pictureFor(name)](g, cw, ch, rng(seed))), roughness: 0.6 });
});
// Carving for the gilt frames' carved band: C-scrolls, leaves and a rosette in worn gold leaf, drawn
// along a band len long and T across. One tile runs four times as long as it is wide; a vertical
// rail gets the same carving turned upright.
function paintCarving(g: CanvasRenderingContext2D, len: number, T: number) {
  const grad = g.createLinearGradient(0, 0, 0, T);
  grad.addColorStop(0, "#e9c870"); grad.addColorStop(0.5, "#b8903e"); grad.addColorStop(1, "#7d5c24");
  g.fillStyle = grad; g.fillRect(0, 0, len, T);
  const r = rng("carving"), mid = T / 2, step = len / 2;
  for (let k = 0; k < 2; k++) {
    const cx = step * k + step / 2;
    for (const [dx, lw, col] of [[1.5, T * 0.11, "rgba(70,45,12,.75)"], [0, T * 0.08, "#f6dc8c"]] as const) {
      g.strokeStyle = col; g.lineWidth = lw; g.lineCap = "round";
      for (const s of [-1, 1]) { // a C-scroll each side of the rosette
        g.beginPath(); g.arc(cx + s * step * 0.28 + dx, mid + dx, T * 0.26, s > 0 ? Math.PI * 0.6 : -Math.PI * 0.4, s > 0 ? Math.PI * 2.1 : Math.PI * 1.1); g.stroke();
      }
    }
    g.fillStyle = "rgba(70,45,12,.7)"; g.beginPath(); g.arc(cx + 1.5, mid + 1.5, T * 0.2, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#f3d683"; g.beginPath(); g.arc(cx, mid, T * 0.18, 0, Math.PI * 2); g.fill();
    for (const s of [-1, 1]) { // leaves at the tile's ends
      g.fillStyle = "#d9b45e"; g.beginPath(); g.ellipse(cx + s * step * 0.48, mid, T * 0.22, T * 0.1, s * 0.5, 0, Math.PI * 2); g.fill();
    }
  }
  for (let i = 0; i < 260; i++) { // worn leaf: the dark bole showing through
    g.fillStyle = `rgba(60,38,10,${0.08 + r() * 0.18})`;
    g.fillRect(r() * len, r() * T, 1 + r() * 2, 1 + r() * 2);
  }
}
const CARVED = {
  h: canvasTex(256, 64, paintCarving),
  v: canvasTex(64, 256, (g, w, h) => { g.translate(w, 0); g.rotate(Math.PI / 2); paintCarving(g, h, w); })
};
// Gold leaf for a plain band of a gilt frame, in the shared palette: [roughness, metalness] per tone.
const GILT_FINISH: Record<Exclude<BandTone, "carved">, [number, number]> = { gilt: [0.36, 0.85], shadow: [0.7, 0.4], bead: [0.28, 0.9] };
const giltMat = (tone: Exclude<BandTone, "carved">, color: string) => M(color, ...GILT_FINISH[tone]);
// The carved band's carving, repeated along a rail len long and across wide; vertical rails use
// the upright tile.
function carvedMat(len: number, across: number, vertical = false) {
  const n = Math.max(1, Math.round(len / (across * 4)));
  return cached(`giltcarved/${n}/${vertical}`, () => {
    const t = (vertical ? CARVED.v : CARVED.h).clone();
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (vertical) t.repeat.set(1, n); else t.repeat.set(n, 1);
    t.needsUpdate = true;
    return new THREE.MeshStandardMaterial({ map: t, bumpMap: t, bumpScale: 1.2, metalness: 0.7, roughness: 0.42 });
  });
}
// One of Femi's prints, cropped to fill a w by h pane the way a print shop would, then painted so it
// sits in the flat-shaded room like everything else: every frame keeps the same level of detail,
// the painter's filter turns that detail into smooth strokes, and the texture is blended, not blocky.
const PRINT_PIXELS_PER_INCH = 7;
const photoMat = (key: string, w: number, h: number) => cached(`photo${key}/${w.toFixed(1)}x${h.toFixed(1)}`, () => {
  const cv = document.createElement("canvas"), g = cv.getContext("2d", { willReadFrequently: true })!;
  cv.width = Math.max(4, Math.round(w * PRINT_PIXELS_PER_INCH));
  cv.height = Math.max(4, Math.round(h * PRINT_PIXELS_PER_INCH));
  g.fillStyle = "#8a8f94"; g.fillRect(0, 0, cv.width, cv.height); // shown until the photo arrives
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  const img = new Image();
  img.onload = () => {
    const aspect = w / h, sw = Math.min(img.width, img.height * aspect), sh = sw / aspect;
    g.imageSmoothingQuality = "high";
    g.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, cv.width, cv.height);
    const px = g.getImageData(0, 0, cv.width, cv.height);
    px.data.set(kuwahara(px.data, cv.width, cv.height, 4));
    g.putImageData(px, 0, 0);
    t.needsUpdate = true;
  };
  const { file } = PRINTS[key]!; // photoMat is only asked for prints that exist
  img.onerror = () => console.error("Could not load the print", file);
  img.src = file;
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.45 });
});
// Indigo resist-dyed cloth: a grid of cells, each with its own motif.
const adireMat = (c: string, aspect: number) => cached(`adire${c}/${aspect.toFixed(2)}`, () => new THREE.MeshStandardMaterial({
  roughness: 1, side: THREE.DoubleSide,
  map: canvasTex(384, Math.round(384 / aspect), (g, w, h) => {
    const r = rng("adire" + c), cols = 4, cell = w / cols, rows = Math.ceil(h / cell);
    g.fillStyle = "#" + shade(c, -0.25).getHexString(); g.fillRect(0, 0, w, h);
    g.strokeStyle = g.fillStyle = "rgba(232,238,250,.9)"; g.lineWidth = 2.5;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const x = i * cell, y = j * cell, cx = x + cell / 2, cy = y + cell / 2, kind = Math.floor(r() * 4);
      g.strokeRect(x + 4, y + 4, cell - 8, cell - 8);
      if (kind === 0) for (let k = 1; k <= 3; k++) { g.beginPath(); g.arc(cx, cy, cell * 0.11 * k, 0, 7); g.stroke(); }
      if (kind === 1) for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) { g.beginPath(); g.arc(x + cell * (0.2 + a * 0.2), y + cell * (0.2 + b * 0.2), 3, 0, 7); g.fill(); }
      if (kind === 2) for (let k = -3; k <= 3; k++) { g.beginPath(); g.moveTo(cx + k * cell * 0.11 - cell * 0.25, y + cell * 0.82); g.lineTo(cx + k * cell * 0.11 + cell * 0.25, y + cell * 0.18); g.stroke(); }
      if (kind === 3) for (let a = 0; a < 8; a++) { g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a * Math.PI / 4) * cell * 0.36, cy + Math.sin(a * Math.PI / 4) * cell * 0.36); g.stroke(); }
    }
  })
}));
// Button-tufted upholstery seen from above: two staggered rows of buttons with pleats running between them.
const tuftMat = (c: string, aspect: number) => cached(`tuft${c}/${aspect.toFixed(2)}`, () => new THREE.MeshStandardMaterial({
  roughness: 1,
  map: canvasTex(768, Math.max(64, Math.round(768 / aspect)), (g, w, h) => {
    const hex = (k: number) => "#" + shade(c, k).getHexString(), cols = Math.max(2, Math.round(7 * aspect / 2.9));
    g.fillStyle = hex(0); g.fillRect(0, 0, w, h);
    const rows: [[number, number][], [number, number][]] = [[...Array(cols)].map((_, i) => [w * (i + 1) / (cols + 1), h / 3]), [...Array(cols - 1)].map((_, i) => [w * (i + 1.5) / (cols + 1), h * 2 / 3])];
    // puffed cushion between the buttons
    for (let i = 0; i <= cols; i++) for (const y of [h / 6, h / 2, h * 5 / 6]) {
      const x = w * (i + (y === h / 2 ? 1 : 0.5)) / (cols + 1), rad = w / (cols + 1) * 0.7, grad = g.createRadialGradient(x, y, 0, x, y, rad);
      grad.addColorStop(0, "rgba(255,255,255,.10)"); grad.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = grad; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    g.strokeStyle = hex(-0.45); g.lineWidth = 2;
    const line = (p: [number, number], q: [number, number]) => { g.beginPath(); g.moveTo(...p); g.lineTo(...q); g.stroke(); };
    rows[0].forEach((p, i) => { line(p, [p[0], 0]); if (rows[1][i]) line(p, rows[1][i]); const prev = rows[1][i - 1]; if (prev) line(p, prev); });
    rows[1].forEach(p => line(p, [p[0], h]));
    for (const [x, y] of rows.flat()) {
      const grad = g.createRadialGradient(x, y, 0, x, y, 16);
      grad.addColorStop(0, "rgba(0,0,0,.55)"); grad.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = grad; g.fillRect(x - 16, y - 16, 32, 32);
      g.fillStyle = hex(-0.6); g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill();
    }
  })
}));
// Woven upholstery: a fine basket weave with slubs, used as both the colour map and the bump map.
const fabricTex = (() => {
  const t = canvasTex(256, 256, (g, w, h) => {
    const r = rng("weave");
    g.fillStyle = "#e9e7e2"; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) {
      const across = ((x + y) / 4) % 2 === 0, k = 0.05 + r() * 0.07;
      g.fillStyle = `rgba(0,0,0,${k})`;
      g.fillRect(x, y, across ? 4 : 2, across ? 2 : 4);
    }
    for (let i = 0; i < 260; i++) { // slubs: thicker bits of yarn
      g.fillStyle = `rgba(255,255,255,${0.08 + r() * 0.12})`;
      g.fillRect(r() * w, r() * h, 3 + r() * 6, 1);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(14, 7);
  return t;
})();
const fabricMat = (c: THREE.ColorRepresentation, sheen = 0.8) => cached(`fabric${col(c).getHexString()}/${sheen}`, () => new THREE.MeshPhysicalMaterial({
  color: col(c), map: fabricTex, bumpMap: fabricTex, bumpScale: 0.35, roughness: 0.9,
  sheen, sheenRoughness: 0.6, sheenColor: shade(c, 0.4)
}));
// Femi's bed is upholstered in a light heather grey: frame, rails and a channel-tufted headboard.
const BED_FABRIC = "#b8b5ae";
// The headboard's face: heather fabric stitched into a grid of padded rectangles.
const headboardMat = (c: string, aspect: number) => cached(`headboard${c}/${aspect.toFixed(2)}`, () => {
  const map = canvasTex(768, Math.max(64, Math.round(768 / aspect)), (g, w, h) => {
    const r = rng("heather"), hex = (k: number) => "#" + shade(c, k).getHexString(), cols = Math.max(2, Math.round(aspect * 2.4)), rows = 3;
    g.fillStyle = hex(0); g.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) { g.fillStyle = r() < 0.5 ? "rgba(255,255,255,.10)" : "rgba(0,0,0,.08)"; g.fillRect(r() * w, r() * h, 2, 1); }
    const cw = w / cols, ch = h / rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) { // each pad puffs out a little
      const x = i * cw + cw / 2, y = j * ch + ch / 2, grad = g.createRadialGradient(x, y, 0, x, y, Math.max(cw, ch) * 0.7);
      grad.addColorStop(0, "rgba(255,255,255,.12)"); grad.addColorStop(1, "rgba(0,0,0,.10)");
      g.fillStyle = grad; g.fillRect(i * cw, j * ch, cw, ch);
    }
    g.strokeStyle = hex(-0.3); g.lineWidth = 3;
    for (let i = 1; i < cols; i++) { g.beginPath(); g.moveTo(i * cw, 0); g.lineTo(i * cw, h); g.stroke(); }
    for (let j = 1; j < rows; j++) { g.beginPath(); g.moveTo(0, j * ch); g.lineTo(w, j * ch); g.stroke(); }
  });
  return new THREE.MeshStandardMaterial({ map, bumpMap: map, bumpScale: 1.2, roughness: 0.95 });
});
// The comforter: a sage quilt pinched on a diamond grid, each pinch a little X with puffy fill between.
const quiltMat = (c: string, aspect: number) => cached(`quilt${c}/${aspect.toFixed(2)}`, () => {
  const map = canvasTex(1024, Math.max(64, Math.round(1024 / aspect)), (g, w, h) => {
    // pinches about every 5 1/2 in across a 67 in comforter
    const hex = (k: number) => "#" + shade(c, k).getHexString(), step = w / Math.max(6, Math.round(aspect * 11));
    g.fillStyle = hex(0); g.fillRect(0, 0, w, h);
    for (let row = 0, y = 0; y < h + step; row++, y += step * 0.75) for (let x = row % 2 ? step / 2 : 0; x < w + step; x += step) {
      const grad = g.createRadialGradient(x, y, 0, x, y, step * 0.6);
      grad.addColorStop(0, "rgba(0,0,0,.10)"); grad.addColorStop(0.2, "rgba(0,0,0,.02)"); grad.addColorStop(0.65, "rgba(255,255,255,.06)"); grad.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = grad; g.fillRect(x - step, y - step, step * 2, step * 2);
      g.strokeStyle = hex(-0.18); g.lineWidth = 1.2;
      for (const [dx, dy] of [[1, 1], [1, -1]] as const) { g.beginPath(); g.moveTo(x - dx * 3.5, y - dy * 3.5); g.lineTo(x + dx * 3.5, y + dy * 3.5); g.stroke(); }
    }
  });
  return new THREE.MeshStandardMaterial({ map, bumpMap: map, bumpScale: 1.5, roughness: 0.92 });
});
// Woven cane, as on the nightstand's drawer front.
const rattanMat = () => cached("rattan", () => {
  const map = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = "#6e5232"; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 8) for (let x = 0; x < w; x += 8) {
      g.fillStyle = (x + y) % 16 ? "#c9ad7a" : "#b8975f";
      g.fillRect(x + 1, y + 2, 6, 4); g.fillRect(x + 2, y + 1, 4, 6);
    }
  });
  map.wrapS = map.wrapT = THREE.RepeatWrapping; map.repeat.set(3, 1.2);
  return new THREE.MeshStandardMaterial({ map, bumpMap: map, bumpScale: 0.6, roughness: 0.85 });
});
// BÖJA's shade: diagonal bamboo strips with gaps the bulb shines through.
const bambooMat = () => cached("bamboo", () => {
  const alpha = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = "#000"; g.fillRect(0, 0, w, h);
    g.strokeStyle = "#fff"; g.lineWidth = 9;
    for (let k = -w; k < 2 * w; k += 32) for (const s of [1, -1]) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k + s * h, h); g.stroke(); }
  });
  alpha.colorSpace = THREE.NoColorSpace;
  alpha.wrapS = alpha.wrapT = THREE.RepeatWrapping; alpha.repeat.set(4, 3);
  return new THREE.MeshStandardMaterial({ color: 0xc9a46a, roughness: 0.8, alphaMap: alpha, alphaTest: 0.5, side: THREE.DoubleSide });
});
// A bean bag's sack: a sphere pushed into shape. The beans settle into a wide flat base with
// bulging sides, the back stays up as a backrest, the seat sinks where someone sat, and the
// cover creases round that dent.
function sackGeometry(a: number, dp: number, h: number, seed: string) {
  const geo = new THREE.SphereGeometry(1, 128, 88), pos = geo.attributes.position!, r = rng(seed);
  const ph = [...Array(5)].map(() => r() * 6.3) as [number, number, number, number, number], body = h * 0.64, seatZ = dp * 0.1;
  const smooth = (lo: number, hi: number, v: number) => { const t = clamp((v - lo) / (hi - lo), 0, 1); return t * t * (3 - 2 * t); };
  let backTop: Point = [0, 0, 0];
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i), uy = pos.getY(i), uz = pos.getZ(i);
    // settled profile: a flat contact patch, sides that bulge low and tuck under, a rounded top
    const bulge = 1 + 0.07 * Math.exp(-(((uy - 0.05) / 0.35) ** 2));
    let x = ux * bulge * a / 2, z = uz * bulge * dp / 2;
    let y = uy < 0 ? body * 0.1 * Math.sqrt(Math.max(0, 1 - (uy / 0.3) ** 2)) : body * (0.1 + 0.9 * uy);
    // backrest: the whole rear rim of the top stands up as one wide roll, leaning slightly forward
    const ring = Math.hypot(ux, uz), behind = ring > 1e-6 ? -uz / ring : 0;
    const back = smooth(-0.35, 0.75, behind) * smooth(0.05, 0.6, uy) * smooth(0.05, 0.5, ring);
    y += (h - body) * back;
    z += dp * 0.06 * back;
    // the front lip slumps forward
    z += dp * 0.05 * Math.max(uz, 0) * Math.exp(-(((uy - 0.15) / 0.3) ** 2));
    // where someone sat
    const dent = Math.exp(-((x / (a * 0.26)) ** 2 + ((z - seatZ) / (dp * 0.24)) ** 2)) * Math.max(uy, 0);
    y -= h * 0.2 * dent;
    // creases radiating from the dent, and looser folds round the sides
    const around = Math.atan2(z - seatZ, x), rim = 4 * dent * (1 - dent);
    const crease = rim * (0.5 * Math.sin(around * 7 + ph[0]) + 0.25 * Math.sin(around * 13 + ph[1]));
    const side = Math.exp(-(((uy + 0.05) / 0.45) ** 2)) * 0.35 * Math.sin(Math.atan2(uz, ux) * 9 + uy * 4 + ph[2]);
    const wrinkle = 0.15 * Math.sin(ux * 6 + uy * 4 + ph[3]) * Math.sin(uz * 7 - uy * 3 + ph[4]);
    const push = crease + side + wrinkle;
    x += ux * push; z += uz * push; y = Math.max(y + uy * push, 0);
    pos.setXYZ(i, x, y, z);
    if (Math.abs(x) < a * 0.08 && z < 0 && y > backTop[1]) backTop = [x, y, z];
  }
  geo.computeVertexNormals();
  // the sphere repeats vertices along its seam and at its poles; give each copy the same normal
  const nrm = geo.attributes.normal!, shared = new Map<string, Point>(), key = (i: number) => [pos.getX(i), pos.getY(i), pos.getZ(i)].map(v => v.toFixed(3)).join();
  for (let i = 0; i < pos.count; i++) {
    const k = key(i), s = shared.get(k) || shared.set(k, [0, 0, 0]).get(k)!;
    s[0] += nrm.getX(i); s[1] += nrm.getY(i); s[2] += nrm.getZ(i);
  }
  for (let i = 0; i < pos.count; i++) {
    const [nx, ny, nz] = shared.get(key(i))!, len = Math.hypot(nx, ny, nz) || 1;
    nrm.setXYZ(i, nx / len, ny / len, nz / len);
  }
  geo.userData.backTop = backTop;
  return geo;
}
const rugMat = (c: string, name: string, aspect: number) => cached(`rug${c}/${/jute/.test(name)}/${aspect.toFixed(2)}`, () => new THREE.MeshStandardMaterial({
  roughness: 1,
  map: canvasTex(512, Math.max(64, Math.round(512 / aspect)), (g, w, h) => {
    const r = rng("rug" + c), hex = (k: number) => "#" + shade(c, k).getHexString();
    g.fillStyle = hex(0); g.fillRect(0, 0, w, h);
    if (/jute/.test(name)) {
      for (let y = 0; y < h; y += 5) { g.fillStyle = `rgba(90,60,20,${0.08 + r() * 0.14})`; g.fillRect(0, y, w, 2.5); }
      for (let x = 0; x < w; x += 9) { g.fillStyle = "rgba(255,245,220,.10)"; g.fillRect(x, 0, 3, h); }
    } else {
      const b = Math.min(w, h) * 0.07;
      g.strokeStyle = hex(-0.3); g.lineWidth = b * 0.5; g.strokeRect(b, b, w - 2 * b, h - 2 * b);
      g.strokeStyle = hex(0.45); g.lineWidth = b * 0.2; g.strokeRect(b * 1.8, b * 1.8, w - 3.6 * b, h - 3.6 * b);
      g.strokeStyle = hex(-0.18); g.lineWidth = 3;
      const s = Math.min(w, h) * 0.16;
      for (let x = b * 2.6 + s / 2; x < w - b * 2.6; x += s) for (let y = b * 2.6 + s / 2; y < h - b * 2.6; y += s) {
        g.beginPath(); g.moveTo(x, y - s * 0.4); g.lineTo(x + s * 0.4, y); g.lineTo(x, y + s * 0.4); g.lineTo(x - s * 0.4, y); g.closePath(); g.stroke();
      }
    }
  })
}));

// A grid of points as one smooth surface; at(i, j) gives each point and its texture coordinate.
type GridAt = (i: number, j: number) => [Point, [number, number]];
function gridGeometry(nu: number, nv: number, at: GridAt, flip = false) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const [p, t] = at(i, j); pos.push(...p); uv.push(...t); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    idx.push(...(flip ? [a, b, c, b, d, c] : [a, c, b, b, c, d]));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}
// A cord along a run of points, for piping, hems and the folded edge of a throw.
function cord(g: THREE.Object3D, pts: Point[], radius: number, m: THREE.Material, closed = false) {
  const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), closed);
  g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, pts.length * 2, radius, 6, closed), m));
}
// A pillow (see pillowPoint) placed with its middle at (x, y, z). `stand` tips it back from lying
// flat, in radians, so the far end rests against whatever is behind it. `welt` pipes the seam.
interface PillowSpec { w: number; len: number; t: number; x: number; y: number; z: number; stand?: number; m: THREE.Material; under?: THREE.Material; welt?: THREE.Material; seed?: number; dent?: number }
function pillow(g: THREE.Object3D, { w, len, t, x, y, z, stand = 0, m, under = m, welt, seed = 0, dent = 0 }: PillowSpec) {
  const o = { w, len, t, seed, dent }, n = 40, at = (side: number): GridAt => (i, j) => {
    const u = -1 + 2 * i / n, v = -1 + 2 * j / n;
    return [pillowPoint(u, v, side, o), [i / n, j / n]];
  };
  const p = new THREE.Group();
  p.add(new THREE.Mesh(gridGeometry(n, n, at(1)), m), new THREE.Mesh(gridGeometry(n, n, at(-1), true), under));
  if (welt) {
    const ring: Point[] = [];
    for (let k = 0; k < 4 * n; k++) {
      const s = k % n / n * 2 - 1, edge = Math.floor(k / n);
      ring.push(pillowPoint(...[[s, -1], [1, s], [-s, 1], [-1, -s]][edge] as [number, number], 1, o));
    }
    cord(p, ring, 0.22, welt, true);
  }
  p.position.set(x, y, z);
  p.rotation.x = stand;
  g.add(p);
  return p;
}
// A chunky stocking-stitch knit: columns of V-shaped stitches, each leg a plump twisted loop.
const knitTex = (() => {
  const t = canvasTex(256, 256, (g, w, h) => {
    const r = rng("knit"), cols = 4, rows = 5, cw = w / cols, rh = h / rows;
    g.fillStyle = "#7c7c7c"; g.fillRect(0, 0, w, h);
    for (let j = -1; j <= rows; j++) for (let i = 0; i < cols; i++) for (const s of [-1, 1]) {
      const x = i * cw + cw / 2 + s * cw * 0.2, y = j * rh + rh * 0.5;
      g.save(); g.translate(x, y); g.rotate(s * 0.5);
      const lit = 238 + Math.floor(r() * 17), grad = g.createLinearGradient(-cw * 0.2, 0, cw * 0.2, 0);
      grad.addColorStop(0, "rgb(150,150,150)"); grad.addColorStop(0.45, `rgb(${lit},${lit},${lit})`); grad.addColorStop(1, "rgb(160,160,160)");
      g.fillStyle = grad; g.beginPath(); g.ellipse(0, 0, cw * 0.19, rh * 0.6, 0, 0, 7); g.fill();
      // the twist of the yarn across each leg
      g.strokeStyle = "rgba(0,0,0,.12)"; g.lineWidth = 2;
      for (let k = -2; k <= 2; k++) { g.beginPath(); g.moveTo(-cw * 0.16, k * rh * 0.2 - 4); g.lineTo(cw * 0.16, k * rh * 0.2 + 4); g.stroke(); }
      g.restore();
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
})();
const knitMat = (c: THREE.ColorRepresentation) => cached("knit" + col(c).getHexString(), () => new THREE.MeshPhysicalMaterial({
  color: shade(c, 0.18), map: knitTex, bumpMap: knitTex, bumpScale: 3, roughness: 0.95, side: THREE.DoubleSide,
  sheen: 0.6, sheenRoughness: 0.8, sheenColor: shade(c, 0.35)
}));
// A knit throw w by d laid flat with its middle at (cx, cz), turned `turn` radians, then draped over
// the bed described by `bed` (see drapePoint). It is folded in half, so the edge toward the head is
// a thick fold; the other edges are hemmed and the short ends finish in a knotted fringe.
interface ThrowSpec { w: number; d: number; cx: number; cz: number; turn?: number; bed: DrapeBed; c: string; seed?: number }
function throwBlanket(g: THREE.Object3D, { w, d, cx, cz, turn = 0, bed, c, seed = 0 }: ThrowSpec) {
  const nu = Math.round(w * 1.6), nv = Math.round(d * 1.6), tile = 4.5, m = knitMat(c);
  const cos = Math.cos(turn), sin = Math.sin(turn), grid: Point[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const lx = -w / 2 + w * i / nu, lz = -d / 2 + d * j / nv;
    const p = drapePoint(cx + lx * cos - lz * sin, cz + lx * sin + lz * cos, { ...bed, seed });
    // the knit lies a little loose on top, in soft ripples
    p[1] += 0.25 * Math.max(0, Math.sin(lx * 0.35 + seed) * Math.sin(lz * 0.5 - seed)) * (p[1] >= bed.top - 0.01 ? 1 : 0);
    grid.push(p);
  }
  const at = (i: number, j: number) => grid[j * (nu + 1) + i]!;
  g.add(new THREE.Mesh(gridGeometry(nu, nv, (i, j) => [at(i, j), [w * i / nu / tile, d * j / nv / tile]]), m));
  const row = (j: number, from: number, to: number) => [...Array(Math.abs(to - from) + 1)].map((_, k) => at(from + Math.sign(to - from) * k, j));
  const column = (i: number, from: number, to: number) => [...Array(Math.abs(to - from) + 1)].map((_, k) => at(i, from + Math.sign(to - from) * k));
  cord(g, row(0, 0, nu), 0.6, m);
  cord(g, row(nv, 0, nu), 0.3, m);
  for (const i of [0, nu]) cord(g, column(i, 0, nv), 0.3, m);
  // fringe: a knotted tassel every inch or so, carrying on the way the cloth falls
  const r = rng("fringe" + seed), fringe = M(shade(c, 0.05), 0.95), knot = new THREE.SphereGeometry(0.17, 6, 4);
  for (const [i, prev] of [[0, 4], [nu, nu - 4]] as const) for (let j = 1; j < nv; j++) {
    const p = new THREE.Vector3(...at(i, j)), dir = p.clone().sub(new THREE.Vector3(...at(prev, j))).normalize();
    dir.x += (r() - 0.5) * 0.15; dir.z += (r() - 0.5) * 0.15; dir.normalize();
    const len = 1.6 + r() * 0.5, t = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.09, len, 4), fringe);
    t.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    t.position.copy(p).addScaledVector(dir, 0.3 + len / 2);
    const k = new THREE.Mesh(knot, fringe);
    k.position.copy(p).addScaledVector(dir, 0.35);
    g.add(t, k);
  }
}
/* ---------- furniture models ---------- */
// Every model is built facing +z, in a frame `a` wide and `dp` deep, with its underside at y = 0.
const SHOE_COLORS = ["#2b2d33", "#f1efe9", "#8a4b2a", "#3d5a80", "#b23a48", "#5b6e4d", "#c9a227", "#6d6875"];
const CLOTHES = ["#27374d", "#5b6e4d", "#e9e2d0", "#a4553a", "#3a3d45", "#6b8fb5", "#8c8577", "#141518", "#b89b5e"];
const BOOKS = ["#8c3b2f", "#2f4858", "#e3b23c", "#f1ead8", "#4f6d7a", "#33658a", "#7a9e7e", "#2b2d33", "#c2622d", "#b7a99a"];
function shoe(g: THREE.Object3D, x: number, y: number, z: number, len: number, c: string) {
  bxm(g, 3.7, 0.8, len, x, y, z, M("#f2f0ea", 0.9), 0.3);
  bxm(g, 3.5, 2, len * 0.96, x, y + 0.7, z, M(c, 0.85), 0.9);
  bxm(g, 3.3, 1.5, len * 0.42, x, y + 2.2, z - len * 0.27, M(c, 0.85), 0.6);
}
function shoeRow(g: THREE.Object3D, width: number, y: number, z: number, len: number, r: Rand) {
  const count = Math.max(Math.floor(width / 9.4), width >= 8 ? 1 : 0);
  for (let i = 0; i < count; i++) {
    const c = pick(r, SHOE_COLORS), x = -width / 2 + width / count * (i + 0.5);
    if (r() < 0.1) continue;
    shoe(g, x - 2.05, y, z, len, c); shoe(g, x + 2.05, y, z, len, c);
  }
}
function fronts(g: THREE.Object3D, width: number, y0: number, y1: number, z: number, rows: number, cols: number, m: THREE.Material, handle: "knob" | "pull") {
  const ch = (y1 - y0) / rows, cw = width / cols;
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
    const x = -width / 2 + cw * (j + 0.5), y = y0 + ch * i;
    bxm(g, cw - 0.5, ch - 0.5, 0.7, x, y + 0.25, z + 0.35, m, 0.15);
    if (handle === "knob") for (const k of cw > 26 ? [-0.25, 0.25] : [0]) ball(g, 0.65, x + k * cw, y + ch / 2, z + 1.2, BRASS);
    if (handle === "pull") bxm(g, cw * 0.4, 0.5, 0.7, x, y + ch - 2.4, z + 0.7, DARK_METAL);
  }
}
interface ModelSpec { it: Item; a: number; dp: number; h: number; c: string; name: string; wall: boolean; r: Rand }
function chest(g: THREE.Object3D, { a, dp, h, c, name }: ModelSpec, leg: number, maxRows: number) {
  const surface = /painted/.test(name) ? (k: number) => M(shade(c, k), 0.7) : (k: number) => wood(shade(c, k)); // paint is matte, with no grain
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) bxm(g, 1.6, leg, 1.6, sx * (a / 2 - 1.4), 0, sz * (dp / 2 - 1.4), surface(-0.35));
  bxm(g, a, h - leg - 1, dp - 0.7, 0, leg, -0.35, surface(0));
  bxm(g, a, 1, dp, 0, h - 1, 0, surface(-0.12), 0.2);
  fronts(g, a - 1.2, leg + 0.6, h - 1.5, dp / 2 - 0.7, clamp(Math.round((h - leg) / 9), 1, maxRows), a > 44 ? 2 : 1, surface(0.14), "knob");
}
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

const MODELS: Record<Kind, (g: THREE.Group, x: ModelSpec) => void> = {
  // Femi's bed: grey upholstered frame and channel-tufted headboard, linen sheets and pillows, a sage
  // quilted comforter with shams to match, and the palette's indigo pillow and terracotta throw.
  bed(g, { it, a, dp, h, c }) {
    const hb = it.headH > 0 ? Math.min(it.headT, dp) : 0, len = dp - hb, zc = hb / 2, foot = zc + len / 2;
    const legH = Math.min(3, h * 0.12), railH = Math.min(10, h * 0.4), frame = fabricMat(BED_FABRIC), legs = M("#2a2a2c", 0.6);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) bxm(g, 2, legH, 2, sx * (a / 2 - 2.5), 0, zc + sz * (len / 2 - 2.5), legs);
    bxm(g, a, railH, len, 0, legH, zc, frame, 1.2);
    const mBot = legH + railH - 1.5, mh = Math.max(h - mBot, 2);
    const sheets = M(THEME.sheets, 0.95);
    bxm(g, a - 2, mh, len - 2, 0, mBot, zc, sheets, 1.8);
    const dl = len * 0.7, side = M(c, 0.95);
    const duvet = bxm(g, a + 0.8, mh * 0.8 + 1.2, dl, 0, h - mh * 0.8, foot - dl / 2 + 0.3, side, 1.6)!;
    duvet.material = [side, side, quiltMat(c, (a + 0.8) / dl), side, side, side];
    bxm(g, a + 1, 1.4, 7, 0, h + 0.5, foot - dl + 2, sheets, 0.6); // sheet turned down over the comforter
    // linen sleeping pillows standing against the headboard, the comforter's quilted shams leaning on
    // them, and one piped indigo lumbar pillow leaning on the shams
    const pw = (a - 9) / 2, head = zc - len / 2, linen = fabricMat(THEME.sheets);
    for (const sx of [-1, 1]) pillow(g, { w: pw - 1, len: 19, t: 6.5, x: sx * (pw / 2 + 1.5), y: h + 9.2, z: head + 6.5, stand: 1.25, m: linen, seed: sx, dent: 0.35 });
    const shamW = pw - 2.5, sham = quiltMat(c, shamW / 20), shamBack = M(c, 0.95);
    for (const sx of [-1, 1]) pillow(g, { w: shamW, len: 20, t: 6, x: sx * (pw / 2 + 1.5), y: h + 8.9, z: head + 15.6, stand: 0.9, m: sham, under: shamBack, welt: M(shade(c, -0.08), 0.95), seed: 3 + sx });
    const accent = fabricMat(THEME.accent, 0.2);
    pillow(g, { w: Math.min(20, a * 0.32), len: 12, t: 5, x: 0, y: h + 6, z: head + 22.6, stand: 1.1, m: accent, welt: M(shade(THEME.accent, -0.35), 0.8), seed: 7 });
    // a chunky terracotta knit throw folded in half across the foot, a little off square. It hangs
    // down each long side and just over the foot end (above the bench) where there is room for it,
    // and stops short of the edge where the bed meets a wall or a piece of furniture.
    const lift = 0.5, top = h + 1.2 + lift, half = (a + 0.8) / 2 + lift, r = 1.6 + lift, z1 = foot + 0.3 + lift;
    const room = throwRoom(it), past = (drop: number) => drop + top - h - r + Math.PI * r / 2, open = (k: "left" | "right" | "foot") => room[k] >= 6;
    const xL = open("left") ? -(half - r + past(THROW_DROP.side)) : -(half - r - 3);
    const xR = open("right") ? half - r + past(THROW_DROP.side * 0.7) : half - r - 3; // room for the fringe on top
    const zF = open("foot") ? z1 - r + past(THROW_DROP.foot) : z1 - r - 1.5, zH = z1 - r - 20;
    throwBlanket(g, {
      w: xR - xL, d: zF - zH, cx: (xL + xR) / 2, cz: (zH + zF) / 2, turn: open("left") && open("right") ? 0.05 : 0, c: THEME.throw, seed: it.id.length,
      bed: { x0: -half, x1: half, z1, top, r, floor: 0.2, rest: room.shelf > it.z ? room.shelf - it.z + 0.4 : undefined }
    });
    if (hb) {
      bxm(g, a, it.headH, hb, 0, 0, -dp / 2 + hb / 2, frame, 0.8);
      // the padded face shows only above the mattress, so a headboard no taller than it has none
      const padH = it.headH - h + 2, pad = bxm(g, a - 0.4, padH, 1.2, 0, h - 2, -dp / 2 + hb + 0.6, frame, 0.5);
      if (pad) pad.material = [frame, frame, frame, frame, headboardMat(BED_FABRIC, (a - 0.4) / padH), frame];
    }
  },
  dresser: (g, x) => chest(g, x, x.h > 20 ? 3.5 : 2, 7),
  // Femi's own nightstand is solid wood with corner posts, a woven-cane drawer, a black bar pull and an open shelf low down.
  nightstand(g, x) {
    if (!/rattan/.test(x.name)) return chest(g, x, Math.min(5, x.h * 0.2), 3);
    const { a, dp, h, c } = x, m = wood(c), dark = wood(shade(c, -0.15)), top = 1.3, dh = h * 0.32, y0 = h - top - dh;
    bxm(g, a, top, dp, 0, h - top, 0, m, 0.15);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) bxm(g, 1.8, h - top, 1.8, sx * (a / 2 - 0.9), 0, sz * (dp / 2 - 0.9), m);
    bxm(g, a - 3.6, dh, dp - 2, 0, y0, -0.4, dark);
    bxm(g, a - 3.6, dh, 0.6, 0, y0, dp / 2 - 0.9, m);
    bxm(g, a - 6, dh - 2.4, 0.3, 0, y0 + 1.2, dp / 2 - 0.45, rattanMat());
    bxm(g, a * 0.34, 0.45, 0.5, 0, y0 + dh * 0.32, dp / 2 + 0.3, DARK_METAL);
    for (const sx of [-1, 1]) bxm(g, 0.45, 0.45, 0.7, sx * a * 0.16, y0 + dh * 0.32, dp / 2, DARK_METAL);
    bxm(g, a - 3.6, 0.9, dp - 3.6, 0, 3, 0, m);
    for (const sz of [-1, 1]) bxm(g, a - 3.6, 1.6, 0.8, 0, y0 - 1.6, sz * (dp / 2 - 0.9), dark);
  },
  wardrobe(g, { a, dp, h, c, name }) {
    if (/vilhatten/.test(name)) { // painted: a full-height door, a shorter one over two drawers, white mushroom knobs
      const paint = M(c, 0.75), knob = M("#f4f2ec", 0.45), front = dp / 2, half = (a - 0.6) / 2, drawers = h * 0.23, base = 3.4;
      bxm(g, a - 1.2, base, dp - 1.5, 0, 0, -0.75, M(shade(c, -0.3), 0.8));
      bxm(g, a, h - base, dp - 0.8, 0, base, -0.4, paint);
      const leaf = (x: number, y: number, w: number, ht: number) => bxm(g, w - 0.25, ht - 0.25, 0.75, x, y, front - 0.3, paint, 0.08);
      leaf(-half / 2, base + 0.3, half, h - base - 0.6);
      leaf(half / 2, base + 0.3 + drawers, half, h - base - 0.6 - drawers);
      for (let i = 0; i < 2; i++) leaf(half / 2, base + 0.3 + i * drawers / 2, half, drawers / 2);
      const knobAt = (x: number, y: number) => { cyl(g, 0.3, 0.3, 1, x, y, front + 0.5, knob, "z", 12); cyl(g, 0.65, 0.65, 0.4, x, y, front + 1.1, knob, "z", 18); };
      knobAt(-1.6, h * 0.5); knobAt(1.6, h * 0.5);
      for (let i = 0; i < 2; i++) knobAt(half / 2, base + 0.3 + drawers * (i + 0.7) / 2);
      return;
    }
    bxm(g, a - 2, 3, dp - 2, 0, 0, -0.5, wood(shade(c, -0.4)));
    bxm(g, a, h - 3, dp - 0.9, 0, 3, -0.45, wood(c));
    const doors = Math.max(1, Math.round(a / 20)), dw = (a - 0.6) / doors;
    for (let i = 0; i < doors; i++) {
      const x = -a / 2 + 0.3 + dw * (i + 0.5);
      bxm(g, dw - 0.4, h - 3.8, 0.8, x, 3.4, dp / 2 - 0.45, wood(shade(c, 0.12)), 0.1);
      bxm(g, 0.6, 10, 0.9, x + (i % 2 ? -1 : 1) * (dw / 2 - 2.2), 3 + (h - 3) * 0.45, dp / 2 + 0.4, DARK_METAL);
    }
  },
  rack(g, { a, dp, h, r }) {
    for (const sx of [-1, 1]) {
      cyl(g, 0.6, 0.6, h - 3, sx * (a / 2 - 1), 3 + (h - 3) / 2, 0, METAL);
      bxm(g, 1.2, 1.2, dp, sx * (a / 2 - 1), 2, 0, METAL);
      for (const sz of [-1, 1]) ball(g, 1.1, sx * (a / 2 - 1), 1.1, sz * (dp / 2 - 1.2), DARK_METAL);
    }
    cyl(g, 0.55, 0.55, a - 2, 0, h - 0.6, 0, METAL, "x");
    bxm(g, a - 3, 0.5, dp - 3, 0, 4, 0, METAL);
    for (let x = -a / 2 + 4.5; x < a / 2 - 4; x += 3.3) {
      const len = Math.min(22 + r() * 20, h - 14), cw = Math.min(dp * 0.8, 17);
      bxm(g, 0.25, 2.2, 0.25, x, h - 3.4, 0, DARK_METAL);
      bxm(g, 1.5 + r(), len, cw, x, h - 3.6 - len, 0, M(pick(r, CLOTHES), 1), 0.7);
    }
  },
  shoe(g, { a, dp, h, c, name, r }) {
    const len = Math.min(10.5, dp - 1);
    if (/lack/.test(name)) { // LACK wall shelf unit: a back and one side panel, shelves cantilevered off them, open on the other side
      const m = M(c, 0.5), t = 1.9, shelves = 7, step = (h - t) / (shelves - 1);
      bxm(g, a, h, 0.6, 0, 0, -dp / 2 + 0.3, m);
      bxm(g, 1.4, h, dp, a / 2 - 0.7, 0, 0, m);
      for (let i = 0; i < shelves; i++) {
        bxm(g, a - 1.4, t, dp - 0.6, -0.7, i * step, 0.3, m);
        if (i === shelves - 1) continue;
        // shelves are shallower than a shoe, so each pair stands sideways, one shoe behind the other
        const pair = new THREE.Group(), cc = pick(r, SHOE_COLORS), sl = Math.min(a - 2.2, 11.5);
        pair.position.set(-0.7, i * step + t, 0.3);
        pair.rotation.y = Math.PI / 2;
        shoe(pair, -2.3, 0, 0, sl, cc); shoe(pair, 2.3, 0, 0, sl, cc);
        g.add(pair);
      }
    } else if (/kallax|cube/.test(name)) {
      const cols = Math.max(1, Math.round(a / 15)), rows = Math.max(1, Math.round(h / 14.6)), t = 1.5, m = wood(c);
      const cw = (a - 2 * t) / cols, ch = (h - 2 * t) / rows;
      bxm(g, a, t, dp, 0, 0, 0, m); bxm(g, a, t, dp, 0, h - t, 0, m);
      for (const sx of [-1, 1]) bxm(g, t, h - 2 * t, dp, sx * (a / 2 - t / 2), t, 0, m);
      bxm(g, a - 2 * t, h - 2 * t, 0.3, 0, t, -dp / 2 + 0.15, wood(shade(c, -0.1)));
      for (let i = 1; i < cols; i++) bxm(g, 0.6, h - 2 * t, dp - 0.4, -a / 2 + t + cw * i, t, 0.1, m);
      for (let j = 0; j < rows; j++) {
        if (j) bxm(g, a - 2 * t, 0.6, dp - 0.4, 0, t + ch * j - 0.3, 0.1, m);
        for (let i = 0; i < cols; i++) {
          const cell = new THREE.Group();
          cell.position.set(-a / 2 + t + cw * (i + 0.5), t + ch * j + 0.3, 0);
          shoeRow(cell, cw - 1.5, 0, 0, len, r);
          if (ch >= 11) { bxm(cell, cw - 0.6, 0.3, dp - 1, 0, ch / 2 - 0.3, 0, wood(shade(c, -0.05))); shoeRow(cell, cw - 1.5, ch / 2, 0, len, r); }
          g.add(cell);
        }
      }
    } else if (/cabinet/.test(name) || dp <= 10) {
      for (const sx of [-1, 1]) bxm(g, 1.4, 3, 1.4, sx * (a / 2 - 1.2), 0, dp / 2 - 1.2, wood(shade(c, -0.35)));
      bxm(g, a, h - 3, dp - 0.7, 0, 3, -0.35, wood(c));
      fronts(g, a - 1, 3.5, h - 0.5, dp / 2 - 0.7, clamp(Math.round(h / 16), 1, 4), 1, wood(shade(c, 0.14)), "pull");
    } else {
      const wire = /wire|seville|metal|tower/.test(name), m = wire ? METAL : wood(c), tiers = Math.max(2, Math.round(h / 7.5));
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) bxm(g, 1, h, 1, sx * (a / 2 - 0.5), 0, sz * (dp / 2 - 0.5), m);
      for (const sz of [-1, 1]) bxm(g, a, 0.8, 0.8, 0, h - 0.8, sz * (dp / 2 - 0.5), m);
      for (let i = 0; i < tiers; i++) {
        const y = 2 + i * (h - 2.6) / tiers;
        bxm(g, a - 0.4, 0.5, dp - 0.4, 0, y - 0.5, 0, m);
        shoeRow(g, a - 2.4, y, 0.2, len, r);
      }
    }
  },
  ottoman(g, { a, dp, h, c }) {
    const fabric = M(c, 1), feet = 1.6, lid = Math.min(4.5, h * 0.3);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) bxm(g, 1.8, feet, 1.8, sx * (a / 2 - 2), 0, sz * (dp / 2 - 2), M("#141416", 0.6));
    bxm(g, a, h - feet - lid + 0.4, dp, 0, feet, 0, fabric, 0.5);
    const top = bxm(g, a + 0.3, lid, dp + 0.3, 0, h - lid, 0, fabric, 1.2)!;
    top.material = [fabric, fabric, tuftMat(c, a / dp), fabric, fabric, fabric];
  },
  bench(g, { a, dp, h, c, name, r }) {
    const legs = wood(shade(c, -0.18));
    bxm(g, a, 1.6, dp, 0, h - 1.6, 0, wood(c), 0.3);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) bxm(g, 1.8, h - 1.6, 1.8, sx * (a / 2 - 2), 0, sz * (dp / 2 - 1.6), legs);
    for (const sz of [-1, 1]) bxm(g, a - 4, 2.2, 0.9, 0, h - 3.8, sz * (dp / 2 - 1.6), legs);
    if (/shoe/.test(name) && h > 12) for (const k of [0.15, 0.52]) {
      bxm(g, a - 3.6, 0.6, dp - 2, 0, h * k, 0, legs);
      shoeRow(g, a - 6, h * k + 0.6, 0, Math.min(10.5, dp - 2), r);
    } else bxm(g, a - 4, 1.2, 1.2, 0, h * 0.28, 0, legs);
  },
  shelf(g, { a, dp, h, c, r }) {
    const m = wood(c), bays = Math.max(1, Math.round(h / 12.5)), ch = (h - 0.8) / bays;
    for (const sx of [-1, 1]) bxm(g, 0.8, h, dp, sx * (a / 2 - 0.4), 0, 0, m);
    bxm(g, a - 1.6, h, 0.3, 0, 0, -dp / 2 + 0.15, wood(shade(c, -0.12)));
    for (let i = 0; i <= bays; i++) bxm(g, a - 1.6, 0.8, dp - 0.3, 0, i * ch, 0.15, m);
    for (let i = 0; i < bays; i++) for (let x = -a / 2 + 1.2; x < a / 2 - 3;) {
      if (r() < 0.1) { x += 2 + r() * 4; continue; }
      const bw = 0.8 + r() * 1.4, bh = Math.min(ch - 1.6, 7 + r() * 3.5), bd = Math.min(dp - 2, 6 + r() * 2);
      bxm(g, bw, bh, bd, x + bw / 2, i * ch + 0.8, -dp / 2 + 0.6 + bd / 2, M(pick(r, BOOKS), 0.8));
      x += bw + 0.08;
    }
  },
  // Leans on the wall: two rails from the floor out front to the wall up top, shelves narrowing as they rise.
  ladder(g, { a, dp, h, c, r }) {
    const m = wood(c), run = dp - 2, tilt = Math.atan2(run, h), back = -dp / 2 + 0.6, frontAt = (y: number) => dp / 2 - 1 - run * (y / h);
    for (const sx of [-1, 1]) {
      const len = Math.hypot(h, run), rail = bxm(g, 1.4, len, 1.6, 0, 0, 0, m)!;
      rail.geometry.translate(0, len / 2, 0); // pivot at the rail's foot
      rail.position.set(sx * (a / 2 - 0.7), 0, dp / 2 - 1.8);
      rail.rotation.x = -tilt;
    }
    const shelves = Math.max(2, Math.round(h / 15));
    for (let i = 0; i < shelves; i++) {
      const y = 6 + i * (h - 10) / (shelves - 0.5), sd = Math.max(frontAt(y) - back, 3);
      bxm(g, a - 2.8, 0.8, sd, 0, y, back + sd / 2, m, 0.15);
      if (r() < 0.5) cyl(g, 2.2, 1.7, 4, -a * 0.2, y + 2.8, back + sd / 2, M("#c9734b", 0.9), "y", 14);
      for (let x = a * 0.02; x < a / 2 - 3 && sd > 5; x += 1.4) bxm(g, 1.2, 5 + r() * 3, Math.min(sd - 1, 6), x, y + 0.8, back + sd / 2, M(pick(r, BOOKS), 0.8));
    }
  },
  // A sagging fabric sack with a backrest, a sat-in seat and a carry handle on top of the back.
  beanbag(g, { a, dp, h, c, it }) {
    const geo = sackGeometry(a, dp, h, it.id), [hx, hy, hz] = geo.userData.backTop;
    g.add(new THREE.Mesh(geo, fabricMat(c)));
    const handle = new THREE.Mesh(new THREE.TorusGeometry(2.4, 0.5, 8, 24, Math.PI), fabricMat(shade(c, -0.25)));
    handle.position.set(hx, hy - 1.2, hz + 1.5);
    handle.rotation.x = -0.5;
    g.add(handle);
  },
  // Snowboard on a wall rack with its bindings on: upright when taller than wide, lying flat otherwise.
  board(g, { a, dp, h, c }) {
    const upright = h >= a, len = upright ? h : a, wid = Math.min(upright ? a : h, 12.5), waist = wid * 0.84, nose = wid / 2;
    const b = new THREE.Group(), deck = M(c, 0.45), zb = -dp / 2 + 1.6;
    for (const end of [-1, 1]) bxm(b, wid * 0.5, 1.6, 1.4, 0, end * (len / 2 - 5) - 0.8, -dp / 2 + 0.7, DARK_METAL, 0.2); // wall brackets
    bxm(b, waist, len - 2 * nose, 0.45, 0, -len / 2 + nose, zb, deck, 0.1);
    for (const end of [-1, 1]) cyl(b, nose, nose, 0.45, 0, end * (len / 2 - nose), zb, deck, "z", 28);
    bxm(b, waist * 0.9, len * 0.5, 0.06, 0, -len * 0.25, zb + 0.26, M(shade(c, 0.45), 0.5)); // top-sheet stripe
    bxm(b, waist, len - 2 * nose, 0.12, 0, -len / 2 + nose, zb - 0.28, M("#1b1c20", 0.35));
    for (const s of [-1, 1]) { // bindings, 22 in apart
      const y = s * 11, binding = M("#16171a", 0.6), strap = M("#c9a227", 0.7);
      bxm(b, waist * 0.92, 4.6, 0.9, 0, y - 2.3, zb + 0.7, binding, 0.2);
      bxm(b, 0.9, 5, 5.5, -waist / 2 + 1, y - 2.5, zb + 3.4, binding, 0.3);
      for (const k of [-1.3, 1.6]) bxm(b, waist * 0.5, 1.5, 1.4, waist * 0.08, y + k - 0.75, zb + 4.4, strap, 0.4);
    }
    b.position.set(0, h / 2, 0);
    if (!upright) b.rotation.z = Math.PI / 2;
    g.add(b);
  },
  // A pair of snowboard boots, toes out, on a rubber boot tray.
  boots(g, { a, dp, h, c }) {
    const tray = M("#1d1f24", 0.9), shell = M(c, 0.7), liner = M(shade(c, 0.25), 0.9), dial = M("#c9a227", 0.5);
    bxm(g, a, 0.6, dp, 0, 0, 0, tray, 0.2);
    for (const side of [-1, 1]) bxm(g, a, 1.2, 0.5, 0, 0, side * (dp / 2 - 0.25), tray);
    const bw = Math.min(a * 0.42, 5.5), len = Math.min(dp - 1.4, 13);
    for (const sx of [-1, 1]) {
      const x = sx * a * 0.24;
      bxm(g, bw + 0.3, 1.4, len, x, 0.6, 0, M("#121316", 0.8), 0.4);
      bxm(g, bw, Math.min(4.5, h * 0.38), len * 0.92, x, 1.8, 0.2, shell, 1.4);
      bxm(g, bw * 0.96, h - 2.4, len * 0.48, x, 2.4, -len * 0.22, shell, 1.5);
      bxm(g, bw * 0.8, 1, len * 0.42, x, h - 0.6, -len * 0.22, liner, 0.4);
      cyl(g, 0.9, 0.9, 0.6, x + sx * (bw / 2 + 0.2), h * 0.55, -len * 0.18, dial, "x", 14);
    }
  },
  chair(g, { a, dp, h, c }) {
    const fabric = M(c, 1), legH = Math.min(4, h * 0.15), seat = Math.max(h * 0.32, legH + 4);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) cyl(g, 0.9, 0.6, legH, sx * (a / 2 - 3), legH / 2, sz * (dp / 2 - 3), wood("#5a3e2b"));
    bxm(g, a, seat - legH, dp, 0, legH, 0, fabric, 1.5);
    bxm(g, a - 10, 5, dp - 8, 0, seat - 0.5, 2.5, M(shade(c, 0.12), 1), 2);
    bxm(g, a - 6, h - seat, 6, 0, seat - 1, -dp / 2 + 3, fabric, 2.5);
    for (const sx of [-1, 1]) bxm(g, 5, h * 0.65 - legH, dp - 1, sx * (a / 2 - 2.5), legH, 0.5, fabric, 2.2);
    bxm(g, a * 0.4, a * 0.34, 4, 0, seat + 3.5, -dp / 2 + 8, M(shade(c, -0.3), 1), 1.8)!.rotation.x = -0.25;
  },
  rug(g, { a, dp, h, c, name }) {
    const side = M(shade(c, -0.15), 1), mesh = bxm(g, a, Math.max(h, 0.4), dp, 0, 0, 0, side)!;
    mesh.material = [side, side, rugMat(c, name, a / dp), side, side, side];
    mesh.userData.noCast = true;
  },
  mirror(g, { a, dp, h, name }) {
    const frame = M("#2a2a2c", 0.5);
    if (/round/.test(name)) {
      const rad = Math.min(a, h) / 2;
      cyl(g, rad, rad, dp, 0, h / 2, 0, frame, "z", 48);
      cyl(g, rad - 1, rad - 1, 0.1, 0, h / 2, dp / 2 + 0.06, MIRROR, "z", 48);
    } else {
      bxm(g, a, h, dp, 0, 0, 0, frame, 0.2);
      bxm(g, a - 2.4, h - 2.4, 0.1, 0, 1.2, dp / 2 + 0.05, MIRROR);
    }
  },
  art(g, { a, dp, h, name, it }) {
    // an ornate gilt moulding, then a linen liner and the picture. The moulding's rails and rosettes
    // merge into one mesh per material, and flush to the wall it casts no shadow worth drawing.
    const f = giltFrame(a, h), back = -dp / 2, parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const add = (mat: THREE.Material, geo: THREE.BufferGeometry, x: number, y: number, z: number) => { geo.translate(x, y, z); parts.set(mat, [...(parts.get(mat) || []), geo]); };
    const rail = (mat: THREE.Material, w: number, ht: number, d: number, x: number, y: number, z: number) => add(mat, new THREE.BoxGeometry(w, ht, d), x, y + ht / 2, z);
    for (const b of f.bands) {
      const ow = a - 2 * b.inset, side = h - 2 * b.inset - 2 * b.width, w = b.width, z = back + b.rise / 2;
      const flat = b.tone === "carved" ? null : giltMat(b.tone, b.color);
      for (const y of [b.inset, h - b.inset - w]) rail(flat || carvedMat(ow, w), ow, w, b.rise, 0, y, z);
      for (const s of [-1, 1]) rail(flat || carvedMat(side, w, true), w, side, b.rise, s * (ow - w) / 2, b.inset + w, z);
    }
    if (f.corners) {
      const { d, r, rise } = f.corners, [lip, , , bead] = f.bands;
      for (const x of [d - a / 2, a / 2 - d]) for (const y of [d, h - d]) {
        add(giltMat("gilt", lip.color), new THREE.CylinderGeometry(r, r, rise, 20).rotateX(Math.PI / 2), x, y, back + rise / 2);
        add(giltMat("bead", bead.color), new THREE.SphereGeometry(r * 0.45, 14, 10), x, y, back + rise);
      }
    }
    for (const [mat, geos] of parts) {
      const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
      mesh.userData.noCast = true;
      g.add(mesh);
      for (const geo of geos) geo.dispose();
    }
    bxm(g, a - 2 * f.fw, h - 2 * f.fw, 0.35, 0, f.fw, back + 0.175, M(f.linen, 0.95));
    const { inset, w: pw, h: ph } = f.opening, pz = back + 0.38, photos = (it.photos || []).filter(k => PRINTS[k]);
    if (!photos.length) { bxm(g, pw, ph, 0.06, 0, inset, pz, pictureMat(name, it.id + name, pw / ph)); return; }
    for (const p of photoPanes(photos, pw, ph)) bxm(g, p.w, p.h, 0.06, p.x, inset + p.y, pz, photoMat(p.key, p.w, p.h));
  },
  textile(g, { a, h, c }) {
    cyl(g, 0.5, 0.5, a + 3, 0, h - 0.5, 0, wood("#7a5a3c"), "x");
    bxm(g, a, h - 3.2, 0.25, 0, 2.5, 0, adireMat(c, a / (h - 3.2)));
    for (let x = -a / 2 + 0.5; x < a / 2; x += 1.1) bxm(g, 0.35, 2.6, 0.15, x, 0, 0, M("#ece6d8", 1));
  },
  pegs(g, { a, dp, h, c, r }) {
    const back = -dp / 2, gear = new THREE.Group(), s = Math.min(1, h / 20);
    bxm(g, a, 3.2, 0.8, 0, h - 3.2, back + 0.4, wood(c), 0.2);
    const count = Math.max(2, Math.floor(a / 5.5));
    for (let i = 0; i < count; i++) {
      const x = -a / 2 + a / count * (i + 0.5), one = new THREE.Group();
      cyl(g, 0.45, 0.45, 2.6, x, h - 1.6, back + 2, wood(shade(c, -0.3)), "z", 10);
      one.position.set(x, h - 1.6, back + 2.4);
      one.scale.setScalar(s);
      if (i % 4 === 0) { // rope coil
        const rope = M(pick(r, ["#d1432f", "#2e8f6e", "#e2b53a", "#3b6fb5"]), 0.9);
        ring(one, 3.6, 0.75, 0, -4.1, 0, rope); ring(one, 3.3, 0.7, 0.3, -4.3, 0.9, rope);
        bxm(one, 1.2, 3, 1.8, 0, -3.2, 0.5, rope, 0.5);
      } else if (i % 4 === 1) { // quickdraws
        for (const dx of [-1.1, 0, 1.1]) {
          bxm(one, 0.55, 5, 0.3, dx, -6.8, 0, M(pick(r, ["#e2b53a", "#d1432f", "#3b6fb5"]), 0.9));
          ring(one, 0.95, 0.17, dx, -1.2, 0, METAL); ring(one, 0.95, 0.17, dx, -7.6, 0, METAL);
        }
      } else if (i % 4 === 2) { // chalk bag
        cyl(one, 2, 1.6, 4.4, 0, -4.6, 0.6, M(pick(r, ["#5b6e4d", "#3b6fb5", "#a4553a"]), 1));
        bxm(one, 0.3, 2.4, 0.3, 0, -2.4, 0, DARK_METAL);
      } else { // harness
        const web = M("#2b2d33", 0.9);
        ring(one, 4, 0.45, 0, -4.5, 0, web).scale.y = 0.75;
        for (const dx of [-2.2, 2.2]) ring(one, 1.9, 0.4, dx, -9.2, 0.3, M("#d1432f", 0.9));
      }
      gear.add(one);
    }
    g.add(gear);
  },
  lamp(g, { a, dp, h, name }) {
    const rad = Math.min(a, dp) / 2, shadeH = Math.min(h * 0.3, 10);
    if (/böja|boja/.test(name)) { // IKEA BÖJA: a braided bamboo egg on a small steel foot, the bulb glowing through the weave
      cyl(g, rad * 0.45, rad * 0.5, 0.8, 0, 0.4, 0, METAL, "y", 24);
      const egg = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 28), bambooMat());
      egg.scale.set(rad, h * 0.47, rad); egg.position.y = h * 0.52;
      egg.userData.noCast = true;
      g.add(egg);
      ball(g, rad * 0.3, 0, h * 0.42, 0, SHADE);
      return;
    }
    if (/helmet/.test(name)) { // a glowing dome on a low base, shaped like a helmet
      cyl(g, rad * 0.9, rad, h * 0.15, 0, h * 0.075, 0, DARK_METAL, "y", 24);
      const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), SHADE);
      dome.scale.set(rad, h * 0.85, rad); dome.position.y = h * 0.15;
      dome.userData.noCast = true;
      g.add(dome);
      return;
    }
    cyl(g, rad * 0.55, rad * 0.65, 1, 0, 0.5, 0, DARK_METAL, "y", 24);
    cyl(g, 0.4, 0.4, h - shadeH, 0, (h - shadeH) / 2, 0, DARK_METAL);
    cyl(g, rad * 0.6, rad, shadeH, 0, h - shadeH / 2, 0, SHADE, "y", 24);
  },
  // A wall light: IKEA's VARMBLIXT glass ring, a plug-in night light under a paper shade, or a
  // plug-in swing-arm sconce, a wall plate with an arm holding its shade out over the bed.
  sconce(g, { a, dp, h, name }) {
    switch (wallLight(name)) {
      case "ring": {
        const outer = Math.min(a, h) / 2, tube = Math.min(dp / 2, outer * 0.4);
        ring(g, outer - tube, tube, 0, h / 2, 0, AMBER_GLASS, 24, 48).userData.noCast = true;
        break;
      }
      case "night": {
        bxm(g, Math.min(a * 0.35, 1.8), h * 0.8, 0.8, 0, h * 0.1, -dp / 2 + 0.4, TRIM, 0.2);
        const paper = cyl(g, a * 0.36, a * 0.46, h, 0, h / 2, 0.3, SHADE, "y", 24);
        paper.scale.z = dp * 0.9 / (a * 0.92);
        paper.userData.noCast = true;
        break;
      }
      case "arm": {
        const rad = Math.min(a / 2, 3), shadeH = Math.min(h * 0.45, 5.5), reach = dp / 2 + rad * 0.6;
        bxm(g, Math.min(a * 0.45, 2.6), Math.min(h * 0.45, 4.5), 0.6, 0, h * 0.2, -dp / 2 + 0.3, BRASS, 0.2);
        cyl(g, 0.3, 0.3, reach + dp / 2, 0, h * 0.42, (reach - dp / 2) / 2, BRASS, "z");
        cyl(g, 0.3, 0.3, h - shadeH - h * 0.42, 0, (h * 0.42 + h - shadeH) / 2, reach, BRASS);
        cyl(g, rad * 0.55, rad, shadeH, 0, h - shadeH / 2, reach, SHADE, "y", 24);
        break;
      }
    }
  },
  plant(g, { a, dp, h, r }) {
    const rad = Math.min(a, dp) / 2, potH = Math.min(h * 0.3, 11), leaf = cached("leaf", () => new THREE.MeshStandardMaterial({ color: 0x4f8a5b, roughness: 0.9, flatShading: true }));
    cyl(g, rad * 0.6, rad * 0.45, potH, 0, potH / 2, 0, M("#b5653f", 0.9), "y", 20);
    for (let i = 0; i < 11; i++) {
      const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(rad * (0.32 + r() * 0.3), 1), leaf), up = potH + (h - potH) * (0.15 + r() * 0.75), out = rad * 0.6 * r(), ang = r() * 6.3;
      blob.position.set(Math.cos(ang) * out, up, Math.sin(ang) * out);
      blob.scale.y = 1.3;
      g.add(blob);
    }
  },
  other(g, { a, dp, h, c, name, wall, r }) {
    if (/shelf/.test(name) && wall) {
      bxm(g, a, h, dp, 0, 0, 0, wood(c), 0.15);
      for (const sx of [-1, 1]) { bxm(g, 0.7, 5, 0.7, sx * a * 0.35, -5, -dp / 2 + 0.35, DARK_METAL); bxm(g, 0.7, 0.7, dp * 0.7, sx * a * 0.35, -0.7, -dp * 0.15, DARK_METAL); }
      if (a >= 10) for (let i = 0; i < 3; i++) bxm(g, Math.min(8, a * 0.6), 1 + r() * 0.6, Math.min(5.5, dp - 1), -a * 0.2, h + i * 1.3, 0, M(pick(r, BOOKS), 0.8))!.rotation.y = (r() - 0.5) * 0.3;
    } else if (/hook/.test(name)) {
      // A wooden rail carries steel hooks, one about every 3.5 in; a steel one ends its hooks in oak knobs.
      const steel = /steel/.test(name);
      bxm(g, a, h, 0.8, 0, 0, -dp / 2 + 0.4, steel ? M(c, 0.45, 0.6) : wood(c), 0.2);
      const count = Math.max(2, Math.round(a / 3.5));
      for (let i = 0; i < count; i++) {
        const x = -a / 2 + a / count * (i + 0.5);
        cyl(g, 0.3, 0.3, dp - 0.8, x, h * 0.45, 0.4, DARK_METAL, "z", 8); ball(g, steel ? 0.9 : 0.55, x, h * 0.45, dp / 2, steel ? wood("#c49a63") : DARK_METAL);
        if (i % 2 === 0) bxm(g, 6.5, 17, 2.2, x, h * 0.45 - 17.5, dp / 2 - 1, M(pick(r, CLOTHES), 1), 1.1);
      }
    } else bxm(g, a, Math.max(h, 0.3), dp, 0, 0, 0, M(c, 0.8), Math.min(0.8, h / 4));
  }
};
const FACE_TURN: Record<Wall, number> = { S: 0, E: Math.PI / 2, N: Math.PI, W: -Math.PI / 2 };
function buildItem(it: Item, face: Wall) {
  const g = new THREE.Group(), ns = face === "N" || face === "S", kind = kindOf(it);
  const x = { it, a: ns ? it.w : it.d, dp: ns ? it.d : it.w, h: it.h, c: it.color, name: it.name.toLowerCase(), wall: it.z > 0, r: rng(it.id + it.name) };
  (MODELS[kind] || MODELS.other)(g, x);
  if (kind !== "bed" && it.headH > 0) bxm(g, x.a, it.headH, Math.min(it.headT, x.dp), 0, 0, -x.dp / 2 + Math.min(it.headT, x.dp) / 2, wood(shade(it.color, -0.3)), 0.4);
  g.rotation.y = FACE_TURN[face];
  g.traverse(o => { if (o instanceof THREE.Mesh) { o.castShadow = !o.userData.noCast; o.receiveShadow = true; } });
  return g;
}

/* ---------- room ---------- */
const roomG = new THREE.Group(), itemsG = new THREE.Group(), pickG = new THREE.Group(), overlayG = new THREE.Group();
const gridG = new THREE.Group(), swingG = new THREE.Group(), ceilingG = new THREE.Group();
const lampG = new THREE.Group();
scene.add(roomG, itemsG, pickG, overlayG, lampG);
const WALL_T = 4.5;
interface WallSeg { wall: Wall; horiz: boolean; fixed: number; a0: number; a1: number; n: number; group: THREE.Group }
// A door's leaf and how it turns: from shut, through turn radians when fully open, times reach,
// the share of that a piece hung on it allows. It pivots at (px, pz), which hung pieces swing round.
interface DoorPivot { id: string; swing: DoorSwing; leaf: THREE.Group; shut: number; turn: number; reach: number; px: number; pz: number }
let wallSegs: WallSeg[] = [], doorLeaves: THREE.Mesh[] = [], doorPivots: DoorPivot[] = [];
const doorOpen: Record<string, DoorSwing> = {}; // opening id -> { t: how far open, 0..1, want: 0 or 1 }
const show = { grid: false, swings: true, names: false, lamps: false };
type Toggle = keyof typeof show;
// Which switch a control flips, read from its data-toggle.
const toggleOf = (el: HTMLElement | SVGElement): Toggle | null => { const k = el.dataset.toggle; return k && Object.hasOwn(show, k) ? k as Toggle : null; };
type WallMode = "auto" | "all" | "none";
let wallMode: WallMode = "auto";

// Old-growth fir boards, a warm orange-brown with a soft sheen, as in Femi's photos.
const floorMat = new THREE.MeshStandardMaterial({ roughness: 0.4, map: (() => {
  const t = canvasTex(1024, 1024, (g, w, h) => {
    const r = rng("floor"), rows = 8, ph = h / rows, fir = col(THEME.floor).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
    for (let i = 0; i < rows; i++) {
      for (let x = -r() * w * 0.5; x < w;) {
        const len = w * (0.35 + r() * 0.4);
        // each board varies a little around THEME.floor
        g.fillStyle = `hsl(${fir.h * 360 - 3 + r() * 6} ${fir.s * 100 - 5 + r() * 10}% ${fir.l * 100 - 3 + r() * 9}%)`; g.fillRect(x, i * ph, len, ph);
        g.strokeStyle = "rgba(60,35,15,.10)";
        for (let k = 0; k < 5; k++) { const y = i * ph + r() * ph; g.beginPath(); g.moveTo(x, y); g.lineTo(x + len, y + (r() - 0.5) * 6); g.stroke(); }
        g.fillStyle = "rgba(40,25,10,.35)"; g.fillRect(x, i * ph, 2, ph);
        x += len;
      }
      g.fillStyle = "rgba(40,25,10,.35)"; g.fillRect(0, i * ph, w, 2);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
})() });
// Point on a wall: u along it, up the wall, v out from its inside face into the room.
const onWall = (s: WallSeg, u: number, up: number, v: number) => s.horiz ? new THREE.Vector3(u, up, s.fixed + s.n * v) : new THREE.Vector3(s.fixed + s.n * v, up, u);
function wbox(s: WallSeg, u0: number, u1: number, y0: number, y1: number, v0: number, v1: number, m: THREE.Material, parent: THREE.Object3D = s.group) {
  if (!(u1 > u0 && y1 > y0)) return null;
  const along = u1 - u0, thick = Math.abs(v1 - v0);
  const mesh = new THREE.Mesh(s.horiz ? new THREE.BoxGeometry(along, y1 - y0, thick) : new THREE.BoxGeometry(thick, y1 - y0, along), m);
  mesh.position.copy(onWall(s, (u0 + u1) / 2, (y0 + y1) / 2, (v0 + v1) / 2));
  mesh.receiveShadow = true;
  mesh.castShadow = m !== SKY && m !== GLASS; // a wall that is shown shades the room like the doors do
  parent.add(mesh);
  return mesh;
}
function buildOpening(s: WallSeg, o: Opening, u0: number, u1: number) {
  const top = Math.min(o.sill + o.h, state.room.H);
  // casing round the hole, on the room side
  wbox(s, u0 - 3, u0, o.sill, top + 3, 0, 0.7, TRIM); wbox(s, u1, u1 + 3, o.sill, top + 3, 0, 0.7, TRIM);
  wbox(s, u0, u1, top, top + 3, 0, 0.7, TRIM);
  if (o.kind === "window") {
    wbox(s, u0 - 4, u1 + 4, o.sill - 1.2, o.sill, 0, 3, TRIM);
    wbox(s, u0 - 3, u1 + 3, o.sill - 4.2, o.sill - 1.2, 0, 0.7, TRIM);
    wbox(s, u0, u1, o.sill, top, -WALL_T - 0.2, -WALL_T, SKY);
    wbox(s, u0 + 1.5, u1 - 1.5, o.sill + 1.5, top - 1.5, -2.5, -2.2, GLASS);
    for (const [a, b, c, d] of [[u0, u0 + 1.8, o.sill, top], [u1 - 1.8, u1, o.sill, top], [u0, u1, o.sill, o.sill + 1.8], [u0, u1, top - 1.8, top],
      [u0, u1, (o.sill + top) / 2 - 0.7, (o.sill + top) / 2 + 0.7], [(u0 + u1) / 2 - 0.5, (u0 + u1) / 2 + 0.5, o.sill, top]] as const) wbox(s, a, b, c, d, -3.2, -1.4, TRIM);
    return;
  }
  const sw = swingGeom(o), w = u1 - u0, h = top - o.sill, leaf = new THREE.Group(), white = M("#f7f5ef", 0.5);
  const slab = bxm(leaf, w - 0.5, h - 0.6, 1.5, w / 2, 0.3, 0, white);
  const pw = w - 12, ph = (h - 24) / 2;
  if (pw > 6 && ph > 6) for (const y of [8, 15 + ph]) bxm(leaf, pw, ph, 1.9, w / 2, y, 0, M("#efece4", 0.5), 0.3);
  for (const z of [-1.5, 1.5]) { ball(leaf, 1.1, w - 3.5, 36, z, BRASS); cyl(leaf, 0.4, 0.4, 1.2, w - 3.5, 36, z * 0.6, BRASS, "z", 10); }
  leaf.traverse(m => { if (m instanceof THREE.Mesh) { m.castShadow = true; m.receiveShadow = true; m.userData.door = o.id; } });
  if (slab) doorLeaves.push(slab); // an opening squeezed to nothing has no leaf to click
  // The leaf hangs from its hinge and lies along +x; turning it lays it across the opening or swings it open.
  const hinge = sw ? o.hinge === "start" ? u0 : u1 : u0, far = sw ? o.hinge === "start" ? u1 : u0 : u1;
  const hp = onWall(s, hinge, o.sill, -HINGE_SET), fp = onWall(s, far, o.sill, -HINGE_SET);
  const shut = Math.atan2(-(fp.z - hp.z), fp.x - hp.x);
  let turn = 0;
  if (sw) {
    const open = Math.atan2(-(sw.oy - sw.hy), sw.ox - sw.hx);
    turn = Math.atan2(Math.sin(open - shut), Math.cos(open - shut));
    doorPivots.push({ id: o.id, swing: doorOpen[o.id] ??= { t: 0, want: 0 }, leaf, shut, turn, reach: 1, px: hp.x, pz: hp.z });
  }
  leaf.position.copy(hp);
  leaf.rotation.y = shut;
  s.group.add(leaf);
}
// The quarter circle of floor a hinged door sweeps over, shaded with its outline.
function swingFan(group: THREE.Object3D, sw: Swing, c: string) {
  const a0 = Math.atan2(sw.fy - sw.hy, sw.fx - sw.hx), a1 = Math.atan2(sw.oy - sw.hy, sw.ox - sw.hx), da = Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0));
  const fan: number[] = [], edge: THREE.Vector3[] = [];
  for (let i = 0; i <= 24; i++) {
    const a = a0 + da * i / 24, x = sw.hx + Math.cos(a) * sw.r, z = sw.hy + Math.sin(a) * sw.r;
    edge.push(new THREE.Vector3(x, 0.14, z));
    if (i) fan.push(sw.hx, 0.12, sw.hy, edge[i - 1]!.x, 0.12, edge[i - 1]!.z, x, 0.12, z);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(fan, 3));
  group.add(new THREE.Mesh(geo, cached(`fan${c}`, () => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }))));
  group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(edge), cached(`fanline${c}`, () => new THREE.LineBasicMaterial({ color: c }))));
}
function buildRoom() {
  wipe(roomG); wipe(gridG); wipe(swingG); wipe(ceilingG);
  wallSegs = []; doorLeaves = []; doorPivots = [];
  const { W, L, bx, by, H } = state.room, bump = bx > 0 && by > 0;
  const rects: [number, number, number, number][] = bump ? [[0, 0, W - bx, L], [W - bx, by, W, L]] : [[0, 0, W, L]];
  for (const [x0, z0, x1, z1] of rects) {
    const geo = new THREE.BoxGeometry(x1 - x0, 1, z1 - z0);
    geo.translate((x0 + x1) / 2, -0.5, (z0 + z1) / 2);
    const pos = geo.attributes.position!, uv = geo.attributes.uv!;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getZ(i) / 44, pos.getX(i) / 44);
    const floor = new THREE.Mesh(geo, floorMat);
    floor.receiveShadow = true;
    roomG.add(floor);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 1, z1 - z0), WALL);
    lid.position.set((x0 + x1) / 2, H + 0.5, (z0 + z1) / 2);
    ceilingG.add(lid);
  }
  cyl(ceilingG, 7, 6, 2.4, (W - bx) / 2, H - 1.2, L / 2, cached("fixture", () => new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff0cf, emissiveIntensity: 0.9 })), "y", 32);
  // each wall run: which wall, its fixed coordinate, its span, the way in, and how far to run past its ends to close the corners
  const runs: [Wall, boolean, number, number, number, number, number, number][] = [["N", true, 0, 0, bump ? W - bx : W, 1, WALL_T, WALL_T], ["S", true, L, 0, W, -1, WALL_T, WALL_T],
    ["W", false, 0, 0, L, 1, 0, 0], ["E", false, W, bump ? by : 0, L, -1, bump ? WALL_T : 0, 0]];
  if (bump) runs.push(["N", true, by, W - bx, W, 1, 0, 0], ["E", false, W - bx, 0, by, -1, 0, 0]);
  for (const [wall, horiz, fixed, a0, a1, nn, e0, e1] of runs) {
    const s = { wall, horiz, fixed, a0, a1, n: nn, group: new THREE.Group() };
    const holes = state.openings.filter(o => { const g = opSeg(o); return o.wall === wall && (horiz ? g.y1 : g.x1) === fixed; })
      .map(o => ({ o, u0: Math.max(o.off, a0), u1: Math.min(o.off + o.w, a1) })).filter(x => x.u1 > x.u0).sort((p, q) => p.u0 - q.u0);
    let at = a0 - e0;
    const solid = (u0: number, u1: number) => { wbox(s, u0, u1, 0, H, -WALL_T, 0, WALL); wbox(s, Math.max(u0, a0), Math.min(u1, a1), 0, 4, 0, 0.6, TRIM); };
    for (const { o, u0, u1 } of holes) {
      const top = Math.min(o.sill + o.h, H);
      solid(at, u0);
      wbox(s, u0, u1, 0, o.sill, -WALL_T, 0, WALL); wbox(s, u0, u1, top, H, -WALL_T, 0, WALL);
      if (o.sill > 5) wbox(s, u0, u1, 0, 4, 0, 0.6, TRIM);
      buildOpening(s, o, u0, u1);
      at = u1;
    }
    solid(at, a1 + e1);
    wallSegs.push(s);
    roomG.add(s.group);
  }
  // 12-inch grid on the floor
  const pts: number[] = [];
  for (const [x0, z0, x1, z1] of rects) {
    for (let x = Math.ceil(x0 / 12) * 12; x <= x1; x += 12) pts.push(x, 0.08, z0, x, 0.08, z1);
    for (let z = Math.ceil(z0 / 12) * 12; z <= z1; z += 12) pts.push(x0, 0.08, z, x1, 0.08, z);
  }
  const lines = new THREE.BufferGeometry();
  lines.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  gridG.add(new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ color: 0x20242a, transparent: true, opacity: 0.22 })));
  // the floor each door sweeps over
  for (const o of state.openings) {
    const sw = swingGeom(o);
    if (sw && sw.inward) swingFan(swingG, sw, SWING_COLOR[o.kind] || ACCENT);
  }
  roomG.add(gridG, swingG, ceilingG);
  roomG.add(tag("N", "compass", (W - bx) / 2, 0, -16), tag(`S · ${fmt(W)}″ wide`, "compass", W / 2, 0, L + 16),
    tag("W", "compass", -16, 0, L / 2), tag(`E · ${fmt(L)}″ long`, "compass", W + 16, 0, (by + L) / 2));
  const span = Math.max(W, L);
  sun.position.set(W / 2 - span * 0.75, H * 2.9, L / 2 + span * 0.85);
  sun.target.position.set(W / 2, 0, L / 2);
  Object.assign(sun.shadow.camera, { left: -span, right: span, top: span, bottom: -span, near: 10, far: span * 6 });
  sun.shadow.camera.updateProjectionMatrix();
}
function updateWalls() {
  const p = camera.position, r = state.room;
  const inside = p.y < r.H && p.x > 0 && p.x < r.W && p.z > 0 && p.z < r.L && !(p.x > r.W - r.bx && p.z < r.by);
  // a wall with the camera behind it would hide the room, so it steps aside
  for (const s of wallSegs) s.group.visible = wallMode === "all" || (wallMode === "auto" && (inside || ((s.horiz ? p.z : p.x) - s.fixed) * s.n > 0));
  // so does anything hung on it, which would otherwise show its back
  for (const b of built.values()) b.group.visible = !b.seg || wallMode === "none" || b.seg.group.visible;
  for (const o of overlayG.children) if (o.userData.of) o.visible = built.get(o.userData.of)!.group.visible;
  ceilingG.visible = inside;
  // a wider lens indoors, where there is no room to step back
  const fov = inside ? 62 : 40;
  if (Math.abs(camera.fov - fov) > 0.1) { camera.fov += (fov - camera.fov) * 0.15; camera.updateProjectionMatrix(); }
  gridG.visible = show.grid; swingG.visible = show.swings;
}

/* ---------- lamps only: daylight and the ceiling fixture off, every lamp and sconce on ---------- */
function lamplight() {
  const night = show.lamps;
  hemi.intensity = night ? 0.05 : 0.85;
  sun.intensity = night ? 0 : 2.3;
  scene.environmentIntensity = night ? 0.03 : 0.5;
  const colour = bulbColour();
  SHADE.emissiveIntensity = night ? 2.4 : 0.55;
  SHADE.emissive.set(night ? colour : 0xffcf7a);
  AMBER_GLASS.emissiveIntensity = night ? 2.2 : 0.35;
  SKY.color.set(night ? 0x1c2534 : 0xd9ecf7);
  if (matCache.has("fixture")) (matCache.get("fixture") as THREE.MeshStandardMaterial).emissiveIntensity = night ? 0 : 0.9;
  for (const l of [...lampG.children]) { if (l instanceof THREE.PointLight) l.dispose(); lampG.remove(l); }
  if (!night) return;
  // the same bulbs, places and lumens as the core's light estimate
  for (const l of lightSources(state.items)) {
    const light = new THREE.PointLight(l.tint ? new THREE.Color(l.tint) : colour, l.lm * 8, 0, 2);
    light.position.set(l.x, l.z, l.y);
    lampG.add(light);
  }
}

/* ---------- bulb colour for lamps-only: a white temperature or any colour ---------- */
const BULB_KEY = "bedroom-planner-bulb";
let bulb = { mode: "white", kelvin: 2700, rgb: "#ff4fa3" };
try { Object.assign(bulb, JSON.parse(localStorage.getItem(BULB_KEY) ?? "null") || {}); } catch { /* a viewer without storage keeps the default */ }
const bulbColour = () => bulb.mode === "white" ? new THREE.Color(...kelvinRGB(bulb.kelvin).map(v => v / 255) as [number, number, number]).convertSRGBToLinear() : new THREE.Color(bulb.rgb);
function setBulb(change: Partial<typeof bulb>) {
  Object.assign(bulb, change);
  try { localStorage.setItem(BULB_KEY, JSON.stringify(bulb)); } catch { /* not saved; still shown */ }
  drawBulb();
  lamplight();
}
const kelvinInput = $<HTMLInputElement>("#kelvin"), colourInput = $<HTMLInputElement>("#bulbColor");
function drawBulb() {
  const box = $("#bulbCtl");
  box.hidden = !show.lamps;
  kelvinInput.value = String(bulb.kelvin);
  $("#kelvinVal").textContent = bulb.kelvin + "K";
  colourInput.value = bulb.rgb;
  box.dataset.mode = bulb.mode;
  for (const b of box.querySelectorAll<HTMLElement>("[data-bulb-mode]")) b.classList.toggle("on", b.dataset.bulbMode === bulb.mode);
  // the switch's dot glows in the bulbs' colour
  const [r, g, b] = bulb.mode === "white" ? kelvinRGB(bulb.kelvin) : [1, 3, 5].map(i => parseInt(bulb.rgb.slice(i, i + 2), 16));
  box.parentElement!.style.setProperty("--bulb", `rgb(${r} ${g} ${b})`);
}
// The temperature slider's track runs through the whites it picks, warm to cool.
kelvinInput.style.setProperty("--kelvin-track",
  `linear-gradient(to right, ${[2500, 3000, 3500, 4000, 4500, 5000, 5500, 6000, 6500].map(k => `rgb(${kelvinRGB(k).join(" ")})`).join(", ")})`);
$("#bulbCtl").addEventListener("click", e => {
  const mode = targetOf(e).dataset.bulbMode;
  if (mode) setBulb({ mode });
});
kelvinInput.addEventListener("input", () => setBulb({ mode: "white", kelvin: +kelvinInput.value }));
colourInput.addEventListener("input", () => setBulb({ mode: "colour", rgb: colourInput.value }));

/* ---------- keeping the scene in step with the layout ---------- */
interface Built { key: string; group: THREE.Group; seg?: WallSeg | null }
const built = new Map<string, Built>(); // item id -> { key, group }
let roomKey = "";
const unitBox = new THREE.BoxGeometry(1, 1, 1), unitEdges = new THREE.EdgesGeometry(unitBox);
unitBox.userData.shared = unitEdges.userData.shared = true;
const pickMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });
const lineMat = (c: string, top: boolean) => cached(`line${c}/${top}`, () => new THREE.LineBasicMaterial({ color: c, depthTest: !top, transparent: true }));
const dashMat = cached("dash", () => new THREE.LineDashedMaterial({ color: ACCENT, dashSize: 3, gapSize: 2, depthTest: false, transparent: true }));
function fitBox<T extends THREE.Object3D>(mesh: T, p: Part, grow = 0): T {
  const h = Math.max(p.h, 0.6);
  mesh.scale.set(p.w + grow, h + grow, p.d + grow);
  mesh.position.set(p.x + p.w / 2, p.z + h / 2, p.y + p.d / 2);
  return mesh;
}
// The wall run a thin piece is hung on, or null for anything standing in the room.
function hungOn(it: Item, face: Wall) {
  const back = OPPOSITE[face], c = clearances(it);
  if ((back === "N" || back === "S" ? it.d : it.w) > 4 || c[back] > state.room.flush) return null;
  const fixed = { N: c.northWall, E: c.eastWall, S: state.room.L, W: 0 }[back];
  return wallSegs.find(s => s.wall === back && s.fixed === fixed) || null;
}
// Moves each door toward open or shut, and swings whatever hangs on it round the same pivot.
function swingDoors(elapsed: number) {
  for (const d of doorPivots) {
    const s = d.swing;
    stepDoor(s, elapsed);
    const swung = d.turn * d.reach * s.t * s.t * (3 - 2 * s.t), c = Math.cos(swung), sn = Math.sin(swung);
    d.leaf.rotation.y = d.shut + swung;
    for (const it of state.items) {
      const b = it.door === d.id ? built.get(it.id) : undefined;
      if (!b) continue;
      const rx = it.x + it.w / 2 - d.px, rz = it.y + it.d / 2 - d.pz;
      b.group.position.set(d.px + rx * c + rz * sn, it.z, d.pz - rx * sn + rz * c);
      b.group.rotation.y = FACE_TURN[frontDir(it)] - turnOf(it) * Math.PI / 180 + swung;
    }
  }
}
function sync() {
  const key = JSON.stringify([state.room, state.openings]);
  if (key !== roomKey) { roomKey = key; buildRoom(); }
  const seen = new Set();
  for (const it of state.items) {
    const face = frontDir(it), k = JSON.stringify([kindOf(it), it.name, it.w, it.d, it.h, it.color, it.headH, it.headT, face, it.z > 0,
      kindOf(it) === "bed" && throwRoom(it), it.photos]); // a bed's throw drapes into whatever room its sides have
    let b = built.get(it.id);
    if (!b || b.key !== k) {
      if (b) { wipe(b.group); itemsG.remove(b.group); }
      b = { key: k, group: buildItem(it, face) };
      built.set(it.id, b);
      itemsG.add(b.group);
    }
    b.group.position.set(it.x + it.w / 2, it.z, it.y + it.d / 2);
    b.group.rotation.y = FACE_TURN[face] - turnOf(it) * Math.PI / 180;
    b.seg = hungOn(it, face);
    seen.add(it.id);
  }
  for (const [id, b] of built) if (!seen.has(id)) { wipe(b.group); itemsG.remove(b.group); built.delete(id); }
  for (const d of doorPivots) { const o = state.openings.find(x => x.id === d.id); d.reach = o ? openAngle(o, state.items) / 90 : 1; }
  swingDoors(0);
  lamplight();

  wipe(pickG); wipe(overlayG);
  for (const it of state.items) {
    const bad = isBad(it), chosen = it.id === selId;
    for (const p of parts(it)) {
      const hit = fitBox(new THREE.Mesh(unitBox, pickMat), p);
      hit.userData.id = it.id;
      pickG.add(hit);
      if (chosen || bad) {
        const edges = fitBox(new THREE.LineSegments(unitEdges, lineMat(bad ? WARN : ACCENT, chosen)), p, 0.8);
        edges.renderOrder = 10;
        overlayG.add(edges);
      }
    }
    if (show.names || bad) {
      const name = tag(bad ? it.name + " · blocked" : it.name, bad ? "bad" : "", it.x + it.w / 2, topOf(it) + 4, it.y + it.d / 2);
      name.userData.of = it.id;
      overlayG.add(name);
    }
  }
  if (show.swings) for (const w of state.items) for (const sw of wardrobeSwings(w)) swingFan(overlayG, sw, MUTED);
  const it = sel();
  if (!it) return;
  const c = clearances(it), cx = it.x + it.w / 2, cz = it.y + it.d / 2, y = 0.5;
  const gap = (x1: number, z1: number, x2: number, z2: number, v: number) => {
    if (v <= 0.5) return;
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x1, y, z1), new THREE.Vector3(x2, y, z2)]), dashMat);
    line.computeLineDistances();
    line.renderOrder = 9;
    overlayG.add(line, tag(fmt(v) + "″", "gap", (x1 + x2) / 2, y, (z1 + z2) / 2));
  };
  gap(cx, it.y, cx, c.northWall, c.N); gap(cx, it.y + it.d, cx, state.room.L, c.S);
  gap(it.x, cz, 0, cz, c.W); gap(it.x + it.w, cz, c.eastWall, cz, c.E);
  if (it.z > 0.5) overlayG.add(tag(fmt(it.z) + "″ off the floor", "gap", cx, it.z / 2, cz));
  const pad = new THREE.Mesh(unitBox, cached("pad", () => new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.18, depthWrite: false })));
  pad.scale.set(it.w + 3, 0.1, it.d + 3);
  pad.position.set(cx, 0.2, cz);
  overlayG.add(pad);
}

/* ---------- camera ---------- */
interface Flight { p0: THREE.Vector3; t0: THREE.Vector3; p1: THREE.Vector3; t1: THREE.Vector3; start: number }
let flight: Flight | null = null;
function pose(view: string): [THREE.Vector3, THREE.Vector3] {
  const { W, L, H } = state.room, cx = W / 2, cz = L / 2, span = Math.max(W, L), eye = H * 0.5, far = span * 1.15;
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  if (view === "top") return [v(cx, span * 2.5, cz + 0.6), v(cx, 0, cz)];
  if (view === "N") return [v(cx, eye, L + far), v(cx, eye * 0.9, 0)];
  if (view === "S") return [v(cx, eye, -far), v(cx, eye * 0.9, L)];
  if (view === "E") return [v(-far, eye, cz), v(W, eye * 0.9, cz)];
  if (view === "W") return [v(W + far, eye, cz), v(0, eye * 0.9, cz)];
  if (view === "inside") {
    const door = state.openings.find(o => o.kind === "door") || state.openings[0];
    if (door) { const g = opSeg(door); return [v((g.x1 + g.x2) / 2 + g.nx * 16, 62, (g.y1 + g.y2) / 2 + g.ny * 16), v(cx, 40, cz + L * 0.15)]; }
    return [v(cx, 62, 12), v(cx, 40, cz)];
  }
  return [v(cx + span * 1.0, H * 2.1, cz + span * 1.25), v(cx, H * 0.2, cz)];
}
function fly(view: string, instant?: boolean) {
  const [p, t] = pose(view);
  // step back in a narrow window so the whole room still fits
  if (view !== "inside") p.sub(t).multiplyScalar(Math.max(1, 1.1 / camera.aspect) * (shot ? 1.1 : 1)).add(t);
  if (instant) { camera.position.copy(p); controls.target.copy(t); controls.update(); return; }
  flight = { p0: camera.position.clone(), t0: controls.target.clone(), p1: p, t1: t, start: performance.now() };
}
controls.addEventListener("start", () => { flight = null; });
// Arrow keys follow the screen: up is away from the camera, snapped to the nearest compass direction.
hooks.nudge = (dx, dy) => {
  const f = controls.target.clone().sub(camera.position);
  const fwd: [number, number] = Math.abs(f.x) > Math.abs(f.z) ? [Math.sign(f.x), 0] : [0, Math.sign(f.z) || -1];
  return [-fwd[1] * dx - fwd[0] * dy, fwd[0] * dx - fwd[1] * dy];
};

/* ---------- pointer ---------- */
const ray = new THREE.Raycaster(), tip = $("#tip");
interface Drag { it: Item; lift: boolean; x: number; y: number; z: number; from: THREE.Vector3; plane: THREE.Plane }
interface Press { x: number; y: number; moved: boolean; door: string | null; item: string | null }
let drag: Drag | null = null, press: Press | null = null;
const shown = (o: THREE.Object3D | null) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
function aim(e: MouseEvent) {
  const b = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2((e.clientX - b.left) / b.width * 2 - 1, -(e.clientY - b.top) / b.height * 2 + 1), camera);
}
function hitAt(e: MouseEvent) {
  aim(e);
  scene.updateMatrixWorld(); // pieces moved since the last frame are hit where they are now
  const seen = (h: THREE.Intersection) => shown(h.object) && (!h.object.userData.id || built.get(h.object.userData.id)!.group.visible);
  return ray.intersectObjects([...pickG.children, ...doorLeaves], false).find(seen) || null;
}
// Runs before the orbit controls see the press, so grabbing a piece never also turns the camera.
canvas.addEventListener("pointerdown", e => {
  if (e.button !== 0) return;
  press = { x: e.clientX, y: e.clientY, moved: false, door: null, item: null };
  if (viewer) tip.hidden = true;
  const hit = hitAt(e), id = hit && hit.object.userData.id;
  if (!id) { press.door = hit ? hit.object.userData.door : null; return; }
  if (viewer) { press.item = id; return; } // a viewer only looks: the press turns the room instead
  if (selId !== id) select(id);
  const it = sel()!, lift = e.shiftKey, look = camera.getWorldDirection(new THREE.Vector3());
  const normal = lift ? new THREE.Vector3(look.x, 0, look.z).normalize() : new THREE.Vector3(0, 1, 0);
  drag = { it, lift, x: it.x, y: it.y, z: it.z, from: hit.point.clone(), plane: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, hit.point) };
  controls.enabled = false;
  flight = null;
  canvas.setPointerCapture(e.pointerId);
  tip.hidden = true;
}, true);
canvas.addEventListener("pointermove", e => {
  if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4) press.moved = true;
  if (drag) {
    aim(e);
    const at = ray.ray.intersectPlane(drag.plane, new THREE.Vector3());
    if (!at) return;
    const it = drag.it;
    if (drag.lift) it.z = clamp(Math.round(drag.z + at.y - drag.from.y), 0, Math.max(state.room.H - it.h, 0));
    else moveTo(it, drag.x + Math.round(at.x - drag.from.x), drag.y + Math.round(at.z - drag.from.z));
    buildSelForm(); draw();
    return;
  }
  if (e.buttons) { tip.hidden = true; return; }
  const hit = hitAt(e), it = hit && state.items.find(i => i.id === hit.object.userData.id);
  canvas.style.cursor = hit ? (it ? "grab" : "pointer") : "";
  tip.hidden = !hit;
  if (!hit) return;
  const door = it ? undefined : state.openings.find(o => o.id === hit.object.userData.door);
  tip.textContent = it ? `${it.name} · ${fmt(it.w)} × ${fmt(it.d)} × ${fmt(it.h)}` : door ? `${door.name} · click to ${doorOpen[door.id]?.want ? "close" : "open"}` : "";
  placeTip(e.clientX, e.clientY);
});
// Keeps the tip inside the stage, where a phone's narrow screen would otherwise cut it off.
function placeTip(cx: number, cy: number) {
  const b = stage.getBoundingClientRect();
  tip.style.left = clamp(cx - b.left, 0, Math.max(b.width - tip.offsetWidth - 16, 0)) + "px";
  tip.style.top = cy - b.top + "px";
}
function release() {
  if (drag) { drag = null; controls.enabled = true; }
  else if (press && !press.moved) {
    const it = press.item && state.items.find(i => i.id === press!.item), pressedDoor = press.door ? doorOpen[press.door] : undefined;
    if (it) { tip.textContent = `${it.name} · ${fmt(it.w)} × ${fmt(it.d)} × ${fmt(it.h)}`; tip.hidden = false; placeTip(press.x, press.y); }
    else if (pressedDoor) pressedDoor.want = pressedDoor.want ? 0 : 1;
    else if (selId) select(null);
  }
  press = null;
}
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);
canvas.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") tip.hidden = true; });

/* ---------- toolbar ---------- */
const WALL_LABEL = { auto: "Walls: near ones hidden", all: "Walls: all shown", none: "Walls: hidden" };
const viewSel = $<HTMLSelectElement>("#viewSel"), showMenu = $<HTMLDetailsElement>("#showMenu");
function drawBar() {
  $("#wallBtn").textContent = WALL_LABEL[wallMode];
  for (const b of document.querySelectorAll<HTMLInputElement | HTMLButtonElement>("[data-toggle]")) {
    const k = toggleOf(b);
    if (!k) continue;
    if (b.type === "checkbox") b.checked = show[k];
    else b.classList.toggle("on", show[k]);
  }
  drawBulb();
}
viewSel.addEventListener("change", () => { if (viewSel.value) fly(viewSel.value); });
// Turning the camera by hand leaves the named view, so picking it again flies back.
controls.addEventListener("start", () => { viewSel.value = ""; });
showMenu.addEventListener("change", e => {
  const el = formField(e), k = el && toggleOf(el);
  if (el instanceof HTMLInputElement && k) { show[k] = el.checked; sync(); drawBar(); }
});
document.addEventListener("pointerdown", e => { if (showMenu.open && !showMenu.contains(e.target as Node)) showMenu.open = false; });
$("#bar").addEventListener("click", e => {
  const b = targetOf(e).closest("button");
  if (!b) return;
  const k = toggleOf(b);
  if (k) { show[k] = !show[k]; sync(); }
  else if (b.id === "wallBtn") wallMode = ({ auto: "all", all: "none", none: "auto" } as const)[wallMode];
  drawBar();
});

/* ---------- phone viewer ---------- */
// On a phone the page only shows: the layouts are tabs, the editing panel is gone, a drag
// turns the room and a tap names a piece. Editing stays on a wider screen.
const viewerQuery = matchMedia("(max-width: 760px), (max-height: 500px)");
const help = $("#help"), editHelp = help.textContent;
const tabs = $("#tabs"), about = $("#about");
let viewer = false;
function setViewer() {
  viewer = viewerQuery.matches && !shot;
  document.body.classList.toggle("viewer", viewer);
  help.textContent = viewer ? "Drag to turn · pinch to zoom · two fingers to move · tap a piece to see what it is, a door to open it" : editHelp;
  if (viewer && selId) select(null);
}
function drawTabs() {
  const cur = currentPlan();
  tabs.innerHTML = BUILTIN.map(p => `<button data-plan="${p.id}" class="${p === cur ? "on" : ""}">${esc(p.name)}</button>`).join("");
  $("#aboutText").textContent = cur && cur.why || "";
  about.hidden = !(cur && cur.why);
  tabs.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
tabs.addEventListener("click", e => {
  const b = targetOf(e).closest<HTMLButtonElement>("button[data-plan]");
  if (b) openPlan(BUILTIN.find(p => p.id === b.dataset.plan)!);
});
viewerQuery.addEventListener("change", setViewer);

/* ---------- run ---------- */
function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h);
  labelRenderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  // Keep a named view framed when the stage changes shape (a phone turning, the about panel opening).
  if (viewSel.value) fly(viewSel.value, true);
}
new ResizeObserver(resize).observe(stage);
let last = performance.now();
function frame(now: number) {
  const elapsed = now - last;
  last = now;
  if (flight) {
    const k = Math.min((now - flight.start) / 650, 1), e = k * k * (3 - 2 * k);
    camera.position.lerpVectors(flight.p0, flight.p1, e);
    controls.target.lerpVectors(flight.t0, flight.t1, e);
    if (k === 1) flight = null;
  }
  swingDoors(elapsed);
  controls.update();
  updateWalls();
  renderer.render(scene, camera);
  labelRenderer.render(scene, camera);
  requestAnimationFrame(frame);
}

hooks.onDraw = () => { sync(); drawTabs(); };
// Printing lays the page out again at paper width, but the canvas keeps its on-screen pixel size
// and the render loop does not redraw it for the printout. So print a still picture of the view.
const printShot = Object.assign(document.createElement("img"), { id: "printShot", alt: "3D view of the room" });
stage.append(printShot);
async function takePrintShot() {
  renderer.render(scene, camera);
  printShot.src = canvas.toDataURL("image/png");
  await printShot.decode();
}
hooks.onPrint = takePrintShot;
addEventListener("beforeprint", () => { if (!printShot.src) takePrintShot(); }); // Ctrl/Cmd+P skips the button
addEventListener("afterprint", () => printShot.removeAttribute("src"));
setViewer();
initPlanner();
$("#keysHint").textContent = "Arrow keys nudge 1″ the way they point on screen (Shift = 6″), R rotates, Shift+R turns 15° (bean bags, plants, lamps and rugs), Delete removes, Esc deselects. Solid pieces stop at walls and at each other. A red outline means a piece blocks a door swing, a room door's or a wardrobe's, or overlaps something.";
drawBar();
resize();
fly("3d", true);
requestAnimationFrame(frame);
// For checking the page from the console and from tests.
declare global { interface Window { __planner: Record<string, unknown> } }
window.__planner = {
  THREE, scene, camera, controls, built, doorOpen, fly,
  // where a point in the room lands on the page, in client pixels
  toScreen(x: number, up: number, z: number) {
    camera.updateMatrixWorld();
    const p = new THREE.Vector3(x, up, z).project(camera), b = canvas.getBoundingClientRect();
    return { x: b.left + (p.x + 1) / 2 * b.width, y: b.top + (1 - p.y) / 2 * b.height };
  }
};
