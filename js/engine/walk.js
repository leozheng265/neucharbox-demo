// Walking the point of view (camOpts.walk in renderer.js): which way a key moves the target and the camera together.
//   walkDelta(cam, target, code, out) → out (a THREE.Vector3) set to the move, or null for a key that does not walk.
// W / ↑ forward and S / ↓ back along the way the camera faces, flattened onto the floor; A / ← and D / → sideways;
// Q / PageDown down and E / PageUp up. A step is 6 % of the camera's distance, from 8 cm to 50 cm (a near view steps
// finely). cam and target are THREE.Vector3s; nothing is allocated.
export const WALK_KEYS = { KeyW: [0, 1, 0], ArrowUp: [0, 1, 0], KeyS: [0, -1, 0], ArrowDown: [0, -1, 0], KeyA: [-1, 0, 0], ArrowLeft: [-1, 0, 0],
  KeyD: [1, 0, 0], ArrowRight: [1, 0, 0], KeyQ: [0, 0, -1], PageDown: [0, 0, -1], KeyE: [0, 0, 1], PageUp: [0, 0, 1] };

export const walkStep = (dist) => Math.min(0.5, Math.max(0.08, dist * 0.06));

export function walkDelta(cam, target, code, out) {
  const m = WALK_KEYS[code]; if (!m) return null;
  let fx = target.x - cam.x, fz = target.z - cam.z; const L = Math.hypot(fx, fz);
  if (L < 1e-6) { fx = 0; fz = -1; } else { fx /= L; fz /= L; }
  const step = walkStep(cam.distanceTo(target)), sx = -fz, sz = fx; // the camera's right on the floor: forward × up
  return out.set((fx * m[1] + sx * m[0]) * step, m[2] * step, (fz * m[1] + sz * m[0]) * step);
}

// A bound that only stops a move outward: past [lo, hi] a value may come back in or stay, never go further out than `was`.
export const bound = (v, was, [lo, hi]) => (v < lo && v < was ? Math.min(was, lo) : v > hi && v > was ? Math.max(was, hi) : v);
// One step applied: the target moves by the key's delta within `bounds` ({ x, y, z: [lo, hi] }, as bound()) and the
// camera by what the target actually moved, so the view angle holds. tmp: a spare Vector3. False for another key.
export function walkApply(cam, target, code, bounds, tmp) {
  if (!walkDelta(cam, target, code, tmp)) return false;
  const wx = target.x, wy = target.y, wz = target.z;
  target.set(bound(wx + tmp.x, wx, bounds.x), bound(wy + tmp.y, wy, bounds.y), bound(wz + tmp.z, wz, bounds.z));
  cam.x += target.x - wx; cam.y += target.y - wy; cam.z += target.z - wz;
  return true;
}
