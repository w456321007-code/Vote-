let audioCtx = null;

function ensureContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

/**
 * Play a subtle broadcast newsroom chime using Web Audio API (zero external audio files).
 * type: 'lead_change' (urgent 3-note) | 'completed' (resolved 2-note) | 'test'
 */
export function playBroadcastChime(type = 'completed') {
  const ctx = ensureContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const notes =
    type === 'lead_change'
      ? [
          { freq: 659.25, start: 0, dur: 0.13 },
          { freq: 880.0, start: 0.14, dur: 0.13 },
          { freq: 1046.5, start: 0.28, dur: 0.26 },
        ]
      : [
          { freq: 587.33, start: 0, dur: 0.14 },
          { freq: 880.0, start: 0.15, dur: 0.28 },
        ];

  for (const n of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(n.freq, now + n.start);

    gain.gain.setValueAtTime(0.0001, now + n.start);
    gain.gain.exponentialRampToValueAtTime(0.14, now + n.start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + n.start);
    osc.stop(now + n.start + n.dur + 0.02);
  }
}
