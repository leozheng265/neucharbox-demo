// The room layout model: where each device stands. Pure data, no DOM and no THREE. Every function returns a new layout.
//   layout = { v: 1, desk: DESK_V, hub: {x, z}, devices: [{ id, type, x, z, rot, mount? }], props?: [{ id, type, x, z, rot }] }
//   desk: which workbench the room was laid out on (loadLayout moves an older room onto this one, migrateDesk).
//   props: things that are not devices (assembly.js: the robot car chassis). A device with mount: { to, slot } sits in
//   that prop's slot; its x, z and rot follow the prop (kept here, so the rest of the page reads them as before).
//   The floor is centred at the origin (x -4..4, z -3..3). Wall devices sit on a back wall: z = -3 (rot 0) or x = -4 (rot 90),
//   never across the window (WINDOW, in the back wall).
import { typeOf, validId, idFor, MAX_DEVICES } from './catalog.js';
import { CHASSIS, PROP_TYPES, MAX_PROPS, slotOf, canMount, slotPose, inFootprint } from './assembly.js';

export const ROOM = { w: 8, d: 6, h: 2.8 };
export const HUB_HOME = { x: 0, z: -2.4 };
export const STORAGE_KEY = 'ncb.customRoom';
// The room's one window, in the back wall (z = -3): centre x and y, width and height (room3d.js builds it from this).
export const WINDOW = { x: 2.2, y: 1.55, ww: 1.8, wh: 1.36 };
const HX = ROOM.w / 2, HZ = ROOM.d / 2, HUB_SIZE = 0.5, GRID = 0.5;
const WIN_MARGIN = 0.04; // the window's casing stands 2.5 cm past its opening

// The room's workbench: a fixed lab desk in the middle of the room, its work mat's top at `top`. A floor device whose
// centre is over it stands on it (room3d.js lifts it). An edge-kit module is always on it or mounted on a robot car,
// never on the floor (it has no stand of its own in the room): added, dragged, dropped, taken off a car or loaded from
// an older saved room, it lands on the desk (deskPlace, clampToDesk). Other new floor devices keep off it.
// Desk 2 (2026-11-29): 3.2 x 2.0 m, its centre 20 cm forward of desk 1's so its back edge keeps 35 cm from the hub's
// table at the back wall; 2.4 m of floor either side and 2 m in front.
export const DESK = { x: 0, z: -0.8, w: 3.2, d: 2.0, top: 0.9 };
export const DESK_V = 2;
export const OLD_DESKS = { 1: { x: 0, z: -1.0, w: 2.4, d: 1.6 } }; // the desks rooms were saved on before, by DESK_V
export const KIT_ON_DESK = 0.42; // an edge-kit module's footprint on the desk (its breadboard and parts), m
export const DESK_COLS = [-1.2, -0.6, 0, 0.6, 1.2], DESK_ROWS = [-0.68, -0.08, 0.52]; // the desk's spots, from its centre

const num = (v) => (typeof v === 'number' && Number.isFinite(v));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const mountOf = (type) => typeOf(type)?.mount ?? 'floor';

export const emptyLayout = () => ({ v: 1, desk: DESK_V, hub: { ...HUB_HOME }, devices: [] });

export const onDesk = (p) => !!p && num(p.x) && num(p.z) && Math.abs(p.x - DESK.x) <= DESK.w / 2 + 1e-9 && Math.abs(p.z - DESK.z) <= DESK.d / 2 + 1e-9;
// What a device stands on: the desk (a floor device over it) or null (the floor, a wall, the ceiling). The one place
// that says so, for room3d.js, placement and measuring; a module attached to another object later answers here too.
export const surfaceUnder = (d) => (d && !d.mount && mountOf(d.type) === 'floor' && onDesk(d) ? DESK : null); // a mounted module stands on its prop
// A position kept on the desk's top, `margin` in from its edges (a device dragged in desk view stays on the desk).
export const clampToDesk = (p, margin = 0.15) => ({ x: clamp(p.x, DESK.x - DESK.w / 2 + margin, DESK.x + DESK.w / 2 - margin), z: clamp(p.z, DESK.z - DESK.d / 2 + margin, DESK.z + DESK.d / 2 - margin) });
// How far p is from the desk's edge (negative inside it).
function deskGap(p) {
  const dx = Math.abs(p.x - DESK.x) - DESK.w / 2, dz = Math.abs(p.z - DESK.z) - DESK.d / 2;
  return dx > 0 || dz > 0 ? Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) : Math.max(dx, dz);
}
export const isKit = (type) => typeOf(type)?.category === 'Edge kit';
// The first free spot of the desk's grid for an edge-kit module, or null when the desk is full.
export function deskSpot(layout) {
  const on = layout.devices.filter((d) => surfaceUnder(d)), props = layout.props ?? [];
  for (const dz of DESK_ROWS) for (const dx of DESK_COLS) {
    const p = { x: r4(DESK.x + dx), z: r4(DESK.z + dz) };
    if (on.every((d) => Math.hypot(d.x - p.x, d.z - p.z) >= KIT_ON_DESK - 1e-9) && props.every((q) => !inFootprint(q, p, 0.2))) return p;
  }
  return null;
}
// A place on the desk for an edge-kit module, always: the first free spot of the grid; else (modules off the grid, or
// the grid full) the first point of the desk, back to front, clear of the cars and a module's width from the others;
// else the point farthest from them. They may then stand close, never on the floor.
export function deskPlace(layout) {
  const s = deskSpot(layout); if (s) return s;
  const on = layout.devices.filter((d) => surfaceUnder(d)), props = layout.props ?? [];
  const lo = clampToDesk({ x: -Infinity, z: -Infinity }), hi = clampToDesk({ x: Infinity, z: Infinity });
  let best = null, bestC = -Infinity;
  for (let z = lo.z; z <= hi.z + 1e-9; z += 0.05) for (let x = lo.x; x <= hi.x + 1e-9; x += 0.05) {
    const p = { x: r4(x), z: r4(z) };
    if (props.some((q) => inFootprint(q, p, 0.2))) continue;
    const c = on.reduce((m, d) => Math.min(m, Math.hypot(d.x - p.x, d.z - p.z)), Infinity);
    if (c >= KIT_ON_DESK - 1e-9) return p;
    if (c > bestC) { best = p; bestC = c; }
  }
  return best ?? clampToDesk({ x: DESK.x, z: DESK.z });
}
// Where a dragged edge-kit module may stand: on the desk, or (off it) only next to a free car slot that takes it, so
// letting go there mounts it (dropDevice); anywhere else it stops at the desk's edge.
function kitPos(layout, id, p) {
  if (onDesk(p)) return p;
  const probe = { ...layout, devices: layout.devices.map((d) => (d.id === id ? { id: d.id, type: d.type, x: p.x, z: p.z, rot: d.rot } : d)) };
  return nearestSlot(probe, id) ? p : clampToDesk(p);
}

// Inside the room with a size/2 margin. A wall mount snaps to the nearer back wall (z = -3 or x = -4) and slides along it;
// on the back wall it keeps off the window, on whichever side of it is nearer (the left when the right is too narrow).
export function clampPos(mount, pos, size = 0.5) {
  const h = size / 2, x = num(pos?.x) ? pos.x : 0, z = num(pos?.z) ? pos.z : 0;
  if (mount === 'wall') {
    const toBack = Math.abs(z + HZ), toLeft = Math.abs(x + HX);
    if (toLeft < toBack) return { x: -HX, z: clamp(z, -HZ + h, HZ - h) };
    let bx = clamp(x, -HX + h, HX - h);
    const lo = WINDOW.x - WINDOW.ww / 2 - WIN_MARGIN - h, hi = WINDOW.x + WINDOW.ww / 2 + WIN_MARGIN + h;
    if (bx > lo && bx < hi) bx = r4(bx >= WINDOW.x && hi <= HX - h ? hi : lo);
    return { x: bx, z: -HZ };
  }
  return { x: clamp(x, -HX + h, HX - h), z: clamp(z, -HZ + h, HZ - h) };
}
const wallRot = (p) => (p.x === -HX ? 90 : 0);

// The first spot on a 0.5 m grid whose footprint clears every device and the hub (centre distance >= (size + other size) / 2),
// else the candidate with the most clearance. sizeOf(type) gives a device's footprint (default: the new device's own).
// A floor and a ceiling device may share a spot; a wall device never falls back to a spot off its wall.
export function freeSpot(layout, mount, size = 0.5, sizeOf = () => size) {
  const taken = [{ x: layout.hub.x, z: layout.hub.z, s: HUB_SIZE, m: 'hub' },
    ...layout.devices.map((d) => ({ x: d.x, z: d.z, s: sizeOf(d.type) ?? size, m: mountOf(d.type) })),
    ...(layout.props ?? []).map((q) => ({ x: q.x, z: q.z, s: CHASSIS.size, m: 'floor' }))]
    .filter((t) => !((mount === 'ceiling' && t.m === 'floor') || (mount === 'floor' && t.m === 'ceiling')));
  const clearance = (p) => taken.reduce((c, t) => Math.min(c, Math.hypot(p.x - t.x, p.z - t.z) - (size + t.s) / 2), mount === 'floor' ? deskGap(p) - size / 2 : Infinity); // a floor device keeps off the desk
  const cands = [];
  if (mount === 'wall') {
    for (let x = -HX + GRID; x <= HX - size / 2 + 1e-9; x += GRID) cands.push({ x, z: -HZ });
    for (let z = -HZ + GRID; z <= HZ - size / 2 + 1e-9; z += GRID) cands.push({ x: -HX, z });
  } else {
    for (let z = -HZ + size / 2; z <= HZ - size / 2 + 1e-9; z += GRID) for (let x = -HX + size / 2; x <= HX - size / 2 + 1e-9; x += GRID) cands.push({ x, z });
  }
  let best = null, bestC = -Infinity;
  for (const c of cands) {
    const p = clampPos(mount, c, size), cl = clearance(p);
    if (cl >= -1e-9) return { x: r4(p.x), z: r4(p.z) };
    if (cl > bestC) { best = p; bestC = cl; }
  }
  const p = clampPos(mount, best ?? { x: 0, z: mount === 'wall' ? -HZ : 0 }, size);
  return { x: r4(p.x), z: r4(p.z) };
}

export function addDevice(layout, type, size = 0.5, sizeOf) {
  const t = typeOf(type);
  if (!t) return { layout, error: 'unknown' };
  if (layout.devices.length >= MAX_DEVICES) return { layout, error: 'full' };
  const used = new Set(layout.devices.map((d) => d.id));
  let n = 1; while (used.has(idFor(type, n))) n++;
  const id = idFor(type, n), p = t.mount === 'floor' && isKit(type) ? deskPlace(layout) : freeSpot(layout, t.mount, size, sizeOf);
  const dev = { id, type, x: p.x, z: p.z, rot: t.mount === 'wall' ? wallRot(p) : 0 };
  return { layout: { ...copy(layout, layout.devices), devices: [...layout.devices.map((d) => ({ ...d })), dev] }, id };
}

const copyProps = (layout, props = layout.props) => (props ? { props: props.map((q) => ({ ...q })) } : {});
const copy = (layout, devices) => ({ ...layout, hub: { ...layout.hub }, devices: devices.map((d) => ({ ...d })), ...copyProps(layout) });
export const removeDevice = (layout, id) => copy(layout, layout.devices.filter((d) => d.id !== id));
export const clearDevices = (layout) => ({ ...copy(layout, []), ...(layout.props ? { props: [] } : {}) }); // the car goes too

// A mounted device moved by hand leaves its slot (placement drags it off the car). An edge-kit module stays on the desk
// (kitPos), wherever the drag points.
export function moveDevice(layout, id, pos, size = 0.5) {
  return copy(layout, layout.devices.map((d) => {
    if (d.id !== id) return d;
    const m = mountOf(d.type), c = clampPos(m, pos, size), p = m === 'floor' && isKit(d.type) ? kitPos(layout, id, c) : c, { mount, ...rest } = d;
    return { ...rest, x: p.x, z: p.z, rot: m === 'wall' ? wallRot(p) : d.rot };
  }));
}

// ---- props and assembly (assembly.js) ----
export const propOf = (layout, id) => (layout.props ?? []).find((q) => q.id === id) ?? null;
export const isProp = (layout, id) => !!propOf(layout, id);
const mountedTo = (layout, propId) => layout.devices.filter((d) => d.mount?.to === propId);
export const slotTaken = (layout, propId, slot, except = null) => layout.devices.some((d) => d.id !== except && d.mount?.to === propId && d.mount.slot === slot);
// Every mounted device where its prop's slot puts it.
function poseMounted(layout) {
  return copy(layout, layout.devices.map((d) => {
    const q = d.mount && propOf(layout, d.mount.to), s = q && slotPose(q, d.mount.slot);
    return s ? { ...d, x: s.x, z: s.z, rot: s.rot } : d;
  }));
}
// A new chassis: on the desk's front band when it is clear there (facing -x, as the preset has it), else on the floor.
export function addProp(layout, type = 'chassis') {
  if (!PROP_TYPES[type]) return { layout, error: 'unknown' };
  const props = layout.props ?? [];
  if (props.length >= MAX_PROPS) return { layout, error: 'full' };
  const used = new Set(props.map((q) => q.id)); let n = 1; while (used.has(n <= 1 ? type : `${type}_${n}`)) n++;
  const id = n <= 1 ? type : `${type}_${n}`;
  const clear = (q) => layout.devices.every((d) => d.mount || !inFootprint(q, d, 0.2)) && props.every((o) => Math.hypot(o.x - q.x, o.z - q.z) >= CHASSIS.size);
  const onDeskSpots = [[0.85, 0.5], [-0.85, 0.5], [0, 0.5]].map(([dx, dz]) => ({ x: r4(DESK.x + dx), z: r4(DESK.z + dz), rot: 270 }));
  const spot = onDeskSpots.find(clear) ?? { ...freeSpot(layout, 'floor', CHASSIS.size), rot: 0 };
  return { layout: { ...copy(layout, layout.devices), props: [...props.map((q) => ({ ...q })), { id, type, x: spot.x, z: spot.z, rot: spot.rot }] }, id };
}
export function moveProp(layout, id, pos) {
  const p = clampPos('floor', pos, CHASSIS.size);
  return poseMounted({ ...copy(layout, layout.devices), props: (layout.props ?? []).map((q) => (q.id === id ? { ...q, x: p.x, z: p.z } : { ...q })) });
}
export function rotateProp(layout, id) {
  return poseMounted({ ...copy(layout, layout.devices), props: (layout.props ?? []).map((q) => (q.id === id ? { ...q, rot: (q.rot + 90) % 360 } : { ...q })) });
}
// Taking the chassis away puts its modules back on the desk (or the floor).
export function removeProp(layout, id) {
  let L = { ...copy(layout, layout.devices), props: (layout.props ?? []).filter((q) => q.id !== id).map((q) => ({ ...q })) };
  for (const d of mountedTo(layout, id)) {
    L = detach(L, d.id);
    const rest = { ...L, devices: L.devices.filter((x) => x.id !== d.id) };
    const p = isKit(d.type) ? deskPlace(rest) : freeSpot(rest, 'floor');
    L = moveDevice(L, d.id, p);
  }
  return L;
}
// A device into a free slot that takes its type; anything else leaves the layout as it is.
export function attach(layout, id, propId, slot) {
  const d = layout.devices.find((x) => x.id === id), q = propOf(layout, propId);
  if (!d || !q || !slotOf(slot) || !canMount(d.type, slot) || slotTaken(layout, propId, slot, id)) return layout;
  return poseMounted(copy(layout, layout.devices.map((x) => (x.id === id ? { ...x, mount: { to: propId, slot } } : x))));
}
export const detach = (layout, id) => copy(layout, layout.devices.map((d) => { if (d.id !== id || !d.mount) return d; const { mount, ...rest } = d; return rest; }));
// The free slot nearest the device that takes its type, within `within` m of it (on any chassis), or null.
export function nearestSlot(layout, id, within = 0.3) {
  const d = layout.devices.find((x) => x.id === id); if (!d) return null;
  let best = null;
  for (const q of layout.props ?? []) for (const s of CHASSIS.slots) {
    if (!canMount(d.type, s.name) || slotTaken(layout, q.id, s.name, id)) continue;
    const p = slotPose(q, s), dist = Math.hypot(d.x - p.x, d.z - p.z);
    if (dist <= within && (!best || dist < best.dist)) best = { prop: q.id, slot: s.name, dist };
  }
  return best;
}
export const overProp = (layout, p) => (layout.props ?? []).find((q) => inFootprint(q, p, 0.05))?.id ?? null;
// A device dropped after a drag: into the nearest slot that takes it ('mounted'), or, dropped over a chassis that has
// no free slot for it, off again onto the desk ('refused'); else where it was dropped (null; an edge-kit module let go
// off the desk, beside a car slot it did not reach, goes to the desk's edge).
export function dropDevice(layout, id) {
  const d = layout.devices.find((x) => x.id === id); if (!d || d.mount) return { layout, result: null };
  const ns = nearestSlot(layout, id);
  if (ns) return { layout: attach(layout, id, ns.prop, ns.slot), result: 'mounted' };
  const rest = { ...layout, devices: layout.devices.filter((x) => x.id !== id) };
  if (!overProp(layout, d)) return { layout: isKit(d.type) && !onDesk(d) ? onDeskAgain(layout, id, clampToDesk(d)) : layout, result: null };
  return { layout: isKit(d.type) ? onDeskAgain(layout, id, deskPlace(rest)) : moveDevice(layout, id, freeSpot(rest, mountOf(d.type))), result: 'refused' };
}
const onDeskAgain = (layout, id, p) => copy(layout, layout.devices.map((d) => (d.id === id ? { ...d, x: p.x, z: p.z } : d)));
export function moveHub(layout, pos) { const p = clampPos('floor', pos, HUB_SIZE); return { ...copy(layout, layout.devices), hub: { x: p.x, z: p.z } }; }
export function rotateDevice(layout, id) { // a mounted module keeps its slot's turn
  return copy(layout, layout.devices.map((d) => (d.id === id && !d.mount && mountOf(d.type) !== 'wall' ? { ...d, rot: (d.rot + 90) % 360 } : d)));
}

export const devicesForSession = (layout) => layout.devices.map((d) => ({ type: d.type, id: d.id }));
export const sameDevices = (a, b) => a.devices.length === b.devices.length && a.devices.every((d, i) => d.id === b.devices[i].id && d.type === b.devices[i].type);

// A saved room from an older catalog or damaged storage must still load: bad entries are dropped, the room is capped, bad positions are re-placed.
export function loadLayout(storage) {
  let raw = null;
  try { raw = storage?.getItem(STORAGE_KEY) ?? null; } catch { raw = null; }
  let data = null;
  try { data = raw == null ? null : JSON.parse(raw); } catch { data = null; }
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.v !== 1) return emptyLayout();
  const hubIn = data.hub && num(data.hub.x) && num(data.hub.z) ? data.hub : HUB_HOME;
  const hub = clampPos('floor', hubIn, HUB_SIZE);
  let L = { v: 1, desk: DESK_V, hub: { x: hub.x, z: hub.z }, devices: [] };
  if (Array.isArray(data.props)) {
    const props = [];
    for (const q of data.props) {
      if (props.length >= MAX_PROPS || !q || !PROP_TYPES[q.type] || typeof q.id !== 'string' || !/^chassis(_[2-9])?$/.test(q.id) || props.some((o) => o.id === q.id) || !num(q.x) || !num(q.z)) continue;
      const p = clampPos('floor', q, CHASSIS.size);
      props.push({ id: q.id, type: q.type, x: p.x, z: p.z, rot: num(q.rot) ? ((Math.round(q.rot / 90) * 90) % 360 + 360) % 360 : 0 });
    }
    if (props.length) L.props = props;
  }
  if (!Array.isArray(data.devices)) return L;
  const seen = new Set();
  for (const d of data.devices) {
    if (L.devices.length >= MAX_DEVICES) break;
    if (!d || typeof d !== 'object' || !typeOf(d.type) || !validId(d.type, d.id) || seen.has(d.id)) continue;
    seen.add(d.id);
    const m = mountOf(d.type);
    const pos = num(d.x) && num(d.z) ? clampPos(m, d, 0.5) : freeSpot(L, m, 0.5);
    const rot = m === 'wall' ? wallRot(pos) : (num(d.rot) ? ((Math.round(d.rot / 90) * 90) % 360 + 360) % 360 : 0);
    L = { ...L, devices: [...L.devices, { id: d.id, type: d.type, x: pos.x, z: pos.z, rot }] };
    if (d.mount && typeof d.mount === 'object') L = attach(L, d.id, d.mount.to, d.mount.slot); // kept only when still valid
  }
  // A room laid out on an older, smaller desk: onto this one (migrateDesk)
  const was = OLD_DESKS[num(data.desk) ? data.desk : 1];
  if (data.desk !== DESK_V && was) L = migrateDesk(L, was);
  // An edge-kit module saved off the desk and off a car (a room from before the desk, or a mount that no longer holds)
  // goes onto the desk: it has no stand of its own any more. Then the desk's loose modules are laid out afresh, in the
  // room's order, so they all fit (the ones on a car stay there).
  const loose = L.devices.filter((d) => isKit(d.type) && !d.mount);
  if (loose.some((d) => !onDesk(d))) {
    const ids = new Set(loose.map((d) => d.id));
    let packed = { ...L, devices: L.devices.filter((d) => !ids.has(d.id)) };
    for (const d of loose) { const p = deskPlace(packed); packed = { ...packed, devices: [...packed.devices, { ...d, x: p.x, z: p.z }] }; }
    const at = new Map(packed.devices.map((d) => [d.id, d]));
    L = copy(L, L.devices.map((d) => (ids.has(d.id) ? { ...d, x: at.get(d.id).x, z: at.get(d.id).z } : d)));
  }
  return L;
}

// A room from an older desk `was` ({ x, z, w, d }) onto DESK: what stood on it (loose floor devices and the cars, and with
// them what is mounted on the cars) keeps its place relative to the desk, spread to the new desk's size, so its spacing
// only grows and nothing comes to overlap; a floor device that stood off the old desk but is under the new one moves
// to a free spot on the floor. Exported for the checks.
export function migrateDesk(L, was) {
  const onWas = (p) => Math.abs(p.x - was.x) <= was.w / 2 + 1e-9 && Math.abs(p.z - was.z) <= was.d / 2 + 1e-9;
  const spread = (p) => ({ x: r4(DESK.x + (p.x - was.x) * (DESK.w / was.w)), z: r4(DESK.z + (p.z - was.z) * (DESK.d / was.d)) });
  const props = (L.props ?? []).map((q) => (onWas(q) ? { ...q, ...spread(q) } : { ...q }));
  let out = { ...L, devices: L.devices.map((d) => (!d.mount && mountOf(d.type) === 'floor' && onWas(d) ? { ...d, ...spread(d) } : { ...d })), ...(L.props ? { props } : {}) };
  for (const d of out.devices) {
    if (d.mount || mountOf(d.type) !== 'floor' || isKit(d.type) || onWas(d) || !onDesk(d)) continue; // only one newly under the desk
    const rest = { ...out, devices: out.devices.filter((x) => x.id !== d.id) }, p = freeSpot(rest, 'floor');
    out = copy(out, out.devices.map((x) => (x.id === d.id ? { ...x, x: p.x, z: p.z } : x)));
  }
  return poseMounted({ ...out, desk: DESK_V });
}

export function saveLayout(storage, layout) {
  try { storage?.setItem(STORAGE_KEY, JSON.stringify(layout)); } catch { /* storage unavailable: the room just won't be remembered */ }
}
