// Room-level effects of the edge kit (devices/kit.js FX): what one device shows over others or over itself, driven
// only by the state room3d.update() is given (so it plays the same for the page's own runs and for state that comes
// from a box, e.g. the Virtual lab's ingestEdge):
//   · kit_camera: a corner-bracket box and a name tag over each device it lists (objects) that is in its view, in the
//     colour its monitor gives that name (edgekit-in.js COLS order).
//   · the sensors (READING_TYPES): when their reading changes, a tag over the module with the new reading pops up
//     and fades after TAG_HOLD_S, and a ring spreads on the desk round it. The first reading a module shows is no change.
// createEffects({ THREE, scene, entries, hubObject }) → { update(state, t, dt), drop(id), tagOf(id), boxesOf(id), dispose() }
//   entries() → [[id, { type, holder }]] (room3d's devices). No allocation per frame: boxes and tags are pooled per
//   device and the camera's matches are found again at most every MATCH_S seconds (or when its list changes).
import { FX, fxOnly, textTag } from './devices/kit.js';
import { DEVICE_UI } from './devices/index.js';
import { labelOf, eyeOf, shownBoxOf, CAMERA_FOV } from './measure.js';

export const READING_TYPES = new Set(['kit_light', 'kit_mic', 'kit_dht11', 'kit_tds', 'kit_mpu6050', 'kit_hall']);
export const TAG_HOLD_S = 2.6, MATCH_S = 0.5, MAX_BOXES = 5, TAG_W = 0.19;
const CAMERA_RANGE = 6;
const COLS = [0x3AE07A, 0x3AB7FF, 0xFFB020, 0xFF6FD8, 0xB88CFF, 0xFF7A62]; // the camera monitor's box colours, in order
const reading = (s) => !!s && s.status !== 'offline' && s.status !== 'fault';
const objectsOf = (v) => (typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter((x) => x && x.toLowerCase() !== 'none') : []);
// What a sensor's tag says: its card line without the manual mark (the tag is about the value).
export function readingText(type, s) {
  const f = DEVICE_UI[type]?.format; if (!f || !s) return '';
  return String(f(s)).replace(/ · manual$/, '');
}

export function createEffects({ THREE, scene, entries, hubObject }) {
  const per = new Map(); // id → { boxes?, tag?, ring?, ... }
  const v = new THREE.Vector3(), box = new THREE.Box3();

  // A corner-bracket box: 8 corners × 3 strokes, its positions rewritten in place.
  function bracket() {
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24 * 2 * 3), 3));
    const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x3AE07A, transparent: true, opacity: 0.9, depthWrite: false }));
    lines.frustumCulled = false; lines.name = 'camera_box';
    const tag = textTag(THREE, { w: 0.15, h: 0.03 });
    const g = new THREE.Group(); g.add(lines, tag.sprite); fxOnly(g); g.visible = false; scene.add(g);
    tag.sprite.visible = true;
    return { g, lines, tag, key: '' };
  }
  function fitBracket(b, bb) {
    const a = b.lines.geometry.attributes.position.array, mn = bb.min, mx = bb.max, k = 0.28;
    const L = [(mx.x - mn.x) * k, (mx.y - mn.y) * k, (mx.z - mn.z) * k]; let i = 0;
    for (const x of [mn.x, mx.x]) for (const y of [mn.y, mx.y]) for (const z of [mn.z, mx.z]) {
      const sx = x === mn.x ? 1 : -1, sy = y === mn.y ? 1 : -1, sz = z === mn.z ? 1 : -1;
      a[i++] = x; a[i++] = y; a[i++] = z; a[i++] = x + sx * L[0]; a[i++] = y; a[i++] = z;
      a[i++] = x; a[i++] = y; a[i++] = z; a[i++] = x; a[i++] = y + sy * L[1]; a[i++] = z;
      a[i++] = x; a[i++] = y; a[i++] = z; a[i++] = x; a[i++] = y; a[i++] = z + sz * L[2];
    }
    b.lines.geometry.attributes.position.needsUpdate = true;
    b.tag.sprite.position.set((mn.x + mx.x) / 2, mx.y + 0.025, (mn.z + mx.z) / 2);
  }

  // The camera: which listed names are devices in its view cone (as measure.js decides what it sees), nearest first.
  function matches(id, holder, list, all) {
    const half = (CAMERA_FOV / 2) * (Math.PI / 180), { at, fwd } = eyeOf(THREE, holder), out = [];
    const look = (oid, obj, type) => {
      const name = labelOf(type), i = list.indexOf(name); if (i < 0 || !obj) return;
      shownBoxOf(THREE, obj, box); if (box.isEmpty()) return;
      box.getCenter(v).sub(at); const dist = v.length();
      if (dist < 0.05 || dist > CAMERA_RANGE || v.normalize().dot(fwd) < Math.cos(half)) return;
      out.push({ oid, obj, name, hex: COLS[i % COLS.length], dist });
    };
    for (const [oid, o] of all) if (oid !== id) look(oid, o.holder, o.type);
    look('hub', hubObject, 'hub');
    return out.sort((a, b) => a.dist - b.dist).slice(0, MAX_BOXES);
  }

  function ringFor() {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 40), new THREE.MeshBasicMaterial({ color: 0x29C5E6, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    m.rotation.x = -Math.PI / 2; m.name = 'reading_ring'; fxOnly(m); m.visible = false; scene.add(m); return m;
  }

  return {
    update(state, t, stateOf = (id) => state?.[id]) { // stateOf: what the device shows (room3d: its state with what was measured)
      const all = entries();
      for (const [id, o] of all) {
        const s = stateOf(id);
        if (o.type === 'kit_camera') {
          let e = per.get(id); if (!e) per.set(id, (e = { boxes: [], list: '', at: -1, found: [] }));
          const on = FX.on && reading(s), list = on ? objectsOf(s.objects) : [], key = list.join('|');
          if (on && list.length && (key !== e.list || t - e.at > MATCH_S || t < e.at)) { e.list = key; e.at = t; e.found = matches(id, o.holder, list, all); }
          if (!on || !list.length) { e.found = []; e.list = key; }
          while (e.boxes.length < e.found.length) e.boxes.push(bracket());
          e.boxes.forEach((b, i) => {
            const f = e.found[i]; b.g.visible = !!f; if (!f) return;
            shownBoxOf(THREE, f.obj, box); box.expandByScalar(0.012); fitBracket(b, box);
            b.lines.material.color.setHex(f.hex); b.tag.set(f.name, `#${f.hex.toString(16).padStart(6, '0')}`); b.tag.sprite.material.opacity = 0.95;
          });
        } else if (READING_TYPES.has(o.type)) {
          let e = per.get(id); if (!e) per.set(id, (e = { text: null, since: -99, tag: null, ring: null }));
          const text = reading(s) ? readingText(o.type, s) : '';
          if (e.text !== null && text && text !== e.text) e.since = t; // a change: show it
          e.text = text;
          const age = t - e.since, live = FX.on && text && age >= 0 && age < TAG_HOLD_S + 0.6;
          if (live && !e.tag) { e.tag = textTag(THREE, { w: TAG_W, h: TAG_W * 0.22 }); e.tag.sprite.name = 'reading_tag'; scene.add(e.tag.sprite); e.ring = ringFor(); }
          if (!e.tag) continue;
          e.tag.sprite.visible = e.ring.visible = !!live; if (!live) continue;
          e.tag.set(text);
          // over the module: its shown bounds (the holder may move: re-read while the tag shows)
          shownBoxOf(THREE, o.holder, box); box.getCenter(v);
          const pop = age < 0.25 ? 1 + 0.18 * Math.sin((age / 0.25) * Math.PI) : 1;
          e.tag.sprite.position.set(v.x, box.max.y + 0.06, v.z); e.tag.sprite.userData.pop = pop;
          e.tag.sprite.material.opacity = age < TAG_HOLD_S ? 0.95 : 0.95 * Math.max(0, 1 - (age - TAG_HOLD_S) / 0.6);
          const rp = Math.min(1, age / 0.9), r = 0.06 + rp * 0.18;
          e.ring.visible = rp < 1; e.ring.position.set(v.x, box.min.y + 0.004, v.z); e.ring.scale.setScalar(r); e.ring.material.opacity = 0.55 * (1 - rp);
        }
      }
    },
    drop(id) {
      const e = per.get(id); if (!e) return;
      const free = (o) => { if (!o) return; o.removeFromParent(); o.traverse((x) => { x.geometry?.dispose?.(); if (x.material) { x.material.map?.dispose?.(); x.material.dispose(); } }); };
      for (const b of e.boxes ?? []) free(b.g);
      free(e.tag?.sprite); free(e.ring);
      per.delete(id);
    },
    tagOf: (id) => per.get(id)?.tag?.sprite ?? null,
    boxesOf: (id) => (per.get(id)?.boxes ?? []).filter((b) => b.g.visible).map((b, i) => per.get(id).found[i].oid), // the ids boxed now
    dispose() { for (const id of [...per.keys()]) this.drop(id); },
  };
}
