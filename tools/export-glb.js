// The edge kit's models as binary glTF (tools/export-glb.html; run by tools/export-glb.mjs). For each of the 15 kit
// types: the module and its own parts (breadboard, jumper wires, the camera's Jetson and monitor) without the lab
// bench, at about real size in metres (the 3D room draws modules at KIT_SCALE × real size; this file scales them back
// down), its base at y = 0, facing +z. The robot car chassis (assembly.js) the same way, its slots in its extras. Then
// the preset room (presets.js edgeKitLayout) as the room shows it: the 8 × 6 × 2.8 m shell, the hub on its stand, the
// workbench with the modules and the robot car on it (three modules mounted), at the room's own scale.
// Each device's root node carries the catalog's description in its glTF `extras`: type id, English and Chinese name,
// category, mount, its state fields (with the values shown in the file), what can be set by hand, and its actions
// (verb, kind, description, JSON-schema parameters), so a reader of the file knows what the device does on the box.
// Canvas textures (labels, displays, the breadboard) are baked into the file as PNG. Every file is read back with
// GLTFLoader before it is kept.
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as partsMod from '../js/engine/parts.js';
import { DEVICE_UI } from '../js/custom/devices/index.js';
import { KIT_SCALE, BENCH_TOP } from '../js/custom/devices/edgebench.js';
import { typeOf, CATALOG } from '../js/custom/catalog.js';
import { EDGE_KIT_TYPES, edgeKitLayout } from '../js/custom/presets.js';
import { createRoom3d } from '../js/custom/room3d.js';
import { DESK } from '../js/custom/layout.js';
import { CHASSIS } from '../js/custom/assembly.js';
import { chassisModel } from '../js/custom/devices/chassis.js';
import { FX } from '../js/custom/devices/kit.js';

FX.on = false; // the files hold the devices, not the page's effects (sound rings, beams, halos, tags: kit.js fxOnly)

const logEl = document.getElementById('log');
const log = (s) => { logEl.textContent += `\n${s}`; };
const post = new URLSearchParams(location.search).has('post'); // tools/export-glb.mjs: send each file back to it

// What the files show: the catalog's initial state, online, with the outputs doing something visible.
const SHOW = {
  kit_pump: { on: true }, kit_led: { on: true, color: 'green' }, kit_tm1637: { on: true, number: 1234 },
  kit_oled: { on: true, text: 'Hello NeuCharBox' }, kit_stepper: { angle: 45 }, kit_buzzer: { on: false },
  kit_camera: { objects: 'speaker, anemometer' },
};
const stateOf = (type) => ({ ...typeOf(type).initial, status: 'online', ...(SHOW[type] ?? {}) });

// The box's functions per type (ncb/live-edge, its feat/edge-kit Kit…AppService classes; edge-kit-交接.md).
const BOX = {
  kit_pump: ['KitPumpAppService', 'TurnOn', 'TurnOff'], kit_led: ['KitLedAppService', 'TurnOn', 'TurnOff', 'SetColor'],
  kit_tm1637: ['KitTm1637AppService', 'Show', 'Clear'], kit_stepper: ['KitStepperAppService', 'Rotate', 'GoTo', 'SetSpeed', 'Stop'],
  kit_buzzer: ['KitBuzzerAppService', 'TurnOn', 'TurnOff', 'Beep'], kit_speaker: ['KitSpeakerAppService', 'Play', 'Stop'], kit_oled: ['KitOledAppService', 'Show', 'Clear'],
  kit_hall: ['KitHallAppService', 'Read'], kit_light: ['KitLightAppService', 'Read'], kit_mic: ['KitMicAppService', 'Read'], kit_mpu6050: ['KitMpu6050AppService', 'Read'],
  kit_dht11: ['KitDht11AppService', 'Read'], kit_tds: ['KitTdsAppService', 'Read'], kit_camera: ['KitCameraAppService', 'Read'], kit_ultrasonic: ['KitUltrasonicAppService', 'Read'],
};
// "Water pump 抽水泵" → English and Chinese
const splitName = (n) => { const i = n.search(/[⺀-￿]/u); return i < 0 ? { en: n.trim(), zh: '' } : { en: n.slice(0, i).trim(), zh: n.slice(i).trim() }; };
function extrasFor(type, id, state) {
  const t = typeOf(type), { en, zh } = splitName(t.name);
  return {
    neucharbox: {
      id, type, name: en, nameZh: zh, category: t.category, mount: t.mount, ref: t.ref,
      state: Object.fromEntries(Object.entries(state).filter(([k]) => k !== 'status')),
      handEdits: (t.edit ?? []).map((e) => ({ field: e.field, kind: e.kind, ...(e.min != null ? { min: e.min } : {}), ...(e.max != null ? { max: e.max } : {}) })),
      actions: (t.actions ?? []).map((a) => ({ verb: a.verb, kind: a.kind, description: String(a.description ?? '').replaceAll('{ref}', t.ref).replaceAll('{name}', en), parameters: a.parameters })),
      boxFunctions: BOX[type] ? { service: `LiveEdgeDevice.AppServices.${BOX[type][0]}`, functions: [...BOX[type].slice(1), 'GetState'] } : null, // ncb/live-edge: what the box AI calls
    },
  };
}

// Names for what the models leave unnamed, from what each mesh is: a display, a printed label, the merged parts…
const hex = (c) => c.getHexString();
function nameParts(root, id) {
  const used = new Map(), uniq = (n) => { const k = used.get(n) ?? 0; used.set(n, k + 1); return k ? `${n}_${k + 1}` : n; };
  root.traverse((o) => {
    if (o === root) return;
    let n = o.name;
    if (!n) {
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (o.isLight) n = 'status_light';
      else if (!o.isMesh) n = 'group';
      else if (m?.map && m?.emissiveMap) n = 'screen';
      else if (m?.map) n = 'printed_label';
      else if (m?.vertexColors) n = m.metalness > 0.5 ? 'metal_parts' : 'parts';
      else if (m?.transparent) n = 'clear_cover';
      else if (m?.emissiveIntensity > 0 && m.emissive && m.emissive.getHex() !== 0) n = 'lit_part';
      else n = `part_${m?.color ? hex(m.color) : 'mesh'}`;
    }
    o.name = uniq(`${id}_${n}`.replace(/[^\w.-]+/g, '_'));
  });
}
// Only the root's extras: the models keep working data in userData (tap proxies, the camera's eye), not for the file.
function cleanUserData(root, extras) {
  root.traverse((o) => { o.userData = {}; });
  root.userData = extras;
}

const exporter = new GLTFExporter(), loader = new GLTFLoader();
async function toGlb(input, maxTextureSize = 1024) {
  return exporter.parseAsync(input, { binary: true, onlyVisible: true, maxTextureSize });
}
// Read back: the file parses, has meshes, and its device roots carry their extras.
async function check(name, buf, ids) {
  const g = await loader.parseAsync(buf.slice(0), '');
  let meshes = 0, tris = 0; const found = new Set();
  g.scene.traverse((o) => {
    if (o.isMesh) { meshes++; const geo = o.geometry; tris += (geo.index ? geo.index.count : geo.attributes.position.count) / 3; }
    if (o.userData?.neucharbox?.type) found.add(o.userData.neucharbox.id);
  });
  const missing = ids.filter((i) => !found.has(i));
  if (!meshes || missing.length) throw new Error(`${name}: ${meshes} meshes, extras missing on ${missing.join(', ') || '–'}`);
  const box = new THREE.Box3().setFromObject(g.scene), size = box.getSize(new THREE.Vector3());
  return { meshes, triangles: Math.round(tris), size: size.toArray().map((v) => Math.round(v * 1000) / 1000) };
}

async function save(name, buf, info) {
  log(`${name}: ${(buf.byteLength / 1024).toFixed(0)} KB · ${info.meshes} meshes · ${info.triangles} triangles · ${info.size.join(' × ')} m`);
  if (post) {
    const r = await fetch(`/__export/${encodeURIComponent(name)}`, { method: 'POST', body: buf, headers: { 'x-info': JSON.stringify(info) } });
    if (!r.ok) throw new Error(`${name}: the runner answered ${r.status}`);
  } else {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([buf], { type: 'model/gltf-binary' })); a.download = name; a.textContent = name;
    document.body.append(a, document.createElement('br'));
  }
}

const M = partsMod.materials();
// One device on its own: built in a scene of its own, the bench left out, scaled back to real size.
async function exportDevice(type) {
  const scene = new THREE.Scene(), P = partsMod.parts(scene, M), state = stateOf(type);
  const model = DEVICE_UI[type].model({ THREE, P, M, A: null });
  model.update?.(state, 1, { hour: 12, sky: 1 });
  for (const n of ['bench_top', 'bench_frame']) model.root.getObjectByName(n)?.removeFromParent();
  model.root.traverse((o) => { if (o.userData?.proxy) o.visible = false; });
  const root = new THREE.Group(); root.name = type;
  root.scale.setScalar(1 / KIT_SCALE); root.position.y = -BENCH_TOP / KIT_SCALE; // the module's base (the bench top) at y = 0
  root.add(model.root); model.root.name = `${type}_model`;
  nameParts(model.root, type);
  cleanUserData(root, { ...extrasFor(type, type, state), drawnScale: KIT_SCALE, note: 'Exported at 1/drawnScale of the 3D room size: about real size, in metres. The Jetson and its monitor were drawn smaller than drawnScale, so they come out smaller than real.' });
  const out = new THREE.Scene(); out.name = type; out.add(root);
  const buf = await toGlb(out);
  return { buf, info: await check(type, buf, [type]) };
}

// The preset room as the 3D page builds it without its photographed assets (so the file stays small), but with the
// event's desk cover on the workbench (assets/images/desk_cover.jpg, kept a JPEG in the file).
async function exportRoom() {
  const scene = new THREE.Scene(), P = partsMod.parts(scene, M);
  const noop = () => {};
  const R = { THREE, scene, addPickable: noop, removePickable: noop, unping: noop, pruneTwins: noop, contact: null, daylight: noop, useSky: noop, lights: null, addContactShadows: noop };
  const cover = await new THREE.TextureLoader().loadAsync('../assets/images/desk_cover.jpg');
  cover.colorSpace = THREE.SRGBColorSpace; cover.userData.mimeType = 'image/jpeg';
  const room = createRoom3d({ R, P, M, THREE, assets: { images: { desk_cover: cover } } });
  const L = edgeKitLayout(); room.sync(L);
  const state = Object.fromEntries(L.devices.map((d) => [d.id, stateOf(d.type)]));
  state.hub = { status: 'online', led: 1 }; state.env = { hour: 12 };
  room.update(state, 1);
  scene.traverse((o) => { if (o.userData?.proxy) o.visible = false; });
  // only the room: the trees and the ground the page shows through the window stay out
  scene.updateMatrixWorld(true);
  const out = [];
  scene.traverse((o) => { if (!o.isMesh) return; const b = new THREE.Box3().setFromObject(o), c = b.getCenter(new THREE.Vector3()); if (Math.abs(c.x) > 4.3 || Math.abs(c.z) > 3.3 || b.max.y < -0.02) out.push(o); });
  for (const o of out) o.removeFromParent();
  const ids = [];
  for (const d of L.devices) {
    const h = room.objectFor(d.id); h.name = d.id; ids.push(d.id);
    nameParts(h, d.id);
    cleanUserData(h, { ...extrasFor(d.type, d.id, state[d.id]), layout: { x: d.x, z: d.z, rotDeg: d.rot, ...(d.mount ? { mountedOn: d.mount.to, slot: d.mount.slot } : {}) } });
  }
  const hub = room.hubObject ?? room.objectFor('hub'); if (hub) { hub.name = 'neucharbox_hub'; nameParts(hub, 'hub'); cleanUserData(hub, { neucharbox: { id: 'hub', name: 'NeuCharBox', nameZh: 'NeuCharBox 盒子' } }); }
  scene.traverse((o) => { if (!ids.includes(o.name) && o.name !== 'neucharbox_hub' && !o.name) o.name = o.isMesh ? 'room_shell_part' : o.isLight ? 'room_light' : ''; });
  for (const c of scene.children) if (!ids.includes(c.name) && c.name !== 'neucharbox_hub') { c.traverse((o) => { o.userData = {}; }); if (!c.name || c.name === 'room_shell_part') c.name = 'room'; }
  for (const q of L.props ?? []) { const o = room.objectFor(q.id); o.name = q.id; o.userData = chassisExtras(q.id, L.devices.filter((d) => d.mount?.to === q.id)); } // the robot car and what is mounted on it
  scene.name = 'edge-kit-room';
  scene.userData = { neucharbox: { room: { width: 8, depth: 6, height: 2.8, units: 'm' }, workbench: { ...DESK, units: 'm', node: 'workbench' }, layout: 'presets.js edgeKitLayout()', devices: ids } };
  const buf = await toGlb(scene, 512); // the floor's and walls' grain at 512 px: a quarter of the file at 1024
  return { buf, info: await check('edge-kit-room', buf, ids) };
}

// The robot car chassis (assembly.js): not a device, a prop the modules mount on. Its extras list its slots, what each
// takes, and (in the room) what is in them.
function chassisExtras(id, mounted = []) {
  const [en, zh] = [CHASSIS.name.replace(/[\u2E80-\uFFFF].*$/u, '').trim(), CHASSIS.name.replace(/^[^\u2E80-\uFFFF]*/u, '').trim()];
  return {
    neucharbox: {
      id, type: CHASSIS.type, name: en, nameZh: zh, category: 'Edge kit', prop: true,
      note: 'A static robot car chassis (no box functions, not an edge device). Modules mount in its slots; each stays its own device.',
      slots: CHASSIS.slots.map((sl) => ({ name: sl.name, position: [sl.x, sl.y, sl.z], anchor: sl.anchor, accepts: sl.accepts, mounted: mounted.find((d) => d.mount.slot === sl.name)?.id ?? null })),
    },
  };
}
async function exportChassis() {
  const { root: model } = chassisModel({ THREE });
  const root = new THREE.Group(); root.name = 'chassis'; root.scale.setScalar(1 / KIT_SCALE); root.add(model); model.name = 'chassis_model';
  model.traverse((o) => { if (o.name.startsWith('slot_')) o.visible = false; });
  cleanUserData(root, { ...chassisExtras('chassis'), drawnScale: KIT_SCALE, note: 'Exported at 1/drawnScale of the 3D room size: about real size, in metres.' });
  const out = new THREE.Scene(); out.name = 'chassis'; out.add(root);
  const buf = await toGlb(out);
  const g = await loader.parseAsync(buf.slice(0), ''); let meshes = 0; g.scene.traverse((o) => { if (o.isMesh) meshes++; });
  let slots = null; g.scene.traverse((o) => { slots ||= o.userData?.neucharbox?.slots ?? null; });
  if (!meshes || slots?.length !== CHASSIS.slots.length) throw new Error('chassis: no meshes or slot extras');
  const size = new THREE.Box3().setFromObject(g.scene).getSize(new THREE.Vector3()).toArray().map((v) => Math.round(v * 1000) / 1000);
  return { buf, info: { meshes, triangles: 0, size } };
}

const done = [], failed = [];
for (const type of EDGE_KIT_TYPES) {
  try { const { buf, info } = await exportDevice(type); await save(`${type}.glb`, buf, info); done.push({ file: `${type}.glb`, bytes: buf.byteLength, ...info }); } catch (e) { failed.push(`${type}: ${e.message}`); log(`FAILED ${type}: ${e.stack || e}`); }
}
try { const { buf, info } = await exportChassis(); await save('chassis.glb', buf, info); done.push({ file: 'chassis.glb', bytes: buf.byteLength, ...info }); } catch (e) { failed.push(`chassis: ${e.message}`); log(`FAILED chassis: ${e.stack || e}`); }
try { const { buf, info } = await exportRoom(); await save('edge-kit-room.glb', buf, info); done.push({ file: 'edge-kit-room.glb', bytes: buf.byteLength, ...info }); } catch (e) { failed.push(`room: ${e.message}`); log(`FAILED room: ${e.stack || e}`); }
log(failed.length ? `${failed.length} failed` : `all ${done.length} files exported (catalog v${CATALOG.version ?? '?'})`);
window.__exportResult = { done, failed };
if (post) await fetch('/__export-done', { method: 'POST', body: JSON.stringify({ done, failed }) });
