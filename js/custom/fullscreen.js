// The 3D view's full-screen switch (⛶) for every custom-room page: Build your own, the edge kit and the NeuCharNext
// Virtual lab scene (liveui.js installs it, so a scene needs no markup of its own). It sits in the room's bottom-right
// corner (the room: the renderer's canvas parent).
//   installFullscreen({ host, doc, win, onResize, copy }) → { mode, active(), toggle(), exit(), dispose() }
// mode 'api': the whole page (3D room, side panel, top bar with Build/Run and Done) fills the screen through the
// Fullscreen API on <html>; Esc (the browser's) or the button leaves it. mode 'frame': the page may not go full screen
// (an iframe without allow="fullscreen", an old browser), so the button maximises the page within its window or frame
// (class ncb-max on <html>: the app fixed over everything; a same-origin iframe, as the NeuChar user center's, also grows
// over its host page, FRAME_MAX) and, inside a frame, a ↗ link opens the page in a new tab;
// Esc or the button leaves it. A request in 'api' mode that is refused, or not answered within FS_WAIT_MS, falls back to
// the 'frame' way. onResize() runs after every change (the renderer also follows its canvas through a ResizeObserver).
// Installing twice in one room reuses the first switch.
export const FS_CLASS = 'ncb-max';
// a same-origin frame while maximised: over its whole host window
export const FRAME_MAX = 'position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;border:0;border-radius:0;z-index:2147483000';
export const FS_WAIT_MS = 1200; // how long a full-screen request may stay unanswered before the page maximises in its frame

export function fullscreenMode(doc) {
  return doc?.fullscreenEnabled && typeof doc.documentElement?.requestFullscreen === 'function' ? 'api' : 'frame';
}

export function installFullscreen({ host, doc = globalThis.document, win = doc?.defaultView ?? globalThis, onResize = () => {}, copy, wait = FS_WAIT_MS }) {
  if (!host || !doc) return null;
  if (host.__ncbFullscreen) return host.__ncbFullscreen;
  const mode = fullscreenMode(doc), root = doc.documentElement;
  const framed = (() => { try { return win.self !== win.top; } catch { return true; } })(); // a cross-origin parent throws: framed
  const btn = doc.createElement('button'); btn.type = 'button'; btn.className = 'fs-btn'; btn.textContent = copy.fsBtn;
  const tab = doc.createElement('a'); tab.className = 'fs-tab'; tab.textContent = copy.fsTab; tab.title = copy.fsTabTitle;
  tab.target = '_blank'; tab.rel = 'noopener'; tab.hidden = true;
  host.append(btn, tab);
  let maxed = false, timer = 0, granted = false; // granted: the last request did reach full screen
  const active = () => (mode === 'api' && !!doc.fullscreenElement) || maxed;
  const show = () => {
    if (doc.fullscreenElement) granted = true;
    const on = active();
    btn.setAttribute('aria-pressed', String(on));
    btn.title = on ? copy.fsExitTitle : copy.fsTitle; btn.setAttribute('aria-label', btn.title);
    btn.classList.toggle('on', on);
    tab.hidden = !(maxed && framed); if (!tab.hidden) tab.href = win.location?.href ?? '';
    onResize();
  };
  // a same-origin frame (the NeuChar user center's iframe) is grown over its host page too; a cross-origin one can't be
  let frameCss = null;
  const growFrame = (on) => {
    let fe = null; try { fe = win.frameElement; } catch { /* cross-origin parent */ }
    if (!fe?.style) return;
    if (on) { frameCss ??= fe.style.cssText; fe.style.cssText = `${frameCss};${FRAME_MAX}`; }
    else if (frameCss != null) { fe.style.cssText = frameCss; frameCss = null; }
  };
  const maximise = (on) => { maxed = !!on; root.classList.toggle(FS_CLASS, maxed); growFrame(maxed); show(); };
  const exit = () => { if (maxed) maximise(false); if (mode === 'api' && doc.fullscreenElement) doc.exitFullscreen?.(); };
  const toggle = () => {
    if (active()) { exit(); return; }
    if (mode === 'api') {
      // refused, or never answered (some embedded browsers leave the request pending): maximise in the frame instead
      granted = false;
      Promise.resolve(root.requestFullscreen()).catch(() => { if (!maxed) maximise(true); });
      clearTimeout(timer); timer = setTimeout(() => { if (!granted && !maxed) maximise(true); }, wait); // left with Esc already: no maximise
    }
    else maximise(true);
  };
  const onKey = (e) => { if (e.key === 'Escape' && maxed) maximise(false); }; // the API's own Esc ends real full screen
  btn.onclick = toggle;
  doc.addEventListener?.('fullscreenchange', show);
  doc.addEventListener?.('keydown', onKey);
  show();
  const api = {
    mode, active, toggle, exit, button: btn, link: tab,
    dispose() { clearTimeout(timer); exit(); doc.removeEventListener?.('fullscreenchange', show); doc.removeEventListener?.('keydown', onKey); btn.remove?.(); tab.remove?.(); delete host.__ncbFullscreen; },
  };
  host.__ncbFullscreen = api;
  return api;
}
