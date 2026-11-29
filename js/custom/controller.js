// The custom scene's mode controller: check → build → run. A pure module (no DOM): the page gives it storage, a
// makeLive(scene, devices) that builds a createLive with sessionExtra: () => ({ devices }), and a small ui sink.
// Moving or rotating devices changes nothing on the server; adding or removing starts a fresh live session at Done.
// Removing a device the session has always does, even when the same type is added back: the page drops a removed
// device's state (mount.js), so the old session could no longer show it.
import { addDevice, removeDevice, moveDevice, moveHub, rotateDevice, clearDevices, devicesForSession, sameDevices, loadLayout, saveLayout,
  addProp, moveProp, rotateProp, removeProp, isProp, dropDevice } from './layout.js';
import { PROP_TYPES } from './assembly.js';
import { sceneFor } from './scene.js';
import { DEVICE_UI } from './devices/index.js';

const sizeOf = (t) => DEVICE_UI[t]?.size;

export function createCustomController({ storage, makeLive, ui }) {
  let layout = loadLayout(storage), mode = 'check', live = null, liveLayout = null, dropped = false;

  const changed = () => !!live && (dropped || !sameDevices(layout, liveLayout));
  const inSession = (id) => !!liveLayout?.devices.some((d) => d.id === id);
  const setMode = (m) => { mode = m; ui.mode(m); };
  // A layout change: remember it, show it, and say once that the conversation will restart.
  function commit(next, { devices = false, drops = false } = {}) {
    const was = changed();
    if (drops) dropped = true;
    layout = next; saveLayout(storage, layout); ui.layout(layout);
    if (devices && !was && changed()) ui.notice('changed');
  }
  // Building waits for an action or a clock advance to end; asking /health, or its offline card, is not one (the room stays as built).
  const canBuild = () => !(live && live.active && (live.advancing || live.acting || !['idle', 'off', 'opening', 'offline'].includes(live.phase)));

  return {
    get mode() { return mode; },
    get layout() { return layout; },
    get live() { return live; },
    get canBuild() { return canBuild(); },
    get changedSinceRun() { return changed(); },
    add(type) {
      if (PROP_TYPES[type]) { // the robot car chassis: a prop, not a device (the session doesn't change)
        const r = addProp(layout, type);
        if (r.error === 'full') { ui.notice('full'); return null; }
        if (r.error) return null;
        commit(r.layout); return r.id;
      }
      const r = addDevice(layout, type, DEVICE_UI[type]?.size, sizeOf);
      if (r.error === 'full') { ui.notice('full'); return null; }
      if (r.error) return null;
      commit(r.layout, { devices: true });
      return r.id;
    },
    remove(id) {
      if (isProp(layout, id)) { commit(removeProp(layout, id)); return; }
      if (layout.devices.some((d) => d.id === id)) commit(removeDevice(layout, id), { devices: true, drops: !!live && inSession(id) });
    },
    move(id, pos) {
      if (isProp(layout, id)) { commit(moveProp(layout, id, pos)); return; } // its mounted modules go with it
      const d = layout.devices.find((x) => x.id === id);
      if (d) commit(moveDevice(layout, id, pos, DEVICE_UI[d.type]?.size));
    },
    moveHub(pos) { commit(moveHub(layout, pos)); },
    rotate(id) { commit(isProp(layout, id) ? rotateProp(layout, id) : rotateDevice(layout, id)); },
    // A device let go after a drag: into a robot-car slot near it ('mounted'), or off the car when no slot there takes
    // it ('refused'), else nothing (null). Mounting never changes the session: each module stays its own device.
    drop(id) {
      if (isProp(layout, id)) return null;
      const r = dropDevice(layout, id);
      if (r.result) commit(r.layout);
      return r.result;
    },
    // A ready-made room (presets.js) in place of this one: like Clear and adding each device, in one step.
    preset(next) { commit(next, { devices: true, drops: !!live && layout.devices.some((d) => inSession(d.id)) }); },
    clear() { if (layout.devices.length || layout.props?.length) commit(clearDevices(layout), { devices: true, drops: !!live && layout.devices.some((d) => inSession(d.id)) }); },
    // /health allowed live mode for Build your own (mount.js): build mode opens.
    ready() { if (mode === 'check') setMode('build'); },
    async done() {
      if (!layout.devices.length) return;
      // Only moves and rotations since the last run, or a device added and taken out again: the same conversation stays.
      if (live && live.active && !changed()) { setMode('run'); return; }
      live?.close(); // its stream ends before the new session is made
      const next = makeLive(sceneFor(layout), devicesForSession(layout));
      live = next; liveLayout = layout; dropped = false;
      setMode('run');
      await next.open();
    },
    toBuild() {
      if (!canBuild()) { ui.notice('buildBusy'); return false; }
      setMode('build');
      return true;
    },
    teardown() { live?.close(); live = null; liveLayout = null; dropped = false; },
  };
}
