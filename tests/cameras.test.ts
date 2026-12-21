// v0.1.25 battle cameras: the pure logic (view cycling, prefs, director, shake, stabilizer, fallback).
import assert from 'node:assert/strict';
import {
  VIEWS, nextView, isView, shotFor, seatFor, DEFAULT_SEAT, shakeScale, SHAKE_DEFAULT,
  stabilize, STABLE_PITCH_MAX, Director, DIRECTOR_HOLD, BIG_HIT,
} from '../src/cameraRig';

// 1. The camera button cycles every view and wraps around.
{
  let v = VIEWS[0];
  const seen = [v];
  for (let i = 0; i < VIEWS.length - 1; i++) seen.push((v = nextView(v)));
  assert.deepEqual(seen, ['side', 'chase', 'fpv', 'arena', 'director']);
  assert.equal(nextView('director'), 'side');
  assert.ok(isView('fpv') && !isView('drone') && !isView(3));
}

// 2. The choice is remembered (phone prefs), and junk in storage falls back to the defaults.
{
  const store = new Map<string, string>();
  (globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  (globalThis as any).document = { body: { dataset: {}, classList: { toggle() {} } } };
  store.set('crafty-rumble-prefs', JSON.stringify({ camView: 'drone', shake: 500 }));
  const prefs = await import('../src/prefs');
  assert.equal(prefs.getPrefs().camView, 'side', 'unknown view → side');
  assert.equal(prefs.getPrefs().shake, SHAKE_DEFAULT, 'out-of-range shake → default');
  assert.equal(prefs.getPrefs().fpvStable, false);
  prefs.setPref('camView', 'chase');
  prefs.setPref('fpvStable', true);
  const saved = JSON.parse(store.get('crafty-rumble-prefs')!);
  assert.equal(saved.camView, 'chase');
  assert.equal(saved.fpvStable, true);
}

// 3. First person falls back to chase when the cockpit is gone; other views don't care.
{
  assert.equal(shotFor('fpv', true), 'fpv');
  assert.equal(shotFor('fpv', false), 'chase');
  assert.equal(shotFor('arena', false), 'arena');
  assert.equal(shotFor('side', false), 'side');
}

// 4. Seats: until the cockpits update adds catalog.seatOf, every cockpit sits at the default seat.
{
  const s = seatFor('core');
  assert.ok(s === DEFAULT_SEAT || (Array.isArray(s.at) && s.fov > 30 && s.fov < 120));
}

// 5. Shake: the slider scales it; 60 = normal, 0 = off, never negative or wildly big.
{
  assert.equal(shakeScale(SHAKE_DEFAULT), 1);
  assert.equal(shakeScale(0), 0);
  assert.ok(Math.abs(shakeScale(100) - 100 / 60) < 1e-9);
  assert.equal(shakeScale(-20), 0);
  assert.equal(shakeScale(400), shakeScale(100));
}

// 6. Stabilized first person: level heading, small smoothed pitch, never flips.
{
  // facing +x on flat ground → yaw 0, pitch eases to 0
  let [yaw, pitch] = stabilize(1, 0, 0, 0.2, 1 / 60);
  assert.ok(Math.abs(yaw) < 1e-9 && pitch < 0.2 && pitch > 0, 'eases back toward level');
  // nose straight up (machine flipped onto its back end) → pitch stays within the limit
  let p = 0;
  for (let i = 0; i < 300; i++) [, p] = stabilize(0.0001, 1, 0, p, 1 / 60);
  assert.ok(p <= STABLE_PITCH_MAX + 1e-9, 'pitch is capped');
  // facing −x → yaw ±π
  [yaw] = stabilize(-1, 0, 0, 0, 1 / 60);
  assert.ok(Math.abs(Math.abs(yaw) - Math.PI) < 1e-9);
}

// 7. Director: wide when far apart, chase while charging, side for the brawl, punch-in on big moments, K.O.
{
  const d = new Director();
  const step = (secs: number, s: Partial<Parameters<Director['update']>[1]>) => {
    let shot = d.shot;
    for (let t = 0; t < secs; t += 0.1)
      shot = d.update(0.1, { gap: 10, closing: 0, events: [], over: false, fpvOk: true, ...s });
    return shot;
  };
  assert.equal(step(DIRECTOR_HOLD + 0.5, { gap: 10 }), 'arena', 'far apart: arena');
  assert.equal(step(DIRECTOR_HOLD + 0.5, { gap: 5, closing: 2 }), 'chase', 'charging: chase');
  assert.equal(step(DIRECTOR_HOLD + 0.5, { gap: 1.5, closing: 0 }), 'side', 'brawl: side');
  // a big hit cuts to first person right away (after the minimum hold)…
  assert.equal(d.update(0.1, { gap: 1.5, closing: 0, events: [{ kind: 'hit', power: BIG_HIT + 1 }], over: false, fpvOk: true }), 'fpv');
  // …but not if the cockpit is gone (then a side shot)
  const d2 = new Director();
  d2.update(1, { gap: 1.5, closing: 0, events: [], over: false, fpvOk: false });
  assert.equal(d2.update(0.1, { gap: 1.5, closing: 0, events: [{ kind: 'break', power: 1 }], over: false, fpvOk: false }), 'side');
  // small hits don't cut
  const d3 = new Director();
  d3.update(3, { gap: 1.5, closing: 0, events: [], over: false, fpvOk: true });
  const before = d3.update(0.1, { gap: 1.5, closing: 0, events: [], over: false, fpvOk: true });
  assert.equal(d3.update(0.1, { gap: 1.5, closing: 0, events: [{ kind: 'hit', power: 2 }], over: false, fpvOk: true }), before);
  // the K.O. always gets its close shot
  assert.equal(d.update(0.1, { gap: 1.5, closing: 0, events: [], over: true, fpvOk: true }), 'ko');
}
console.log('PASS: cameras — view cycling + saved choice, first-person fallback, seats, shake slider, stabilizer, director shots');
