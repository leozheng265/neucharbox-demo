// The edge kit's sounds in run mode: the buzzer buzzes while it is on, the speaker plays its sound while playing
// (volume from its state). WebAudio tones, no files. Browsers start audio only after a tap or a key, so the context is
// made (or resumed) on the first pointerdown/keydown after the page asks.
//   createKitAudio({ win }) → { update(state, layout, on), dispose() }
//     update: each frame; `on` false (build mode, no session) silences everything
const PATTERNS = {
  beep: { wave: 'square', notes: [[880, 0.25], [0, 0.25]] },
  chime: { wave: 'sine', notes: [[1046, 0.3], [784, 0.3], [659, 0.5], [0, 0.4]] },
  alarm: { wave: 'sawtooth', notes: [[960, 0.18], [640, 0.18]] },
  music: { wave: 'triangle', notes: [[523, 0.2], [659, 0.2], [784, 0.2], [1046, 0.4], [784, 0.2], [659, 0.2]] },
};

export function createKitAudio({ win = globalThis } = {}) {
  const AC = win.AudioContext || win.webkitAudioContext;
  let ctx = null, armed = false;
  const voices = new Map(); // device id → { osc, gain, pattern, i, next }
  const start = () => {
    if (!AC) return;
    try { ctx ||= new AC(); if (ctx.state === 'suspended') ctx.resume(); } catch { ctx = null; }
  };
  const arm = () => { if (armed || !AC) return; armed = true; win.addEventListener?.('pointerdown', start, true); win.addEventListener?.('keydown', start, true); };
  const stop = (id) => {
    const v = voices.get(id); if (!v) return;
    try { v.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.02); v.osc.stop(ctx.currentTime + 0.1); } catch { /* already stopped */ }
    voices.delete(id);
  };
  function voice(id, patternName, level) {
    const p = PATTERNS[patternName] ?? PATTERNS.beep;
    let v = voices.get(id);
    if (v && v.name !== patternName) { stop(id); v = null; }
    if (!v) {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = p.wave; gain.gain.value = 0; osc.connect(gain).connect(ctx.destination); osc.start();
      v = { osc, gain, name: patternName, p, i: 0, next: ctx.currentTime };
      voices.set(id, v);
    }
    // step through the pattern's notes (0 Hz is a rest), scheduled a little ahead
    while (v.next < ctx.currentTime + 0.1) {
      const [hz, dur] = v.p.notes[v.i % v.p.notes.length];
      if (hz > 0) { v.osc.frequency.setValueAtTime(hz, v.next); v.gain.gain.setValueAtTime(level, v.next); } else v.gain.gain.setValueAtTime(0, v.next);
      v.next += dur; v.i++;
    }
  }
  return {
    update(state, layout, on) {
      arm();
      const want = new Map();
      if (on && ctx && ctx.state === 'running') {
        for (const d of layout?.devices ?? []) {
          const s = state?.[d.id]; if (!s || s.status === 'offline' || s.status === 'fault') continue;
          if (d.type === 'kit_buzzer' && s.on) want.set(d.id, ['alarm', 0.04]);
          if (d.type === 'kit_speaker' && s.playing) want.set(d.id, [s.sound in PATTERNS ? s.sound : 'beep', 0.08 * Math.min(1, Math.max(0, (Number(s.volume) || 0) / 100))]);
        }
      }
      for (const id of [...voices.keys()]) if (!want.has(id)) stop(id);
      for (const [id, [name, level]] of want) voice(id, name, level);
    },
    dispose() {
      for (const id of [...voices.keys()]) stop(id);
      win.removeEventListener?.('pointerdown', start, true); win.removeEventListener?.('keydown', start, true);
      try { ctx?.close(); } catch { /* closed */ }
      ctx = null;
    },
  };
}
