// The edge kit's output modules (contract: devices/index.js): a pump, an LED, a 4-digit display, a stepper, a buzzer, a
// speaker and an OLED, each a hobby module on the shared lab bench (edgebench.js), drawn at KIT_SCALE × real size so it
// reads from the room camera. Modules plug into the breadboard on their pin headers; jumper wires run to its rails or
// off the bench's back edge (toward the box). Every module's power LED is its status LED.
// Static parts are merged per material (one draw call each); only what moves or lights up stays its own mesh.
import { HEX, num, statusLed, mergeMeshes, canvasTex, screenTex, glowMap, pointLight, ease, stepper, FX, fxOnly, textTag } from './kit.js';
import { bench, KIT_SCALE as S, BENCH_TOP as BT, BOARD_TOP as B } from './edgebench.js';

const T = 0.0016 * S;        // PCB thickness
const PITCH = 0.00254 * S;   // pin header pitch
const css = (hex) => `#${(hex >>> 0).toString(16).padStart(6, '0')}`;
const WIRE = { red: 0xD8382E, black: 0x202124, yellow: 0xF0C02C, green: 0x2FA552, blue: 0x2F6ED8, white: 0xECECE6, orange: 0xF07A26, purple: 0x8A4FD0, pink: 0xF08AB4 };

function makeMats(THREE) {
  const std = (color, roughness, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const cache = new Map();
  return {
    plastic: std(0x1C1D20, 0.6), gold: std(0xD8B24C, 0.3, 0.9), tin: std(0xCDD2D6, 0.3, 0.9), chip: std(0x151517, 0.42, 0.1),
    white: std(0xEDECE4, 0.55), steel: std(0xC4C9CE, 0.32, 0.85),
    clear: new THREE.MeshPhysicalMaterial({ color: 0xE6F2F7, roughness: 0.06, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }),
    of: (hex, roughness = 0.5, metalness = 0) => { const k = `${hex}/${roughness}/${metalness}`; if (!cache.has(k)) cache.set(k, std(hex, roughness, metalness)); return cache.get(k); },
  };
}

// A parts bin for one frame of reference: put() static meshes, done() merges them per material and the jumper wires
// into one vertex-coloured mesh. Helpers make meshes without touching the scene (P.group re-parents what it is given).
function shop(THREE, mt) {
  const bins = new Map(), wires = [];
  const put = (m) => { if (!bins.has(m.material)) bins.set(m.material, []); bins.get(m.material).push(m); return m; };
  const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; return m; };
  const K = {
    mt, mesh, put,
    box: (w, h, d, mat, x, y, z) => put(mesh(new THREE.BoxGeometry(w, h, d), mat, x, y, z)),
    cyl: (rt, rb, h, mat, x, y, z, seg = 16) => put(mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat, x, y, z)),
    lathe: (pts, seg, mat, x, y, z) => mesh(new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(r, h)), seg), mat, x, y, z),
    // A module PCB w × d with its silkscreen: draw({ g, X, Z, text, pad, hole }) in board-local metres (centre origin, -z
    // at the canvas top, so print reads from the front). Its bottom face on y.
    board(w, d, x, y, z, hex, draw, px = 256) {
      const ch = Math.min(512, Math.max(16, Math.round((px * d) / w)));
      const tex = canvasTex(THREE, (g, cw) => {
        const X = (v) => ((v + w / 2) / w) * cw, Z = (v) => ((v + d / 2) / d) * ch, k = cw / w;
        g.fillStyle = css(hex); g.fillRect(0, 0, cw, ch);
        g.strokeStyle = 'rgba(255,255,255,.13)'; g.lineWidth = 3; g.strokeRect(1.5, 1.5, cw - 3, ch - 3); // the mask's lighter edge
        const text = (s, tx, tz, size = 0.004, align = 'center') => { g.fillStyle = '#F3F3EE'; g.font = `600 ${Math.round(size * k)}px sans-serif`; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(s, X(tx), Z(tz)); };
        const pad = (px_, pz, r = 0.0026) => { g.fillStyle = '#D9B957'; g.beginPath(); g.arc(X(px_), Z(pz), r * k, 0, Math.PI * 2); g.fill(); g.fillStyle = '#2A2620'; g.beginPath(); g.arc(X(px_), Z(pz), r * k * 0.45, 0, Math.PI * 2); g.fill(); };
        const hole = (hx, hz, r = 0.0045) => { g.fillStyle = '#D9B957'; g.beginPath(); g.arc(X(hx), Z(hz), r * k, 0, Math.PI * 2); g.fill(); g.fillStyle = '#1A1A1A'; g.beginPath(); g.arc(X(hx), Z(hz), r * k * 0.62, 0, Math.PI * 2); g.fill(); };
        draw?.({ g, X, Z, text, pad, hole, k });
      }, px, ch);
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.anisotropy = 4;
      return put(mesh(new THREE.BoxGeometry(w, T, d), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.42, metalness: 0.1 }), x, y + T / 2, z));
    },
    // n male pins along x (or z) centred on (x, z), the plastic from y up one pitch; `up` m of bare pin above it.
    header(n, x, y, z, { alongZ = false, up = 0 } = {}) {
      const L = n * PITCH; K.box(alongZ ? PITCH : L, PITCH, alongZ ? L : PITCH, mt.plastic, x, y + PITCH / 2, z);
      if (up) for (let i = 0; i < n; i++) { const o = (i - (n - 1) / 2) * PITCH; K.box(0.0019, up, 0.0019, mt.gold, x + (alongZ ? 0 : o), y + PITCH + up / 2, z + (alongZ ? o : 0)); }
    },
    // the solder joints where a header's pins come through a board's top face
    solder(n, x, y, z, alongZ = false) { for (let i = 0; i < n; i++) { const o = (i - (n - 1) / 2) * PITCH; K.cyl(0.0012, 0.0027, 0.0022, mt.tin, x + (alongZ ? 0 : o), y + 0.0011, z + (alongZ ? o : 0), 6); } },
    // an 0603 resistor or capacitor: body and tinned ends
    smd(x, y, z, alongZ = false, hex = 0x161616) {
      const [w, d] = alongZ ? [0.0024, 0.0048] : [0.0048, 0.0024];
      K.box(w, 0.0016, d, mt.of(hex, 0.5), x, y + 0.0008, z);
      for (const s of [-1, 1]) K.box(alongZ ? w : 0.0011, 0.0017, alongZ ? 0.0011 : d, mt.tin, x + (alongZ ? 0 : s * 0.0024), y + 0.00085, z + (alongZ ? s * 0.0024 : 0));
    },
    // a male jumper end in a breadboard hole: its housing stands 3 cm; the wire leaves its top at B + 0.03
    plug(x, z) { K.box(0.0076, 0.03, 0.0076, mt.plastic, x, B + 0.015, z); },
    wire(pts, hex, r = 0.0022) { wires.push([pts, hex, r]); },
    done() {
      const out = [...bins].map(([mat, ms]) => (ms.length > 1 ? mergeMeshes(THREE, ms, mat, { consume: true }) : ms[0]));
      if (wires.length) {
        const ms = wires.map(([pts, hex, r]) => new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), Math.max(10, pts.length * 4), r, 5), new THREE.MeshStandardMaterial({ color: hex })));
        const w = mergeMeshes(THREE, ms, new THREE.MeshStandardMaterial({ color: 0xFFFFFF, vertexColors: true, roughness: 0.45 }), { tint: true, consume: true });
        w.name = 'jumper_wires'; out.push(w); // on its own: a module on the robot car leaves its wires out (room3d.js)
      }
      return out;
    },
  };
  return K;
}

// A wire's tail off the bench's back edge, hanging toward the box.
const offBack = (x) => [[x, BT + 0.004, -0.198], [x, BT - 0.045, -0.222], [x, BT - 0.13, -0.226]];

// The 3-pin modules' wiring (LED, buzzer): signal (yellow) off the back toward the box, + to the back (red) rail, − to
// the front (blue) rail, and the rails fed from the box. Pins along x at xs, their breadboard holes at z.
function wire3(K, xs, z) {
  const [xs0, xp, xm] = xs; for (const x of xs) K.plug(x, z);
  for (const [x, rz] of [[0.07, -0.088], [0.065, 0.088], [0.15, -0.088], [0.155, 0.088]]) K.plug(x, rz);
  K.wire([[xs0, B + 0.03, z], [xs0 - 0.01, B + 0.06, z + 0.02], [-0.12, B + 0.05, 0.02], [-0.19, BT + 0.01, -0.12], ...offBack(-0.2)], WIRE.yellow);
  K.wire([[xp, B + 0.03, z], [xp + 0.03, B + 0.058, z - 0.02], [0.06, B + 0.05, -0.06], [0.07, B + 0.03, -0.088]], WIRE.red);
  K.wire([[xm, B + 0.03, z], [xm + 0.02, B + 0.045, z + 0.03], [0.065, B + 0.03, 0.088]], WIRE.black);
  K.wire([[0.15, B + 0.03, -0.088], [0.162, B + 0.045, -0.14], ...offBack(0.175)], WIRE.red);
  K.wire([[0.155, B + 0.03, 0.088], [0.2, B + 0.035, 0.03], [0.205, BT + 0.006, -0.12], ...offBack(0.188)], WIRE.black);
}

// Camera-facing rings that expand and fade from a point: what a buzzer or speaker sounds like here. update(level, t, rate)
// with level 0 hides them.
function soundRings(THREE, parent, at, { hex = 0x1FA9C9, from = 0.04, to = 0.24, n = 3 } = {}) {
  const tex = canvasTex(THREE, (g, w) => { g.clearRect(0, 0, w, w); g.strokeStyle = '#FFFFFF'; g.lineWidth = w * 0.045; g.beginPath(); g.arc(w / 2, w / 2, w * 0.44, 0, Math.PI * 2); g.stroke(); }, 128, 128);
  const rings = Array.from({ length: n }, () => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: hex, transparent: true, depthWrite: false, opacity: 0 }));
    s.position.set(...at); s.visible = false; s.userData.noAO = true; s.raycast = () => {}; parent.add(s); return s;
  });
  for (const r of rings) { fxOnly(r); r.name = 'sound_ring'; }
  let phase = 0, last = null;
  return (level, t, rate = 1) => {
    const dt = last == null ? 0 : Math.min(0.2, Math.max(0, t - last)); last = t; phase += dt * rate;
    rings.forEach((r, i) => {
      r.visible = FX.on && level > 0.01; if (!r.visible) return;
      const p = (phase + i / n) % 1; r.scale.setScalar(from + (to - from) * p); r.material.opacity = (1 - p) * 0.85 * Math.min(1, level);
    });
  };
}

// A clear acrylic easel holding a module group `mod` that stands on its front edge (pivot) tilted back by its rotation.x
// θ: a base on the breadboard, a lip in front of the module's foot and a leg from the base to the plate behind it.
function easel(THREE, K, mod, w, plateZ0, plateZ1) {
  const mt = K.mt, px = mod.position.x, py = mod.position.y, pz = mod.position.z;
  const Kp = shop(THREE, mt);
  Kp.box(w, 0.003, plateZ1 - plateZ0, mt.clear, 0, -0.0045, (plateZ0 + plateZ1) / 2);
  const plate = Kp.done(); mod.add(...plate);
  K.box(w, 0.004, 0.07, mt.clear, px, B + 0.002, pz - 0.028);
  K.box(w, 0.014, 0.004, mt.clear, px, B + 0.007, pz + 0.006);
  const zMid = (plateZ0 + plateZ1) / 2, a = new THREE.Vector3(0, -0.006, zMid);
  mod.updateMatrix(); a.applyMatrix4(mod.matrix);
  const b = new THREE.Vector3(px, B + 0.004, pz - 0.06), dy = a.y - b.y, dz = a.z - b.z, L = Math.hypot(dy, dz);
  const leg = K.box(w * 0.6, L, 0.003, mt.clear, px, (a.y + b.y) / 2, (a.z + b.z) / 2); leg.rotation.x = Math.atan2(dz, dy);
}
const keepClear = (ms) => { for (const m of ms) if (m.material?.transparent) m.castShadow = false; return ms; };

// The 7-segment digits: bit order a b c d e f g.
const SEG = { 0: 0b1111110, 1: 0b0110000, 2: 0b1101101, 3: 0b1111001, 4: 0b0110011, 5: 0b1011011, 6: 0b1011111, 7: 0b1110000, 8: 0b1111111, 9: 0b1111011 };

// Word-wrap to at most `rows` lines of `cols` characters (a long word breaks where it must).
function wrap(text, cols, rows) {
  const lines = []; let cur = '';
  for (let w of String(text).split(/\s+/).filter(Boolean)) {
    while (w.length > cols) { if (cur) { lines.push(cur); cur = ''; } lines.push(w.slice(0, cols)); w = w.slice(cols); }
    if (!w) continue;
    if (!cur) cur = w; else if (cur.length + 1 + w.length <= cols) cur += ` ${w}`; else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, rows);
}

const LED_HEX = { red: 0xFF2A1A, green: 0x2AFF55, blue: 0x2E6BFF, yellow: 0xFFD21E, white: 0xFFFFFF };
// The pump's cups: seconds of pumping to fill the right one; seconds off before they settle back for the next run.
export const PUMP_FILL_S = 30, PUMP_REST_S = 12;
// The stepper's pointer follows its angle at most this fast (°/s), and at least STEP_MIN_DPS: a jump in the state (the
// box sets the angle at once) still turns it, a tween in the page's store is followed without lag.
export const STEP_MIN_DPS = 120;
// What the 4-digit display shows for its number field: digits typed as text exactly as typed ("0042"), a whole number
// without leading zeros (42), both at most four digits; anything else as a number, kept to 0–9999.
export const tmDigits = (v) => (typeof v === 'string' && /^[0-9]{1,4}$/.test(v) ? v : String(Math.max(0, Math.min(9999, Math.round(num(v))))));
const deg360 = (v) => ((Math.round(num(v)) % 360) + 360) % 360;

export default {
  // A 3–5 V mini submersible pump in a clear cup of water, its silicone tube arching to a second cup; a 1-channel
  // relay module switches it. While on, water runs along the tube (a scrolling streak texture), pours into the cup and
  // ripples its surface, and the relay's green IN LED lights.
  kit_pump: {
    icon: 'pump', size: 0.5,
    edit: [{ field: 'on', kind: 'switch', label: 'pump', action: 'set' }],
    format: (s) => (s.on ? 'pumping' : 'off'),
    active: (s) => !!s.on,
    control: { kind: 'switch', field: 'on' },
    model({ THREE, P, M }) {
      const mt = makeMats(THREE), K = shop(THREE, mt), bn = bench(THREE, P, M, { bd: 0 });
      const water = new THREE.MeshPhysicalMaterial({ color: 0x7CC3E6, roughness: 0.05, transparent: true, opacity: 0.38, depthWrite: false });
      // the two cups (open, clear) and their water
      const cupL = { x: -0.115, z: -0.04, rb: 0.07, rt: 0.085, h: 0.15, min: 0.066, max: 0.1 }, cupR = { x: 0.12, z: -0.04, rb: 0.055, rt: 0.065, h: 0.12, min: 0.06, max: 0.104 };
      // each cup's water is its own mesh, drawn to the cup's fullest level and scaled to the level it is at: the pump
      // moves water from the left cup to the right one while it runs (fill, below)
      const rAt = (c, y) => c.rb + ((c.rt - c.rb) * y) / c.h - 0.002;
      for (const c of [cupL, cupR]) {
        K.put(K.mesh(new THREE.CylinderGeometry(c.rt, c.rb, c.h, 28, 1, true), mt.clear, c.x, BT + c.h / 2, c.z));
        const geo = new THREE.CylinderGeometry(rAt(c, c.max), c.rb - 0.002, c.max, 28); geo.translate(0, c.max / 2, 0);
        c.mesh = K.mesh(geo, water, c.x, BT + 0.002, c.z); c.mesh.castShadow = false; c.mesh.name = c === cupL ? 'pump_water_left' : 'pump_water_right';
        const rim = K.mesh(new THREE.TorusGeometry(c.rt, 0.0018, 4, 28), mt.clear, c.x, BT + c.h, c.z); rim.rotation.x = Math.PI / 2; K.put(rim);
      }
      const level = (c, y) => { c.mesh.scale.y = y / c.max; c.mesh.scale.x = c.mesh.scale.z = (rAt(c, y) + c.rb) / (rAt(c, c.max) + c.rb); };
      // the pump lying on the cup's floor: black body, white inlet cap with slots, white outlet nozzle pointing up
      const py = BT + 0.003 + 0.024, black = mt.of(0x1E1F22, 0.45), white = mt.of(0xF1F1EC, 0.5);
      const body = K.cyl(0.024, 0.024, 0.07, black, cupL.x - 0.005, py, cupL.z, 24); body.rotation.z = Math.PI / 2;
      const cap = K.cyl(0.0245, 0.0245, 0.022, white, cupL.x + 0.041, py, cupL.z, 24); cap.rotation.z = Math.PI / 2;
      for (let i = 0; i < 5; i++) K.box(0.016, 0.003, 0.0012, mt.of(0x5A5C60, 0.6), cupL.x + 0.041, py - 0.0238, cupL.z - 0.012 + i * 0.006); // inlet slots
      const end = K.cyl(0.02, 0.02, 0.006, black, cupL.x - 0.043, py, cupL.z, 20); end.rotation.z = Math.PI / 2;
      K.cyl(0.006, 0.0068, 0.028, white, cupL.x + 0.03, py + 0.024 + 0.014, cupL.z, 12);
      // the silicone tube, from the nozzle over both rims into the right cup; a water core inside it while on
      const pts = [[cupL.x + 0.03, py + 0.05, cupL.z], [cupL.x + 0.03, BT + 0.12, cupL.z], [cupL.x + 0.05, BT + 0.205, cupL.z], [0.0, BT + 0.235, cupL.z], [0.075, BT + 0.205, cupL.z], [0.104, BT + 0.172, cupL.z], [0.113, BT + 0.13, cupL.z], [0.115, BT + 0.095, cupL.z]].map((p) => new THREE.Vector3(...p));
      const curve = new THREE.CatmullRomCurve3(pts);
      const tube = K.mesh(new THREE.TubeGeometry(curve, 40, 0.0075, 8), new THREE.MeshPhysicalMaterial({ color: 0xEFF6F8, roughness: 0.25, transparent: true, opacity: 0.28, depthWrite: false }));
      const streak = (vertical) => canvasTex(THREE, (g, w, h) => {
        g.fillStyle = '#5FB2E2'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(235,250,255,.85)';
        for (let i = 0; i < 6; i++) { const a = (i * 37) % 64, b = (i * 23) % 64; if (vertical) g.fillRect(b, a, 4, 14); else g.fillRect(a, b, 14, 4); }
      });
      const flowTex = streak(false); flowTex.repeat.set(14, 1);
      const core = K.mesh(new THREE.TubeGeometry(curve, 40, 0.0052, 6), new THREE.MeshStandardMaterial({ map: flowTex, emissive: 0x2A7AB0, emissiveIntensity: 0.55, roughness: 0.1, transparent: true, opacity: 0.85 }));
      const end0 = pts[pts.length - 1], fall = end0.y - (BT + 0.002 + cupR.min);
      const streamTex = streak(true); streamTex.repeat.set(1, 3);
      const stream = K.mesh(new THREE.CylinderGeometry(0.0034, 0.0042, fall, 8, 1, true), new THREE.MeshStandardMaterial({ map: streamTex, emissive: 0x2A7AB0, emissiveIntensity: 0.55, roughness: 0.1, transparent: true, opacity: 0.8 }), end0.x, end0.y - fall / 2, end0.z);
      // ripples on the right cup's water: thin rings that spread and fade
      const ripples = Array.from({ length: 3 }, () => {
        const r = K.mesh(new THREE.RingGeometry(0.045, 0.056, 28), new THREE.MeshBasicMaterial({ color: 0xF4FBFF, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }), end0.x, BT + 0.0025 + cupR.min, end0.z);
        r.rotation.x = -Math.PI / 2; r.visible = false; return r;
      });
      // effects: drops falling through the stream, bubbles rising from the pump's inlet (one geometry, two materials)
      const dropGeo = new THREE.SphereGeometry(0.0042, 8, 6), dropMat = new THREE.MeshBasicMaterial({ color: 0xDDF3FF, transparent: true, opacity: 0.85, depthWrite: false });
      const bubMat = new THREE.MeshBasicMaterial({ color: 0xF4FBFF, transparent: true, opacity: 0.55, depthWrite: false });
      const drops = Array.from({ length: 8 }, () => fxOnly(new THREE.Mesh(dropGeo, dropMat)));
      const bubbles = Array.from({ length: 5 }, (_, i) => { const b = fxOnly(new THREE.Mesh(dropGeo, bubMat)); b.scale.setScalar(0.55 + (i % 3) * 0.2); return b; });
      for (const m of [...drops, ...bubbles]) m.visible = false;
      // the relay module in front: blue relay, screw terminal (NO COM NC), 3-pin header with jumper ends, two LEDs
      const rx = 0.0, rz = 0.12, ry = BT + 0.003;
      K.board(0.15, 0.078, rx, ry, rz, 0x1F5FAF, ({ text, hole }) => {
        text('1 Relay Module', -0.005, 0.03, 0.0055); text('DC+', 0.058, -0.022, 0.004); text('DC-', 0.058, 0.0, 0.004); text('IN', 0.058, 0.022, 0.004);
        text('NO', -0.066, -0.016, 0.0035); text('COM', -0.066, 0.0, 0.0035); text('NC', -0.066, 0.016, 0.0035); text('PWR', 0.032, -0.03, 0.0035); text('IN', 0.032, 0.03, 0.0035);
        for (const [hx, hz] of [[-0.068, -0.032], [-0.068, 0.032], [0.068, -0.032], [0.068, 0.032]]) hole(hx, hz, 0.004);
      });
      const top = ry + T;
      const relay = K.box(0.057, 0.045, 0.047, mt.of(0x2364D8, 0.35), rx - 0.005, top + 0.0225, rz);
      const label = canvasTex(THREE, (g, w, h) => { g.fillStyle = '#2364D8'; g.fillRect(0, 0, w, h); g.fillStyle = '#F2F4FA'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '600 26px sans-serif'; g.fillText('SONGLE', w / 2, 34); g.font = '18px sans-serif'; g.fillText('SRD-05VDC-SL-C', w / 2, 70); g.fillText('10A 250VAC', w / 2, 98); }, 256, 128);
      const lab = K.mesh(new THREE.PlaneGeometry(0.052, 0.026), new THREE.MeshStandardMaterial({ map: label, roughness: 0.4 }), relay.position.x, top + 0.0452, rz); lab.rotation.x = -Math.PI / 2;
      const term = K.box(0.03, 0.03, 0.046, mt.of(0x2E63C8, 0.5), rx - 0.058, top + 0.015, rz);
      for (let i = -1; i <= 1; i++) { K.cyl(0.0045, 0.0045, 0.002, mt.tin, term.position.x, top + 0.031, rz + i * 0.0152, 10); K.box(0.001, 0.008, 0.008, mt.plastic, term.position.x - 0.0151, top + 0.012, rz + i * 0.0152); }
      K.header(3, rx + 0.068, top, rz, { alongZ: true, up: 0.018 });
      for (let i = -1; i <= 1; i++) K.box(0.0076, 0.03, 0.0076, mt.plastic, rx + 0.068, top + PITCH + 0.017, rz + i * PITCH);
      K.cyl(0.0072, 0.0072, 0.015, mt.chip, rx + 0.035, top + 0.0075, rz - 0.004, 10); // transistor
      const diode = K.cyl(0.0035, 0.0035, 0.012, mt.chip, rx + 0.035, top + 0.0035, rz + 0.016, 8); diode.rotation.z = Math.PI / 2;
      K.smd(rx + 0.047, top, rz - 0.02); K.smd(rx + 0.047, top, rz + 0.02);
      const inLed = K.mesh(new THREE.BoxGeometry(0.0048, 0.002, 0.0026), new THREE.MeshStandardMaterial({ color: 0x1C3A22, emissive: HEX.green, emissiveIntensity: 0 }), rx + 0.032, top + 0.001, rz + 0.024);
      // wires: the pump's red/black pair over the cup rim to the terminal; the relay's three jumpers to the box
      for (const [hex, dz] of [[WIRE.red, -0.004], [WIRE.black, 0.004]]) K.wire([[cupL.x - 0.046, py + 0.004, cupL.z + dz], [cupL.x - 0.05, BT + 0.08, cupL.z + 0.03 + dz], [cupL.x - 0.03, BT + 0.162, cupL.z + 0.085 + dz], [cupL.x - 0.018, BT + 0.13, cupL.z + 0.112 + dz], [-0.1, BT + 0.02, rz - 0.01 + dz], [-0.085, top + 0.012, rz + dz * 2.5], [rx - 0.074, top + 0.012, rz + dz * 2.5]], hex);
      [WIRE.red, WIRE.black, WIRE.yellow].forEach((hex, i) => { const z = rz + (i - 1) * PITCH; K.wire([[rx + 0.068, top + PITCH + 0.032, z], [rx + 0.07, top + 0.06, z], [0.12, BT + 0.05, z - 0.04], [0.19 + i * 0.008, BT + 0.006, -0.1], ...offBack(0.19 + i * 0.008)], hex); });
      const root = P.group(...bn.parts, ...keepClear(K.done()), cupL.mesh, cupR.mesh, tube, core, stream, ...ripples, ...drops, ...bubbles, lab, inLed);
      for (const m of [tube, core, stream]) m.castShadow = false;
      const led = statusLed(THREE, root, { at: [rx + 0.032, top + 0.0015, rz - 0.03], r: 0.003 });
      // fill: 0 (as built) to 1 (the right cup full, the left one down near its pump) after PUMP_FILL_S s of pumping. Off,
      // the water stays where it is; after PUMP_REST_S s off it settles back in a few seconds, so the next run fills again.
      const dt = stepper(), fall0 = fall; let flow = 0, fill = 0, offFor = 0;
      return {
        root,
        get fill() { return fill; },
        update(s, t) {
          const d = dt(t), on = !!s.on && s.status !== 'offline';
          flow = ease(flow, on ? 1 : 0, d, 3);
          if (on) { fill = Math.min(1, fill + d / PUMP_FILL_S); offFor = 0; } else if ((offFor += d) > PUMP_REST_S) fill = Math.max(0, fill - d / 4);
          const yR = cupR.min + (cupR.max - cupR.min) * fill, yL = cupL.max - (cupL.max - cupL.min) * fill;
          level(cupR, yR); level(cupL, yL);
          const surf = BT + 0.002 + yR, fallNow = Math.max(0.005, end0.y - surf);
          stream.scale.y = fallNow / fall0; stream.position.y = end0.y - fallNow / 2;
          core.visible = stream.visible = flow > 0.02; core.material.opacity = 0.85 * flow; stream.material.opacity = 0.8 * flow;
          flowTex.offset.x -= d * 2.2 * flow; streamTex.offset.y += d * 2.5 * flow;
          ripples.forEach((r, i) => { r.position.y = surf + 0.0005; r.visible = flow > 0.05; if (!r.visible) return; const p = (t * 0.9 + i / 3) % 1; r.scale.setScalar(0.1 + p * 0.9); r.material.opacity = (1 - p) * 0.7 * flow; });
          const fx = FX.on && flow > 0.05, bTop = BT + 0.002 + yL - 0.004, b0 = py - 0.006;
          drops.forEach((m, i) => { m.visible = fx; if (fx) m.position.set(end0.x + Math.sin(i * 2.3 + t * 9) * 0.0016, end0.y - ((t * 1.7 + i / drops.length) % 1) * fallNow, end0.z + Math.cos(i * 1.7 + t * 7) * 0.0016); });
          bubbles.forEach((m, i) => { m.visible = fx; if (fx) m.position.set(cupL.x + 0.041 + Math.sin(t * 3 + i) * 0.006, b0 + ((t * 0.55 + i / bubbles.length) % 1) * (bTop - b0), cupL.z + Math.cos(t * 2.4 + i * 1.3) * 0.008); });
          inLed.material.emissiveIntensity = on ? 2.2 : 0;
          led.set(s, t, 0xFF3A2A, 1.6); // a relay module's power LED is red
        },
      };
    },
  },

  // A 10 mm LED module: a big diffused LED on its legs over a small black PCB, three pins (S + −) into the breadboard.
  // On, it glows in its colour (and lights the bench with a small point light); off, the dome is milky, faintly tinted.
  kit_led: {
    icon: 'bulb', size: 0.5,
    edit: [{ field: 'on', kind: 'switch', label: 'LED', action: 'set' }],
    format: (s) => (s.on ? `on · ${LED_HEX[s.color] ? s.color : 'red'}` : 'off'),
    active: (s) => !!s.on,
    control: { kind: 'switch', field: 'on' },
    model({ THREE, P, M }) {
      const mt = makeMats(THREE), K = shop(THREE, mt), bn = bench(THREE, P, M);
      const bz = -0.0125, xs = [-PITCH, 0, PITCH], hz = 0.0065, top = B + PITCH + T, lz = -0.02;
      K.header(3, 0, B, hz); K.board(0.075, 0.05, 0, B + PITCH, bz, 0x1B1C1F, ({ text, pad, hole }) => {
        xs.forEach((x, i) => { pad(x, hz - bz); text(['S', '+', '−'][i], x, hz - bz + 0.0068, 0.0042); });
        hole(-0.029, -0.016); hole(0.029, -0.016); text('R1', 0.026, 0.006, 0.0032); text('10mm', -0.026, 0.008, 0.0034);
      });
      K.solder(3, 0, top, hz); K.smd(0.026, top, 0.0005 + bz + 0.012, true);
      for (const sx of [-1, 1]) { K.box(0.0015, 0.007, 0.0015, mt.tin, sx * 0.0038, top + 0.0035, lz); K.box(0.0013, 0.012, 0.0013, mt.tin, sx * 0.0038, top + 0.012, lz); }
      K.box(0.006, 0.0025, 0.003, mt.tin, -0.0028, top + 0.0185, lz); // the anvil, seen through the dome
      const prof = [[0, 0], [0.0165, 0], [0.0165, 0.003], [0.015, 0.003], [0.015, 0.022]];
      for (let i = 1; i <= 7; i++) { const a = (i / 7) * (Math.PI / 2); prof.push([0.015 * Math.cos(a), 0.022 + 0.015 * Math.sin(a)]); }
      const domeMat = new THREE.MeshStandardMaterial({ color: 0xF0E2DE, emissive: 0xFF2A1A, emissiveIntensity: 0, roughness: 0.35, transparent: true, opacity: 0.78 });
      const dome = K.lathe(prof, 24, domeMat, 0, top + 0.006, lz);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowMap(THREE), color: 0xFF2A1A, transparent: true, depthWrite: false, opacity: 0 }));
      glow.position.set(0, top + 0.03, lz); glow.scale.setScalar(0.14); glow.visible = false; glow.userData.noAO = true; glow.raycast = () => {};
      // effects: a wide soft halo round the lit dome (the room's bloom catches the dome itself) and the pool of its
      // colour on the desk under it, additive, so the colour reads even when the room's light budget leaves the LED's
      // point light dark
      const halo = fxOnly(new THREE.Sprite(new THREE.SpriteMaterial({ map: glowMap(THREE), color: 0xFF2A1A, transparent: true, depthWrite: false, opacity: 0, blending: THREE.AdditiveBlending })));
      halo.position.set(0, top + 0.028, lz); halo.scale.setScalar(0.3); halo.visible = false; halo.name = 'led_halo';
      const pool = fxOnly(new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.44), new THREE.MeshBasicMaterial({ map: glowMap(THREE), color: 0xFF2A1A, transparent: true, depthWrite: false, opacity: 0, blending: THREE.AdditiveBlending })));
      pool.rotation.x = -Math.PI / 2; pool.position.set(0, BT + 0.0015, lz + 0.02); pool.visible = false; pool.name = 'led_pool';
      wire3(K, xs, 0.03);
      const root = P.group(...bn.parts, ...K.done(), dome, glow, halo, pool);
      // a 10 mm LED is a small light: it tints the bench round it, not the room (at kit scale a metre across)
      const light = pointLight(THREE, root, [0, top + 0.03, lz], { hex: 0xFF2A1A, distance: 0.9, decay: 1.8 });
      const led = statusLed(THREE, root, { at: [-0.029, top + 0.0015, 0.004], r: 0.0028 });
      const base = new THREE.Color(), tint = new THREE.Color(); let shown = '';
      return {
        root,
        update(s, t) {
          const on = !!s.on && s.status !== 'offline', col = LED_HEX[s.color] ? s.color : 'red', key = `${on}/${col}/${FX.on}`;
          if (key !== shown) {
            shown = key; const hex = LED_HEX[col];
            tint.setHex(hex); base.setHex(0xF2F0EC).lerp(tint, on ? 0.75 : 0.18); // off: milky with a hint of its colour
            domeMat.color.copy(base); domeMat.emissive.setHex(hex); domeMat.emissiveIntensity = on ? 2.4 : 0; domeMat.opacity = on ? 0.95 : 0.78;
            glow.visible = on; glow.material.color.setHex(hex); glow.material.opacity = on ? 0.85 : 0;
            light.color.setHex(hex); light.intensity = on ? 0.35 : 0;
            halo.visible = pool.visible = on && FX.on; halo.material.color.setHex(hex); pool.material.color.setHex(hex);
            const pale = col === 'white' || col === 'yellow'; halo.material.opacity = pale ? 0.07 : 0.12; pool.material.opacity = pale ? 0.1 : 0.2;
          }
          led.set(s, t);
        },
      };
    },
  },

  // The TM1637 4-digit module (0.56" red display) on a clear acrylic easel: blue PCB, black display with a colon, a
  // right-angle 4-pin header (CLK DIO VCC GND) on its left edge. The digits are drawn on a canvas as real 7-segment
  // digits, the unlit segments faintly visible; right-aligned, the typed digits exactly ("0042") or a number without leading zeros (tmDigits).
  kit_tm1637: {
    icon: 'display', size: 0.5,
    edit: [{ field: 'on', kind: 'switch', label: 'display', action: 'show' }],
    format: (s) => (s.on ? `shows ${tmDigits(s.number)}` : 'blank'),
    active: (s) => !!s.on,
    control: { kind: 'switch', field: 'on' },
    model({ THREE, P, M }) {
      const mt = makeMats(THREE), K = shop(THREE, mt), bn = bench(THREE, P, M);
      // the module, built flat (front edge at z = 0, board toward -z), then stood up on the easel
      const mod = new THREE.Group(), Km = shop(THREE, mt), W = 0.18, D = 0.066, hx = -0.082, hz = -D / 2;
      const zi = (i) => hz + (i - 1.5) * PITCH;
      Km.board(W, D, 0, 0, -D / 2, 0x1D58B8, ({ text, pad, hole }) => {
        ['CLK', 'DIO', 'VCC', 'GND'].forEach((n, i) => { pad(hx, zi(i) - hz); text(n, hx + 0.004, zi(i) - hz, 0.0034, 'left'); });
        hole(-0.084, -0.027, 0.0035); hole(-0.084, 0.027, 0.0035);
      });
      Km.box(0.151, 0.024, 0.057, mt.of(0x111113, 0.35), 0.012, T + 0.012, -D / 2);
      // right-angle header: plastic on the face, pins out past the left edge, female jumper ends on them
      Km.box(PITCH, PITCH, 4 * PITCH, mt.plastic, hx, T + PITCH / 2, hz);
      for (let i = 0; i < 4; i++) { Km.box(0.022, 0.0019, 0.0019, mt.gold, hx - 0.011, T + PITCH / 2, zi(i)); Km.box(0.03, 0.0076, 0.0076, mt.plastic, hx - 0.026, T + PITCH / 2, zi(i)); }
      Km.box(0.02, 0.0025, 0.012, mt.chip, 0.02, -0.00125, -D / 2); // the TM1637 itself, on the back
      const scr = screenTex(THREE, 512, 192), face = Km.mesh(new THREE.PlaneGeometry(0.149, 0.055), new THREE.MeshStandardMaterial({ map: scr.tex, emissiveMap: scr.tex, emissive: 0xFFFFFF, emissiveIntensity: 1.3, roughness: 0.25 }), 0.012, T + 0.0243, -D / 2);
      face.rotation.x = -Math.PI / 2;
      mod.add(...Km.done(), face);
      mod.position.set(0.02, B + 0.004, 0.035); mod.rotation.x = 1.27;
      easel(THREE, K, mod, 0.12, -0.058, -0.008);
      // jumpers from the header's ends: CLK and DIO off the back toward the box, VCC and GND to the rails
      mod.updateMatrix();
      const end = (i) => new THREE.Vector3(hx - 0.041, T + PITCH / 2, zi(i)).applyMatrix4(mod.matrix).toArray();
      const e = [0, 1, 2, 3].map(end);
      K.wire([e[0], [e[0][0] - 0.02, e[0][1] - 0.005, e[0][2]], [-0.15, B + 0.04, e[0][2] - 0.03], [-0.19, BT + 0.006, -0.1], ...offBack(-0.196)], WIRE.yellow);
      K.wire([e[1], [e[1][0] - 0.022, e[1][1] - 0.008, e[1][2]], [-0.155, B + 0.035, e[1][2] - 0.03], [-0.198, BT + 0.006, -0.1], ...offBack(-0.204)], WIRE.white);
      K.plug(-0.14, -0.088); K.plug(-0.145, 0.088);
      K.wire([e[2], [e[2][0] - 0.02, e[2][1] - 0.01, e[2][2]], [-0.14, B + 0.06, -0.05], [-0.14, B + 0.03, -0.088]], WIRE.red);
      K.wire([e[3], [e[3][0] - 0.018, e[3][1] - 0.012, e[3][2] + 0.01], [-0.145, B + 0.06, 0.07], [-0.145, B + 0.03, 0.088]], WIRE.black);
      const root = P.group(...bn.parts, ...keepClear(K.done()), mod);
      const led = statusLed(THREE, mod, { at: [0.082, T + 0.0015, -0.006], r: 0.0026 });
      // the digits: four 7-segment cells, slanted as the real ones, with the colon between the second and third
      const { g, tex } = scr, LIT = '#FF3322', DIM = '#2C1715';
      const segPoly = (ax, ay, bx, by, h) => {
        const L = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / L, uy = (by - ay) / L, nx = -uy, ny = ux, gp = 3;
        const p = [[ax + ux * gp, ay + uy * gp], [ax + ux * (gp + h) + nx * h, ay + uy * (gp + h) + ny * h], [bx - ux * (gp + h) + nx * h, by - uy * (gp + h) + ny * h], [bx - ux * gp, by - uy * gp], [bx - ux * (gp + h) - nx * h, by - uy * (gp + h) - ny * h], [ax + ux * (gp + h) - nx * h, ay + uy * (gp + h) - ny * h]];
        g.beginPath(); g.moveTo(...p[0]); for (let i = 1; i < 6; i++) g.lineTo(...p[i]); g.closePath(); g.fill();
      };
      const draw = (chars) => {
        g.fillStyle = '#141416'; g.fillRect(0, 0, 512, 192);
        const dw = 78, dh = 132, y0 = 30, h = 8.5;
        chars.forEach((ch, i) => {
          const x0 = 40 + i * 106 + (i >= 2 ? 26 : 0), bits = ch === ' ' ? 0 : SEG[ch];
          const segs = [[0, 0, dw, 0], [dw, 0, dw, dh / 2], [dw, dh / 2, dw, dh], [0, dh, dw, dh], [0, dh / 2, 0, dh], [0, 0, 0, dh / 2], [0, dh / 2, dw, dh / 2]];
          segs.forEach(([ax, ay, bx, by], k) => {
            const sl = (y) => (dh - y) * 0.1; // the italic slant: the top leans right
            g.fillStyle = bits & (1 << (6 - k)) ? LIT : DIM;
            segPoly(x0 + ax + sl(ay), y0 + ay, x0 + bx + sl(by), y0 + by, h);
          });
        });
        g.fillStyle = DIM; for (const cy of [y0 + dh * 0.32, y0 + dh * 0.68]) { g.beginPath(); g.arc(251 + (dh - (cy - y0)) * 0.1, cy, 6.5, 0, Math.PI * 2); g.fill(); }
        tex.needsUpdate = true;
      };
      let shown = null;
      return {
        root,
        update(s, t) {
          const on = !!s.on && s.status !== 'offline';
          const key = on ? tmDigits(s.number).padStart(4, ' ') : '    ';
          if (key !== shown) { shown = key; draw(key.split('')); }
          led.set(s, t, 0xFF3A2A, 1.4);
        },
      };
    },
  },

  // A 28BYJ-48 stepper (silver can, mounting ears, blue wire cover, off-centre shaft) on an L-bracket, and its ULN2003
  // driver board (green PCB, white motor socket, the chip, four red phase LEDs A–D). A red pointer on the shaft over a
  // printed dial shows the angle (0 at the top, clockwise from the front); while it moves the phase LEDs chase in half
  // steps. The bracket also stands where the edge kit's ultrasonic sensor looks (measure.js).
  kit_stepper: {
    icon: 'generic', size: 0.5,
    edit: [{ field: 'angle', kind: 'slider', step: 5, unit: '°', label: 'angle', action: 'goto' }],
    format: (s) => (s.moving ? `turning · ${deg360(s.angle)}°` : `at ${deg360(s.angle)}° · ${Math.round(num(s.rpm)) || 10} rpm`),
    active: (s) => !!s.moving,
    control: false,
    model({ THREE, P, M }) {
      const mt = makeMats(THREE), K = shop(THREE, mt), bn = bench(THREE, P, M, { bd: 0 });
      // the motor bolted behind an aluminium L-bracket, shaft through it to the front: its can along -z, the shaft
      // offset above the can's axis, the blue wire cover underneath
      const mx = -0.025, yc = BT + 0.065, zp = -0.01, can = mt.of(0xC3C8CD, 0.33, 0.85), alu = mt.of(0xB7BCC2, 0.4, 0.8);
      K.box(0.15, 0.15, 0.006, alu, mx, BT + 0.075, zp + 0.003);
      K.box(0.15, 0.006, 0.09, alu, mx, BT + 0.003, zp - 0.045);
      const body = K.cyl(0.042, 0.042, 0.057, can, mx, yc, zp - 0.003 - 0.0285, 32); body.rotation.x = Math.PI / 2;
      const ear = new THREE.Shape(); ear.absarc(0.0625, 0, 0.0105, -Math.PI / 2, Math.PI / 2, false); ear.lineTo(-0.0625, 0.0105); ear.absarc(-0.0625, 0, 0.0105, Math.PI / 2, Math.PI * 1.5, false); ear.lineTo(0.0625, -0.0105);
      for (const hx of [0.0625, -0.0625]) { const h = new THREE.Path(); h.absarc(hx, 0, 0.0062, 0, Math.PI * 2, true); ear.holes.push(h); }
      K.put(K.mesh(new THREE.ExtrudeGeometry(ear, { depth: 0.003, bevelEnabled: false, curveSegments: 6 }), can, mx, yc, zp - 0.003));
      for (const s of [-1, 1]) { const nut = K.cyl(0.0068, 0.0068, 0.004, mt.steel, mx + s * 0.0625, yc, zp + 0.008, 6); nut.rotation.x = Math.PI / 2; }
      const sx = mx, sy = yc + 0.024, face = zp + 0.006;
      const boss = K.cyl(0.0135, 0.0135, 0.012, can, sx, sy, zp + 0.003, 24); boss.rotation.x = Math.PI / 2;
      const shaft = K.cyl(0.0075, 0.0075, 0.016, mt.steel, sx, sy, face + 0.007, 12); shaft.rotation.x = Math.PI / 2;
      K.box(0.05, 0.018, 0.05, mt.of(0x2C6BD0, 0.45), mx, yc - 0.048, zp - 0.034);
      // the printed dial stuck on the bracket round the shaft: ticks every 10°, numbers at the quarters, 0 at the top
      const dial = canvasTex(THREE, (g, w) => {
        const c = w / 2; g.clearRect(0, 0, w, w); g.fillStyle = '#FBFBF7'; g.beginPath(); g.arc(c, c, c - 2, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#2A2D31'; g.lineWidth = 2; g.stroke();
        for (let a = 0; a < 360; a += 10) { const r = a % 90 === 0 ? 0.72 : a % 30 === 0 ? 0.8 : 0.86, q = (a * Math.PI) / 180; g.lineWidth = a % 30 === 0 ? 3 : 1.5; g.beginPath(); g.moveTo(c + Math.sin(q) * c * r, c - Math.cos(q) * c * r); g.lineTo(c + Math.sin(q) * c * 0.95, c - Math.cos(q) * c * 0.95); g.stroke(); }
        g.fillStyle = '#2A2D31'; g.font = '600 22px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        for (const a of [0, 90, 180, 270]) { const q = (a * Math.PI) / 180; g.fillText(String(a), c + Math.sin(q) * c * 0.56, c - Math.cos(q) * c * 0.56); }
      }, 256, 256);
      dial.wrapS = dial.wrapT = THREE.ClampToEdgeWrapping;
      const card = K.mesh(new THREE.PlaneGeometry(0.11, 0.11), new THREE.MeshStandardMaterial({ map: dial, transparent: true, alphaTest: 0.5, roughness: 0.8 }), sx, sy, face + 0.0005);
      card.castShadow = false;
      // the pointer on the shaft: up at 0°, turning clockwise as seen from the front
      const pointer = new THREE.Group(), red = mt.of(0xE0453A, 0.5);
      pointer.position.set(sx, sy, face + 0.005);
      const hub = K.mesh(new THREE.CylinderGeometry(0.0105, 0.0105, 0.008, 16), red, 0, 0, 0.002); hub.rotation.x = Math.PI / 2;
      pointer.add(hub, K.mesh(new THREE.BoxGeometry(0.006, 0.044, 0.004), red, 0, 0.026, 0.001), K.mesh(new THREE.ConeGeometry(0.006, 0.012, 3), red, 0, 0.052, 0.001));
      // the driver board: green PCB, white JST socket with the motor's plug, ULN2003, LEDs, IN1–IN4 and power headers
      const bx = 0.11, bz = 0, by = BT + 0.003, top = by + T, ledX = 0.13, ledZ = [-0.03, -0.01, 0.01, 0.03];
      K.board(0.096, 0.105, bx, by, bz, 0x1E7A3C, ({ text, pad, hole }) => {
        ['IN1', 'IN2', 'IN3', 'IN4'].forEach((n, i) => { pad(0.04, (i - 1.5) * PITCH); text(n, 0.031, (i - 1.5) * PITCH, 0.003); });
        ['A', 'B', 'C', 'D'].forEach((n, i) => text(n, ledX - bx - 0.009, ledZ[i], 0.0042));
        text('ULN2003', -0.012, 0.042, 0.0042); text('5-12V', 0.008, 0.033, 0.0034); text('−  +', 0.009, 0.026, 0.0034);
        for (const [x, z] of [[-0.042, -0.046], [0.042, -0.046], [-0.042, 0.046], [0.042, 0.046]]) hole(x, z, 0.0042);
      });
      K.box(0.017, 0.021, 0.045, mt.white, bx - 0.033, top + 0.0105, bz);
      K.box(0.016, 0.015, 0.041, mt.white, bx - 0.049, top + 0.009, bz);
      K.box(0.019, 0.01, 0.058, mt.chip, 0.098, top + 0.011, bz);
      for (let k = 0; k < 8; k++) for (const s of [-1, 1]) K.box(0.0016, 0.008, 0.0018, mt.tin, 0.098 + s * 0.0102, top + 0.004, bz + (k - 3.5) * PITCH);
      const chipLab = canvasTex(THREE, (g, w, h) => { g.fillStyle = '#151517'; g.fillRect(0, 0, w, h); g.fillStyle = '#B8BBBF'; g.font = '600 20px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('ULN2003APG', w / 2, h / 2); }, 256, 64);
      const chipText = K.mesh(new THREE.PlaneGeometry(0.05, 0.0125), new THREE.MeshStandardMaterial({ map: chipLab, roughness: 0.5 }), 0.098, top + 0.0161, bz);
      chipText.rotation.set(-Math.PI / 2, 0, Math.PI / 2);
      K.header(4, 0.15, top, bz, { alongZ: true, up: 0.018 });
      for (let i = 0; i < 4; i++) K.box(0.0076, 0.03, 0.0076, mt.plastic, 0.15, top + PITCH + 0.017, bz + (i - 1.5) * PITCH);
      K.header(2, 0.115, top, 0.044, { up: 0.018 }); K.header(2, 0.145, top, 0.044, { up: 0.018 });
      K.box(0.016, 0.012, 0.008, mt.plastic, 0.145, top + PITCH + 0.012, 0.044); // the jumper cap
      for (const dx of [-PITCH / 2, PITCH / 2]) K.box(0.0076, 0.03, 0.0076, mt.plastic, 0.115 + dx, top + PITCH + 0.017, 0.044);
      const ledProf = [[0, 0.013], [0.0025, 0.0126], [0.0041, 0.0108], [0.0045, 0.0085], [0.0045, 0.0012], [0.0052, 0.0012], [0.0052, 0], [0, 0]];
      const phaseLeds = ledZ.map((z) => K.lathe(ledProf, 10, new THREE.MeshStandardMaterial({ color: 0x9C1C16, emissive: 0xFF2A1A, emissiveIntensity: 0, roughness: 0.35, transparent: true, opacity: 0.9 }), ledX, top + 0.002, z));
      // wires: the motor's five (blue pink yellow orange red) from its cover to the plug; jumpers off the back and side
      [WIRE.blue, WIRE.pink, WIRE.yellow, WIRE.orange, WIRE.red].forEach((hex, i) => {
        const z0 = zp - 0.034 + (i - 2) * 0.0036, z1 = bz + (i - 2) * 0.0075;
        K.wire([[mx + 0.025, BT + 0.012, z0], [mx + 0.045, BT + 0.011, z0 + 0.004], [0.06, BT + 0.009, (z0 + z1) / 2], [bx - 0.066, top + 0.009, z1], [bx - 0.057, top + 0.009, z1]], hex, 0.0017);
      });
      [WIRE.orange, WIRE.yellow, WIRE.green, WIRE.blue].forEach((hex, i) => { const z = bz + (i - 1.5) * PITCH, x = 0.172 + i * 0.008; K.wire([[0.15, top + PITCH + 0.032, z], [0.152, top + 0.06, z - 0.004], [x, BT + 0.035, -0.08], [x, BT + 0.006, -0.16], ...offBack(x)], hex); });
      [WIRE.red, WIRE.black].forEach((hex, i) => { const x = 0.115 + (i - 0.5) * PITCH, z = 0.15 + i * 0.012; K.wire([[x, top + PITCH + 0.032, 0.044], [x + 0.01, top + 0.06, 0.06], [0.19, BT + 0.02, z], [0.234, BT - 0.04, z], [0.236, BT - 0.13, z]], hex); });
      const root = P.group(...bn.parts, ...K.done(), card, pointer, chipText, ...phaseLeds);
      const led = statusLed(THREE, root, { at: [bx - 0.04, top + 0.0015, 0.044], r: 0.003 });
      const HALF = [[0], [0, 1], [1], [1, 2], [2], [2, 3], [3], [3, 0]];
      // shown: the pointer's angle, following the state's (unwrapped: a 720° turn goes round twice) at most
      // max(STEP_MIN_DPS, 1.5 × the gap) °/s; the phase LEDs chase while it turns or the state says moving
      let phase = 0, shownA = null, lastT = null, dir = 1, lit = '';
      return {
        root,
        get shownAngle() { return shownA; },
        update(s, t) {
          const a = num(s.angle), dt = lastT == null ? 0 : Math.min(0.2, Math.max(0, t - lastT)); lastT = t;
          if (shownA == null) shownA = a; // as built: at its angle, no turn
          const gap = a - shownA, v = Math.max(STEP_MIN_DPS, Math.abs(gap) * 1.5) * dt;
          shownA = Math.abs(gap) <= v ? a : shownA + Math.sign(gap) * v;
          if (Math.abs(gap) > 0.01) dir = gap > 0 ? 1 : -1;
          pointer.rotation.z = -(shownA * Math.PI) / 180;
          const run = (!!s.moving || Math.abs(gap) > 0.5) && s.status !== 'offline' && s.status !== 'fault';
          if (run) phase += dt * (4 + num(s.rpm) * 0.8) * dir;
          const on = run ? HALF[((Math.floor(phase) % 8) + 8) % 8] : [], key = on.join();
          if (key !== lit) { lit = key; phaseLeds.forEach((l, i) => { l.material.emissiveIntensity = on.includes(i) ? 2.6 : 0; }); }
          led.set(s, t, 0xFF3A2A, 1.4);
        },
      };
    },
  },

  // A passive buzzer module: blue PCB, the black round buzzer with its centre hole, an SMD transistor, three pins
  // (S + −) into the breadboard. On: sound rings spread from it and the buzzer shivers.
  kit_buzzer: {
    icon: 'speaker', size: 0.5,
    edit: [{ field: 'on', kind: 'switch', label: 'buzzer', action: 'set' }],
    format: (s) => (s.on ? 'buzzing' : 'quiet'),
    active: (s) => !!s.on,
    control: { kind: 'switch', field: 'on' },
    model({ THREE, P, M }) {
      const mt = makeMats(THREE), K = shop(THREE, mt), bn = bench(THREE, P, M);
      const bz = -0.0125, xs = [-PITCH, 0, PITCH], hz = 0.0065, top = B + PITCH + T, cz = -0.018;
      K.header(3, 0, B, hz); K.board(0.075, 0.05, 0, B + PITCH, bz, 0x1F5FAF, ({ text, pad, hole }) => {
        xs.forEach((x, i) => { pad(x, hz - bz); text(['S', '+', '−'][i], x, hz - bz + 0.0068, 0.0042); });
        hole(-0.029, -0.016); hole(0.029, -0.016); text('BUZZER', -0.024, 0.009, 0.0032); text('Q1', 0.027, 0.0, 0.0032);
      });
      K.solder(3, 0, top, hz);
      K.box(0.0087, 0.003, 0.0039, mt.chip, 0.027, top + 0.0015, bz + 0.016); // SOT-23 transistor
      for (const [dx, dz] of [[-0.0028, -0.0028], [0.0028, -0.0028], [0, 0.0028]]) K.box(0.0013, 0.0012, 0.0022, mt.tin, 0.027 + dx, top + 0.0006, bz + 0.016 + dz);
      K.smd(-0.026, top, bz + 0.018);
      const prof = [[0, 0.018], [0.0032, 0.018], [0.0032, 0.025], [0.0172, 0.025], [0.018, 0.0242], [0.018, 0.0008], [0.0172, 0], [0, 0]];
      const buzz = K.lathe(prof, 28, mt.of(0x161718, 0.55), 0, top, cz);
      wire3(K, xs, 0.03);
      const root = P.group(...bn.parts, ...K.done(), buzz);
      const ring = soundRings(THREE, root, [0, top + 0.04, cz], { from: 0.05, to: 0.26 });
      const led = statusLed(THREE, root, { at: [-0.029, top + 0.0015, 0.004], r: 0.0028 });
      return {
        root,
        update(s, t) {
          const on = !!s.on && s.status !== 'offline';
          buzz.position.x = on ? Math.sin(t * 97) * 0.0007 : 0; buzz.position.z = cz + (on ? Math.cos(t * 83) * 0.0007 : 0);
          buzz.scale.y = on ? 1 + 0.025 * Math.sin(t * 131) : 1;
          ring(on ? 1 : 0, t, 1.6);
          led.set(s, t);
        },
      };
    },
  },

  // A MAX98357A I2S amplifier board (purple PCB, green screw terminal, 7-pin header) on the breadboard, wired to a
  // small passive speaker lying face up: steel frame, black paper cone, dust cap. While it plays the cone pumps (its
  // travel grows with the volume) in the sound's rhythm, and sound rings rise from it.
  kit_speaker: {
    icon: 'speaker', size: 0.5,
    edit: [{ field: 'playing', kind: 'switch', label: 'play', action: 'play' }, { field: 'volume', kind: 'slider', step: 1, unit: '%', label: 'volume', top: 'max', action: 'play' }],
    format: (s) => { const snd = ['beep', 'chime', 'alarm', 'music'].includes(s.sound) ? s.sound : 'beep'; return s.playing ? (num(s.volume) <= 0 ? `playing ${snd} · muted` : `playing ${snd}`) : 'quiet'; },
    active: (s) => !!s.playing,
    control: { kind: 'switch', field: 'playing' },
    model({ THREE, P, M }) {
      const mt = makeMats(THREE), K = shop(THREE, mt), bn = bench(THREE, P, M, { bd: 0.11 });
      const ax = 0.08, az = 0.0, top = B + PITCH + T, hz = 0.025, pins = ['LRC', 'BCLK', 'DIN', 'GAIN', 'SD', 'GND', 'Vin'];
      const px = (i) => ax + (i - 3) * PITCH;
      K.header(7, ax, B, hz);
      K.board(0.058, 0.062, ax, B + PITCH, az, 0x4B2A86, ({ text, pad, hole }) => {
        pins.forEach((n, i) => { pad(px(i) - ax, hz - az); text(n, px(i) - ax, hz - az - 0.0058, 0.0021); });
        text('MAX98357A', 0, 0.006, 0.0036); text('I2S AMP', 0, -0.0005, 0.003); text('+', -0.0095, -0.0105, 0.0035); text('−', 0.0095, -0.0105, 0.0035);
        hole(-0.024, -0.024, 0.0035); hole(0.024, -0.024, 0.0035);
      });
      K.solder(7, ax, top, hz);
      K.box(0.009, 0.0024, 0.009, mt.chip, ax, top + 0.0012, az + 0.006);
      for (const [x, z] of [[-0.012, 0.008], [0.013, 0.004], [0.013, 0.01]]) K.smd(ax + x, top, az + z, true, 0xB8925A);
      const term = K.box(0.042, 0.03, 0.021, mt.of(0x2E8B57, 0.5), ax, top + 0.015, az - 0.0195);
      for (const dx of [-0.0095, 0.0095]) { K.cyl(0.0045, 0.0045, 0.002, mt.tin, ax + dx, top + 0.031, term.position.z, 10); K.box(0.007, 0.007, 0.001, mt.plastic, ax + dx, top + 0.009, az - 0.0306); }
      // the speaker: magnet and frame static, the cone and dust cap one moving group
      const spx = -0.06, spz = -0.12, steel = mt.of(0xA2A7AC, 0.35, 0.85);
      K.cyl(0.025, 0.025, 0.003, steel, spx, BT + 0.0015, spz, 24); K.cyl(0.024, 0.024, 0.02, mt.of(0x2E3034, 0.4, 0.5), spx, BT + 0.013, spz, 24); K.cyl(0.026, 0.026, 0.003, steel, spx, BT + 0.0245, spz, 24);
      const frameMat = new THREE.MeshStandardMaterial({ color: 0xA2A7AC, roughness: 0.35, metalness: 0.85, side: THREE.DoubleSide });
      K.put(K.lathe([[0.022, 0.026], [0.03, 0.027], [0.056, 0.04], [0.0612, 0.041], [0.0612, 0.0445], [0.0545, 0.0445]], 32, frameMat, spx, BT, spz));
      K.put(K.lathe([[0.0505, 0.0452], [0.0525, 0.0474], [0.0555, 0.048], [0.0585, 0.0468], [0.0595, 0.0446]], 32, mt.of(0x232326, 0.85), spx, BT, spz)); // the surround
      for (const dz of [-0.012, 0.012]) K.box(0.009, 0.001, 0.005, mt.tin, spx + 0.064, BT + 0.0435, spz + dz);
      const cone = new THREE.Group(); cone.position.set(spx, BT, spz);
      const paper = new THREE.MeshStandardMaterial({ color: 0x1B1B1D, roughness: 0.92, side: THREE.DoubleSide });
      cone.add(K.lathe([[0.0155, 0.031], [0.033, 0.0386], [0.0515, 0.0455]], 32, paper, 0, 0, 0), K.lathe([[0.0001, 0.0408], [0.008, 0.0398], [0.0135, 0.0362], [0.0165, 0.0315]], 24, mt.of(0x111113, 0.4), 0, 0, 0));
      // wires: speaker pair from the terminal to the tabs; I2S and power jumpers off the bench's right edge
      [WIRE.red, WIRE.black].forEach((hex, i) => { const dx = i ? 0.0095 : -0.0095, tz = spz + (i ? 0.012 : -0.012); K.wire([[ax + dx, top + 0.009, az - 0.031], [ax + dx, top + 0.006, az - 0.05], [0.03, BT + 0.025, tz + 0.02], [spx + 0.075, BT + 0.046, tz], [spx + 0.066, BT + 0.0445, tz]], hex, 0.002); });
      [[0, WIRE.yellow], [1, WIRE.green], [2, WIRE.blue], [5, WIRE.black], [6, WIRE.red]].forEach(([i, hex], k) => {
        const x = px(i), z = 0.038, ez = 0.11 + k * 0.009; K.plug(x, z);
        K.wire([[x, B + 0.03, z], [x + 0.008, B + 0.05, z + 0.03], [0.16, BT + 0.02, ez], [0.205, BT + 0.006, ez], [0.236, BT - 0.04, ez], [0.238, BT - 0.13, ez]], hex);
      });
      const root = P.group(...bn.parts, ...K.done(), cone);
      const ring = soundRings(THREE, root, [spx, BT + 0.075, spz], { from: 0.08, to: 0.34 });
      const led = statusLed(THREE, root, { at: [ax + 0.022, top + 0.0015, az + 0.012], r: 0.0026 });
      // each sound's loudness over time, 0–1
      const ENV = {
        beep: (t) => (t % 0.5 < 0.25 ? 1 : 0),
        chime: (t) => Math.exp(-3 * (t % 1.2)),
        alarm: (t) => (Math.floor(t * 4) % 2 ? 1 : 0.55),
        music: (t) => 0.45 + 0.55 * Math.abs(Math.sin(t * 3.1) * Math.sin(t * 1.7 + 0.4)),
      };
      return {
        root,
        update(s, t) {
          const play = !!s.playing && s.status !== 'offline', vol = Math.min(1, Math.max(0, num(s.volume) / 100));
          const e = play ? (ENV[s.sound] || ENV.beep)(t) * vol : 0;
          cone.position.y = BT + e * 0.0028 * Math.sin(t * Math.PI * 2 * 9);
          ring(e > 0.02 ? 0.3 + 0.7 * e : 0, t, 1.2);
          led.set(s, t);
        },
      };
    },
  },

  // A 0.96" 128×64 OLED (SSD1306) on a clear easel: blue PCB, black glass, four pins on the top edge with jumper ends.
  // Drawn larger than the kit scale so its text reads from the room. The text is drawn at the panel's real 128×64 and
  // thresholded, so every pixel is fully lit or dark, as on the real panel; word-wrapped to four lines of 16.
  kit_oled: {
    icon: 'display', size: 0.5,
    edit: [{ field: 'on', kind: 'switch', label: 'screen', action: 'show' }],
    format: (s) => {
      const txt = String(s.text ?? '').replace(/\s+/g, ' ').trim();
      if (!s.on || !txt) return 'blank';
      return `shows "${txt.length > 24 ? `${txt.slice(0, 23).trimEnd()}…` : txt}"`;
    },
    active: (s) => !!s.on && !!String(s.text ?? '').trim(),
    control: { kind: 'switch', field: 'on' },
    model({ THREE, P, M }) {
      const mt = makeMats(THREE), K = shop(THREE, mt), bn = bench(THREE, P, M);
      const mod = new THREE.Group(), Km = shop(THREE, mt), W = 0.123, D = 0.12, hz = -D + 0.008, names = ['GND', 'VCC', 'SCL', 'SDA'];
      const xi = (i) => (i - 1.5) * PITCH;
      Km.board(W, D, 0, 0, -D / 2, 0x1F5FAF, ({ text, pad, hole }) => {
        names.forEach((n, i) => { pad(xi(i), hz + D / 2); text(n, xi(i), hz + D / 2 + 0.0068, 0.0036); });
        for (const sx of [-1, 1]) for (const z of [-0.0535, 0.0535]) hole(sx * 0.054, z, 0.0042);
      });
      Km.box(0.12, 0.0045, 0.087, mt.of(0x0C0C0E, 0.12, 0.1), 0, T + 0.00225, -0.0545);
      Km.box(0.05, 0.0012, 0.009, mt.of(0xC98A2B, 0.4), 0, T + 0.0006, -0.0065); // the panel's flex, folding behind
      Km.box(4 * PITCH, PITCH, PITCH, mt.plastic, 0, -PITCH / 2, hz); // header on the back, pins pointing back
      for (let i = 0; i < 4; i++) { Km.box(0.0019, 0.02, 0.0019, mt.gold, xi(i), -PITCH - 0.009, hz); Km.box(0.0076, 0.03, 0.0076, mt.plastic, xi(i), -PITCH - 0.018, hz); }
      Km.solder(4, 0, T, hz);
      const scr = screenTex(THREE, 128, 64);
      scr.tex.magFilter = THREE.NearestFilter; // crisp panel pixels however close the camera gets
      const face = Km.mesh(new THREE.PlaneGeometry(0.098, 0.049), new THREE.MeshStandardMaterial({ color: 0x000000, emissiveMap: scr.tex, emissive: 0xFFFFFF, emissiveIntensity: 1.35, roughness: 0.15 }), 0, T + 0.0048, -0.06);
      face.rotation.x = -Math.PI / 2;
      mod.add(...Km.done(), face);
      mod.position.set(0, B + 0.004, 0.03); mod.rotation.x = 1.27;
      easel(THREE, K, mod, 0.1, -0.09, -0.006);
      mod.updateMatrix();
      const e = [0, 1, 2, 3].map((i) => new THREE.Vector3(xi(i), -PITCH - 0.033, hz).applyMatrix4(mod.matrix).toArray());
      const back = (p, dz) => [p[0], p[1] - 0.012, p[2] - dz];
      K.plug(xi(1) - 0.01, -0.088);
      K.wire([e[0], back(e[0], 0.02), [xi(0) - 0.02, BT + 0.06, -0.15], [xi(0) - 0.03, BT + 0.006, -0.19], ...offBack(xi(0) - 0.032)], WIRE.black);
      K.wire([e[1], back(e[1], 0.018), [xi(1) - 0.01, B + 0.06, -0.08], [xi(1) - 0.01, B + 0.03, -0.088]], WIRE.red);
      K.wire([e[2], back(e[2], 0.022), [xi(2) + 0.01, BT + 0.07, -0.15], [xi(2) + 0.02, BT + 0.006, -0.19], ...offBack(xi(2) + 0.024)], WIRE.yellow);
      K.wire([e[3], back(e[3], 0.024), [xi(3) + 0.02, BT + 0.07, -0.145], [xi(3) + 0.034, BT + 0.006, -0.19], ...offBack(xi(3) + 0.04)], WIRE.green);
      const root = P.group(...bn.parts, ...keepClear(K.done()), mod);
      const led = statusLed(THREE, mod, { at: [0.05, T + 0.0015, -0.006], r: 0.0026 });
      // the panel: text at 128×64 in a monospace sized so 16 characters fill a row, then every pixel snapped on or off
      const { g, tex } = scr; let font = null, shown = null;
      const draw = (lines) => {
        g.fillStyle = '#000'; g.fillRect(0, 0, 128, 64);
        if (lines.length) {
          if (!font) { g.font = 'bold 20px monospace'; const w = g.measureText('M').width || 12; font = `bold ${Math.max(9, Math.min(15, Math.floor((20 * 7.9) / w)))}px monospace`; }
          g.font = font; g.fillStyle = '#FFF'; g.textAlign = 'left'; g.textBaseline = 'middle';
          const y0 = 32 - (lines.length - 1) * 8;
          lines.forEach((ln, i) => g.fillText(ln, 1, y0 + i * 16));
          const img = g.getImageData(0, 0, 128, 64), d = img.data;
          for (let i = 0; i < d.length; i += 4) { const lit = d[i] > 110; d[i] = lit ? 214 : 0; d[i + 1] = lit ? 242 : 0; d[i + 2] = lit ? 255 : 0; d[i + 3] = 255; }
          g.putImageData(img, 0, 0);
        }
        tex.needsUpdate = true;
      };
      return {
        root,
        update(s, t) {
          const on = !!s.on && s.status !== 'offline', key = on ? String(s.text ?? '').slice(0, 64) : '';
          if (key !== shown) { shown = key; draw(wrap(key, 16, 4)); }
          led.set(s, t, HEX.blue, 1.2);
        },
      };
    },
  },
};
