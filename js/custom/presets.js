// Ready-made rooms for Build your own. The edge kit (边缘设备套件): the 15 hobby modules of the event on the room's
// workbench (layout.js DESK) and a robot car on it, like the hackathon cars: the ultrasonic at its front, the AI camera
// on top and the DHT11 on its deck (assembly.js). The other twelve stand on the desk, two rows of five and two in front,
// left of the car. The car faces left along the front row, so its ultrasonic measures the stepper ahead of it and
// its camera sees the front and middle rows: both measure something from the start.
//   edgeKitLayout() → a layout (js/custom/layout.js) · EDGE_KIT_TYPES the 15 types in kit order
import { DESK, DESK_V, DESK_COLS, DESK_ROWS, attach } from './layout.js';

export const EDGE_KIT_TYPES = ['kit_pump', 'kit_led', 'kit_hall', 'kit_light', 'kit_tm1637', 'kit_mic', 'kit_stepper', 'kit_mpu6050',
  'kit_dht11', 'kit_buzzer', 'kit_tds', 'kit_speaker', 'kit_camera', 'kit_ultrasonic', 'kit_oled'];

const GRID = [
  ['kit_tm1637', 'kit_oled', 'kit_led', 'kit_buzzer', 'kit_speaker'], // back: the displays and the outputs
  ['kit_pump', 'kit_tds', 'kit_hall', 'kit_light', 'kit_mic'],
  ['kit_mpu6050', null, 'kit_stepper'], // front, left of the car: the stepper turned so its tall dial faces the car's ultrasonic
];
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const TURN = { kit_stepper: 90 };
const SPOTS = GRID.flatMap((row, r) => row.map((type, c) => [type, r4(DESK.x + DESK_COLS[c]), r4(DESK.z + DESK_ROWS[r]), TURN[type] ?? 0])).filter(([type]) => type);
// the car on the desk's front right, facing -x; what goes in its slots
export const CAR = { id: 'chassis', type: 'chassis', x: r4(DESK.x + 0.85), z: r4(DESK.z + 0.5), rot: 270 };
export const ON_CAR = [['kit_ultrasonic', 'front'], ['kit_camera', 'top'], ['kit_dht11', 'deck_left']];

export function edgeKitLayout() {
  let L = {
    v: 1, desk: DESK_V, hub: { x: 0, z: -2.4 }, props: [{ ...CAR }],
    devices: [...SPOTS.map(([type, x, z, rot]) => ({ id: type, type, x, z, rot })), ...ON_CAR.map(([type]) => ({ id: type, type, x: CAR.x, z: CAR.z, rot: 0 }))],
  };
  for (const [type, slot] of ON_CAR) L = attach(L, type, CAR.id, slot);
  return L;
}
