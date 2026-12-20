// Tests for src/atmosphere (weather logic only -- the sky/effects need WebGL and are checked by screenshots).
import assert from 'node:assert/strict';
import {
  PRESETS, WEATHER_NAMES, pickWeather, nextWeather, parseWeather, defaultGameplay, mixHex, blendLook, copyLook,
} from '../src/atmosphere/presets';
import { WeatherSystem, CHANGE_SECONDS } from '../src/atmosphere/weather';
import { wind, windSway, updateWind } from '../src/atmosphere/wind';

/** A tiny seeded random (so the tests give the same answer every run). */
function seeded(s = 1) {
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

// every preset is complete and its gameplay is neutral (weather is visual only for now)
for (const n of WEATHER_NAMES) {
  const p = PRESETS[n];
  assert.equal(p.name, n);
  assert(p.weight > 0, `${n} can be picked`);
  for (const k of Object.keys(PRESETS.sunny.look)) assert(Number.isFinite((p.look as any)[k]), `${n}.${k} set`);
  assert.deepEqual(p.gameplay, defaultGameplay(), `${n}: gameplay all 1.0 for now`);
  for (const next of p.next) assert(PRESETS[next], `${n} -> ${next} exists`);
  // machines are ~12 units from the camera: fog must never start before them
  assert(p.look.fogNear >= 14, `${n}: fog starts behind the machines`);
}
assert.deepEqual(defaultGameplay(), { grip: 1, visibility: 1, enginePower: 1, cooling: 1, windPush: 1 });

// weighted pick: nice weather dominates; every preset can still appear
{
  const r = seeded(7), count: Record<string, number> = {};
  for (let i = 0; i < 20000; i++) { const n = pickWeather(r); count[n] = (count[n] ?? 0) + 1; }
  for (const n of WEATHER_NAMES) assert(count[n] > 0, `${n} appears`);
  const nice = ['sunny', 'clear', 'partlyCloudy', 'goldenHour'].reduce((s, n) => s + count[n], 0);
  assert(nice / 20000 > 0.6, `mostly nice weather (${(nice / 200).toFixed(1)}%)`);
  assert(count.sunny > count.storm * 4, 'storms are rare');
  // avoid: never repeats the excluded weather
  for (let i = 0; i < 500; i++) assert.notEqual(pickWeather(r, 'sunny'), 'sunny');
  assert.equal(pickWeather(() => 0), WEATHER_NAMES[0]);
  assert.equal(pickWeather(() => 0.999999), WEATHER_NAMES[WEATHER_NAMES.length - 1]);
}
// next weather is always a listed neighbour
for (const n of WEATHER_NAMES) for (const v of [0, 0.5, 0.9999]) assert(PRESETS[n].next.includes(nextWeather(n, () => v)));

// names and aliases (the ?weather= switch)
assert.equal(parseWeather('rain'), 'lightRain');
assert.equal(parseWeather('goldenHour'), 'goldenHour');
assert.equal(parseWeather('Golden'), 'goldenHour');
assert.equal(parseWeather('partly-cloudy'), 'partlyCloudy');
assert.equal(parseWeather('fog'), 'foggy');
assert.equal(parseWeather('nope'), null);
assert.equal(parseWeather(null), null);

// colour and look blending
assert.equal(mixHex(0x000000, 0xffffff, 0.5), 0x808080);
assert.equal(mixHex(0x123456, 0xabcdef, 0), 0x123456);
assert.equal(mixHex(0x123456, 0xabcdef, 1), 0xabcdef);
{
  const out = copyLook(PRESETS.sunny.look);
  blendLook(out, PRESETS.sunny.look, PRESETS.lightRain.look, 1);
  assert.deepEqual(out, PRESETS.lightRain.look);
  blendLook(out, PRESETS.sunny.look, PRESETS.lightRain.look, 0.5);
  assert(out.rain > 0 && out.rain < PRESETS.lightRain.look.rain);
}

// the weather system: start, force, blend, scheduled change
{
  const w = new WeatherSystem(seeded(3));
  const first = w.startBattle();
  assert(WEATHER_NAMES.includes(first));
  assert.equal(w.current, first);
  assert.deepEqual(w.gameplay, defaultGameplay());
  const look = w.look, gameplay = w.gameplay;
  w.forced = 'foggy';
  assert.equal(w.startBattle(), 'foggy', 'forced weather wins');
  assert.equal(w.changeAt, Infinity, 'forced weather never changes by itself');
  w.set('lightRain');
  assert.equal(w.target, 'lightRain');
  for (let i = 0; i < 60 * (CHANGE_SECONDS + 1); i++) w.update(1 / 60);
  assert.equal(w.current, 'lightRain');
  assert.equal(w.look.rain, PRESETS.lightRain.look.rain);
  assert.equal(w.look, look, 'look object is reused (no per-frame allocations)');
  assert.equal(w.gameplay, gameplay, 'gameplay object is reused');
  // a scheduled change eventually happens to a neighbour
  w.forced = null;
  let changed = 0;
  for (let b = 0; b < 30; b++) {
    const start = w.startBattle();
    if (w.changeAt === Infinity) continue;
    assert(w.changeAt >= 35 && w.changeAt <= 75, 'changes mid-match, not at the start');
    for (let i = 0; i < 60 * 100; i++) w.update(1 / 60);
    assert(PRESETS[start].next.includes(w.current), `${start} -> ${w.current} is a neighbour`);
    changed++;
  }
  assert(changed > 3, 'some battles change weather');
}

// storms flash; sunny never does
{
  const w = new WeatherSystem(seeded(9));
  w.set('storm', true);
  let max = 0;
  for (let i = 0; i < 60 * 40; i++) { w.update(1 / 60); max = Math.max(max, w.flash); }
  assert(max > 0.5, 'storm lightning flashes');
  w.set('sunny', true);
  max = 0;
  for (let i = 0; i < 60 * 30; i++) { w.update(1 / 60); max = Math.max(max, w.flash); }
  assert.equal(max, 0, 'no lightning in the sun');
}

// shared wind: eases toward the weather, stays in range, sway follows direction
{
  for (let i = 0; i < 60 * 20; i++) updateWind(1 / 60, 0.9, 0.8, -1);
  assert(wind.strength > 0.8 && wind.strength <= 0.9 + 1e-9);
  assert(wind.x < 0, 'blows toward -x');
  assert(Math.abs(Math.hypot(wind.x, wind.z) - 1) < 1e-9, 'direction is unit length');
  assert(wind.now >= wind.strength && wind.now < 2);
  assert(windSway(0, 0.3) <= 0 && Math.abs(windSway(0, 0.3)) <= 0.3 + 1e-9);
  for (let i = 0; i < 60 * 20; i++) updateWind(1 / 60, 0, 0, 1);
  assert(wind.now < 0.05, 'calm');
}
console.log('atmosphere tests passed');
