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
  /** v0.1.25 battle camera: side, chase, first person (fpv), arena or the auto director. */
  camView: CamView;
  /** v0.1.25 first person: level the horizon and smooth the bounce (keeps the cockpit's position). */
  fpvStable: boolean;
  /** v0.1.25 camera shake 0–100 (60 = the game's normal amount). */
  shake: number;
  /** v0.1.30 battle ground: mix (rotates), always flat, or always hills. */
  arena: ArenaMode;
}
import type { ArenaMode } from "./arenas";
import type { CamView } from "./cameraRig";
// (kept here, not imported from cameraRig: prefs load at startup, before modules that import the catalog)
const CAM_VIEWS: CamView[] = ["side", "chase", "fpv", "arena", "director"];
const isView = (v: unknown): v is CamView => typeof v === "string" && (CAM_VIEWS as string[]).includes(v);
const SHAKE_DEFAULT = 60;
const KEY = "crafty-rumble-prefs";
const DEFAULTS: Prefs = { sfx: 80, music: 45, buttons: "medium", lefty: false, vibrate: true, camView: "side", fpvStable: false, shake: SHAKE_DEFAULT, arena: "mix" };
const isArena = (v: unknown): v is ArenaMode => v === "mix" || v === "flat" || v === "hills";

// (v0.1.25 fix: `num` must exist BEFORE load() runs. It used to be declared below, so load() threw and every
// phone setting — sound, buttons, handedness — quietly came back as the default after a reload.)
const num = (v: unknown, d: number) => (typeof v === "number" && v >= 0 && v <= 100 ? v : d);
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
      camView: isView(o.camView) ? o.camView : DEFAULTS.camView,
      fpvStable: o.fpvStable === true,
      shake: num(o.shake, DEFAULTS.shake),
      // (someone who had switched the old experimental hills on keeps getting hills until they choose otherwise)
      arena: isArena(o.arena) ? o.arena : localStorage.getItem("cr-exp-hills") === "1" ? "hills" : DEFAULTS.arena,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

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
