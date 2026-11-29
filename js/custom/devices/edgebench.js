// The edge kit's shared stand (js/custom/devices/edgekit-*.js): a small light-grey lab bench with a white solderless
// breadboard on its top, so the 15 hobby modules read as an electronics kit on tables. A real module is 2–5 cm across,
// a dot from the room camera, so every module is drawn at KIT_SCALE × its real size (a 4 cm board is 12 cm here).
import { mergeMeshes, canvasTex } from './kit.js';

export const KIT_SCALE = 3;
export const BENCH_TOP = 0.6;              // the bench top's upper face
export const BOARD_TOP = BENCH_TOP + 0.03; // the breadboard's upper face: modules sit here

// The bench, w × d m, and a breadboard bw × bd m centred on it (bd 0 for none). Returns { parts, top, boardTop }:
// parts for P.group (legs and frame merged into one mesh, the top and the board their own).
export function bench(THREE, P, M, { w = 0.46, d = 0.42, bw = 0.34, bd = 0.2 } = {}) {
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x9AA2A8, metalness: 0.85, roughness: 0.35 });   // powder-coated steel
  const topMat = new THREE.MeshPhysicalMaterial({ color: 0xEEF0EF, roughness: 0.55, clearcoat: 0.2, clearcoatRoughness: 0.5 }); // light laminate
  const top = P.box(w, 0.025, d, topMat, 0, BENCH_TOP - 0.0125, 0, 0.006);
  const legs = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => P.box(0.03, BENCH_TOP - 0.025, 0.03, frameMat, sx * (w / 2 - 0.035), (BENCH_TOP - 0.025) / 2, sz * (d / 2 - 0.035)));
  const rails = [P.box(w - 0.07, 0.025, 0.02, frameMat, 0, 0.12, -(d / 2 - 0.035)), P.box(w - 0.07, 0.025, 0.02, frameMat, 0, 0.12, d / 2 - 0.035)];
  const frame = mergeMeshes(THREE, [...legs, ...rails], frameMat, { consume: true });
  top.name = 'bench_top'; frame.name = 'bench_frame'; // names for the exported models (tools/export-glb): the bench is left out of a device's own file
  const parts = [top, frame];
  if (bd > 0) {
    // a white breadboard: two rows of tie-point holes either side of the centre channel, red/blue rails at the edges
    const holes = canvasTex(THREE, (g, cw, ch) => {
      g.fillStyle = '#F4F4F1'; g.fillRect(0, 0, cw, ch);
      g.fillStyle = '#B9BBB8'; for (let x = 4; x < cw; x += 8) for (let y = 4; y < ch; y += 8) g.fillRect(x - 1.5, y - 1.5, 3, 3);
    }, 64, 64);
    holes.repeat.set(bw / 0.03, bd / 0.03);
    const board = P.box(bw, 0.03, bd, new THREE.MeshStandardMaterial({ map: holes, roughness: 0.7 }), 0, BENCH_TOP + 0.015, 0, 0.003);
    const channel = P.box(bw * 0.96, 0.002, 0.008, new THREE.MeshStandardMaterial({ color: 0xD5D6D2, roughness: 0.8 }), 0, BOARD_TOP + 0.001, 0);
    const red = P.box(bw * 0.92, 0.001, 0.003, new THREE.MeshStandardMaterial({ color: 0xD6453B, roughness: 0.6 }), 0, BOARD_TOP + 0.0006, -(bd / 2 - 0.012));
    const blue = P.box(bw * 0.92, 0.001, 0.003, new THREE.MeshStandardMaterial({ color: 0x3A66C4, roughness: 0.6 }), 0, BOARD_TOP + 0.0006, bd / 2 - 0.012);
    for (const m of [channel, red, blue]) m.castShadow = false;
    board.name = 'breadboard'; channel.name = 'breadboard_channel'; red.name = 'breadboard_rail_red'; blue.name = 'breadboard_rail_blue';
    parts.push(board, channel, red, blue);
  }
  return { parts, top: BENCH_TOP, boardTop: bd > 0 ? BOARD_TOP : BENCH_TOP };
}

// A PCB module board w × d m (already scaled) at (x, z) on `y`, in the given solder-mask colour (blue for most hobby
// modules, green or black for some). Returns the mesh.
export function pcb(THREE, P, w, d, x, y, z, hex = 0x1F5FAF) {
  return P.box(w, 0.006, d, new THREE.MeshStandardMaterial({ color: hex, roughness: 0.45, metalness: 0.1 }), x, y + 0.003, z, 0.002);
}
