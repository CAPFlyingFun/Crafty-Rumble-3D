/*
 * LOADING SPLASH (lead, v0.1.17) — works like PocketForge's loading screen (src/loadingScreen.ts there).
 *
 * The splash itself is plain HTML at the top of index.html, so it shows the instant the page opens
 * (black background, white text, the game's name and version) — before any game code has run.
 * This file drives it:
 *
 *   • Everything the game must finish before you can play is a LOADING JOB: fonts, the 3D scene and
 *     backyard, the physics engine, the first drawn frame — and later the live GLB models
 *     (commanders, cockpit seats…). Each job is registered and marked done when it finishes:
 *
 *         const done = loading.job('Commander models');   …   done();
 *         loading.track('Commander models', loadGLB(url));      // or hand it a promise
 *
 *   • The bar fills as jobs finish (smoothly, never jumping back), with "62% · about 3 s left" and
 *     "3 of 5 ready" underneath, and the name of what it's loading now.
 *   • Like PocketForge it waits at least MIN_SECONDS (no flash on a fast phone) and at most
 *     MAX_SECONDS (a stuck download never traps you), then fades out over FADE_SECONDS.
 *   • A job that fails still counts as done (waiting won't fix it); the game shows its own error.
 *   • BACKGROUND ART: drop `splash-landscape.jpg` and `splash-portrait.jpg` into /public and they
 *     appear behind the text (the right one for how the phone is held). Until then: black.
 */
const MIN_SECONDS = 0.8,
  MAX_SECONDS = 25,
  FADE_SECONDS = 0.35;
/** Background pictures (in /public). Missing files are fine: the splash just stays black. */
const ART = { landscape: "splash-landscape.jpg", portrait: "splash-portrait.jpg" };

interface Job {
  name: string;
  done: boolean;
}
const jobs: Job[] = [];
const start = performance.now();
let shown = 0,
  closing = false,
  finished = false;
const listeners: (() => void)[] = [];

const $ = (id: string) => document.getElementById(id);

/** Register a loading job; call the returned function when it has finished (or failed). */
function job(name: string): () => void {
  const j: Job = { name, done: false };
  jobs.push(j);
  return () => {
    j.done = true;
  };
}
/** Register a promise as a loading job (it's done when the promise settles either way). */
function track<T>(name: string, p: Promise<T>): Promise<T> {
  const done = job(name);
  p.then(done, done);
  return p;
}
/** Lift the splash now (e.g. WebGL failed and the game needs to show its message). */
function finish() {
  closing = true;
}
/** Run something once the splash has gone (e.g. the first-time guide). */
function onDone(fn: () => void) {
  if (finished) fn();
  else listeners.push(fn);
}

function tick() {
  const el = $("splash");
  if (!el) return;
  const t = (performance.now() - start) / 1000,
    total = jobs.length,
    done = jobs.filter((j) => j.done).length,
    all = total > 0 && done >= total;
  // the bar: share of jobs done, but never faster than the least wait, and it only moves forward
  const target = Math.min(total ? done / total : 0, Math.min(1, t / MIN_SECONDS));
  shown = Math.max(shown, shown + (target - shown) * 0.18);
  if ((all && t >= MIN_SECONDS) || t >= MAX_SECONDS) closing = true;
  if (closing) shown = 1;

  const pct = Math.round(shown * 100),
    bar = $("splashBar"),
    nums = $("splashNums"),
    now = $("splashNow");
  if (bar) bar.style.width = pct + "%";
  if (nums) {
    // about how long is left: time per finished job × jobs still going (PocketForge's estimate)
    let eta: number | null = Math.max(0, MIN_SECONDS - t);
    if (total && done < total) eta = done > 0 ? Math.max(eta, (t / done) * (total - done)) : t > 1.5 ? null : 2;
    const left = closing ? "ready!" : eta == null ? "" : eta < 0.5 ? "almost done" : `about ${Math.ceil(eta)} s left`;
    nums.textContent = [`${pct}%`, left, total ? `${done} of ${total} ready` : ""].filter(Boolean).join("  ·  ");
  }
  if (now) {
    const next = jobs.find((j) => !j.done);
    now.textContent = closing ? "Let's rumble!" : next ? `Loading ${next.name.toLowerCase()}…` : total ? "Getting ready…" : "Loading…";
  }
  if (closing) {
    el.style.transition = `opacity ${FADE_SECONDS}s ease`;
    el.style.opacity = "0";
    el.style.pointerEvents = "none";
    setTimeout(() => {
      el.remove();
      finished = true;
      for (const fn of listeners.splice(0)) fn();
    }, FADE_SECONDS * 1000 + 30);
    return;
  }
  requestAnimationFrame(tick);
}

/** Show the background art if the pictures exist (each one fades in once it has loaded). */
function art() {
  const el = $("splash");
  if (!el) return;
  for (const [kind, file] of Object.entries(ART)) {
    const img = new Image();
    img.onload = () => {
      el.style.setProperty(`--art-${kind}`, `url("./${file}")`);
      el.classList.add(`has-${kind}`);
    };
    img.src = `./${file}`;
  }
}

export const loading = { job, track, finish, onDone };

if (typeof document !== "undefined") {
  art();
  requestAnimationFrame(tick);
}
