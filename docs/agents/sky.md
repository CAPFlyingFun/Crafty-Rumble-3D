# Agent `sky` — procedural sky, weather & atmosphere (v0.1.11 batch)

## What I built (`src/atmosphere/`)
| File | What it does |
|---|---|
| `presets.ts` | 9 weather looks (sunny, clear, partlyCloudy, goldenHour, windy, overcast, lightRain, storm, foggy): sky colours, clouds, sun light, sky light, exposure, fog, mist, rain, lightning, floating specks, wind. Weighted random pick (~70% nice weather, storms rare), "natural next weather" table, alias parser (`rain`, `golden`, `fog`…), allocation-free blending. **`gameplay` = { grip, visibility, enginePower, cooling, windPush } — all 1.0 for now**, documented for later. Pure, no WebGL. |
| `weather.ts` | `WeatherSystem`: picks weather per battle, ~45% of battles slowly change once (35–75 s in, 14 s blend) to a neighbouring weather, lightning flicker, drives the wind. Pure, unit-tested. |
| `wind.ts` | The ONE shared `wind` object `{x, z, strength, gust, now, speed, time}` + `windSway(x, max)` helper for grass/flags/debris. Other agents just import and read it. |
| `sky.ts` | Sky shader adapted from the owner's TOTL/GDM `proceduralSky.ts` (gradient, sun glow, sun disc, fbm clouds lit toward the sun, silver lining, lightning). Because our arena camera is **orthographic**, each pixel makes a "pretend direction" from its screen position; sun is screen-fixed (infinitely far), clouds drift with wind + slight camera parallax. One full-screen triangle drawn **after** opaque scenery at the far plane → covered pixels cost nothing. |
| `effects.ts` | Rain streaks (slanted by wind) + splash rings on the dirt strip, floating motes (pollen / dust / tumbling fluff in wind), two mist banks (behind the fighters only, never in front), cloud shadows (screen multiply that skips the sky). Every effect = 1 draw call with static geometry, animated entirely in the vertex shader (CPU sends a few uniforms; nothing allocated per frame). |
| `index.ts` | `Atmosphere`: owns all of the above, sets sun/hemisphere light colours+intensity, exposure, fog (one reused `T.Fog`), sun direction (`sunOffset`, lower at golden hour). `setActive(on)` restores the exact Workshop/Home lights when leaving the arena. `setQuality('low'|'med'|'high')`: low = no clouds (gradient+sun only), no splashes/cloud shadows, 30% rain, 35% specks. `setWeather(name)` / `clearForcedWeather()`. |

Draw calls added in the arena: sky 1, cloud shadows 1, motes 1, rain 1 + splashes 1 (only when raining), mist 2 (only in mist/rain/fog). The old painted backdrop plane was removed (−1).

## Files touched outside my folder
- `src/view.ts` — marked `// ── sky: … ──` blocks only: import, hemi light kept in a field, `Atmosphere` created after the sun, old `makeSky()` + backdrop plane removed, `setMode` → `atmosphere.setActive()`, `setMatch` → `atmosphere.startBattle()`, arena sun position from `atmosphere.sunOffset()`, and per-frame `atmosphere.setQuality()` (from `detail`: <0.6 low, <0.85 med, else high) + `atmosphere.update()` just before rendering.
- `package.json` — `npm test` also runs `tests/atmosphere.test.ts`.
- `tests/atmosphere.test.ts` (new) — preset completeness, gameplay all 1.0, fog never covers the machines, weighted pick (nice weather dominates, every preset possible, storms rare), aliases, exact blending, forced weather, mid-match change goes to a neighbour, no per-frame object replacement, lightning only in storms, wind range/direction/calming.

## Debug / testing hooks
- URL: `index.html?weather=rain` (any preset or alias: `storm`, `golden`, `fog`, `cloudy`, `windy`, `clear`, `sunny`, `partlyCloudy`) forces that weather for every battle.
- Console: `__sky.setWeather('storm')` (instant), `__sky.setWeather('rain', false)` (14 s blend), `__sky.clearForcedWeather()`, `__sky.weather.preset.label/icon`, `__sky.gameplay`, `__sky.wind`.

## ⚠️ Lead: the sky is currently hidden by the scenery
With the tilted orthographic arena camera (pos y+3, z 12 looking 16° down), anything behind the dirt strip rises on screen: the far ground plane (`far`, z −20…−2 in `buildEnv`), the 35 tree billboards (2.9–7.7 tall) and the hill silhouettes cover the **whole** top of the screen, so in a normal battle you see no sky at all — only the lighting, fog/haze, mist, rain, specks and cloud shadows. Screenshots marked `skyonly` hide `buildEnv`'s group to show what the sky looks like. Suggest the **env** agent ends the far ground around z ≈ −8, keeps background trees/hills short (top of screen at z=−5 is only ~y 1.5), or makes them sparse, so a band of sky shows above the backyard. No camera change needed. `atmosphere.weather.look.fog/horizon` can be used to tint distant scenery if env wants (fog already hazes it).

## Ideas for the lead / other agents
- HUD chip: `__sky.weather.preset.icon + label` ("🌦️ Light rain") — UI agent could show it at match start.
- Grass sway (env): read `wind` / `windSway()`; debris/smoke (weapons): drift by `wind.x * wind.speed * dt`.
- Gameplay later: wire `atmosphere.gameplay.grip` into wheel friction, `visibility` into AI sight.
- Home is the approved midnight stage, so I left it untouched (no sky there).

## Known issues
- Golden hour is warm-tinted across the whole scene by design; tweak `goldenHour.look` in `presets.ts` if too orange.
- Cloud shadows are screen-anchored in y (world-anchored in x), fine for the side view.
- SwiftShader screenshots run ~17–21 FPS (software GL), same as before the change.

## Screenshots (`/home/claude/shots/sky/`)
`base-arena.png` (before), `v1-sunny.png`, `v2-goldenHour.png`, `v1-lightRain.png`, `v1-foggy.png`, `v4-partlyCloudy.png`, `v4-windy.png`, `v4-storm.png`; sky visible with scenery hidden: `v3-skyonly-sunny.png`, `v3-skyonly-partlyCloudy.png`, `v2-skyonly-goldenHour.png`, `v4-skyonly-storm.png`, `v4-skyonly-overcast.png`. Scripts: `/home/claude/sky-scripts/shot.mjs`, `demo.mjs`.
