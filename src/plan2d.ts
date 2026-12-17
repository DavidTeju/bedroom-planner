import { $, alongWall, buildSelForm, canTurn, clearances, draw, ENDS, esc, footprint, ftin, giltFrame, hooks, initPlanner, isBad, kindOf, lightReport, luxColor, moveTo, n, opSeg, parts, photoPanes, PRINTS, READ_LUX, ROOM_LUX, sel, select, selId, state, swingGeom, tier, turnOf, wallGap, wallLight, WALLS, wardrobeSwings, targetOf } from "./core.ts";
import type { LightReport, Part, Segment } from "./core.ts";
import type { Item, Opening, Wall } from "./types.ts";
import { among, WALL_SIDES } from "./types.ts";
// The floor plan, or a wall seen from inside the room.
const VIEWS = ["plan", ...WALL_SIDES] as const;
type View = (typeof VIEWS)[number];
let mainView: View = "plan", showLight = false;
let lastLight: LightReport | null = null;

const box = (x: number, y: number, w: number, h: number, cls = "deco", rx = 0): string => w > 0 && h > 0 ? `<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"/>` : "";
const seg = (x1: number, y1: number, x2: number, y2: number, cls = "deco"): string => `<line class="${cls}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);
// Top-down detail drawn over a piece's footprint.
function planDeco(it: Item): string {
  const k = kindOf(it), { x, y, w, d } = it;
  let g = "";
  if (k === "bed") {
    // drawn head-up in its own frame, then turned to face the headboard side
    const side = it.headSide, across = side === "N" || side === "S" ? w : d, along = side === "N" || side === "S" ? d : w;
    const t = it.headH > 0 ? Math.min(it.headT, along) : 0;
    const tf = ({ N: `translate(${x} ${y})`, S: `translate(${x + w} ${y + d}) rotate(180)`, E: `translate(${x + w} ${y}) rotate(90)`, W: `translate(${x} ${y + d}) rotate(-90)` } satisfies Record<Wall, string>)[side];
    const pw = (across - 9) / 2;
    g += `<g transform="${tf}">` + box(0, 0, across, t, "deco-dark")
      + box(3, t + 3, pw, 15, "deco-fill", 3) + box(6 + pw, t + 3, pw, 15, "deco-fill", 3)
      + box(1.5, t + 24, across - 3, along - t - 25.5, "deco-fill", 2) + seg(1.5, t + 32, across - 1.5, t + 32) + `</g>`;
  } else {
    const hb = parts(it)[1];
    if (hb) g += box(hb.x, hb.y, hb.w, hb.d, "headstrip");
    const longX = w >= d;
    if (k === "rug") g += box(x + 3, y + 3, w - 6, d - 6) + box(x + 6, y + 6, w - 12, d - 12);
    else if (k === "wardrobe") g += box(x + 1, y + 1, w - 2, d - 2) + seg(x + 1, y + 1, x + w - 1, y + d - 1) + seg(x + w - 1, y + 1, x + 1, y + d - 1);
    else if (k === "rack") {
      g += longX ? seg(x + 2, y + d / 2, x + w - 2, y + d / 2) : seg(x + w / 2, y + 2, x + w / 2, y + d - 2);
      for (let a = 5; a < (longX ? w : d) - 3; a += 5) g += longX ? seg(x + a, y + 2, x + a + 1.5, y + d - 2) : seg(x + 2, y + a, x + w - 2, y + a + 1.5);
    } else if (k === "ottoman") {
      // lid edge and the two staggered rows of tufting buttons
      const along = longX ? w : d, across = longX ? d : w, cols = Math.max(2, Math.round(along / 6.5));
      const dot = (a: number, b: number) => { const px = longX ? x + a : x + b, py = longX ? y + b : y + a; return `<circle class="deco-dark" cx="${px}" cy="${py}" r="0.7"/>`; };
      g += box(x + 1.2, y + 1.2, w - 2.4, d - 2.4);
      for (let i = 0; i < cols; i++) g += dot(along * (i + 1) / (cols + 1), across / 3);
      for (let i = 0; i < cols - 1; i++) g += dot(along * (i + 1.5) / (cols + 1), across * 2 / 3);
    } else if (k === "bench") {
      for (let a = 1; a < 4; a++) g += longX ? seg(x + 1, y + d * a / 4, x + w - 1, y + d * a / 4) : seg(x + w * a / 4, y + 1, x + w * a / 4, y + d - 1);
    } else if (k === "chair") g += box(x + 5, y + 5, w - 10, d - 10, "deco-fill", 4);
    else if (k === "plant" || k === "lamp") g += `<circle class="deco-fill" cx="${x + w / 2}" cy="${y + d / 2}" r="${Math.min(w, d) / 2 - 1}"/>`;
    else if (k === "sconce") switch (wallLight(it.name)) {
      case "arm": g += `<circle class="deco-fill" cx="${x + w / 2}" cy="${y + d / 2}" r="${Math.max(w, d) / 2}"/>`; break;
      case "ring": case "night": g += box(x + 0.5, y + 0.5, w - 1, d - 1, "deco-fill", 1.5); break;
    }
    else if (k === "dresser" || k === "nightstand" || k === "shoe" || k === "shelf") g += box(x + 1.2, y + 1.2, w - 2.4, d - 2.4);
    else if (k === "ladder") for (let a = 2; a < (longX ? d : w) - 1; a += 3.5) g += longX ? seg(x + 1, y + a, x + w - 1, y + a) : seg(x + a, y + 1, x + a, y + d - 1);
    else if (k === "beanbag") g += `<ellipse class="deco-fill" cx="${x + w / 2}" cy="${y + d / 2}" rx="${w / 2 - 1}" ry="${d / 2 - 1}"/>`;
    else if (k === "board") g += box(x + 0.8, y + 0.8, w - 1.6, d - 1.6, "deco-fill", 1.5);
    else if (k === "boots") g += box(x + 1, y + 1, w / 2 - 1.5, d - 2, "deco-dark", 2) + box(x + w / 2 + 0.5, y + 1, w / 2 - 1.5, d - 2, "deco-dark", 2);
  }
  return `<g pointer-events="none">${g}</g>`;
}
// Front-on detail drawn over a piece in a wall view. (x, y) is its top-left there.
function elevDeco(p: Part, x: number, y: number, w: number, h: number): string {
  const k = kindOf(p.it);
  let g = "";
  const fronts = (rows: number, cols: number, handle: "knob" | "pull") => {
    const ch = (h - 2) / rows, cw = (w - 2) / cols;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const fx = x + 1 + c * cw, fy = y + 1 + r * ch;
      g += box(fx + 0.5, fy + 0.5, cw - 1, ch - 1);
      if (handle === "knob") g += `<circle class="deco-dark" cx="${fx + cw / 2}" cy="${fy + ch / 2}" r="0.9"/>`;
      if (handle === "pull") g += seg(fx + cw * 0.3, fy + 2.2, fx + cw * 0.7, fy + 2.2);
    }
  };
  if (p.head) g += box(x + 2, y + 2, w - 4, h - 3, "deco", 3);
  else if (k === "bed") g += box(x, y, w, h * 0.42, "deco-fill", 2) + seg(x, y + h * 0.42, x + w, y + h * 0.42);
  else if (k === "dresser" && h > 8 && w > 8) fronts(clamp(Math.round(h / 9), 2, 7), w > 44 ? 2 : 1, "knob");
  else if (k === "nightstand" && h > 8 && w > 8) fronts(clamp(Math.round(h / 11), 1, 3), 1, "knob");
  else if (k === "shoe" && h > 8 && w > 8) fronts(clamp(Math.round(h / 16), 1, 4), 1, "pull");
  else if (k === "wardrobe" && w > 8) {
    const doors = Math.max(1, Math.round(w / 20)), dw = (w - 2) / doors;
    for (let i = 0; i < doors; i++) g += box(x + 1.5 + i * dw, y + 1.5, dw - 1, h - 3) + seg(x + 1 + (i + (i % 2 ? 0.15 : 0.85)) * dw, y + h * 0.45, x + 1 + (i + (i % 2 ? 0.15 : 0.85)) * dw, y + h * 0.55);
  } else if (k === "rack" && h > 20) {
    g += seg(x + 1.5, y, x + 1.5, y + h) + seg(x + w - 1.5, y, x + w - 1.5, y + h) + seg(x + 1.5, y + 2, x + w - 1.5, y + 2);
    for (let a = 4, i = 0; a < w - 7; a += 4.6, i++) g += box(x + a, y + 3.5, 3.6, h * 0.42 + (i % 3) * 4, "deco-fill", 1);
  } else if (k === "shelf" && h > 20) {
    for (let a = 12; a < h - 4; a += 12) g += seg(x + 1, y + a, x + w - 1, y + a);
    g += box(x + 1, y + 1, w - 2, h - 2);
  } else if (k === "ottoman" && h > 6) g += seg(x, y + 4.5, x + w, y + 4.5) + box(x + 1.5, y + h - 1.6, 2, 1.6, "deco-dark") + box(x + w - 3.5, y + h - 1.6, 2, 1.6, "deco-dark");
  else if (k === "bench" && h > 6) g += seg(x, y + 3, x + w, y + 3) + seg(x + 3, y + 3, x + 3, y + h) + seg(x + w - 3, y + 3, x + w - 3, y + h);
  else if (k === "chair" && h > 12) g += seg(x, y + h * 0.55, x + w, y + h * 0.55) + box(x + 3, y + 2, w - 6, h * 0.55 - 4, "deco", 3);
  else if (k === "sconce") {
    switch (wallLight(p.it.name)) {
      case "ring": { // orange glass round a hole
        const cx = x + w / 2, cy = y + h / 2, r = Math.min(w, h) / 2;
        g += `<circle class="deco-fill" cx="${cx}" cy="${cy}" r="${r - 0.3}" style="fill:#e8742a"/><circle class="deco-fill" cx="${cx}" cy="${cy}" r="${r * 0.36}"/>`;
        break;
      }
      case "night": g += box(x + w / 2 - 0.6, y + h * 0.3, 1.2, h * 0.7, "deco-dark") + `<polygon class="deco-fill" points="${x + 0.3},${y + h} ${x + w - 0.3},${y + h} ${x + w * 0.8},${y} ${x + w * 0.2},${y}"/>`; break;
      case "arm": if (h > 4) g += box(x + w / 2 - 1, y + h * 0.5, 2, h * 0.45, "deco-dark") + `<polygon class="deco-fill" points="${x + 0.5},${y + h * 0.5} ${x + w - 0.5},${y + h * 0.5} ${x + w * 0.72},${y} ${x + w * 0.28},${y}"/>`; break;
    }
  }
  else if (k === "art" && w > 6) {
    // the gilt moulding band by band, a linen liner, then Femi's photo (or a small ridge-and-sun
    // picture), cropped to fill like a print
    const f = giltFrame(w, h), { inset, w: iw, h: ih } = f.opening, ix = x + inset, iy = y + inset, photos = (p.it.photos || []).filter(k => PRINTS[k]);
    const ring = (i: number, cls: string, fill?: string) => `<rect class="${cls}" x="${x + i}" y="${y + i}" width="${w - 2 * i}" height="${h - 2 * i}"${fill ? ` style="fill:${fill}"` : ""}/>`;
    for (const b of f.bands) g += ring(b.inset, "gilt", b.color);
    const [, , c, bead] = f.bands;
    g += ring(c.inset + c.width / 2, "carving");
    if (f.corners) for (const cx of [x + f.corners.d, x + w - f.corners.d]) for (const cy of [y + f.corners.d, y + h - f.corners.d]) g += `<circle class="gilt" style="fill:${bead.color}" cx="${cx}" cy="${cy}" r="${f.corners.r}"/>`;
    g += ring(f.fw, "gilt", f.linen) + box(ix, iy, iw, ih, "deco-fill");
    if (photos.length) g += photoPanes(photos, iw, ih).map(q =>
      `<image href="${PRINTS[q.key]!.file}" x="${ix + iw / 2 + q.x - q.w / 2}" y="${iy + ih - q.y - q.h}" width="${q.w}" height="${q.h}" preserveAspectRatio="xMidYMid slice"><title>${PRINTS[q.key]!.title}</title></image>`).join("");
    else if (iw > 6 && ih > 6) g += `<polyline class="deco" points="${ix},${iy + ih} ${ix + iw * 0.3},${iy + ih * 0.4} ${ix + iw * 0.48},${iy + ih * 0.7} ${ix + iw * 0.68},${iy + ih * 0.3} ${ix + iw},${iy + ih}"/><circle class="deco" cx="${ix + iw * 0.82}" cy="${iy + ih * 0.22}" r="${Math.min(iw, ih) * 0.08}"/>`;
  } else if (k === "textile" && w > 6) {
    g += seg(x - 1.5, y + 0.6, x + w + 1.5, y + 0.6);
    for (let a = 3; a < w - 1; a += 3) g += `<line class="deco" stroke="#fff" x1="${x + a}" y1="${y + 2}" x2="${x + a}" y2="${y + h - 4}" style="stroke:#fff;stroke-opacity:.7"/>`;
    for (let b = 6; b < h - 5; b += 6) g += `<line x1="${x + 1}" y1="${y + b}" x2="${x + w - 1}" y2="${y + b}" class="deco" style="stroke:#fff;stroke-opacity:.45"/>`;
    for (let a = 1; a < w; a += 1.5) g += seg(x + a, y + h, x + a, y + h + 2.5);
  } else if (k === "pegs" && w > 6) {
    g += box(x, y, w, 2.2, "deco-dark");
    for (let a = 3, i = 0; a < w - 2; a += 4.5, i++) g += `<circle class="deco-dark" cx="${x + a}" cy="${y + 1.1}" r="0.7"/>` + (i % 2 ? `<ellipse class="deco" cx="${x + a}" cy="${y + 2.2 + h * 0.3}" rx="1.3" ry="${h * 0.3}"/>` : seg(x + a, y + 2.2, x + a, y + h * 0.9) + `<circle class="deco" cx="${x + a}" cy="${y + h * 0.9}" r="1.2"/>`);
  } else if (k === "ladder" && h > 20) {
    g += seg(x + 1, y, x + 1, y + h) + seg(x + w - 1, y, x + w - 1, y + h);
    for (let a = 6; a < h - 3; a += 15) g += seg(x + 1, y + h - a, x + w - 1, y + h - a);
  } else if (k === "beanbag") g += `<ellipse class="deco-fill" cx="${x + w / 2}" cy="${y + h * 0.62}" rx="${w / 2 - 1}" ry="${h * 0.36}"/><ellipse class="deco" cx="${x + w / 2}" cy="${y + h * 0.4}" rx="${w * 0.4}" ry="${h * 0.38}"/>`;
  else if (k === "board") {
    // the board's outline with a bar for each binding, along its length
    const up = h >= w;
    g += box(x + 0.5, y + 0.5, w - 1, h - 1, "deco-fill", Math.min(w, h) / 2 - 0.5);
    for (const s of [-11, 11]) g += up ? box(x + 1.5, y + h / 2 + s - 2.3, w - 3, 4.6, "deco-dark", 1) : box(x + w / 2 + s - 2.3, y + 1.5, 4.6, h - 3, "deco-dark", 1);
  } else if (k === "boots" && w > 6) g += box(x + 1, y + 1, w / 2 - 1.5, h - 1, "deco-dark", 1.5) + box(x + w / 2 + 0.5, y + 1, w / 2 - 1.5, h - 1, "deco-dark", 1.5) + seg(x, y + h - 0.6, x + w, y + h - 0.6);
  else if (k === "mirror" && w > 6) g += box(x + 1.5, y + 1.5, w - 3, h - 3, "deco-fill") + seg(x + w * 0.25, y + h * 0.3, x + w * 0.6, y + h * 0.1) + seg(x + w * 0.4, y + h * 0.45, x + w * 0.75, y + h * 0.25);
  return `<g pointer-events="none">${g}</g>`;
}
// A door or window cut into the wall line on the plan.
function planOpening(o: Opening, sg: Segment): string {
  let g = seg(sg.x1, sg.y1, sg.x2, sg.y2, "gap");
  // short ticks across the wall at each jamb
  const tx = sg.ny ? 0 : 1.6, ty = sg.ny ? 1.6 : 0;
  g += seg(sg.x1 - tx, sg.y1 - ty, sg.x1 + tx, sg.y1 + ty, "jamb") + seg(sg.x2 - tx, sg.y2 - ty, sg.x2 + tx, sg.y2 + ty, "jamb");
  if (o.kind === "window") g += seg(sg.x1 - tx * 0.6, sg.y1 - ty * 0.6, sg.x2 - tx * 0.6, sg.y2 - ty * 0.6, "pane") + seg(sg.x1 + tx * 0.6, sg.y1 + ty * 0.6, sg.x2 + tx * 0.6, sg.y2 + ty * 0.6, "pane");
  else if (!swingGeom(o)) g += seg(sg.x1, sg.y1, sg.x2, sg.y2, "leaf " + o.kind);
  return `<g pointer-events="none">${g}</g>`;
}
// A door or window drawn front-on in a wall view. u is its left edge, yTop its top.
function elevOpening(o: Opening, u: number, yTop: number, wall: Wall): string {
  const w = o.w, h = o.h;
  let g = `<rect class="frame ${o.kind}" x="${u}" y="${yTop}" width="${w}" height="${h}"/>`;
  if (o.kind === "window") {
    g += box(u + 2, yTop + 2, w - 4, h - 4, "glass") + seg(u + 2, yTop + h / 2, u + w - 2, yTop + h / 2, "pane") + seg(u + w / 2, yTop + 2, u + w / 2, yTop + h - 2, "pane");
    g += `<rect class="frame window" x="${u - 2}" y="${yTop + h}" width="${w + 4}" height="1.8"/>`;
  } else {
    const leaf = `fill="var(--${o.kind})" fill-opacity=".16" stroke="var(--${o.kind})" stroke-width="1.2" vector-effect="non-scaling-stroke"`;
    g += `<rect ${leaf} x="${u + 2}" y="${yTop + 2}" width="${w - 4}" height="${h - 2}"/>`;
    const pw = w - 14, ph = (h - 22) / 2;
    if (pw > 6 && ph > 6) g += `<rect ${leaf} x="${u + 7}" y="${yTop + 8}" width="${pw}" height="${ph}"/><rect ${leaf} x="${u + 7}" y="${yTop + 13 + ph}" width="${pw}" height="${ph}"/>`;
    // handle on the side away from the hinge
    const hingeLeft = o.hinge === "none" ? true : alongWall(wall, o.hinge === "start" ? o.off : o.off + o.w, 0) <= u + 0.01;
    g += `<circle fill="var(--${o.kind})" cx="${hingeLeft ? u + w - 4.5 : u + 4.5}" cy="${yTop + h - 36}" r="1.5"/>`;
  }
  return `<g pointer-events="none">${g}</g>`;
}

/* ---------- plan ---------- */
function planSvg(): { vb: string; g: string } {
  const { W, L, bx, by } = state.room, P = 30;
  const poly = `0,0 ${W - bx},0 ${W - bx},${by} ${W},${by} ${W},${L} 0,${L}`;
  let g = `<defs><clipPath id="roomClip"><polygon points="${poly}"/></clipPath></defs>`;
  g += `<rect class="bump" x="${W - bx}" y="0" width="${bx}" height="${by}"/>`;
  g += `<polygon class="floor" points="${poly}"/>`;
  g += `<g clip-path="url(#roomClip)" pointer-events="none">`;
  for (let x = 12; x < W; x += 12) g += `<line class="gridline" x1="${x}" y1="0" x2="${x}" y2="${L}"/>`;
  for (let y = 12; y < L; y += 12) g += `<line class="gridline" x1="0" y1="${y}" x2="${W}" y2="${y}"/>`;
  g += `</g>`;
  if (bx > 0 && by > 0) {
    g += `<text class="t-muted" x="${W - bx / 2}" y="${by / 2 - 1}" font-size="3.6" text-anchor="middle">in-push</text>`;
    g += `<text class="t-muted" x="${W - bx / 2}" y="${by / 2 + 4}" font-size="3.6" text-anchor="middle">${n(bx)} × ${n(by)}</text>`;
  }
  if (showLight) {
    // lamps-only lux at 30 in, under the furniture outlines
    const r = lastLight = lightReport(state.items), m = r.map;
    g += `<g clip-path="url(#roomClip)" pointer-events="none" opacity=".85">`;
    m.vals.forEach((v, k) => { if (v !== null) g += `<rect x="${(k % m.cols) * m.step}" y="${Math.floor(k / m.cols) * m.step}" width="${m.step + 0.05}" height="${m.step + 0.05}" fill="${luxColor(v)}"/>`; });
    g += `</g>`;
  }
  // rugs and other non-solid pieces go underneath
  for (const it of [...state.items].sort((a, b) => Number(a.solid) - Number(b.solid))) {
    const cls = "item" + (it.id === selId ? " sel" : "") + (isBad(it) ? " bad" : ""), cx = it.x + it.w / 2, cy = it.y + it.d / 2;
    // a turned bean bag, plant, lamp or rug is drawn at its angle; its name stays level
    if (turnOf(it)) g += `<g transform="rotate(${turnOf(it)} ${cx} ${cy})">`;
    const round = canTurn(it) && kindOf(it) !== "rug"; // bean bags, plants and lamps are round, so a turn doesn't show as a diamond
    g += `<rect class="${cls}" data-id="${it.id}" x="${it.x}" y="${it.y}" width="${it.w}" height="${it.d}" rx="${round ? Math.min(it.w, it.d) / 2 : 1}" fill="${esc(it.color)}"/>`;
    g += planDeco(it);
    if (turnOf(it)) g += `</g>`;
    if (Math.min(it.w, it.d) >= 9) {
      // tall narrow footprints get their label turned to run along them
      const turn = it.d > it.w && it.w < 34;
      g += `<g pointer-events="none" transform="translate(${cx} ${cy})${turn ? " rotate(-90)" : ""}"><text y="0" font-size="4" text-anchor="middle" font-weight="600">${esc(it.name)}</text>`;
      if ((turn ? it.w : it.d) >= 16) g += `<text class="t-muted" y="5" font-size="3.4" text-anchor="middle">${n(it.w)} × ${n(it.d)}</text>`;
      g += `</g>`;
    }
  }
  // the floor each wardrobe door sweeps over
  for (const w of state.items) for (const sw of wardrobeSwings(w)) {
    const cross = (sw.fx - sw.hx) * (sw.oy - sw.hy) - (sw.fy - sw.hy) * (sw.ox - sw.hx);
    g += `<path class="swing wardrobe-swing" pointer-events="none" d="M${sw.hx} ${sw.hy}L${sw.fx} ${sw.fy}A${sw.r} ${sw.r} 0 0 ${cross > 0 ? 1 : 0} ${sw.ox} ${sw.oy}Z"/>`;
  }
  g += `<polygon class="wall" points="${poly}" pointer-events="none"/>`;
  if (showLight && lastLight) for (const s of lastLight.reading) {
    const ok = s.lux >= READ_LUX;
    g += `<g pointer-events="none"><circle cx="${s.x}" cy="${s.y}" r="2.2" fill="${ok ? "#2f8f5b" : "#c0392b"}" stroke="#fff" stroke-width=".6"/>`;
    g += `<text class="lux-t" x="${s.x}" y="${s.y - 3.5}" font-size="4" text-anchor="middle">${Math.round(s.lux)} lux</text></g>`;
  }
  for (const o of state.openings) {
    const sg = opSeg(o), mid = o.off + o.w / 2, sw = swingGeom(o);
    if (sw) {
      const cross = (sw.fx - sw.hx) * (sw.oy - sw.hy) - (sw.fy - sw.hy) * (sw.ox - sw.hx);
      g += `<path class="swing ${o.kind} f-${o.kind}" pointer-events="none" d="M${sw.hx} ${sw.hy}L${sw.fx} ${sw.fy}A${sw.r} ${sw.r} 0 0 ${cross > 0 ? 1 : 0} ${sw.ox} ${sw.oy}Z"/>`;
      g += `<line class="leaf ${o.kind}" pointer-events="none" x1="${sw.hx}" y1="${sw.hy}" x2="${sw.ox}" y2="${sw.oy}"/>`;
    }
    g += planOpening(o, sg);
    const lab = `<tspan class="f-${o.kind}" font-weight="600">${esc(o.name)}</tspan> ${n(o.w)}`;
    const out = sw && !sw.inward ? o.w : 0;
    if (sg.ny) g += `<text x="${mid}" y="${sg.ny < 0 ? sg.y1 + 7 + out : sg.y1 - 3.5 - out}" font-size="3.6" text-anchor="middle">${lab}</text>`;
    else g += `<text font-size="3.6" text-anchor="middle" transform="translate(${sg.x1 - sg.nx * (3.5 + out)} ${mid}) rotate(${sg.nx > 0 ? -90 : 90})">${lab}</text>`;
  }
  g += `<path class="dim" d="M0 ${L + 12}H${W}M0 ${L + 9}v6M${W} ${L + 9}v6"/>`;
  g += `<text x="${W / 2}" y="${L + 19}" font-size="4.2" text-anchor="middle">${n(W)}″ (${ftin(W)})</text>`;
  g += `<path class="dim" d="M${W + 12} 0V${L}M${W + 9} 0h6M${W + 9} ${L}h6"/>`;
  g += `<text font-size="4.2" text-anchor="middle" transform="translate(${W + 19} ${(by + L) / 2}) rotate(90)">${n(L)}″ (${ftin(L)})</text>`;
  g += `<text class="t-muted" x="${(W - bx) / 2}" y="${-P + 5}" font-size="5" text-anchor="middle" font-weight="700">N</text>`;
  g += `<text class="t-muted" x="${W / 2}" y="${L + P - 1}" font-size="5" text-anchor="middle" font-weight="700">S</text>`;
  g += `<text class="t-muted" x="${-P + 3}" y="${L / 2}" font-size="5" text-anchor="middle" font-weight="700">W</text>`;
  g += `<text class="t-muted" x="${W + P - 3}" y="${by / 2}" font-size="5" text-anchor="middle" font-weight="700">E</text>`;
  const picked = sel();
  if (picked) {
    // gaps to the walls run from the box a turned piece takes up
    const it = footprint(picked), c = clearances(picked), cx = it.x + it.w / 2, cy = it.y + it.d / 2;
    const gapLine = (x1: number, y1: number, x2: number, y2: number, v: number, tx: number, ty: number) => v > 0.5
      ? `<line class="clear" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/><text class="clear-t" x="${tx}" y="${ty}" font-size="3.8" text-anchor="middle">${n(v)}</text>` : "";
    g += `<g pointer-events="none">`;
    g += gapLine(cx, it.y, cx, c.northWall, c.N, cx + 6, it.y - c.N / 2 + 1.5);
    g += gapLine(cx, it.y + it.d, cx, L, c.S, cx + 6, it.y + it.d + c.S / 2 + 1.5);
    g += gapLine(it.x, cy, 0, cy, c.W, it.x - c.W / 2, cy - 2);
    g += gapLine(it.x + it.w, cy, c.eastWall, cy, c.E, it.x + it.w + c.E / 2, cy - 2);
    g += `</g>`;
  }
  return { vb: `${-P} ${-P} ${W + 2 * P} ${L + 2 * P}`, g };
}

/* ---------- elevations ---------- */
function elevSvg(wall: Wall): { vb: string; g: string } {
  const { W, L, bx, by, H } = state.room;
  const horiz = wall === "N" || wall === "S", len = horiz ? W : L;
  const Y = (z: number) => H - z;
  let g = `<rect class="floor" x="0" y="0" width="${len}" height="${H}"/>`;
  for (let u = 12; u < len; u += 12) g += `<line class="gridline" x1="${u}" y1="0" x2="${u}" y2="${H}"/>`;
  for (let z = 12; z < H; z += 12) g += `<line class="gridline" x1="0" y1="${Y(z)}" x2="${len}" y2="${Y(z)}"/>`;
  if (wall === "N" && bx > 0) {
    g += `<rect class="bump" x="${W - bx}" y="0" width="${bx}" height="${H}" opacity=".7"/>`;
    g += `<text class="t-muted" x="${W - bx / 2}" y="10" font-size="4" text-anchor="middle">in-push</text><text class="t-muted" x="${W - bx / 2}" y="15" font-size="4" text-anchor="middle">${n(by)} closer</text>`;
  }
  if (wall === "E" && by > 0) {
    g += `<rect class="bump" x="0" y="0" width="${by}" height="${H}" opacity=".7"/>`;
    g += `<text class="t-muted" x="${by / 2}" y="10" font-size="4" text-anchor="middle">in-push</text><text class="t-muted" x="${by / 2}" y="15" font-size="4" text-anchor="middle">${n(bx)} closer</text>`;
  }
  for (const o of state.openings.filter(o => o.wall === wall)) {
    const u = alongWall(wall, o.off, o.w);
    g += elevOpening(o, u, Y(o.sill + o.h), wall);
    g += `<text x="${u + o.w / 2}" y="${Y(o.sill + o.h) + 7}" font-size="4.2" text-anchor="middle" font-weight="600" pointer-events="none">${esc(o.name)}</text>`;
    g += `<text class="t-muted" x="${u + o.w / 2}" y="${Y(o.sill + o.h) + 12.5}" font-size="3.8" text-anchor="middle" pointer-events="none">${n(o.w)} × ${n(o.h)}</text>`;
    if (o.sill > 0) g += `<line class="dim" x1="${u + o.w / 2}" y1="${Y(o.sill)}" x2="${u + o.w / 2}" y2="${H}" stroke-dasharray="3 3"/><text class="t-muted" x="${u + o.w / 2 + 2}" y="${Y(o.sill / 2)}" font-size="3.8">${n(o.sill)} sill</text>`;
  }
  // far pieces first so the ones on the wall are drawn on top; taller first within a tier
  const boxes = state.items.flatMap(parts).map(p => ({ ...p, gap: wallGap(wall, p) }))
    .sort((a, b) => b.gap - a.gap || b.h - a.h);
  for (const p of boxes) {
    const size = horiz ? p.w : p.d, u = alongWall(wall, horiz ? p.x : p.y, size), t = tier(p.gap);
    g += `<rect class="ev ${t}${p.it.id === selId ? " sel" : ""}" data-id="${p.it.id}" x="${u}" y="${Y(p.z + p.h)}" width="${size}" height="${Math.max(p.h, 0.8)}" fill="${esc(p.it.color)}"/>`;
    if (t !== "far") g += `<g opacity="${t === "near" ? 0.5 : 1}">${elevDeco(p, u, Y(p.z + p.h), size, p.h)}</g>`;
    if (p.h >= 7 && size >= 14) {
      const name = p.head ? "Headboard" : p.it.name, cls = t === "far" ? "lab-far" : t === "near" ? "t-muted" : "";
      g += `<text class="${cls}" x="${u + size / 2}" y="${Math.max(Y(p.z + p.h) - 1.5, 4)}" font-size="3.8" text-anchor="middle" pointer-events="none"${t === "flush" ? ' font-weight="600"' : ""}>${esc(name)}${t === "far" ? "" : " · " + n(p.z + p.h) + " high"}${t === "flush" ? "" : " · " + n(p.gap) + " off wall"}</text>`;
    }
  }
  g += `<rect class="wall" x="0" y="0" width="${len}" height="${H}" pointer-events="none"/>`;
  g += `<path class="dim" d="M0 ${H + 9}H${len}M0 ${H + 6}v6M${len} ${H + 6}v6"/>`;
  g += `<text x="${len / 2}" y="${H + 16}" font-size="4.4" text-anchor="middle">${n(len)}″</text>`;
  g += `<text class="t-muted" x="0" y="${H + 16}" font-size="4.4" font-weight="700">${ENDS[wall][0]}</text>`;
  g += `<text class="t-muted" x="${len}" y="${H + 16}" font-size="4.4" font-weight="700" text-anchor="end">${ENDS[wall][1]}</text>`;
  g += `<text font-size="4.4" text-anchor="middle" transform="translate(-6 ${H / 2}) rotate(-90)">${n(H)}″ ceiling</text>`;
  return { vb: `-14 -6 ${len + 22} ${H + 28}`, g };
}

/* ---------- views ---------- */
const cards = {} as Record<View, HTMLDivElement>;
for (const v of VIEWS) {
  const el = document.createElement("div");
  el.className = "card view"; el.dataset.view = v;
  el.innerHTML = `<h2>${v === "plan" ? "Floor plan · north up" : WALLS[v] + " wall · from inside"}</h2><svg></svg>`;
  cards[v] = el;
}
const svgOf = (v: View): SVGSVGElement => cards[v].querySelector("svg")!; // each card is made with one
function layoutViews() {
  $("#main").replaceChildren(cards[mainView]);
  $("#thumbs").replaceChildren(...VIEWS.filter(v => v !== mainView).map(v => cards[v]));
}
function drawViews() {
  for (const v of VIEWS) {
    const { vb, g } = v === "plan" ? planSvg() : elevSvg(v);
    const svg = svgOf(v);
    svg.setAttribute("viewBox", vb);
    svg.innerHTML = g;
  }
  const r = state.room;
  const lr = showLight && lastLight;
  $("#legend").innerHTML = `<button id="lightBtn" class="${showLight ? "on" : ""}">Light map, lamps only</button>` + (lr
    ? `<span><span class="lux-scale"></span>10 → 1000 lux at 30″</span><span>Reading spots ${lr.reading.map(s => Math.round(s.lux)).join(" / ")} lux (aim ${READ_LUX}+)</span>
       <span>Room average ${Math.round(lr.avg)} lux, darkest tenth ${Math.round(lr.p10)} (aim ${ROOM_LUX}+)</span><span>Lights: ${lr.src.map(l => `${esc(l.it.name)} ${l.lm} lm`).join(", ")}</span>`
    : "") + `<b>Wall views:</b>
    <span><i></i>on the wall (within ${n(r.flush)}″)</span>
    <span><i class="near"></i>close (within ${n(r.near)}″)</span>
    <span><i class="far"></i>further out, shown as a ghost</span>`;
}
function setMain(v: View): void { mainView = v; layoutViews(); draw(); }

/* ---------- interaction ---------- */
let drag: { p: { x: number; y: number }; x: number; y: number } | null = null;
function svgPoint(e: PointerEvent): { x: number; y: number } {
  const ctm = svgOf(mainView).getScreenCTM();
  if (!ctm) return { x: 0, y: 0 }; // not laid out, so nothing on screen to point at
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
  return { x: p.x, y: p.y };
}
$("#thumbs").addEventListener("click", e => { const v = targetOf(e).closest<HTMLElement>(".view")?.dataset.view; if (v && among(VIEWS, v)) setMain(v); });
const mainEl = $("#main");
mainEl.addEventListener("pointerdown", e => {
  const t = targetOf(e);
  if (!t.closest("svg")) return;
  const id = t.dataset && t.dataset.id;
  if (!id) { if (selId) select(null); return; }
  select(id);
  const it = sel();
  if (!it) return;
  drag = { p: svgPoint(e), x: it.x, y: it.y };
  mainEl.setPointerCapture(e.pointerId);
});
mainEl.addEventListener("pointermove", e => {
  const it = sel();
  if (!drag || !it) return;
  const p = svgPoint(e), du = Math.round(p.x - drag.p.x), dv = Math.round(p.y - drag.p.y);
  // in a wall view a piece only slides along that wall
  const dx = { plan: du, N: du, S: -du, E: 0, W: 0 }[mainView];
  const dy = { plan: dv, N: 0, S: 0, E: du, W: -du }[mainView];
  moveTo(it, drag.x + dx, drag.y + dy);
  buildSelForm(); draw();
});
const endDrag = () => { drag = null; };
mainEl.addEventListener("pointerup", endDrag);
mainEl.addEventListener("pointercancel", endDrag);

hooks.onDraw = drawViews;
document.addEventListener("click", e => { if (targetOf(e).id === "lightBtn") { showLight = !showLight; drawViews(); } });
layoutViews(); initPlanner();
