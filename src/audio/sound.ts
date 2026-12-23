/*
 * SOUND & MUSIC (lead, v0.1.15) — every sound is made in code with the Web Audio API, so the game
 * file stays small and works offline: no audio files to download.
 *
 *   • Battle sounds come from the same notes the sparks use (Match.fx, see fx/events.ts):
 *     each weapon style has its own sound — wood "thock", metal "clang", heavy "thud", rubber
 *     "boing", heat "sizzle", sticky "squelch", spring "boing-up" — plus clashes, crashes,
 *     parts crunching off, dirt, rubber bands and flips. Bigger hits are louder.
 *   • Game moments: the 3-2-1-RUMBLE! countdown, K.O., victory / defeat / draw jingles,
 *     boost whoosh, and a soft tick when you tap a button.
 *   • Music: a light, cheerful toy-box loop made of notes (bass, plucked chords, a little
 *     melody). Calm on the menus; drums join in battle.
 *
 * Phones only allow sound after the first tap, so everything waits for `unlock()` (called on
 * the first touch). Volumes come from Settings → Sound (0–100 each).
 */
import type { FxEvent } from "../fx/events";

let ctx: AudioContext | null = null;
let master: GainNode, sfxBus: GainNode, musicBus: GainNode;
let noiseBuf: AudioBuffer;
let sfxVol = 0.8,
  musicVol = 0.5;

/** Create the audio graph on the first tap (phones require a user gesture). */
export function unlock() {
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.connect(ctx.destination);
    sfxBus = ctx.createGain();
    musicBus = ctx.createGain();
    sfxBus.connect(master);
    musicBus.connect(master);
    // one second of white noise, reused by every noisy sound
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    applyVolumes();
    // an iPhone in silent mode still needs this "unlock" blip played inside the tap
    const o = ctx.createOscillator(),
      g = ctx.createGain();
    g.gain.value = 0;
    o.connect(g).connect(master);
    o.start();
    o.stop(ctx.currentTime + 0.01);
  }
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  if (musicWanted) startMusic();
}

/** Settings → Sound: 0–100 for effects and music. */
export function setVolumes(sfx: number, music: number) {
  sfxVol = Math.max(0, Math.min(1, sfx / 100));
  musicVol = Math.max(0, Math.min(1, music / 100));
  applyVolumes();
}
function applyVolumes() {
  if (!ctx) return;
  // a gentle curve so the slider feels even (half way sounds about half as loud)
  sfxBus.gain.setTargetAtTime(sfxVol * sfxVol * 0.9, ctx.currentTime, 0.05);
  musicBus.gain.setTargetAtTime(musicVol * musicVol * 0.35, ctx.currentTime, 0.1);
  if (musicVol <= 0) stopMusic();
  else if (musicWanted) startMusic();
}

// ───────────── building blocks ─────────────
const now = () => ctx!.currentTime;
/** A tone: oscillator → gain envelope (fast attack, exponential decay), optional pitch slide. */
function tone(freq: number, dur: number, vol: number, type: OscillatorType = "sine", slideTo?: number, at = now(), bus = sfxBus) {
  const o = ctx!.createOscillator(),
    g = ctx!.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(bus);
  o.start(at);
  o.stop(at + dur + 0.02);
}
/** Filtered noise burst (dirt, crunch, whoosh, sizzle…). */
function noise(dur: number, vol: number, type: BiquadFilterType, freq: number, q = 1, sweepTo?: number, at = now(), bus = sfxBus) {
  const s = ctx!.createBufferSource(),
    f = ctx!.createBiquadFilter(),
    g = ctx!.createGain();
  s.buffer = noiseBuf;
  s.loop = true;
  f.type = type;
  f.frequency.setValueAtTime(freq, at);
  if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, at + dur);
  f.Q.value = q;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  s.connect(f).connect(g).connect(bus);
  s.start(at, Math.random() * 0.5);
  s.stop(at + dur + 0.02);
}
const vary = (x: number, by = 0.12) => x * (1 + (Math.random() * 2 - 1) * by);

/** No more than a few battle sounds at once (a flurry of fork prongs shouldn't become a roar). */
let budgetT = 0,
  budget = 0;
function allow(): boolean {
  const t = now();
  if (t - budgetT > 0.06) {
    budgetT = t;
    budget = 0;
  }
  return ++budget <= 4;
}

// ───────────── battle sounds (from Match.fx) ─────────────
/** Play the sounds for this frame's combat events (called before the sparks empty the list). */
export function playFx(events: readonly FxEvent[]) {
  if (!ctx || ctx.state !== "running" || sfxVol <= 0) return;
  for (const e of events) {
    if (!allow()) break;
    const loud = Math.min(1, 0.25 + e.power / 14);
    switch (e.kind) {
      case "hit":
        hitSound(e.style, loud);
        break;
      case "clash": // weapon on weapon: bright metal ring
        tone(vary(1250), 0.18, 0.12 * loud, "triangle");
        tone(vary(1870), 0.12, 0.07 * loud, "triangle");
        noise(0.05, 0.12 * loud, "highpass", 4000);
        break;
      case "crash": // machines slam together: low thud + rattle
        tone(vary(90), 0.22, 0.35 * loud, "sine", 50);
        noise(0.12, 0.2 * loud, "lowpass", 900);
        break;
      case "break": // a part crunches off: a quick run of crumbly bursts
        for (let i = 0; i < 4; i++) noise(0.07, 0.22, "bandpass", vary(700 + i * 300, 0.3), 2, undefined, now() + i * 0.035);
        tone(vary(140), 0.25, 0.25, "sine", 60);
        break;
      case "dig":
        noise(0.15, 0.08, "lowpass", vary(600), 0.7, 250);
        break;
      case "shoot": // rubber band twang
        tone(vary(420), 0.16, 0.12, "sawtooth", 160);
        break;
      case "splat":
        noise(0.06, 0.06, "lowpass", 900);
        break;
      case "launch": // flipper: spring boing upward
        tone(vary(180), 0.35, 0.2, "sine", 520);
        break;
    }
  }
}
function hitSound(style: FxEvent["style"], loud: number) {
  switch (style) {
    case "metal":
      tone(vary(880), 0.14, 0.1 * loud, "square");
      noise(0.05, 0.14 * loud, "highpass", 3000);
      break;
    case "heavy":
      tone(vary(70), 0.3, 0.4 * loud, "sine", 40);
      noise(0.1, 0.18 * loud, "lowpass", 700);
      break;
    case "rubber":
      tone(vary(260), 0.18, 0.18 * loud, "sine", 120);
      break;
    case "heat":
      noise(0.3, 0.07 * loud, "highpass", 5000, 0.5);
      break;
    case "sticky":
      noise(0.12, 0.12 * loud, "bandpass", vary(500), 4, 200);
      break;
    case "spring":
      tone(vary(220), 0.22, 0.16 * loud, "triangle", 440);
      break;
    case "wood":
    default: // toothpicks, pencils, cardboard: a woody "thock"
      noise(0.06, 0.2 * loud, "bandpass", vary(900), 3);
      tone(vary(190), 0.08, 0.22 * loud, "sine", 120);
  }
}

// ───────────── game moments ─────────────
export const sfx = {
  /** UI tap. */
  tap() {
    if (!ctx || sfxVol <= 0) return;
    tone(vary(1500, 0.05), 0.035, 0.05, "sine");
  },
  /** Countdown "3", "2", "1" … then "RUMBLE!" (go = true). */
  count(go = false) {
    if (!ctx) return;
    if (go) {
      tone(660, 0.12, 0.18, "square");
      tone(990, 0.4, 0.18, "square", undefined, now() + 0.1);
    } else tone(520, 0.14, 0.16, "square");
  },
  /** v0.1.28: the bulldozers start up: two horn blasts over a diesel growl. */
  bulldozers() {
    if (!ctx || sfxVol <= 0) return;
    for (const at of [0, 0.34]) for (const f of [277, 349]) tone(f, 0.24, 0.07, "sawtooth", f * 0.98, now() + at);
    tone(48, 1.4, 0.3, "sawtooth", 72);
    noise(1.2, 0.12, "lowpass", 260, 1, 420);
  },
  boost() {
    if (!ctx) return;
    noise(0.35, 0.12, "bandpass", 400, 1.5, 2400);
  },
  /** K.O. / the end of a match: an impact, then a jingle. */
  result(r: "VICTORY" | "DEFEAT" | "DRAW") {
    if (!ctx) return;
    tone(80, 0.5, 0.45, "sine", 35);
    noise(0.3, 0.25, "lowpass", 1200);
    const t = now() + 0.35,
      notes = r === "VICTORY" ? [523, 659, 784, 1047] : r === "DEFEAT" ? [392, 349, 311, 262] : [440, 440, 523];
    notes.forEach((f, i) => tone(f, i === notes.length - 1 ? 0.6 : 0.16, 0.14, "square", undefined, t + i * 0.13));
  },
  /** Coins / chest reward pop. */
  reward() {
    if (!ctx) return;
    tone(988, 0.08, 0.1, "square");
    tone(1319, 0.2, 0.1, "square", undefined, now() + 0.07);
  },
};

// ───────────── v0.1.28: the bulldozers' engine ─────────────
// One low, lumpy diesel tone that stays running; the game sets how loud it is every frame.
let engine: { gain: GainNode; osc: OscillatorNode } | null = null;
/** 0 = silent (not in a fight, paused…), 1 = both blades right next to the machines. */
export function setEngine(level: number) {
  if (!ctx || ctx.state !== "running") return;
  if (!engine) {
    if (level <= 0) return;
    const osc = ctx.createOscillator(), chug = ctx.createOscillator(), depth = ctx.createGain(), beat = ctx.createGain(), low = ctx.createBiquadFilter(), gain = ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.value = 46;
    chug.type = "square"; // the cylinders firing
    chug.frequency.value = 11;
    depth.gain.value = 0.35;
    beat.gain.value = 0.65;
    low.type = "lowpass";
    low.frequency.value = 210;
    gain.gain.value = 0;
    chug.connect(depth).connect(beat.gain);
    osc.connect(low).connect(beat).connect(gain).connect(sfxBus);
    osc.start();
    chug.start();
    engine = { gain, osc };
  }
  engine.gain.gain.setTargetAtTime(Math.max(0, Math.min(1, level)) * 0.26, ctx.currentTime, 0.15);
  engine.osc.frequency.setTargetAtTime(42 + level * 16, ctx.currentTime, 0.2);
}

// ───────────── music: a little procedural toy-box loop ─────────────
// 4 chords (C – G – Am – F), 2 bars each at 104 BPM. Bass on the beat, plucked chord notes on the
// off-beats, a short melody that changes every pass. In battle a soft kick and hi-hat join in.
let musicWanted = false,
  battleMusic = false,
  timer: number | undefined,
  nextT = 0,
  step = 0;
const BPM = 104,
  EIGHTH = 60 / BPM / 2;
const CHORDS = [
  [48, 52, 55], // C
  [43, 47, 50], // G
  [45, 48, 52], // Am
  [41, 45, 48], // F
];
const SCALE = [60, 62, 64, 67, 69, 72, 74, 76];
const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);

/** Music on/off for the current screen (battle adds drums). */
export function setMusic(on: boolean, battle = false) {
  musicWanted = on;
  battleMusic = battle;
  if (on) startMusic();
  else stopMusic();
}
function startMusic() {
  if (!ctx || ctx.state !== "running" || musicVol <= 0 || timer !== undefined) return;
  nextT = now() + 0.1;
  timer = window.setInterval(schedule, 30);
}
function stopMusic() {
  if (timer !== undefined) window.clearInterval(timer);
  timer = undefined;
}
/** Look-ahead scheduler: queue the notes for the next ~0.15 s. */
function schedule() {
  if (!ctx) return;
  while (nextT < now() + 0.15) {
    const bar = Math.floor(step / 8),
      chord = CHORDS[Math.floor(bar / 2) % 4],
      i = step % 8;
    // bass: root on beats 1 and 3, fifth on the "and" of 4
    if (i === 0 || i === 4) tone(midi(chord[0] - 12), EIGHTH * 1.8, 0.5, "triangle", undefined, nextT, musicBus);
    if (i === 7) tone(midi(chord[2] - 12), EIGHTH * 0.9, 0.35, "triangle", undefined, nextT, musicBus);
    // plucked chord notes on the off-beats
    if (i % 2 === 1) tone(midi(chord[(i >> 1) % 3] + 12), EIGHTH * 1.4, 0.13, "square", undefined, nextT, musicBus);
    // a short melody: a few notes per bar, picked from the scale, different each pass
    if ((i === 0 || i === 3 || i === 6) && (bar % 2 === 0 || i !== 6)) {
      const pick = SCALE[(bar * 3 + i * 5 + Math.floor(step / 64) * 2) % SCALE.length];
      tone(midi(pick), EIGHTH * 1.6, 0.11, "triangle", undefined, nextT, musicBus);
    }
    if (battleMusic) {
      if (i === 0 || i === 4) tone(110, 0.16, 0.6, "sine", 40, nextT, musicBus); // kick
      if (i % 2 === 1) noise(0.04, 0.12, "highpass", 7000, 1, undefined, nextT, musicBus); // hat
      if (i === 4) noise(0.12, 0.18, "bandpass", 1800, 0.8, undefined, nextT, musicBus); // snare
    }
    nextT += EIGHTH;
    step++;
  }
}
