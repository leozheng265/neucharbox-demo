// Ready-made rooms for Build your own. The edge kit (边缘设备套件): the 15 hobby modules of the event on the room's
// workbench (layout.js DESK), three rows of five facing the room's front. The ultrasonic sensor (back row) faces the
// stepper in front of it, and the AI camera (back row, middle) looks over the two rows in front, so both measure
// something from the start.
//   edgeKitLayout() → a layout (js/custom/layout.js) · EDGE_KIT_TYPES the 15 types in kit order
import { DESK } from './layout.js';

export const EDGE_KIT_TYPES = ['kit_pump', 'kit_led', 'kit_hall', 'kit_light', 'kit_tm1637', 'kit_mic', 'kit_stepper', 'kit_mpu6050',
  'kit_dht11', 'kit_buzzer', 'kit_tds', 'kit_speaker', 'kit_camera', 'kit_ultrasonic', 'kit_oled'];

const COLS = [-0.88, -0.44, 0, 0.44, 0.88], ROWS = [-0.42, 0, 0.42]; // from the desk's centre, back row first
const GRID = [
  ['kit_tm1637', 'kit_ultrasonic', 'kit_camera', 'kit_oled', 'kit_led'], // back: the displays and the sensors that look
  ['kit_buzzer', 'kit_stepper', 'kit_speaker', 'kit_pump', 'kit_dht11'],
  ['kit_light', 'kit_mic', 'kit_tds', 'kit_hall', 'kit_mpu6050'],
];
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const SPOTS = GRID.flatMap((row, r) => row.map((type, c) => [type, r4(DESK.x + COLS[c]), r4(DESK.z + ROWS[r])]));

export function edgeKitLayout() {
  return { v: 1, hub: { x: 0, z: -2.4 }, devices: SPOTS.map(([type, x, z]) => ({ id: type, type, x, z, rot: 0 })) };
}
