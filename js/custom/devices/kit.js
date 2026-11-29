// Shared parts of the custom room's device models (js/custom/devices/<category>.js): a status LED with a fault glow,
// mesh merging (fewer draw calls, so 20 devices stay smooth on a phone) and the number helpers card status lines use.
// Nothing here imports 'three': models get THREE from their context, so the page, Node checks and thumbnails share them.

export const HEX = { green: 0x2FBF71, red: 0xE0563A, amber: 0xFFB020, blue: 0x3AB7FF, off: 0x2E3337 };

// The colours a light device can take (the catalog's `color` enum), as hex.
export const LIGHT_HEX = { white: 0xFFFFFF, warm: 0xFFB46B, blue: 0x3A8CFF, purple: 0x8A5CFF, red: 0xFF3A3A, green: 0x3AE07A };

export const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0); // null, NaN and text read as 0
export const clamp01 = (v) => Math.min(1, Math.max(0, num(v)));
export const pct = (v) => Math.round(clamp01(v) * 100); // a 0–1 field as a whole percent
export const oneDecimal = (v) => String(Number(num(v).toFixed(1))); // 21 → "21", 19.5 → "19.5", no float noise

// One radial glow texture for every LED (created on first use).
let glowTex = null;
export function glowMap(THREE) {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  const rg = g.createRadialGradient(32, 32, 0, 32, 32, 32); rg.addColorStop(0, 'rgba(255,255,255,1)'); rg.addColorStop(0.22, 'rgba(255,255,255,.85)'); rg.addColorStop(0.5, 'rgba(255,255,255,.3)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c); glowTex.colorSpace = THREE.SRGBColorSpace; glowTex.userData.shared = true; // room3d never disposes a shared texture
  return glowTex;
}

// A device's status LED: a small emissive sphere added to `parent` at `at`, or an LED mesh a builder already made
// (`mesh`, e.g. P.smallCamera's). set(slice, t, hex, level) each frame:
//   offline → a dark dot (no light) · fault → blinking red with a screen-sized red glow · busy → `hex` pulsing ·
//   otherwise `hex` (green by default) at `level`.
// The LED itself is a pixel or two from the room camera, so a fault also shows the glow (as Home's do): depth-tested,
// normal blending (an additive red washes out to white on a pale wall), and moved up to 12 cm toward the camera each
// frame (onBeforeRender), so its own device never cuts it in half.
export function statusLed(THREE, parent, { at = [0, 0, 0], r = 0.007, mesh = null, size = 0.045 } = {}) {
  const led = mesh || new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), new THREE.MeshStandardMaterial({ color: HEX.green, emissive: HEX.green, emissiveIntensity: 1.5 }));
  if (!mesh) { led.position.set(...at); parent.add(led); }
  const host = led.parent, mat = led.material;
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowMap(THREE), color: HEX.red, transparent: true, depthWrite: false, sizeAttenuation: false, opacity: 0 }));
  glow.scale.setScalar(size); glow.visible = false; glow.userData.noAO = true; glow.raycast = () => {}; host.add(glow);
  const home = led.position.clone(), toCam = new THREE.Vector3();
  glow.position.copy(home);
  glow.onBeforeRender = (renderer, scene, cam) => {
    toCam.copy(cam.position); host.worldToLocal(toCam).sub(home); const d = toCam.length() || 1;
    glow.position.copy(home).addScaledVector(toCam, Math.min(0.12, d * 0.5) / d); glow.updateMatrixWorld();
  };
  const paint = (hex, k) => { mat.color.setHex(hex); mat.emissive.setHex(hex); mat.emissiveIntensity = k; };
  return {
    mesh: led,
    set(s, t, hex = HEX.green, level = 1.5) {
      const st = s && s.status, blink = Math.floor(t * 3) % 2 === 0;
      glow.visible = st === 'fault';
      if (st === 'offline') paint(HEX.off, 0);
      else if (st === 'fault') { paint(HEX.red, blink ? 6 : 1); glow.material.opacity = blink ? 1 : 0.25; }
      else paint(hex, st === 'busy' ? level * (0.55 + 0.45 * Math.sin(t * 6)) : level);
    },
  };
}

// A light device's real light: a point light added to `parent` at `at`, dark until the model sets its intensity. No
// shadows (each is six cube renders a frame), and room3d.js gives only LIGHT_BUDGET lit lights at a time a slot
// (a model finds its lights by walking its root for lights). Intensity ~2–3 at full for a lamp; `distance` how far it reaches.
export function pointLight(THREE, parent, at, { hex = 0xFFCF98, distance = 6, decay = 1.7 } = {}) {
  const L = new THREE.PointLight(hex, 0, distance, decay);
  L.position.set(...at); L.castShadow = false; parent.add(L);
  return L;
}

// One mesh from several siblings (their transforms in their common parent baked in), in `material`: one draw call
// instead of many. The parts must have no maps (no uvs are kept). tint: each part's material colour becomes its vertex
// colour (give a white, vertexColors material). consume: the parts leave their parent and free their geometry.
export function mergeMeshes(THREE, meshes, material, { tint = false, consume = false } = {}) {
  const pos = [], nrm = [], col = [], uvs = [], idx = [], v = new THREE.Vector3(), nm = new THREE.Matrix3(); let hasUv = false;
  for (const m of meshes) {
    m.updateMatrix(); nm.getNormalMatrix(m.matrix);
    const g = m.geometry, P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, base = pos.length / 3, c = m.material.color; if (U) hasUv = true;
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(m.matrix); pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize(); nrm.push(v.x, v.y, v.z);
      if (tint) col.push(c.r, c.g, c.b);
      uvs.push(U ? U.getX(i) : 0, U ? U.getY(i) : 0); // kept for a textured material (the leaves)
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.getX(i));
    else for (let i = 0; i < P.count; i++) idx.push(base + i);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  if (tint) geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  if (hasUv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  const out = new THREE.Mesh(geo, material); out.castShadow = out.receiveShadow = true;
  if (consume) for (const m of meshes) { m.removeFromParent(); m.geometry.dispose(); }
  return out;
}

// A small repeating canvas texture (a new texture each call, so a model can scroll its own offset). draw(g, w, h) paints it.
export function canvasTex(THREE, draw, w = 64, h = 64) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// A small optical breadboard w × d m with four feet: the plate's top is at y = BOARD_TOP. Its 25 mm hole grid is drawn
// on a texture. Returns the parts, for P.group.
export const BOARD_TOP = 0.09;
export function breadboard(THREE, P, M, w, d) {
  const grid = canvasTex(THREE, (g, cw, ch) => {
    g.fillStyle = '#7A838C'; g.fillRect(0, 0, cw, ch); g.fillStyle = '#2A2F34';
    for (const x of [16, 48]) for (const y of [16, 48]) { g.beginPath(); g.arc(x, y, 4, 0, Math.PI * 2); g.fill(); }
  });
  grid.repeat.set(w / 0.05, d / 0.05);
  const mat = new THREE.MeshStandardMaterial({ map: grid, roughness: 0.6, metalness: 0.05 });
  const plate = P.box(w, 0.03, d, mat, 0, BOARD_TOP - 0.015, 0, 0.004);
  const feet = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => P.cyl(0.016, 0.02, BOARD_TOP - 0.03, M.black, sx * (w / 2 - 0.035), (BOARD_TOP - 0.03) / 2, sz * (d / 2 - 0.035), 10));
  return [plate, ...feet];
}

// Per-frame helpers for models that animate toward their state. ease(): move `cur` toward `target` by a share of the gap
// per second (k), snapping when close. stepper(): a function (t) → seconds since its last call, at most 0.2 (so a long pause
// is a short step); the first call gives a whole step, so a model starts at its state.
export const ease = (cur, target, dt, k = 8) => (Math.abs(target - cur) < 0.002 ? target : cur + (target - cur) * Math.min(1, dt * k));
export function stepper() { let last = null; return (t) => { const dt = last == null ? 1 : Math.min(0.2, Math.max(0, t - last)); last = t; return dt; }; }

// A mesh with its own glow material (never shared), no shadows: dark until a model sets emissiveIntensity.
export function glowMesh(THREE, geo, hex, emissive, roughness = 0.5) {
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: hex, emissive: emissive ?? hex, emissiveIntensity: 0, roughness }));
}

// The edge kit's effects switch: what only shows an effect (sound rings, the ultrasonic beam, the camera's view cone and
// boxes, an LED's halo, water drops and bubbles, the sensors' reading tags) shows while FX.on; what the device itself
// shows (a lit LED and its light, digits, text, a pointer, spinning cups, water in a tube) always does. room3d.js reads
// the visitor's choice (localStorage ncb.fx) and the page's ✦ button sets it.
export const FX = { on: true };
// An effect-only object: on layer 1 (the room's camera sees it; the AI camera's picture, camview.js, and the
// ultrasonic's ray, measure.js, do not), never tapped, shadowed, ambient-occluded or counted in a module's bounds.
export function fxOnly(o) {
  o.traverse((x) => { x.layers.set(1); x.userData.fx = x.userData.noAO = x.userData.noRaycast = true; x.raycast = () => {}; x.castShadow = x.receiveShadow = false; x.renderOrder = 5; });
  return o;
}

// A small text tag that faces the camera, redrawn only when its text changes: tag(THREE, { w, h }) →
// { sprite, set(text, hex) }. w is its width in metres; the canvas is 256 px wide at w's aspect. sprite.userData.pop
// scales it (a pop-in); its size is set as it renders (closer than TAG_NEAR it shrinks), not by its scale.
export const TAG_NEAR = 0.9;
export function textTag(THREE, { w = 0.2, h = 0.05, px = 256 } = {}) {
  const c = document.createElement('canvas'); c.width = px; c.height = Math.round((px * h) / w); const g = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = fxOnly(new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0 })));
  sprite.scale.set(w, h, 1); sprite.visible = false; sprite.userData.pop = 1;
  // w × h (times userData.pop) from TAG_NEAR m away and farther; closer, smaller with the distance, so a tag between a
  // close-up camera and its subject never fills the view
  const at = new THREE.Vector3();
  sprite.onBeforeRender = (r, s, cam) => {
    sprite.getWorldPosition(at); const k = Math.min(1, at.distanceTo(cam.position) / TAG_NEAR) * sprite.userData.pop;
    sprite.scale.set(w * k, h * k, 1); sprite.updateMatrixWorld();
  };
  let shown = null;
  return {
    sprite,
    set(text, hex = '#29C5E6') {
      const key = `${text}|${hex}`; if (key === shown) return; shown = key;
      const W = c.width, H = c.height, r = H * 0.42;
      g.clearRect(0, 0, W, H);
      g.fillStyle = 'rgba(12,22,30,.78)'; g.beginPath(); g.moveTo(r, 2); g.lineTo(W - r, 2); g.arc(W - r, H / 2, H / 2 - 2, -Math.PI / 2, Math.PI / 2); g.lineTo(r, H - 2); g.arc(r, H / 2, H / 2 - 2, Math.PI / 2, Math.PI * 1.5); g.fill();
      g.fillStyle = hex; g.beginPath(); g.arc(r * 0.9, H / 2, H * 0.13, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#F2F7FA'; g.font = `600 ${Math.round(H * 0.5)}px Inter, "Segoe UI", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      let s = String(text); while (s.length > 4 && g.measureText(s).width > W - r * 2.6) s = `${s.slice(0, -2)}…`;
      g.fillText(s, W / 2 + r * 0.35, H / 2 + 1); tex.needsUpdate = true;
    },
  };
}

// A canvas texture the model redraws on change: { c, tex, g }.
export function screenTex(THREE, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return { c, tex, g: c.getContext('2d') };
}
