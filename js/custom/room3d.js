// The custom room in 3D: an 8 × 6 × 2.8 m shell with one window, the hub on its stand, and one model per layout device
// (devices/index.js). createRoom3d({ R, P, M, THREE, store }) →
//   { sync(layout), update(state, t), focus(id, hex), reset(), objectFor(id), hubObject, pickIds() }
// sync() matches the room to a layout (js/custom/layout.js): it builds what is new, moves what moved and drops what
// left, with its tap target (R.removePickable). Where a device goes follows its type's mount:
//   floor    (x, 0, z), turned rot° about y · ceiling (x, 2.8, z), turned the same way
//   wall     (x, mountY ?? 1.4, z): rot 0 is the back wall (z = -3), facing +z; rot 90 the left wall (x = -4), facing +x
// A wall model hides with its wall when the camera goes round behind it (P.onWall: the renderer owns its .visible).
// Every model sits in a holder that only room3d places, and hides when the device leaves: the renderer keeps a shadow
// twin of each wall-hung mesh, shown while every untagged ancestor of that mesh is visible, so a removed wall device
// takes its shadow with it.
// assets (optional, js/engine/assets.js loadAssets(ROOM_ASSETS)): the real floor, walls, window view and the hub's side
// table, passed on to each model as `A` (devices/index.js); without them the room is built from primitives as before.
// assets.images.desk_cover (on its own too): the event's desk cover on the workbench; without it a plain navy cloth.
// update() runs every frame; a device with no slice in `state` yet (one just added while building) shows its catalog
// initial state. Each model's update also gets the room's light outside, env = { hour, sky } (sky: 0 at night, 1 by day),
// for parts that show the daylight (the blinds' own pane). The page passes its `store` too; the room reads only the
// state update() is given.
import { typeOf } from './catalog.js';
import { ROOM, WINDOW, DESK, surfaceUnder } from './layout.js';
import { DEVICE_UI } from './devices/index.js';
import { mergeMeshes, FX } from './devices/kit.js';
import { createEffects } from './effects.js';
import { measureScene, needsScene } from './measure.js';
import { BENCH_TOP } from './devices/edgebench.js';
import { CHASSIS, slotOf, slotPose } from './assembly.js';
import { chassisModel, slotMarker } from './devices/chassis.js';
import { START_HOUR } from './scene.js';

const HX = ROOM.w / 2, HZ = ROOM.d / 2;
// What the custom room asks js/engine/assets.js for (the same files as Home: one download serves both).
export const ROOM_ASSETS = { models: ['side_table_01', 'potted_plant_02', 'modern_ceiling_lamp_01', 'vintage_electric_kettle'], textures: ['wood_floor', 'painted_plaster_wall'], hdri: 'charolettenbrunn_park_2k.hdr', images: ['desk_cover'] };
// The workbench's cloth: the event's desk cover (assets/images/desk_cover.jpg, made by tools/desk-cover from a photo of
// the real one: navy, the same Senparc · NeuCharBox · 奥派松 OPATHON block on each edge, facing out), its colour without it.
export const DESK_COVER = { navy: 0x242A68, skirt: 0.06 };
const MAPS = ['map', 'bumpMap', 'emissiveMap', 'roughnessMap', 'normalMap', 'alphaMap'];
// Real point lights in the room at once. Lit lights take the slots first (in layout order), then dark ones fill what is
// left; a light past the budget still glows (shade and bulb) but lights nothing: twenty point lights in every lit
// fragment would not stay smooth on a phone. The count of visible lights stays at the budget (a change in it would
// recompile every material), and the slots are only re-dealt when the set of lit lights changes, not every frame.
export const LIGHT_BUDGET = 4;
// Which of `lights` (in layout order, each with an intensity) get a slot: the lit ones first, then dark ones up to the budget.
export function dealLights(lights, budget = LIGHT_BUDGET) {
  const out = new Set(); let n = 0;
  for (const L of lights) if (L.intensity > 0.001 && n < budget) { out.add(L); n++; }
  for (const L of lights) if (n < budget && !out.has(L)) { out.add(L); n++; }
  return out;
}
// How light it is outside at an hour, 0 (night) to 1 (midday), with a little left at dawn and dusk: the renderer's
// daylight() curve, for the parts of a model that show the sky.
export function skyAt(hour) {
  const h = ((hour % 24) + 24) % 24, day = Math.max(0, Math.sin(((h - 6) / 12) * Math.PI));
  const dusk = Math.exp(-(((h - 18.5) / 1.2) ** 2)) + Math.exp(-(((h - 6) / 1.2) ** 2));
  return Math.min(1, day + 0.35 * dusk);
}

// The visitor's effects choice (kit.js FX), kept across visits: localStorage FX_KEY '0' is off.
export const FX_KEY = 'ncb.fx';
export function setEffects(on) { FX.on = !!on; try { globalThis.localStorage?.setItem(FX_KEY, on ? '1' : '0'); } catch { /* private mode */ } return FX.on; }
function loadEffects() { try { FX.on = globalThis.localStorage?.getItem(FX_KEY) !== '0'; } catch { FX.on = true; } }

export function createRoom3d({ R, P, M, THREE, assets = null }) {
  R.scene.background = new THREE.Color(0xDCEBF3);
  loadEffects();
  R.camera?.layers?.enable(1); // effects (kit.js fxOnly) are on layer 1: the room sees them, the AI camera's picture does not
  const A = assets?.models ? assets : null;
  // The view out of the window: the photographed garden (dimmed with the clock), or the sky dome without assets.
  if (A?.hdri && R.useHDRBackground) R.useHDRBackground(A.hdri, { rotation: Math.PI / 2 }); else R.useSky?.();
  // The renderer's sun shadow covers 10 m across, sized for 5 m rooms. Seen from the sun, this room reaches 5.4 m from
  // the frustum's centre in the morning, so a corner would go unshadowed (sunlit through the wall): widen it.
  const sunCam = R.lights?.sun?.shadow?.camera;
  if (sunCam) { Object.assign(sunCam, { left: -6.4, right: 6.4, top: 6, bottom: -4.8 }); sunCam.updateProjectionMatrix(); }
  // The floor's planks at Home's scale (its 5 m floor repeats the texture M.floor's repeat times).
  // With assets: Home's real wood floor and painted plaster (its relief only, under white paint), tiled at Home's scale.
  const tiled = (set, rep, extra) => { const m = {}; for (const k of ['map', 'normalMap', 'roughnessMap']) if (set?.[k]) { const t = set[k].clone(); t.repeat.set(...rep); t.needsUpdate = true; t.userData.shared = false; m[k] = t; } return new THREE.MeshStandardMaterial({ ...m, roughness: 1, ...extra }); };
  let floorMat, wallMat = undefined;
  if (A?.textures?.wood_floor) floorMat = tiled(A.textures.wood_floor, [2.5 * ROOM.w / 5, 2.5 * ROOM.d / 5], { roughness: 0.9 });
  else { floorMat = M.floor.clone(); for (const k of ['map', 'bumpMap']) if (M.floor[k]) { floorMat[k] = M.floor[k].clone(); floorMat[k].repeat.set(M.floor[k].repeat.x * ROOM.w / 5, M.floor[k].repeat.y * ROOM.d / 5); } }
  if (A?.textures?.painted_plaster_wall) { wallMat = tiled(A.textures.painted_plaster_wall, [3.5, 1.3], { color: 0xF2EEE7 }); wallMat.map = null; wallMat.normalScale.set(0.6, 0.6); }
  const shell = P.roomShell({ w: ROOM.w, d: ROOM.d, h: ROOM.h, floorMat, window: WINDOW, ...(wallMat ? { wallMat } : {}) });
  if (A?.hdri) { for (const t of shell.trees) t.removeFromParent(); shell.ground?.removeFromParent(); } // the photo has its own
  // Contact shadows under whatever stands on the floor; sync() redraws them when the layout changes.
  R.addContactShadows?.({ w: ROOM.w, d: ROOM.d });
  // Skirting and crown on the right and front walls too, as in Home: they hide with their walls, a few mm lower than
  // the shell's so no two trims share a face in a corner.
  for (const [th, ty] of [[0.098, 0.049], [0.057, ROOM.h - 0.0295]]) {
    P.onWall(P.flatNormals(P.box(0.02, th, ROOM.d, M.trim, HX - 0.01, ty, 0), -1, 0, 0), -1, 0, -HX);
    P.onWall(P.flatNormals(P.box(ROOM.w - 0.04, th, 0.02, M.trim, 0, ty, HZ - 0.01), 0, 0, -1), 0, -1, -HZ);
  }

  // The hub on a small stand, so a 14 cm box reads from across an 8 m room; the whole stand is its tap target.
  // With assets the stand is a real oak side table (Poly Haven side_table_01, 50 × 40 cm at this scale).
  const hub = (() => {
    let parts, topY = 0.45;
    const table = A?.copy?.('side_table_01');
    if (table) {
      table.scale.setScalar(0.9); table.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(table), c = b.getCenter(new THREE.Vector3());
      table.position.set(-c.x, -b.min.y, -c.z); topY = b.max.y - b.min.y; R.scene.add(table); parts = [table];
    } else {
      const top = P.box(0.42, 0.03, 0.42, M.woodLight, 0, 0.435, 0, 0.008);
      const legs = mergeMeshes(THREE, [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => P.box(0.03, 0.42, 0.03, M.black, sx * 0.18, 0.21, sz * 0.18)), M.black, { consume: true });
      parts = [top, legs];
    }
    const unit = P.hub(0, topY, 0);
    const root = P.group(...parts, unit.group);
    R.addPickable(root, 'hub');
    return { root, ledMat: unit.ledMat, hi: null, shells: null, cut: false };
  })();

  // The workbench (layout.js DESK): a steel-framed lab bench with a lower shelf, its top under the event's desk cover
  // (DESK_COVER): the picture over the whole top, the front block at the front edge (+z) reading from in front of the
  // desk and each other block facing out from its own edge, as on the real cloth, which hangs a few cm over the edges.
  // Floor devices over it stand on the cloth; an edge-kit module there leaves its own little bench out (place below).
  const desk = (() => {
    const T = DESK.top, mat = 0.004, board = 0.04, legH = T - mat - board;
    const steel = new THREE.MeshStandardMaterial({ color: 0x8E979E, metalness: 0.85, roughness: 0.35 });
    const wood = new THREE.MeshStandardMaterial({ color: 0xD9C8A9, roughness: 0.6 });
    const photo = assets?.images?.desk_cover ?? null;
    const cloth = new THREE.MeshStandardMaterial({ color: photo ? 0xFFFFFF : DESK_COVER.navy, map: photo, roughness: 0.95 });
    const hem = new THREE.MeshStandardMaterial({ color: DESK_COVER.navy, roughness: 0.95 });
    const top = P.box(DESK.w, board, DESK.d, wood, 0, T - mat - board / 2, 0, 0.01); top.name = 'workbench_top';
    // a box's top face shows the whole picture, its top edge at the back (-z), so the other faces are the plain hem colour
    const pad = new THREE.Mesh(new THREE.BoxGeometry(DESK.w + 0.004, mat, DESK.d + 0.004), [hem, hem, cloth, hem, hem, hem]);
    pad.position.set(0, T - mat / 2, 0); pad.receiveShadow = true; pad.name = 'workbench_cover';
    const sk = DESK_COVER.skirt, skirt = mergeMeshes(THREE, [
      P.box(DESK.w + 0.008, sk, 0.003, hem, 0, T - sk / 2, DESK.d / 2 + 0.0035), P.box(DESK.w + 0.008, sk, 0.003, hem, 0, T - sk / 2, -DESK.d / 2 - 0.0035),
      P.box(0.003, sk, DESK.d + 0.008, hem, DESK.w / 2 + 0.0035, T - sk / 2, 0), P.box(0.003, sk, DESK.d + 0.008, hem, -DESK.w / 2 - 0.0035, T - sk / 2, 0),
    ], hem, { consume: true }); skirt.name = 'workbench_cover_hem';
    // four corner legs, and a middle pair on a desk over 2.6 m long (a 3.2 m top would sag between corners)
    const legX = DESK.w > 2.6 ? [-1, 0, 1] : [-1, 1];
    const legs = legX.flatMap((sx) => [-1, 1].map((sz) => P.box(0.05, legH, 0.05, steel, sx * (DESK.w / 2 - 0.06), legH / 2, sz * (DESK.d / 2 - 0.06))));
    const rails = [-1, 1].map((sz) => P.box(DESK.w - 0.12, 0.04, 0.03, steel, 0, T - mat - board - 0.03, sz * (DESK.d / 2 - 0.06)));
    const frame = mergeMeshes(THREE, [...legs, ...rails], steel, { consume: true }); frame.name = 'workbench_frame';
    const shelf = P.box(DESK.w - 0.14, 0.025, DESK.d - 0.14, wood, 0, 0.18, 0); shelf.name = 'workbench_shelf';
    const root = P.group(top, pad, skirt, frame, shelf); root.name = 'workbench'; root.position.set(DESK.x, 0, DESK.z);
    return root;
  })();

  const objs = new Map(); // id → { type, holder, root, model, lights, idle, hi, shells, cut }
  let order = [], litKey = null; // the layout's device ids in order; what the slots were last dealt for
  function dealSlots() {
    const lights = []; let key = '';
    for (const id of order) for (const L of objs.get(id)?.lights ?? []) { lights.push(L); key += L.intensity > 0.001 ? '1' : '0'; }
    if (key === litKey) return;
    litKey = key;
    const give = dealLights(lights); for (const L of lights) L.visible = give.has(L);
  }

  // A small wall or ceiling device is a few pixels wide from across the room, too small for a fingertip: an unseen box
  // round it (at least TAP_MIN across its face) is part of its tap target, so a tap near it picks it. It sits on the
  // device's side of the wall (z 0 to the model's depth, or at least TAP_DEPTH), so it never reaches into the room.
  const TAP_MIN = 0.4, TAP_DEPTH = 0.1;
  function tapProxy(root, mount) {
    if (mount === 'floor') return;
    root.updateWorldMatrix(true, true);
    const b = new THREE.Box3().setFromObject(root); if (b.isEmpty()) return;
    const sz = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3());
    const wall = mount === 'wall';
    if (wall ? sz.x >= TAP_MIN && sz.y >= TAP_MIN : sz.x >= TAP_MIN && sz.z >= TAP_MIN) return; // already a fingertip's size
    const w = Math.max(sz.x, TAP_MIN), h = wall ? Math.max(sz.y, TAP_MIN) : Math.max(sz.y, TAP_DEPTH), dp = wall ? Math.max(sz.z, TAP_DEPTH) : Math.max(sz.z, TAP_MIN);
    const p = new THREE.Mesh(new THREE.BoxGeometry(w, h, dp), new THREE.MeshBasicMaterial({ visible: false }));
    p.position.set(c.x, wall ? c.y : b.max.y - h / 2, wall ? dp / 2 : c.z); // wall: z from 0 · ceiling: down from the top of the model
    p.visible = false; p.castShadow = p.receiveShadow = false; p.userData.proxy = p.userData.noAO = p.userData.noHighlight = true;
    root.add(p);
  }
  function add(d, ui) {
    const model = ui.model({ THREE, P, M, A });
    tapProxy(model.root, typeOf(d.type)?.mount);
    const holder = new THREE.Group(); holder.add(model.root); R.scene.add(holder);
    R.addPickable(model.pick || model.root, d.id);
    const o = { type: d.type, holder, root: model.root, model, lights: [], idle: null, hi: null, shells: null, cut: false };
    model.root.traverse((x) => { if (x.isLight) o.lights.push(x); });
    objs.set(d.id, o);
    return o;
  }
  // What a kit module shows where it stands: never its own little bench (layout.js keeps it on the desk or a car), and
  // on the robot car only the module itself (mechanical only: no breadboard, jumper wires or the camera's monitor).
  const DESK_HIDE = ['bench_top', 'bench_frame'];
  const CAR_HIDE = [...DESK_HIDE, 'breadboard', 'breadboard_channel', 'breadboard_rail_red', 'breadboard_rail_blue', 'breadboard_led', 'jumper_wires', 'monitor'];
  function showFor(o, where) {
    const hide = new Set(where === 'car' ? CAR_HIDE : where === 'desk' ? DESK_HIDE : []);
    o.root.traverse((x) => { if (CAR_HIDE.includes(x.name)) x.visible = !hide.has(x.name); });
  }
  // The module's shown parts in its holder's frame, once: where a slot's anchor point is on it. A model can name its own
  // (root.userData.mountBox [x0, y0, z0, x1, y1, z1]: the ultrasonic, whose bracket reaches back over its bench).
  function carBox(o) {
    if (o.carBox) return o.carBox;
    const mb0 = o.root.userData.mountBox;
    if (Array.isArray(mb0)) return (o.carBox = new THREE.Box3(new THREE.Vector3(...mb0.slice(0, 3)), new THREE.Vector3(...mb0.slice(3))));
    const h = o.holder, keep = [h.position.clone(), h.rotation.clone()];
    h.position.set(0, 0, 0); h.rotation.set(0, 0, 0); h.updateMatrixWorld(true);
    const b = new THREE.Box3(), mb = new THREE.Box3();
    o.root.traverse((m) => {
      if (!m.isMesh || m.userData.proxy || m.userData.fx) return;
      for (let a = m; a && a !== h; a = a.parent) if (!a.visible) return;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      b.union(mb.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld));
    });
    h.position.copy(keep[0]); h.rotation.copy(keep[1]);
    return (o.carBox = b);
  }
  function place(o, d, mount, ui, layout) {
    const h = o.holder; o.reach = null; // its bounds, for skipping it off screen (update): found again where it now is
    const q = d.mount && (layout?.props ?? []).find((x) => x.id === d.mount.to), slot = q && slotOf(d.mount.slot);
    if (slot) {
      // in its slot on the robot car: the slot's anchor point of the module on the slot, turned as the car and slot are
      showFor(o, 'car');
      const b = carBox(o), sp = slotPose(q, slot), a = (sp.rot * Math.PI) / 180, base = surfaceUnder(q)?.top ?? 0;
      const ax = (b.min.x + b.max.x) / 2, az = slot.anchor === 'back' ? b.min.z : (b.min.z + b.max.z) / 2, ay = slot.anchor === 'back' ? (b.min.y + b.max.y) / 2 : b.min.y;
      h.position.set(sp.x - (ax * Math.cos(a) + az * Math.sin(a)), base + sp.y - ay, sp.z - (-ax * Math.sin(a) + az * Math.cos(a)));
      h.rotation.set(0, a, 0);
      return;
    }
    if (mount === 'wall') {
      const left = d.rot === 90;
      h.position.set(d.x, ui.mountY ?? 1.4, d.z); h.rotation.set(0, left ? Math.PI / 2 : 0, 0);
      if (left) P.onWall(o.root, 1, 0, -HX); else P.onWall(o.root, 0, 1, -HZ);
    } else {
      // an edge-kit module leaves its own bench out (its parts sit BENCH_TOP up) and stands on the desk's mat (off it only
      // for a moment, beside a car slot mid-drag: then on the floor); anything else stands on the desk or the floor
      const on = surfaceUnder(d), kit = !!o.root.getObjectByName('bench_top'), base = on ? on.top : 0;
      showFor(o, on || kit ? 'desk' : 'floor');
      h.position.set(d.x, mount === 'ceiling' ? ROOM.h : kit ? base - BENCH_TOP + (ui.deskLift ?? 0) : base + (on ? ui.deskLift ?? 0 : 0), d.z); h.rotation.set(0, (d.rot * Math.PI) / 180, 0);
    }
  }
  function drop(id) {
    const o = objs.get(id); if (!o) return;
    R.removePickable(id); R.unping?.(id);
    o.holder.visible = false; o.holder.removeFromParent();
    // its meshes' own geometry (never a sprite's: three shares one geometry across every sprite, labels and glows too)
    o.holder.traverse((x) => { if (x.isMesh && !x.userData.isShell && !x.geometry.userData.shared) x.geometry.dispose(); }); // never a loaded model's (assets.js: shared by its copies)
    // its own materials and their maps (a screen's CanvasTexture); never the shared M ones, nor a texture tagged shared (the LED glow)
    const shared = new Set(Object.values(M)), kept = new Set();
    for (const m of shared) for (const k of MAPS) if (m?.[k]) kept.add(m[k]);
    o.holder.traverse((x) => {
      for (const m of [].concat(x.material || [])) {
        if (shared.has(m) || m.userData.shared) continue;
        for (const k of MAPS) { const t = m[k]; if (t?.dispose && !kept.has(t) && !t.userData.shared) t.dispose(); }
        m.dispose();
      }
    });
    R.pruneTwins?.(); // the renderer's shadow twins of this device's wall-hung meshes
    objs.delete(id); fx.drop(id);
  }

  // The robot car chassis (assembly.js): props of the layout, each with a marker per slot (hidden: slotHints shows them).
  const props = new Map(); // id → { root, marks: Map(slot name → mesh) }
  function syncProps(layout) {
    const want = new Map((layout.props ?? []).map((q) => [q.id, q]));
    for (const [id, o] of [...props]) if (!want.has(id)) { R.removePickable(id); o.root.removeFromParent(); props.delete(id); }
    for (const q of want.values()) {
      let o = props.get(q.id);
      if (!o) {
        const { root } = chassisModel({ THREE }), marks = new Map();
        for (const sl of CHASSIS.slots) { const m = slotMarker(THREE, sl); root.add(m); marks.set(sl.name, m); }
        R.scene.add(root); R.addPickable(root, q.id);
        o = { root, marks }; props.set(q.id, o);
      }
      o.root.position.set(q.x, surfaceUnder(q)?.top ?? 0, q.z); o.root.rotation.set(0, (q.rot * Math.PI) / 180, 0);
    }
  }
  // While a module is dragged: the free slots that take it, the one it would snap to brighter. [] hides them all.
  function slotHints(list = []) {
    for (const [id, o] of props) for (const [name, m] of o.marks) {
      const h = list.find((x) => x.prop === id && x.slot === name);
      m.visible = !!h; if (h) { m.material.color.setHex(h.near ? 0xAAF86D : 0x29EEE5); m.material.opacity = h.near ? 1 : 0.6; m.scale.setScalar(h.near ? 1.3 : 1); }
    }
  }

  function sync(layout) {
    hub.root.position.set(layout.hub.x, 0, layout.hub.z);
    syncProps(layout);
    const want = new Map(layout.devices.map((d) => [d.id, d]));
    for (const [id, o] of [...objs]) if (want.get(id)?.type !== o.type) drop(id);
    order = [];
    for (const d of layout.devices) {
      const t = typeOf(d.type), ui = DEVICE_UI[d.type]; if (!t || !ui) continue;
      const o = objs.get(d.id) || add(d, ui);
      place(o, d, t.mount, ui, layout); order.push(d.id);
    }
    litKey = null; dealSlots();
    if (R.contact) R.contact.dirty = true; // devices moved, came or went: their contact shadows follow
    shownLayout = layout; measureDue = true; // measure the scene sensors again at the next frame
  }

  // A tapped device's highlight pulse (parts.js highlighter), made on its first focus: its shells are a second mesh per
  // part, so a room nobody taps carries none. reset() cuts the pulses still running; the next focus brings them back.
  const entry = (id) => (id === 'hub' ? hub : objs.get(id));
  function focus(id, hex) {
    const o = entry(id); if (!o) return;
    if (!o.hi) { o.hi = P.highlighter({ [id]: [o.root] }); o.shells = []; o.root.traverse((x) => { if (x.userData.isShell) o.shells.push(x); }); }
    o.cut = false; o.hi.focus(id, hex);
  }
  const pulse = (o) => { if (!o.hi) return; o.hi.update(); if (o.cut) for (const s of o.shells) s.visible = false; };

  // The scene sensors (measure.js: the ultrasonic's distance, what the AI camera sees) are measured here, every
  // MEASURE_S and at once after the room changed, and their models show what was measured: in every scene (Build your
  // own, the edge kit, the Virtual lab) and mode, with or without a live session, what the beam and the monitor show is
  // what is in front of the sensor. A value set by hand (manual), an offline or faulty sensor shows its state as it is.
  // The page still sends the measurements to the server in Run mode (mount.js measureTick); measured(id) gives them to a
  // scene that sends them itself.
  const MEASURE_S = 0.5;
  let shownLayout = null, measureDue = true, measuredAt = -Infinity;
  const measured = new Map(); // id → { field: value } (a new object only when a value changes)
  function remeasure(t) {
    if (!shownLayout || !needsScene(shownLayout)) { measured.clear(); return; }
    measureDue = false; measuredAt = t;
    const seen = new Set();
    for (const m of measureScene({ THREE, scene: R.scene, layout: shownLayout, objectFor: (id) => objs.get(id)?.holder ?? null, hubObject: hub.root })) {
      seen.add(m.id); const cur = measured.get(m.id);
      if (cur?.[m.field] !== m.value) measured.set(m.id, { ...cur, [m.field]: m.value });
    }
    for (const id of [...measured.keys()]) if (!seen.has(id)) measured.delete(id);
  }
  // What a device's model shows: its state, with what was measured over it unless set by hand or not reading. Cached
  // per device (a new object only when the state or the measurement changes).
  const reads = (s) => s && !s.manual && s.status !== 'offline' && s.status !== 'fault';
  function shownState(o, id, s) {
    const m = measured.get(id); if (!m || !reads(s)) return s;
    if (o.shownFrom !== s || o.shownM !== m) { o.shownFrom = s; o.shownM = m; o.shown = { ...s, ...m }; }
    return o.shown;
  }

  // Effects over devices (effects.js): the camera's boxes, the sensors' reading tags.
  const fx = createEffects({ THREE, scene: R.scene, entries: () => objs, hubObject: hub.root });
  // Off screen, a device's model skips its update (its animation waits; it catches up from its state when seen again).
  // Only with a real renderer (the Node checks have none) and never for a model whose effects reach out of its bounds
  // (the ultrasonic's beam, the camera's view): KEEP_UPDATING. A hidden tab runs no frames at all (requestAnimationFrame).
  const KEEP_UPDATING = new Set(['kit_ultrasonic', 'kit_camera']);
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), sph = new THREE.Sphere(), bb = new THREE.Box3();
  function onScreen(o) {
    if (!o.reach) { o.holder.updateWorldMatrix(true, true); bb.setFromObject(o.holder); if (bb.isEmpty()) return true; bb.getBoundingSphere(sph); o.reach = sph.radius + sph.center.distanceTo(o.holder.position) + 0.05; } // round the holder, so a turn keeps it inside
    sph.center.copy(o.holder.position); sph.radius = o.reach;
    return frustum.intersectsSphere(sph);
  }

  return {
    sync, focus,
    update(state, t) {
      const h0 = state?.env?.hour, h = Number.isFinite(h0) ? h0 : START_HOUR; R.daylight(h);
      const env = { hour: h, sky: skyAt(h) };
      const hs = state?.hub, on = hs && (hs.status === 'online' || hs.status === 'on');
      hub.ledMat.emissiveIntensity = on ? (2.5 + Math.sin(t * 2.2) * 1.5) * (Number.isFinite(hs.led) ? hs.led : 1) : 0;
      pulse(hub);
      const cull = !!R.renderer && !!R.camera;
      if (cull) { R.camera.updateMatrixWorld(); pv.multiplyMatrices(R.camera.projectionMatrix, R.camera.matrixWorldInverse); frustum.setFromProjectionMatrix(pv); }
      if (measureDue || t - measuredAt >= MEASURE_S || t < measuredAt) remeasure(t);
      for (const [id, o] of objs) {
        const s = shownState(o, id, state?.[id] || (o.idle ||= { ...typeOf(o.type).initial, status: 'online' }));
        if (cull && !KEEP_UPDATING.has(o.type) && !onScreen(o)) { pulse(o); continue; }
        o.model.update(s, t, env); pulse(o);
      }
      fx.update(state, t, (id) => { const o = objs.get(id); return o ? shownState(o, id, state?.[id] || o.idle) : state?.[id]; });
      dealSlots();
    },
    reset() { for (const o of [hub, ...objs.values()]) if (o.hi) { o.cut = true; for (const s of o.shells) s.visible = false; } },
    objectFor: (id) => (id === 'hub' ? hub.root : objs.get(id)?.holder ?? props.get(id)?.root ?? null),
    hubObject: hub.root,
    desk, slotHints,
    effects: { get on() { return FX.on; }, set: setEffects, tagOf: fx.tagOf, boxesOf: fx.boxesOf },
    modelOf: (id) => objs.get(id)?.model ?? null,
    measured: (id) => measured.get(id) ?? null,
    pickIds: () => ['hub', ...props.keys(), ...objs.keys()],
  };
}
