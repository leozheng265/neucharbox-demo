// Assembly in the custom room: a robot car chassis (a prop, not a device: no state, no actions, nothing on the server)
// with fixed mount slots that edge-kit modules snap into, like the hackathon robot cars (a four-wheel orange chassis
// with a white deck: an HC-SR04 at the front, a camera on top, small sensors on the deck). Mechanical only: a mounted
// module leaves its breadboard, jumper wires and bench out (room3d.js); it stays its own device in the live session.
// Pure: no DOM, no THREE. Sizes are the room's (modules are drawn at KIT_SCALE × real size, so is the car).
//   CHASSIS  { type, name, length, width, size, deckY, slots: [{ name, x, y, z, rot, anchor, accepts }] }
//     a slot's x, y, z are in the chassis's own frame (it faces +z, y up from what it stands on); rot turns the module
//     about y from the chassis's heading; anchor says which point of the module goes on the slot: 'bottom' (the middle
//     of its underside, on the deck) or 'back' (the middle of its back, against the bumper)
//   canMount(type, slot) · mountable(type) · slotPose(prop, slot) → { x, y, z, rot } in the room · inFootprint(prop, p, pad)
export const SMALL = ['kit_dht11', 'kit_light', 'kit_mic', 'kit_mpu6050', 'kit_buzzer', 'kit_led', 'kit_tm1637', 'kit_oled', 'kit_hall'];
export const CHASSIS = {
  type: 'chassis', name: 'Robot car chassis 小车底盘', icon: 'cart',
  length: 0.78, width: 0.6, size: 0.8, deckY: 0.205, // with its wheels; the deck plate's top
  slots: [
    { name: 'front', x: 0, y: 0.12, z: 0.4, rot: 0, anchor: 'back', accepts: ['kit_ultrasonic'] },
    { name: 'top', x: 0, y: 0.205, z: 0.12, rot: 0, anchor: 'bottom', accepts: ['kit_camera'] },
    { name: 'deck_left', x: -0.11, y: 0.205, z: -0.17, rot: 0, anchor: 'bottom', accepts: SMALL },
    { name: 'deck_right', x: 0.11, y: 0.205, z: -0.17, rot: 0, anchor: 'bottom', accepts: SMALL },
    { name: 'rear', x: 0, y: 0.205, z: -0.31, rot: 0, anchor: 'bottom', accepts: ['kit_speaker', ...SMALL] },
  ],
};
export const PROP_TYPES = { chassis: CHASSIS };
export const MAX_PROPS = 3;
// Never on the car: the pump and the TDS probe belong at the water on the desk; the stepper has no place on a car deck.
export const slotOf = (name) => CHASSIS.slots.find((s) => s.name === name) ?? null;
export const canMount = (type, slot) => !!slotOf(typeof slot === 'string' ? slot : slot?.name)?.accepts.includes(type);
export const mountable = (type) => CHASSIS.slots.some((s) => s.accepts.includes(type));

const rad = (deg) => (deg * Math.PI) / 180;
// A point of the chassis's own frame in the room (three's rotation about y: x' = x cos + z sin, z' = -x sin + z cos).
export function toRoom(prop, lx, lz) {
  const a = rad(prop.rot || 0), c = Math.cos(a), s = Math.sin(a);
  return { x: prop.x + lx * c + lz * s, z: prop.z - lx * s + lz * c };
}
export function toLocal(prop, p) {
  const a = rad(prop.rot || 0), c = Math.cos(a), s = Math.sin(a), dx = p.x - prop.x, dz = p.z - prop.z;
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}
const r4 = (v) => Math.round(v * 1e4) / 1e4;
// Where a slot is in the room: x, z, its height y above what the chassis stands on, and the module's turn.
export function slotPose(prop, slot) {
  const s = typeof slot === 'string' ? slotOf(slot) : slot; if (!s) return null;
  const p = toRoom(prop, s.x, s.z);
  return { x: r4(p.x), z: r4(p.z), y: s.y, rot: (((prop.rot || 0) + s.rot) % 360 + 360) % 360 };
}
// Whether a room point is over the chassis (its length × width, plus pad all round).
export function inFootprint(prop, p, pad = 0) {
  const l = toLocal(prop, p);
  return Math.abs(l.x) <= CHASSIS.width / 2 + pad && Math.abs(l.z) <= CHASSIS.length / 2 + pad;
}
