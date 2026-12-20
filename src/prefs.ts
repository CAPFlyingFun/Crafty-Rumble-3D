/*
 * Device preferences (lead, v0.1.15): Settings → Controls and Sound.
 * Kept under their own localStorage key (like the graphics settings) so the save format and save
 * codes stay the same — these belong to the phone, not to your progress.
 */
export interface Prefs {
  /** Effects and music volume, 0–100. */
  sfx: number;
  music: number;
  /** Battle button size. */
  buttons: "small" | "medium" | "large";
  /** Left-handed: drive buttons on the right, TOOL/BOOST on the left. */
  lefty: boolean;
  /** Buzz when your machine takes a big hit (phones that allow it from a web page; iPhones don't). */
  vibrate: boolean;
}
const KEY = "crafty-rumble-prefs";
const DEFAULTS: Prefs = { sfx: 80, music: 45, buttons: "medium", lefty: false, vibrate: true };

let prefs: Prefs = load();
function load(): Prefs {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      sfx: num(o.sfx, DEFAULTS.sfx),
      music: num(o.music, DEFAULTS.music),
      buttons: ["small", "medium", "large"].includes(o.buttons) ? o.buttons : DEFAULTS.buttons,
      lefty: o.lefty === true,
      vibrate: o.vibrate !== false,
    };
  } catch {
    return { ...DEFAULTS };
  }
}
const num = (v: unknown, d: number) => (typeof v === "number" && v >= 0 && v <= 100 ? v : d);

export const getPrefs = (): Readonly<Prefs> => prefs;
export function setPref<K extends keyof Prefs>(k: K, v: Prefs[K]) {
  prefs = { ...prefs, [k]: v };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* private mode: keep it for this visit */
  }
  applyBodyPrefs();
}
/** Battle button size and handedness live on <body> as CSS hooks (see style.css). */
export function applyBodyPrefs() {
  const b = document.body;
  b.dataset.buttons = prefs.buttons;
  b.classList.toggle("lefty", prefs.lefty);
}
/** Can this browser buzz at all? (iPhone Safari can't, from a web page.) */
export const canVibrate = () => typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
export function buzz(ms: number) {
  if (prefs.vibrate && canVibrate()) navigator.vibrate(ms);
}
