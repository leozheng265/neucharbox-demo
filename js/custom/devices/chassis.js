// The robot car chassis (assembly.js CHASSIS), as the hackathon cars: a four-wheel kit with an orange lower plate,
// four yellow gear motors, black tyres on yellow hubs, brass standoffs and a white deck plate on top, and a small black
// bracket at the front for the ultrasonic sensor. Static (it does not drive). Drawn at KIT_SCALE × real size like the
// modules: about 26 × 14 cm real, 78 × 42 cm here (60 cm across the wheels). Faces +z; it stands on y = 0.
//   chassisModel({ THREE }) → { root }   ·   slotMarker(THREE, slot) → a ring that shows a free slot while a module is dragged
import { CHASSIS } from '../assembly.js';
import { mergeMeshes } from './kit.js';

export function chassisModel({ THREE }) {
  const L = CHASSIS.length, W = 0.4, R = 0.1, deck = CHASSIS.deckY;
  const std = (color, roughness = 0.5, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const orange = std(0xEE7A1E, 0.45), yellow = std(0xF2C230, 0.5), black = std(0x1B1C1E, 0.8), white = std(0xF2F1EC, 0.55), brass = std(0xC9A24A, 0.3, 0.9);
  const box = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); return m; };
  const cyl = (r, h, mat, x, y, z, seg = 24) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), mat); m.position.set(x, y, z); return m; };
  const parts = [];
  // the lower plate, just over the axles, and the deck plate on four standoffs
  const lower = box(W, 0.009, L - 0.02, orange, 0, R + 0.02, 0); lower.name = 'chassis_plate';
  const top = box(W - 0.02, 0.009, L - 0.08, white, 0, deck - 0.0045, -0.02); top.name = 'chassis_deck';
  const posts = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => cyl(0.009, deck - R - 0.03, brass, sx * (W / 2 - 0.04), (deck + R + 0.02) / 2, sz * (L / 2 - 0.1), 10));
  const standoffs = mergeMeshes(THREE, posts, brass, { consume: true }); standoffs.name = 'chassis_standoffs';
  // four gear motors under the plate, an axle each out to its wheel
  const motorParts = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    motorParts.push(box(0.17, 0.056, 0.066, yellow, sx * 0.105, R, sz * 0.24));
    const ax = cyl(0.008, 0.06, white, sx * (W / 2 + 0.01), R, sz * 0.24, 8); ax.rotation.z = Math.PI / 2; motorParts.push(ax);
  }
  const motors = mergeMeshes(THREE, motorParts, yellow, { consume: true }); motors.name = 'gear_motors';
  // wheels: a black tyre with tread and a yellow hub
  const wheelParts = [], hubParts = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (W / 2 + 0.05), z = sz * 0.24;
    const t = cyl(R, 0.08, black, x, R, z, 28); t.rotation.z = Math.PI / 2; wheelParts.push(t);
    for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2, tr = box(0.082, 0.012, 0.03, black, x, R + Math.sin(a) * R, z + Math.cos(a) * R); tr.rotation.x = -a; wheelParts.push(tr); }
    const h = cyl(R * 0.55, 0.084, yellow, x, R, z, 20); h.rotation.z = Math.PI / 2; hubParts.push(h);
  }
  const tyres = mergeMeshes(THREE, wheelParts, black, { consume: true }); tyres.name = 'tyres';
  const hubs = mergeMeshes(THREE, hubParts, yellow, { consume: true }); hubs.name = 'wheel_hubs';
  // the ultrasonic's bracket at the front edge, and a battery box under the deck
  const bracket = box(0.16, 0.08, 0.008, black, 0, R + 0.03, L / 2 - 0.004); bracket.name = 'front_bracket';
  const battery = box(0.2, 0.05, 0.1, black, 0, R + 0.05, -0.12); battery.name = 'battery_box';
  parts.push(lower, top, standoffs, motors, tyres, hubs, bracket, battery);
  const root = new THREE.Group(); root.name = 'chassis';
  for (const m of parts) { m.castShadow = m.receiveShadow = true; root.add(m); }
  return { root };
}

// A free slot's marker: a thin ring on the deck (or upright against the bracket for the front slot); hidden until a
// module that fits is being dragged. Not solid: measuring and picking leave it out.
export function slotMarker(THREE, slot) {
  const mat = new THREE.MeshBasicMaterial({ color: 0x29EEE5, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide });
  const m = new THREE.Mesh(new THREE.RingGeometry(0.05, 0.07, 32), mat);
  if (slot.anchor === 'back') m.position.set(slot.x, slot.y, slot.z + 0.01); else { m.rotation.x = -Math.PI / 2; m.position.set(slot.x, slot.y + 0.004, slot.z); }
  m.visible = false; m.renderOrder = 3; m.castShadow = false;
  m.userData.noRaycast = m.userData.noAO = m.userData.noHighlight = true; m.name = `slot_${slot.name}`;
  m.raycast = () => {};
  return m;
}
