// The "Build your own" page (#custom): a /health check, then build mode (inventory, drag placement, the selection
// bar), then run mode (the device cards and the live chat). Nothing asks for a code or a sign-up. The modes and the
// layout live in the controller (controller.js); this file is its DOM and 3D side, laid out as main.js's mountScene.
//   mountCustom({ app, gen, isCurrent, setCurrent }) → Promise<void>
//     isCurrent() is false once the visitor has routed elsewhere; setCurrent({ teardown }) hands main.js the teardown.
// Markup: the header (logo, name, Build | Run, Done building →, Scenes, social links) and .stage.custom[data-mode] with
// .room (canvas, hint, #selbar, #notice, #changedNote, #emptyNote) and .side (#inventory, #panel, #ltools, #chat). The mode decides what shows:
//   check  the chat (the offline card, if any)    build  the inventory    run  the device cards, the live tools and the chat
// No header "Go live" button here (the scripted scenes have one, js/engine/liveentry.js): "Done building →" is this
// page's way into live mode.
// Every live session (controller.done with a new device list) gets a fresh store state (initialFor), a fresh panel and
// a cleared chat: a new room is a new conversation. The window.__ncb hooks are for QA in the browser.
import { createStore } from '../engine/store.js';
import { createChat } from '../engine/chat.js';
import { createPanel } from '../engine/panel.js';
import { createLive, liveHere, whyOff } from '../engine/live.js';
import { createLiveView } from '../engine/livechat.js';
import { createLiveApi } from '../engine/liveapi.js';
import { createClockCtl } from '../engine/clockctl.js';
import { createLiveTools, switchAction } from '../engine/livetools.js';
import { socialLinks } from '../engine/social.js';
import { liveApiBase } from '../live-config.js';
import { CUSTOM_COPY as C } from './copy.js';
import { createCustomController } from './controller.js';
import { sceneFor, initialFor, cameraFor } from './scene.js';
import { createRoom3d, ROOM_ASSETS } from './room3d.js';
import { createInventory, tileOrder } from './inventory.js';
import { createThumbs } from './thumbs.js';
import { createPlacement } from './placement.js';
import { liveUiFor, createSessionWiring, dropGone } from './liveui.js';
import { createEnvPanel } from './envpanel.js';
import { measureScene, needsScene } from './measure.js';
import { edgeKitLayout } from './presets.js';
import { DESK, surfaceUnder, clampToDesk, nearestSlot, slotTaken, isProp } from './layout.js';
import { CHASSIS, canMount, mountable } from './assembly.js';
import { chassisModel } from './devices/chassis.js';
import { DEVICE_UI } from './devices/index.js';
import { createKitAudio } from './kitaudio.js';
import { createCamView, VIEW_W, VIEW_H } from './camview.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const ORBIT_HINT = coarse ? 'drag · two fingers to move · pinch · tap a device' : 'drag to orbit · right-drag or WASD to move · scroll to zoom';
const hintFor = (m) => (m === 'build' ? C.hint : m === 'run' ? C.runHint : ORBIT_HINT);
const NOTICE_MS = 4500;
const KIT_MIN_DISTANCE = 0.35; // how close the camera may come once it has flown to an edge-kit bench
export const DESK_VIEW = { up: 1.75, back: 2.65, aspect: 1.0 }; // the desk view: the camera this far above and in front of the desk's middle, m, on a canvas at least `aspect` wide
export const deskViewScale = (aspect) => Math.min(1.6, Math.max(1, DESK_VIEW.aspect / (aspect || DESK_VIEW.aspect)));
const THUMB_IDLE_MS = 60000; // build mode closed this long: the pictures' WebGL context goes (it is built again on return)
// localStorage itself throws in some browsers with site data blocked; the layout store then works in memory only.
const safeStorage = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };

export async function mountCustom({ app, isCurrent, setCurrent }) {
  if (!isCurrent()) return; // this module arrived after the visitor routed elsewhere: their page stays as it is
  app.classList.remove('picker-mode', 'failed', 'live-edit');
  app.innerHTML = `
    <header class="top custom-top"><a class="logo" href="#" aria-label="All scenes"></a><a class="brand" href="#" style="text-decoration:none">NeuCharBox</a><div class="scene-name">${esc(C.cardTitle)}</div>
      <div class="modebar"><div class="seg" role="group" aria-label="Mode"><button type="button" data-mode="build" aria-pressed="false" disabled>${esc(C.build)}</button><button type="button" data-mode="run" aria-pressed="false" disabled>${esc(C.run)}</button></div><button class="btn small primary done" type="button" disabled>${esc(C.done)}</button></div>
      <div class="spacer"></div><a class="btn small secondary" href="#"><span class="back" aria-hidden="true">‹ </span>Scenes</a><nav class="social" aria-label="Follow NeuCharBox"><span class="social-label">Follow</span>${socialLinks()}</nav></header>
    <div class="stage custom" data-mode="check">
      <div class="room"><canvas id="room"></canvas><div class="hint" id="hint">${esc(ORBIT_HINT)}</div><div class="viewbtns"><button class="reset" id="resetView" type="button" title="Reset view">⟲ view</button><button class="reset" id="deskView" type="button" title="${esc(C.deskTitle)}">${esc(C.deskBtn)}</button><button class="reset" id="fxToggle" type="button" title="${esc(C.fxTitle)}" aria-pressed="true">${esc(C.fxBtn)}</button></div><div class="selbar" id="selbar" role="toolbar" aria-label="Selected device" hidden></div><div class="notice" id="notice" role="status" hidden></div><p class="empty-note" id="emptyNote" hidden></p><p class="changed-note" id="changedNote" role="status" hidden>${esc(C.changed)}</p></div>
      <div class="status" id="status" hidden><span class="stext" id="statusText" role="status"></span><span class="clockctl" id="clockctl" hidden></span></div>
      <div class="side">
        <div class="inventory" id="inventory" hidden></div>
        <div class="panel" id="panel" hidden></div>
        <div class="ltools" id="ltools" hidden></div>
        <div class="chat" id="chat"></div>
      </div>
    </div>`;
  const $ = (id) => document.getElementById(id);
  const stage = app.querySelector('.stage.custom'), statusEl = $('status'), statusTextEl = $('statusText'), hintEl = $('hint'), noticeEl = $('notice'), changedEl = $('changedNote'), chatEl = $('chat'), invEl = $('inventory');
  let panelEl = $('panel');
  const buildBtn = app.querySelector('.seg [data-mode="build"]'), runBtn = app.querySelector('.seg [data-mode="run"]'), doneBtn = app.querySelector('.top .done');

  const [{ createRenderer }, partsMod] = await Promise.all([import('../engine/renderer.js'), import('../engine/parts.js')]);
  if (!isCurrent()) return; // the visitor navigated away while the 3D code was loading

  const storage = safeStorage(), base = liveApiBase();
  const qp = new URLSearchParams(location.search).get('q'); // ?q=high|low locks the render tier (QA screenshots)
  const R = createRenderer($('room'), { camera: cameraFor(innerWidth, innerHeight), ...(qp === 'high' || qp === 'low' ? { quality: qp, lockQuality: true } : {}) });
  let controller = null, placement = null, inventory = null, scene = null, hooks = null, wiring = null, thumbs = null, thumbTimer = 0, tools = null, audio = null;
  const thumbsDone = new Set();
  const baselineRef = { current: null };
  let noticeTimer = 0, doneBusy = false, shownCanBuild = null, torn = false, lastMeasure = 0, lastShot = 0, toolsAt = 0;
  const teardown = () => {
    if (torn) return; torn = true;
    clearTimeout(noticeTimer); clearTimeout(thumbTimer);
    thumbs?.dispose(); R.renderer.domElement.parentElement?.__ncbFullscreen?.dispose(); // leave full screen (or the in-frame maximise) with the scene (fullscreen.js)
    controller?.teardown(); placement?.dispose(); inventory?.dispose();
    wiring?.dispose(); tools?.dispose(); audio?.dispose();
    R.dispose();
    app.classList.remove('live-edit');
    if (window.__ncb === hooks) window.__ncb = null;
  };
  setCurrent({ scene: null, teardown });
  try {
    const M = partsMod.materials(), P = partsMod.parts(R.scene, M);
    // The room's real floor, walls and window view (js/engine/assets.js); a failed download leaves the primitive room.
    let assets = null;
    try { assets = await (await import('../engine/assets.js')).loadAssets(ROOM_ASSETS); } catch (e) { console.warn('[ncb] assets not loaded, using the primitive room', e); }
    if (!isCurrent() || torn) return;
    const room3d = createRoom3d({ R, P, M, THREE: R.THREE, assets });
    const chat = createChat(chatEl, { onPromptText: () => {} }); // live mode's input bar is a disabled placeholder: nothing is sent
    const chatLog = chatEl.querySelector('.chat-log');

    const say = (text) => {
      if (!text) return;
      noticeEl.textContent = text; noticeEl.hidden = false;
      clearTimeout(noticeTimer); noticeTimer = setTimeout(() => { noticeEl.hidden = true; }, NOTICE_MS);
    };
    const toScenes = () => { if (isCurrent()) location.hash = ''; };
    const ping = (id) => {
      const n = id === 'hub' ? 'NeuCharBox' : scene?.devices[id]?.name; if (!n) return;
      room3d.focus(id); R.ping(id, n, { hold: 1200 });
      if (controller?.mode === 'run') placement?.select(id); // its Rotate, as a tap in the room gives
      closeUp(id);
    };
    // An edge-kit module is a few centimetres on a bench: from across the room its display or LED is a dot. Picking one
    // (in the room or on its card) flies the camera to a close view of its bench, from the front; ⟲ view goes back.
    let fly = null, deskMode = false;
    function closeUp(id) {
      const d = controller?.layout.devices.find((x) => x.id === id), o = d && room3d.objectFor(id);
      if (!o || !d.type.startsWith('kit_')) return;
      const T = R.THREE, a = (d.rot * Math.PI) / 180;
      // the middle of what shows of it (on its bench, on the desk or in its slot on the car)
      const b = new T.Box3(), mb = new T.Box3(); o.updateMatrixWorld(true);
      o.traverse((m) => { if (!m.isMesh || m.userData.proxy) return; for (let p = m; p; p = p.parent) if (!p.visible) return; if (!m.geometry.boundingBox) m.geometry.computeBoundingBox(); b.union(mb.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld)); });
      const target = b.isEmpty() ? new T.Vector3(d.x, o.position.y + 0.66, d.z) : b.getCenter(new T.Vector3());
      const pos = target.clone().add(new T.Vector3(0.1, 0.32, 0.55).applyAxisAngle(new T.Vector3(0, 1, 0), a));
      fly = { t0: performance.now(), from: [R.camera.position.clone(), R.controls.target.clone()], to: [pos, target] };
      R.controls.autoRotate = false; R.controls.minDistance = KIT_MIN_DISTANCE; // the room's own minimum (2 m) would stop it short
    }
    // Desk view: the workbench (layout.js DESK) from the front and above, close enough to work with its modules. The
    // default after loading the edge-kit preset, and on opening a room with devices on the desk; ⟲ view goes back.
    function deskView() {
      const T = R.THREE, target = new T.Vector3(DESK.x, DESK.top + 0.05, DESK.z + 0.15);
      const k = deskViewScale(R.camera.aspect); // a narrow canvas backs off, so the whole 3.2 m desk stays in view
      const pos = target.clone().add(new T.Vector3(0, DESK_VIEW.up * k, DESK_VIEW.back * k));
      fly = { t0: performance.now(), from: [R.camera.position.clone(), R.controls.target.clone()], to: [pos, target] };
      R.controls.autoRotate = false; R.controls.minDistance = KIT_MIN_DISTANCE; deskMode = true;
    }
    function flyTick(now) {
      if (!fly) return;
      const k = Math.min(1, (now - fly.t0) / 700), e = k * k * (3 - 2 * k);
      R.camera.position.lerpVectors(fly.from[0], fly.to[0], e); R.controls.target.lerpVectors(fly.from[1], fly.to[1], e); R.controls.update();
      if (k >= 1) fly = null;
    }

    // The header's Build | Run and Done building →. Done (and Run, which is Done with the room unchanged) stays off while
    // a done() is in flight, so a double click can't open two sessions.
    function updateBar() {
      if (!controller) return;
      const m = controller.mode, has = controller.layout.devices.length > 0, busy = m === 'run' && !controller.canBuild;
      buildBtn.setAttribute('aria-pressed', String(m === 'build')); runBtn.setAttribute('aria-pressed', String(m === 'run'));
      changedEl.hidden = !(m === 'build' && !!controller.live); // the persistent note: while a live session exists, a device change restarts the conversation at Done building
      buildBtn.disabled = m === 'check' || busy; buildBtn.title = busy ? C.buildBusy : '';
      runBtn.disabled = m !== 'build' || doneBusy || !has || !controller.live;
      doneBtn.hidden = m === 'run'; doneBtn.disabled = m !== 'build' || doneBusy || !has;
      shownCanBuild = controller.canBuild;
    }
    async function finish() {
      if (doneBusy || !controller || controller.mode !== 'build' || !controller.layout.devices.length) return;
      doneBusy = true; updateBar();
      try { await controller.done(); } catch (e) { console.error(e); } finally { doneBusy = false; if (isCurrent()) updateBar(); }
    }
    doneBtn.onclick = finish;
    runBtn.onclick = finish;
    buildBtn.onclick = () => { if (controller?.mode === 'run') controller.toBuild(); };

    // Each tile's icon gives way to a picture of the device's model (thumbs.js), type by type as they are drawn; where
    // WebGL is missing the icons stay. Entering build mode again asks only for the types still without one.
    function fillThumbs() {
      clearTimeout(thumbTimer); thumbTimer = 0;
      if (!inventory) return;
      thumbs ||= createThumbs({ THREE: R.THREE, parts: partsMod, makeModel: (type, ctx) => (type === CHASSIS.type ? chassisModel(ctx) : DEVICE_UI[type].model(ctx)) });
      for (const t of [...tileOrder(), CHASSIS]) {
        if (thumbsDone.has(t.type)) continue;
        thumbs.get(t.type).then((url) => { if (url && !torn) { thumbsDone.add(t.type); inventory.setThumb(t.type, url); } });
      }
    }

    function showMode(m) {
      stage.dataset.mode = m;
      invEl.hidden = m !== 'build'; panelEl.hidden = m !== 'run'; chatEl.hidden = m === 'build'; statusEl.hidden = m !== 'run';
      hintEl.textContent = hintFor(m);
      placement?.clear(); // a build-mode selection would bring its Remove into run mode
      // build: the phone sheet starts folded, so the room shows; leaving it arms the timer that frees the thumbnails' WebGL context
      if (m === 'build') { inventory?.open(false); inventory?.refresh(); fillThumbs(); } else if (thumbs && !thumbTimer) thumbTimer = setTimeout(() => { thumbTimer = 0; thumbs.dispose(); }, THUMB_IDLE_MS);
      updateBar();
    }

    let liveUi = null;
    // A live session for this room (controller.done with a new device list).
    function makeLive(sc, devices) {
      liveUi.editing(false); // the old room's edit mode, clock control and live-edit go now, not when the new session answers
      liveUi.devices(null); liveUi.faults(null); liveUi.log(null); // and its device tools: the new session sends its own
      scene = sc;
      wiring.begin(sc); // the old panel's subscriptions go before the store changes (liveui.js)
      chatLog.replaceChildren(); chat.enableInput(false); chat.live(false);
      const view = createLiveView({ chat });
      // live.js's own offline card (the server went off before Done building) says "Back to scenes" here, and goes there
      // (the route's teardown closes the live).
      const wrapped = { ...view, offline: (spec, h) => view.offline({ ...spec, text: C.offline, backLabel: C.back }, { ...h, onBack: toScenes }) };
      return createLive({ scene: sc, store, panel: wiring.panel, base, view: wrapped, ui: liveUi, sessionExtra: () => ({ devices }) });
    }

    controller = createCustomController({
      storage, makeLive,
      ui: {
        mode: (m) => showMode(m),
        layout: (l) => { dropGone(store, l); room3d.sync(l); placement?.sync(l); inventory?.refresh(); updateBar(); if (!placement?.dragging) lastMeasure = lastShot = 0; },
        notice: (kind) => { if (kind !== 'changed') say(C[kind]); }, // 'changed' shows as the persistent #changedNote
      },
    });
    const store = createStore(initialFor(sceneFor(controller.layout)));
    wiring = createSessionWiring({
      store, baselineRef, clearRoom: () => { R.clearMarkers(); room3d.reset(); },
      replaceEl: () => { const fresh = panelEl.cloneNode(false); panelEl.replaceWith(fresh); panelEl = fresh; },
      makePanel: (sc, scoped) => createPanel(panelEl, sc, scoped, { onSelect: ping }),
    });
    // The clock control beside the status line: shown while a live session's cards are editable, usable between actions.
    const clockCtl = createClockCtl($('clockctl'), { onAdvance: (h) => controller?.live?.advance(h) });
    // Live mode's device interface (run mode only, css/custom.css): action controls on the current panel's cards, fault
    // planting, Reset room and the event log; everything goes to the current live.
    const cur = () => controller?.live;
    // The edge kit's room environment (layer 2): a section at the top of the live tools.
    const env = createEnvPanel({ onSet: (key, v) => cur()?.setEnv(key, v) });
    tools = createLiveTools($('ltools'), { sections: [env.el], slotFor: (id) => wiring.panel?.slot(id) ?? null, onRun: (id, verb, args) => cur()?.run(id, verb, args),
      onPlant: (d, m) => cur()?.plantFault(d, m), onClearFaults: () => cur()?.clearFaults(), onReset: () => cur()?.reset(),
      // an edge-kit output's on/off (the pump's set {on}) is one switch that runs the action, no Set button
      immediate: (d, a) => !!d.type?.startsWith('kit_') && switchAction(a),
      folded: typeof matchMedia === 'function' && matchMedia('(max-width: 959px)').matches });
    liveUi = liveUiFor({
      statusEl, statusTextEl, getPanel: () => wiring.panel, room3d, R, baselineRef, chat, alive: () => isCurrent() && !torn,
      onBackToBuilding: () => controller.toBuild(),
      clockCtl, editRoot: app, getLive: () => controller?.live, tools, env,
    });
    // What the edge kit's scene sensors measure (measure.js): the ultrasonic distance and what the AI camera sees, sent
    // once a second at most and only when it changed, for a device not set by hand and not offline. Not while a device
    // is being dragged (a moving device would spend the room's /set budget); at once when it is dropped or turned. A
    // refused measurement (the rate limit) is sent again on the next pass.
    const sent = new Map();
    audio = createKitAudio();
    function measureTick(now) {
      const live = controller.live;
      if (controller.mode !== 'run' || !live?.active || !live.sessionId || placement?.dragging || now - lastMeasure < 1000 || !needsScene(controller.layout)) return;
      lastMeasure = now;
      for (const m of measureScene({ THREE: R.THREE, scene: R.scene, layout: controller.layout, objectFor: room3d.objectFor, hubObject: room3d.hubObject })) {
        const s = store.state[m.id]; if (!s || s.manual || s.status === 'offline' || s.status === 'fault') continue;
        const key = `${live.sessionId}|${m.id}.${m.field}`;
        if (s[m.field] === m.value || sent.get(key) === m.value) continue;
        sent.set(key, m.value);
        Promise.resolve(live.measure(m.id, m.field, m.value)).then((ok) => { if (!ok && sent.get(key) === m.value) sent.delete(key); });
      }
    }
    // The AI camera's picture on its card (camview.js), once a second at most in run mode, at once after a move or a
    // turn: its canvas goes in under the card's value line the first time.
    const camView = createCamView({ R });
    function viewCanvas(id) {
      const txt = panelEl.querySelector(`.ent[data-id="${CSS.escape(id)}"] .txt`); if (!txt) return null;
      let c = txt.querySelector('canvas.kit-view');
      if (!c) {
        c = document.createElement('canvas'); c.className = 'kit-view'; c.width = VIEW_W; c.height = VIEW_H;
        c.setAttribute('role', 'img'); c.setAttribute('aria-label', C.camView);
        const val = txt.querySelector('.val'); if (val) val.after(c); else txt.appendChild(c);
      }
      return c;
    }
    function camTick(now) {
      if (controller.mode !== 'run' || placement?.dragging || now - lastShot < 1000) return;
      lastShot = now;
      for (const d of controller.layout.devices) if (d.type === 'kit_camera') { const o = room3d.objectFor(d.id), c = o && viewCanvas(d.id); if (c) camView.shoot(o, c); }
    }
    room3d.sync(controller.layout);
    R.onFrame((t) => {
      store.tick(performance.now()); room3d.update(store.state, t); measureTick(performance.now()); camTick(performance.now()); flyTick(performance.now());
      if (performance.now() - toolsAt > 250) { toolsAt = performance.now(); tools.state(store.state); } // the edge-kit switches follow the devices
      audio.update(store.state, controller.layout, controller.mode === 'run' && !!controller.live?.active); // the buzzer and the speaker, audible
      if (controller.mode === 'run' && controller.canBuild !== shownCanBuild) updateBar(); // a request started or ended
    });
    R.onPick((id) => { if (controller.mode === 'run' && scene) { wiring.panel?.select(scene.devices[id] ? id : null); ping(id); } });
    $('deskView').onclick = deskView;
    // ✦ effects: the edge kit's effect-only animations (kit.js FX) on or off, kept for the next visit (room3d.setEffects)
    const fxBtn = $('fxToggle'), showFx = () => { fxBtn.setAttribute('aria-pressed', String(room3d.effects.on)); fxBtn.classList.toggle('off', !room3d.effects.on); };
    fxBtn.onclick = () => { room3d.effects.set(!room3d.effects.on); showFx(); }; showFx();
    $('resetView').onclick = () => { fly = null; deskMode = false; R.controls.minDistance = cameraFor(innerWidth, innerHeight).minDistance ?? R.controls.minDistance; R.resetView(); };
    R.start();

    // Assembly (assembly.js): while a module is dragged, the robot car's free slots that take it show, the one it would
    // snap to brighter; let go near one and it mounts there, over the car with no slot for it and it goes back on the desk.
    function hintsFor(id) {
      const L = controller.layout, d = L.devices.find((x) => x.id === id);
      if (!d || !mountable(d.type) || !L.props?.length) return [];
      const near = nearestSlot(L, id), out = [];
      for (const q of L.props) for (const s of CHASSIS.slots) if (canMount(d.type, s.name) && !slotTaken(L, q.id, s.name, id)) out.push({ prop: q.id, slot: s.name, near: near?.prop === q.id && near.slot === s.name });
      return out;
    }
    placement = createPlacement({ R, room3d, controller, canvas: $('room'), selbar: $('selbar'),
      onDrag: (id) => room3d.slotHints(hintsFor(id)),
      onDragEnd: (id) => {
        room3d.slotHints([]); lastMeasure = lastShot = 0;
        if (controller.drop(id) === 'refused') say(C.cantMount);
        placement.select(id); // the selection bar follows what it became (no Rotate on the car)
      },
      // in desk view a device or the car that starts on the desk stays on it (the car its whole length in)
      limit: (id, p, from) => (deskMode && from && (from.mount || surfaceUnder(from)) ? clampToDesk(p, isProp(controller.layout, id) ? CHASSIS.length / 2 : 0.15) : p) });
    inventory = createInventory(invEl, {
      onAdd: (type) => { const id = controller.add(type); if (id) placement.select(id); },
      onClear: () => { placement.clear(); controller.clear(); },
      onPreset: () => { placement.clear(); controller.preset(edgeKitLayout()); deskView(); },
      inRoom: () => new Set([...controller.layout.devices.map((d) => d.type), ...(controller.layout.props ?? []).map((q) => q.type)]),
      extra: [{ type: CHASSIS.type, name: CHASSIS.name, category: 'Edge kit', icon: CHASSIS.icon }],
      count: () => controller.layout.devices.length,
      note: $('emptyNote'),
    });
    // Tapping or dragging in the room folds the phone sheet back down, so the room shows.
    $('room').addEventListener('pointerdown', () => inventory.open(false), { passive: true });

    if (controller.layout.devices.some((d) => surfaceUnder(d))) deskView(); // a room built on the desk opens on it
    hooks = { scene: 'custom', controller, store, R, room3d, placement, inventory, tools, get live() { return controller.live; } };
    window.__ncb = hooks;
    showMode(controller.mode);

    // Build mode opens as soon as /health says live mode runs Build your own here: there is no code to enter. Else the
    // offline card in the chat says why ("Back to scenes" leaves the page). With no API base (main.js doesn't route here
    // then) it shows without asking anything.
    const h = base ? await createLiveApi({ base }).health() : null;
    if (!isCurrent() || torn) return; // the visitor left while /health was asked: a late answer mounts nothing
    if (!liveHere(h, 'custom')) {
      createLiveView({ chat }).offline({ text: h ? whyOff(h, 'custom', base) : C.offline, backLabel: C.back }, { onBack: toScenes });
      return;
    }
    controller.ready();
  } catch (e) {
    if (isCurrent()) setCurrent(null);
    teardown();
    throw e;
  }
}
