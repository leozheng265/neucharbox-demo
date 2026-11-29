// Live mode's device interface, without the model: each device card's action controls, and the section under the cards
// with fault planting (per device, from its faultModes), Clear faults, Reset room and the event log.
//   createLiveTools(root, { doc, slotFor, onRun, onPlant, onClearFaults, onReset, folded }) → { show, devices, controls,
//     result, faults, log, open, lines, dispose }
//     root          the section's element (#ltools); hidden until show(true)
//     slotFor(id)   the element on a device's card that takes its action controls (panel.slot(id)), or null
//     onRun(id, verb, args)   an action's button; args from its controls, one per JSON-schema parameter
//     onPlant(device, mode) · onClearFaults() · onReset()
//     folded        start with the section folded to its head line (phones)
//     sections      elements a scene adds at the top of the body (Build your own: its room environment, envpanel.js)
// Controls per parameter (parameters.properties): an enum → a select; a boolean → a switch; a number or integer with
// a minimum and a maximum → a slider with its value, without them → a number field; a string → a text field; digits
// (a string whose pattern is ^[0-9]{1,n}$, the 4-digit display's show) → a digit box that takes 0–9 only, at most n,
// its button off while it is empty. An action with no parameters is just its button. Everything is built with createElement and textContent: the server's text
// (names, descriptions, results, event lines) is never parsed as HTML.
import { LIVE_COPY as C, actionLabel } from './live.js';

const finite = (n) => typeof n === 'number' && Number.isFinite(n);
const words = (k) => String(k).replace(/_/g, ' ');
// A slider step: the smallest of these that gives at most about 100 steps across the range.
const STEPS = [0.01, 0.05, 0.1, 0.5, 1, 5, 10, 50, 100];
const stepFor = (p, min, max) => (p.type === 'integer' ? 1 : finite(p.multipleOf) ? p.multipleOf : STEPS.find((s) => (max - min) / s <= 100) ?? 1);
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const typesOf = (p) => (Array.isArray(p?.type) ? p.type : [p?.type]);
// A digits parameter: { min, max } digits from its pattern ^[0-9]{min,max}$ (maxLength caps max), else null.
export function digitsOf(p) {
  if (!typesOf(p).includes('string') || typeof p.pattern !== 'string') return null;
  const m = /^\^\[0-9\]\{(\d+),(\d+)\}\$$/.exec(p.pattern); if (!m) return null;
  const max = finite(p.maxLength) ? Math.min(p.maxLength, Number(m[2])) : Number(m[2]);
  return { min: Math.max(1, Number(m[1])), max };
}
// Only the digits of `text`, at most `max` of them (what the digit box keeps of a keystroke or a paste).
export const onlyDigits = (text, max) => String(text ?? '').replace(/[^0-9]/g, '').slice(0, max);
const round = (v, step) => Math.round(Math.round(v / step) * step * 1e6) / 1e6;

// An action that is a switch: its parameters are booleans and choices only, one boolean at least (set {on, color?}).
export const switchAction = (a) => { const ps = Object.values(a?.parameters?.properties ?? {}); return ps.some((p) => p?.type === 'boolean') && ps.every((p) => p?.type === 'boolean' || (Array.isArray(p?.enum) && p.enum.length > 0)); };

// immediate(device, action): true for an action whose controls run it as soon as one changes, with no button (Build
// your own's edge-kit switches: the pump's set {on}); state(all) then keeps those controls on the device's state.
export function createLiveTools(root, { doc = globalThis.document, slotFor = () => null, onRun = () => {}, onPlant = () => {}, onClearFaults = () => {}, onReset = () => {}, folded = false, maxLines = 200, sections = [], immediate = () => false, now = () => Date.now() } = {}) {
  const el = (tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const btn = (cls, text) => { const b = el('button', cls, text); b.type = 'button'; return b; };

  // ---- the section ----
  root.classList.add('ltools');
  root.textContent = '';
  const head = btn('lt-head'), title = el('span', 'lt-title', C.toolsTitle), count = el('span', 'lt-count'), chev = el('span', 'lt-chev', '▾');
  chev.setAttribute('aria-hidden', 'true');
  head.append(title, count, chev);
  const body = el('div', 'lt-body'); body.id = 'ltoolsBody'; head.setAttribute('aria-controls', body.id);
  const fSec = el('section', 'lt-sec lt-faults'), fHead = el('h3', 'lt-h', C.faultsTitle);
  const plantRow = el('div', 'lt-plant'), devSel = el('select', 'lt-dev'), modeSel = el('select', 'lt-mode'), plantBtn = btn('btn small lt-go', C.plant);
  devSel.setAttribute('aria-label', C.faultDevice); modeSel.setAttribute('aria-label', C.faultMode);
  plantRow.append(devSel, modeSel, plantBtn);
  const planted = el('ul', 'lt-planted'), none = el('p', 'lt-none', C.noFaults);
  const actRow = el('div', 'lt-row'), clearBtn = btn('btn small lt-clear', C.clearFaults), resetBtn = btn('btn small lt-reset', C.reset);
  actRow.append(clearBtn, resetBtn);
  fSec.append(fHead, plantRow, planted, none, actRow);
  const lSec = el('section', 'lt-sec lt-log'), lHead = el('h3', 'lt-h', C.logTitle), empty = el('p', 'lt-empty', C.logEmpty), lines = el('ol', 'lt-lines');
  lines.setAttribute('aria-label', C.logTitle);
  lSec.append(lHead, empty, lines);
  body.append(...sections, fSec, lSec); // a scene's own sections first (Build your own: the room environment)
  root.append(head, body);

  let isOpen = !folded, enabled = false, acting = null, devs = [], planted0 = [], events = 0;
  const open = (on) => { isOpen = !!on; body.hidden = !isOpen; head.setAttribute('aria-expanded', String(isOpen)); root.classList.toggle('open', isOpen); };
  head.onclick = () => open(!isOpen);
  open(isOpen);
  const nameOf = (id) => devs.find((d) => d.id === id)?.name ?? id;
  const showCount = () => { count.textContent = C.toolsCount(planted0.length, events); };

  // the plant row: devices that can fail, then the modes of the one picked
  const faultable = () => devs.filter((d) => d.faultModes.length);
  function fillModes() {
    const d = devs.find((x) => x.id === devSel.value);
    const keep = modeSel.value; modeSel.textContent = '';
    for (const m of d?.faultModes ?? []) { const o = el('option', null, C.faultWord(m)); o.value = m; modeSel.appendChild(o); }
    if (d?.faultModes.includes(keep)) modeSel.value = keep;
    sync();
  }
  function fillDevices() {
    const keep = devSel.value; devSel.textContent = '';
    for (const d of faultable()) { const o = el('option', null, d.name); o.value = d.id; devSel.appendChild(o); }
    if (faultable().some((d) => d.id === keep)) devSel.value = keep;
    fillModes();
  }
  devSel.onchange = fillModes;
  modeSel.onchange = sync;
  plantBtn.onclick = () => { if (!plantBtn.disabled && devSel.value) onPlant(devSel.value, modeSel.value || 'offline'); };
  clearBtn.onclick = () => { if (!clearBtn.disabled) onClearFaults(); };
  resetBtn.onclick = () => { if (!resetBtn.disabled) onReset(); };

  // ---- action controls on the cards ----
  const cards = new Map(); // id → { slot, rows: Map(verb → { go, res, label }) }
  // One control per parameter: { row, el (the input), value(), set(v) }. changed() runs after the visitor changes it.
  function paramControl(key, p, required, changed = () => {}) {
    const row = el('span', `ap ap-${p.enum ? 'enum' : digitsOf(p) ? 'digits' : typesOf(p)[0] || 'any'}`), lab = el('span', 'ap-lab', words(key));
    row.dataset.param = key;
    if (required) row.dataset.required = 'true';
    if (Array.isArray(p.enum) && p.enum.length) {
      const s = el('select', 'ap-sel');
      p.enum.forEach((v, i) => { const o = el('option', null, String(v)); o.value = String(i); s.appendChild(o); });
      const at = p.enum.findIndex((v) => v === p.default); s.value = String(at >= 0 ? at : 0);
      s.setAttribute('aria-label', words(key));
      s.onchange = () => changed();
      row.append(lab, s);
      return { row, el: s, value: () => p.enum[Number(s.value)], set: (v) => { const i = p.enum.indexOf(v); if (i >= 0 && s.value !== String(i)) s.value = String(i); } };
    }
    const dg = digitsOf(p);
    if (dg) {
      // no native maxLength: it would cut a paste ("abc0042") before the filter sees its digits; the filter caps at dg.max
      const input = el('input', 'ap-text ap-digitbox'); input.type = 'text'; input.dataset.max = String(dg.max); input.setAttribute('aria-label', words(key));
      input.setAttribute('inputmode', 'numeric'); input.setAttribute('pattern', `[0-9]{${dg.min},${dg.max}}`); input.setAttribute('autocomplete', 'off');
      input.placeholder = '0'.repeat(dg.max); input.value = typeof p.default === 'string' ? onlyDigits(p.default, dg.max) : '';
      // a key that is not a digit never lands (the caret stays put); a paste, a drop or a longer insert keeps only its digits
      input.addEventListener?.('beforeinput', (e) => { if (typeof e.data === 'string' && e.data.length === 1 && /[^0-9]/.test(e.data)) e.preventDefault(); });
      input.oninput = () => { const v = onlyDigits(input.value, dg.max); if (v !== input.value) input.value = v; sync(); };
      row.append(lab, input);
      return { row, el: input, value: () => input.value, ok: () => input.value.length >= dg.min, set: (v) => { if (typeof v === 'string' || finite(v)) { input.value = onlyDigits(v, dg.max); sync(); } } };
    }
    if (p.type === 'boolean') {
      const sw = btn('sw ap-sw'); sw.setAttribute('role', 'switch'); sw.setAttribute('aria-label', words(key));
      let on = p.default === true;
      const show = () => { sw.setAttribute('aria-checked', String(on)); sw.classList.toggle('on', on); };
      sw.onclick = () => { if (sw.disabled) return; on = !on; show(); changed(); };
      show(); row.append(sw, lab);
      return { row, el: sw, value: () => on, set: (v) => { if (on !== !!v) { on = !!v; show(); } } };
    }
    if (p.type === 'number' || p.type === 'integer') {
      const min = finite(p.minimum) ? p.minimum : finite(p.exclusiveMinimum) ? p.exclusiveMinimum : null;
      const max = finite(p.maximum) ? p.maximum : finite(p.exclusiveMaximum) ? p.exclusiveMaximum : null;
      const input = el('input', 'ap-num'); input.setAttribute('aria-label', words(key));
      const start = finite(p.default) ? p.default : min != null && min < 0 && (max == null || max > 0) ? 0 : min ?? 0; // a range across zero starts at zero (the stepper's −720…720)
      if (min != null && max != null && max > min) {
        const step = stepFor(p, min, max), val = el('span', 'ap-val');
        input.type = 'range'; input.className = 'ap-range edit-range'; input.min = String(min); input.max = String(max); input.step = String(step);
        input.value = String(clamp(round(start, step), min, max));
        const show = () => { val.textContent = String(Number(input.value)); input.setAttribute('aria-valuetext', val.textContent); input.style?.setProperty?.('--fill', `${((Number(input.value) - min) / (max - min)) * 100}%`); };
        input.oninput = show; show();
        row.append(lab, input, val);
      } else {
        input.type = 'number'; if (min != null) input.min = String(min); if (max != null) input.max = String(max);
        input.step = p.type === 'integer' ? '1' : 'any'; input.value = String(start);
        row.append(lab, input);
      }
      return { row, el: input, value: () => { const v = Number(input.value); return p.type === 'integer' ? Math.round(v) : v; }, set: (v) => { if (finite(v)) { input.value = String(v); input.oninput?.(); } } };
    }
    if (p.type === 'string') {
      const input = el('input', 'ap-text'); input.type = 'text'; input.maxLength = 80; input.setAttribute('aria-label', words(key));
      input.value = typeof p.default === 'string' ? p.default : '';
      row.append(lab, input);
      return { row, el: input, value: () => input.value, set: (v) => { if (typeof v === 'string') input.value = v; } };
    }
    return null; // a kind of parameter the page can't offer: the server's validator says what it needs
  }
  function buildCard(d) {
    const slot = slotFor(d.id);
    if (!slot) return;
    slot.textContent = '';
    const rows = new Map();
    for (const a of d.actions) {
      const row = el('span', `act act-${a.kind}`); row.dataset.verb = a.verb;
      const props = a.parameters?.properties && typeof a.parameters.properties === 'object' ? a.parameters.properties : {};
      const req = new Set(Array.isArray(a.parameters?.required) ? a.parameters.required : []);
      const ctls = [], label = actionLabel(a), res = el('span', 'act-res');
      const run = () => { const args = {}; for (const [k, c] of ctls) args[k] = c.value(); onRun(d.id, a.verb, args); };
      const now0 = !!immediate(d, a), r = { go: null, res, label, ctls, now: now0, at: -Infinity, row };
      // an immediate action runs when one of its controls changes: what the visitor flips is the call the box makes
      const changed = now0 ? () => { if (!enabled) return; r.at = now(); run(); } : undefined;
      const params = el('span', 'act-params');
      for (const [k, p] of Object.entries(props)) { const c = p && typeof p === 'object' ? paramControl(k, p, req.has(k), changed) : null; if (c) { ctls.push([k, c]); params.appendChild(c.row); } }
      res.hidden = true; res.setAttribute('aria-live', 'polite');
      if (ctls.length) row.appendChild(params);
      if (now0) {
        row.classList.add('act-now');
        if (a.description) row.title = a.description;
        for (const [k, c] of ctls) c.el.setAttribute('aria-label', `${d.name}: ${label} ${words(k)}`);
      } else {
        const go = r.go = btn('btn small act-go', label);
        if (a.description) go.title = a.description;
        go.setAttribute('aria-label', `${d.name}: ${label}`);
        go.onclick = () => { if (!go.disabled && ctls.every(([, c]) => !c.ok || c.ok())) run(); };
        row.appendChild(go);
      }
      row.appendChild(res);
      slot.appendChild(row);
      rows.set(a.verb, r);
    }
    cards.set(d.id, { slot, rows });
  }
  function dropCards() { for (const { slot } of cards.values()) slot.textContent = ''; cards.clear(); }

  // Enabled: every action button, Plant, Clear faults and Reset room. The action playing says so on its button.
  function sync() {
    for (const [id, c] of cards) for (const [verb, r] of c.rows) {
      const mine = !!acting && acting.id === id && acting.verb === verb;
      if (r.now) { for (const [, c] of r.ctls) c.el.disabled = !enabled; r.row.classList.toggle('running', mine); if (mine) r.row.setAttribute('aria-busy', 'true'); else r.row.removeAttribute('aria-busy'); continue; }
      r.go.disabled = !enabled || r.ctls.some(([, c]) => c.ok && !c.ok()); /* an empty digit box: nothing to show */ r.go.classList.toggle('running', mine); r.go.textContent = mine ? C.running : r.label;
      if (mine) r.go.setAttribute('aria-busy', 'true'); else r.go.removeAttribute('aria-busy');
    }
    plantBtn.disabled = !enabled || !devSel.value || !modeSel.value;
    devSel.disabled = modeSel.disabled = !faultable().length;
    clearBtn.disabled = !enabled || !planted0.length;
    resetBtn.disabled = !enabled;
  }

  return {
    show(on) { root.hidden = !on; },
    open,
    get isOpen() { return isOpen; },
    // The room's devices (live.js liveDevicesOf), or null when live mode's session ends.
    devices(list) {
      dropCards();
      devs = Array.isArray(list) ? list : [];
      for (const d of devs) buildCard(d);
      fillDevices();
    },
    controls({ enabled: on = false, acting: a = null } = {}) { enabled = !!on; acting = a; sync(); },
    // The devices' state (the store's): an immediate action's controls show it (the pump's switch is on while the pump
    // runs, whoever turned it on), except while it plays or for 2 s after the visitor changed one.
    state(all) {
      for (const [id, c] of cards) {
        const s = all?.[id]; if (!s || typeof s !== 'object') continue;
        for (const [verb, r] of c.rows) {
          if (!r.now || (acting && acting.id === id && acting.verb === verb) || now() - r.at < 2000) continue;
          for (const [k, ctl] of r.ctls) if (k in s) ctl.set(s[k]);
        }
      }
    },
    // An action's answer under its button: the device's text, red when it failed.
    result(id, verb, { ok = true, text = '' } = {}) {
      const r = cards.get(id)?.rows.get(verb); if (!r) return;
      r.res.textContent = String(text); r.res.hidden = !text; r.res.classList.toggle('bad', !ok);
    },
    faults(list) {
      planted0 = Array.isArray(list) ? list : [];
      planted.textContent = '';
      for (const f of planted0) { const li = el('li', 'lt-fault', `${nameOf(f.device)} · ${C.faultWord(f.mode)}`); li.dataset.device = f.device; li.dataset.mode = f.mode; planted.appendChild(li); }
      planted.hidden = !planted0.length; none.hidden = !!planted0.length;
      showCount(); sync();
    },
    // One event line ({ kind, text, ok, src }), or null for a fresh log. The newest is last; the oldest go past maxLines.
    log(line) {
      if (!line) { lines.textContent = ''; events = 0; empty.hidden = false; showCount(); return; }
      const atEnd = !(lines.scrollHeight > 0) || lines.scrollHeight - lines.scrollTop - lines.clientHeight < 8;
      const li = el('li', 'lt-line', String(line.text ?? ''));
      li.dataset.kind = String(line.kind ?? ''); li.dataset.ok = String(line.ok !== false); if (line.src) li.dataset.src = String(line.src);
      lines.appendChild(li); events++;
      while (lines.children.length > maxLines) lines.children[0].remove();
      empty.hidden = true; showCount();
      if (atEnd && lines.scrollHeight > 0) lines.scrollTop = lines.scrollHeight;
    },
    get lines() { return [...lines.children].map((li) => li.textContent); },
    dispose() { dropCards(); root.textContent = ''; },
  };
}
