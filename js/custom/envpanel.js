// The edge kit's room environment (layer 2), a section of live mode's tools: one value per quantity for the whole room,
// which every kit sensor not set by hand reads (the server's EdgeEnv). Temperature, humidity and light are the room's own
// world values, so the other sensors agree. A slider reports on release (one edit per adjustment: the server allows 10
// edits per 5 s per room).
//   createEnvPanel({ doc, onSet(key, value) }) → { el, world(w), dispose() }
//     el       the section, for createLiveTools({ sections: [el] })
//     world(w) the server's world (its rounded page form: air, light, sound, water, wind …): the sliders follow it
export const ENV_KEYS = [
  { key: 'temp', label: '温度 Temp', unit: ' °C', min: -10, max: 50, step: 0.5, get: (w) => w?.air?.temp },
  { key: 'humidity', label: '湿度 Humidity', unit: '', prefix: 'RH ', min: 0, max: 100, step: 1, get: (w) => w?.air?.humidity },
  { key: 'light', label: '光照 Light', unit: ' lx', min: 0, max: 2000, step: 10, get: (w) => w?.light?.lux },
  { key: 'sound', label: '声音 Sound', unit: ' dB', min: 30, max: 120, step: 1, get: (w) => w?.sound?.db },
  { key: 'tds', label: '水质 TDS', unit: ' ppm', min: 0, max: 1000, step: 5, get: (w) => w?.water?.tds },
  { key: 'wind', label: '风速 Wind', unit: ' m/s', min: 0, max: 30, step: 0.5, get: (w) => w?.wind?.speed },
];
const finite = (n) => typeof n === 'number' && Number.isFinite(n);
// "RH 45" for humidity: a percent sign at the top would read "100%" (the copy guard), and RH is how a sensor says it.
export const envText = (k, v) => (finite(v) ? `${k.prefix ?? ''}${Number(v.toFixed(1))}${k.unit}` : '–');

export function createEnvPanel({ doc = globalThis.document, onSet = () => {} } = {}) {
  const el = (tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const sec = el('section', 'lt-sec lt-env');
  sec.append(el('h3', 'lt-h', '房间环境 Room environment'), el('p', 'lt-note', 'Every edge-kit sensor reads these unless its value was typed in by hand (手动).'));
  const rows = ENV_KEYS.map((k) => {
    const row = el('label', 'lt-env-row'), name = el('span', 'lt-env-name', k.label), input = el('input', 'lt-env-range'), val = el('span', 'lt-env-val', '–');
    input.type = 'range'; input.min = String(k.min); input.max = String(k.max); input.step = String(k.step); input.dataset.key = k.key;
    input.setAttribute('aria-label', k.label);
    let busyUntil = 0;
    input.oninput = () => { busyUntil = Date.now() + 1500; val.textContent = envText(k, Number(input.value)); };
    input.onchange = () => { busyUntil = Date.now() + 1500; onSet(k.key, Number(input.value)); };
    row.append(name, input, val); sec.append(row);
    return { k, input, val, busy: () => Date.now() < busyUntil };
  });
  return {
    el: sec,
    world(w) {
      for (const r of rows) {
        const v = r.k.get(w); if (!finite(v) || r.busy()) continue;
        r.input.value = String(v); r.val.textContent = envText(r.k, v);
      }
    },
    dispose() { sec.remove(); },
  };
}
