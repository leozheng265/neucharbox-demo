// What the edge kit's scene sensors measure in the 3D room (their catalog `follow` entries that read "scene"): the
// ultrasonic sensor's distance to the first thing in front of it, and what the AI camera sees. The page sends each value
// to the server (live.measure → /set world.scene.<id>.<field>) while the device is not set by hand.
//   measureScene({ THREE, scene, layout, objectFor, hubObject }) → [{ id, field, value }]
// A model marks where it looks from with root.userData.kitEye = [x, y, z] (local; it looks along local +z), else the
// centre of its bounding box. Pure apart from reading the THREE objects: no DOM, no store.
import { typeOf } from './catalog.js';

export const MAX_CM = 400, MIN_CM = 2;    // HC-SR04: 2 cm to 4 m
export const CAMERA_FOV = 70;             // degrees across, about a CSI camera's
const CAMERA_RANGE = 6;                   // metres: farther objects are too small to detect
const SCENE_TYPES = new Set(['kit_ultrasonic', 'kit_camera']);

// What the camera calls a device it sees: a COCO-style object name where one fits (the Jetson's detector knows ~80),
// else the device's own English name (its catalog name before the Chinese one).
const LABELS = { soil_sensor: 'potted plant', tv: 'tv', kettle_plug: 'kettle', smart_speaker: 'speaker', robot_vacuum: 'robot vacuum', bed_sensor: 'bed', floor_lamp: 'lamp', label_printer: 'printer', printer_3d: '3d printer', hub: 'NeuCharBox' };
export function labelOf(type) {
  if (LABELS[type]) return LABELS[type];
  const name = typeOf(type)?.name ?? type;
  return name.replace(/[⺀-￿].*$/u, '').trim().toLowerCase() || type;
}

// What is shown of a device into `out` (a Box3): its visible meshes, not its hidden bench on the desk, its unseen tap
// box or its effects (kit.js fxOnly); the whole object if nothing is shown. Allocates nothing.
const shown = (m) => { for (let p = m; p; p = p.parent) if (!p.visible) return false; return true; };
let scratch = null;
export function shownBoxOf(THREE, obj, out) {
  scratch ??= new THREE.Box3(); out.makeEmpty();
  obj.traverse((m) => { if (!m.isMesh || m.userData.proxy || m.userData.fx || !shown(m)) return; if (!m.geometry.boundingBox) m.geometry.computeBoundingBox(); out.union(scratch.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld)); });
  return out.isEmpty() ? out.setFromObject(obj) : out;
}

export const needsScene =(layout) => (layout?.devices ?? []).some((d) => SCENE_TYPES.has(d.type));

// Where a scene sensor looks from, in world space, and the way it faces: { at, fwd } (its matrices up to date).
export function eyeOf(THREE, holder) {
  const root = holder.userData?.kitEye ? holder : (holder.children.find((c) => c.userData?.kitEye) ?? holder); // room3d's holder, or the model in it
  const e = root.userData?.kitEye;
  const p = Array.isArray(e) ? new THREE.Vector3(...e) : new THREE.Box3().setFromObject(root).getCenter(new THREE.Vector3()).applyMatrix4(root.matrixWorld.clone().invert());
  const fwd = new THREE.Vector3(0, 0, 1).transformDirection(root.matrixWorld);
  return { at: p.applyMatrix4(root.matrixWorld), fwd };
}

export function measureScene({ THREE, scene, layout, objectFor, hubObject }) {
  const out = [];
  const devs = layout?.devices ?? [];
  if (!devs.some((d) => SCENE_TYPES.has(d.type))) return out;
  scene.updateMatrixWorld(true);
  // the room's solid meshes: no tap proxies, highlight shells, sprites (glows, labels) or see-through effects
  // a kit module's bench is hidden on the desk (shown()); effects (userData.fx) are never solid
  const solid = (m, self) => m.isMesh && shown(m) && !m.userData.proxy && !m.userData.isShell && !m.userData.noRaycast && !m.userData.fx && !(m.material?.transparent && m.material.opacity < 0.3) && !isInside(m, self);
  const isInside = (m, root) => { for (let p = m; p; p = p.parent) if (p === root) return true; return false; };
  // what is shown of a device: where the camera sees it
  const shownBox = (obj) => shownBoxOf(THREE, obj, new THREE.Box3());
  for (const d of devs) {
    if (!SCENE_TYPES.has(d.type)) continue;
    const root = objectFor(d.id); if (!root) continue;
    const { at, fwd } = eyeOf(THREE, root);
    if (d.type === 'kit_ultrasonic') {
      const meshes = []; scene.traverse((m) => { if (solid(m, root)) meshes.push(m); });
      const ray = new THREE.Raycaster(at, fwd, 0.01, MAX_CM / 100);
      const hit = ray.intersectObjects(meshes, false)[0];
      const cm = hit ? Math.round(Math.min(MAX_CM, Math.max(MIN_CM, hit.distance * 100))) : MAX_CM;
      out.push({ id: d.id, field: 'distance_cm', value: cm });
    } else {
      // every other device (and the hub) whose centre is inside the camera's view cone and range, nearest first
      const half = (CAMERA_FOV / 2) * (Math.PI / 180), seen = [];
      const look = (obj, type) => {
        if (!obj) return;
        const c = shownBox(obj).getCenter(new THREE.Vector3()), v = c.sub(at), dist = v.length();
        if (dist < 0.05 || dist > CAMERA_RANGE) return;
        if (v.normalize().dot(fwd) < Math.cos(half)) return;
        seen.push({ dist, label: labelOf(type) });
      };
      for (const o of devs) if (o.id !== d.id) look(objectFor(o.id), o.type);
      look(hubObject, 'hub');
      seen.sort((a, b) => a.dist - b.dist);
      const labels = [...new Set(seen.map((s) => s.label))];
      let text = '';
      for (const l of labels) { const next = text ? `${text}, ${l}` : l; if (next.length > 120) break; text = next; }
      out.push({ id: d.id, field: 'objects', value: text || 'none' });
    }
  }
  return out;
}
