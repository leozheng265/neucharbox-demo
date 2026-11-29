// Check 19: the custom room: catalog copy and layout model (js/custom/catalog.js, layout.js, tools/sync-catalog.mjs),
// the device UI registry and models (js/custom/devices/), the 3D room (room3d.js) and the scene object (scene.js).
//   customChecks({ report, guardHits }) runs the checks below in Node; the 3D ones use test/build.mjs's fake canvas
//   and stub renderer.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { env, stubRenderer } from './build.mjs';
import { ICONS } from '../js/engine/icons.js';
import { controlFor, editsFor } from '../js/engine/controls.js';

// Every state the catalog can reach for a type, as store slices: the initial state; each edit field at its min and
// max (a bool both ways); each value an action's effects can write (a constant, every enum value of the argument it
// takes, an argument's min and max times its scale, a bool argument both ways); each of those in every status.
export function reachableStates(t) {
  const base = { ...t.initial }, out = [base];
  for (const e of t.edit || []) out.push(...(e.kind === 'bool' ? [true, false] : [e.min, e.max]).map((v) => ({ ...base, [e.field]: v })));
  for (const a of t.actions || []) for (const f of a.effects || []) {
    if (!f.set) continue;
    if ('value' in f) out.push({ ...base, [f.set]: f.value });
    const p = f.arg ? a.parameters?.properties?.[f.arg] : null; if (!p) continue;
    const vals = p.enum ? p.enum : p.type === 'boolean' ? [true, false] : Number.isFinite(p.minimum) && Number.isFinite(p.maximum) ? [p.minimum, p.maximum].map((v) => v * (f.scale ?? 1)) : [];
    out.push(...vals.map((v) => ({ ...base, [f.set]: v })));
  }
  return ['online', 'busy', 'fault', 'offline'].flatMap((status) => out.map((s) => ({ ...s, status })));
}

export async function customChecks({ report, guardHits }) {
  const check = async (tag, fn) => {
    const p = [];
    const eq = (got, want, what = '') => { if (JSON.stringify(got) !== JSON.stringify(want)) p.push(`${what ? `${what}: ` : ''}got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`); };
    const ok = (c, what = 'check failed') => { if (!c) p.push(what); };
    try { await fn({ eq, ok }); } catch (e) { p.push(`threw: ${String(e.stack || e).split('\n').slice(0, 2).join(' | ')}`); }
    report(tag, p);
  };
  const cat = await import('../js/custom/catalog.js').catch((e) => ({ err: e }));
  const lay = await import('../js/custom/layout.js').catch((e) => ({ err: e }));
  const mods = (fn) => async (t) => { if (cat.err) throw cat.err; if (lay.err) throw lay.err; await fn(t); };

  if (process.env.NCB_LIVE_CATALOG) {
    await check("catalog · copy matches the server's", async ({ eq }) => {
      const tool = fileURLToPath(new URL('../tools/sync-catalog.mjs', import.meta.url));
      const r = spawnSync(process.execPath, [tool, '--check', process.env.NCB_LIVE_CATALOG], { encoding: 'utf8' });
      eq(r.status, 0, `sync-catalog --check exit (${(r.stderr || r.stdout || '').trim().slice(0, 200)})`);
    });
  } else console.log('custom · catalog sync check skipped (set NCB_LIVE_CATALOG)');

  await check("catalog · names and ids follow the server's rule", mods(({ eq, ok }) => {
    const { CATALOG, MAX_DEVICES, typeOf, idFor, nameOf, validId } = cat;
    eq(MAX_DEVICES, 20, 'MAX_DEVICES');
    ok(CATALOG.types.length > 0 && typeOf('floor_lamp') && typeOf('nope') === null, 'typeOf');
    eq(nameOf('floor_lamp', 'floor_lamp'), { name: 'Floor lamp', ref: 'the floor lamp' });
    eq(nameOf('floor_lamp', 'floor_lamp_2'), { name: 'Floor lamp 2', ref: 'the floor lamp 2' });
    eq(idFor('floor_lamp', 1), 'floor_lamp'); eq(idFor('floor_lamp', 2), 'floor_lamp_2');
    ok(validId('floor_lamp', 'floor_lamp') && validId('floor_lamp', 'floor_lamp_2') && validId('floor_lamp', 'floor_lamp_20'), 'valid ids');
    for (const bad of ['floor_lamp_1', 'floor_lamp_21', 'floor_lamp_02', 'x', 'floor_lamp_', 'blinds']) ok(!validId('floor_lamp', bad), `${bad} must be invalid`);
    ok(!validId('nope', 'nope'), 'unknown type');
    const hits = []; for (const t of CATALOG.types) for (const s of [t.name, t.ref, t.faultText]) hits.push(...guardHits(s).map((g) => `${t.type}: ${g}`));
    eq(hits, [], 'guard hits');
  }));

  await check('addDevice · reuses the lowest free number', mods(({ eq }) => {
    const { emptyLayout, addDevice, removeDevice } = lay;
    let L = emptyLayout(); const ids = [];
    let r = addDevice(L, 'floor_lamp'); L = r.layout; ids.push(r.id);
    r = addDevice(L, 'floor_lamp'); L = r.layout; ids.push(r.id);
    L = removeDevice(L, 'floor_lamp');
    r = addDevice(L, 'floor_lamp'); L = r.layout; ids.push(r.id);
    eq(ids, ['floor_lamp', 'floor_lamp_2', 'floor_lamp'], 'ids');
    eq(addDevice(L, 'nope').error, 'unknown', 'unknown type');
    let F = emptyLayout(); for (let i = 0; i < 20; i++) { r = addDevice(F, 'floor_lamp'); F = r.layout; }
    eq(F.devices.length, 20, 'twenty fit');
    eq(F.devices[19].id, 'floor_lamp_20', 'twentieth id');
    const over = addDevice(F, 'floor_lamp'); eq(over.error, 'full', '21st'); eq(over.layout.devices.length, 20, 'unchanged');
    eq(emptyLayout().devices, [], 'empty'); eq(L.devices.length, 2);
    const before = JSON.stringify(L); addDevice(L, 'blinds'); eq(JSON.stringify(L), before, 'input not mutated');
  }));

  await check('clampPos · keeps every mount inside', mods(({ eq, ok }) => {
    const { clampPos, ROOM, HUB_HOME } = lay;
    eq(ROOM, { w: 8, d: 6, h: 2.8 }, 'ROOM'); eq(HUB_HOME, { x: 0, z: -2.4 }, 'HUB_HOME');
    eq(clampPos('floor', { x: 99, z: -99 }, 0.5), { x: 3.75, z: -2.75 }, 'floor corner');
    eq(clampPos('floor', { x: -99, z: 99 }, 0.5), { x: -3.75, z: 2.75 }, 'floor other corner');
    eq(clampPos('wall', { x: 0.5, z: -2 }, 0.5), { x: 0.5, z: -3 }, 'wall nearer the back wall');
    eq(clampPos('wall', { x: -3.9, z: 0 }, 0.5), { x: -4, z: 0 }, 'wall nearer the left wall');
    eq(clampPos('wall', { x: 99, z: -99 }, 0.5), { x: 3.75, z: -3 }, 'wall along the back wall');
    eq(clampPos('wall', { x: -99, z: 99 }, 0.5), { x: -4, z: 2.75 }, 'wall along the left wall');
    const c = clampPos('ceiling', { x: 50, z: 50 }, 0.5); ok(Math.abs(c.x) <= 3.75 && Math.abs(c.z) <= 2.75, 'ceiling inside');
    let L = lay.addDevice(lay.emptyLayout(), 'blinds').layout;
    L = lay.moveDevice(L, 'blinds', { x: -3.9, z: 1 }); eq([L.devices[0].x, L.devices[0].rot], [-4, 90], 'left wall rot');
    L = lay.moveDevice(L, 'blinds', { x: 1, z: -2.9 }); eq([L.devices[0].z, L.devices[0].rot], [-3, 0], 'back wall rot');
    L = lay.rotateDevice(L, 'blinds'); eq(L.devices[0].rot, 0, 'wall devices do not rotate');
    let F = lay.addDevice(lay.emptyLayout(), 'floor_lamp').layout;
    F = lay.rotateDevice(F, 'floor_lamp'); F = lay.rotateDevice(F, 'floor_lamp'); eq(F.devices[0].rot, 180, 'floor rotates +90');
    for (let i = 0; i < 2; i++) F = lay.rotateDevice(F, 'floor_lamp'); eq(F.devices[0].rot, 0, 'wraps');
    const H = lay.moveHub(F, { x: 99, z: 99 }); ok(Math.abs(H.hub.x) < 4 && Math.abs(H.hub.z) < 3, 'hub clamped');
    eq(lay.clearDevices(F).devices, [], 'clear'); eq(lay.clearDevices(H).hub, H.hub, 'clear keeps hub');
  }));

  await check('clampPos · wall devices keep off the window', mods(({ eq, ok }) => {
    const { clampPos, WINDOW, addDevice, emptyLayout, moveDevice } = lay;
    eq(WINDOW, { x: 2.2, y: 1.55, ww: 1.8, wh: 1.36 }, 'WINDOW');
    const lo = WINDOW.x - WINDOW.ww / 2, hi = WINDOW.x + WINDOW.ww / 2, off = (p, s) => p.x + s / 2 <= lo || p.x - s / 2 >= hi;
    for (const s of [0.3, 0.5, 0.9]) for (let x = 1; x <= 3.5; x += 0.05) { const p = clampPos('wall', { x, z: -3 }, s); ok(p.z === -3 && off(p, s), `size ${s} at x ${x.toFixed(2)} → ${p.x}`); }
    eq(clampPos('wall', { x: 2.1, z: -3 }, 0.5).x, 1.01, 'left of the window when nearer the left');
    eq(clampPos('wall', { x: 2.3, z: -3 }, 0.5).x, 3.39, 'right of it when nearer the right');
    ok(clampPos('wall', { x: 2.9, z: -3 }, 1.2).x + 0.6 <= lo, 'too wide for the right side: the left');
    eq(clampPos('wall', { x: -3.9, z: 0.2 }, 0.5), { x: -4, z: 0.2 }, 'the left wall has no window');
    let L = emptyLayout(); for (let i = 0; i < 14; i++) L = addDevice(L, 'thermostat', 0.3).layout;
    ok(L.devices.every((d) => d.x === -4 || off(d, 0.3)), 'freeSpot never puts one on the window');
    L = moveDevice(L, 'thermostat', { x: 2.2, z: -3 }, 0.3); ok(off(L.devices[0], 0.3), 'nor does a move');
  }));

  await check('freeSpot · no overlaps until full', mods(({ eq, ok }) => {
    const { emptyLayout, addDevice, freeSpot } = lay;
    let L = emptyLayout();
    for (let i = 0; i < 20; i++) L = addDevice(L, 'floor_lamp').layout;
    const pts = [{ x: L.hub.x, z: L.hub.z }, ...L.devices];
    let worst = Infinity; for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) worst = Math.min(worst, Math.hypot(pts[i].x - pts[j].x, pts[i].z - pts[j].z));
    ok(worst >= 0.5 - 1e-9, `closest pair ${worst.toFixed(3)} m`);
    let W = emptyLayout(); for (let i = 0; i < 6; i++) W = addDevice(W, 'blinds').layout;
    ok(W.devices.every((d) => d.z === -3 || d.x === -4), 'wall devices sit on a wall');
    const dense = { ...emptyLayout(), devices: [] };
    for (let x = -4; x <= 4; x += 0.25) for (let z = -3; z <= 3; z += 0.25) dense.devices.push({ id: 'x', type: 'floor_lamp', x, z, rot: 0 });
    const fb = freeSpot(dense, 'floor', 0.5);
    ok(Math.abs(fb.x) <= 3.75 && Math.abs(fb.z) <= 2.75, 'a full room falls back to the spot with the most clearance, inside the room');
    const fw = freeSpot(dense, 'wall', 0.5); ok(fw.z === -3 || fw.x === -4, 'and a wall device still lands on a wall');
  }));

  const devUi = await import('../js/custom/devices/index.js').catch((e) => ({ err: e }));
  await check('freeSpot · every wall type lands on a wall plane, in either order', mods(({ ok }) => {
    if (devUi.err) throw devUi.err;
    const { emptyLayout, addDevice } = lay, { DEVICE_UI } = devUi, { CATALOG } = cat;
    const walls = CATALOG.types.filter((t) => t.mount === 'wall').map((t) => t.type).slice(0, 20);
    ok(walls.length >= 20, `${walls.length} wall types`);
    for (const order of [walls, [...walls].reverse()]) {
      let L = emptyLayout(); for (const t of order) L = addDevice(L, t, DEVICE_UI[t].size, (x) => DEVICE_UI[x]?.size).layout;
      const bad = L.devices.filter((d) => !(d.z === -3 || d.x === -4));
      ok(bad.length === 0, `off the walls: ${bad.map((d) => `${d.id}@${d.x},${d.z}`).join(' ')}`);
    }
  }));

  await check('freeSpot · big devices then small ones: no footprint overlap', mods(({ ok }) => {
    if (devUi.err) throw devUi.err;
    const { emptyLayout, addDevice } = lay, { DEVICE_UI } = devUi, sizeOf = (x) => DEVICE_UI[x]?.size;
    let L = emptyLayout();
    for (const t of ['conveyor', 'bed_sensor', 'scanner_arch', ...Array(10).fill('floor_lamp')]) L = addDevice(L, t, sizeOf(t), sizeOf).layout;
    const all = [{ id: 'hub', x: L.hub.x, z: L.hub.z, s: 0.5 }, ...L.devices.map((d) => ({ ...d, s: sizeOf(d.type) }))];
    let worst = Infinity, who = '';
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const m = Math.hypot(all[i].x - all[j].x, all[i].z - all[j].z) - (all[i].s + all[j].s) / 2;
      if (m < worst) { worst = m; who = `${all[i].id}/${all[j].id}`; }
    }
    ok(worst >= -1e-9, `${who} overlap by ${(-worst).toFixed(3)} m`);
  }));

  await check('loadLayout · survives junk', mods(({ eq, ok }) => {
    const { loadLayout, saveLayout, emptyLayout, addDevice } = lay;
    const store = (raw) => ({ getItem: () => raw, setItem() {}, removeItem() {} });
    const valid = (L) => L && L.v === 1 && Number.isFinite(L.hub.x) && Number.isFinite(L.hub.z) && Array.isArray(L.devices) && L.devices.length <= 20
      && L.devices.every((d) => cat.typeOf(d.type) && cat.validId(d.type, d.id) && Number.isFinite(d.x) && Number.isFinite(d.z) && Number.isFinite(d.rot))
      && new Set(L.devices.map((d) => d.id)).size === L.devices.length;
    const dev = (type, id, x = 0, z = 0) => ({ id, type, x, z, rot: 0 });
    const cases = {
      'truncated json': '{', 'null': 'null', 'array': '[]', 'v2': JSON.stringify({ v: 2, hub: { x: 0, z: 0 }, devices: [dev('floor_lamp', 'floor_lamp')] }),
      'unknown type': JSON.stringify({ v: 1, hub: { x: 0, z: -2.4 }, devices: [dev('nope', 'nope'), dev('floor_lamp', 'floor_lamp')] }),
      'bad id': JSON.stringify({ v: 1, hub: { x: 0, z: -2.4 }, devices: [dev('floor_lamp', 'floor_lamp_02'), dev('floor_lamp', 'floor_lamp_1'), dev('floor_lamp', 'blinds')] }),
      'duplicate id': JSON.stringify({ v: 1, hub: { x: 0, z: -2.4 }, devices: [dev('floor_lamp', 'floor_lamp', 1, 1), dev('floor_lamp', 'floor_lamp', 2, 2)] }),
      '30 devices': JSON.stringify({ v: 1, hub: { x: 0, z: -2.4 }, devices: Array.from({ length: 30 }, (_, i) => dev('floor_lamp', i ? `floor_lamp_${i + 1}` : 'floor_lamp', i * 0.2 - 3, 0)) }),
      'NaN positions': '{"v":1,"hub":{"x":null,"z":"a"},"devices":[{"id":"floor_lamp","type":"floor_lamp","x":null,"z":"q","rot":"?"}]}',
      'off-room positions': JSON.stringify({ v: 1, hub: { x: 500, z: 500 }, devices: [dev('floor_lamp', 'floor_lamp', 900, -900)] }),
      'devices not array': JSON.stringify({ v: 1, hub: { x: 0, z: 0 }, devices: 'x' }),
    };
    for (const [name, raw] of Object.entries(cases)) {
      let L; try { L = loadLayout(store(raw)); } catch (e) { L = null; ok(false, `${name} threw ${e.message}`); }
      ok(valid(L), `${name}: ${JSON.stringify(L)?.slice(0, 120)}`);
    }
    eq(loadLayout(store(cases['30 devices'])).devices.length, 20, 'capped at 20');
    eq(loadLayout(store(cases['unknown type'])).devices.map((d) => d.id), ['floor_lamp'], 'unknown dropped');
    eq(loadLayout(store(cases['duplicate id'])).devices.length, 1, 'duplicates dropped');
    eq(loadLayout(store(cases['NaN positions'])).devices.length, 1, 'NaN device kept and re-placed');
    ok(valid(loadLayout({ getItem() { throw new Error('denied'); } })), 'throwing getItem');
    ok(valid(loadLayout(null)) && valid(loadLayout(undefined)), 'no storage');
    eq(loadLayout(store(null)), emptyLayout(), 'nothing saved');
    let L = emptyLayout(); for (const t of ['floor_lamp', 'floor_lamp', 'blinds', 'thermostat']) L = addDevice(L, t).layout;
    const mem = new Map(); const s = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
    saveLayout(s, L); ok(mem.has('ncb.customRoom'), 'key ncb.customRoom'); eq(loadLayout(s), L, 'round trip');
    let threw = false; try { saveLayout({ setItem() { throw new Error('full'); } }, L); saveLayout(null, L); } catch { threw = true; } ok(!threw, 'saveLayout never throws');
  }));

  await check('sameDevices · ignores positions', mods(({ eq }) => {
    const { emptyLayout, addDevice, moveDevice, moveHub, sameDevices, devicesForSession } = lay;
    let A = emptyLayout(); for (const t of ['floor_lamp', 'blinds', 'floor_lamp']) A = addDevice(A, t).layout;
    const B = moveHub(moveDevice(A, 'floor_lamp', { x: 1, z: 1 }), { x: 2, z: 2 });
    eq(sameDevices(A, B), true, 'moved');
    eq(sameDevices(A, addDevice(A, 'thermostat').layout), false, 'added');
    eq(sameDevices(A, { ...A, devices: [...A.devices].reverse() }), false, 'order matters');
    eq(sameDevices(A, { ...A, devices: A.devices.map((d, i) => (i === 1 ? { ...d, type: 'thermostat' } : d)) }), false, 'type');
    eq(devicesForSession(A), [{ type: 'floor_lamp', id: 'floor_lamp' }, { type: 'blinds', id: 'blinds' }, { type: 'floor_lamp', id: 'floor_lamp_2' }]);
  }));

  // ---- Task 6: the device UI registry, the models and the 3D room ----
  const ui = await import('../js/custom/devices/index.js').catch((e) => ({ err: e }));
  const r3 = await import('../js/custom/room3d.js').catch((e) => ({ err: e }));
  const sc = await import('../js/custom/scene.js').catch((e) => ({ err: e }));
  const need = (...ms) => (fn) => async (t) => { for (const m of [cat, lay, ...ms]) if (m.err) throw m.err; await fn(t); };
  const types = () => cat.CATALOG.types;

  await check('ui · every catalog type has its UI, and nothing else', need(ui)(({ eq, ok }) => {
    const { DEVICE_UI } = ui;
    eq(Object.keys(DEVICE_UI).sort(), types().map((t) => t.type).sort(), 'DEVICE_UI keys');
    for (const t of types()) {
      const u = DEVICE_UI[t.type]; if (!u) continue;
      ok(typeof u.format === 'function' && typeof u.model === 'function', `${t.type}: format and model are functions`);
      ok(Number.isFinite(u.size) && u.size > 0 && u.size <= 2, `${t.type}: size ${u.size} m`);
      ok(u.mountY == null || (t.mount === 'wall' && u.mountY > 0 && u.mountY < 2.8), `${t.type}: mountY ${u.mountY} only on a wall mount, inside the room`);
      ok(u.plural == null || typeof u.plural === 'boolean', `${t.type}: plural is a boolean`);
      ok(u.active == null || typeof u.active === 'function', `${t.type}: active is a function`);
      const c = u.control;
      ok(c === undefined || c === false || typeof c === 'function' || (c && (c.kind === 'bar' || c.kind === 'switch') && c.field in t.initial), `${t.type}: control ${JSON.stringify(c)} is a bar or switch on a state field`);
    }
    eq(DEVICE_UI.blinds?.plural, true, 'the blinds are plural');
  }));

  await check('ui · format renders every reachable state', need(ui)(({ ok }) => {
    for (const t of types()) {
      const u = ui.DEVICE_UI[t.type]; if (!u) continue;
      const bad = new Set();
      for (const s of reachableStates(t)) {
        const at = `${t.type} ${JSON.stringify(s)}`;
        try {
          const text = u.format(s);
          if (typeof text !== 'string' || !text.trim()) bad.add(`${at}: format gave ${JSON.stringify(text)}`);
          else { if (/undefined|NaN|null|\[object/.test(text)) bad.add(`${at}: "${text}"`); for (const g of guardHits(text)) bad.add(`${at}: "${text}" ${g}`); }
          if (u.active) u.active(s);
          const c = controlFor(u, s);
          if (c && c.kind === 'bar' && !(c.value >= 0 && c.value <= 1)) bad.add(`${at}: bar value ${c.value}`);
        } catch (e) { bad.add(`${at}: threw ${e.message}`); }
      }
      ok(!bad.size, [...bad].slice(0, 4).join(' · '));
    }
    const f = (type, s) => ui.DEVICE_UI[type].format({ ...cat.typeOf(type).initial, ...s, status: 'online' });
    ok(f('floor_lamp', { brightness: 1 }) === 'full' && f('floor_lamp', { brightness: 0 }) === 'off' && f('floor_lamp', { brightness: 0.996 }) === 'full', `lamp ends: ${f('floor_lamp', { brightness: 1 })} / ${f('floor_lamp', { brightness: 0 })} / ${f('floor_lamp', { brightness: 0.996 })}`);
    ok(f('blinds', { closed: 0 }) === 'open' && f('blinds', { closed: 1 }) === 'closed' && f('blinds', { closed: 0.4 }) === '40% closed', `blinds: ${f('blinds', { closed: 0 })} / ${f('blinds', { closed: 1 })} / ${f('blinds', { closed: 0.4 })}`);
  }));

  await check('ui · icons exist', need(ui)(({ ok }) => {
    for (const [type, u] of Object.entries(ui.DEVICE_UI)) ok(typeof u.icon === 'string' && u.icon in ICONS, `${type}: icon "${u.icon}" is not in ICONS`);
  }));

  // Editable cards (live mode): each catalog `edit` field is a slider (number) or a switch (bool) on the card. The range
  // is the catalog's; DEVICE_UI only says how to show it.
  await check('ui · every catalog edit field has a presentation', need(ui)(({ eq, ok }) => {
    let fields = 0;
    for (const t of types()) {
      const u = ui.DEVICE_UI[t.type]; if (!u) continue;
      const pres = u.edit ?? [], cat = t.edit || [];
      ok(Array.isArray(pres), `${t.type}: edit is a list`); if (!Array.isArray(pres)) continue;
      eq(pres.map((p) => p.field), cat.map((e) => e.field), `${t.type}: the presented fields, in the catalog's order`);
      for (const e of cat) {
        const p = pres.find((x) => x.field === e.field), at = `${t.type}.${e.field}`; if (!p) continue;
        fields++;
        ok(Object.keys(p).every((k) => ['field', 'kind', 'step', 'scale', 'unit', 'label', 'top', 'action'].includes(k)), `${at}: only field, kind, step, scale, unit, label, top, action (the range is the catalog's)`);
        if (p.action != null) ok((t.actions || []).some((a) => a.verb === p.action), `${at}: set through its type's own action "${p.action}"`);
        ok(p.top == null || (p.kind === 'slider' && p.unit === '%'), `${at}: a top word only on a percent slider`);
        if (e.kind === 'bool') { eq(p.kind, 'switch', `${at} kind`); ok(p.step == null && p.scale == null && p.unit == null, `${at}: a switch has no step, scale or unit`); continue; }
        if (e.kind === 'text') { eq(p.kind, 'text', `${at} kind`); ok(p.step == null && p.scale == null && p.unit == null, `${at}: a text field has no step, scale or unit`); continue; }
        eq(p.kind, 'slider', `${at} kind`);
        const scale = p.scale ?? 1, n = (e.max - e.min) / p.step;
        ok(Number.isFinite(scale) && scale > 0, `${at}: scale ${p.scale}`);
        ok(Number.isFinite(p.step) && p.step > 0 && n <= 1000 && Math.abs(n - Math.round(n)) < 1e-6, `${at}: step ${p.step} divides ${e.min}–${e.max} in at most 1000 steps`);
        if (e.min === 0 && e.max === 1) eq([p.scale, p.unit], [100, '%'], `${at}: a 0–1 field shows as a percent`);
        ok(p.unit == null || typeof p.unit === 'string', `${at}: unit is text`);
      }
      for (const p of pres) for (const s of [p.label, p.unit, p.top]) if (s != null) {
        ok(typeof s === 'string' && s.length <= 14, `${t.type}.${p.field}: "${s}" is short text`);
        for (const g of guardHits(String(s))) ok(false, `${t.type}.${p.field}: "${s}" ${g}`);
      }
      // Two sliders, or two switches, on one card are told apart by their labels.
      const sliders = pres.filter((p) => p.kind === 'slider'), switches = pres.filter((p) => p.kind === 'switch');
      if (sliders.length > 1) ok(sliders.every((p) => p.label), `${t.type}: each of its sliders has a label`);
      for (const list of [sliders, switches]) eq(new Set(list.map((p) => p.label ?? p.field)).size, list.length, `${t.type}: distinct labels`);
    }
    eq(fields, types().reduce((a, t) => a + (t.edit || []).length, 0), 'every catalog edit field');
  }));

  // A device's world bounding box (its meshes, no highlight shells or unseen tap boxes): inside the room.
  const ROOM_EPS = 1e-3;
  const outside = (THREE, obj) => {
    obj.updateWorldMatrix(true, true);
    const b = new THREE.Box3(), mb = new THREE.Box3();
    // effects (kit.js fxOnly: the ultrasonic's beam, the camera's view cone) reach out by design: not the device's size
    obj.traverse((m) => { if (!m.isMesh || m.userData.isShell || m.userData.proxy || m.userData.fx) return; if (!m.geometry.boundingBox) m.geometry.computeBoundingBox(); b.union(mb.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld)); });
    if (b.isEmpty()) return 'no meshes';
    const f = (v) => v.toFixed(3);
    return b.min.y >= -ROOM_EPS && b.max.y <= 2.8 + ROOM_EPS && b.min.x >= -4 - ROOM_EPS && b.max.x <= 4 + ROOM_EPS && b.min.z >= -3 - ROOM_EPS && b.max.z <= 3 + ROOM_EPS
      ? null : `box (${f(b.min.x)}, ${f(b.min.y)}, ${f(b.min.z)}) – (${f(b.max.x)}, ${f(b.max.y)}, ${f(b.max.z)})`;
  };
  const room3dOn = async (assets = null) => {
    const { THREE, parts } = await env();
    const R = stubRenderer(), M = parts.materials(), P = parts.parts(R.scene, M);
    return { THREE, R, room: r3.createRoom3d({ R, P, M, THREE, store: null, assets }) };
  };

  // The edge kit (边缘设备套件): its preset room, the room environment panel and what the page measures in the scene.
  const asm = await import('../js/custom/assembly.js').catch((e) => ({ err: e })); // assembly.js: the robot car chassis and its slots
  const kitMods = await Promise.all(['../js/custom/presets.js', '../js/custom/envpanel.js', '../js/custom/measure.js', '../js/custom/scene.js'].map((p) => import(p).catch((e) => ({ err: e }))));
  await check('edge kit · the preset room holds all 15 modules, valid and clear of each other', need(ui)(async ({ eq, ok }) => {
    const [pre] = kitMods; if (pre.err) throw pre.err;
    const L = pre.edgeKitLayout(), kit = types().filter((t) => t.category === 'Edge kit').map((t) => t.type);
    eq(kit.length, 15, 'the catalog has 15 edge-kit types');
    eq([...L.devices.map((d) => d.type)].sort(), [...kit].sort(), 'one of each');
    eq([...pre.EDGE_KIT_TYPES].sort(), [...kit].sort(), 'EDGE_KIT_TYPES');
    const back = lay.loadLayout({ getItem: () => JSON.stringify(L) });
    eq(back.devices.map((d) => [d.id, d.x, d.z]), L.devices.map((d) => [d.id, d.x, d.z]), 'loads as it is (no spot moved)');
    const onCar = L.devices.filter((d) => d.mount), onDeskNow = L.devices.filter((d) => !d.mount);
    eq(onCar.map((d) => [d.id, d.mount.to, d.mount.slot]), [['kit_ultrasonic', 'chassis', 'front'], ['kit_camera', 'chassis', 'top'], ['kit_dht11', 'chassis', 'deck_left']], 'the car carries the ultrasonic, the camera and the DHT11');
    eq(L.props?.map((q) => q.type), ['chassis'], 'one robot car'); ok(lay.surfaceUnder(L.props[0]) === lay.DESK, 'the car stands on the desk');
    for (const d of onDeskNow) ok(lay.surfaceUnder(d) === lay.DESK, `${d.id} stands on the desk`);
    for (const a of onDeskNow) { for (const b of onDeskNow) if (a !== b) ok(Math.hypot(a.x - b.x, a.z - b.z) >= lay.KIT_ON_DESK - 1e-9, `${a.id} and ${b.id} overlap`); ok(!(await import('../js/custom/assembly.js')).inFootprint(L.props[0], a, 0.15), `${a.id} clear of the car`); }
    for (const d of L.devices) ok(Math.hypot(d.x - L.hub.x, d.z - L.hub.z) >= 0.5, `${d.id} is clear of the hub`);
  }));
  await check('edge kit · the room environment panel follows the world and sends one edit per release', async ({ eq, ok }) => {
    const [, envp] = kitMods; if (envp.err) throw envp.err;
    const { fakeDoc } = await import('./live.mjs');
    const sets = [], p = envp.createEnvPanel({ doc: fakeDoc(), onSet: (k, v) => sets.push([k, v]) });
    p.world({ air: { temp: 26.5, humidity: 61 }, light: { lux: 640 }, sound: { db: 55 }, water: { tds: 210 }, wind: { speed: 3.5 } });
    const vals = p.el.all('lt-env-val').map((n) => n.textContent);
    eq(vals, ['26.5 °C', 'RH 61', '640 lx', '55 dB', '210 ppm', '3.5 m/s'], 'shown values');
    const light = p.el.all('lt-env-range').find((n) => n.dataset.key === 'light'); light.value = '900'; light.onchange();
    eq(sets, [['light', 900]], 'a release sends world.light once');
    for (const k of envp.ENV_KEYS) ok(!/100\s*%/.test(envp.envText(k, k.max)), `${k.key} at its max never reads 100%`);
  });
  await check('edge kit · the ultrasonic measures the bench in front of it, the camera lists what it sees', need(ui, r3)(async ({ eq, ok }) => {
    const [pre, , meas] = kitMods; if (meas.err) throw meas.err;
    const { THREE, R, room } = await room3dOn();
    const L = pre.edgeKitLayout(); room.sync(L);
    const got = Object.fromEntries(meas.measureScene({ THREE, scene: R.scene, layout: L, objectFor: room.objectFor, hubObject: room.hubObject }).map((m) => [m.field, m.value]));
    ok(Number.isInteger(got.distance_cm) && got.distance_cm >= 20 && got.distance_cm <= 90, `from the car's front, the stepper ahead of it on the desk: ${got.distance_cm} cm`);
    ok(typeof got.objects === 'string' && got.objects !== 'none' && got.objects.length <= 120 && !/[\u2E80-\uFFFF]/u.test(got.objects), `the camera sees the benches in front of it: "${got.objects}"`);
    eq(meas.labelOf('soil_sensor'), 'potted plant', 'a COCO name where one fits');
    eq(meas.labelOf('kit_buzzer'), 'buzzer', 'else the English name');
    const alone = { v: 1, hub: { x: 0, z: -2.4 }, devices: [{ id: 'kit_ultrasonic', type: 'kit_ultrasonic', x: 0, z: 2.6, rot: 0 }] }; room.sync(alone);
    const wall = meas.measureScene({ THREE, scene: R.scene, layout: alone, objectFor: room.objectFor, hubObject: room.hubObject })[0];
    ok(wall.value > 5 && wall.value <= 60, `facing the front wall from 40 cm: ${wall.value} cm`);
    eq(meas.needsScene(L), true, 'the kit room needs measuring');
  }));
  await check('edge kit · effects follow the devices\' state (pump, LED, stepper, sound, ultrasonic, camera, sensor tags, ✦ off)', need(ui, r3)(async ({ eq, ok }) => {
    const [pre, , meas] = kitMods; if (meas.err) throw meas.err;
    const { FX } = await import('../js/custom/devices/kit.js'), out = await import('../js/custom/devices/edgekit-out.js'), fxm = await import('../js/custom/effects.js');
    const { THREE, R, room } = await room3dOn(), L = pre.edgeKitLayout(); room.sync(L); FX.on = true;
    const state = { env: { hour: 14 } }; for (const d of L.devices) state[d.id] = { ...cat.typeOf(d.type).initial, status: 'online' };
    let t = 0; const run = (secs) => { for (let f = 0; f < Math.round(secs * 30); f++) room.update(state, (t += 1 / 30)); };
    const set = (id, patch) => { state[id] = { ...state[id], ...patch }; };
    const named = (id, name) => { const out = []; room.objectFor(id).traverse((x) => { if (x.name === name) out.push(x); }); return out; };
    const shown = (m) => { for (let p = m; p; p = p.parent) if (!p.visible) return false; return true; };
    run(0.5);
    // the pump: water runs and the right cup fills while on; off, it stays
    const pump = room.modelOf('kit_pump'); eq(pump.fill, 0, 'pump: the cups as built');
    const right = () => named('kit_pump', 'pump_water_right')[0].scale.y;
    const r0 = right(); set('kit_pump', { on: true }); run(10);
    ok(Math.abs(pump.fill - 10 / out.PUMP_FILL_S) < 0.02, `pump: 10 s on fills a third (${pump.fill.toFixed(3)})`);
    ok(right() > r0 + 0.05, 'pump: the right cup\'s water is higher');
    const f1 = pump.fill; set('kit_pump', { on: false }); run(out.PUMP_REST_S - 2); eq(+pump.fill.toFixed(4), +f1.toFixed(4), 'pump off: the water stays where it is');
    // the LED: its light, halo and pool in its colour; off, dark
    const light = () => { let L0 = null; room.objectFor('kit_led').traverse((x) => { if (x.isPointLight) L0 = x; }); return L0; };
    set('kit_led', { on: true, color: 'blue' }); run(0.2);
    ok(light().intensity > 0 && light().color.getHex() === 0x2E6BFF, 'LED on blue: a blue point light');
    ok(named('kit_led', 'led_halo')[0].visible && named('kit_led', 'led_pool')[0].visible, 'LED on: halo and pool show');
    set('kit_led', { on: false }); run(0.2); ok(light().intensity === 0 && !named('kit_led', 'led_halo')[0].visible, 'LED off: dark');
    // the stepper: a jump in the state (as from a box) turns the pointer, it does not snap
    const st = room.modelOf('kit_stepper'); set('kit_stepper', { angle: 90 }); run(1 / 30);
    ok(st.shownAngle > 0 && st.shownAngle < 90, `stepper: one frame after the jump to 90° the pointer is on its way (${st.shownAngle.toFixed(1)}°)`);
    run(2); eq(st.shownAngle, 90, 'stepper: there after 2 s');
    set('kit_stepper', { angle: 90 + 720 }); run(1); ok(st.shownAngle > 90 && st.shownAngle < 810, 'stepper: two whole turns take time');
    run(8); eq(st.shownAngle, 810, '... and end at 810° (two turns, not none)');
    // sound: rings while the buzzer buzzes and the speaker plays
    const rings = (id) => named(id, 'sound_ring').some((m) => m.visible);
    set('kit_buzzer', { on: true }); set('kit_speaker', { playing: true, volume: 60 }); run(0.3);
    ok(rings('kit_buzzer') && rings('kit_speaker'), 'buzzer on, speaker playing: sound rings');
    set('kit_buzzer', { on: false }); set('kit_speaker', { playing: false }); run(0.3); ok(!rings('kit_buzzer') && !rings('kit_speaker'), 'quiet: no rings');
    // the ultrasonic: a beam as long as its distance, the hit point marked; no echo, no mark; offline, nothing
    const beam = () => named('kit_ultrasonic', 'ultrasonic_beam')[0], hitM = () => named('kit_ultrasonic', 'ultrasonic_hit')[0];
    set('kit_ultrasonic', { distance_cm: 62, manual: true }); run(0.2); // set by hand: shown as it is (else the room's own measurement)
    ok(shown(beam()) && Math.abs(beam().scale.z - 0.62) < 1e-6 && hitM().visible, `ultrasonic 62 cm: a 0.62 m beam, the hit marked (${beam().scale.z})`);
    set('kit_ultrasonic', { distance_cm: 400, manual: true }); run(0.2); ok(beam().visible && !hitM().visible, 'ultrasonic 4 m (nothing): no hit mark');
    set('kit_ultrasonic', { status: 'offline' }); run(0.2); ok(!beam().visible, 'ultrasonic offline: no beam');
    set('kit_ultrasonic', { status: 'online', distance_cm: 62, manual: true }); run(0.2);
    // the effects stay out of what the page measures and what the camera's picture shows
    const m1 = meas.measureScene({ THREE, scene: R.scene, layout: L, objectFor: room.objectFor, hubObject: room.hubObject });
    ok(beam().layers.mask === 2 && named('kit_camera', 'camera_view')[0].layers.mask === 2, 'effects are on layer 1 only (the AI camera\'s picture draws layer 0)');
    // the camera: a box over each listed device in its view, none for 'none'
    const seen = m1.find((m) => m.field === 'objects').value; set('kit_camera', { objects: seen }); run(0.7);
    const boxed = room.effects.boxesOf('kit_camera'), names = seen.split(', ');
    ok(boxed.length > 0 && boxed.every((id) => names.includes(meas.labelOf(L.devices.find((d) => d.id === id)?.type ?? 'hub'))), `camera "${seen}": boxes over ${boxed.join(', ')}`);
    ok(named('kit_camera', 'camera_view')[0].visible, 'camera: its view cone shows');
    set('kit_camera', { objects: 'none', manual: true }); run(0.7); eq(room.effects.boxesOf('kit_camera'), [], 'camera set by hand to see none: no boxes');
    set('kit_camera', { manual: false });
    set('kit_camera', { objects: seen }); run(0.7);
    // a sensor's reading tag: on a change only, gone after it has been read
    ok(!room.effects.tagOf('kit_dht11')?.visible, 'DHT11: no tag for the reading it started with');
    set('kit_dht11', { temperature: 25.5 }); run(0.3);
    const tag = room.effects.tagOf('kit_dht11'); ok(tag?.visible, 'DHT11 25.5 °C: a reading tag pops up');
    eq(fxm.readingText('kit_dht11', state.kit_dht11), '25.5 °C · RH 45', 'its text: the reading');
    eq(fxm.readingText('kit_light', { lux: 80, manual: true }), '80 lx', 'a manual reading: no manual mark on the tag');
    run(fxm.TAG_HOLD_S + 1); ok(!tag.visible, 'and it fades out');
    // ✦ effects off: every effect hides; what the devices themselves show stays
    set('kit_buzzer', { on: true }); set('kit_led', { on: true }); set('kit_pump', { on: true }); set('kit_mic', { db: 70 }); run(0.3);
    room.effects.set(false); run(0.3);
    ok(!rings('kit_buzzer') && !beam().visible && !named('kit_camera', 'camera_view')[0].visible && !named('kit_led', 'led_halo')[0].visible && room.effects.boxesOf('kit_camera').length === 0 && !room.effects.tagOf('kit_mic')?.visible, 'effects off: rings, beam, view, halo, boxes and tags hide');
    ok(light().intensity > 0 && named('kit_pump', 'pump_water_left').length === 1, 'effects off: the LED still lights the bench, the pump still pumps');
    const f2 = pump.fill; run(1); ok(pump.fill > f2, 'effects off: the water still rises');
    room.effects.set(true); run(0.3); ok(rings('kit_buzzer') && beam().visible, 'effects on again: back');
  }));
  await check('desk 2 · a 3.2 × 2.0 m workbench: the preset spaced out, the car clear; a room saved on desk 1 moves onto it, nothing overlapping or floating', mods(async ({ eq, ok }) => {
    const pre = await import('../js/custom/presets.js'), asm = await import('../js/custom/assembly.js'), { DESK, DESK_V, OLD_DESKS, KIT_ON_DESK, onDesk, surfaceUnder, ROOM, HUB_HOME } = lay;
    eq([DESK.w, DESK.d, DESK.top, DESK_V], [3.2, 2.0, 0.9, 2], 'desk 2: 3.2 × 2.0 m, 0.9 m high');
    ok(DESK.z - DESK.d / 2 - (HUB_HOME.z + 0.25) >= 0.3 && ROOM.w / 2 - DESK.w / 2 >= 2 && ROOM.d / 2 - (DESK.z + DESK.d / 2) >= 2, 'walking room: 30 cm+ behind (the hub\'s table), 2 m+ at the sides and in front');
    const P = pre.edgeKitLayout(), loose = P.devices.filter((d) => !d.mount), car = P.props[0];
    eq(P.desk, DESK_V, 'the preset is laid out on desk 2');
    ok(loose.every((d) => onDesk(d)) && loose.length === 12, 'the 12 loose modules on the desk');
    let near = Infinity; for (const a of loose) for (const b of loose) if (a !== b) near = Math.min(near, Math.hypot(a.x - b.x, a.z - b.z));
    ok(near >= 0.59, `the modules 60 cm apart (were 44): nearest ${near.toFixed(2)} m`);
    ok(loose.every((d) => !asm.inFootprint(car, d, 0.2)) && onDesk(car), 'the car on the desk, clear of every module');
    // a room saved on desk 1 (no desk key): the old preset's spots and car, a lamp just off desk 1 but under desk 2, a lamp far off
    const old = OLD_DESKS[1], cols = [-0.88, -0.44, 0, 0.44, 0.88], rows = [-0.55, -0.12, 0.31], kit = pre.EDGE_KIT_TYPES.filter((t) => !['kit_ultrasonic', 'kit_camera', 'kit_dht11'].includes(t));
    const saved = { v: 1, hub: { x: 0, z: -2.4 }, props: [{ id: 'chassis', type: 'chassis', x: old.x + 0.62, z: old.z + 0.36, rot: 270 }],
      devices: [...kit.map((t, i) => ({ id: t, type: t, x: old.x + cols[i % 5], z: old.z + rows[Math.floor(i / 5)], rot: 0 })),
        { id: 'kit_ultrasonic', type: 'kit_ultrasonic', x: 0, z: 0, rot: 0, mount: { to: 'chassis', slot: 'front' } },
        { id: 'floor_lamp', type: 'floor_lamp', x: 1.45, z: -1.0, rot: 0 }, { id: 'floor_lamp_2', type: 'floor_lamp', x: -3.2, z: 2.2, rot: 0 }] };
    const L = lay.loadLayout({ getItem: () => JSON.stringify(saved) }), at = (id) => L.devices.find((d) => d.id === id);
    eq(L.desk, DESK_V, 'loaded onto desk 2');
    ok(kit.every((t) => onDesk(at(t)) && surfaceUnder(at(t)) === DESK), 'every module still on the desk (on it, not floating)');
    let gap = Infinity; for (const a of kit) for (const b of kit) if (a !== b) gap = Math.min(gap, Math.hypot(at(a).x - at(b).x, at(a).z - at(b).z));
    ok(gap >= KIT_ON_DESK, `no two modules overlap (nearest ${gap.toFixed(2)} m)`);
    const sx = (x) => DESK.x + (x - old.x) * (DESK.w / old.w), sz = (z) => DESK.z + (z - old.z) * (DESK.d / old.d);
    ok(Math.abs(at('kit_pump').x - sx(old.x + cols[0])) < 1e-3 && Math.abs(at('kit_pump').z - sz(old.z + rows[0])) < 1e-3, 'each keeps its place relative to the desk, spread to its size');
    ok(Math.abs(L.props[0].x - sx(old.x + 0.62)) < 1e-3 && onDesk(L.props[0]), 'the car too');
    eq(at('kit_ultrasonic').mount, { to: 'chassis', slot: 'front' }, 'what is on the car stays on it');
    ok(Math.hypot(at('kit_ultrasonic').x - L.props[0].x, at('kit_ultrasonic').z - L.props[0].z) < 0.6, '... and went with it');
    ok(!onDesk(at('floor_lamp')), `a floor lamp now under the bigger desk moves off it (${at('floor_lamp').x}, ${at('floor_lamp').z})`);
    eq([at('floor_lamp_2').x, at('floor_lamp_2').z], [-3.2, 2.2], 'one far from it stays');
    // saved again and loaded: no second move
    const again = lay.loadLayout({ getItem: () => JSON.stringify(L) });
    eq(again.devices.map((d) => [d.id, d.x, d.z]), L.devices.map((d) => [d.id, d.x, d.z]), 'a desk-2 room loads where it was');
    // the preset on desk 2, saved and loaded: unchanged
    const P2 = lay.loadLayout({ getItem: () => JSON.stringify(P) });
    eq(P2.devices.map((d) => [d.id, d.x, d.z]), P.devices.map((d) => [d.id, d.x, d.z]), 'the preset loads unchanged');
  }));
  await check('camera · free movement in the custom room: pan anywhere over the floor, WASD/arrows walk the way it faces, zoom to the cursor, the camera kept above the floor; other scenes as before', async ({ eq, ok }) => {
    const { THREE } = await env(), wk = await import('../js/engine/walk.js'), sc = await import('../js/custom/scene.js'), { ROOM, DESK } = await import('../js/custom/layout.js');
    for (const C of [sc.CAMERA, sc.CAMERA_PHONE]) {
      ok(C.walk && C.zoomToCursor && C.minDistance <= 0.6, 'walking, zoom to the cursor, close-ups down to 0.6 m');
      const PB = C.panBounds; ok(PB.x[0] <= -ROOM.w / 2 + 0.3 && PB.x[1] >= ROOM.w / 2 - 0.3 && PB.z[0] <= -ROOM.d / 2 + 0.3 && PB.z[1] >= ROOM.d / 2 - 0.3 && PB.y[0] >= 0, 'the point of view may go anywhere over the floor, never under it');
      ok(C.cameraBounds.y[0] > 0 && C.position.every((v, i) => v >= C.cameraBounds['xyz'[i]][0] && v <= C.cameraBounds['xyz'[i]][1]), 'the camera above the floor, its preset view inside its bounds');
      ok(DESK.x - DESK.w / 2 >= PB.x[0] && DESK.x + DESK.w / 2 <= PB.x[1], 'the whole desk reachable');
    }
    const V = (x, y, z) => new THREE.Vector3(x, y, z), out = V(0, 0, 0);
    // looking down -z from 4 m away (a step 6 % of that: 24 cm)
    const cam = V(0, 2, 4), tgt = V(0, 2, 0);
    const d = (code) => { const r = wk.walkDelta(cam, tgt, code, out); return r && r.toArray().map((v) => +v.toFixed(3)); };
    eq([d('KeyW'), d('ArrowUp'), d('KeyS'), d('KeyA'), d('KeyD'), d('KeyE'), d('KeyQ')], [[0, 0, -0.24], [0, 0, -0.24], [0, 0, 0.24], [-0.24, 0, 0], [0.24, 0, 0], [0, 0.24, 0], [0, -0.24, 0]], 'W forward, S back, A left, D right, E up, Q down');
    eq(d('KeyX'), null, 'another key: no walk');
    const high = V(3, 8, 3), mid = V(0, 0, 0); wk.walkDelta(high, mid, 'KeyW', out);
    ok(Math.abs(out.y) < 1e-9 && Math.abs(Math.hypot(out.x, out.z) - 0.5) < 1e-9, 'from high up, W stays on the floor plane (at most 50 cm a step)');
    eq([wk.walkStep(0.5), wk.walkStep(100)], [0.08, 0.5], 'a step from 8 cm (close up) to 50 cm');
    // walking stays inside the custom room's pan bounds (a long hold of D, then Q), and the camera moves with the target
    const PB = sc.CAMERA.panBounds, c2 = V(...sc.CAMERA.position), t2 = V(...sc.CAMERA.target), tmp = V(0, 0, 0), off0 = c2.clone().sub(t2);
    for (let i = 0; i < 200; i++) wk.walkApply(c2, t2, 'KeyD', PB, tmp);
    for (let i = 0; i < 200; i++) wk.walkApply(c2, t2, 'KeyQ', PB, tmp);
    for (let i = 0; i < 200; i++) wk.walkApply(c2, t2, 'KeyW', PB, tmp);
    ok(t2.x >= PB.x[0] - 1e-9 && t2.x <= PB.x[1] + 1e-9 && t2.z >= PB.z[0] - 1e-9 && t2.z <= PB.z[1] + 1e-9 && Math.abs(t2.y - PB.y[0]) < 1e-9, `held keys stop at the room's bounds (${t2.toArray().map((v) => v.toFixed(2))})`);
    ok(c2.clone().sub(t2).distanceTo(off0) < 1e-9, 'the camera moved with the target: the same view angle');
    eq(wk.walkApply(c2, t2, 'KeyX', PB, tmp), false, 'another key: nothing');
    const rsrc = (await import('node:fs')).readFileSync(new URL('../js/engine/renderer.js', import.meta.url), 'utf8');
    ok(rsrc.includes('if (!camOpts.walk) { controls.listenToKeyEvents(canvas);') && rsrc.includes('controls.zoomToCursor = !!camOpts.zoomToCursor'), 'renderer: only a scene that asks walks and zooms to the cursor (Home and the story scenes as before)');
    const psrc = (await import('node:fs')).readFileSync(new URL('../js/custom/placement.js', import.meta.url), 'utf8');
    ok(psrc.includes("(e.pointerType === 'mouse' && e.button !== 0)") && psrc.includes('pointers.size > 1'), 'a device takes only a left press (right-drag and two fingers move the view)');
  });
  await check('scene sensors · what the ultrasonic and the camera show is what is in front of them, in any mode, before any server value; turned or moved, they follow; a hand value wins', need(ui, r3)(async ({ eq, ok }) => {
    const [, , meas] = kitMods; if (meas.err) throw meas.err;
    const { THREE, R, room } = await room3dOn(), { DESK } = lay;
    // the ultrasonic on the desk facing +z (rot 0), the stepper 60 cm in front of it; no state from any server (Build mode)
    const L0 = { v: 1, desk: lay.DESK_V, hub: { x: 0, z: -2.4 }, devices: [{ id: 'kit_ultrasonic', type: 'kit_ultrasonic', x: -1.0, z: DESK.z - 0.6, rot: 0 }, { id: 'kit_stepper', type: 'kit_stepper', x: -1.0, z: DESK.z + 0.0, rot: 0 }, { id: 'kit_camera', type: 'kit_camera', x: 0.8, z: DESK.z - 0.6, rot: 0 }] };
    let t = 0; const run = (L, secs = 0.6) => { room.sync(L); for (let f = 0; f < secs * 30; f++) room.update({ env: { hour: 14 } }, (t += 1 / 30)); };
    const beamOf = () => { let b = null; room.objectFor('kit_ultrasonic').traverse((x) => { if (x.name === 'ultrasonic_beam') b = x; }); return b; };
    const truth = (L) => Object.fromEntries(meas.measureScene({ THREE, scene: R.scene, layout: L, objectFor: room.objectFor, hubObject: room.hubObject }).map((m) => [`${m.id}.${m.field}`, m.value]));
    run(L0); const m0 = truth(L0)['kit_ultrasonic.distance_cm'];
    ok(m0 > 20 && m0 < 60, `the stepper is measured in front of it (${m0} cm), not the catalog's 120`);
    eq(room.measured('kit_ultrasonic')?.distance_cm, m0, 'the room measured it itself');
    ok(Math.abs(beamOf().scale.z - m0 / 100) < 1e-6 && beamOf().visible, `the beam ends at it (${beamOf().scale.z.toFixed(2)} m)`);
    // turned a quarter (rot 90, now facing +x, across the empty desk): the beam and the value follow
    const L1 = lay.rotateDevice(L0, 'kit_ultrasonic'); run(L1); const m1 = truth(L1)['kit_ultrasonic.distance_cm'];
    ok(m1 !== m0 && Math.abs(beamOf().scale.z - m1 / 100) < 1e-6, `turned: ${m1} cm, the beam the same`);
    // moved 20 cm nearer the stepper (facing it again): nearer
    const L2 = lay.moveDevice(L0, 'kit_ultrasonic', { x: -1.0, z: DESK.z - 0.4 }); run(L2); const m2 = truth(L2)['kit_ultrasonic.distance_cm'];
    ok(m2 < m0 && Math.abs(m2 - (m0 - 20)) <= 3 && Math.abs(beamOf().scale.z - m2 / 100) < 1e-6, `moved 20 cm closer: ${m0} → ${m2} cm`);
    // the camera's monitor and boxes: what it sees, with no server state
    const seen = truth(L2)['kit_camera.objects'];
    eq(room.measured('kit_camera')?.objects, seen, `the camera lists what is in its view ("${seen}")`);
    // a hand value (manual) wins over the measurement; offline shows nothing
    room.update({ env: { hour: 14 }, kit_ultrasonic: { distance_cm: 250, manual: true, status: 'online' } }, (t += 1 / 30));
    ok(Math.abs(beamOf().scale.z - 2.5) < 1e-6, 'set by hand to 250 cm: the beam shows 250 cm');
    room.update({ env: { hour: 14 }, kit_ultrasonic: { distance_cm: 120, status: 'offline' } }, (t += 1 / 30)); eq(beamOf().visible, false, 'offline: no beam');
  }));
  await check('inventory · no "new" badge on any tile (every type, every category, the Virtual lab\'s extra types too); the ✓ "in your room" mark stays', async ({ eq, ok }) => {
    const inv = await import('../js/custom/inventory.js'), { CATALOG } = await import('../js/custom/catalog.js');
    // an element that takes anything: innerHTML is kept, every query gives another such element
    const any = () => new Proxy(function () {}, { get: (t, k) => (k === 'innerHTML' ? t._h ?? '' : k in t ? t[k] : k === 'querySelectorAll' ? () => [] : k === Symbol.iterator ? undefined : any()), set: (t, k, v) => { if (k === 'innerHTML') t._h = v; else t[k] = v; return true; }, apply: () => any() });
    const root = any(), extra = [{ type: 'virtual_x', name: 'Virtual thing', category: CATALOG.categories[0], new: true, icon: 'generic' }];
    try { inv.createInventory(root, { onAdd() {}, onClear() {}, extra }); } catch { /* the stand-in stops short of wiring; the markup is what this checks */ }
    const html = root.innerHTML, tiles = html.match(/<button class="inv-tile"[\s\S]*?<\/button>/g) ?? [];
    ok(tiles.length >= CATALOG.types.filter((t) => t.new).length, `the tiles are drawn (${tiles.length})`);
    eq(tiles.filter((t) => /class="new"|>new</i.test(t)).length, 0, 'no tile has a "new" badge, though the catalog still flags new types');
    eq(tiles.filter((t) => !t.includes('<span class="in" aria-hidden="true">✓</span>')).length, 0, 'every tile keeps its ✓');
    ok(CATALOG.types.some((t) => t.new), 'the catalog\'s `new` flag is kept (the server owns it), only not shown');
  });
  await check('room · ⛶ full screen: the whole page through the Fullscreen API, else maximised in its frame with a new-tab link; Esc or the button leaves; liveUiFor puts it in every room', async ({ eq, ok }) => {
    const fsm = await import('../js/custom/fullscreen.js'), lui = await import('../js/custom/liveui.js'), { CUSTOM_COPY: C } = await import('../js/custom/copy.js');
    // a stand-in document: elements with attributes and classes, events, and (api) a Fullscreen API that works or refuses
    const fakeDoc = ({ api = true, refuse = false } = {}) => {
      const ls = new Map(), on = (k, f) => { if (!ls.has(k)) ls.set(k, []); ls.get(k).push(f); }, fire = (k, e = {}) => (ls.get(k) ?? []).forEach((f) => f(e));
      const mk = (tag) => { const cls = new Set(), attrs = new Map(); return { tagName: tag, children: [], hidden: false, attrs, append(...n) { this.children.push(...n); }, remove() { this.removed = true; },
        setAttribute: (k, v) => attrs.set(k, String(v)), getAttribute: (k) => attrs.get(k) ?? null, classList: { toggle: (c, v) => (v ? cls.add(c) : cls.delete(c), v), contains: (c) => cls.has(c) }, click() { this.onclick?.(); } }; };
      const doc = { fullscreenElement: null, fullscreenEnabled: api, createElement: mk, addEventListener: on, removeEventListener() {}, fire };
      doc.documentElement = mk('html');
      if (api) doc.documentElement.requestFullscreen = () => (refuse ? Promise.reject(new Error('denied')) : (doc.fullscreenElement = doc.documentElement, fire('fullscreenchange'), Promise.resolve()));
      doc.exitFullscreen = () => { doc.fullscreenElement = null; fire('fullscreenchange'); return Promise.resolve(); };
      return doc;
    };
    const top = { location: { href: 'http://x/live/demo/?embed=1#custom' } }; top.self = top; top.top = top;
    const framed = { location: top.location, self: {}, top: {} };
    const tick = () => new Promise((r) => setTimeout(r, 0));
    // the API: the page goes full screen and back, with a resize each way
    let d = fakeDoc(), host = d.createElement('div'), sizes = 0;
    const a = fsm.installFullscreen({ host, doc: d, win: top, onResize: () => sizes++, copy: C });
    eq([a.mode, host.children.map((c) => c.className), a.button.textContent, a.button.getAttribute('aria-pressed'), a.link.hidden], ['api', ['fs-btn', 'fs-tab'], '⛶', 'false', true], 'a ⛶ button in the room (its new-tab link hidden)');
    ok(/Full screen 全屏/.test(a.button.title) && a.button.getAttribute('aria-label') === a.button.title, 'it says what it does (title and label)');
    const s0 = sizes; a.button.click(); await tick();
    eq([d.fullscreenElement === d.documentElement, a.active(), a.button.getAttribute('aria-pressed'), sizes > s0], [true, true, 'true', true], 'on: the whole page full screen, the renderer resized');
    ok(/Exit full screen/.test(a.button.title), 'its title now says how to leave');
    d.exitFullscreen(); eq([a.active(), a.button.getAttribute('aria-pressed')], [false, 'false'], 'the browser\'s Esc (fullscreenchange): off');
    a.button.click(); await tick(); a.button.click(); await tick(); eq(d.fullscreenElement, null, 'the button again: off');
    eq(fsm.installFullscreen({ host, doc: d, win: top, copy: C }), a, 'installed twice in one room: the same switch');
    a.button.click(); await tick(); a.dispose(); eq([d.fullscreenElement, host.__ncbFullscreen], [null, undefined], 'leaving the scene leaves full screen');
    // no Fullscreen API (an iframe without allow="fullscreen"): maximised in the frame, a new-tab link; Esc leaves
    d = fakeDoc({ api: false }); host = d.createElement('div');
    const f = fsm.installFullscreen({ host, doc: d, win: framed, copy: C });
    eq(f.mode, 'frame'); f.button.click();
    eq([d.documentElement.classList.contains(fsm.FS_CLASS), f.active(), f.link.hidden, f.link.href, f.link.target], [true, true, false, top.location.href, '_blank'], 'maximised in the frame, with the page\'s own address in a new tab');
    d.fire('keydown', { key: 'Escape' }); eq([d.documentElement.classList.contains(fsm.FS_CLASS), f.link.hidden], [false, true], 'Esc: back to normal');
    // a same-origin frame (the NeuChar user center's iframe) grows over its host page while maximised, and goes back
    d = fakeDoc({ api: false }); host = d.createElement('div');
    const iframeEl = { style: { cssText: 'min-height: calc(100vh - 220px)' } }, same = { ...framed, frameElement: iframeEl };
    const m = fsm.installFullscreen({ host, doc: d, win: same, copy: C }); m.button.click();
    ok(iframeEl.style.cssText.startsWith('min-height: calc(100vh - 220px);') && iframeEl.style.cssText.includes(fsm.FRAME_MAX), `the iframe over the host page: "${iframeEl.style.cssText.slice(0, 60)}…"`);
    m.button.click(); eq(iframeEl.style.cssText, 'min-height: calc(100vh - 220px)', 'and back to its own style'); m.dispose();
    // not in a frame: no new-tab link (the page is already its own tab)
    d = fakeDoc({ api: false }); host = d.createElement('div'); const g = fsm.installFullscreen({ host, doc: d, win: top, copy: C }); g.button.click(); eq(g.link.hidden, true, 'not framed: no new-tab link');
    // the API refuses (a frame that does not allow it): maximised in the frame instead
    d = fakeDoc({ refuse: true }); host = d.createElement('div'); const h = fsm.installFullscreen({ host, doc: d, win: framed, copy: C });
    h.button.click(); await tick(); await tick(); eq([d.documentElement.classList.contains(fsm.FS_CLASS), h.link.hidden], [true, false], 'refused: maximised in the frame, with the link');
    h.dispose();
    // never answered (an embedded browser leaves the request pending): maximised after `wait`
    d = fakeDoc(); d.documentElement.requestFullscreen = () => new Promise(() => {}); host = d.createElement('div');
    const pnd = fsm.installFullscreen({ host, doc: d, win: framed, copy: C, wait: 5 });
    pnd.button.click(); await tick(); eq(pnd.active(), false, 'pending: not yet');
    await new Promise((r) => setTimeout(r, 20)); eq([d.documentElement.classList.contains(fsm.FS_CLASS), pnd.active()], [true, true], 'unanswered: maximised in the frame');
    pnd.button.click(); eq(d.documentElement.classList.contains(fsm.FS_CLASS), false, '... and the button leaves it'); pnd.dispose();
    // granted, then left with Esc before `wait`: it stays off (no late maximise)
    d = fakeDoc(); host = d.createElement('div'); const q = fsm.installFullscreen({ host, doc: d, win: top, copy: C, wait: 5 });
    q.button.click(); await tick(); d.exitFullscreen(); await new Promise((r) => setTimeout(r, 20));
    eq([q.active(), d.documentElement.classList.contains(fsm.FS_CLASS)], [false, false], 'full screen, then Esc at once: off, not maximised'); q.dispose();
    // liveUiFor installs it wherever the renderer's canvas is (Build your own, the edge kit, the Virtual lab), and nowhere without one
    d = fakeDoc(); host = d.createElement('div'); let rs = 0;
    const u = lui.liveUiFor({ statusEl: { classList: { toggle() {} } }, getPanel: () => null, room3d: {}, R: { renderer: { domElement: { parentElement: host } }, resize: () => rs++ }, baselineRef: { current: null }, chat: {}, alive: () => true, doc: d });
    ok(u.fullscreen && host.__ncbFullscreen === u.fullscreen && rs > 0, 'liveUiFor: the switch in the room, resizing the renderer');
    eq(lui.liveUiFor({ statusEl: {}, getPanel: () => null, room3d: {}, R: {}, baselineRef: { current: null }, chat: {}, alive: () => true, doc: d }).fullscreen, null, 'no renderer canvas: no switch');
  });
  await check('edge kit · action buttons read as plain verbs ("Show", not "Show kit tm1637"); the aria-label names the device', need(ui)(async ({ eq, ok }) => {
    const { actionLabel } = await import('../js/engine/live.js');
    for (const t of types().filter((x) => x.category === 'Edge kit')) for (const a of t.actions) {
      const label = actionLabel({ verb: a.verb, name: `${a.verb}_${t.type}` }); // how a Build-your-own room's devices answer (CustomRoom.cs)
      const words = a.verb === 'goto' ? 'go to' : a.verb.replace(/_/g, ' ');
      eq(label, words.charAt(0).toUpperCase() + words.slice(1), `${t.type} ${a.verb}`);
      ok(!/kit|\d/i.test(label), `${t.type}: "${label}" names no device`);
    }
    const src = (await import('node:fs')).readFileSync(new URL('../js/engine/livetools.js', import.meta.url), 'utf8');
    ok(src.includes("go.setAttribute('aria-label', `${d.name}: ${label}`)"), 'aria-label "<device name>: <verb>"');
  }));
  await check('edge kit · an output has one control per thing it does (its action), a sensor keeps its value and 手动 manual', need(ui, sc)(async ({ eq, ok }) => {
    const { switchAction } = await import('../js/engine/livetools.js'), [pre] = kitMods;
    const s = sc.sceneFor(pre.edgeKitLayout()), init = sc.initialFor(s);
    const outs = ['kit_pump', 'kit_led', 'kit_buzzer', 'kit_tm1637', 'kit_oled', 'kit_stepper', 'kit_speaker'];
    for (const id of outs) eq(editsFor(id, s.devices[id], init[id]), [], `${id}: no hand edit beside its actions`);
    for (const id of s.deviceOrder) if (!outs.includes(id)) ok(editsFor(id, s.devices[id], init[id]).length > 0, `${id}: a sensor keeps its own value control`);
    const sw = types().filter((t) => t.category === 'Edge kit').flatMap((t) => t.actions.filter(switchAction).map((a) => `${t.type}.${a.verb}`));
    eq(sw.sort(), ['kit_buzzer.set', 'kit_led.set', 'kit_pump.set'], 'the on/off actions that become one switch');
    const mount = (await import('node:fs')).readFileSync(new URL('../js/custom/mount.js', import.meta.url), 'utf8');
    ok(mount.includes("immediate: (d, a) => !!d.type?.startsWith('kit_') && switchAction(a)") && mount.includes('tools.state(store.state)'), 'mount.js: kit switches run at once and follow the state');
  }));
  await check('desk · the workbench: kit modules go on it and leave their bench out, other devices keep off it, desk view keeps a drag on it', need(ui, r3)(async ({ eq, ok }) => {
    const { DESK, deskSpot, surfaceUnder, clampToDesk, onDesk } = lay;
    let L = lay.emptyLayout();
    L = lay.addDevice(L, 'kit_pump').layout; L = lay.addDevice(L, 'kit_led').layout;
    const [pump, led] = L.devices;
    ok(surfaceUnder(pump) === DESK && surfaceUnder(led) === DESK && Math.hypot(pump.x - led.x, pump.z - led.z) >= lay.KIT_ON_DESK, 'new kit modules: free spots on the desk');
    for (const t of ['floor_lamp', 'robot_vacuum', 'smart_speaker']) { L = lay.addDevice(L, t).layout; ok(!onDesk(L.devices.at(-1)), `a new ${t} keeps off the desk`); }
    let full = lay.emptyLayout(); for (let i = 0; i < 15; i++) full = { ...full, devices: [...full.devices, { id: `kit_led_${i + 2}`, type: 'kit_led', ...deskSpot(full), rot: 0 }] };
    eq(deskSpot(full), null, 'fifteen spots, then the desk is full');
    const c = clampToDesk({ x: 9, z: -9 }); ok(onDesk(c) && c.x < DESK.x + DESK.w / 2 && c.z > DESK.z - DESK.d / 2, 'clampToDesk keeps a point on the desk');
    eq(surfaceUnder({ type: 'blinds', x: DESK.x, z: DESK.z }), null, 'a wall device never stands on it');
    const { R, room } = await room3dOn(), { BENCH_TOP } = await import('../js/custom/devices/edgebench.js');
    ok(room.desk?.name === 'workbench' && R.scene.getObjectByName('workbench_cover'), 'the room has its workbench and its cover');
    room.sync(L);
    const h = room.objectFor('kit_pump');
    ok(Math.abs(h.position.y - (DESK.top - BENCH_TOP)) < 1e-9 && h.getObjectByName('bench_top').visible === false, 'a module on the desk: its bench hidden, its parts on the mat');
    const moved = lay.moveDevice(L, 'kit_pump', { x: 3, z: 2 }); room.sync(moved);
    ok(onDesk(moved.devices[0]) && Math.abs(h.position.y - (DESK.top - BENCH_TOP)) < 1e-9 && h.getObjectByName('bench_top').visible === false, 'dragged off the desk: it stops at the desk edge, still without its bench');
  }));
  // Leo, 2026-11-29: the event's desk cover on the workbench (assets/images/desk_cover.jpg from tools/desk-cover).
  await check('desk · the event desk cover: the photo over the whole top (back edge at -z), a navy hem, plain navy without it', need(r3)(async ({ eq, ok }) => {
    const fs = await import('node:fs'), { DESK } = lay;
    const jpg = fs.readFileSync(new URL('../assets/images/desk_cover.jpg', import.meta.url));
    let i = 2, size = null; while (i < jpg.length) { const m = jpg[i + 1], len = jpg.readUInt16BE(i + 2); if (m >= 0xC0 && m <= 0xC2) { size = [jpg.readUInt16BE(i + 7), jpg.readUInt16BE(i + 5)]; break; } i += 2 + len; }
    ok(size && Math.abs(size[0] / size[1] - DESK.w / DESK.d) < 0.002, `the cover picture has the desk's shape (${size})`);
    ok(fs.existsSync(new URL('../tools/desk-cover/opathon-cover-photo.jpg', import.meta.url)) && fs.existsSync(new URL('../tools/desk-cover/make-desk-cover.py', import.meta.url)), 'the photo and the script that made it are kept');
    eq(r3.ROOM_ASSETS.images, ['desk_cover'], 'the page asks for the cover');
    const src = fs.readFileSync(new URL('../js/engine/assets.js', import.meta.url), 'utf8');
    ok(src.includes('`${base}images/${id}.jpg`') && src.includes(".catch((e) => console.warn('[ncb] image not loaded:'"), 'assets.js loads images, and a missing one never costs the room its other assets');
    const { THREE } = await env(), photo = new THREE.Texture();
    const cover = (await room3dOn({ images: { desk_cover: photo } })).R.scene.getObjectByName('workbench_cover');
    ok(cover.material[2].map === photo && cover.material.filter((m) => m.map).length === 1, 'the photo is on the top face (+y) only');
    ok(Math.abs(cover.geometry.parameters.width - DESK.w) < 0.01 && Math.abs(cover.geometry.parameters.depth - DESK.d) < 0.01, 'over the whole top');
    const uv = cover.geometry.attributes.uv, pos = cover.geometry.attributes.position, top = []; // BoxGeometry faces: +x, -x, +y (vertices 8-11), …
    for (let k = 8; k < 12; k++) top.push([pos.getX(k), pos.getY(k), pos.getZ(k), uv.getX(k), uv.getY(k)]);
    ok(top.every(([x, y, z, u, v]) => y > 0 && (x > 0) === (u > 0.5) && (z < 0) === (v > 0.5)), 'the picture left at -x, its top (the upside-down block) at the back: the front block reads from in front of the desk');
    const { R } = await room3dOn(), plain = R.scene.getObjectByName('workbench_cover');
    ok(!plain.material[2].map && plain.material[2].color.getHex() === r3.DESK_COVER.navy && R.scene.getObjectByName('workbench_cover_hem'), 'no picture: plain navy cloth, hem still there');
  }));
  // Leo, 2026-11-29: most kit modules stood on their old little benches around the desk. A room saved before the desk
  // existed (the first preset spread them over the room) loaded as it was, and a drag, a full desk or a car taken away
  // could still put one on the floor. Now a kit module is on the desk or a car, however it got there.
  await check('desk · an edge-kit module never stands on its own bench: old saved rooms, full desk, drags, drops, thumbnails', need(ui, r3, asm)(async ({ eq, ok }) => {
    const { onDesk } = lay;
    const OLD = [['kit_tm1637', -3.2, -1.4], ['kit_ultrasonic', -1.9, -1.4], ['kit_camera', -0.6, -1.4], ['kit_oled', 0.7, -1.4], ['kit_led', 2.0, -1.4], ['kit_buzzer', 3.3, -1.4],
      ['kit_pump', -3.2, 0.1], ['kit_stepper', -1.9, 0.1], ['kit_speaker', -0.6, 0.1], ['kit_dht11', 0.7, 0.1], ['kit_light', 2.0, 0.1], ['kit_mic', 3.3, 0.1],
      ['kit_tds', -1.9, 1.6], ['kit_hall', -0.6, 1.6], ['kit_mpu6050', 0.7, 1.6]]; // the first edge-kit preset (76dbaff), before the desk
    const store = { v: JSON.stringify({ v: 1, hub: { x: 0, z: -2.4 }, devices: OLD.map(([t, x, z]) => ({ id: t, type: t, x, z, rot: 0 })), extra: 1 }), getItem() { return this.v; }, setItem(k, v) { this.v = v; } };
    let L = lay.loadLayout(store);
    eq(L.devices.length, 15, 'the old room keeps its fifteen modules');
    for (const d of L.devices) ok(onDesk(d), `${d.id} from an old saved room: on the desk`);
    for (const a of L.devices) for (const b of L.devices) if (a !== b) ok(Math.hypot(a.x - b.x, a.z - b.z) >= lay.KIT_ON_DESK - 1e-9, `${a.id} and ${b.id} do not overlap`);
    eq(lay.loadLayout({ getItem: () => JSON.stringify(L) }).devices.map((d) => [d.x, d.z]), L.devices.map((d) => [d.x, d.z]), 'a room already on the desk loads as it was');
    // the preset's room saved by the build before this fix with one module dragged onto the floor: it comes back to the desk, the car keeps its modules
    const pre = (await import('../js/custom/presets.js')).edgeKitLayout(), one = { ...pre, devices: pre.devices.map((d) => (d.id === 'kit_pump' ? { ...d, x: 3, z: 2 } : d)) };
    const back = lay.loadLayout({ getItem: () => JSON.stringify(one) });
    ok(back.devices.every((d) => d.mount || onDesk(d)) && back.devices.filter((d) => d.mount).length === 3, 'a module dragged onto the floor before: back on the desk; the car keeps its three');
    for (const a of back.devices) ok(a.mount || !asm.inFootprint(back.props[0], a, 0.15), `${a.id} clear of the car`);
    // the car taken out of the preset's room, then the desk filled to the room's cap: every module still on the desk
    let F = lay.removeProp((await import('../js/custom/presets.js')).edgeKitLayout(), 'chassis');
    for (const t of ['kit_led', 'kit_buzzer', 'kit_oled', 'kit_hall', 'kit_light']) F = lay.addDevice(F, t).layout;
    eq(F.devices.length, 20, 'twenty modules');
    for (const d of F.devices) ok(onDesk(d) && !d.mount, `${d.id} on the desk (full desk, car gone)`);
    // drags: anywhere off the desk stops at its edge; beside a car slot on the floor it may leave the desk, and mounts there
    let C = lay.addDevice(lay.emptyLayout(), 'kit_dht11').layout; C = lay.addDevice(C, 'kit_pump').layout;
    C = lay.addProp(C).layout; C = lay.moveProp(C, 'chassis', { x: 2.5, z: 1.5 });
    const car = lay.propOf(C, 'chassis'); ok(!onDesk(car), 'the car moved onto the floor');
    for (const p of [{ x: 3, z: 2.5 }, { x: -3.5, z: -2.7 }, { x: 0, z: 2 }]) ok(onDesk(lay.moveDevice(C, 'kit_pump', p).devices.find((d) => d.id === 'kit_pump')), `the pump dragged to ${p.x}, ${p.z}: on the desk`);
    const sp = asm.slotPose(car, 'deck_left'), near = lay.moveDevice(C, 'kit_dht11', { x: sp.x + 0.05, z: sp.z });
    ok(!onDesk(near.devices.find((d) => d.id === 'kit_dht11')), 'the DHT11 next to a free slot of the car on the floor follows the pointer');
    const dr = lay.dropDevice(near, 'kit_dht11'); eq(dr.layout.devices.find((d) => d.id === 'kit_dht11').mount, { to: 'chassis', slot: 'deck_left' }, '... and let go there, it mounts');
    const pumpOff = { ...C, devices: C.devices.map((d) => (d.id === 'kit_pump' ? { ...d, x: sp.x, z: sp.z } : d)) };
    const rf = lay.dropDevice(pumpOff, 'kit_pump'); ok(rf.result === 'refused' && onDesk(rf.layout.devices.find((d) => d.id === 'kit_pump')), 'the pump over the car on the floor: refused, back on the desk');
    // the room never draws a kit module's bench, wherever its layout puts it
    const { room } = await room3dOn(); room.sync(near);
    for (const id of ['kit_dht11', 'kit_pump']) eq([room.objectFor(id).getObjectByName('bench_top').visible, room.objectFor(id).getObjectByName('bench_frame').visible], [false, false], `${id}: no bench in the room`);
    ok(room.objectFor('kit_dht11').position.y < 0.05, 'mid-drag off the desk the module sits on the floor, not in the air');
    const th = (await import('node:fs')).readFileSync(new URL('../js/custom/thumbs.js', import.meta.url), 'utf8');
    ok(/STAND = \['bench_top', 'bench_frame'\]/.test(th) && th.includes('for (const n of STAND) { const m = model.root.getObjectByName(n); if (m) m.visible = false; }'), 'thumbs.js: catalog pictures leave the stand out');
    const mount = (await import('node:fs')).readFileSync(new URL('../js/custom/mount.js', import.meta.url), 'utf8');
    ok(mount.includes('controller.preset(edgeKitLayout()); deskView();') && mount.includes('deskMode && from && (from.mount || surfaceUnder(from)) ? clampToDesk(') && mount.includes("id=\"deskView\""), 'mount.js: the preset opens in desk view, a desk-view drag stays on the desk, a desk button');
  }));
  // Assembly (assembly.js): the robot car chassis and its slots.
  await check('assembly · slot rules: what mounts where, and what never mounts on the car', need(asm)(({ eq, ok }) => {
    const { canMount, mountable, CHASSIS } = asm;
    for (const t of ['kit_pump', 'kit_tds', 'kit_stepper']) ok(!mountable(t), `${t} never mounts on the car`);
    eq(CHASSIS.slots.filter((s) => canMount('kit_ultrasonic', s.name)).map((s) => s.name), ['front'], 'the ultrasonic: the front bracket only');
    eq(CHASSIS.slots.filter((s) => canMount('kit_camera', s.name)).map((s) => s.name), ['top'], 'the camera: on top only');
    eq(CHASSIS.slots.filter((s) => canMount('kit_speaker', s.name)).map((s) => s.name), ['rear'], 'the speaker: the rear deck only');
    eq(CHASSIS.slots.filter((s) => canMount('kit_dht11', s.name)).map((s) => s.name), ['deck_left', 'deck_right', 'rear'], 'a small sensor: the deck');
    ok(!canMount('floor_lamp', 'top') && !canMount('kit_camera', 'nope'), 'no other device, no unknown slot');
    const s = asm.slotPose({ x: 1, z: 2, rot: 90 }, 'front');
    ok(Math.abs(s.x - 1.4) < 1e-9 && Math.abs(s.z - 2) < 1e-9 && s.rot === 90, 'a slot turns with the car (rot 90: its front at +x)');
  }));
  await check('assembly · attach, detach, drop into a slot or off the car, the car moves its modules, save and load', need(asm)(({ eq, ok }) => {
    let L = lay.addDevice(lay.emptyLayout(), 'kit_dht11').layout;
    L = lay.addDevice(L, 'kit_pump').layout; L = lay.addDevice(L, 'kit_ultrasonic').layout;
    const r = lay.addProp(L); L = r.layout; const car = lay.propOf(L, r.id);
    ok(r.id === 'chassis' && lay.surfaceUnder(car) === lay.DESK, 'a new car goes on the desk');
    const near = (id, slot) => { const p = asm.slotPose(lay.propOf(L, 'chassis'), slot); return lay.moveDevice(L, id, { x: p.x + 0.05, z: p.z }); };
    let d = lay.dropDevice(near('kit_dht11', 'deck_right'), 'kit_dht11');
    eq([d.result, d.layout.devices.find((x) => x.id === 'kit_dht11').mount], ['mounted', { to: 'chassis', slot: 'deck_right' }], 'dropped near a free slot that takes it: mounted there');
    L = d.layout;
    d = lay.dropDevice(near('kit_pump', 'deck_left'), 'kit_pump');
    const pump = d.layout.devices.find((x) => x.id === 'kit_pump');
    ok(d.result === 'refused' && !pump.mount && !asm.inFootprint(car, pump, 0) && lay.surfaceUnder(pump) === lay.DESK, 'the pump over the car: refused, back on the desk');
    d = lay.dropDevice(near('kit_ultrasonic', 'deck_left'), 'kit_ultrasonic');
    eq(d.layout.devices.find((x) => x.id === 'kit_ultrasonic').mount ?? null, null, 'the ultrasonic near a deck slot: not mounted there (only the front)');
    L = lay.attach(L, 'kit_ultrasonic', 'chassis', 'front');
    eq(lay.attach(L, 'kit_pump', 'chassis', 'rear'), L, 'attach refuses what the slot does not take');
    L = lay.moveProp(L, 'chassis', { x: car.x - 0.3, z: car.z }); L = lay.rotateProp(L, 'chassis');
    const q = lay.propOf(L, 'chassis');
    for (const [id, slot] of [['kit_dht11', 'deck_right'], ['kit_ultrasonic', 'front']]) { const dv = L.devices.find((x) => x.id === id), p = asm.slotPose(q, slot); eq([dv.x, dv.z, dv.rot], [p.x, p.z, p.rot], `${id} follows the car`); }
    eq(lay.rotateDevice(L, 'kit_dht11').devices.find((x) => x.id === 'kit_dht11').rot, L.devices.find((x) => x.id === 'kit_dht11').rot, 'a mounted module keeps its slot\'s turn');
    ok(!lay.moveDevice(L, 'kit_dht11', { x: 0, z: 0 }).devices.find((x) => x.id === 'kit_dht11').mount, 'dragged by hand: it leaves its slot');
    const store = { v: null, getItem() { return this.v; }, setItem(k, v) { this.v = v; } };
    lay.saveLayout(store, L); const back = lay.loadLayout(store);
    eq([back.props, back.devices.map((x) => [x.id, x.mount?.slot ?? null])], [L.props, L.devices.map((x) => [x.id, x.mount?.slot ?? null])], 'saved and loaded with the car and its mounts');
    const bad = JSON.parse(store.v); bad.devices.find((x) => x.id === 'kit_pump').mount = { to: 'chassis', slot: 'rear' }; bad.devices.find((x) => x.id === 'kit_dht11').mount = { to: 'nope', slot: 'deck_left' };
    store.v = JSON.stringify(bad); const fixed = lay.loadLayout(store);
    ok(!fixed.devices.find((x) => x.id === 'kit_pump').mount && !fixed.devices.find((x) => x.id === 'kit_dht11').mount, 'a mount that no longer holds is dropped on load');
    const gone = lay.removeProp(L, 'chassis');
    ok(!gone.props.length && gone.devices.every((x) => !x.mount && lay.surfaceUnder(x)), 'taking the car away puts its modules back on the desk');
    eq(lay.devicesForSession(L), lay.devicesForSession(gone), 'mounting never changes the session\'s devices');
  }));
  await check('assembly · on the car: no breadboard, wires or monitor; measured from the car (ultrasonic ahead of it, camera from its deck)', need(ui, r3, asm)(async ({ eq, ok }) => {
    const [pre, , meas] = kitMods, { THREE, R, room } = await room3dOn();
    const L = pre.edgeKitLayout(); room.sync(L);
    const shown = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
    for (const id of ['kit_ultrasonic', 'kit_camera', 'kit_dht11']) {
      const h = room.objectFor(id), hidden = ['breadboard', 'jumper_wires', 'bench_top'].flatMap((n) => { const out = []; h.traverse((x) => { if (x.name === n && shown(x)) out.push(n); }); return out; });
      eq(hidden, [], `${id} on the car shows no breadboard, wires or bench`);
    }
    ok(!shown(room.objectFor('kit_camera').getObjectByName('monitor')), 'the camera leaves its monitor off the car');
    R.scene.updateMatrixWorld(true);
    const car = lay.propOf(L, 'chassis'), front = asm.slotPose(car, 'front'), { at, fwd } = meas.eyeOf(THREE, room.objectFor('kit_ultrasonic'));
    ok(Math.hypot(at.x - front.x, at.z - front.z) < 0.08 && fwd.x < -0.99, `the ultrasonic looks out of the car's front (${at.toArray().map((v) => v.toFixed(2))})`);
    const got = (lay2) => Object.fromEntries(meas.measureScene({ THREE, scene: R.scene, layout: lay2, objectFor: room.objectFor, hubObject: room.hubObject }).map((m) => [m.field, m.value]));
    const a = got(L);
    const turned = lay.rotateProp(lay.rotateProp(L, 'chassis'), 'chassis'); room.sync(turned); const b = got(turned);
    ok(a.distance_cm < 100 && b.distance_cm > a.distance_cm, `turning the car turns what its ultrasonic measures: ${a.distance_cm} → ${b.distance_cm} cm`);
    ok(a.objects !== b.objects, `and what its camera sees: "${a.objects}" → "${b.objects}"`);
    const mount = (await import('node:fs')).readFileSync(new URL('../js/custom/mount.js', import.meta.url), 'utf8');
    ok(mount.includes("if (controller.drop(id) === 'refused') say(C.cantMount);") && mount.includes('room3d.slotHints(hintsFor(id))') && mount.includes('extra: [{ type: CHASSIS.type'), 'mount.js: slot hints while dragging, the drop, the refusal hint, the chassis tile');
  }));
  await check('edge kit · the glTF export tool: three r186\'s own exporter, every kit type, the bench left out, kept out of the site', async ({ ok }) => {
    const { readFileSync } = await import('node:fs'), read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
    const exp = read('vendor/three/addons/exporters/GLTFExporter.js'), core = read('vendor/three/three.core.js'), tool = read('tools/export-glb.js'), sync = read('tools/sync-module.mjs');
    ok(/class GLTFExporter/.test(exp) && /REVISION = '186'/.test(core), 'GLTFExporter vendored beside three r186');
    ok(tool.includes('for (const type of EDGE_KIT_TYPES)') && tool.includes("['bench_top', 'bench_frame']") && tool.includes('extrasFor(') && tool.includes('loader.parseAsync'), 'all 15 types, no bench, extras, read back');
    ok(sync.includes("!p.startsWith('vendor/three/addons/exporters/')"), 'the exporter is not copied into the module\'s LiveDemo');
    const bench = read('js/custom/devices/edgebench.js');
    ok(bench.includes("top.name = 'bench_top'; frame.name = 'bench_frame'") && bench.includes("board.name = 'breadboard'"), 'the bench parts are named');
  });
  await check('edge kit · the AI camera\'s picture is drawn from its own eye, facing where it faces', need(ui, r3)(async ({ eq, ok }) => {
    const cv = await import('../js/custom/camview.js'), [pre] = kitMods;
    const { THREE, room } = await room3dOn();
    const L = pre.edgeKitLayout(); room.sync(L);
    ok(Math.abs(cv.VIEW_VFOV - 55.4) < 0.2, `70° across at 4:3 is about 55° tall: ${cv.VIEW_VFOV}`);
    eq([cv.VIEW_W, cv.VIEW_H], [320, 240], 'a small picture');
    const holder = room.objectFor('kit_camera'), d = L.devices.find((x) => x.id === 'kit_camera');
    for (const rot of [0, 90]) {
      holder.rotation.y = (rot * Math.PI) / 180; holder.updateMatrixWorld(true);
      const cam = cv.viewCamera(THREE, holder), dir = cam.getWorldDirection(new THREE.Vector3());
      ok(Math.hypot(cam.position.x - d.x, cam.position.z - d.z) < 0.35 && cam.position.y > lay.DESK.top && cam.position.y < lay.DESK.top + 0.3, `rot ${rot}: at the camera on the desk (${cam.position.toArray().map((v) => v.toFixed(2))})`);
      const want = new THREE.Vector3(Math.sin(holder.rotation.y), 0, Math.cos(holder.rotation.y));
      ok(dir.dot(want) > 0.99, `rot ${rot}: looks along the device's +z`);
    }
    const mount = (await import('node:fs')).readFileSync(new URL('../js/custom/mount.js', import.meta.url), 'utf8');
    ok(mount.includes('camTick(performance.now())') && mount.includes("now - lastShot < 1000") && mount.includes('room3d.slotHints([]); lastMeasure = lastShot = 0;'), 'mount.js: at most once a second, at once after a drop');
  }));

  await check('ui · screens in the room never print "100%" (every text drawn on a model canvas, at every edit max)', need(ui, r3)(async ({ ok }) => {
    const { THREE, R } = await room3dOn(), { parts } = await env();
    const drawn = [], real = document.createElement;
    document.createElement = (...a) => { const c = real.apply(document, a); const gc = c.getContext; c.getContext = (...b) => { const g = gc.apply(c, b); return new Proxy(g, { get: (t, k) => (k === 'fillText' ? (txt, ...r) => { drawn.push(String(txt)); return t.fillText(txt, ...r); } : t[k]) }); }; return c; };
    try {
      for (const type of ['temp_humidity_sensor', 'energy_meter', 'printer_3d', 'robot_arm', 'label_printer', 'ev_charger']) {
        const t = cat.typeOf(type), M = parts.materials(), P = parts.parts(R.scene, M);
        const m = ui.DEVICE_UI[type].model({ THREE, P, M });
        for (const s of reachableStates(t)) { if (s.status === 'online') m.update(s, 1); }
        for (const e of t.edit || []) if (e.kind === 'number') for (const v of [e.min, e.max]) m.update({ ...t.initial, [e.field]: v, status: 'online' }, 2);
      }
    } finally { document.createElement = real; }
    ok(drawn.length > 0, 'the screens drew some text');
    ok(!drawn.some((x) => /100\s*%/.test(x)), `a screen printed 100%: ${drawn.filter((x) => /100\s*%/.test(x)).join(', ')}`);
  }));

  await check('room3d · builds and animates every type', need(ui, r3)(async ({ ok }) => {
    const { THREE, R, room } = await room3dOn();
    const { emptyLayout, addDevice, moveDevice, rotateDevice } = lay, { DEVICE_UI } = ui;
    const all = types().map((t) => t.type);
    ok(R.pickIds.has('hub') && room.hubObject && room.pickIds().includes('hub'), 'the hub is tappable as "hub"');
    let t = 0;
    for (let i = 0; i < all.length; i += 20) {
      let L = emptyLayout();
      for (const type of all.slice(i, i + 20)) L = addDevice(L, type, DEVICE_UI[type].size).layout;
      room.sync(L);
      for (const d of L.devices) {
        ok(R.pickIds.has(d.id) && room.pickIds().includes(d.id), `${d.id} is not tappable`);
        const o = room.objectFor(d.id); ok(o && o.parent, `${d.id}: objectFor gives an object in the scene`);
        const out = o && outside(THREE, o); ok(!out, `${d.id} at (${d.x}, ${d.z}) rot ${d.rot}: ${out}`);
      }
      // every reachable state, 30 frames each
      const st = Object.fromEntries(L.devices.map((d) => [d.id, reachableStates(cat.typeOf(d.type))]));
      const n = Math.max(...Object.values(st).map((v) => v.length));
      for (let k = 0; k < n; k++) {
        const state = { env: { hour: 16.5 + k * 0.7 }, hub: { status: k % 2 ? 'online' : 'offline', led: 1 }, plan: {} };
        for (const d of L.devices) state[d.id] = st[d.id][k % st[d.id].length];
        for (let f = 0; f < 30; f++) room.update(state, (t += 1 / 30));
      }
      room.update({ env: { hour: 16.5 } }, (t += 1 / 30)); // no slices yet (a device just added in build mode)
      for (const d of L.devices) room.focus(d.id); room.focus('hub'); room.update({ env: { hour: 16.5 } }, (t += 1 / 30)); room.reset();
      // pushed into every corner (floor and ceiling devices in all four turns): still inside the room
      for (const d of L.devices) {
        const mount = cat.typeOf(d.type).mount, size = DEVICE_UI[d.type].size;
        for (const pos of [{ x: 99, z: 99 }, { x: -99, z: -99 }, { x: 99, z: -99 }, { x: -99, z: 99 }]) {
          let C = moveDevice(L, d.id, pos, size);
          for (let r = 0; r < (mount === 'wall' ? 1 : 4); r++) {
            room.sync(C); const c = C.devices.find((x) => x.id === d.id);
            const out = outside(THREE, room.objectFor(d.id)); ok(!out, `${d.id} at (${c.x}, ${c.z}) rot ${c.rot}: ${out}`);
            C = rotateDevice(C, d.id);
          }
        }
      }
      room.sync(L);
    }
  }));

  await check('room3d · sync adds, moves and removes devices', need(ui, r3)(async ({ eq, ok }) => {
    const { THREE, R, room } = await room3dOn();
    const { emptyLayout, addDevice, removeDevice, moveDevice, moveHub } = lay;
    let L = emptyLayout(); for (const type of ['floor_lamp', 'blinds', 'floor_lamp']) L = addDevice(L, type, ui.DEVICE_UI[type].size).layout;
    room.sync(L);
    eq(room.pickIds().sort(), ['blinds', 'floor_lamp', 'floor_lamp_2', 'hub'], 'pickIds');
    const blinds = room.objectFor('blinds'), lamp = room.objectFor('floor_lamp');
    L = removeDevice(L, 'floor_lamp'); room.sync(L);
    ok(!R.pickIds.has('floor_lamp') && !room.pickIds().includes('floor_lamp'), 'a removed device is no longer tappable');
    ok(R.pickIds.has('floor_lamp_2'), 'the other lamp stays tappable');
    ok(room.objectFor('floor_lamp') == null && !lamp.parent, 'a removed device leaves the scene');
    ok(room.objectFor('blinds') === blinds, 'a device that stays is not rebuilt');
    const wall = (o) => { let w = null; o.traverse((x) => { if (!w && x.userData.wall) w = x.userData.wall; }); return w; };
    eq(wall(blinds), { nx: 0, nz: 1, d: -3 }, 'blinds on the back wall hide with it');
    eq([blinds.position.z, Math.abs(blinds.rotation.y) < 1e-9], [-3, true], 'back wall: z -3, facing +z');
    L = moveDevice(L, 'blinds', { x: -3.9, z: 0.5 }, ui.DEVICE_UI.blinds.size); room.sync(L);
    eq(wall(blinds), { nx: 1, nz: 0, d: -4 }, 'blinds moved to the left wall hide with it');
    ok(blinds.position.x === -4 && Math.abs(blinds.rotation.y - Math.PI / 2) < 1e-9, `left wall: x -4, facing +x (got x ${blinds.position.x}, rotation ${blinds.rotation.y})`);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(blinds.quaternion); ok(fwd.x > 0.999, `the left-wall blinds face +x (${fwd.toArray().map((v) => v.toFixed(2))})`);
    ok(Math.abs(blinds.position.y - (ui.DEVICE_UI.blinds.mountY ?? 1.4)) < 1e-9, 'a wall device hangs at its mountY');
    L = moveDevice(L, 'floor_lamp_2', { x: 1.25, z: 0.5 }, ui.DEVICE_UI.floor_lamp.size); room.sync(L);
    const l2 = room.objectFor('floor_lamp_2'); eq([l2.position.x, l2.position.y, l2.position.z], [1.25, 0, 0.5], 'a floor device stands where the layout says');
    L = moveHub(L, { x: 2, z: 1 }); room.sync(L); eq([room.hubObject.position.x, room.hubObject.position.z], [2, 1], 'the hub follows the layout');
    for (const pos of [{ x: 99, z: 99 }, { x: -99, z: -99 }]) { room.sync(moveHub(L, pos)); const out = outside(THREE, room.hubObject); ok(!out, `the hub in a corner: ${out}`); }
    ok(room.objectFor('hub') === room.hubObject, 'objectFor("hub")');
    let sprites = 0; R.scene.traverse((o) => { if (o.isSprite) sprites++; });
    const spriteGeo = new THREE.Sprite().geometry; let freed = false; spriteGeo.addEventListener('dispose', () => { freed = true; });
    room.sync(removeDevice(L, 'blinds')); ok(!freed, 'removing a device leaves the sprite geometry every sprite shares');
    room.sync(L); ok(sprites > 0, 'the LEDs have their glow sprites');
    // six lamps: only a few real lights, so a room of lamps stays smooth on a phone
    let F = emptyLayout(); for (let i = 0; i < 6; i++) F = addDevice(F, 'floor_lamp', ui.DEVICE_UI.floor_lamp.size).layout;
    room.sync(F); let lights = 0; R.scene.traverse((o) => { if (o.isPointLight && o.visible) lights++; });
    ok(lights <= 4, `${lights} visible point lights for six lamps`);
    room.sync(emptyLayout()); eq(room.pickIds(), ['hub'], 'an empty room leaves the hub');
    let meshes = 0; R.scene.traverse((o) => { if (o.isMesh && o.userData.deviceId && o.userData.deviceId !== 'hub') meshes++; });
    eq(meshes, 0, 'no device meshes left in the scene');
  }));

  await check('mount · no line hides code behind a trailing // comment (the build → run thumbnail timer once did)', async ({ ok }) => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../js/custom/mount.js', import.meta.url), 'utf8');
    const bad = src.split('\n').filter((l) => /\} \/\/ .*\belse\b/.test(l));
    ok(bad.length === 0, `an else after a // on: ${bad.join(' | ').slice(0, 200)}`);
    ok(/\} else if \(thumbs && !thumbTimer\) thumbTimer = setTimeout\(/.test(src), 'the idle thumbnail timer is armed on leaving build');
  });
  await check('room3d · a small wall device has an unseen tap box at least 40 cm across, flush with its wall', need(ui, r3)(async ({ ok }) => {
    const { THREE, R, room } = await room3dOn();
    const { emptyLayout, addDevice, moveDevice } = lay;
    let L = addDevice(emptyLayout(), 'door_window_sensor', ui.DEVICE_UI.door_window_sensor.size).layout;
    L = moveDevice(L, 'door_window_sensor', { x: 1, z: -3 }, ui.DEVICE_UI.door_window_sensor.size); room.sync(L);
    const o = room.objectFor('door_window_sensor'); o.updateWorldMatrix(true, true);
    let proxy = null; o.traverse((x) => { if (x.userData.proxy) proxy = x; });
    ok(proxy && proxy.visible === false, 'a hidden proxy box');
    const b = new THREE.Box3().setFromObject(proxy), sz = b.getSize(new THREE.Vector3());
    ok(sz.x >= 0.399 && sz.y >= 0.399, `proxy ${sz.x.toFixed(2)} x ${sz.y.toFixed(2)}`);
    ok(b.min.z >= -3 - 1e-6, `the proxy stays on the room side of the wall (z from ${b.min.z.toFixed(3)})`);
    const near = new THREE.Raycaster(new THREE.Vector3(1.17, o.position.y + 0.15, 2), new THREE.Vector3(0, 0, -1));
    ok(near.intersectObject(o, true).some((h) => h.object.userData.proxy), 'a ray 17 cm beside the sensor hits the proxy');
  }));
  await check('room3d · a removed device frees its own materials and textures, never the shared ones, and asks the renderer to prune its shadow twins', need(ui, r3)(async ({ eq, ok }) => {
    const { THREE, parts } = await env(), R = stubRenderer(), M = parts.materials(), P = parts.parts(R.scene, M);
    const room = r3.createRoom3d({ R, P, M, THREE, store: null });
    let pruned = 0; R.pruneTwins = () => { pruned++; };
    const { emptyLayout, addDevice, removeDevice } = lay;
    let L = emptyLayout(); for (const type of ['thermostat', 'door_camera']) L = addDevice(L, type, ui.DEVICE_UI[type].size).layout;
    room.sync(L);
    const maps = new Set(), mats = new Set(), shared = new Set(); let freedMaps = 0, freedMats = 0, freedShared = 0;
    room.objectFor('thermostat').traverse((x) => { for (const m of [].concat(x.material || [])) { mats.add(m); for (const k of ['map', 'emissiveMap']) if (m[k]) maps.add(m[k]); } });
    ok(maps.size > 0, 'the thermostat has a screen texture');
    for (const t of maps) t.addEventListener('dispose', () => { freedMaps++; });
    for (const m of mats) m.addEventListener('dispose', () => { freedMats++; });
    for (const m of Object.values(M)) m?.addEventListener?.('dispose', () => { freedShared++; });
    room.sync(removeDevice(L, 'thermostat'));
    eq(pruned, 1, 'pruneTwins asked once for the removed device');
    eq(freedMaps, maps.size, 'every screen texture is freed');
    ok(freedMats > 0, 'its own materials are freed');
    eq(freedShared, 0, 'no shared M material was freed');
    ok(R.pickIds.has('door_camera'), 'the other device is untouched');
  }));
  await check('room3d · the light budget goes to lit lights, and every light type lights the room', need(ui, r3)(async ({ eq, ok }) => {
    const { THREE, R, room } = await room3dOn();
    const { emptyLayout, addDevice } = lay, { DEVICE_UI } = ui;
    const lightsOf = (id) => { const l = []; room.objectFor(id).traverse((x) => { if (x.isLight) l.push(x); }); return l; };
    const visibleCount = () => { let n = 0; R.scene.traverse((o) => { if (o.isPointLight && o.visible) n++; }); return n; };
    const withState = (on) => { const st = { env: { hour: 20 }, hub: { status: 'online', led: 1 }, plan: {} }; for (const id of on) st[id] = { brightness: 1, status: 'online' }; return st; };
    let L = emptyLayout(); for (let i = 0; i < 5; i++) L = addDevice(L, 'floor_lamp', DEVICE_UI.floor_lamp.size).layout;
    room.sync(L); eq(r3.LIGHT_BUDGET, 4, 'the budget');
    room.update(withState([]), 1);
    ok(!lightsOf('floor_lamp_5')[0].visible && visibleCount() === 4, 'all dark: the first four in layout order hold the slots');
    room.update(withState(['floor_lamp_5']), 2);
    ok(lightsOf('floor_lamp_5')[0].visible && lightsOf('floor_lamp_5')[0].intensity > 0, 'only the fifth is on: it gets a slot');
    eq(visibleCount(), 4, 'the number of visible lights stays at the budget');
    room.update(withState(['floor_lamp_5', 'floor_lamp_2']), 3);
    ok(lightsOf('floor_lamp_5')[0].visible && lightsOf('floor_lamp_2')[0].visible && visibleCount() === 4, 'two on: both lit, still four');
    room.update(withState(['floor_lamp', 'floor_lamp_2', 'floor_lamp_3', 'floor_lamp_4', 'floor_lamp_5']), 4);
    eq(visibleCount(), 4, 'all five on: still four');
    ok(lightsOf('floor_lamp')[0].visible && !lightsOf('floor_lamp_5')[0].visible, 'all lit: layout order decides');
    room.update(withState([]), 5); eq(visibleCount(), 4, 'back to dark: still four');
    // visible flags change only when the set of lit lights changes
    const flips = []; for (const id of ['floor_lamp', 'floor_lamp_5']) { const l = lightsOf(id)[0]; let v = l.visible; Object.defineProperty(l, 'visible', { get: () => v, set: (x) => { if (x !== v) flips.push(id); v = x; } }); }
    for (let f = 0; f < 20; f++) room.update(withState(['floor_lamp_5']), 6 + f / 30);
    eq(flips.length, 1, `one change when the 5th goes on, none after (flips: ${flips})`);
    // every light-type device carries a point light that follows its brightness
    const kinds = ['floor_lamp', 'night_light', 'hall_light', 'key_light', 'ceiling_light', 'colour_bulb'];
    let K = emptyLayout(); for (const type of kinds) K = addDevice(K, type, DEVICE_UI[type].size).layout;
    room.sync(K);
    for (const type of kinds) {
      const ls = lightsOf(type); ok(ls.length === 1 && ls[0].isPointLight, `${type}: one point light`);
      room.update({ env: { hour: 20 }, hub: { status: 'online' }, [type]: { ...cat.typeOf(type).initial, brightness: 0, status: 'online' } }, 20);
      eq(ls[0].intensity, 0, `${type}: dark at brightness 0`);
      room.update({ env: { hour: 20 }, hub: { status: 'online' }, [type]: { ...cat.typeOf(type).initial, brightness: 1, status: 'online' } }, 21);
      ok(ls[0].intensity > 0.3, `${type}: lights the room at full (${ls[0].intensity})`);
    }
    room.update({ env: { hour: 20 }, hub: { status: 'online' }, colour_bulb: { brightness: 1, color: 'green', status: 'online' } }, 22);
    ok(lightsOf('colour_bulb')[0].color.g > lightsOf('colour_bulb')[0].color.r, 'the colour bulb lights in its colour');
  }));

  await check('scene · sceneFor names and orders devices', need(ui, sc)(({ eq, ok }) => {
    const { emptyLayout, addDevice } = lay;
    let L = emptyLayout(); for (const type of ['floor_lamp', 'floor_lamp', 'blinds']) L = addDevice(L, type).layout;
    const s = sc.sceneFor(L);
    eq([s.id, s.title, s.startHour], ['custom', 'Build your own', 16.5], 'id, title, start hour');
    ok(s.camera && Array.isArray(s.camera.position) && Array.isArray(s.camera.target), 'a camera');
    eq(s.deviceOrder, ['floor_lamp', 'floor_lamp_2', 'blinds'], 'deviceOrder');
    eq(s.deviceOrder.map((id) => s.devices[id].name), ['Floor lamp', 'Floor lamp 2', 'Blinds'], 'names');
    eq(s.devices.floor_lamp_2.ref, 'the floor lamp 2', 'ref');
    const d = s.devices.floor_lamp;
    eq([d.type, d.icon, d.faultText, d.plural, d.initial], ['floor_lamp', 'lamp', 'off the network', false, { brightness: 0 }], 'device fields');
    ok(d.format === ui.DEVICE_UI.floor_lamp.format && d.control === ui.DEVICE_UI.floor_lamp.control, 'format and control from DEVICE_UI');
    eq(s.devices.blinds.plural, true, 'blinds plural');
    const init = sc.initialFor(s);
    eq(init.floor_lamp_2, { brightness: 0, status: 'online' }, 'device initial');
    eq([init.hub, init.env, init.plan], [{ status: 'online', led: 1 }, { hour: 16.5 }, {}], 'hub, env, plan');
    init.floor_lamp.brightness = 1; eq(sc.initialFor(s).floor_lamp.brightness, 0, 'initialFor gives fresh objects');
    eq(sc.sceneFor(emptyLayout()).deviceOrder, [], 'an empty room');
    for (const g of guardHits(`${s.title}`)) ok(false, `title ${g}`);
  }));

  await check('scene · editsFor on a custom scene matches the catalog', need(ui, sc)(({ eq, ok }) => {
    const all = types().map((t) => t.type);
    let seen = 0, numbered = 0;
    for (let i = 0; i < all.length; i += 19) { // 19 types and a second floor lamp: at most 20 devices a room
      let L = lay.emptyLayout();
      for (const type of all.slice(i, i + 19)) L = lay.addDevice(L, type).layout;
      if (i === 0) L = lay.addDevice(L, 'floor_lamp').layout;
      const s = sc.sceneFor(L), init = sc.initialFor(s);
      for (const id of s.deviceOrder) {
        const t = cat.typeOf(s.devices[id].type);
        const got = editsFor(id, s.devices[id], init[id]).map((e) => ({ path: e.path, kind: e.kind, min: e.min, max: e.max, value: e.value }));
        const viaAction = new Set((ui.DEVICE_UI[t.type]?.edit || []).filter((p) => p.action).map((p) => p.field)); // set through an action's control (the edge kit's outputs)
        const want = (t.edit || []).filter((e) => !viaAction.has(e.field)).map((e) => ({ path: `${id}.${e.field}`, kind: e.kind === 'bool' ? 'switch' : e.kind === 'text' ? 'text' : 'slider', min: e.min, max: e.max, value: t.initial[e.field] }));
        eq(got, want, id); seen++;
        for (const e of editsFor(id, s.devices[id], init[id])) if (e.kind === 'slider') ok(Number.isFinite(e.step) && e.step > 0 && e.scale > 0, `${e.path}: step ${e.step}, scale ${e.scale}`);
        if (id === 'floor_lamp_2') numbered++;
      }
    }
    eq([seen, numbered], [all.length + 1, 1], 'every type, and a numbered device on its own id');
  }));

  // The slider readout (panel.js) is visitor text too: a percent at the top reads as a word, never "100%".
  await check('ui · slider readouts pass the guardrails at min and max (Home and every custom slider, through panel.js)', need(ui, sc)(async ({ eq, ok }) => {
    const { editValueText } = await import('../js/engine/panel.js');
    const home = (await import('../js/scenes/home.js')).default;
    const sliders = [], homeSliders = [];
    for (const [id, d] of Object.entries(home.devices)) homeSliders.push(...editsFor(id, d, d.initial).filter((e) => e.kind === 'slider'));
    sliders.push(...homeSliders);
    const all = types().map((t) => t.type);
    for (let i = 0; i < all.length; i += 20) {
      let L = lay.emptyLayout(); for (const type of all.slice(i, i + 20)) L = lay.addDevice(L, type).layout;
      const s = sc.sceneFor(L), init = sc.initialFor(s);
      for (const id of s.deviceOrder) sliders.push(...editsFor(id, s.devices[id], init[id]).filter((e) => e.kind === 'slider'));
    }
    eq(sliders.length, 5 + types().reduce((a, t) => a + (t.edit || []).filter((e) => e.kind === 'number' && !(ui.DEVICE_UI[t.type]?.edit || []).some((p) => p.field === e.field && p.action)).length, 0), 'Home\'s 5 sliders and one per catalog number field');
    for (const e of sliders) for (const v of [e.min, e.max]) {
      const text = editValueText(e, v);
      ok(typeof text === 'string' && text && !/undefined|NaN|null/.test(text), `${e.path} at ${v}: "${text}"`);
      for (const g of guardHits(text)) ok(false, `${e.path} at ${v}: "${text}" ${g}`);
    }
    const E = (path) => sliders.slice(homeSliders.length).find((e) => e.path === path), H = (path) => homeSliders.find((e) => e.path === path);
    eq([['floor_lamp.brightness', 1], ['floor_lamp.brightness', 0.43], ['blinds.closed', 1], ['soil_sensor.moisture', 100], ['soil_sensor.moisture', 34], ['robot_vacuum.battery', 100],
      ['printer_3d.progress', 100], ['humidifier.humidity', 100], ['conveyor.speed', 0.5], ['conveyor.speed', 0]].map(([p, v]) => editValueText(E(p), v)),
    ['full', '43%', 'closed', 'saturated', '34%', 'full', 'done', 'saturated', '0.5 m/s', '0.0 m/s'], 'custom spot readouts');
    eq([['lamp.brightness', 1], ['lamp.brightness', 0.3], ['blinds.closed', 1], ['soil.moisture', 100], ['thermostat.target', 28]].map(([p, v]) => editValueText(H(p), v)),
      ['full', '30%', 'closed', 'saturated', '28.0°C'], 'Home spot readouts (the default top word for the lamp, their own for the blinds and the soil; below the top as before)');
  }));

  // ---- Task 7: the mode controller, the /health check before build mode and the live hooks (real createLive against the contract mock) ----
  const ctl = await import('../js/custom/controller.js').catch((e) => ({ err: e }));
  const cpy = await import('../js/custom/copy.js').catch((e) => ({ err: e }));
  const lv = await import('../js/engine/live.js'), lapi = await import('../js/engine/liveapi.js'), stm = await import('../js/engine/store.js'), mk = await import('./fixtures/live-mock.mjs');
  const live2 = (...ms) => (fn) => async (t) => { for (const m of [cat, lay, sc, ui, ...ms]) if (m.err) throw m.err; await fn(t); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (cond, what) => { for (let i = 0; i < 600; i++) { if (cond()) return; await sleep(5); } throw new Error(`timed out waiting for ${what}`); };
  const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), keys: () => [...m.keys()] }; };
  const postsTo = (m, re) => m.calls.filter((c) => c.method === 'POST' && re.test(c.path));

  // stub view / panel / ui for createLive (the shape test/live.mjs's harness uses)
  function liveParts(log) {
    const rec = (source) => (method, ...args) => { log.push([source, method, ...args]); };
    const h = { lastOffline: null, offlineCount: 0 };
    const view = {
      ...Object.fromEntries(['ncb', 'lost', 'live'].map((m) => [m, rec('view').bind(null, m)])),
      offline(spec, { onBack }) {
        log.push(['view', 'offline', spec]); h.offlineCount++;
        const a = { spec, back: () => onBack(), close: () => log.push(['offline', 'close']) };
        h.lastOffline = a; return a;
      },
    };
    const panel = { mark() {}, reveal() {} };
    const uiStub = { alive: () => true, ...Object.fromEntries(['status', 'beats', 'resetRoom', 'offerGuided', 'track', 'rewind', 'devices', 'controls', 'actionResult', 'faults', 'log'].map((m) => [m, rec('ui').bind(null, m)])), baseline: () => null };
    return { h, view, panel, ui: uiStub };
  }

  // A controller wired to the mock. makeLive builds a createLive per room, as the page will.
  function rig({ mock = mk.createMockLive({ scenes: ['home', 'custom'] }) } = {}) {
    const storage = mem();
    const log = [], lives = [], seen = [], notices = [], modes = [], layouts = [];
    const spy = (url, init) => { // how many streams were still open, on every earlier session, when each new session was asked for
      if (/\/sessions$/.test(String(url)) && String(init?.method).toUpperCase() === 'POST') seen.push(lives.map((l) => mock.openStreams(l.live.sessionId ?? '')));
      return mock.fetch(url, init);
    };
    const makeLive = (scene, devices) => {
      const p = liveParts(log), store = stm.createStore(sc.initialFor(scene));
      const live = lv.createLive({ scene, store, view: p.view, panel: p.panel, ui: p.ui, base: 'http://mock', fetch: spy, sessionExtra: () => ({ devices }) });
      lives.push({ live, parts: p, devices, store }); return live;
    };
    const c = ctl.createCustomController({ storage, makeLive, ui: { mode: (m) => modes.push(m), layout: (l) => layouts.push(l), notice: (k) => notices.push(k) } });
    return { c, mock, storage, log, lives, seen, notices, modes, layouts, last: () => lives.at(-1) };
  }

  await check('check · build mode opens on /health alone (no code asked); else the offline card says why', live2(ctl, cpy)(async ({ eq, ok }) => {
    // mount.js: build mode opens once liveHere(/health, 'custom'); else the offline card with whyOff's text
    const healthOf = async (mock) => lapi.createLiveApi({ base: 'http://mock', fetch: mock.fetch }).health();
    const up = mk.createMockLive({ scenes: ['home', 'custom'] }), h = await healthOf(up);
    eq(lv.liveHere(h, 'custom'), true, 'custom is live there');
    eq(up.calls.map((c) => `${c.method} ${c.path}`), ['GET health'], 'nothing is asked but /health');
    for (const [opts, why] of [[{ scenes: ['custom'], liveEnabled: false }, lv.LIVE_COPY.backendOff], [{ scenes: ['home'] }, lv.LIVE_COPY.sceneOff], [{ mode: 'down' }, lv.LIVE_COPY.backendDown('http://localhost:5080')]]) {
      const hh = await healthOf(mk.createMockLive(opts));
      eq([lv.liveHere(hh, 'custom'), lv.whyOff(hh, 'custom', 'http://localhost:5080')], [false, why], JSON.stringify(opts));
    }
    eq(lv.liveHere(null, 'custom'), false, 'no API base: no /health, the offline card');
    const { readFileSync } = await import('node:fs'), mount = readFileSync(new URL('../js/custom/mount.js', import.meta.url), 'utf8');
    ok(/liveHere\(h, 'custom'\)/.test(mount) && /controller\.ready\(\)/.test(mount) && !/passGate|gate\.js|codeStore|getCode/.test(mount), 'mount.js: /health, then controller.ready(); no gate, no code store');
    ok(/<div class="stage custom" data-mode="check">/.test(mount), 'the stage starts in check mode');
    // the controller: check → build on ready(), and only from check
    const t = rig(); eq(t.c.mode, 'check', 'starts in check'); t.c.ready(); eq([t.c.mode, t.modes], ['build', ['build']], 'ready() opens build mode');
    t.c.ready(); eq(t.modes, ['build'], 'ready() again does nothing');
    eq(t.storage.keys(), [], 'nothing stored before a device is added');
  }));

  await check('controller · done posts the device list', live2(ctl, cpy)(async ({ eq }) => {
    const t = rig(); t.c.ready(); eq(t.c.mode, 'build', 'ready');
    t.c.add('floor_lamp'); t.c.add('soil_sensor');
    eq(t.layouts.length, 2, 'ui.layout per change');
    eq(JSON.parse(t.storage.getItem('ncb.customRoom')).devices.map((d) => d.id), ['floor_lamp', 'soil_sensor'], 'saved');
    await t.c.done();
    eq(postsTo(t.mock, /^sessions$/).map((c) => c.body), [{ scene: 'custom', devices: [{ type: 'floor_lamp', id: 'floor_lamp' }, { type: 'soil_sensor', id: 'soil_sensor' }] }], 'POST sessions body');
    eq([t.c.mode, t.c.live.phase, t.c.live === t.last().live], ['run', 'idle', true], 'run, idle');
    t.c.teardown();
  }));

  await check('controller · moving keeps the session', live2(ctl, cpy)(async ({ eq }) => {
    const t = rig(); t.c.ready(); t.c.add('floor_lamp'); await t.c.done();
    const first = t.c.live; eq(t.c.toBuild(), true, 'toBuild'); eq(t.c.mode, 'build');
    t.c.move('floor_lamp', { x: 1, z: 1 }); t.c.rotate('floor_lamp'); t.c.moveHub({ x: 0.5, z: -1 });
    eq(t.c.changedSinceRun, false, 'moving is not a device change'); eq(t.notices, [], 'no notice');
    await t.c.done();
    eq(postsTo(t.mock, /^sessions$/).length, 1, 'no new POST sessions'); eq([t.c.live === first, t.c.mode], [true, 'run'], 'same live, run');
    t.c.teardown();
  }));

  await check('controller · moving and turning in run mode keeps the session and saves the layout', live2(ctl, cpy)(async ({ eq, ok }) => {
    const t = rig(); t.c.ready(); t.c.add('floor_lamp'); await t.c.done();
    const first = t.c.live; eq(t.c.mode, 'run', 'run');
    t.c.move('floor_lamp', { x: 1.2, z: 0.8 }); t.c.rotate('floor_lamp'); t.c.moveHub({ x: 0.5, z: -1 });
    const saved = JSON.parse(t.storage.getItem('ncb.customRoom')), d = saved.devices.find((x) => x.id === 'floor_lamp');
    eq([d.x, d.z, saved.hub.x, saved.hub.z], [1.2, 0.8, 0.5, -1], 'saved as moved'); ok(d.rot !== 0, 'saved as turned');
    eq([t.c.mode, t.c.live === first, t.c.live.active, t.c.changedSinceRun, t.notices], ['run', true, true, false, []], 'still run, same live, no notice');
    eq(postsTo(t.mock, /^sessions$/).length, 1, 'no new POST sessions');
    eq(t.mock.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/set')).length, 0, 'a move sends nothing to the server');
    t.c.teardown();
  }));

  await check('run mode · drag and Rotate work in the room; Remove stays in build mode; a drop measures the scene again', async ({ eq, ok }) => {
    const { readFileSync } = await import('node:fs'), src = (f) => readFileSync(new URL(`../js/custom/${f}`, import.meta.url), 'utf8');
    const place = src('placement.js'), mount = src('mount.js'), cp = await import('../js/custom/copy.js');
    ok(place.includes("enabled = () => controller.mode === 'build' || controller.mode === 'run'"), 'placement is on in build and run mode');
    ok(place.includes("removable = () => controller.mode === 'build'") && place.includes('selection(controller.layout, id, { remove: removable() })'), 'Remove only in build mode');
    ok(mount.includes('room3d.slotHints([]); lastMeasure = lastShot = 0;') && mount.includes('placement?.dragging ||'), 'mount.js: no measuring mid-drag, at once after the drop');
    ok(mount.includes("if (controller?.mode === 'run') placement?.select(id)"), 'a card pick in run mode selects the device (its Rotate)');
    eq(typeof cp.CUSTOM_COPY.runHint, 'string', 'a run-mode hint');
    const pl2 = await import('../js/custom/placement.js'), lay2 = await import('../js/custom/layout.js');
    let L = lay2.emptyLayout(); L = lay2.addDevice(L, 'kit_stepper').layout;
    eq(pl2.selection(L, 'kit_stepper', { remove: false }), { id: 'kit_stepper', name: pl2.selection(L, 'kit_stepper').name, rotate: true, remove: false }, 'run-mode selection: Rotate, no Remove');
  });

  await check('controller · a device change closes the old live before the new session', live2(ctl, cpy)(async ({ eq, ok }) => {
    const t = rig(); t.c.ready(); t.c.add('floor_lamp'); await t.c.done();
    for (let i = 0; i < 6; i++) {
      const old = t.c.live, oldSid = old.sessionId;
      await waitFor(() => t.mock.openStreams(oldSid) === 1, 'the stream to open');
      eq(t.c.toBuild(), true); t.c.add(i % 2 ? 'soil_sensor' : 'blinds'); // never the same room as the last run
      eq(t.c.changedSinceRun, true, `changedSinceRun before done (round ${i})`);
      const n = postsTo(t.mock, /^sessions$/).length;
      await t.c.done();
      eq(postsTo(t.mock, /^sessions$/).length, n + 1, 'one new session');
      ok(t.c.live !== old && t.c.live.phase === 'idle', 'a new live in idle');
      eq(t.mock.openStreams(oldSid), 0, 'the old stream is closed');
      eq(t.seen.at(-1).every((c) => c === 0), true, 'no earlier stream was open when the new session was asked for');
      t.c.remove(t.c.layout.devices.at(-1).id);
    }
    ok(!t.log.some((e) => e[0] === 'view' && e[1] === 'offline'), 'no card on the way');
    t.c.teardown();
  }));

  await check('controller · Build is refused while an action plays', live2(ctl, cpy)(async ({ eq }) => {
    const t = rig({ mock: mk.createMockLive({ scenes: ['home', 'custom'], actionMs: 1000 }) }); t.c.ready(); t.c.add('floor_lamp'); await t.c.done();
    eq(t.log.filter((e) => e[0] === 'ui' && e[1] === 'devices').at(-1)?.[2]?.map((d) => [d.id, d.actions.map((a) => [a.verb, a.name])]), [['floor_lamp', [['set', 'set_floor_lamp']]]], 'the room\'s catalog actions');
    const run = t.c.live.run('floor_lamp', 'set', { brightness: 40 });
    eq(t.c.canBuild, false, 'cannot build while it plays');
    eq([t.c.toBuild(), t.c.mode, t.notices.at(-1)], [false, 'run', 'buildBusy'], 'refused with the notice');
    await run;
    eq(postsTo(t.mock, /\/actions\//).map((c) => [c.path.replace(/^sessions\/[^/]+\//, ''), c.body]), [['devices/floor_lamp/actions/set', { brightness: 40 }]], 'the catalog verb, with its args');
    eq(t.mock.session(t.c.live.sessionId).state.floor_lamp.brightness, 0.4, 'the mock ran the catalog effect (arg × scale)');
    eq([t.c.canBuild, t.c.toBuild(), t.c.mode], [true, true, 'build'], 'allowed once it answered');
    t.c.teardown();
  }));

  await check('controller · the offline card at Done building (the server went off) still lets the visitor build', live2(ctl, cpy)(async ({ eq }) => {
    const t = rig(); t.c.ready(); t.c.add('floor_lamp'); await t.c.done();
    t.c.toBuild(); t.c.add('soil_sensor'); t.mock.set({ liveEnabled: false }); await t.c.done();
    const live = t.c.live; eq(live.phase, 'offline', 'the offline card is up'); eq(t.last().parts.h.lastOffline?.spec, { text: lv.LIVE_COPY.backendOff }, 'saying why');
    eq([t.c.canBuild, t.c.toBuild(), t.c.mode], [true, true, 'build'], 'back to building');
    t.c.move('soil_sensor', { x: 1, z: 1 }); await t.c.done();
    eq([t.c.mode, t.c.live === live, postsTo(t.mock, /^sessions$/).length], ['run', true, 1], 'the same live, still at its card');
    t.c.teardown();
  }));

  await check('controller · full and empty', live2(ctl, cpy)(async ({ eq, ok }) => {
    const t = rig(); t.c.ready();
    await t.c.done(); eq([postsTo(t.mock, /^sessions$/).length, t.c.mode, t.c.live], [0, 'build', null], 'done with no devices does nothing');
    for (let i = 0; i < 20; i++) ok(t.c.add('floor_lamp'), `add ${i}`);
    eq(t.notices, [], 'no notice yet'); eq(t.c.add('floor_lamp'), null, '21st add'); eq(t.notices, ['full'], 'full notice');
    eq(t.c.layout.devices.length, 20, 'still 20');
    t.c.clear(); eq(t.c.layout.devices.length, 0, 'cleared'); await t.c.done(); eq(postsTo(t.mock, /^sessions$/).length, 0, 'still no POST');
  }));

  await check('controller · says a change restarts the conversation once', live2(ctl, cpy)(async ({ eq }) => {
    const t = rig(); t.c.ready(); t.c.add('floor_lamp'); await t.c.done(); t.c.toBuild();
    t.c.add('blinds'); t.c.add('soil_sensor'); t.c.remove('blinds'); eq(t.notices, ['changed'], 'one changed notice');
    eq(t.c.layout.hub.x, 0, 'the hub stays'); t.c.teardown();
  }));

  await check('controller · removing a session device and adding it back starts a new session; a device added and taken out again does not', live2(ctl, cpy)(async ({ eq }) => {
    const t = rig(); t.c.ready(); t.c.add('floor_lamp'); t.c.add('soil_sensor'); await t.c.done();
    const first = t.c.live; t.c.toBuild();
    t.c.add('blinds'); t.c.remove('blinds'); eq(t.c.changedSinceRun, false, 'added and taken out: no change');
    await t.c.done(); eq([t.c.live === first, postsTo(t.mock, /^sessions$/).length], [true, 1], 'same session');
    t.c.toBuild(); t.c.remove('soil_sensor'); t.c.add('soil_sensor');
    eq([t.c.layout.devices.map((d) => d.id), t.c.changedSinceRun], [['floor_lamp', 'soil_sensor'], true], 'the same list, but a change');
    await t.c.done(); eq([t.c.live !== first, postsTo(t.mock, /^sessions$/).length], [true, 2], 'a new session');
    const second = t.c.live; t.c.toBuild(); t.c.clear(); t.c.add('floor_lamp'); t.c.add('soil_sensor');
    await t.c.done(); eq([t.c.live !== second, postsTo(t.mock, /^sessions$/).length], [true, 3], 'clear and the same devices again: a new session');
    t.c.teardown();
  }));

  await check('controller · Build waits for a clock advance', live2(ctl, cpy)(async ({ eq }) => {
    const t = rig(); t.c.ready(); t.c.add('floor_lamp'); await t.c.done();
    const a = t.c.live.advance(1);
    eq([t.c.live.advancing, t.c.canBuild, t.c.toBuild(), t.c.mode], [true, false, false, 'run'], 'refused mid-advance');
    await a; eq([t.c.live.advancing, t.c.canBuild], [false, true], 'allowed once it ends');
    t.c.teardown();
  }));

  // ---- Task 8: placement's pure helpers (the QA page test/custom-build.html runs them in a browser too) ----
  const pl = await import('../js/custom/placement.js').catch((e) => ({ err: e }));
  await check('placement · rays, grab offsets and the selection bar', need(pl)(({ eq, ok }) => {
    const { hitOn, grabOffset, dragTo, isTap, selection } = pl;
    const v = (x, y, z) => ({ x, y, z }), cam = v(7, 4.2, 6.2);
    const toward = (p) => { const d = v(p.x - cam.x, p.y - cam.y, p.z - cam.z), l = Math.hypot(d.x, d.y, d.z); return v(d.x / l, d.y / l, d.z / l); };
    const r = (p) => p && Object.fromEntries(Object.entries(p).map(([k, x]) => [k, typeof x === 'number' ? Math.round(x * 1e6) / 1e6 : x]));
    eq(r(hitOn('floor', cam, toward(v(1.5, 0, -0.5)))), { x: 1.5, z: -0.5 }, 'floor');
    eq(r(hitOn('ceiling', cam, toward(v(-1, 2.8, 1)))), { x: -1, z: 1 }, 'ceiling');
    eq(r(hitOn('wall', cam, toward(v(0.5, 1.4, -3)))), { x: 0.5, z: -3, wall: 'back' }, 'back wall');
    eq(r(hitOn('wall', cam, toward(v(-4, 1.4, 1)))), { x: -4, z: 1, wall: 'left' }, 'left wall');
    eq(r(hitOn('wall', cam, toward(v(-1, 0, 1)))), { x: -1, z: 1, wall: 'left' }, 'over the floor: the nearer wall');
    eq(hitOn('floor', cam, v(0, 1, 0)), null, 'the sky');
    eq(r(hitOn('floor', cam, toward(v(-3.7, 1.65, -2.7)), 1.65)), { x: -3.7, z: -2.7 }, 'the plane at the grab height');
    eq(r(dragTo('floor', { x: 2.2, z: 0.2 }, grabOffset('floor', { x: 1, z: 1, rot: 0 }, { x: 1.2, z: 0.7 }))), { x: 2, z: 0.5 }, 'floor offset kept');
    const gw = grabOffset('wall', { x: -1, z: -3, rot: 0 }, { x: -0.8, z: -3, wall: 'back' });
    eq(r(dragTo('wall', { x: 0.2, z: -3, wall: 'back' }, gw)), { x: 0, z: -3 }, 'along the wall');
    eq(dragTo('wall', { x: -4, z: 1, wall: 'left' }, gw), { x: -4, z: 1 }, 'round the corner');
    ok(isTap({ x: 0, y: 0 }, { x: 4, y: 4 }) && !isTap({ x: 0, y: 0 }, { x: 7, y: 0 }), 'tap slop');
    let L = lay.emptyLayout(); for (const t of ['floor_lamp', 'blinds']) L = lay.addDevice(L, t).layout;
    eq([selection(L, 'hub'), selection(L, 'floor_lamp'), selection(L, 'blinds'), selection(L, 'x')], [
      { id: 'hub', name: 'NeuCharBox', rotate: false, remove: false }, { id: 'floor_lamp', name: 'Floor lamp', rotate: true, remove: true },
      { id: 'blinds', name: 'Blinds', rotate: false, remove: true }, null], 'selection');
  }));

  // ---- Task 10: inventory pictures (the QA page test/custom-build.html renders them in a browser) ----
  await check('thumbs · null without WebGL', async ({ eq, ok }) => {
    const th = await import('../js/custom/thumbs.js'), { THREE, parts } = await env();
    const t = th.createThumbs({ THREE, parts });
    eq(await t.get('floor_lamp'), null, 'no document: null'); eq(await t.get('nope'), null, 'unknown type: null');
    t.dispose(); eq(await t.get('blinds'), null, 'still null after dispose');
    const fake = th.createThumbs({ THREE, parts, makeCanvas: () => ({ addEventListener() {}, width: 1, height: 1 }) });
    let threw = false; const r = await fake.get('floor_lamp').catch(() => { threw = true; }); ok(!threw && r === null, 'a canvas with no WebGL context: null, no throw');
    eq(await fake.get('blinds'), null, 'and it stays null'); fake.dispose();
  });

  await check('copy · CUSTOM_COPY passes the guardrails', live2(cpy)(({ eq, ok }) => {
    const C = cpy.CUSTOM_COPY, hits = [];
    for (const [k, v] of Object.entries(C)) for (const text of typeof v === 'function' ? [v(0), v(1), v(20)] : [v]) { ok(typeof text === 'string' && text, `${k} is a string`); hits.push(...guardHits(text).map((g) => `${k}: ${g}`)); }
    eq(hits, [], 'guard hits'); eq([C.cardTitle, C.done, C.count(3), C.clearConfirm(5)], ['Build your own', 'Done building →', '3 / 20 devices', 'Clear all 5 devices?'], 'spot values');
  }));

  await check('live hooks · createSession without extra posts { scene } only; the mock builds a custom room', live2()(async ({ eq }) => {
    const mock = mk.createMockLive(), api = lapi.createLiveApi({ base: 'http://mock', fetch: mock.fetch });
    await api.createSession('home'); eq(mock.calls.at(-1).body, { scene: 'home' }, 'plain body');
    const m2 = mk.createMockLive({ scenes: ['custom'] }), a2 = lapi.createLiveApi({ base: 'http://mock', fetch: m2.fetch });
    const r = await a2.createSession('custom', { devices: [{ type: 'floor_lamp', id: 'floor_lamp' }] });
    eq(Object.keys(r.state).sort(), ['env', 'floor_lamp'], 'custom state'); eq(r.state.floor_lamp, { brightness: 0, status: 'online' }, 'initial + online');
    for (const bad of [[], [{ type: 'floor_lamp', id: 'floor_lamp_1' }], [{ type: 'nope', id: 'nope' }], [{ type: 'floor_lamp', id: 'floor_lamp' }, { type: 'floor_lamp', id: 'floor_lamp' }]]) {
      try { await a2.createSession('custom', { devices: bad }); eq('no error', 'bad_room'); } catch (e) { eq([e.status, e.kind], [400, 'bad_room'], 'bad room'); }
    }
  }));

  // ---- Task 9: run mode: the ui createLive gets, and the per-session reset (js/custom/liveui.js) ----
  const lu = await import('../js/custom/liveui.js').catch((e) => ({ err: e }));
  const runMods = (fn) => live2(lu)(fn);
  // A DOM-free stand-in for the card: createElement gives a node whose innerHTML is parsed for its buttons and links.
  const fakeDoc = () => ({ createElement: () => { const n = { className: '', _h: '', mounted: false, parts: {}, querySelector(sel) { return this.parts[sel] ?? null; }, get innerHTML() { return this._h; },
    set innerHTML(h) { this._h = h; this.parts = { button: { onclick: null, disabled: false } }; } }; return n; } });

  await check('run · liveUiFor: the card, the baseline and the no-op beats', runMods(({ eq, ok }) => {
    const ref = { current: { env: { hour: 16.5 } } }, mounted = [], calls = [], statusEl = { textContent: '', classList: { toggle: (k, v) => calls.push(['bad', k, v]) } };
    let toB = 0, torn = false, tracked = [];
    const ui = lu.liveUiFor({ statusEl, getPanel: () => ({ track: (on) => tracked.push(on), rewind: () => tracked.push('rewind') }), room3d: { reset: () => calls.push('reset') }, R: { clearMarkers: () => calls.push('clear') },
      baselineRef: ref, onBackToBuilding: () => { toB++; return true; }, chat: { mount: (n) => mounted.push(n) }, alive: () => !torn, doc: fakeDoc() });
    eq(ui.baseline(), ref.current, 'baseline is the ref'); eq(ui.beats('x'), undefined, 'beats is a no-op');
    ui.status('hi', true); eq([statusEl.textContent, calls[0]], ['hi', ['bad', 'bad', true]], 'status'); ui.track(true); ui.rewind(); eq(tracked, [true, 'rewind'], 'track and rewind go to the panel');
    ui.resetRoom(); eq(calls.slice(1), ['reset', 'clear'], 'resetRoom clears the room and the markers');
    eq(ui.alive(), true); torn = true; eq(ui.alive(), false, 'alive follows the page');
    ui.offerGuided('x'); eq(mounted.length, 1, 'one card');
    const h = mounted[0].innerHTML; ok(h.includes(cpy.CUSTOM_COPY.toBuilding) && h.includes(cpy.CUSTOM_COPY.otherScenes) && /<a [^>]*href="#"/.test(h), 'both buttons, the link to #');
    mounted[0].parts.button.onclick(); eq([toB, mounted[0].parts.button.disabled], [1, true], 'Back to building runs and disables the button');
  }));

  await check('run · liveUiFor wires editing and the clock as main.js does', runMods(({ eq, ok }) => {
    const calls = [], classes = new Set(), edits = [], text = { textContent: '' };
    const statusEl = { textContent: '', classList: { toggle: (k, v) => calls.push(['bad', !!v]) } };
    let onEdit = null;
    const panel = { editable: (on, o) => { calls.push(['editable', on]); onEdit = o?.onEdit ?? null; }, track() {}, rewind() {} };
    const ui = lu.liveUiFor({ statusEl, statusTextEl: text, getPanel: () => panel, room3d: { reset() {} }, R: { clearMarkers() {} }, baselineRef: { current: null },
      onBackToBuilding: () => true, chat: { mount() {} }, alive: () => true, doc: fakeDoc(),
      editRoot: { classList: { toggle: (k, v) => (v ? classes.add(k) : classes.delete(k)) } },
      clockCtl: { active: (on) => calls.push(['clock active', on]), render: (c) => calls.push(['clock render', c]) },
      getLive: () => ({ edit: (p, v) => edits.push([p, v]) }) });
    ok(typeof ui.editing === 'function' && typeof ui.clock === 'function', 'the ui has editing and clock');
    ui.editing(true);
    eq(calls.splice(0), [['editable', true], ['clock active', true]], 'editing on: the panel takes edits, the clock control shows');
    ok(classes.has('live-edit'), 'the page is marked live-edit (the phone layout makes room for the controls)');
    onEdit?.('soil_sensor.moisture', 25); eq(edits, [['soil_sensor.moisture', 25]], 'a card edit goes to the current live');
    const c = { label: 'Fri 16:30', enabled: true, reason: null };
    ui.clock(c); eq(calls.splice(0), [['clock render', c]], 'the clock control renders the controller\'s clock');
    ui.status('Fri 16:30'); eq(text.textContent, '', 'a status line that is only the clock\'s label is dropped while the clock shows');
    ui.status('Live · 2 devices', true); eq([text.textContent, calls.splice(0)], ['Live · 2 devices', [['bad', true]]], 'other status text shows, in the text span');
    eq(statusEl.textContent, '', 'the row keeps its children (the clock control)');
    ui.editing(false);
    eq(calls.splice(0), [['editable', false], ['clock active', false]], 'editing off: display-only cards, no clock control');
    ok(!classes.has('live-edit'), 'live-edit off');
    ui.status('Fri 16:30'); eq(text.textContent, 'Fri 16:30', 'with the clock control hidden, the label shows again');
    // the live tools: shown with editing; devices, controls, results, faults and log lines go to them; off, the card slots go
    const tcalls = [], tools = Object.fromEntries(['show', 'devices', 'controls', 'result', 'faults', 'log'].map((m) => [m, (...a) => tcalls.push([m, ...a])]));
    const slotsGone = []; const panel2 = { ...panel, clearSlots: () => slotsGone.push(true) };
    const ui2 = lu.liveUiFor({ statusEl, statusTextEl: text, getPanel: () => panel2, room3d: { reset() {} }, R: { clearMarkers() {} }, baselineRef: { current: null },
      onBackToBuilding: () => true, chat: { mount() {} }, alive: () => true, doc: fakeDoc(), tools });
    ui2.editing(true); ui2.devices([1]); ui2.controls({ enabled: true }); ui2.actionResult('a', 'b', { ok: true }); ui2.faults([]); ui2.log({ text: 'x' }); ui2.editing(false);
    eq(tcalls, [['show', true], ['devices', [1]], ['controls', { enabled: true }], ['result', 'a', 'b', { ok: true }], ['faults', []], ['log', { text: 'x' }], ['show', false]], 'the tools hooks');
    eq(slotsGone, [true], 'editing off clears the card slots');
  }));

  await check('run · a custom room\'s hand edits post set on catalog paths, and the mock checks them against the catalog', live2(ctl)(async ({ eq, ok }) => {
    const t = rig(); t.c.ready(); t.c.add('soil_sensor'); t.c.add('water_pump'); await t.c.done();
    const L = t.last(); await waitFor(() => L.live.phase === 'idle', 'idle');
    await L.live.edit('soil_sensor.moisture', 25);
    eq(L.store.get('soil_sensor.moisture'), 25, 'the store moves at once and stays (the mock took it)');
    eq(postsTo(t.mock, /\/set$/).map((c) => c.body), [{ path: 'soil_sensor.moisture', value: 25 }], 'one set, on the catalog path');
    await L.live.edit('soil_sensor.status', 'fault'); await L.live.edit('soil.moisture', 25); await L.live.edit('water_pump.seconds', 5);
    eq(postsTo(t.mock, /\/set$/).length, 1, 'paths outside the catalog\'s edit post nothing');
    await L.live.edit('water_pump.running', true);
    await waitFor(() => L.store.get('water_pump.running') === true, 'the switch edit');
    eq(L.parts.h.offlineCount, 0, 'no card');
    ok(!t.log.some((x) => x[0] === 'view' && x[1] === 'ncb' && x[2] === lv.LIVE_COPY.editRejected), 'no edit was refused');
    const api = lapi.createLiveApi({ base: 'http://mock', fetch: t.mock.fetch }), sid = L.live.sessionId;
    for (const [path, value] of [['soil_sensor.moisture', 101], ['soil_sensor.status', 'fault'], ['soil.moisture', 25], ['water_pump.running', 1]]) {
      let got = 'no error'; try { await api.set(sid, path, value); } catch (e) { got = [e.status, e.kind]; }
      eq(got, [400, 'bad_value'], `mock: ${path} = ${JSON.stringify(value)}`);
    }
    t.c.teardown();
  }));

  // The stand-in panel reads EVERY device of its scene on each store write, as the real one does (a TypeError on a
  // device the store no longer has: the Task 8 crash).
  function sessionRig() {
    const store = stm.createStore(sc.initialFor(sc.sceneFor(lay.emptyLayout()))), ref = { current: null }, order = [];
    const w = lu.createSessionWiring({ store, baselineRef: ref, replaceEl: () => order.push('el'), clearRoom: () => order.push('room'),
      makePanel: (scene, st) => { const render = (state) => { for (const id of scene.deviceOrder) void state[id].status; }; st.subscribe(render); render(st.state); order.push('panel'); return { scene, render }; } });
    return { store, ref, order, w };
  }
  await check('run · rebuilding resets the room to the new devices\' initials', runMods(({ eq }) => {
    const t = sessionRig(); let L = lay.emptyLayout(); L = lay.addDevice(L, 'floor_lamp').layout;
    t.w.begin(sc.sceneFor(L)); t.store.set('floor_lamp.brightness', 0.4); eq(t.store.state.floor_lamp.brightness, 0.4);
    L = lay.addDevice(L, 'soil_sensor').layout; t.w.begin(sc.sceneFor(L));
    eq([t.store.state.floor_lamp.brightness, t.store.state.soil_sensor.moisture], [0, 34], 'fresh initials');
    eq(t.ref.current, t.store.snapshot(), 'the baseline is the fresh snapshot'); eq(t.order.slice(-3), ['el', 'room', 'panel'], 'the panel is made last');
  }));

  await check('run · done, remove a device, done: a second session, no throw (through the real reset)', live2(ctl, lu)(async ({ eq, ok }) => {
    const t = sessionRig(), mock = mk.createMockLive({ scenes: ['home', 'custom'] });
    const makeLive = (scene, devices) => { t.w.begin(scene); const p = liveParts([]); return lv.createLive({ scene, store: t.store, view: p.view, panel: p.panel, ui: p.ui, base: 'http://mock', fetch: mock.fetch, sessionExtra: () => ({ devices }) }); };
    const c = ctl.createCustomController({ storage: mem(), makeLive, ui: { mode() {}, layout() {}, notice() {} } });
    c.ready(); c.add('floor_lamp'); c.add('soil_sensor'); await c.done();
    c.toBuild(); c.remove('soil_sensor'); await c.done(); // the old panel's render would throw on the dropped soil slice if it were still subscribed
    eq(postsTo(mock, /^sessions$/).length, 2, 'a second POST sessions'); eq(Object.keys(t.store.state).sort(), ['env', 'floor_lamp', 'hub', 'plan'], 'the store holds only the new room');
    eq(c.live.phase, 'idle', 'the new live is idle'); c.teardown();
  }));

  await check('run · remove a device, add it back, done: a new session whose store and panel have it (through dropGone)', live2(ctl, lu)(async ({ eq, ok }) => {
    const t = sessionRig(), mock = mk.createMockLive({ scenes: ['home', 'custom'] });
    const makeLive = (scene, devices) => { t.w.begin(scene); const p = liveParts([]); return lv.createLive({ scene, store: t.store, view: p.view, panel: p.panel, ui: p.ui, base: 'http://mock', fetch: mock.fetch, sessionExtra: () => ({ devices }) }); };
    const c = ctl.createCustomController({ storage: mem(), makeLive, ui: { mode() {}, layout: (l) => lu.dropGone(t.store, l), notice() {} } });
    c.ready(); c.add('floor_lamp'); c.add('soil_sensor'); await c.done();
    c.toBuild(); c.move('floor_lamp', { x: 1, z: 1 });
    ok(t.store.state.plan && t.store.state.soil_sensor, 'a move drops nothing (plan and every device stay)');
    c.remove('soil_sensor'); eq(t.store.state.soil_sensor, undefined, 'the removed device state goes');
    c.add('soil_sensor'); await c.done();
    eq(postsTo(mock, /^sessions$/).length, 2, 'a second POST sessions');
    eq(t.store.state.soil_sensor?.moisture, 34, 'the re-added device starts from the catalog');
    t.store.set('soil_sensor.moisture', 50); eq(t.store.state.soil_sensor.moisture, 50, 'a write to it lands, and the panel renders it');
    c.teardown();
  }));

  await check('run · the mock\'s reset returns a custom room\'s own state', runMods(async ({ eq }) => {
    const mock = mk.createMockLive({ scenes: ['custom'] }), api = lapi.createLiveApi({ base: 'http://mock', fetch: mock.fetch });
    const r = await api.createSession('custom', { devices: [{ type: 'floor_lamp', id: 'floor_lamp' }] });
    const body = await api.reset(r.sessionId); eq(Object.keys(body.state).sort(), ['env', 'floor_lamp'], 'the room, not Home'); eq(body.state.floor_lamp, { brightness: 0, status: 'online' });
  }));

  await check('live copy · a one-device room reads singular; Home reads plural', live2()(({ eq }) => {
    const L = lv.LIVE_COPY;
    eq(L.intro(1), "Live mode is on: this device runs on the live server. Each card has its device's own actions. Change values by hand, move the clock, or plant a fault, and watch the event log.", 'intro 1');
    eq(L.statusIdle(1), 'Live · 1 device', 'status 1');
    eq(L.intro(6), "Live mode is on: these 6 devices run on the live server. Each card has its device's own actions. Change values by hand, move the clock, or plant a fault, and watch the event log.", 'intro 6');
    eq(L.statusIdle(6), 'Live · 6 devices', 'status 6');
    eq([guardHits(L.intro(1)), guardHits(L.statusIdle(1)), guardHits(cpy.CUSTOM_COPY.cardPromise), guardHits(cpy.CUSTOM_COPY.offline)], [[], [], [], []], 'guards');
    eq([cpy.CUSTOM_COPY.cardPromise, cpy.CUSTOM_COPY.cardTag], ['Pick your devices, place them, then run them live.', 'live'], 'the picker card no longer promises an AI');
  }));
}
