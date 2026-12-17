// Run with: npm test
import { test } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import { drapePoint, pillowPoint } from "../src/cloth.ts";
import type { Point } from "../src/cloth.ts";
import { kuwahara } from "../src/kuwahara.ts";
import type { Item, Kind, Print, Wall } from "../src/types.ts";
import type { GiltFrame } from "../src/core.ts";
import { file, loadCore } from "./helpers.ts";

// A page is its markup plus the script that drives it; static files are served from public/.
const PAGES: Record<string, string> = { "index.html": "src/scene.ts", "plan.html": "src/plan2d.ts" };
const read = (name: string): string => {
  const script = PAGES[name];
  if (script) return file(name) + "\n" + file(script);
  if (name === "core.ts" || name === "core.css") return file("src/" + name);
  return file("public/" + name);
};
const dir = new URL("../public/", import.meta.url);
// The value, failing the test when it is missing.
function must<T>(v: T | null | undefined, what = "an expected value"): T {
  assert.ok(v !== null && v !== undefined, what + " is missing");
  return v;
}
// A piece for a test: whatever it sets, on top of the fields every piece has.
const piece = (p: Partial<Item>): Item => ({ id: "t", name: "Piece", x: 0, y: 0, w: 12, d: 12, h: 12, z: 0, color: "#bdbdbd", solid: true, headH: 0, headT: 3, headSide: "S", ...p });
// The text a regex captured, failing the test when it did not match.
const found = (m: RegExpMatchArray | null, group = 0): string => must(m?.[group], "a match");

test("both pages load the shared core and neither keeps its own copy of the layouts", () => {
  for (const page of ["plan.html", "index.html"]) {
    const html = read(page);
    assert.match(html, /^import \{[^}]*\} from "\.\/core\.ts";$/m, page + " imports the core");
    assert.doesNotMatch(html, /const BUILTIN\b/, page + " has no inline layouts");
  }
});

test("the core ships the measured room and the ready-made layouts", async () => {
  const { BUILTIN, state } = await loadCore();
  assert.equal(state.room.W, 129);
  assert.equal(BUILTIN.map(p => p.name).join(' | '), "Bed facing the window | Corner bed, maximum storage | Centred bed, both sides open");
});

test("every ready-made layout uses the measured 46 x 16 upholstered storage bench", async () => {
  const { BUILTIN, PRESETS } = await loadCore();
  const benches = JSON.parse(JSON.stringify(BUILTIN.map(p => p.items.filter(i => i.kind === "ottoman").map(i => [i.w, i.d].sort((a, b) => b - a)))));
  assert.deepEqual(benches, [[[46, 16]], [[46, 16]], [[46, 16]]]);
  assert.equal(must(PRESETS.find(p => p[7] === "ottoman")).slice(1, 3).join("x"), "46x16");
});

test("the window-facing layout has the wardrobe facing south and nothing blocked", async () => {
  const { BUILTIN, frontDir, isBad, state } = await loadCore();
  const out = JSON.parse((() => {
    const plan = must(BUILTIN.find(p => p.name === "Bed facing the window"));
    state.items = plan.items;
    return JSON.stringify({
      pax: plan.items.filter(i => i.kind === "wardrobe").map(frontDir),
      blocked: plan.items.filter(isBad).map(i => i.name)
    });
  })());
  assert.deepEqual(out, { pax: ["S"], blocked: [] });
});

test("a piece standing where a wardrobe's doors open is blocked", async () => {
  const { isBad, state } = await loadCore();
  const blocked = (rackY: number) => (() => {
    const pax = piece({ id: "w", name: "PAX", kind: "wardrobe", x: 0, y: 0, w: 39.375, d: 22.875, h: 93, z: 0, solid: true, headH: 0, headT: 3, headSide: "S" });
    const rack = piece({ id: "r", name: "Rack", kind: "rack", x: 0, y: rackY, w: 20.125, d: 30, h: 69, z: 0, solid: true, headH: 0, headT: 3, headSide: "S" });
    state.items = [pax, rack];
    return isBad(rack);
  })();
  assert.equal(blocked(22.875), true, "rack against the doors");
  assert.equal(blocked(43), false, "rack past the door sweep");
});

test("wardrobe doors open toward the front, one sweep per door, hinged on the outer edges", async () => {
  const { wardrobeSwings } = await loadCore();
  const doors = JSON.parse(JSON.stringify(wardrobeSwings(piece({ id: "w", name: "PAX", kind: "wardrobe", x: 0, y: 0, w: 40, d: 23, h: 93, z: 0, headH: 0 }))));
  assert.deepEqual(doors.map((d: { hx: number; hy: number; ox: number; oy: number; r: number }) => [d.hx, d.hy, d.ox, d.oy, d.r]), [[0, 23, 0, 43, 20], [40, 23, 40, 43, 20]]);
});

test("a piece against a wall faces into the room", async () => {
  const { frontDir } = await loadCore();
  const face = (it: Partial<Item>) => frontDir(piece(it));
  const base = { z: 0, h: 30, headH: 0 };
  assert.equal(face({ ...base, name: "Dresser", kind: "dresser", x: 0, y: 17, w: 18.875, d: 63 }), "E");
  assert.equal(face({ ...base, name: "Wardrobe", kind: "wardrobe", x: 0, y: 0, w: 39.375, d: 22.875 }), "S");
  assert.equal(face({ ...base, name: "Park print", kind: "art", x: 39, y: 163, w: 18, d: 1 }), "N");
  assert.equal(face({ ...base, name: "Wall hanging", kind: "textile", x: 128, y: 85, w: 1, d: 30 }), "W");
});

test("a piece on the in-push faces away from it", async () => {
  const { frontDir } = await loadCore();
  assert.equal(frontDir(piece({ name: "Summit photos", kind: "art", x: 100, y: 48, w: 24, d: 1, h: 20, z: 50 })), "S");
  assert.equal(frontDir(piece({ name: "Mirror", kind: "mirror", x: 97, y: 10, w: 1, d: 24, h: 60, z: 12 })), "W");
});

test("a bed faces away from its headboard, and a chosen facing wins over the guess", async () => {
  const { frontDir, state } = await loadCore();
  assert.equal(frontDir(must(state.items[0])), "N");
  assert.equal(frontDir(piece({ name: "Dresser", kind: "dresser", x: 0, y: 17, w: 18.875, d: 63, h: 30, z: 0, face: "N" })), "N");
});

test("rotating a piece swaps its footprint and turns its headboard and chosen facing clockwise", async () => {
  const { rotateItem, state } = await loadCore();
  const out = (() => {
    const it = piece({ id: "t", name: "Dresser", kind: "dresser", x: 40, y: 60, w: 36, d: 18, h: 34, z: 0, solid: true, headH: 0, headT: 3, headSide: "S", face: "N" });
    state.items = [it];
    rotateItem(it);
    return JSON.stringify(it);
  })();
  const it = JSON.parse(out);
  assert.deepEqual([it.w, it.d, it.face, it.headSide], [18, 36, "E", "W"]);
});

test("rotating a piece whose facing was guessed turns that facing too", async () => {
  const { frontDir, rotateItem, state } = await loadCore();
  const it = piece({ id: "c", name: "Armchair", kind: "chair", x: 40, y: 60, w: 32, d: 34, h: 32 });
  state.items = [it];
  const next: Record<Wall, Wall> = { N: "E", E: "S", S: "W", W: "N" }, before = frontDir(it);
  rotateItem(it);
  assert.equal(frontDir(it), next[before]);
});

test("no ready-made layout has a blocked piece", async () => {
  const { BUILTIN, isBad, state } = await loadCore();
  const blocked = JSON.parse(JSON.stringify(BUILTIN.flatMap(p => { state.items = p.items; return p.items.filter(isBad).map(i => p.name + ": " + i.name); })));
  assert.deepEqual(blocked, []);
});

test("every piece in every ready-made layout resolves to a compass facing", async () => {
  const { BUILTIN, frontDir } = await loadCore();
  const faces = JSON.parse(JSON.stringify(BUILTIN.flatMap(p => p.items.map(frontDir))));
  assert.ok(faces.length > 30);
  for (const f of faces) assert.match(f, /^[NESW]$/);
});

test("every ready-made layout has Femi's green VILHATTEN wardrobe with his black LACK shoe shelf beside it", async () => {
  const { BUILTIN } = await loadCore();
  const pick = (kind: Kind) => JSON.parse(JSON.stringify(BUILTIN.map(p => p.items.filter(i => i.kind === kind).map(i => [i.name, i.x, i.y, i.w, i.d, i.h, i.color]))));
  const wardrobe = [["VILHATTEN wardrobe, green", 0, 0, 38.625, 22.5, 74.75, "#68705c"]];
  const shelf = [["LACK shoe shelf, black-brown", 38.625, 0, 11.75, 11, 74.75, "#2a2421"]];
  assert.deepEqual(pick("wardrobe"), [wardrobe, wardrobe, wardrobe]);
  assert.deepEqual(pick("shoe"), [shelf, shelf, shelf]);
});

test("the window-facing layout has a nightstand by the head of the bed on its open side", async () => {
  const { BUILTIN, isBad, state } = await loadCore();
  const out = JSON.parse((() => {
    const plan = must(BUILTIN.find(p => p.name === "Bed facing the window"));
    state.items = plan.items;
    const bed = must(plan.items.find(i => i.kind === "bed")), ns = plan.items.filter(i => i.kind === "nightstand");
    return JSON.stringify(ns.map(n => ({
      againstBed: n.y + n.d === bed.y,
      byHead: n.x + n.w === bed.x + bed.w,
      topNearMattress: Math.abs(n.z + n.h - bed.h) <= 3,
      onFloor: n.z === 0,
      blocked: isBad(n)
    })));
  })());
  assert.deepEqual(out, [{ againstBed: true, byHead: true, topNearMattress: true, onFloor: true, blocked: false }]);
});

test("the centred layout has a short chest west of the bed, under the window sill", async () => {
  const { BUILTIN, state } = await loadCore();
  const out = JSON.parse((() => {
    const plan = must(BUILTIN.find(p => p.name === "Centred bed, both sides open"));
    const bed = must(plan.items.find(i => i.kind === "bed")), win = must(state.openings.find(o => o.id === "window"));
    return JSON.stringify(plan.items.filter(i => i.kind === "dresser" && i.x + i.w <= bed.x).map(i => ({
      onWestWall: i.x === 0,
      underWindow: i.y >= win.off && i.y + i.d <= win.off + win.w + 0.01,
      belowSill: i.z + i.h < win.sill
    })));
  })());
  assert.deepEqual(out, [{ onWestWall: true, underWindow: true, belowSill: true }]);
});

// The only lights Femi owns for the bedroom.
const OWN_LIGHTS = ["BÖJA table lamp (yours)", "Helmet lamp (yours)", "Shandells night light (yours)", "VARMBLIXT donut wall lamp (yours)"];

test("every ready-made layout is lit by Femi's own lights alone, and nothing on the ceiling", async () => {
  const { BUILTIN, state } = await loadCore();
  const out = JSON.parse(JSON.stringify(BUILTIN.map(p => {
    const lights = p.items.filter(i => i.kind === "lamp" || i.kind === "sconce");
    return { name: p.name, lights: lights.map(i => i.name).sort(), onCeiling: lights.filter(i => i.z + i.h >= state.room.H - 6).map(i => i.name) };
  })));
  for (const p of out) assert.deepEqual(p, { name: p.name, lights: OWN_LIGHTS, onCeiling: [] });
});

// The lights the layouts had before they held only Femi's own, where the window layout put them.
const OLD_LIGHTS: Partial<Item>[] = [
  { name: "Floor lamp", kind: "lamp", x: 1, y: 151, w: 12, d: 12, h: 64 },
  { name: "Plug-in swing-arm sconce", kind: "sconce", x: 125, y: 99, w: 4, d: 6, h: 12, z: 46 },
  { name: "Mika cactus lamp (yours)", kind: "lamp", x: 116, y: 85, w: 8, d: 8, h: 15, z: 22 },
  { name: "BÖJA table lamp (yours)", kind: "lamp", x: 5.375, y: 55.875, w: 8, d: 8, h: 16, z: 48.375 },
  { name: "PELARBOJ glow lamp (yours)", kind: "lamp", x: 42.25, y: 3, w: 4.5, d: 4.5, h: 4, z: 74.75 }
];
const isLight = (i: Item) => i.kind === "lamp" || i.kind === "sconce";
// A layout as a browser saved it before the change: the plan's pieces with the old lights instead of his own.
const oldSave = (items: Item[]): Item[] => [...items.filter(i => !isLight(i)), ...OLD_LIGHTS.map((l, n) => piece({ ...l, id: "old" + n }))];

test("a layout saved with the old lights opens with Femi's own, every other piece where he left it", async () => {
  const fresh = await loadCore();
  const window = must(fresh.BUILTIN.find(p => p.name === "Bed facing the window"));
  const items = oldSave(window.items);
  const bed = must(items.find(i => i.kind === "bed"));
  bed.x += 5;
  const helmetSpot = must(items.find(i => i.name === "PELARBOJ glow lamp (yours)"));
  helmetSpot.x = 60;
  const saved = { ...fresh.DEFAULT, planId: window.id, items };
  const { state } = await loadCore({ [fresh.KEY]: JSON.stringify(saved) });
  const byName = (list: Item[], name: string) => must(list.find(i => i.name === name), name);
  assert.deepEqual(state.items.filter(isLight).map(i => i.name).sort(), OWN_LIGHTS);
  assert.deepEqual(JSON.parse(JSON.stringify(state.items.filter(i => !isLight(i)))), JSON.parse(JSON.stringify(items.filter(i => !isLight(i)))), "the other pieces, the moved bed included, are untouched");
  assert.deepEqual([byName(state.items, "BÖJA table lamp (yours)").x, byName(state.items, "BÖJA table lamp (yours)").y], [5.375, 55.875], "the BÖJA stays where he put it");
  const helmet = byName(state.items, "Helmet lamp (yours)");
  assert.deepEqual([helmet.x, helmet.y, helmet.z, helmet.lm], [60, 3, 74.75, 200], "the PELARBOJ is the helmet lamp, where he put it");
  for (const name of ["VARMBLIXT donut wall lamp (yours)", "Shandells night light (yours)"]) {
    const [got, want] = [byName(state.items, name), byName(window.items, name)];
    assert.deepEqual([got.x, got.y, got.z, got.lm], [want.x, want.y, want.z, want.lm], name + " comes in where the window layout has it");
  }
  assert.equal(new Set(state.items.map(i => i.id)).size, state.items.length, "every piece keeps its own id");
});

test("a saved plan with the old lights opens with Femi's own, placed as the layout it was made from has them", async () => {
  const fresh = await loadCore();
  const corner = must(fresh.BUILTIN.find(p => p.name === "Corner bed, maximum storage"));
  const plan = { id: "imine", name: "Mine", items: oldSave(corner.items) };
  const { plans } = await loadCore({ [fresh.PLANS_KEY]: JSON.stringify([plan]) });
  const items = must(plans[0]).items;
  assert.deepEqual(items.filter(isLight).map(i => i.name).sort(), OWN_LIGHTS);
  const ring = must(items.find(i => i.name === "VARMBLIXT donut wall lamp (yours)"));
  assert.deepEqual([ring.x, ring.y], [98, 48], "the ring hangs where the corner layout has it");
});

test("a floor lamp added from the presets after the change stays", async () => {
  const fresh = await loadCore();
  const window = must(fresh.BUILTIN.find(p => p.name === "Bed facing the window"));
  const items = [...window.items, piece({ id: "inew", name: "Floor lamp", kind: "lamp", x: 60, y: 120, h: 64 })];
  const { state } = await loadCore({ [fresh.KEY]: JSON.stringify({ ...fresh.DEFAULT, planId: window.id, items }) });
  assert.deepEqual(state.items.map(i => i.name), items.map(i => i.name));
});

test("the BÖJA is the reading light: it stands at the head of an open side of the bed, on the piece beside it", async () => {
  const { BUILTIN, clearances, kindOf, state } = await loadCore();
  const out = JSON.parse(JSON.stringify(BUILTIN.map(p => {
    state.items = p.items;
    const bed = must(p.items.find(i => i.kind === "bed")), c = clearances(bed), flush = state.room.flush;
    const head = bed.headSide, along = head === "N" || head === "S";
    const headLine = ({ N: bed.y, S: bed.y + bed.d, W: bed.x, E: bed.x + bed.w } satisfies Record<Wall, number>)[head];
    const sides: [Wall, number][] = along ? [["W", bed.x], ["E", bed.x + bed.w]] : [["N", bed.y], ["S", bed.y + bed.d]];
    const boja = must(p.items.find(i => /BÖJA/.test(i.name))), cx = boja.x + boja.w / 2, cy = boja.y + boja.d / 2;
    const atHead = sides.filter(([s]) => c[s] > flush).some(([, edge]) => {
      const [qx, qy]: [number, number] = along ? [edge, headLine] : [headLine, edge];
      return Math.hypot(cx - qx, cy - qy) <= 20;
    });
    const under = p.items.find(i => i !== boja && Math.abs(i.z + i.h - boja.z) < 0.01 && cx > i.x && cx < i.x + i.w && cy > i.y && cy < i.y + i.d);
    return { name: p.name, atHead, restsOn: under ? kindOf(under) : null };
  })));
  assert.deepEqual(out, [
    { name: "Bed facing the window", atHead: true, restsOn: "nightstand" },
    { name: "Corner bed, maximum storage", atHead: true, restsOn: "dresser" },
    { name: "Centred bed, both sides open", atHead: true, restsOn: "nightstand" }
  ]);
});

test("the VARMBLIXT ring hangs on a wall a bit high, over the foot end of the bed", async () => {
  const { BUILTIN, clearances, OPPOSITE, state } = await loadCore();
  const out = JSON.parse(JSON.stringify(BUILTIN.map(p => {
    state.items = p.items;
    const bed = must(p.items.find(i => i.kind === "bed")), ring = must(p.items.find(i => /VARMBLIXT/.test(i.name)));
    const c = clearances(ring), onWall = Math.min(c.N, c.S, c.E, c.W) <= state.room.flush;
    // The foot edge of the bed in plan, and how far the ring's centre is from it.
    const foot = OPPOSITE[bed.headSide], fx = foot === "W" ? bed.x : foot === "E" ? bed.x + bed.w : null, fy = foot === "N" ? bed.y : foot === "S" ? bed.y + bed.d : null;
    const [x0, x1] = fx === null ? [bed.x, bed.x + bed.w] : [fx, fx], [y0, y1] = fy === null ? [bed.y, bed.y + bed.d] : [fy, fy];
    const cx = ring.x + ring.w / 2, cy = ring.y + ring.d / 2;
    const near = Math.hypot(cx - Math.min(Math.max(cx, x0), x1), cy - Math.min(Math.max(cy, y0), y1)) <= 30;
    return { name: p.name, kind: ring.kind, size: [ring.w, ring.d].sort((a, b) => b - a).concat(ring.h), onWall, overFoot: near, high: ring.z + ring.h / 2 >= 60 && ring.z + ring.h <= state.room.H };
  })));
  for (const p of out) assert.deepEqual(p, { name: p.name, kind: "sconce", size: [12, 4, 12], onWall: true, overFoot: true, high: true });
});

test("a swing-arm sconce's bulb reaches out from the wall; a ring lamp or night light glows from its own body", async () => {
  const { lightSources, state } = await loadCore();
  const wall = { kind: "sconce" as Kind, x: 0, y: 60, w: 4, d: 12, h: 12, z: 50 };
  state.items = [piece({ ...wall, name: "Plug-in swing-arm sconce" }), piece({ ...wall, name: "VARMBLIXT donut wall lamp (yours)", lm: 85 }), piece({ ...wall, name: "Shandells night light (yours)", w: 3, d: 5, h: 2.5, z: 12, lm: 20 })];
  const at = JSON.parse(JSON.stringify(lightSources(state.items).map(l => [l.x, l.z])));
  assert.deepEqual(at, [[6, 50 + 12 * 0.7], [2, 56], [1.5, 13.25]]);
});

test("a plug-in night light sits on the wall under the window, 12 to 18 in up", async () => {
  const { BUILTIN, clearances, state } = await loadCore();
  const win = must(state.openings.find(o => o.kind === "window"));
  const out = JSON.parse(JSON.stringify(BUILTIN.map(p => {
    state.items = p.items;
    const nl = must(p.items.find(i => /night light/.test(i.name))), c = clearances(nl);
    const [a0, a1] = win.wall === "N" || win.wall === "S" ? [nl.x, nl.x + nl.w] : [nl.y, nl.y + nl.d];
    return { name: p.name, kind: nl.kind, onWindowWall: c[win.wall] <= state.room.flush, underWindow: a0 >= win.off && a1 <= win.off + win.w, height: nl.z >= 12 && nl.z + nl.h <= 18 };
  })));
  for (const p of out) assert.deepEqual(p, { name: p.name, kind: "sconce", onWindowWall: true, underWindow: true, height: true });
});

test("a plug-in sconce is a thin wall piece that both views draw", async () => {
  const { BUILTIN, clearances, kindOf, KINDS, state } = await loadCore();
  assert.equal(KINDS.sconce, "Wall sconce");
  assert.equal(kindOf({ name: "Plug-in swing-arm sconce" }), "sconce");
  const sconces = JSON.parse(JSON.stringify(BUILTIN.flatMap(p => { state.items = p.items; return p.items.filter(i => i.kind === "sconce").map(i => {
    const c = clearances(i); return { thin: Math.min(i.w, i.d) <= 4, onWall: Math.min(c.N, c.S, c.E, c.W) <= state.room.flush, raised: i.z > 0 }; }); })));
  assert.ok(sconces.length > 0, "some layout uses a sconce");
  for (const s of sconces) assert.deepEqual(s, { thin: true, onWall: true, raised: true });
  assert.match(read("index.html"), /^\s+sconce\(g,/m, "the 3D view has a sconce model");
  assert.match(read("plan.html"), /k === "sconce"/, "the 2D plan draws sconces");
});

test("the 3D view can switch the room to lamplight", () => {
  assert.match(read("index.html"), /data-toggle="lamps"/);
});

test("a lamp lights a point by the inverse-square and cosine laws", async () => {
  const { directLux } = await loadCore();
  const out = JSON.parse((() => {
    const src = { x: 0, y: 0, z: 39.3701, lm: 1000, down: 1 };
    return JSON.stringify([directLux(src, 0, 0, 0, []), directLux(src, 39.3701, 0, 0, []), directLux(src, 0, 0, 50, [])]);
  })());
  const I = 0.85 * 1000 / (2 * Math.PI);
  assert.ok(Math.abs(out[0] - I) < 0.5, "straight below, 1 m away: " + out[0]);
  assert.ok(Math.abs(out[1] - I * Math.SQRT1_2 / 2) < 0.5, "1 m below and 1 m across: " + out[1]);
  assert.equal(out[2], 0, "a plane above the lamp gets no direct light");
});

test("a solid piece between a lamp and a point shades it", async () => {
  const { directLux } = await loadCore();
  const lux = JSON.parse(JSON.stringify(directLux({ x: 0, y: 0, z: 60, lm: 1000, down: 0.5 }, 40, 0, 0, [{ x: 15, y: -5, w: 10, d: 10, z: 0, h: 50 }])));
  assert.equal(lux, 0);
});

test("the light map reports each layout's reading spots, average and darkest tenth", async () => {
  const { BUILTIN, lightReport } = await loadCore();
  const out = JSON.parse(JSON.stringify(BUILTIN.map(p => { const r = lightReport(p.items); return { spots: r.reading.length, avg: r.avg > 0, p10: r.p10 >= 0, cells: r.map.vals.length > 0 }; })));
  assert.deepEqual(out, [{ spots: 1, avg: true, p10: true, cells: true }, { spots: 1, avg: true, p10: true, cells: true }, { spots: 2, avg: true, p10: true, cells: true }]);
});

test("the 2D plan can overlay the lamps-only light map", () => {
  const html = read("plan.html");
  assert.match(html, /id="lightBtn"/);
  assert.match(html, /lightReport\(state\.items\)/);
});

test("the 2D plan colours the light map from the core, and the 3D view has no light map", async () => {
  const { luxColor } = await loadCore();
  assert.equal(luxColor(10), "#1f2a44");
  assert.equal(luxColor(1000), "#fff6d6");
  assert.doesNotMatch(read("plan.html"), /function luxColor/, "the 2D plan uses the shared colours");
  assert.doesNotMatch(read("index.html"), /data-toggle="lightmap"|lightReport\(/);
});

test("a white bulb's colour temperature turns into the right RGB", async () => {
  const { kelvinRGB } = await loadCore();
  const near = (got: number[], want: number[]) => got.every((v, i) => Math.abs(v - (want[i] ?? NaN)) <= 3);
  const warm = JSON.parse(JSON.stringify(kelvinRGB(2700))), cool = JSON.parse(JSON.stringify(kelvinRGB(6500)));
  assert.ok(near(warm, [255, 167, 87]), "2700K: " + warm);
  assert.ok(near(cool, [255, 254, 250]), "6500K: " + cool);
});

test("lamps-only mode lets the bulbs be any white temperature or any colour", () => {
  const html = read("index.html");
  assert.match(html, /id="kelvin"[^>]*min="2500"[^>]*max="6500"/);
  assert.match(html, /id="bulbColor"[^>]*type="color"|type="color"[^>]*id="bulbColor"/);
});

test("the BÖJA takes Femi's 1100 lm Tapo L535E and the VARMBLIXT is IKEA's 85 lm LED", async () => {
  const { BUILTIN, lightSpec } = await loadCore();
  const lm = JSON.parse(JSON.stringify(BUILTIN.map(p => Object.fromEntries(p.items.filter(i => /BÖJA|VARMBLIXT/.test(i.name)).map(i => [i.name, lightSpec(i).lm])))));
  for (const l of lm) assert.deepEqual(l, { "BÖJA table lamp (yours)": 1100, "VARMBLIXT donut wall lamp (yours)": 85 });
});

const LINK_SLUGS = { window: "Bed facing the window", corner: "Corner bed, maximum storage", centred: "Centred bed, both sides open" };

test("each ready-made layout has a link slug that opens it", async () => {
  const { BUILTIN, linkedPlan, linkOf } = await loadCore();
  for (const [slug, name] of Object.entries(LINK_SLUGS)) {
    assert.equal(linkedPlan(`?layout=${slug}`)?.name, name, slug);
    assert.equal(linkOf(must(BUILTIN.find(p => p.name === name))), "/" + slug + "/");
  }
  assert.equal(linkedPlan("?layout=nope"), null);
  assert.equal(linkedPlan(""), null);
});

// Width and height from a PNG's IHDR chunk.
const pngSize = (buf: Buffer) => [buf.readUInt32BE(16), buf.readUInt32BE(20)];

test("each layout link has its own preview card and image, and sends people to that layout", () => {
  for (const [slug, name] of Object.entries(LINK_SLUGS)) {
    const html = read(slug + "/index.html");
    assert.match(html, new RegExp(`<meta property="og:title" content="[^"]*${name}`), slug + " title");
    assert.match(html, /<meta property="og:description" content="[^"]{20,}">/, slug + " description");
    assert.match(html, new RegExp(`<meta property="og:image" content="https://bedroom\\.davidteju\\.dev/og/${slug}\\.png">`), slug + " image");
    assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
    assert.match(html, new RegExp(`location\\.replace\\("/\\?layout=${slug}"\\)`), slug + " redirect");
    assert.deepEqual(pngSize(fs.readFileSync(new URL(`og/${slug}.png`, dir))), [1200, 630], slug + " image size");
  }
  assert.match(read("index.html"), /<meta property="og:image" content="https:\/\/bedroom\.davidteju\.dev\/og\/window\.png">/);
});

test("the 3D toolbar has a view picker, a show menu and a simulate-lights switch", () => {
  const html = read("index.html");
  const views = [...found(html.match(/<select id="viewSel"[^>]*>([\s\S]*?)<\/select>/), 1).matchAll(/<option value="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(views, ["3d", "top", "N", "E", "S", "W", "inside"]);
  assert.doesNotMatch(html, /data-view=/);
  const menu = found(html.match(/<details id="showMenu"[\s\S]*?<\/details>/));
  assert.deepEqual([...menu.matchAll(/data-toggle="(\w+)"/g)].map(m => m[1]), ["grid", "swings", "names"]);
  assert.match(html, /<button data-toggle="lamps"><i class="glow"><\/i>Simulate lights<\/button>/);
  assert.doesNotMatch(html, /Lamps only/);
});

test("the simulate-lights switch keeps its bulb controls beside it without stretching the toolbar", () => {
  const html = read("index.html");
  // A flex row stretches every item to the tallest one unless told otherwise.
  assert.match(html, /\.bar \{[^}]*align-items: center/);
  const group = found(html.match(/<span class="lights">[\s\S]*?<\/span><\/span>/));
  assert.match(group, /data-toggle="lamps"/);
  assert.match(group, /id="bulbCtl"/);
  assert.deepEqual([...group.matchAll(/data-bulb-mode="(\w+)"/g)].map(m => m[1]), ["white", "colour"]);
});

test("each plan row stacks its note under the name and ends in a same-size copy-link icon", () => {
  const core = read("core.ts"), css = read("core.css");
  assert.match(core, /<span class="pl"><span>\$\{esc\(p\.name\)\}<\/span><small>\$\{note\}<\/small><\/span>/);
  assert.match(core, /<button class="link" data-copy="[^"]*" title="Copy a link that opens this layout" aria-label="Copy link"><svg/);
  // a click lands on the icon inside the button, so the handler must look up from the target
  assert.match(core, /\.closest(<\w+>)?\("\[data-copy\]"\)/);
  assert.match(css, /ul\.plans \.link \{[^}]*width: 28px/);
});

test("every sidebar section but Selected collapses, and the room section starts collapsed", async () => {
  const { SIDEBAR } = await loadCore();
  const side = SIDEBAR;
  assert.deepEqual([...side.matchAll(/<div class="card"[^>]*>/g)].map(m => m[0]), ['<div class="card" id="selCard">']);
  const sections = [...side.matchAll(/<details class="card" data-section="(\w+)"( open)?>\s*<summary>/g)].map(m => [m[1], !!m[2]]);
  assert.deepEqual(sections, [["furniture", true], ["plans", true], ["room", false], ["save", true], ["keys", true]]);
  assert.doesNotMatch(side, /<h2>/);
});

test("the snowboard, its boots, a ladder shelf and a bean bag are pieces both views draw", async () => {
  const { kindOf, KINDS, PRESETS } = await loadCore();
  const kinds = { board: "Snowboard wall rack", boots: "Snowboard boots on a tray", ladder: "Ladder shelf", beanbag: "Bean bag" };
  for (const [kind, name] of Object.entries(kinds)) {
    assert.ok(KINDS[kind as Kind], kind + " is a kind");
    assert.equal(PRESETS.filter(p => p[7] === kind).map(p => p[0]).join(), name, kind + " has a preset");
    assert.equal(kindOf({ name }), kind, name + " is recognised by name");
    assert.match(read("index.html"), new RegExp(`^\\s+${kind}\\(g,`, "m"), "the 3D view has a " + kind + " model");
    assert.match(read("plan.html"), new RegExp(`k === "${kind}"`), "the 2D plan draws " + kind);
  }
});

test("every ready-made layout hangs the snowboard upright on a wall over its boots", async () => {
  const { BUILTIN, clearances, overlap, state } = await loadCore();
  const out = JSON.parse(JSON.stringify(BUILTIN.map(p => {
    state.items = p.items;
    const board = p.items.filter(i => i.kind === "board"), boots = p.items.filter(i => i.kind === "boots");
    if (board.length !== 1 || boots.length !== 1) return { name: p.name, board: board.length, boots: boots.length };
    const b = must(board[0]), t = must(boots[0]), c = clearances(b);
    return { name: p.name, onWall: Math.min(c.N, c.S, c.E, c.W) <= state.room.flush, upright: b.h > 4 * Math.max(b.w, b.d),
      clearsBoots: b.z >= t.z + t.h, over: overlap(b, t), bootsOnFloor: t.z === 0 };
  })));
  for (const p of out) assert.deepEqual(p, { name: p.name, onWall: true, upright: true, clearsBoots: true, over: true, bootsOnFloor: true });
});

test("the window layout has a ladder shelf on the in-push instead of an open clothes rack", async () => {
  const { BUILTIN, frontDir, state } = await loadCore();
  const out = JSON.parse((() => {
    const plan = must(BUILTIN.find(p => p.name === "Bed facing the window"));
    state.items = plan.items;
    return JSON.stringify({
      racks: plan.items.filter(i => i.kind === "rack").length,
      ladder: plan.items.filter(i => i.kind === "ladder").map(i => [i.x, i.y, i.w, i.d, i.h, frontDir(i)]),
      mentionsRack: /RIGGA|rack/.test(plan.why ?? "")
    });
  })());
  assert.deepEqual(out, { racks: 0, ladder: [[101, 48, 24, 16, 72, "S"]], mentionsRack: false });
});

test("the bean bag is one sagging fabric sack, not stacked spheres", () => {
  const html = read("index.html");
  const model = found(html.match(/^\s+beanbag\(g,[\s\S]*?^\s{2}\},$/m));
  assert.match(model, /sackGeometry\(/, "built from one deformed sack");
  assert.match(model, /fabricMat\(/, "covered in a woven fabric");
  assert.doesNotMatch(model, /SphereGeometry/);
  assert.match(html, /function sackGeometry\(/);
});

test("Print waits for the page to get ready before opening the browser's print dialog", async () => {
  const { hooks } = await loadCore();
  assert.equal(typeof hooks.onPrint, "function", "pages can hook printing");
  assert.match(read("core.ts"), /\$\("#print"\)\.addEventListener\("click", async \(\) => \{ await hooks\.onPrint\(\); window\.print\(\); \}\)/);
});

test("the 3D view prints a still picture, since the canvas keeps its screen size and is not redrawn for paper", () => {
  const html = read("index.html");
  assert.match(html, /hooks\.onPrint = takePrintShot/);
  const shot = found(html.match(/async function takePrintShot\(\) \{[\s\S]*?\n\}/));
  assert.match(shot, /renderer\.render\(scene, camera\)/, "draws a fresh frame first");
  assert.match(shot, /toDataURL\(/);
  assert.match(shot, /\.decode\(\)/, "waits for the picture before printing");
  assert.match(html, /addEventListener\("beforeprint"/, "Ctrl/Cmd+P gets the picture too");
  assert.match(html, /addEventListener\("afterprint"/);
  const print = found(html.match(/@media print \{[^\n]*\}/));
  assert.match(print, /#stage canvas, #labels \{ display: none !important; \}/);
  assert.match(print, /#printShot \{ display: block;/);
  assert.match(html, /#printShot \{ display: none; \}/);
});

test("round and soft pieces and rugs can turn to any angle; hard furniture cannot", async () => {
  const { canTurn, keys, KINDS } = await loadCore();
  const turnable = JSON.parse(JSON.stringify(keys(KINDS).filter(k => canTurn({ kind: k }))));
  assert.deepEqual(turnable.sort(), ["beanbag", "lamp", "plant", "rug"]);
});

test("a turned piece takes up the wall-aligned box that holds it, centred where it was", async () => {
  const { footprint } = await loadCore();
  const fp = (it: Partial<Item>) => JSON.parse(JSON.stringify(footprint(piece(it))));
  const round = (v: number) => Math.round(v * 100) / 100;
  const box = (f: { x: number; y: number; w: number; d: number }) => [f.x, f.y, f.w, f.d].map(round);
  const bag: Partial<Item> = { name: "Bean bag", kind: "beanbag", x: 40, y: 50, w: 36, d: 34, h: 26, z: 0 };
  assert.deepEqual(box(fp(bag)), [40, 50, 36, 34], "no turn, no change");
  // an oval 36 x 34 turned 45 degrees spans sqrt((18^2 + 17^2) / 2) * 2 each way
  const half = Math.sqrt((18 ** 2 + 17 ** 2) / 2);
  assert.deepEqual(box(fp({ ...bag, turn: 45 })), [58 - half, 67 - half, 2 * half, 2 * half].map(round));
  // a rectangle's corners stick out: 96 x 60 at 30 degrees
  const rug: Partial<Item> = { name: "Rug", kind: "rug", x: 0, y: 0, w: 96, d: 60, h: 0.5, z: 0, turn: 30 };
  const rw = 96 * Math.cos(Math.PI / 6) + 60 * 0.5, rd = 96 * 0.5 + 60 * Math.cos(Math.PI / 6);
  assert.deepEqual(box(fp(rug)), [48 - rw / 2, 30 - rd / 2, rw, rd].map(round));
  assert.deepEqual(box(fp({ name: "Dresser", kind: "dresser", x: 0, y: 0, w: 36, d: 18, h: 34, z: 0, turn: 30 })), [0, 0, 36, 18], "a dresser ignores turn");
});

test("the rules use a turned piece's real footprint", async () => {
  const { clearances, isBad, outside, state } = await loadCore();
  const out = JSON.parse((() => {
    const rug = piece({ id: "r", name: "Rug", kind: "rug", x: 0, y: 60, w: 96, d: 60, h: 0.5, z: 0, solid: false, headH: 0, headT: 3, headSide: "S" });
    const plant = piece({ id: "c", name: "Plant", kind: "plant", x: 0, y: 130, w: 30, d: 10, h: 40, z: 0, solid: true, headH: 0, headT: 3, headSide: "S" });
    const box = piece({ id: "b", name: "Box", kind: "other", x: 26, y: 120, w: 20, d: 20, h: 20, z: 0, solid: true, headH: 0, headT: 3, headSide: "S" });
    state.items = [rug, plant, box];
    const flat = { rugOut: outside(rug), plantHits: isBad(plant) };
    rug.turn = 40; plant.turn = 90;
    return JSON.stringify({ flat, turned: { rugOut: outside(rug), plantHits: isBad(plant), plantW: clearances(plant).W } });
  })());
  // turned 90, the 30 x 10 plant is 10 wide and 30 deep about the same centre, clear of the box
  assert.deepEqual(out, { flat: { rugOut: false, plantHits: true }, turned: { rugOut: true, plantHits: false, plantW: 10 } });
});

test("the Selected panel offers a turn angle only for pieces that can turn, and both views draw it", () => {
  const core = read("core.ts");
  assert.match(core, /canTurn\(it\) \? `<div class="row two">\$\{num\("Turn \(degrees clockwise\)", "turn", it\.turn \|\| 0/);
  assert.match(core, /Shift\+R turns 15°/);
  assert.match(read("index.html"), /b\.group\.rotation\.y = FACE_TURN\[face\] - turnOf\(it\) \* Math\.PI \/ 180/);
  assert.match(read("plan.html"), /rotate\(\$\{turnOf\(it\)\} \$\{cx\} \$\{cy\}\)/);
});

test("the window layout uses Femi's own wood nightstand with the rattan drawer", async () => {
  const { BUILTIN } = await loadCore();
  const ns = JSON.parse(JSON.stringify(must(BUILTIN.find(p => p.name === "Bed facing the window")).items.filter(i => i.kind === "nightstand").map(i => [i.name, i.w, i.d, i.h, i.color])));
  assert.deepEqual(ns, [["Your nightstand, rattan drawer", 17, 17, 22, "#8b4a24"]]);
});

test("the bed's colour is the sage comforter, and BÖJA is IKEA's 8 in by 16 in egg", async () => {
  const { BUILTIN, KIND_COLOR } = await loadCore();
  assert.equal(KIND_COLOR.bed, "#a9ae95");
  const boja = JSON.parse(JSON.stringify(BUILTIN.map(p => p.items.filter(i => /BÖJA/.test(i.name)).map(i => [i.w, i.d, i.h]))));
  assert.deepEqual(boja, [[[8, 8, 16]], [[8, 8, 16]], [[8, 8, 16]]]);
});

test("the 3D view models the real pieces: painted wardrobe, LACK shelf, upholstered bed, quilted comforter, rattan drawer, woven egg lamp", () => {
  const html = read("index.html");
  const model = (name: string) => found(html.match(new RegExp(`^\\s{2}${name}\\(g, (\\{|x\\))[\\s\\S]*?^\\s{2}\\},?$`, "m")));
  assert.match(model("wardrobe"), /vilhatten/, "a VILHATTEN: full door, short door over two drawers, white knobs");
  assert.match(model("shoe"), /lack/, "a LACK: back and side panel with cantilevered shelves");
  assert.match(model("bed"), /headboardMat\(/, "channel-tufted grey headboard");
  assert.match(model("bed"), /quiltMat\(/, "pinch-quilted comforter");
  assert.match(model("bed"), /BED_FABRIC/, "upholstered frame, not wood");
  assert.match(model("nightstand"), /rattanMat\(/);
  assert.match(model("lamp"), /böja/, "a woven bamboo egg");
});

test("the room wears the Clay and indigo palette: cream walls stay, accents go on textiles and furniture", async () => {
  const { BUILTIN, KIND_COLOR, THEME } = await loadCore();
  assert.deepEqual(JSON.parse(JSON.stringify(THEME)),
    { name: "Clay and indigo", walls: "#eadfcc", floor: "#9a5530", sheets: "#ddd3c1", throw: "#b5653f", accent: "#2f4a7a",
      wardrobePaint: "Behr Laurel Garland N390-6", chestPaint: "Behr Cypress Vine N390-7" });
  assert.deepEqual(JSON.parse(JSON.stringify([KIND_COLOR.rug, KIND_COLOR.dresser, KIND_COLOR.beanbag, KIND_COLOR.wardrobe])), ["#c8b48a", "#565d49", "#b5653f", "#68705c"]);
  const out = JSON.parse(JSON.stringify(BUILTIN.map(p => ({
    rugs: p.items.filter(i => i.kind === "rug").every(i => /jute/i.test(i.name) && i.color === KIND_COLOR.rug),
    dressers: p.items.filter(i => i.kind === "dresser").every(i => /painted olive/.test(i.name) && i.color === KIND_COLOR.dresser)
  }))));
  for (const p of out) assert.deepEqual(p, { rugs: true, dressers: true });
});

test("the 3D bed wears linen sheets and pillows, sage shams, an indigo pillow and a terracotta throw", () => {
  const html = read("index.html");
  const bed = found(html.match(/^\s{2}bed\(g, \{[\s\S]*?^\s{2}\},$/m));
  for (const part of ["THEME.sheets", "THEME.throw", "THEME.accent"]) assert.ok(bed.includes(part), "bed uses " + part);
  assert.match(bed, /shams/);
  assert.match(html, /WALL = M\(THEME\.walls/);
  assert.match(html, /function chest\([^)]*\)[\s\S]*?\/painted\//, "painted chests are matte, not wood-grained");
});

test("a pillow is stuffed: thin at the seam, full in the middle, ears at the corners, a dent where a head goes", () => {
  const o = { w: 26, len: 20, t: 6, seed: 1 };
  const [, top] = pillowPoint(0, 0, 1, o), [, bottom] = pillowPoint(0, 0, -1, o);
  assert.ok(top - bottom > 5 && top - bottom < 6.5, "about the stuffed thickness in the middle");
  for (const [u, v] of [[1, 0], [-1, 0.3], [0.2, 1], [0.5, -1]] as [number, number][]) {
    const a = pillowPoint(u, v, 1, o), b = pillowPoint(u, v, -1, o);
    assert.ok(Math.abs(a[1] - b[1]) < 1e-9 && a[0] === b[0] && a[2] === b[2], `top and bottom meet at the seam (${u}, ${v})`);
  }
  assert.ok(pillowPoint(1, 0, 1, o)[0] < pillowPoint(1, 1, 1, o)[0] - 0.4, "the stuffing pulls the middle of each edge in, leaving ears");
  assert.ok(pillowPoint(0, 1, 1, o)[2] < pillowPoint(1, 1, 1, o)[2] - 0.3);
  const dented = pillowPoint(0, 0.1, 1, { ...o, dent: 1 })[1], plain = pillowPoint(0, 0.1, 1, o)[1];
  assert.ok(dented < plain - 0.8, "a slept-on pillow sinks in the middle");
  assert.ok(pillowPoint(0, 0, -1, o)[1] > -o.t / 2, "the underside settles flatter than the top");
});

test("the throw lies on the bed, rolls over the edges and hangs outside the frame without passing through it", () => {
  const bed = { x0: -31, x1: 31, z1: 40, top: 25, r: 2, floor: 0, seed: 3, folds: 1 };
  assert.deepEqual(Array.from(drapePoint(0, 20, bed), v => +v.toFixed(6)), [0, 25, 20], "flat on top in the middle");
  // signed distance to the bed: a box with its top edges and corners rounded to r, negative inside
  const into = ([x, y, z]: Point) => {
    const qx = Math.max(bed.x0 + bed.r - x, x - (bed.x1 - bed.r)), qy = y - (bed.top - bed.r), qz = z - (bed.z1 - bed.r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - bed.r;
  };
  for (let px = -50; px <= 50; px += 0.5) for (let pz = 10; pz <= 55; pz += 0.5) {
    const p = drapePoint(px, pz, bed);
    assert.ok(p[1] <= 25 + 1e-9 && p[1] >= 0, "never above the top or below the floor");
    assert.ok(into(p) > -1e-6, `stays outside the bed at (${px}, ${pz}) -> (${p.join(", ")})`);
  }
  const hang = drapePoint(45, 20, bed);
  assert.ok(hang[0] >= 31 && hang[1] < 25 - 10, "a long side hangs down past the rail");
  const corner = drapePoint(45, 52, bed), sideOnly = drapePoint(45, 38, bed);
  assert.ok(corner[1] < sideOnly[1], "the corner hangs lowest, as cloth does over a corner");
  const a = drapePoint(40, 20, bed), b = drapePoint(40, 20.2, bed);
  assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1, "no tears: nearby cloth stays nearby");
});

test("the 3D bed builds its pillows and throw from shaped cloth, not boxes", () => {
  const html = read("index.html");
  const bed = found(html.match(/^\s{2}bed\(g, \{[\s\S]*?^\s{2}\},$/m));
  assert.match(bed, /pillow\(g,[\s\S]*pillow\(g,[\s\S]*pillow\(g,/, "sleeping pillows, shams and the accent pillow are pillows");
  assert.match(bed, /throwBlanket\(g,/);
  assert.doesNotMatch(bed, /THEME\.throw\)[^;]*;\s*bxm|cloth, 0\.4\)/, "no box slabs for the throw");
  assert.match(html, /function throwBlanket\([\s\S]*?fringe/, "the throw ends in a fringe");
  assert.match(html, /const knitMat/, "the throw is a chunky knit");
});

test("the throw only hangs where there is room: never into a wall, a lamp or anything else beside the foot of the bed", async () => {
  const { BUILTIN, frontDir, state, throwRoom } = await loadCore();
  const room = (name: string) => JSON.parse((() => {
    state.items = structuredClone(must(BUILTIN.find(p => p.name === name)).items);
    return JSON.stringify(throwRoom(must(state.items.find(i => i.kind === "bed"))));
  })());
  // corner: the bed faces N with its east side on the east wall, which is the model's left
  assert.equal(room("Corner bed, maximum storage").left, 0);
  // window: the bed faces W with its south side on the south wall, which is the model's right
  const win = room("Bed facing the window");
  assert.equal(win.right, 0);
  assert.ok(win.foot > 6, "the bench at the foot sits below the throw's hem, so the foot is clear: " + win.foot);
  assert.equal(win.shelf, 18, "and the throw rests on the bench's 18 in top");
  assert.equal(room("Centred bed, both sides open").shelf, 18);
  const centred = room("Centred bed, both sides open");
  assert.ok(centred.left > 6 && centred.right > 6, "the centred bed has both sides open");
  // a tall piece pushed against the foot end of one side takes that side's room away
  const blocked = JSON.parse((() => {
    const bed = must(state.items.find(i => i.kind === "bed"));
    state.items.push(piece({ id: "probe", name: "probe", kind: "other", x: bed.x + bed.w + 2, y: bed.y + 4, w: 10, d: 10, h: 60, z: 0, solid: true, headH: 0 }));
    const out = throwRoom(bed);
    state.items.pop();
    return JSON.stringify(out);
  })());
  const side = must(({ N: "left", S: "right" } as Partial<Record<Wall, string>>)[frontDir(must(state.items.find(i => i.kind === "bed")))]);
  assert.equal(blocked[side], 2);
});

test("cloth past the foot of the bed rests on a bench there instead of passing through it, without tearing", () => {
  const bed = { x0: -31, x1: 31, z1: 40, top: 25, r: 2, floor: 0, seed: 3, folds: 1, rest: 18 };
  let prev = null;
  for (let px = 20; px <= 50; px += 0.25) {
    for (let pz = 30; pz <= 52; pz += 0.25) {
      const p = drapePoint(px, pz, bed);
      if (p[2] > bed.z1 + 0.01) assert.ok(p[1] >= 18 - 1e-6, `rests on the bench past the foot at (${px}, ${pz}) -> ${p[1]}`);
    }
  }
  for (let t = 0; t <= 1; t += 0.002) { // walk round the corner: neighbouring cloth stays together
    const p = drapePoint(31 - 2 + 18 * Math.cos(t * Math.PI / 2), 40 - 2 + 18 * Math.sin(t * Math.PI / 2), bed);
    if (prev) assert.ok(Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]) < 0.5, `no tear at t=${t.toFixed(3)}`);
    prev = p;
  }
  const side = drapePoint(48, 20, bed), free = drapePoint(48, 20, { ...bed, rest: undefined });
  assert.deepEqual(Array.from(side), Array.from(free), "the long sides still hang free");
});

test("Femi's own photographs hang in the ready-made layouts, every pick at least once", async () => {
  const { BUILTIN, PRINTS } = await loadCore();
  const prints: Record<string, Print> = JSON.parse(JSON.stringify(PRINTS));
  assert.equal(Object.keys(prints).length, 19, "13 from round one, 6 from round two");
  for (const [key, p] of Object.entries(prints)) {
    assert.match(p.file, /^prints\/[a-z0-9-]+\.jpg$/, key);
    assert.ok(fs.existsSync(new URL(p.file, dir)), key + " has its picture");
    assert.ok(p.title && p.place && /^\d{4}-\d{2}$/.test(p.taken) && p.w > 0 && p.h > 0, key + " is described");
  }
  const art: Item[] = JSON.parse(JSON.stringify(BUILTIN.flatMap(p => p.items.filter(i => i.kind === "art"))));
  const used = new Set(art.flatMap(i => i.photos || []));
  assert.deepEqual([...used].sort(), Object.keys(prints).sort(), "every pick hangs somewhere");
  assert.deepEqual([...new Set(art.filter(i => !(i.photos || []).length).map(i => i.name))], ["Framed topo map"], "no made-up pictures left");
  for (const i of art) for (const k of i.photos || []) assert.ok(prints[k], i.name + " names a known print");
});

test("the print files carry no location or camera details", () => {
  for (const f of fs.readdirSync(new URL("prints/", dir))) {
    const bytes = fs.readFileSync(new URL("prints/" + f, dir));
    assert.equal(bytes.indexOf(Buffer.from("Exif\0\0")), -1, f + " has no EXIF block");
    assert.ok(bytes.length < 600_000, f + " is web-sized");
  }
});

test("both views show the photo in a frame, and the Selected panel can swap it", () => {
  const html = read("index.html"), plan = read("plan.html"), core = read("core.ts");
  assert.match(found(html.match(/^\s{2}art\(g, \{[\s\S]*?^\s{2}\},$/m)), /photoMat\(/, "3D frames use the photo as their picture");
  assert.match(plan, /<image [^>]*href="\$\{PRINTS\[/, "the wall views draw the photo");
  assert.match(core, /data-k="photo"/, "a photo picker for art pieces");
});

test("in 3D the photos are painted: smooth flat strokes with sharp edges, blended rather than blocky", () => {
  const html = read("index.html");
  const mat = html.match(/^const photoMat = [\s\S]*?^\}\);$/m);
  assert.ok(mat, "photoMat is defined");
  assert.match(html, /^const PRINT_PIXELS_PER_INCH = \d+(\.\d+)?;/m, "one level of detail for every frame");
  assert.match(mat[0], /kuwahara\(/, "painted with the brush-stroke filter");
  assert.doesNotMatch(mat[0], /NearestFilter|PRINT_LEVELS/, "no square blocks or banded colour");
  assert.match(found(html.match(/^\s{2}art\(g, \{[\s\S]*?^\s{2}\},$/m)), /photoMat\(p\.key, p\.w, p\.h\)/, "each pane is painted at its real size");
});

test("the brush-stroke filter flattens noise, keeps edges sharp and never wraps round the image", () => {
  const w = 24, h = 12;
  const img = (f: (x: number, y: number) => number) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = f(x, y), i = (y * w + x) * 4; d.set([v, v, v, 255], i); } return d; };
  const at = (d: Uint8ClampedArray, x: number, y: number): number => d[(y * w + x) * 4] ?? NaN;
  // a hard edge stays hard: no grey ramp across it
  const edge = kuwahara(img(x => (x < 12 ? 20 : 220)), w, h, 4);
  for (let y = 0; y < h; y++) { assert.equal(at(edge, 11, y), 20); assert.equal(at(edge, 12, y), 220); }
  // speckle on a flat area is smoothed away
  const r = (x: number, y: number) => ((x * 7919 + y * 104729) % 41) - 20;
  const noisy = img((x, y) => 128 + r(x, y)), out = kuwahara(noisy, w, h, 4);
  const spread = (d: Uint8ClampedArray) => { let lo = 255, hi = 0; for (let y = 3; y < h - 3; y++) for (let x = 3; x < w - 3; x++) { lo = Math.min(lo, at(d, x, y)); hi = Math.max(hi, at(d, x, y)); } return hi - lo; };
  assert.ok(spread(out) < spread(noisy) / 2, `noise ${spread(noisy)} -> ${spread(out)}`);
  // the left edge never borrows from the right: a bright right column cannot leak to x = 0
  const side = kuwahara(img(x => (x === w - 1 ? 255 : 30)), w, h, 4);
  for (let y = 0; y < h; y++) assert.equal(at(side, 0, y), 30);
  assert.equal(edge[3], 255, "alpha stays opaque");
});

test("every inline script on both pages parses", async () => {
  const { execFileSync } = await import("node:child_process");
  const os = await import("node:os"), path = await import("node:path");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "planner-syntax-"));
  try {
    for (const page of ["index.html", "plan.html"]) {
      const scripts = [...file(page).matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)].filter(([, attrs]) => !/importmap|json/.test(attrs ?? ""));
      scripts.forEach(([, attrs, body], i) => {
        const file = path.join(tmp, `${page}-${i}.${/module/.test(attrs ?? "") ? "mjs" : "cjs"}`);
        fs.writeFileSync(file, body ?? "");
        try { execFileSync(process.execPath, ["--check", file], { stdio: "pipe" }); }
        catch (e) { assert.fail(`${page} script ${i} does not parse:\n${String((e as { stderr?: unknown }).stderr).split("\n").slice(0, 6).join("\n")}`); }
      });
    }
  } finally { fs.rmSync(tmp, { recursive: true }); }
});

test("every frame is an ornate gilt moulding: stepped bands, a carved band, a linen liner, then the picture", async () => {
  const { BUILTIN, giltFrame } = await loadCore();
  const frame = (w: number, h: number): GiltFrame => JSON.parse(JSON.stringify(giltFrame(w, h)));
  for (const [w, h] of [[48, 40], [40, 27], [24, 18], [14, 21], [18, 24]] as [number, number][]) {
    const f = frame(w, h);
    let edge = 0;
    for (const b of f.bands) {
      assert.ok(Math.abs(b.inset - edge) < 1e-9 && b.width > 0, `${w}x${h}: bands run edge to edge without gaps`);
      edge += b.width;
    }
    assert.ok(Math.abs(edge - f.fw) < 1e-9, `${w}x${h}: the bands fill the moulding`);
    assert.ok(f.bands.some(b => b.tone === "carved"), `${w}x${h}: a carved band`);
    assert.ok(f.bands.every(b => b.rise > 0), `${w}x${h}: every band stands proud of the wall`);
    assert.ok(f.bands.every(b => /^#[0-9a-f]{6}$/.test(b.color)), `${w}x${h}: one gilt palette, shared by both views`);
    assert.equal(f.opening.inset, f.fw + f.liner, `${w}x${h}: the picture starts inside moulding and liner`);
    assert.ok(Math.abs(f.opening.w - (w - 2 * f.opening.inset)) < 1e-9 && Math.abs(f.opening.h - (h - 2 * f.opening.inset)) < 1e-9, `${w}x${h}: the picture sits inside moulding and liner`);
    assert.ok(f.opening.w > w * 0.6 && f.opening.h > h * 0.6, `${w}x${h}: the frame never swallows the picture`);
  }
  assert.ok(frame(48, 40).fw > frame(14, 21).fw, "bigger pieces get a wider moulding");
  assert.ok(frame(48, 40).fw <= 4.5 && frame(10, 10).fw >= 1.25, "the moulding width is clamped");
  const big = frame(48, 40), carved = must(big.bands.find(b => b.tone === "carved")), corners = must(big.corners);
  assert.ok(Math.abs(corners.d - (carved.inset + carved.width / 2)) < 1e-9 && corners.r > 0 && corners.r < carved.width, "large frames carry rosettes centred on the carved band");
  assert.equal(frame(14, 14).corners, null, "small frames go without");
  const art = JSON.parse(JSON.stringify(BUILTIN.flatMap(p => p.items.filter(i => i.kind === "art").map(i => [i.w > i.d ? i.w : i.d, i.h]))));
  for (const [w, h] of art) { const f = frame(w, h); assert.ok(f.opening.w > 0 && f.opening.h > 0, `${w}x${h} keeps a picture`); }
});

test("both views draw the gilt moulding from the shared profile", () => {
  const html = read("index.html"), plan = read("plan.html");
  const art3d = found(html.match(/^\s{2}art\(g, \{[\s\S]*?^\s{2}\},$/m));
  assert.match(art3d, /giltFrame\(/, "the 3D frame follows the shared profile");
  assert.match(art3d, /carvedMat\(/, "the 3D carved band is carved");
  assert.match(art3d, /mergeGeometries\(/, "a frame's parts merge into one mesh per material");
  assert.match(art3d, /noCast = true/, "a frame flush to the wall casts no shadow");
  assert.doesNotMatch(art3d, /#1f1f22|#8a6a45|#f3f0e8/, "no plain black, wood or white frames");
  const art2d = plan.slice(plan.indexOf('k === "art"'), plan.indexOf('k === "textile"'));
  assert.match(art2d, /giltFrame\(/, "the wall views follow the shared profile");
  assert.match(art2d, /b\.color/, "the wall views paint each band in the shared palette");
});

test("a piece hung on a door rides on it, so that door's swing does not block it", async () => {
  const { inSwing, isBad, state } = await loadCore();
  state.items = [];
  const rack = piece({ name: "Over-the-door rack", kind: "other", x: 61, y: 0, w: 17.75, d: 3.5, h: 4.125, z: 75.875 });
  assert.equal(inSwing(rack), true, "on the floor plan it sits where the door sweeps");
  assert.equal(inSwing({ ...rack, door: "door" }), false);
  assert.equal(isBad({ ...rack, door: "door" }), false);
  assert.equal(inSwing({ ...rack, door: "closet" }), true, "hanging on a different door does not help");
});

test("a door carrying a piece opens only until the piece meets a wall", async () => {
  const { BUILTIN, DEFAULT, openAngle } = await loadCore();
  const door = must(DEFAULT.openings.find(o => o.id === "door"));
  const plan = must(BUILTIN.find(p => p.name === "Bed facing the window"));
  assert.equal(openAngle(door, []), 90);
  assert.equal(openAngle(door, plan.items.filter(i => !i.door)), 90);
  // The rack's edge nearest the hinge is 19.25 in along the door and 4.5 in out from the hinge pin
  // (3.5 in of rack plus the 1 in the pin sits behind the wall line), so it meets the in-push there.
  const a = openAngle(door, plan.items), want = Math.atan(19.25 / 4.5) * 180 / Math.PI;
  assert.ok(Math.abs(a - want) < 0.5, `opens to ${a}, not about ${want}`);
  const centred = plan.items.map(i => i.door ? { ...i, x: 69.625 } : i);
  assert.ok(openAngle(door, centred) < a - 8, "a rack centred on the door meets the wall sooner");
  // A door that swings out takes what hangs on its inside face out through the doorway with it.
  assert.equal(openAngle({ ...door, swing: "out" }, plan.items), 90);
});

test("the window layout hangs a wood rack on the bedroom door and a steel double hook on the in-push past it", async () => {
  const { BUILTIN, DEFAULT, frontDir, isBad, state } = await loadCore();
  const plan = must(BUILTIN.find(p => p.name === "Bed facing the window"));
  state.items = plan.items;
  const door = must(DEFAULT.openings.find(o => o.id === "door"));
  const rack = must(plan.items.find(i => i.door === "door")), hook = must(plan.items.find(i => /mollie/i.test(i.name)));
  assert.deepEqual([rack.x, rack.y, rack.w, rack.d, rack.z + rack.h, frontDir(rack)], [61, 0, 17.75, 3.5, door.h, "S"]);
  assert.deepEqual([hook.x + hook.w, frontDir(hook)], [DEFAULT.room.W - DEFAULT.room.bx, "W"], "on the in-push's west face");
  assert.ok(hook.y > door.w && hook.y + hook.d <= DEFAULT.room.by, "between the open door's edge and the in-push corner");
  assert.deepEqual([isBad(rack), isBad(hook)], [false, false]);
});

