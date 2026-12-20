// ============================================================================
// presets.ts -- WHAT EACH KIND OF WEATHER LOOKS LIKE (pure data + pure maths).
//
// Crafty Rumble 3D's battles happen in a backyard: our machines are tiny, so
// the sky is huge, a dust speck is the size of a pebble and a raindrop is a
// water balloon. Every weather "preset" below is one complete look: the sky's
// colours, the clouds, the sun and sky light, the haze (fog), the rain, the
// floating specks (pollen / dust / seed fluff) and the wind.
//
// Adapted from the owner's own procedural sky (TOTL-Legacy-of-the-Harvest /
// Galaxy-Defenders-Motherlands `proceduralSky.ts`): the same idea of a few
// colour stops blended smoothly, the same cloud + sun-glow shader (see sky.ts).
// There the stops were "times of day"; here they are "kinds of weather".
//
// Nothing in this file touches WebGL, so the unit tests can run it in Node.
// Colours are plain 0xRRGGBB numbers (as a paint program shows them).
// ============================================================================

/** Every weather the arena knows. */
export type WeatherName =
  | 'clear'
  | 'sunny'
  | 'partlyCloudy'
  | 'overcast'
  | 'lightRain'
  | 'storm'
  | 'windy'
  | 'foggy'
  | 'goldenHour';

/**
 * Weather -> gameplay hooks. ALL 1.0 FOR NOW (weather is visual only).
 * Later a system can read these to make weather matter, e.g.
 *  - grip:        multiply wheel friction (rain 0.85 = a bit slippery)
 *  - visibility:  multiply AI sight range / aim (fog 0.7)
 *  - enginePower: multiply motor torque (hot sun, cold...)
 *  - cooling:     multiply tool/energy recovery (rain cools motors = 1.1)
 *  - windPush:    multiply a sideways push on light machines (windy)
 * Nothing reads them yet, so changing them today does nothing.
 */
export interface WeatherGameplay {
  grip: number;
  visibility: number;
  enginePower: number;
  cooling: number;
  windPush: number;
}

/** The neutral gameplay values (what every preset uses today). */
export function defaultGameplay(): WeatherGameplay {
  return { grip: 1, visibility: 1, enginePower: 1, cooling: 1, windPush: 1 };
}

/** One complete look. Every number is blended smoothly when the weather changes. */
export interface WeatherLook {
  /** Sky gradient: straight up, and at the horizon. */
  zenith: number;
  horizon: number;
  /** The warm glow round the sun (and along the horizon at golden hour) and how strong. */
  glow: number;
  glowAmount: number;
  /** The sun's disc colour and how visible it is (0 hidden behind cloud .. 1 bright). */
  sun: number;
  sunVisible: number;
  /** Clouds: how much of the sky (0..1), their lit and shaded colours, how puffy vs. flat (0 wispy .. 1 thick). */
  cloudCover: number;
  cloudLit: number;
  cloudShade: number;
  cloudThick: number;
  /** The SUN LIGHT (the shadow-casting light): colour, strength, and its height (0 low/long shadows .. 1 high). */
  keyColour: number;
  keyIntensity: number;
  keyHeight: number;
  /** The SKY LIGHT (hemisphere): colour from above, from the ground, and strength. */
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  /** Renderer exposure (how bright the whole picture is). */
  exposure: number;
  /** The haze: colour and where it starts and is full (world units from the camera; machines are ~12 away). */
  fog: number;
  fogNear: number;
  fogFar: number;
  /** A soft mist band drifting along behind the fighters (0 none .. 1 thick). */
  mist: number;
  /** Rain: 0 none .. 1 heavy. Lightning flashes: 0 none .. 1 often. */
  rain: number;
  lightning: number;
  /** Floating specks (pollen in the sun, dust, seed fluff in the wind): how many (0..1), their colour. */
  motes: number;
  moteColour: number;
  /** Wind: strength 0 calm .. 1 gale, and how gusty (0 steady .. 1 gusty). */
  wind: number;
  gustiness: number;
}

export interface WeatherPreset {
  name: WeatherName;
  /** What the player could be shown ("Sunny") and a matching emoji, for a HUD chip later. */
  label: string;
  icon: string;
  /** How often a battle starts with it (bigger = more often). Weighted toward nice weather. */
  weight: number;
  /** What it may slowly turn into during a match (a natural next step: clouds gather, rain clears...). */
  next: WeatherName[];
  look: WeatherLook;
  gameplay: WeatherGameplay;
}

// The SUNNY look is the reference: every other look starts from it and changes a few things.
const SUNNY: WeatherLook = {
  zenith: 0x3b86d6, horizon: 0xbfe2ee, glow: 0xfff1cc, glowAmount: 0.35, sun: 0xfff6e0, sunVisible: 1,
  cloudCover: 0.32, cloudLit: 0xffffff, cloudShade: 0xc5d3e4, cloudThick: 0.75,
  keyColour: 0xffeccb, keyIntensity: 2.8, keyHeight: 0.75,
  hemiSky: 0xd6ebf7, hemiGround: 0x76694a, hemiIntensity: 2.1, exposure: 1.12,
  fog: 0xc4dbe0, fogNear: 20, fogFar: 52, mist: 0,
  rain: 0, lightning: 0, motes: 0.55, moteColour: 0xfff3c4, wind: 0.25, gustiness: 0.3,
};
const look = (changes: Partial<WeatherLook>): WeatherLook => ({ ...SUNNY, ...changes });

/** THE PRESETS. Order doesn't matter; `weight` decides how often each one starts a battle. */
export const PRESETS: Record<WeatherName, WeatherPreset> = {
  sunny: {
    name: 'sunny', label: 'Sunny', icon: '☀️', weight: 3.2, next: ['partlyCloudy', 'windy', 'clear'],
    look: SUNNY, gameplay: defaultGameplay(),
  },
  clear: {
    name: 'clear', label: 'Clear skies', icon: '🌤️', weight: 2.2, next: ['sunny', 'partlyCloudy'],
    look: look({ zenith: 0x2f7ed4, horizon: 0xcde8ef, cloudCover: 0.1, glowAmount: 0.25, motes: 0.35, wind: 0.15 }),
    gameplay: defaultGameplay(),
  },
  partlyCloudy: {
    name: 'partlyCloudy', label: 'Partly cloudy', icon: '⛅', weight: 3, next: ['overcast', 'sunny', 'windy'],
    look: look({
      zenith: 0x4a8bcf, horizon: 0xc7dde6, cloudCover: 0.5, cloudShade: 0xaebdd0, keyIntensity: 2.5,
      hemiIntensity: 2.15, motes: 0.35, wind: 0.35,
    }),
    gameplay: defaultGameplay(),
  },
  goldenHour: {
    name: 'goldenHour', label: 'Golden hour', icon: '🌅', weight: 1.6, next: ['clear', 'partlyCloudy'],
    look: look({
      zenith: 0x5778c0, horizon: 0xffcb8a, glow: 0xff9a52, glowAmount: 1, sun: 0xffc27a,
      cloudCover: 0.4, cloudLit: 0xffc79a, cloudShade: 0x9a7f9e, cloudThick: 0.55,
      keyColour: 0xffc68c, keyIntensity: 2.5, keyHeight: 0.3,
      hemiSky: 0xe4dcd6, hemiGround: 0x5e5040, hemiIntensity: 1.9, exposure: 1.1,
      fog: 0xe6c3a4, fogNear: 18, fogFar: 46, motes: 0.75, moteColour: 0xffd08a, wind: 0.15,
    }),
    gameplay: defaultGameplay(),
  },
  windy: {
    name: 'windy', label: 'Windy', icon: '🌬️', weight: 1.2, next: ['partlyCloudy', 'sunny'],
    look: look({
      zenith: 0x4683c9, horizon: 0xcfe0e6, cloudCover: 0.5, cloudThick: 0.35, keyIntensity: 2.6,
      motes: 0.9, moteColour: 0xf2ecd8, wind: 0.95, gustiness: 0.8,
    }),
    gameplay: defaultGameplay(),
  },
  overcast: {
    name: 'overcast', label: 'Overcast', icon: '☁️', weight: 1, next: ['lightRain', 'partlyCloudy'],
    look: look({
      zenith: 0x7f90a3, horizon: 0xc9d1d6, glowAmount: 0.05, sunVisible: 0.15,
      cloudCover: 0.92, cloudLit: 0xe4e8ec, cloudShade: 0x8a96a6, cloudThick: 0.4,
      keyColour: 0xe8eef4, keyIntensity: 1.25, keyHeight: 0.8,
      hemiSky: 0xd4dde4, hemiGround: 0x6a6656, hemiIntensity: 2.6, exposure: 1.1,
      fog: 0xbcc6cc, fogNear: 18, fogFar: 44, motes: 0.15, wind: 0.4,
    }),
    gameplay: defaultGameplay(),
  },
  lightRain: {
    name: 'lightRain', label: 'Light rain', icon: '🌦️', weight: 0.9, next: ['overcast', 'storm', 'partlyCloudy'],
    look: look({
      zenith: 0x66778b, horizon: 0xa9b5be, glowAmount: 0, sunVisible: 0,
      cloudCover: 1, cloudLit: 0xc2cad2, cloudShade: 0x68778a, cloudThick: 0.55,
      keyColour: 0xd6e0ea, keyIntensity: 0.9, keyHeight: 0.85,
      hemiSky: 0xbac7d2, hemiGround: 0x4f4c42, hemiIntensity: 2.4, exposure: 1.08,
      fog: 0x9eabb6, fogNear: 16, fogFar: 38, mist: 0.35, rain: 0.55, motes: 0, wind: 0.45, gustiness: 0.5,
    }),
    gameplay: defaultGameplay(),
  },
  storm: {
    name: 'storm', label: 'Thunderstorm', icon: '⛈️', weight: 0.35, next: ['lightRain'],
    look: look({
      zenith: 0x3a4556, horizon: 0x7d8796, glowAmount: 0, sunVisible: 0,
      cloudCover: 1, cloudLit: 0x9aa4b4, cloudShade: 0x3a4250, cloudThick: 0.85,
      keyColour: 0xc4d0e0, keyIntensity: 0.7, keyHeight: 0.85,
      hemiSky: 0x9aa8b8, hemiGround: 0x3c3a34, hemiIntensity: 2.2, exposure: 1.05,
      fog: 0x6f7c8a, fogNear: 15, fogFar: 34, mist: 0.45, rain: 1, lightning: 1, motes: 0, wind: 0.75, gustiness: 0.9,
    }),
    gameplay: defaultGameplay(),
  },
  foggy: {
    name: 'foggy', label: 'Foggy', icon: '🌫️', weight: 0.8, next: ['overcast', 'partlyCloudy'],
    look: look({
      zenith: 0xa4b2bd, horizon: 0xdde3e4, glow: 0xfff6e2, glowAmount: 0.3, sunVisible: 0.35,
      cloudCover: 0.7, cloudLit: 0xeef1f2, cloudShade: 0xb6c0c8, cloudThick: 0.2,
      keyColour: 0xf4f2ea, keyIntensity: 1.4, keyHeight: 0.7,
      hemiSky: 0xe2e8ea, hemiGround: 0x77725f, hemiIntensity: 2.5, exposure: 1.1,
      // (fogNear stays above ~14 so the machines, ~12 from the camera, always stay crisp)
      fog: 0xd3dadc, fogNear: 14, fogFar: 30, mist: 1, motes: 0.2, moteColour: 0xffffff, wind: 0.1, gustiness: 0.1,
    }),
    gameplay: defaultGameplay(),
  },
};

export const WEATHER_NAMES = Object.keys(PRESETS) as WeatherName[];

/** Short names people (and the `?weather=` URL switch) may use. */
const ALIASES: Record<string, WeatherName> = {
  rain: 'lightRain', lightrain: 'lightRain', drizzle: 'lightRain', thunder: 'storm', thunderstorm: 'storm',
  cloudy: 'overcast', partly: 'partlyCloudy', partlycloudy: 'partlyCloudy', golden: 'goldenHour',
  goldenhour: 'goldenHour', sunset: 'goldenHour', fog: 'foggy', wind: 'windy', sun: 'sunny',
};

/** Turns a name like "rain", "golden" or "partlyCloudy" into a WeatherName (null if unknown). */
export function parseWeather(text: string | null | undefined): WeatherName | null {
  if (!text) return null;
  if ((PRESETS as Record<string, WeatherPreset>)[text]) return text as WeatherName;
  const key = text.toLowerCase().replace(/[^a-z]/g, '');
  const found = WEATHER_NAMES.find(n => n.toLowerCase() === key);
  return found ?? ALIASES[key] ?? null;
}

/**
 * Picks the weather for a new battle, weighted toward nice weather.
 * `random` returns 0..1 (pass a seeded one in tests); `avoid` skips the last battle's weather sometimes
 * so the same look doesn't repeat too often.
 */
export function pickWeather(random: () => number = Math.random, avoid?: WeatherName): WeatherName {
  const names = WEATHER_NAMES.filter(n => n !== avoid);
  const total = names.reduce((s, n) => s + PRESETS[n].weight, 0);
  let r = random() * total;
  for (const n of names) {
    r -= PRESETS[n].weight;
    if (r < 0) return n;
  }
  return names[names.length - 1];
}

/** What the weather may become next during a match (one of its natural neighbours). */
export function nextWeather(current: WeatherName, random: () => number = Math.random): WeatherName {
  const options = PRESETS[current].next;
  return options[Math.min(options.length - 1, Math.floor(random() * options.length))];
}

// ---- blending two looks (numbers, and colours channel by channel) -------------------------------------------------

/** Mixes two 0xRRGGBB colours (t = 0 gives a, 1 gives b). */
export function mixHex(a: number, b: number, t: number): number {
  const ch = (shift: number) => {
    const x = (a >> shift) & 255, y = (b >> shift) & 255;
    return Math.round(x + (y - x) * t) & 255;
  };
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/** Which WeatherLook fields are colours (blended per channel) -- the rest are plain numbers. */
const COLOUR_KEYS: ReadonlySet<keyof WeatherLook> = new Set<keyof WeatherLook>([
  'zenith', 'horizon', 'glow', 'sun', 'cloudLit', 'cloudShade', 'keyColour', 'hemiSky', 'hemiGround', 'fog', 'moteColour',
]);
const LOOK_KEYS = Object.keys(SUNNY) as (keyof WeatherLook)[];

/** A fresh copy of a look (to fill again and again with `blendLook`, so nothing new is made each frame). */
export function copyLook(from: WeatherLook): WeatherLook {
  return { ...from };
}

/** Fills `out` with the mix of looks a and b (t 0..1). No allocations. */
export function blendLook(out: WeatherLook, a: WeatherLook, b: WeatherLook, t: number): WeatherLook {
  const o = out as unknown as Record<string, number>;
  const A = a as unknown as Record<string, number>, B = b as unknown as Record<string, number>;
  // (exactly b at the end of a change, so the settled weather has its preset's exact numbers)
  if (t >= 1) for (const k of LOOK_KEYS) o[k] = B[k];
  else for (const k of LOOK_KEYS) o[k] = COLOUR_KEYS.has(k) ? mixHex(A[k], B[k], t) : A[k] + (B[k] - A[k]) * t;
  return out;
}

/** Smooth 0..1 ease (slow start, slow end) used for weather changes. */
export const smooth01 = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};
