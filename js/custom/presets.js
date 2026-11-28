// Ready-made rooms for Build your own. The edge kit (边缘设备套件): the 15 hobby modules of the event, each on its bench,
// in three rows facing the room camera. The ultrasonic sensor faces the stepper's bench, about a metre away, and the
// AI camera looks across the other benches, so both measure something from the start.
//   edgeKitLayout() → a layout (js/custom/layout.js) · EDGE_KIT_TYPES the 15 types in kit order
export const EDGE_KIT_TYPES = ['kit_pump', 'kit_led', 'kit_hall', 'kit_light', 'kit_tm1637', 'kit_mic', 'kit_stepper', 'kit_mpu6050',
  'kit_dht11', 'kit_buzzer', 'kit_tds', 'kit_speaker', 'kit_camera', 'kit_ultrasonic', 'kit_oled'];

const SPOTS = [
  // back row: the sensors that look (the camera mid-row, so it sees the benches in front), the displays and the lights
  ['kit_tm1637', -3.2, -1.4], ['kit_ultrasonic', -1.9, -1.4], ['kit_camera', -0.6, -1.4], ['kit_oled', 0.7, -1.4], ['kit_led', 2.0, -1.4], ['kit_buzzer', 3.3, -1.4],
  // middle row
  ['kit_pump', -3.2, 0.1], ['kit_stepper', -1.9, 0.1], ['kit_speaker', -0.6, 0.1], ['kit_dht11', 0.7, 0.1], ['kit_light', 2.0, 0.1], ['kit_mic', 3.3, 0.1],
  // front row
  ['kit_tds', -1.9, 1.6], ['kit_hall', -0.6, 1.6], ['kit_mpu6050', 0.7, 1.6],
];

export function edgeKitLayout() {
  return { v: 1, hub: { x: 0, z: -2.4 }, devices: SPOTS.map(([type, x, z]) => ({ id: type, type, x, z, rot: 0 })) };
}
