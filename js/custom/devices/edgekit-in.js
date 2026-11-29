// The edge kit's sensors (contract: devices/index.js): eight hobby-electronics modules, each on the kit's small lab
// bench (edgebench.js) and drawn at KIT_SCALE × real size so a 3 cm board still reads from the room camera. A cup
// anemometer over a Hall module, an LDR module, an INMP441 microphone with an LED bar meter, a GY-521 on a three-axis
// gimbal, a DHT11 module with a small LCD readout, a TDS probe in a beaker, a Jetson Nano with a CSI camera and a monitor
// of its detections, and an HC-SR04 on a bracket. Every module's power LED is its status LED (green, so standby is never
// the fault red); signal LEDs are blue, as on many cheap modules.
// Static parts that share no texture are merged into one vertex-coloured mesh (and one metal one) per moving group, so a
// whole kit is two or three draw calls plus its textured faces.
import { HEX, num, oneDecimal, statusLed, mergeMeshes, canvasTex, screenTex, glowMesh, ease, stepper, FX, fxOnly, textTag } from './kit.js';
import { CAMERA_FOV, MAX_CM } from '../measure.js';
import { bench, KIT_SCALE, BENCH_TOP, BOARD_TOP } from './edgebench.js';

const mm = 0.001 * KIT_SCALE;             // one real millimetre at kit scale
const PITCH = 2.54 * mm, PCB_T = 1.6 * mm;
const PCB_BLUE = 0x1B56A8, PCB_GREEN = 0x1E6B3F, PCB_PURPLE = 0x3B2357;
const PLASTIC = 0x161616, GOLD = 0xD9B45A, TIN = 0xC9CCCF, BRASS = 0xC9A545, CHIP = 0x1A1A1C, SMD_C = 0xB89A6A, LED_BODY = 0xEDE8DC;
const WIRE = { red: 0xD8372B, black: 0x222222, yellow: 0xF0C02A, green: 0x2F9E4F, blue: 0x2E6FD6, white: 0xE6E6E6, orange: 0xEE8A2A };
const SILK = '#F1F3F5';
const css = (hex) => `#${hex.toString(16).padStart(6, '0')}`;
const whole = (v) => Math.round(num(v));
const manualTag = (s) => (s.manual ? ' · manual' : '');
const reading = (s) => s.status !== 'offline' && s.status !== 'fault'; // a fault reads nothing: signal LEDs stay dark
const quiet = (m) => { m.userData.noAO = true; m.raycast = () => {}; m.castShadow = false; return m; };

// The kit's bench with its breadboard moved to (bx, bz) (bd 0 for none).
function stand(THREE, P, M, { bw = 0.3, bd = 0.1, bx = 0, bz = -0.13 } = {}) {
  const s = bench(THREE, P, M, { bw, bd });
  if (bd > 0) for (const m of s.parts.slice(2)) { m.position.x += bx; m.position.z += bz; }
  return s.parts;
}

// Collects solid-colour parts and merges them, at done(parent), into one matte and one metal vertex-coloured mesh.
// Parts are placed in the coordinates of the parent they will be merged into.
function tinted(THREE, { side = THREE.FrontSide } = {}) {
  const mats = new Map(), flat = [], metal = [], wires = [];
  const matOf = (hex) => { let m = mats.get(hex); if (!m) mats.set(hex, (m = new THREE.MeshStandardMaterial({ color: hex }))); return m; };
  const put = (geo, hex, x, y, z, list) => { const m = new THREE.Mesh(geo, matOf(hex)); m.position.set(x, y, z); list.push(m); return m; };
  return {
    box: (w, h, d, hex, x, y, z) => put(new THREE.BoxGeometry(w, h, d), hex, x, y, z, flat),
    cyl: (rt, rb, h, hex, x, y, z, seg = 12) => put(new THREE.CylinderGeometry(rt, rb, h, seg), hex, x, y, z, flat),
    mbox: (w, h, d, hex, x, y, z) => put(new THREE.BoxGeometry(w, h, d), hex, x, y, z, metal),
    mcyl: (rt, rb, h, hex, x, y, z, seg = 12) => put(new THREE.CylinderGeometry(rt, rb, h, seg), hex, x, y, z, metal),
    geo: (geo, hex, x, y, z, shiny = false) => put(geo, hex, x, y, z, shiny ? metal : flat),
    wire(points, hex, r = 0.0022, seg = 20) { const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), seg, r, 5), matOf(hex)); wires.push(m); return m; },
    done(parent) {
      const out = [];
      if (flat.length) out.push(mergeMeshes(THREE, flat, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.08, side }), { tint: true, consume: true }));
      if (metal.length) out.push(mergeMeshes(THREE, metal, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.85, side }), { tint: true, consume: true }));
      // the jumper wires and cables on their own (a module on the robot car leaves them out: room3d.js)
      if (wires.length) { const w = mergeMeshes(THREE, wires, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.08, side }), { tint: true, consume: true }); w.name = 'jumper_wires'; out.push(w); }
      for (const m of out) parent.add(m);
      for (const m of mats.values()) m.dispose();
      return out;
    },
  };
}

// A silkscreen face w × h m: a canvas in the board's mask colour that draw(g, W, H) labels. Returns the plane, facing +z
// (canvas top = up); a flat board turns it face-up, so its canvas top is the board's back (-z) edge.
function silk(THREE, w, h, hex, draw, px = 256, geo = null) {
  const W = px, H = Math.min(512, Math.max(16, Math.round(px * h / w)));
  const { g, tex } = screenTex(THREE, W, H);
  g.fillStyle = css(hex); g.fillRect(0, 0, W, H); draw(g, W, H); tex.needsUpdate = true; tex.anisotropy = 4;
  const m = new THREE.Mesh(geo || new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, metalness: 0.05 }));
  m.castShadow = false; m.receiveShadow = true;
  return m;
}
const label = (g, text, x, y, px = 14, align = 'center', color = SILK) => { g.fillStyle = color; g.font = `700 ${px}px Inter, "Segoe UI", sans-serif`; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(text, x, y); };
const pad = (g, x, y, r = 5) => { g.fillStyle = '#D9C38A'; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.fillStyle = '#2A2A2A'; g.beginPath(); g.arc(x, y, r * 0.45, 0, Math.PI * 2); g.fill(); };

// A module PCB w × d lying flat, its underside at y, centred on (x, z): the board in the merge, its silkscreen on top.
// draw(g, W, H, px) gets px(lx, lz) → canvas point for a board-local point. Returns the board's top face height.
function flatBoard(THREE, b, parent, w, d, x, y, z, hex, draw, res = 256) {
  b.box(w, PCB_T, d, hex, x, y + PCB_T / 2, z);
  const s = silk(THREE, w, d, hex, (g, W, H) => draw(g, W, H, (lx, lz) => [(lx + w / 2) / w * W, (lz + d / 2) / d * H]), res);
  s.rotation.x = -Math.PI / 2; s.position.set(x, y + PCB_T + 0.0002, z); parent.add(s);
  return y + PCB_T;
}
// Four brass standoffs under a w × d board.
function standoffs(b, w, d, x, z, y0, h) {
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b.mcyl(0.0028, 0.0028, h, BRASS, x + sx * (w / 2 - 2 * mm), y0 + h / 2, z + sz * (d / 2 - 2 * mm), 6);
}
// A male pin header: n pins in a row along `along` ('x' or 'z') centred at c, its black strip at c, the pins standing out
// along `dir` (a unit axis vector). Returns the pin tips.
function header(b, n, c, along, dir) {
  const ax = along === 'x' ? 0 : 2, dx = dir.findIndex((v) => v !== 0);
  const dims = (a, dd, o) => { const v = [o, o, o]; v[ax] = a; v[dx] = dd; return v; };
  b.box(...dims(n * PITCH, 2.5 * mm, 2.5 * mm), PLASTIC, ...c);
  const tips = [];
  for (let i = 0; i < n; i++) {
    const p = [...c]; p[ax] += (i - (n - 1) / 2) * PITCH;
    b.mbox(...dims(0.64 * mm, 8.6 * mm, 0.64 * mm), GOLD, ...p.map((v, k) => v + dir[k] * 2.6 * mm));
    tips.push(p.map((v, k) => v + dir[k] * 6.9 * mm));
  }
  return tips;
}
const add3 = (a, b, k = 1) => a.map((v, i) => v + b[i] * k);
// A Dupont jumper from a pin tip (its housing over the pin, along dir) to a breadboard hole at [x, z] (a male end
// standing in the board). kick: how far the wire leaves along dir before it bends.
function jumper(b, tip, dir, [tx, tz], hex, { lift = 0.03, kick = 0.02 } = {}) {
  const H = 12 * mm, Hm = 9 * mm, hd = [0, 1, 2].map((k) => (dir[k] ? H : 2.6 * mm));
  b.box(...hd, PLASTIC, ...add3(tip, dir, H / 2 - 4 * mm));
  b.box(2.6 * mm, Hm, 2.6 * mm, PLASTIC, tx, BOARD_TOP + Hm / 2, tz);
  const s = add3(tip, dir, H - 4 * mm), e = [tx, BOARD_TOP + Hm, tz], k1 = add3(s, dir, kick);
  const top = Math.max(k1[1], e[1]) + lift, mid = [(k1[0] + tx) / 2, top, (k1[2] + tz) / 2];
  b.wire([s, k1, mid, [tx, e[1] + lift * 0.6, tz], e], hex);
}
// A jumper lying on the breadboard between two holes.
function bbWire(b, [x1, z1], [x2, z2], hex, lift = 0.018) {
  const y = BOARD_TOP - 0.001;
  b.wire([[x1, y, z1], [x1, y + lift * 0.8, z1], [(x1 + x2) / 2, y + lift, (z1 + z2) / 2], [x2, y + lift * 0.8, z2], [x2, y, z2]], hex, 0.002, 16);
}
// An SMD LED: a small white body; its lens is the status LED or a glow mesh on top.
function smdLed(b, x, y, z) { b.box(2 * mm, 0.8 * mm, 1.25 * mm, LED_BODY, x, y + 0.4 * mm, z); return [x, y + 0.8 * mm + 0.0012, z]; }
function sigLed(THREE, parent, at, hex = 0x3A8CFF) {
  const m = glowMesh(THREE, new THREE.SphereGeometry(0.0026, 8, 6), 0xE6E9EE, hex, 0.3); m.position.set(...at); m.scale.y = 0.6; quiet(m); parent.add(m);
  return m;
}
// A two-ended SMD part (resistor or capacitor) w long along x.
function smd(b, x, y, z, hex = CHIP, w = 2 * mm, along = 'x') {
  const [lx, lz] = along === 'x' ? [w, 1.25 * mm] : [1.25 * mm, w];
  b.box(lx, 0.6 * mm, lz, hex, x, y + 0.3 * mm, z);
  for (const s of [-1, 1]) b.mbox(along === 'x' ? 0.4 * mm : 1.3 * mm, 0.65 * mm, along === 'x' ? 1.3 * mm : 0.4 * mm, TIN, x + (along === 'x' ? s * (w / 2) : 0), y + 0.32 * mm, z + (along === 'x' ? 0 : s * (w / 2)));
}
// An SOIC-8 chip: the black body and four gull-wing legs a side, its pin-1 dot on the silkscreen side.
function soic(b, x, y, z, { w = 5 * mm, d = 4 * mm, n = 4 } = {}) {
  b.box(w, 1.5 * mm, d, CHIP, x, y + 0.75 * mm, z);
  for (let i = 0; i < n; i++) for (const s of [-1, 1]) b.mbox(0.45 * mm, 0.5 * mm, 1.2 * mm, TIN, x + (i - (n - 1) / 2) * 1.27 * mm, y + 0.25 * mm, z + s * (d / 2 + 0.5 * mm));
}

export default {
  // A three-cup anemometer: the cups, hub and shaft spin at a rate set by the wind speed (still at 0) on a bearing block,
  // and a magnet on the shaft's collar passes the A3144 Hall sensor standing at the end of a blue 3-pin module. The
  // module's blue signal LED lights while a magnet is at the sensor.
  kit_hall: {
    icon: 'fan', size: 0.5,
    edit: [{ field: 'wind_speed', kind: 'slider', step: 0.1, unit: 'm/s', label: '风速 wind' }, { field: 'magnet', kind: 'switch', label: '磁铁 magnet' }, { field: 'manual', kind: 'switch', label: '手动 manual' }],
    format: (s) => `${oneDecimal(Math.max(0, num(s.wind_speed)))} m/s${s.magnet ? ' · magnet' : ''}${manualTag(s)}`,
    active: (s) => num(s.wind_speed) > 0,
    control: false,
    model({ THREE, P, M }) {
      const root = P.group(...stand(THREE, P, M, { bw: 0.06, bd: 0.3, bx: -0.2, bz: 0 }));
      const b = tinted(THREE), spin = tinted(THREE, { side: THREE.DoubleSide }); // the cups are open: both sides show
      // the module: 32 × 14 mm, its pins out of the left end toward the breadboard, the sensor at the right end; the mast
      // stands near the bench's centre, so the spinning cups' bounds stay inside the footprint at any angle
      const w = 32 * mm, d = 14 * mm, cx = -0.075, cz = 0, y0 = BENCH_TOP + 0.008;
      standoffs(b, w, d, cx, cz, BENCH_TOP, 0.008);
      const top = flatBoard(THREE, b, root, w, d, cx, y0, cz, PCB_BLUE, (g, W, H, px) => {
        for (const [i, t] of ['VCC', 'GND', 'DO'].entries()) { const [x, y] = px(-w / 2 + 6.5 * mm, (i - 1) * PITCH); label(g, t, x, y, 9, 'left'); }
        let [x, y] = px(0.004, 0); label(g, 'HALL', x, y - 7, 13); label(g, 'A3144', x, y + 8, 10);
        [x, y] = px(0.012, 0.012); label(g, 'PWR', x + 9, y, 8, 'left'); [x, y] = px(0.012, -0.012); label(g, 'D0', x + 9, y, 8, 'left');
        for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { [x, y] = px(sx * (w / 2 - 2 * mm), sz * (d / 2 - 2 * mm)); pad(g, x, y, 7); }
      });
      const tips = header(b, 3, [cx - w / 2 + 1.5 * mm, top + 1.25 * mm, cz], 'z', [-1, 0, 0]);
      [WIRE.red, WIRE.black, WIRE.yellow].forEach((hex, i) => jumper(b, tips[i], [-1, 0, 0], [-0.2 + (i - 1) * 0.012, cz - 0.04 + i * 0.03], hex, { lift: 0.025, kick: 0.012 }));
      smd(b, cx - 0.004, top, cz + 0.012); smd(b, cx - 0.004, top, cz - 0.012); smd(b, cx + 0.002, top, cz, SMD_C, 2 * mm, 'z');
      const led = statusLed(THREE, root, { at: smdLed(b, cx + 0.012, top, cz + 0.012), r: 0.0026, size: 0.04 });
      const sig = sigLed(THREE, root, smdLed(b, cx + 0.012, top, cz - 0.012));
      // the A3144 (TO-92) on its three legs, its flat face toward the shaft
      const sx = cx + w / 2 - 4 * mm, by = top + 2 * mm, bh = 4.5 * mm, sy = by + bh / 2;
      for (let i = -1; i <= 1; i++) b.mbox(0.45 * mm, by - top + 0.5 * mm, 0.45 * mm, TIN, sx - 1 * mm, (top + by) / 2, cz + i * 1.27 * mm);
      b.box(1.5 * mm, bh, 4 * mm, CHIP, sx, sy, cz);
      // the anemometer: a weighted base and bearing block on the bench, the shaft rising from it
      const mx = sx + 0.0335, mz = cz, hubY = 0.86, L = 0.125;
      b.cyl(0.032, 0.034, 0.004, 0x2A2D31, mx, BENCH_TOP + 0.002, mz, 20);
      b.box(0.04, sy - 0.006 - BENCH_TOP - 0.004, 0.04, PLASTIC, mx, (BENCH_TOP + 0.004 + sy - 0.006) / 2, mz);
      const spinner = new THREE.Group(); spinner.position.set(mx, 0, mz); root.add(spinner);
      spin.cyl(0.022, 0.022, 0.01, 0x202226, 0, sy, 0, 20);         // the collar
      spin.mbox(0.006, 0.006, 0.008, 0x9AA0A6, -0.0225, sy, 0);      // its magnet, the side that passes the sensor at angle 0
      spin.mcyl(0.004, 0.004, hubY - sy, TIN, 0, (hubY + sy) / 2, 0, 10);
      spin.cyl(0.016, 0.016, 0.026, 0x202226, 0, hubY, 0, 18); spin.cyl(0.006, 0.016, 0.008, 0x202226, 0, hubY + 0.017, 0, 18);
      const Y = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion();
      for (let k = 0; k < 3; k++) {
        const a = k * Math.PI * 2 / 3, D = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), T = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
        const arm = spin.mcyl(0.0025, 0.0025, L - 0.02, TIN, D.x * (L / 2 + 0.005), hubY, D.z * (L / 2 + 0.005), 6); arm.quaternion.setFromUnitVectors(Y, D);
        // a cup turns convex side first (rotation.y increasing moves each cup along -T), its mouth to the wind
        const cup = spin.geo(new THREE.SphereGeometry(0.03, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0xE9ECEE, D.x * L, hubY, D.z * L); cup.quaternion.copy(q.setFromUnitVectors(Y, T.clone().negate()));
      }
      spin.done(spinner); b.done(root);
      const step = stepper(); let rate = 0, ang = 0;
      return {
        root,
        update(s = {}, t = 0) {
          const dt = step(t);
          rate = ease(rate, Math.max(0, num(s.wind_speed)) * 0.7, dt, 1.2); // a little inertia: the cups spin up and coast down
          ang = (ang + rate * dt) % (Math.PI * 2); spinner.rotation.y = ang;
          led.set(s, t);
          sig.material.emissiveIntensity = reading(s) && s.magnet ? 2.6 : 0;
        },
      };
    },
  },

  // An LDR module: a photoresistor (an orange track on a cream disc) on two legs at the front of a blue board, its blue
  // trim pot, an LM393 comparator and the power and DO LEDs; the DO LED lights when it is dark (under 100 lx).
  kit_light: {
    icon: 'bulb', size: 0.5,
    edit: [{ field: 'lux', kind: 'slider', step: 5, unit: 'lx', label: '光照 light' }, { field: 'manual', kind: 'switch', label: '手动 manual' }],
    format: (s) => `${Math.max(0, whole(s.lux))} lx${manualTag(s)}`,
    control: false,
    model({ THREE, P, M }) {
      const root = P.group(...stand(THREE, P, M, { bw: 0.3, bd: 0.1, bz: -0.14 }));
      const b = tinted(THREE);
      const w = 14 * mm, d = 32 * mm, cx = 0, cz = 0.07, y0 = BENCH_TOP + 0.008;
      standoffs(b, w, d, cx, cz, BENCH_TOP, 0.008);
      const top = flatBoard(THREE, b, root, w, d, cx, y0, cz, PCB_BLUE, (g, W, H, px) => {
        for (const [i, t] of ['VCC', 'GND', 'DO', 'AO'].entries()) { const [x, y] = px((i - 1.5) * PITCH, -d / 2 + 6 * mm); g.save(); g.translate(x, y); g.rotate(-Math.PI / 2); label(g, t, 0, 0, 11, 'right'); g.restore(); }
        let [x, y] = px(0, 0.004); label(g, 'LM393', x, y + 34, 10);
        [x, y] = px(-0.012, 0.022); label(g, 'PWR', x, y - 10, 9); [x, y] = px(0.012, 0.022); label(g, 'DO', x, y - 10, 9);
        [x, y] = px(0, d / 2 - 4 * mm); label(g, 'LDR', x, y - 30, 11);
      });
      const tips = header(b, 4, [cx, top + 1.25 * mm, cz - d / 2 + 1.5 * mm], 'x', [0, 0, -1]);
      [WIRE.red, WIRE.black, WIRE.yellow, WIRE.green].forEach((hex, i) => jumper(b, tips[i], [0, 0, -1], [(i - 1.5) * 0.03, -0.12], hex, { lift: 0.035, kick: 0.015 }));
      // trim pot (a blue 3362 with its brass screw), the comparator, passives
      b.box(7 * mm, 5 * mm, 7 * mm, 0x2A6FD6, cx, top + 2.5 * mm, cz - 0.008);
      b.mcyl(2.2 * mm, 2.2 * mm, 1 * mm, BRASS, cx, top + 5.4 * mm, cz - 0.008, 12); b.box(3.8 * mm, 0.5 * mm, 0.7 * mm, 0x5A4A20, cx, top + 5.95 * mm, cz - 0.008);
      soic(b, cx, top, cz + 0.016, { w: 5 * mm, d: 4 * mm });
      smd(b, cx - 0.013, top, cz + 0.004, CHIP, 2 * mm, 'z'); smd(b, cx + 0.013, top, cz + 0.004, CHIP, 2 * mm, 'z'); smd(b, cx - 0.013, top, cz + 0.016, SMD_C, 2 * mm, 'z');
      const led = statusLed(THREE, root, { at: smdLed(b, cx - 0.012, top, cz + 0.03), r: 0.0026, size: 0.04 });
      const dark = sigLed(THREE, root, smdLed(b, cx + 0.012, top, cz + 0.03));
      // the photoresistor: 5 mm disc on legs at the board's front end, its face up to the room
      const lz = cz + d / 2 - 3.5 * mm, ly = top + 5 * mm;
      for (const s of [-1, 1]) b.mbox(0.5 * mm, ly - top, 0.5 * mm, TIN, cx + s * 1.7 * mm, (ly + top) / 2, lz);
      const face = canvasTex(THREE, (g, cw, ch) => {
        g.fillStyle = '#E7D7B4'; g.fillRect(0, 0, cw, ch);
        g.strokeStyle = '#B4431D'; g.lineWidth = 3.2; g.beginPath();
        for (let i = 0; i <= 8; i++) { const y = 12 + i * 5; g.lineTo(i % 2 ? 50 : 14, y); g.lineTo(i % 2 ? 14 : 50, y); } g.stroke();
        g.strokeStyle = '#D3C29C'; g.lineWidth = 3; g.beginPath(); g.arc(32, 32, 30, 0, Math.PI * 2); g.stroke();
      });
      face.wrapS = face.wrapT = THREE.ClampToEdgeWrapping;
      const side = new THREE.MeshStandardMaterial({ color: 0xD9C9A4, roughness: 0.4 }), faceMat = new THREE.MeshPhysicalMaterial({ map: face, roughness: 0.25, clearcoat: 0.8, clearcoatRoughness: 0.2 });
      const ldr = new THREE.Mesh(new THREE.CylinderGeometry(2.6 * mm, 2.6 * mm, 2 * mm, 18), [side, faceMat, side]); ldr.position.set(cx, ly + 1 * mm, lz); ldr.castShadow = true; root.add(ldr);
      b.done(root);
      return {
        root,
        update(s = {}, t = 0) {
          led.set(s, t);
          dark.material.emissiveIntensity = reading(s) && num(s.lux) < 100 ? 2.6 : 0;
        },
      };
    },
  },

  // An INMP441 I2S microphone (a small round purple board, its mic can and port at the front) standing in the
  // breadboard on its 6-pin header, next to an 8-segment LED bar meter on a tilted foot showing the sound level
  // (30–120 dB): five green, two amber and a red segment, flickering a little as a real level does.
  kit_mic: {
    icon: 'mic', size: 0.5,
    edit: [{ field: 'db', kind: 'slider', step: 1, unit: 'dB', label: '声音 sound' }, { field: 'manual', kind: 'switch', label: '手动 manual' }],
    format: (s) => `${whole(s.db)} dB${manualTag(s)}`,
    control: false,
    model({ THREE, P, M }) {
      const bz = -0.03, root = P.group(...stand(THREE, P, M, { bw: 0.3, bd: 0.14, bz }));
      const b = tinted(THREE);
      // the microphone board: a 16 mm disc with a straight bottom edge over its header, facing +z
      const mx = -0.07, mz = bz, r = 8 * mm, yb = BOARD_TOP + 2.5 * mm, cy = yb + 6.5 * mm;
      header(b, 6, [mx, BOARD_TOP + 1.25 * mm, mz], 'x', [0, -1, 0]);
      const disc = b.cyl(r, r, PCB_T, PCB_PURPLE, mx, cy, mz, 24); disc.rotation.x = Math.PI / 2;
      b.box(6 * PITCH + 1 * mm, 5 * mm, PCB_T, PCB_PURPLE, mx, yb + 2.5 * mm, mz);
      const face = silk(THREE, 2 * r, 2 * r, PCB_PURPLE, (g, W, H) => {
        label(g, 'INMP441', W / 2, H * 0.26, 26); g.strokeStyle = SILK; g.lineWidth = 3; g.beginPath(); g.arc(W / 2, H * 0.5, W * 0.13, 0, Math.PI * 2); g.stroke();
        ['SCK', 'WS', 'L/R', 'GND', 'VDD', 'SD'].forEach((t, i) => label(g, t, W * (0.12 + i * 0.152), H * 0.86, 15));
      }, 256, new THREE.CircleGeometry(r * 0.98, 24));
      face.position.set(mx, cy, mz + PCB_T / 2 + 0.0002); root.add(face);
      b.mbox(4 * mm, 3 * mm, 1 * mm, TIN, mx, cy, mz + PCB_T / 2 + 0.5 * mm);           // the mic can
      b.cyl(0.5 * mm, 0.5 * mm, 0.2 * mm, 0x0A0A0A, mx, cy, mz + PCB_T / 2 + 1.05 * mm, 10).rotation.x = Math.PI / 2; // its sound port
      b.box(2 * mm, 1.25 * mm, 0.6 * mm, SMD_C, mx - 0.012, cy - 0.008, mz + PCB_T / 2 + 0.3 * mm); // a decoupling cap
      // the bar meter: a black 8-segment bar on a small blue board, tilted back on a foot in the breadboard
      const meter = new THREE.Group(); meter.position.set(0.07, BOARD_TOP, bz + 0.005); meter.rotation.x = -0.45; root.add(meter);
      const mb = tinted(THREE), MW = 0.1, MH = 0.04;
      mb.box(0.03, 0.012, 0.012, PLASTIC, 0, 0.006, 0);                                // the foot
      mb.box(MW, MH, PCB_T, PCB_BLUE, 0, 0.012 + MH / 2, 0);
      mb.box(0.086, 0.024, 0.008, 0x121314, 0, 0.012 + MH / 2 + 0.002, PCB_T / 2 + 0.004);
      const segs = [], tones = [0x3AE07A, 0x3AE07A, 0x3AE07A, 0x3AE07A, 0x3AE07A, 0xFFB020, 0xFFB020, 0xFF3A3A];
      tones.forEach((hex, i) => {
        const c = new THREE.Color(hex).multiplyScalar(0.16);
        const m = glowMesh(THREE, new THREE.BoxGeometry(0.0072, 0.017, 0.0012), c.getHex(), hex, 0.35);
        m.position.set((i - 3.5) * 0.0097, 0.012 + MH / 2 + 0.002, PCB_T / 2 + 0.0085); quiet(m); meter.add(m); segs.push(m);
      });
      const led = statusLed(THREE, meter, { at: [MW / 2 - 0.007, 0.012 + MH - 0.006, PCB_T / 2 + 0.0015], r: 0.0024, size: 0.04 });
      mb.done(meter);
      // wiring on the breadboard between the two
      bbWire(b, [mx + 0.006, mz + 0.02], [0.05, bz + 0.025], WIRE.red); bbWire(b, [mx - 0.002, mz + 0.03], [0.06, bz + 0.035], WIRE.black, 0.014);
      bbWire(b, [mx + 0.014, mz - 0.02], [0.08, bz - 0.025], WIRE.yellow, 0.022); bbWire(b, [mx - 0.014, mz - 0.028], [0.09, bz - 0.035], WIRE.blue, 0.026);
      b.done(root);
      const step = stepper(); let level = 0;
      return {
        root,
        update(s = {}, t = 0) {
          const dt = step(t);
          const db = num(s.db) + (num(s.db) > 35 ? 2.2 * Math.sin(t * 11.3) * Math.sin(t * 7.1) : 0); // a live level never sits still
          level = ease(level, reading(s) ? Math.max(0, Math.min(8, (db - 30) / 90 * 8)) : 0, dt, 14);
          segs.forEach((m, i) => { m.material.emissiveIntensity = level > i + 0.35 ? 2.2 : 0; });
          led.set(s, t);
        },
      };
    },
  },

  // A GY-521 (MPU-6050) on a three-axis gimbal: the outer hoop turns on its base by the Z angle, the inner ring inside it
  // by X and the board inside that by Y, so the board shows its tilt; small red, green and blue arrows mark its X, Y and
  // Z axes as its silkscreen does.
  kit_mpu6050: {
    icon: 'motion', size: 0.5,
    edit: [{ field: 'angle_x', kind: 'slider', step: 1, unit: '°', label: 'X 轴' }, { field: 'angle_y', kind: 'slider', step: 1, unit: '°', label: 'Y 轴' }, { field: 'angle_z', kind: 'slider', step: 1, unit: '°', label: 'Z 轴' }],
    format: (s) => ['X', 'Y', 'Z'].map((a) => { const r = whole(s[`angle_${a.toLowerCase()}`]); return `${a} ${r < 0 ? '−' : ''}${Math.abs(r)}°`; }).join(' · '),
    control: false,
    model({ THREE, P, M }) {
      const root = P.group(...stand(THREE, P, M, { bw: 0.3, bd: 0.08, bz: -0.155 }));
      const b = tinted(THREE), RO = 0.064, RI = 0.052, CY = BENCH_TOP + 0.016 + 0.022 + RO, cz = 0.03;
      // the base (fixed) with its small header and wires back to the breadboard
      b.cyl(0.05, 0.054, 0.012, 0x24272B, 0, BENCH_TOP + 0.006, cz, 28);
      b.box(0.03, 0.01, 0.012, PLASTIC, 0, BENCH_TOP + 0.017, cz - 0.04);
      const tips = header(b, 4, [0, BENCH_TOP + 0.012 + 1.25 * mm, cz - 0.05], 'x', [0, 0, -1]);
      [WIRE.red, WIRE.black, WIRE.yellow, WIRE.green].forEach((hex, i) => jumper(b, tips[i], [0, 0, -1], [(i - 1.5) * 0.025, -0.15], hex, { lift: 0.02, kick: 0.012 }));
      b.done(root);
      const yawG = new THREE.Group(), rollG = new THREE.Group(), pitchG = new THREE.Group();
      yawG.position.set(0, CY, cz); root.add(yawG); yawG.add(rollG); rollG.add(pitchG);
      // the outer hoop (in its xy plane) on a post from the turntable, its axles along x
      const yb = tinted(THREE);
      yb.cyl(0.036, 0.036, 0.006, 0x3A3F45, 0, BENCH_TOP + 0.015 - CY, 0, 24);
      yb.cyl(0.006, 0.008, CY - RO - BENCH_TOP - 0.018, 0x3A3F45, 0, (BENCH_TOP + 0.018 - CY - RO) / 2, 0, 10);
      yb.geo(new THREE.TorusGeometry(RO, 0.0035, 6, 36), 0xB8BEC4, 0, 0, 0, true);
      for (const s of [-1, 1]) yb.mcyl(0.002, 0.002, RO - RI, TIN, s * (RO + RI) / 2, 0, 0, 6).rotation.z = Math.PI / 2;
      yb.done(yawG);
      // the inner ring (in its xz plane), its axles along z to the board
      const rb = tinted(THREE);
      rb.geo(new THREE.TorusGeometry(RI, 0.003, 6, 32), 0x5A6068, 0, 0, 0, true).rotation.x = Math.PI / 2;
      for (const s of [-1, 1]) rb.mcyl(0.002, 0.002, RI - 8 * mm, TIN, 0, 0, s * (RI + 8 * mm) / 2, 6).rotation.x = Math.PI / 2;
      rb.done(rollG);
      // the GY-521: 21 × 16 mm, pins along its front edge pointing down
      const pb = tinted(THREE), w = 21 * mm, d = 16 * mm, y0 = -PCB_T / 2;
      const top = flatBoard(THREE, pb, pitchG, w, d, 0, y0, 0, PCB_BLUE, (g, W, H, px) => {
        ['VCC', 'GND', 'SCL', 'SDA', 'XDA', 'XCL', 'AD0', 'INT'].forEach((t, i) => { const [x, y] = px((i - 3.5) * PITCH, d / 2 - 4.2 * mm); g.save(); g.translate(x, y); g.rotate(-Math.PI / 2); label(g, t, 0, 0, 10); g.restore(); });
        for (let i = 0; i < 8; i++) { const [x, y] = px((i - 3.5) * PITCH, d / 2 - 1.5 * mm); pad(g, x, y, 6); }
        let [x, y] = px(0.016, -0.018); label(g, 'GY-521', x, y, 13);
        for (const sx of [-1, 1]) { [x, y] = px(sx * (w / 2 - 1.8 * mm), -d / 2 + 1.8 * mm); pad(g, x, y, 8); }
      });
      header(pb, 8, [0, y0 - 1.25 * mm, d / 2 - 1.5 * mm], 'x', [0, -1, 0]);
      pb.box(4 * mm, 0.9 * mm, 4 * mm, CHIP, 0.004, top + 0.45 * mm, -0.004);               // the MPU-6050 (QFN)
      pb.box(3 * mm, 1.1 * mm, 1.6 * mm, CHIP, -0.022, top + 0.55 * mm, -0.012);            // its regulator
      smd(pb, -0.012, top, -0.016, SMD_C); smd(pb, 0.02, top, -0.006, SMD_C, 2 * mm, 'z'); smd(pb, 0.02, top, 0.006); smd(pb, -0.012, top, 0.004);
      const led = statusLed(THREE, pitchG, { at: smdLed(pb, -0.024, top, 0.002), r: 0.0024, size: 0.04 });
      // axis arrows from the board's front-left corner (off the gimbal axles): X red along +x, Y green along -z, Z blue up
      const o = new THREE.Vector3(-0.018, top + 0.002, 0.012), Y = new THREE.Vector3(0, 1, 0);
      for (const [dir, hex, len] of [[new THREE.Vector3(1, 0, 0), 0xE33B2E, 0.02], [new THREE.Vector3(0, 0, -1), 0x2FBF4A, 0.018], [new THREE.Vector3(0, 1, 0), 0x2F6BE3, 0.022]]) {
        const sh = pb.cyl(0.0012, 0.0012, len, hex, ...o.clone().addScaledVector(dir, len / 2).toArray(), 6); sh.quaternion.setFromUnitVectors(Y, dir);
        const tip = pb.cyl(0, 0.0032, 0.007, hex, ...o.clone().addScaledVector(dir, len + 0.0035).toArray(), 8); tip.quaternion.setFromUnitVectors(Y, dir);
      }
      pb.done(pitchG);
      const step = stepper(), cur = { x: 0, y: 0, z: 0 }, rad = Math.PI / 180;
      return {
        root,
        update(s = {}, t = 0) {
          const dt = step(t);
          for (const a of ['x', 'y', 'z']) cur[a] = ease(cur[a], Math.max(-180, Math.min(180, num(s[`angle_${a}`]))), dt, 6);
          // MPU axes in the room: X = +x, Y = -z, Z = up
          yawG.rotation.y = cur.z * rad; rollG.rotation.x = cur.x * rad; pitchG.rotation.z = -cur.y * rad;
          led.set(s, t);
        },
      };
    },
  },

  // A DHT11 module standing in the breadboard: the light-blue sensor with its perforated grid face on a small blue board
  // with a 3-pin header, wired across to a small green LCD on a stand that shows the temperature and humidity.
  kit_dht11: {
    icon: 'thermohygro', size: 0.5,
    edit: [{ field: 'temperature', kind: 'slider', step: 0.5, unit: '°C', label: '温度 temp' }, { field: 'humidity', kind: 'slider', step: 1, unit: '%', label: '湿度 humidity', top: 'saturated' }, { field: 'manual', kind: 'switch', label: '手动 manual' }],
    format: (s) => `${oneDecimal(s.temperature)} °C · RH ${Math.max(0, whole(s.humidity))}${manualTag(s)}`,
    control: false,
    model({ THREE, P, M }) {
      const bz = -0.06, root = P.group(...stand(THREE, P, M, { bw: 0.3, bd: 0.12, bz }));
      const b = tinted(THREE);
      // the module: 15 × 28 mm board, header at the bottom, the sensor body over its upper part
      const mx = -0.08, mz = bz, w = 15 * mm, h = 28 * mm, yb = BOARD_TOP + 2.5 * mm, fz = mz + PCB_T / 2;
      header(b, 3, [mx, BOARD_TOP + 1.25 * mm, mz], 'x', [0, -1, 0]);
      b.box(w, h, PCB_T, PCB_BLUE, mx, yb + h / 2, mz);
      const sil = silk(THREE, w, 8 * mm, PCB_BLUE, (g, W, H) => { ['+', 'OUT', '−'].forEach((t, i) => label(g, t, W * (0.5 + (i - 1) * 0.34), H * 0.7, 22)); label(g, 'DHT11', W / 2, H * 0.25, 20); });
      sil.position.set(mx, yb + 4 * mm, fz + 0.0002); root.add(sil);
      const led = statusLed(THREE, root, { at: [mx + 5 * mm, yb + 9.7 * mm, fz + 0.0015], r: 0.0024, size: 0.04 });
      b.box(2 * mm, 1.25 * mm, 0.8 * mm, LED_BODY, mx + 5 * mm, yb + 9.7 * mm, fz + 0.0004);
      b.box(2 * mm, 1.25 * mm, 0.6 * mm, CHIP, mx - 4 * mm, yb + 9.7 * mm, fz + 0.0003); // the data line's pull-up
      const sw = 12 * mm, sh = 15.5 * mm, sd = 5.5 * mm, sy = yb + h - 1 * mm - sh / 2, sz = fz + sd / 2;
      b.box(sw, sh, sd, 0x4A90DB, mx, sy, sz);
      const grid = silk(THREE, sw * 0.92, sh * 0.8, 0x4A90DB, (g, W, H) => {
        g.fillStyle = '#163E6E';
        for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) { const x = 14 + c * ((W - 28) / 5), y = 14 + r * ((H - 28) / 7); g.fillRect(x + 3, y + 3, (W - 28) / 5 - 6, (H - 28) / 7 - 6); }
      }, 128);
      grid.material.roughness = 0.7; grid.position.set(mx, sy + 0.4 * mm, sz + sd / 2 + 0.0002); root.add(grid);
      // the LCD readout on a stand at the right, tilted back
      const lcd = new THREE.Group(); lcd.position.set(0.09, BENCH_TOP + 0.002, 0.07); lcd.rotation.x = -0.32; root.add(lcd);
      const lb = tinted(THREE);
      lb.box(0.13, 0.05, PCB_T, PCB_GREEN, 0, 0.03, 0);
      lb.box(0.112, 0.034, 0.007, 0x111214, 0, 0.031, PCB_T / 2 + 0.0035);
      for (const sx of [-1, 1]) lb.mbox(0.004, 0.004, 0.006, TIN, sx * 0.058, 0.007, PCB_T / 2 + 0.003);
      lb.done(lcd);
      b.box(0.08, 0.05, 0.004, 0x2A2D31, 0.09, BENCH_TOP + 0.021, 0.045).rotation.x = 0.55; // its stand
      const { c, tex, g } = screenTex(THREE, 256, 80);
      const screen = P.screenPlane(0.1, 0.028, tex); screen.position.set(0, 0.031, PCB_T / 2 + 0.0072); quiet(screen); lcd.add(screen);
      bbWire(b, [mx - 0.007, mz + 0.02], [0.03, bz + 0.03], WIRE.red); bbWire(b, [mx + 0.007, mz + 0.028], [0.05, bz + 0.04], WIRE.black, 0.014); bbWire(b, [mx, mz + 0.036], [0.07, bz + 0.05], WIRE.yellow, 0.022);
      b.done(root);
      let shown = null;
      const draw = (l1, l2, bg, ink) => {
        g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
        g.fillStyle = ink; g.font = '700 34px "Courier New", monospace'; g.textAlign = 'left'; g.textBaseline = 'middle';
        g.fillText(l1, 14, 22); g.fillText(l2, 14, 60); tex.needsUpdate = true;
      };
      return {
        root,
        update(s = {}, t = 0) {
          const key = s.status === 'offline' ? 'off' : s.status === 'fault' ? 'fault' : `${Math.round(num(s.temperature) * 10)}/${whole(s.humidity)}`;
          if (key !== shown) {
            shown = key;
            if (key === 'off') { draw('', '', '#101510', '#101510'); screen.material.emissiveIntensity = 0.05; }
            else if (key === 'fault') { draw('DHT11', 'no signal', '#8FBF3A', '#1D2A0C'); screen.material.emissiveIntensity = 0.75; }
            else { draw(`${oneDecimal(s.temperature)}°C`, `RH ${Math.max(0, whole(s.humidity))}`, '#9ACD3E', '#1D2A0C'); screen.material.emissiveIntensity = 0.75; }
          }
          led.set(s, t);
        },
      };
    },
  },

  // A TDS kit: a glass beaker of water with the black two-pin TDS probe dipped in, its cable to the white connector on a
  // small blue signal board wired to the breadboard. The water goes from clear blue at 0 ppm to cloudy brown at 1000.
  kit_tds: {
    icon: 'leak', size: 0.5,
    edit: [{ field: 'ppm', kind: 'slider', step: 1, unit: 'ppm', label: '水质 TDS' }, { field: 'manual', kind: 'switch', label: '手动 manual' }],
    format: (s) => `${Math.max(0, whole(s.ppm))} ppm${manualTag(s)}`,
    control: false,
    model({ THREE, P, M }) {
      const root = P.group(...stand(THREE, P, M, { bw: 0.3, bd: 0.08, bz: -0.155 }));
      const b = tinted(THREE);
      // the beaker: a lathed glass wall with a lip, water inside to 70 %
      const bx = -0.11, bzc = 0.04, R = 0.05, Hh = 0.11, th = 0.002, y0 = BENCH_TOP;
      const prof = [[0, y0], [R - 0.004, y0], [R, y0 + 0.004], [R, y0 + Hh], [R + 0.003, y0 + Hh + 0.002], [R - th, y0 + Hh], [R - th, y0 + 0.006], [R - 0.006, y0 + th], [0, y0 + th]].map(([x, y]) => new THREE.Vector2(x, y));
      const glass = new THREE.Mesh(new THREE.LatheGeometry(prof, 28), new THREE.MeshPhysicalMaterial({ color: 0xEAF4F8, roughness: 0.05, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide, clearcoat: 1 }));
      glass.position.set(bx, 0, bzc); glass.renderOrder = 2; glass.castShadow = false; root.add(glass);
      for (let i = 1; i <= 4; i++) b.box(0.012, 0.0012, 0.0006, 0xF4F6F7, bx, y0 + 0.02 * i, bzc + R + 0.0004); // graduation marks
      const WH = 0.074, water = new THREE.Mesh(new THREE.CylinderGeometry(R - th - 0.0005, R - 0.006, WH, 28), new THREE.MeshPhysicalMaterial({ color: 0xBFE6FA, roughness: 0.15, transparent: true, opacity: 0.3, depthWrite: false }));
      water.position.set(bx, y0 + th + WH / 2, bzc); water.renderOrder = 1; quiet(water); root.add(water);
      // the probe: leaning on the rim, its two pins under the water
      const probe = new THREE.Group(); probe.position.set(bx + 0.012, y0 + 0.02, bzc - 0.006); probe.rotation.z = -0.16; root.add(probe);
      const pr = tinted(THREE);
      pr.cyl(0.0075, 0.0075, 0.09, 0x141414, 0, 0.032 + 0.045, 0, 14); pr.cyl(0.0045, 0.0075, 0.012, 0x141414, 0, 0.128, 0, 14);
      for (const s of [-1, 1]) pr.mcyl(0.0014, 0.0014, 0.03, TIN, s * 0.0032, 0.02, 0, 8);
      pr.done(probe);
      // the signal board: 42 × 32 mm
      const w = 42 * mm * 0.8, d = 32 * mm * 0.8, cx = 0.1, cz = 0.05, yb = BENCH_TOP + 0.008;
      standoffs(b, w, d, cx, cz, BENCH_TOP, 0.008);
      const top = flatBoard(THREE, b, root, w, d, cx, yb, cz, PCB_BLUE, (g, W, H, px) => {
        let [x, y] = px(0, -0.01); label(g, 'TDS Meter V1.0', x, y, 13);
        ['A', '+', '−'].forEach((t, i) => { [x, y] = px((i - 1) * PITCH, -d / 2 + 7 * mm); label(g, t, x, y, 12); });
        [x, y] = px(-0.04, 0.03); label(g, 'PROBE', x, y, 10);
      });
      const tips = header(b, 3, [cx, top + 1.25 * mm, cz - d / 2 + 1.5 * mm], 'x', [0, 0, -1]);
      [WIRE.yellow, WIRE.red, WIRE.black].forEach((hex, i) => jumper(b, tips[i], [0, 0, -1], [0.05 + (i - 1) * 0.03, -0.15], hex, { lift: 0.03, kick: 0.012 }));
      soic(b, cx + 0.01, top, cz + 0.008);
      smd(b, cx - 0.01, top, cz + 0.006); smd(b, cx - 0.01, top, cz + 0.016, SMD_C); smd(b, cx + 0.03, top, cz + 0.02, SMD_C, 2 * mm, 'z'); smd(b, cx + 0.03, top, cz - 0.004);
      const led = statusLed(THREE, root, { at: smdLed(b, cx + 0.04, top, cz - 0.02), r: 0.0026, size: 0.04 });
      // the probe's white XH connector and its cable
      const kx = cx - w / 2 + 0.012, kz = cz + 0.02;
      b.box(0.018, 0.014, 0.012, 0xF2F0EA, kx, top + 0.007, kz); b.box(0.014, 0.01, 0.01, 0xF7F7F2, kx - 0.013, top + 0.006, kz);
      probe.updateMatrix(); const pt = new THREE.Vector3(0, 0.134, 0).applyMatrix4(probe.matrix);
      b.wire([[pt.x, pt.y, pt.z], [pt.x + 0.01, pt.y + 0.04, pt.z], [(pt.x + kx) / 2, pt.y + 0.03, (pt.z + kz) / 2 + 0.04], [kx - 0.04, top + 0.03, kz + 0.01], [kx - 0.02, top + 0.006, kz]], 0x161616, 0.0026, 28);
      b.done(root);
      const clean = new THREE.Color(0xBFE6FA), murky = new THREE.Color(0x8C6B3E), step = stepper(); let k = -1;
      return {
        root,
        update(s = {}, t = 0) {
          const dt = step(t), target = Math.max(0, Math.min(1, num(s.ppm) / 1000));
          k = k < 0 ? target : ease(k, target, dt, 3);
          water.material.color.copy(clean).lerp(murky, k); water.material.opacity = 0.3 + 0.5 * k; water.material.roughness = 0.15 + 0.6 * k;
          led.set(s, t);
        },
      };
    },
  },

  // A Jetson Nano developer kit (green carrier board, the module under its big black finned heatsink, ports along the
  // back, the 40-pin header) with a CSI camera on a stand facing +z, its ribbon to the board, and a 7" monitor showing
  // what it detects: a box and a tag per object, the list along the bottom. The page raycasts from userData.kitEye.
  kit_camera: {
    icon: 'camera', size: 0.5,
    edit: [{ field: 'objects', kind: 'text', label: '识别 objects' }, { field: 'manual', kind: 'switch', label: '手动 manual' }],
    format: (s) => { const l = objectsOf(s.objects); let t = l.length ? `sees ${l.join(', ')}` : 'sees nothing'; if (t.length > 44) t = `${t.slice(0, 43).trimEnd()}…`; return t + manualTag(s); },
    control: false,
    model({ THREE, P, M }) {
      const root = P.group(...stand(THREE, P, M, { bd: 0 }));
      const b = tinted(THREE), j = 0.0016; // the Jetson is 10 cm already: drawn at 1.6×, not 3×
      const jx = -0.11, jz = -0.06, W = 100 * j, D = 80 * j, yb = BENCH_TOP + 0.01;
      standoffs(b, W, D, jx, jz, BENCH_TOP, 0.01);
      const top = flatBoard(THREE, b, root, W, D, jx, yb, jz, PCB_GREEN, (g, CW, CH, px) => {
        let [x, y] = px(0.03, 0.05); label(g, 'JETSON NANO', x, y, 12); label(g, 'DEVELOPER KIT', x, y + 14, 9);
        [x, y] = px(-0.06, 0.05); label(g, 'CAM0', x, y, 9);
        for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { [x, y] = px(sx * (W / 2 - 2 * mm), sz * (D / 2 - 2 * mm)); pad(g, x, y, 6); }
      }, 320);
      // the compute module and its heatsink: a base and eleven fins
      b.box(70 * j, 1 * j, 45 * j, 0x1A5A36, jx + 0.006, top + 5 * j, jz - 0.012);
      b.mbox(60 * j, 4 * j, 40 * j, 0x202224, jx + 0.006, top + 8 * j, jz - 0.012);
      for (let i = 0; i < 11; i++) b.mbox(1.4 * j, 22 * j, 40 * j, 0x1C1D1F, jx + 0.006 + (i - 5) * 5.4 * j, top + 21 * j, jz - 0.012);
      // ports on the back edge: barrel jack, HDMI, DP, two USB stacks, RJ45, micro-USB
      const pz = jz - D / 2 + 0.012, port = (w, h, d, hex, x, metal = true) => (metal ? b.mbox : b.box)(w * j, h * j, d * j, hex, jx + x * j, top + h * j / 2, pz);
      port(9, 11, 14, PLASTIC, -42, false); port(8, 3, 6, TIN, -33); port(15, 6, 12, TIN, -21); port(14, 6, 12, TIN, -6);
      for (const x of [9, 25]) { port(14, 16, 17, TIN, x); b.box(11 * j, 2 * j, 0.6 * j, 0x2E6FD6, jx + x * j, top + 4.5 * j, pz - 8.6 * j); b.box(11 * j, 2 * j, 0.6 * j, 0x2E6FD6, jx + x * j, top + 12 * j, pz - 8.6 * j); }
      port(16, 13, 21, TIN, 42); b.box(11 * j, 7 * j, 0.6 * j, 0x111111, jx + 42 * j, top + 6 * j, pz - 10.6 * j);
      // the 40-pin header along the front edge
      for (const r of [0, 1]) { const tz = jz + D / 2 - 0.006 - r * PITCH; header(b, 20, [jx + 0.012, top + 1.25 * mm, tz], 'x', [0, 1, 0]); }
      const led = statusLed(THREE, root, { at: smdLed(b, jx - W / 2 + 0.01, top, jz - D / 2 + 0.022), r: 0.0026, size: 0.04 });
      // the CSI connector, and the camera on its stand at the front
      const kx = jx - W / 2 + 0.014, kz = jz + 0.02;
      b.box(0.026, 0.006, 0.008, 0xF2F0EA, kx, top + 0.003, kz); b.box(0.026, 0.004, 0.004, 0x111111, kx, top + 0.007, kz - 0.002);
      const cx = -0.05, cz = 0.13, cy = BENCH_TOP + 0.075, cw = 25 * 0.0024, ch = 24 * 0.0024;
      b.box(0.07, 0.006, 0.05, 0x1E1F22, cx, BENCH_TOP + 0.003, cz - 0.01);
      b.box(0.012, cy - BENCH_TOP + 0.005, 0.006, 0x1E1F22, cx, (cy + BENCH_TOP) / 2, cz - 0.0055);
      b.box(cw, ch, PCB_T, PCB_GREEN, cx, cy, cz);
      const cs = silk(THREE, cw, ch, PCB_GREEN, (g, CW, CH) => { label(g, 'IMX219', CW * 0.5, CH * 0.86, 18); for (const [x, y] of [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]]) pad(g, CW * x, CH * y, 9); }, 128);
      cs.position.set(cx, cy, cz + PCB_T / 2 + 0.0002); root.add(cs);
      const fz = cz + PCB_T / 2;
      b.box(0.02, 0.02, 0.008, 0x151515, cx, cy + 0.003, fz + 0.004);
      const barrel = b.cyl(0.0075, 0.0075, 0.011, 0x101010, cx, cy + 0.003, fz + 0.0135, 18); barrel.rotation.x = Math.PI / 2;
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.0052, 18), new THREE.MeshPhysicalMaterial({ color: 0x1A2440, roughness: 0.05, metalness: 0.2, clearcoat: 1 }));
      lens.position.set(cx, cy + 0.003, fz + 0.0192); root.add(lens);
      root.userData.kitEye = [cx, cy + 0.003, fz + 0.02];
      // Effect (FX): its field of view, CAMERA_FOV across at 4:3, a faint cone VIEW_LEN long from the lens, with a frame
      // sweeping out along it while it detects; green while it sees something. (effects.js boxes what it sees.)
      const tH = Math.tan((CAMERA_FOV / 2) * (Math.PI / 180)), tV = tH * 0.75, VL = 0.45;
      const cone = new THREE.Group(); cone.position.set(...root.userData.kitEye); cone.name = 'camera_view'; root.add(cone);
      const C4 = [[tH, tV], [-tH, tV], [-tH, -tV], [tH, -tV]];
      const lines = new Float32Array(C4.flatMap(([x, y], i) => { const [x2, y2] = C4[(i + 1) % 4]; return [0, 0, 0, x * VL, y * VL, VL, x * VL, y * VL, VL, x2 * VL, y2 * VL, VL]; }));
      const lineGeo = new THREE.BufferGeometry(); lineGeo.setAttribute('position', new THREE.BufferAttribute(lines, 3));
      const coneLines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: 0x9FE8FF, transparent: true, opacity: 0.35, depthWrite: false }));
      const faces = new Float32Array(C4.flatMap(([x, y], i) => { const [x2, y2] = C4[(i + 1) % 4]; return [0, 0, 0, x * VL, y * VL, VL, x2 * VL, y2 * VL, VL]; }));
      const faceGeo = new THREE.BufferGeometry(); faceGeo.setAttribute('position', new THREE.BufferAttribute(faces, 3));
      const coneFaces = new THREE.Mesh(faceGeo, new THREE.MeshBasicMaterial({ color: 0x9FE8FF, transparent: true, opacity: 0.015, depthWrite: false, side: THREE.DoubleSide }));
      const rect = new THREE.BufferGeometry(); rect.setAttribute('position', new THREE.BufferAttribute(new Float32Array(C4.flatMap(([x, y], i) => { const [x2, y2] = C4[(i + 1) % 4]; return [x, y, 1, x2, y2, 1]; })), 3));
      const sweep = new THREE.LineSegments(rect, new THREE.LineBasicMaterial({ color: 0x9FE8FF, transparent: true, opacity: 0, depthWrite: false }));
      cone.add(coneLines, coneFaces, sweep); fxOnly(cone); cone.visible = false;
      // the ribbon: from the camera's bottom edge down and back to the CSI connector
      b.wire([[cx, cy - ch / 2, cz - 0.001], [cx, BENCH_TOP + 0.02, cz - 0.004], [cx - 0.02, BENCH_TOP + 0.012, cz - 0.05], [kx, top + 0.02, kz + 0.02], [kx, top + 0.008, kz]], 0xE6E0CC, 0.0028, 24);
      // the monitor on its kickstand at the back right
      const mon = new THREE.Group(); mon.name = 'monitor'; mon.position.set(0.11, BENCH_TOP, -0.1); mon.rotation.set(-0.2, -0.25, 0, 'YXZ'); root.add(mon); // tilted back, then turned toward the middle
      const mb = tinted(THREE), SW = 0.2, SH = 0.118;
      mb.box(SW + 0.016, SH + 0.018, 0.012, 0x15171A, 0, 0.012 + (SH + 0.018) / 2, 0);
      mb.box(0.1, 0.08, 0.006, 0x15171A, 0, 0.04, -0.03).rotation.x = 0.55;
      mb.box(0.06, 0.008, 0.006, 0x2A2D31, 0, 0.022, 0.009);
      mb.done(mon);
      const { c, tex, g } = screenTex(THREE, 384, 226);
      const screen = P.screenPlane(SW, SH, tex); screen.position.set(0, 0.012 + 0.009 + SH / 2, 0.0062); quiet(screen); mon.add(screen);
      // HDMI from the monitor's back to the board's HDMI port
      mon.updateMatrix(); const hb = new THREE.Vector3(0.05, 0.03, -0.012).applyMatrix4(mon.matrix);
      b.wire([[hb.x, hb.y, hb.z], [hb.x - 0.02, BENCH_TOP + 0.01, hb.z - 0.04], [jx - 0.02, BENCH_TOP + 0.008, pz - 0.05], [jx - 21 * j, top + 3 * j, pz - 0.02], [jx - 21 * j, top + 3 * j, pz - 0.008]], 0x111111, 0.0032, 24);
      b.done(root);
      const COLS = ['#3AE07A', '#3AB7FF', '#FFB020', '#FF6FD8', '#B88CFF', '#FF7A62'];
      const hash = (str) => { let h = 7; for (const ch2 of str) h = (h * 31 + ch2.charCodeAt(0)) >>> 0; return h; };
      const feed = () => { // a soft room behind the boxes: wall, floor line, a window glow
        const gr = g.createLinearGradient(0, 0, 0, c.height); gr.addColorStop(0, '#2B3440'); gr.addColorStop(0.62, '#3A4450'); gr.addColorStop(0.63, '#2A2622'); gr.addColorStop(1, '#1E1B18');
        g.fillStyle = gr; g.fillRect(0, 0, c.width, c.height); g.fillStyle = 'rgba(190,215,235,.18)'; g.fillRect(250, 30, 90, 70);
      };
      const draw = (key, list, busy) => {
        const Wc = c.width, Hc = c.height;
        if (key === 'off') { g.fillStyle = '#05070A'; g.fillRect(0, 0, Wc, Hc); }
        else if (key === 'fault') { g.fillStyle = '#101317'; g.fillRect(0, 0, Wc, Hc); label(g, 'NO PICTURE', Wc / 2, Hc / 2 - 10, 34, 'center', '#FF7A62'); label(g, 'camera not found', Wc / 2, Hc / 2 + 26, 18, 'center', '#C9CED4'); }
        else {
          feed();
          list.slice(0, 5).forEach((name, i) => {
            const h = hash(name + i), bw = 80 + (h % 70), bh = 60 + ((h >> 7) % 80), x = 12 + ((h >> 3) % (Wc - bw - 24)), y = 34 + ((h >> 11) % Math.max(1, Hc - bh - 70));
            g.strokeStyle = COLS[i % COLS.length]; g.lineWidth = 4; g.strokeRect(x, y, bw, bh);
            g.font = '700 16px Inter, "Segoe UI", sans-serif'; const tw = Math.min(bw + 40, g.measureText(name).width + 12);
            g.fillStyle = COLS[i % COLS.length]; g.fillRect(x - 2, y - 22, tw, 22); label(g, name, x + 4, y - 11, 16, 'left', '#0B0F14');
          });
          if (!list.length) label(g, 'no objects', Wc / 2, Hc / 2 - 6, 24, 'center', 'rgba(220,228,236,.7)');
          g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, 0, Wc, 24); g.fillRect(0, Hc - 30, Wc, 30);
          label(g, busy ? 'CAM0 · detecting…' : 'CAM0 · live', 8, 12, 14, 'left', '#E6EBF0'); g.fillStyle = busy ? '#FFB020' : '#FF3A3A'; g.beginPath(); g.arc(Wc - 14, 12, 5, 0, Math.PI * 2); g.fill();
          let txt = list.length ? list.join(', ') : 'none'; if (txt.length > 34) txt = `${txt.slice(0, 33)}…`;
          label(g, txt, 8, Hc - 15, 17, 'left', '#E6EBF0');
        }
        tex.needsUpdate = true;
      };
      let shown = null;
      return {
        root,
        update(s = {}, t = 0) {
          const list = objectsOf(s.objects), busy = s.status === 'busy';
          const key = s.status === 'offline' ? 'off' : s.status === 'fault' ? 'fault' : `${busy ? 'b' : 'l'}:${list.join('|')}`;
          if (key !== shown) { shown = key; draw(key, list, busy); screen.material.emissiveIntensity = key === 'off' ? 0.02 : 0.9; }
          led.set(s, t);
          cone.visible = FX.on && reading(s);
          if (cone.visible) {
            const hex = list.length ? 0x7CF0A6 : 0x9FE8FF, p = (t / 1.6) % 1;
            coneLines.material.color.setHex(hex); coneFaces.material.color.setHex(hex); sweep.material.color.setHex(hex);
            sweep.scale.setScalar(0.05 + p * (VL - 0.05)); sweep.material.opacity = 0.5 * (1 - p);
          }
        },
      };
    },
  },

  // An HC-SR04 clamped to the bench's front edge on a black acrylic L-bracket, mounted pins-up (as it often is, so the
  // jumpers run back over the bench): the blue board with its two silver mesh transducers facing +z, the crystal between
  // them, a green 5 mm LED in the breadboard as its status LED. Its eyes sit at the bench top's own height, so the page's
  // ray (from kitEye, along +z) meets the top of the next kit bench in front. While it reads, faint rings leave the
  // transmitter, quicker the nearer the echo.
  kit_ultrasonic: {
    icon: 'motion', size: 0.5, deskLift: 0.07, // it hangs on its bench's front edge: on the desk (no bench) it stands on the mat
    edit: [{ field: 'distance_cm', kind: 'slider', step: 1, unit: 'cm', label: '距离 distance' }, { field: 'manual', kind: 'switch', label: '手动 manual' }],
    format: (s) => `${Math.max(0, whole(s.distance_cm))} cm${manualTag(s)}`,
    control: false,
    model({ THREE, P, M }) {
      // a shallower bench (front edge at 18 cm) so the sensor in front of its edge stays inside the footprint
      const bz = -0.06, s0 = bench(THREE, P, M, { w: 0.46, d: 0.36, bw: 0.3, bd: 0.12 });
      for (const m of s0.parts.slice(2)) m.position.z += bz;
      const root = P.group(...s0.parts), b = tinted(THREE);
      const edge = 0.18, w = 45 * mm, h = 20 * mm, cy = BENCH_TOP - 0.0125, zb = edge + 0.003 + PCB_T / 2, fz = zb + PCB_T / 2;
      // the bracket: a flange on the bench top, a plate down its front edge, a thumbscrew clamp under the top
      b.box(0.15, 0.003, 0.04, 0x1E1F22, 0, BENCH_TOP + 0.0015, edge - 0.02 + 0.0015);
      b.box(0.15, h + 0.02, 0.003, 0x1E1F22, 0, cy + 0.0025, edge + 0.0015);
      b.box(0.03, 0.012, 0.035, 0x1E1F22, 0, BENCH_TOP - 0.031, edge - 0.016); b.mcyl(0.004, 0.004, 0.03, TIN, 0, BENCH_TOP - 0.05, edge - 0.016, 8);
      b.cyl(0.009, 0.009, 0.006, 0x1E1F22, 0, BENCH_TOP - 0.066, edge - 0.016, 14);
      b.box(w, h, PCB_T, PCB_BLUE, 0, cy, zb);
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) b.mcyl(0.0032, 0.0032, 0.008, TIN, sx * 0.0615, cy + sy * 0.024, zb + 0.002, 8).rotation.x = Math.PI / 2; // corner screws
      // its silkscreen, upside down with the board: drawn the usual way (pins at the bottom), turned half a turn
      const sil = silk(THREE, w, h, PCB_BLUE, (g, W, H) => {
        label(g, 'HC-SR04', W / 2, H * 0.12, 18); label(g, 'T', W * 0.1, H * 0.5, 22); label(g, 'R', W * 0.9, H * 0.5, 22);
        ['Vcc', 'Trig', 'Echo', 'Gnd'].forEach((t, i) => label(g, t, W / 2 + (i - 1.5) * W * 0.085, H * 0.88, 13));
        for (const [x, y] of [[0.04, 0.1], [0.96, 0.1], [0.04, 0.9], [0.96, 0.9]]) pad(g, W * x, H * y, 8);
      }, 384);
      sil.rotation.z = Math.PI; sil.position.set(0, cy, fz + 0.0002); root.add(sil);
      const ex = 13 * mm, er = 8 * mm, ed = 12 * mm;
      for (const s of [-1, 1]) { const can = b.mcyl(er, er, ed, 0xC4C8CC, s * ex, cy, fz + ed / 2, 24); can.rotation.x = Math.PI / 2; }
      const mesh = canvasTex(THREE, (g, cw, ch) => {
        g.fillStyle = '#2B2E31'; g.fillRect(0, 0, cw, ch); g.strokeStyle = '#7E858C'; g.lineWidth = 1;
        for (let i = 0; i < cw; i += 4) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, ch); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(cw, i); g.stroke(); }
        g.strokeStyle = '#B9BEC3'; g.lineWidth = 5; g.beginPath(); g.arc(32, 32, 29, 0, Math.PI * 2); g.stroke();
      });
      mesh.wrapS = mesh.wrapT = THREE.ClampToEdgeWrapping;
      const meshMat = new THREE.MeshStandardMaterial({ map: mesh, roughness: 0.6, metalness: 0.5 });
      for (const s of [-1, 1]) { const m = new THREE.Mesh(new THREE.CircleGeometry(er * 0.97, 24), meshMat); m.position.set(s * ex, cy, fz + ed + 0.0003); m.receiveShadow = true; root.add(m); }
      root.userData.kitEye = [0, cy, fz + ed];
      // the sensor itself (board and cans), for a slot on the robot car: its back goes against the car's bracket (room3d.js)
      root.userData.mountBox = [-w / 2, cy - h / 2, zb - PCB_T / 2, w / 2, cy + h / 2, fz + ed];
      b.mbox(9 * mm, 4 * mm, 3.5 * mm, 0xD5D8DB, 0, cy - 6 * mm, fz + 1.75 * mm); // the crystal (upside down: under the cans' centre line)
      const tips = header(b, 4, [0, cy + h / 2 + 1.25 * mm, zb], 'x', [0, 1, 0]);
      [WIRE.black, WIRE.green, WIRE.yellow, WIRE.red].forEach((hex, i) => jumper(b, tips[i], [0, 1, 0], [(i - 1.5) * 0.03, bz + 0.035], hex, { lift: 0.02, kick: 0.012 }));
      // the 5 mm status LED standing in the breadboard (a group of its own: it stays with the breadboard, off the car)
      const lx = 0.11, lz = bz, ledGroup = new THREE.Group(), lb = tinted(THREE); ledGroup.name = 'breadboard_led'; root.add(ledGroup);
      for (const s of [-1, 1]) lb.mbox(0.0008, 0.008, 0.0008, TIN, lx + s * 0.0013, BOARD_TOP + 0.004, lz);
      lb.cyl(0.0052, 0.0052, 0.0016, 0xBFD9C4, lx, BOARD_TOP + 0.0088, lz, 14);
      lb.done(ledGroup);
      const led = statusLed(THREE, ledGroup, { at: [lx, BOARD_TOP + 0.0128, lz], r: 0.0045, size: 0.045 });
      led.mesh.scale.y = 1.3;
      b.done(root);
      // Effects (FX), along its ray (the page's measurement: from kitEye, local +z, distance_cm away): a faint beam to
      // what it hits, a ping leaving the transmitter (on the right, the board being upside down) and its echo coming back
      // to the receiver, a ring on the hit point when the echo leaves it, and the distance on a tag over the hit point.
      // The ping's round trip is slowed to 0.6 s at 0 cm, 1.5 s at 4 m (the real one is 23 ms at most).
      const z0 = fz + ed, fxMat = (hex, o) => new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: o, depthWrite: false, side: THREE.DoubleSide });
      const beamGeo = new THREE.CylinderGeometry(0.0035, 0.0035, 1, 10, 1, true); beamGeo.rotateX(Math.PI / 2); beamGeo.translate(0, 0, 0.5);
      const beam = fxOnly(new THREE.Mesh(beamGeo, fxMat(0xA8E6FF, 0.16))); beam.position.set(0, cy, z0); beam.name = 'ultrasonic_beam';
      const ringGeo = new THREE.TorusGeometry(1, 0.06, 4, 28);
      const ping = fxOnly(new THREE.Mesh(ringGeo, fxMat(0xA8E6FF, 0))), echo = fxOnly(new THREE.Mesh(ringGeo, fxMat(0x7FFFD0, 0)));
      const hitRing = fxOnly(new THREE.Mesh(ringGeo, fxMat(0xA8E6FF, 0))); hitRing.name = 'ultrasonic_hit';
      const tag = textTag(THREE, { w: 0.1, h: 0.028 }); tag.sprite.name = 'ultrasonic_tag';
      for (const m of [beam, ping, echo, hitRing, tag.sprite]) { m.visible = false; root.add(m); }
      ping.scale.setScalar(er * 0.9); echo.scale.setScalar(er * 0.9); hitRing.scale.setScalar(0.01); // small from the start: bounds count hidden meshes too
      return {
        root,
        update(s = {}, t = 0) {
          led.set(s, t);
          const on = reading(s) && FX.on, cm = Math.max(0, Math.min(MAX_CM, num(s.distance_cm))), hit = cm < MAX_CM, L = Math.max(0.02, cm / 100);
          for (const m of [beam, ping, echo, tag.sprite]) m.visible = on;
          hitRing.visible = on && hit;
          if (!on) return;
          beam.scale.set(1, 1, L); beam.material.opacity = hit ? 0.16 : 0.07;
          const period = 0.6 + (cm / MAX_CM) * 0.9, ph = ((t / period) % 1 + 1) % 1;
          const out = ph < 0.5, k = out ? ph * 2 : (ph - 0.5) * 2; // out: transmitter → hit; back: hit → receiver
          ping.visible = out; echo.visible = !out && hit;
          if (out) { ping.position.set(ex * (1 - k), cy, z0 + k * L); ping.scale.setScalar(er * (0.9 + k * 1.6)); ping.material.opacity = 0.55 * (1 - 0.6 * k); }
          else { echo.position.set(-ex * k, cy, z0 + (1 - k) * L); echo.scale.setScalar(er * (2.5 - k * 1.6)); echo.material.opacity = 0.5 * (0.4 + 0.6 * k); }
          if (hit) { const f = out ? 0 : 1 - k; hitRing.position.set(0, cy, z0 + L - 0.002); hitRing.scale.setScalar(0.012 + (1 - f) * 0.03); hitRing.material.opacity = 0.75 * f; }
          tag.set(hit ? `${Math.round(cm)} cm` : 'no echo · 4 m+', hit ? '#7FFFD0' : '#9AA7B2');
          tag.sprite.position.set(0, cy + 0.055, z0 + (hit ? L : 0.25)); tag.sprite.material.opacity = 0.95;
        },
      };
    },
  },
};

// The camera's objects field as a list: a comma list of names, "none" (or anything not text) for nothing.
function objectsOf(v) {
  if (typeof v !== 'string') return [];
  return v.split(',').map((x) => x.trim()).filter((x) => x && x.toLowerCase() !== 'none');
}

