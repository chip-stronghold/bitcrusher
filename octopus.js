// "Octopus" underwater cartoon voice processor.
//
// Pipeline:
//   mono → WSOLA stretch + varispeed (pitch up, duration kept) →
//   gurgle (wobbly short delay + fast tremolo) → muffled lowpass that slowly
//   sweeps like light through water → resonant "tank" bump → compressor →
//   + bubble blips (rising sine chirps) → out
//
// `semitones` 0..12 — pitch up (0 = just underwater, no shift)
// `depth`     0..1  — how far under: lower, murkier cutoff + slower sweep
// `gurgle`    0..1  — wobble/tremolo amount, the burbling "blub" quality
// `bubbles`   0..1  — bubble blip density and level

import { varispeed, timeStretchWSOLA } from "./hamster.js";

export async function makeOctopus(sourceBuffer, opts) {
  const semitones = clamp(opts.semitones ?? 6,   0, 12);
  const depth     = clamp(opts.depth     ?? 0.5, 0, 1);
  const gurgle    = clamp(opts.gurgle    ?? 0.5, 0, 1);
  const bubbles   = clamp(opts.bubbles   ?? 0.4, 0, 1);

  const sr = sourceBuffer.sampleRate;
  let mono = mixToMono(sourceBuffer);

  // Pitch up while keeping the original length (stretch, then speed up).
  if (semitones > 0) {
    const factor = Math.pow(2, semitones / 12);
    mono = varispeed(timeStretchWSOLA(mono, sr, factor), factor);
  }

  const wet = gurgleFx(mono, sr, gurgle);
  const length = wet.length;

  const offline = new OfflineAudioContext(1, length, sr);
  const buf = offline.createBuffer(1, length, sr);
  buf.getChannelData(0).set(wet);
  const src = offline.createBufferSource();
  src.buffer = buf;

  const hp = offline.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 120;

  // Muffled lowpass, swept slowly so the voice "swims" in and out of focus.
  const lp = offline.createBiquadFilter();
  lp.type = "lowpass";
  lp.Q.value = 4 + depth * 6;                   // resonant, watery edge
  const lpCentre = 2400 - depth * 1600;         // 2.4k..800 Hz
  const sweepRate = 0.5 - depth * 0.3;          // Hz
  lp.frequency.setValueCurveAtTime(sweepCurve(length / sr, lpCentre, 0.35, sweepRate), 0, length / sr);

  const lp2 = offline.createBiquadFilter();
  lp2.type = "lowpass";
  lp2.frequency.value = lpCentre * 2.2;

  // Hollow "inside a tank" resonance.
  const tank = offline.createBiquadFilter();
  tank.type = "peaking";
  tank.frequency.value = 420 - depth * 120;
  tank.Q.value = 2.5;
  tank.gain.value = 4 + depth * 4;

  const comp = offline.createDynamicsCompressor();
  comp.threshold.value = -22;
  comp.knee.value = 10;
  comp.ratio.value = 4;
  comp.attack.value = 0.005;
  comp.release.value = 0.15;

  // Lowpassing eats level — make it back up.
  const makeup = offline.createGain();
  makeup.gain.value = 1.8 + depth * 0.8;

  // Master limiter after the bubbles join, so nothing clips.
  const limiter = offline.createDynamicsCompressor();
  limiter.threshold.value = -4;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.08;
  const out = offline.createGain();
  out.gain.value = 0.8;
  limiter.connect(out).connect(offline.destination);

  src.connect(hp).connect(lp).connect(lp2).connect(tank).connect(comp).connect(makeup).connect(limiter);

  if (bubbles > 0.001) {
    const bub = offline.createBuffer(1, length, sr);
    bub.getChannelData(0).set(makeBubbles(length, sr, bubbles));
    const bubSrc = offline.createBufferSource();
    bubSrc.buffer = bub;
    const bubLp = offline.createBiquadFilter();
    bubLp.type = "lowpass";
    bubLp.frequency.value = 2600 - depth * 1000;
    bubSrc.connect(bubLp).connect(limiter);
    bubSrc.start();
  }

  src.start();
  return await offline.startRendering();
}

// ---------- Gurgle: wobbly delay (pitch warble) + fast tremolo ----------
function gurgleFx(input, sampleRate, amount) {
  const n = input.length;
  const out = new Float32Array(n);
  const wobAmp = amount * 0.004 * sampleRate;    // up to ±4 ms
  const wobW = (2 * Math.PI * 4.5) / sampleRate;
  const tremW = (2 * Math.PI * 13) / sampleRate;
  const tremDepth = amount * 0.55;
  const base = wobAmp + 2;
  for (let i = 0; i < n; i++) {
    // A second, slower LFO makes the warble irregular — less robotic.
    const lfo = Math.sin(wobW * i) * 0.7 + Math.sin(wobW * 0.37 * i) * 0.3;
    const pos = i - base - wobAmp * lfo;
    let s = 0;
    if (pos >= 0) {
      const idx = pos | 0;
      const frac = pos - idx;
      s = input[idx] * (1 - frac) + (input[idx + 1] ?? 0) * frac;
    }
    const trem = 1 - tremDepth * (0.5 + 0.5 * Math.sin(tremW * i));
    // Blend dry back in so words stay readable.
    out[i] = (s * 0.75 + input[i] * 0.25) * trem;
  }
  return out;
}

// ---------- Lowpass sweep curve ----------
function sweepCurve(seconds, centre, spread, rateHz) {
  const steps = Math.max(2, Math.ceil(seconds * 100));
  const curve = new Float32Array(steps);
  for (let i = 0; i < steps; i++) {
    const t = (i / (steps - 1)) * seconds;
    curve[i] = centre * Math.pow(2, spread * Math.sin(2 * Math.PI * rateHz * t));
  }
  return curve;
}

// ---------- Bubbles: short rising sine chirps ----------
function makeBubbles(n, sampleRate, amount) {
  const out = new Float32Array(n);
  const perSec = 1 + amount * 9;                 // 1..10 bubbles/sec
  const count = Math.round((n / sampleRate) * perSec);
  for (let b = 0; b < count; b++) {
    const start = Math.floor(Math.random() * n);
    const dur = Math.floor(sampleRate * (0.02 + Math.random() * 0.05));
    const f0 = 350 + Math.random() * 900;
    const amp = (0.05 + Math.random() * 0.1) * (0.5 + amount * 0.5);
    let phase = 0;
    for (let i = 0; i < dur && start + i < n; i++) {
      const t = i / dur;
      const f = f0 * (1 + 1.4 * t * t);          // pitch rises as bubble pops
      phase += (2 * Math.PI * f) / sampleRate;
      const env = Math.sin(Math.PI * Math.min(1, t * 3)) * (1 - t);
      out[start + i] += Math.sin(phase) * env * amp;
    }
  }
  return out;
}

function mixToMono(buffer) {
  const n = buffer.length;
  const out = new Float32Array(n);
  const c = buffer.numberOfChannels;
  if (c === 1) {
    out.set(buffer.getChannelData(0));
  } else {
    const a = buffer.getChannelData(0);
    const b = buffer.getChannelData(1);
    for (let i = 0; i < n; i++) out[i] = (a[i] + b[i]) * 0.5;
  }
  return out;
}

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

export const OCTOPUS_PRESETS = {
  snorkel: { semitones: 0,  depth: 0.30, gurgle: 0.30, bubbles: 0.25 },
  octopus: { semitones: 6,  depth: 0.50, gurgle: 0.55, bubbles: 0.45 },
  baby:    { semitones: 10, depth: 0.40, gurgle: 0.75, bubbles: 0.70 },
};
