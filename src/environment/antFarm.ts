/**
 * 🐜 Ant farm life (v0.1.26) — a small, independent ant colony living in the soil face behind the ant-farm glass.
 *
 * Joshua: "The ants should go about their normal lives and react to activity around them."
 *
 * Two halves:
 *   AntColony — pure logic, no drawing (tested headless): a tunnel GRAPH (nodes + edges), the ants and their jobs,
 *               slow digging that grows the tunnels, and reactions to the battle (impacts, digging, machines).
 *   AntFarm   — the look: ONE canvas texture with the tunnels painted on it (only the changed bits are repainted),
 *               and the ants drawn with InstancedMeshes (body, right legs, left legs, cargo): 4 draw calls in all,
 *               whatever the number of ants.
 *
 * The colony never touches physics or the battle. It only READS: the ground height, the battle's effect notes
 * (match.fx: hits, crashes, digs…) and where the two machines are.
 *
 * Coordinates: the soil face is the vertical plane z = faceZ (the front cut of the ground). Everything here lives
 * in that plane: x along the arena, y up. Tunnels are drawn on the plane, ants walk just in front of it.
 */
import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { FxEvent } from '../fx/events';

// ─────────────────────────────────────────── tuning ───────────────────────────────────────────
/** How many ants each graphics tier may show (perf.ts quality levels). */
export const ANT_CAP = { high: 40, medium: 24, low: 10 } as const;
export type AntTier = keyof typeof ANT_CAP;
/** Where the colony may dig (x), kept inside the arena walls. */
const X_MIN = -12.6,
  X_MAX = 12.6;
/** Tunnels stay at least this far under the lowest ground (so they never poke out of the hills). */
const TOP_GAP = 0.5;
/** …and no deeper than this under it (deeper is off-screen anyway). */
const MAX_DEPTH = 2.0;
/** Tunnel widths (units). An ant is ~0.13 long and ~0.05 tall. */
const GALLERY_W = 0.13,
  SHAFT_W = 0.12;
/** Walking speed (units / s) and how much faster an alarmed ant runs. */
const WALK = 0.17,
  HURRY = 2.5;
/** The total length of tunnel the colony may dig before it only does upkeep (keeps the face readable). */
const MAX_TUNNEL = 70;
/** A new entrance can open where a crater comes within this of a tunnel. */
const CRATER_REACH = 0.9;
const MAX_ENTRANCES = 6;
/** Ant size (nose to tail) and the stride the legs take per gait cycle (matched to the leg swing, so feet don't skate). */
export const ANT_LEN = 0.16;
const STRIDE = 0.096; // scales with the ant (0.6 × its length)

// ─────────────────────────────────────────── small helpers ───────────────────────────────────────────
/** A tiny seeded random (mulberry32) so a colony layout is the same every time for the same seed. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** Is any of xs within r of x? (a plain loop: called every frame) */
function near(xs: readonly number[], x: number, r: number) {
  for (let i = 0; i < xs.length; i++) if (Math.abs(xs[i] - x) < r) return true;
  return false;
}

// ─────────────────────────────────────────── the colony (logic only) ───────────────────────────────────────────
export type NodeKind = 'surface' | 'tunnel' | 'chamber';
export type Room = 'nest' | 'food' | 'rubbish';
export interface AntNode {
  x: number;
  y: number;
  kind: NodeKind;
  /** chambers: their size (half width / half height) and use */
  rx?: number;
  ry?: number;
  room?: Room;
  /** neighbour node ids */
  links: number[];
}
export interface AntEdge {
  a: number;
  b: number;
  w: number; // tunnel width
}
export type Job = 'forage' | 'dig' | 'nurse' | 'patrol' | 'rest' | 'flee';
export type Cargo = 0 | 1 | 2; // nothing / a crumb / a dirt pellet
export interface Ant {
  x: number;
  y: number;
  /** +1 facing right, -1 facing left */
  face: number;
  /** body tilt along the path (radians, + = nose up) */
  pitch: number;
  /** gait clock (radians): advances with distance walked, so stopping = feet stop */
  walkT: number;
  job: Job;
  /** node ids still to walk to (the first one is the next target) */
  path: number[];
  /** on the surface: walking along the ground toward this x (NaN = not on the surface) */
  surfaceTo: number;
  /** seconds left in the current pause (digging, resting, tending eggs, picking up) */
  wait: number;
  /** what happens when the path / pause ends */
  next: 'none' | 'toSurface' | 'pickCrumb' | 'toStore' | 'dropFood' | 'digHere' | 'toRubbish' | 'dropDirt' | 'tend' | 'done';
  cargo: Cargo;
  /** seconds of alarm left (runs faster) */
  alarm: number;
  /** the entrance surface node an outside trip uses */
  door: number;
  /** id of the tip node being dug (dig job) */
  tip: number;
  /** last node reached (for replanning) */
  at: number;
  /** slower updates while far off-screen: dt saved up */
  lag: number;
}

/** What the drawing side wants to know about (so it can repaint just that). */
export interface PaintOps {
  tunnel(x0: number, y0: number, x1: number, y1: number, w: number): void;
  chamber(x: number, y: number, rx: number, ry: number): void;
  dot(x: number, y: number, r: number, kind: 'egg' | 'crumb' | 'dirt'): void;
  /** the ground dropped here: wipe paint above the new ground between x0…x1 */
  clip(x0: number, x1: number): void;
}

export class AntColony {
  nodes: AntNode[] = [];
  edges: AntEdge[] = [];
  ants: Ant[] = [];
  /** surface nodes that are doorways, and how long each is blocked (a machine is parked on it) */
  doors: number[] = [];
  blocked = new Map<number, number>();
  /** crumbs lying on the surface (x) waiting for a forager */
  crumbs: number[] = [];
  /** tunnel tips that may be dug longer (node ids) */
  tips: number[] = [];
  food = 0;
  rubbish = 0;
  dug = 0; // total tunnel length
  time = 0;
  cap: number = ANT_CAP.high;
  private rand: () => number;
  /** dig events per 0.5-unit bucket (a crater forms where they pile up) */
  private digHeat = new Map<number, number>();
  private crumbTimer = 0;

  constructor(
    /** ground height at x (the arena's surface) */
    public ground: (x: number) => number,
    seed = 7,
    tier: AntTier = 'high',
    /** the painter (optional: headless tests run without one) */
    public paint: PaintOps | null = null,
  ) {
    this.rand = rng(seed);
    this.cap = ANT_CAP[tier];
    this.build();
    for (let i = 0; i < this.cap; i++) this.spawn();
  }

  // ── the layout ──────────────────────────────────────────────────────────────────────────────
  /** Lowest ground over the colony's width: every tunnel sits under it. */
  datum() {
    let d = Infinity;
    for (let x = X_MIN - 0.5; x <= X_MAX + 0.5; x += 0.25) d = Math.min(d, this.ground(x));
    return d;
  }
  private addNode(n: Omit<AntNode, 'links'>) {
    this.nodes.push({ ...n, links: [] });
    return this.nodes.length - 1;
  }
  private link(a: number, b: number, w = GALLERY_W) {
    const A = this.nodes[a],
      B = this.nodes[b];
    A.links.push(b);
    B.links.push(a);
    this.edges.push({ a, b, w });
    this.dug += Math.hypot(A.x - B.x, A.y - B.y);
    this.paint?.tunnel(A.x, A.y, B.x, B.y, w);
  }
  /** A meandering gallery from x0 to x1 around depth y; returns its node ids in order. */
  private gallery(x0: number, x1: number, y: number, step = 1.5) {
    const ids: number[] = [];
    const n = Math.max(1, Math.round((x1 - x0) / step));
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n + (i && i < n ? (this.rand() - 0.5) * 0.5 : 0);
      ids.push(this.addNode({ x, y: y + (this.rand() - 0.5) * 0.22, kind: 'tunnel' }));
      if (i) this.link(ids[i - 1], ids[i]);
    }
    return ids;
  }
  private nearest(x: number, y: number, kinds: NodeKind[] = ['tunnel', 'chamber']) {
    let best = -1,
      bd = Infinity;
    this.nodes.forEach((n, i) => {
      if (!kinds.includes(n.kind)) return;
      const d = Math.hypot(n.x - x, (n.y - y) * 1.5);
      if (d < bd) (bd = d), (best = i);
    });
    return best;
  }
  /** A doorway: a surface node at x and a shaft down to the nearest tunnel node. */
  addDoor(x: number) {
    const near = this.nearest(x, this.ground(x) - 1);
    if (near < 0) return -1;
    const s = this.addNode({ x, y: this.ground(x), kind: 'surface' });
    // the shaft bends half way so it looks dug, not drilled
    const t = this.nodes[near];
    const mid = this.addNode({ x: (x + t.x) / 2 + (this.rand() - 0.5) * 0.3, y: (this.ground(x) + t.y) / 2, kind: 'tunnel' });
    this.link(s, mid, SHAFT_W);
    this.link(mid, near, SHAFT_W);
    this.doors.push(s);
    return s;
  }
  private chamber(x: number, y: number, rx: number, ry: number, room: Room, joinTo: number) {
    const c = this.addNode({ x, y, kind: 'chamber', rx, ry, room });
    this.paint?.chamber(x, y, rx, ry);
    this.link(joinTo, c);
    return c;
  }
  /** The starting colony: two galleries, ramps, three doorways and the three rooms. */
  private build() {
    const D = this.datum(),
      y1 = D - TOP_GAP - 0.1,
      y2 = D - TOP_GAP - 0.75,
      y3 = D - TOP_GAP - 1.4;
    const g1 = this.gallery(-10.5, 10.5, y1, 1.7);
    const g2 = this.gallery(-6, 7.5, y2, 1.6);
    // ramps between the levels (slanted, like real ant tunnels)
    for (const f of [0.2, 0.55, 0.85]) {
      const a = g1[Math.round(f * (g1.length - 1))],
        b = this.nearest(this.nodes[a].x + 0.6, y2, ['tunnel']);
      if (b >= 0 && !this.nodes[a].links.includes(b)) this.link(a, b);
    }
    // the rooms: the nest deep down, the food store and the rubbish heap higher up
    const nestJoin = g2[Math.round(g2.length * 0.35)];
    const ramp = this.addNode({ x: this.nodes[nestJoin].x - 0.5, y: (y2 + y3) / 2, kind: 'tunnel' });
    this.link(nestJoin, ramp);
    this.chamber(this.nodes[ramp].x - 0.6, y3, 0.62, 0.2, 'nest', ramp);
    const foodJoin = g2[Math.round(g2.length * 0.8)];
    this.chamber(this.nodes[foodJoin].x + 0.2, y2 - 0.35, 0.48, 0.17, 'food', foodJoin);
    const rubJoin = g1[g1.length - 2];
    this.chamber(this.nodes[rubJoin].x + 0.3, y1 - 0.3, 0.42, 0.15, 'rubbish', rubJoin);
    // doorways
    for (const x of [-8 + this.rand(), 1 + this.rand(), 7.5 + this.rand()]) this.addDoor(x);
    // eggs in the nest
    const nest = this.room('nest');
    for (let i = 0; i < 7; i++) this.paint?.dot(nest.x + (this.rand() - 0.5) * 0.8, nest.y - 0.1 + this.rand() * 0.05, 0.022, 'egg');
    this.tips = this.nodes.map((_, i) => i).filter((i) => this.nodes[i].kind === 'tunnel' && this.nodes[i].links.length === 1);
    // a free gallery end to dig from, if the layout made none
    if (!this.tips.length) this.tips.push(g2[0]);
  }
  room(r: Room) {
    return this.nodes.find((n) => n.room === r)!;
  }
  roomId(r: Room) {
    return this.nodes.findIndex((n) => n.room === r);
  }
  /** Repaint everything (after attaching to a new ground, or a new painter). */
  repaintAll() {
    if (!this.paint) return;
    for (const e of this.edges) {
      const A = this.nodes[e.a],
        B = this.nodes[e.b];
      this.paint.tunnel(A.x, A.y, B.x, B.y, e.w);
    }
    for (const n of this.nodes) if (n.kind === 'chamber') this.paint.chamber(n.x, n.y, n.rx!, n.ry!);
    const nest = this.room('nest');
    for (let i = 0; i < 7; i++) this.paint.dot(nest.x - 0.35 + i * 0.12, nest.y - 0.1, 0.022, 'egg');
    this.paint.clip(X_MIN - 1, X_MAX + 1);
  }

  // ── the ants ──────────────────────────────────────────────────────────────────────────────
  private spawn() {
    const nestId = this.roomId('nest'),
      n = this.nodes[nestId];
    this.ants.push({
      x: n.x + (this.rand() - 0.5) * n.rx!,
      y: n.y - n.ry! * 0.6,
      face: this.rand() > 0.5 ? 1 : -1,
      pitch: 0,
      walkT: this.rand() * 6,
      job: 'rest',
      path: [],
      surfaceTo: NaN,
      wait: this.rand() * 3,
      next: 'done',
      cargo: 0,
      alarm: 0,
      door: -1,
      tip: -1,
      at: nestId,
      lag: 0,
    });
  }
  /** Change how many ants live here (graphics tier). Extra ants go home; missing ones hatch in the nest. */
  setTier(tier: AntTier) {
    this.cap = ANT_CAP[tier];
    if (this.ants.length > this.cap) this.ants.length = this.cap;
    while (this.ants.length < this.cap) this.spawn();
  }
  /** Shortest path (node ids, not counting `from`) — Dijkstra on a graph of ~100 nodes; only on replans. */
  route(from: number, to: number, avoid?: Set<number>) {
    const n = this.nodes.length,
      dist = new Float64Array(n).fill(Infinity),
      prev = new Int32Array(n).fill(-1),
      done = new Uint8Array(n);
    dist[from] = 0;
    for (;;) {
      let u = -1,
        best = Infinity;
      for (let i = 0; i < n; i++) if (!done[i] && dist[i] < best) (best = dist[i]), (u = i);
      if (u < 0 || u === to) break;
      done[u] = 1;
      const U = this.nodes[u];
      for (const v of U.links) {
        if (avoid?.has(v) && v !== to) continue;
        const V = this.nodes[v],
          d = best + Math.hypot(U.x - V.x, U.y - V.y);
        if (d < dist[v]) (dist[v] = d), (prev[v] = u);
      }
    }
    if (!Number.isFinite(dist[to])) return null;
    const path: number[] = [];
    for (let v = to; v !== from; v = prev[v]) path.unshift(v);
    return path;
  }
  /** The node an ant is at or nearest to (for replanning mid-tunnel). */
  private here(a: Ant) {
    return a.path.length ? a.path[0] : a.at;
  }
  private go(a: Ant, to: number, then: Ant['next']) {
    const avoid = new Set<number>();
    for (const [d, t] of this.blocked) if (t > 0) avoid.add(d);
    const p = this.route(this.here(a), to, avoid);
    if (!p) return false;
    // walk to the node we were heading for first, then on along the route
    a.path = a.path.length ? [a.path[0], ...p.slice(p[0] === a.path[0] ? 1 : 0)] : p;
    a.next = then;
    return true;
  }
  private openDoor() {
    const open = this.doors.filter((d) => !((this.blocked.get(d) || 0) > 0));
    return open.length ? open[Math.floor(this.rand() * open.length)] : -1;
  }
  /** Pick a new job for an ant that has nothing to do (the colony's daily life). */
  private chooseJob(a: Ant) {
    a.cargo = 0;
    const r = this.rand();
    const canDig = this.dug < MAX_TUNNEL && this.tips.length;
    if (r < 0.3 && canDig) {
      a.job = 'dig';
      a.tip = this.tips[Math.floor(this.rand() * this.tips.length)];
      if (this.go(a, a.tip, 'digHere')) return;
    }
    if (r < 0.58) {
      const door = this.openDoor();
      if (door >= 0) {
        a.job = 'forage';
        a.door = door;
        if (this.go(a, door, 'toSurface')) return;
      }
    }
    if (r < 0.78) {
      a.job = 'nurse';
      if (this.go(a, this.roomId('nest'), 'tend')) return;
    }
    if (r < 0.9) {
      a.job = 'patrol';
      const inside = this.nodes.map((_, i) => i).filter((i) => this.nodes[i].kind !== 'surface');
      if (this.go(a, inside[Math.floor(this.rand() * inside.length)], 'done')) return;
    }
    a.job = 'rest';
    a.wait = 1.5 + this.rand() * 3;
    a.next = 'done';
  }
  /** A path or a pause finished: the next step of the ant's job. */
  private arrive(a: Ant) {
    switch (a.next) {
      case 'toSurface': {
        // out of the doorway and along the ground to a crumb (or a look around)
        const d = this.nodes[a.door];
        const near = this.crumbs.filter((c) => Math.abs(c - d.x) < 3);
        a.surfaceTo = clamp(near.length ? near[Math.floor(this.rand() * near.length)] : d.x + (this.rand() - 0.5) * 3, X_MIN, X_MAX);
        a.next = 'pickCrumb';
        return;
      }
      case 'pickCrumb': {
        const i = this.crumbs.findIndex((c) => Math.abs(c - a.x) < 0.15);
        if (i >= 0) this.crumbs.splice(i, 1);
        a.cargo = i >= 0 || this.rand() < 0.5 ? 1 : 0; // seeds and crumbs are found on most trips
        a.wait = 0.6;
        a.surfaceTo = this.nodes[a.door].x; // back to the doorway
        a.next = 'toStore';
        return;
      }
      case 'toStore':
        if (!Number.isNaN(a.surfaceTo)) return; // still walking back on the surface
        if (!this.go(a, this.roomId('food'), 'dropFood')) a.next = 'done';
        return;
      case 'dropFood':
        if (a.cargo === 1) {
          this.food++;
          const f = this.room('food');
          if (this.food <= 40) this.paint?.dot(f.x + (this.rand() - 0.5) * f.rx! * 1.4, f.y - f.ry! * 0.55, 0.018, 'crumb');
        }
        a.cargo = 0;
        a.wait = 0.8;
        a.next = 'done';
        return;
      case 'digHere':
        a.wait = 2 + this.rand() * 2;
        a.next = 'toRubbish';
        return;
      case 'toRubbish':
        this.digAt(a.tip);
        a.cargo = 2;
        if (!this.go(a, this.roomId('rubbish'), 'dropDirt')) a.next = 'done';
        return;
      case 'dropDirt': {
        this.rubbish++;
        const r = this.room('rubbish');
        if (this.rubbish <= 60) this.paint?.dot(r.x + (this.rand() - 0.5) * r.rx! * 1.5, r.y - r.ry! * 0.6, 0.02, 'dirt');
        a.cargo = 0;
        a.wait = 0.6;
        a.next = 'done';
        return;
      }
      case 'tend':
        a.wait = 3 + this.rand() * 4;
        a.next = 'done';
        return;
      default:
        a.job = 'rest';
        this.chooseJob(a);
    }
  }
  /** One digging session at a tip: the tunnel grows a little (and sometimes forks). */
  private digAt(tip: number) {
    if (this.dug >= MAX_TUNNEL || !this.tips.length) return;
    // another digger may have moved this tip on while this ant walked here: dig at the tip nearest to it
    if (this.nodes[tip]?.links.length !== 1) {
      const from = this.nodes[tip] ?? this.nodes[this.tips[0]];
      tip = this.tips.reduce((b, t) => (Math.hypot(this.nodes[t].x - from.x, this.nodes[t].y - from.y) < Math.hypot(this.nodes[b].x - from.x, this.nodes[b].y - from.y) ? t : b), this.tips[0]);
      if (this.nodes[tip].links.length !== 1) return;
    }
    const T0 = this.nodes[tip];
    const P = this.nodes[T0.links[0]],
      D = this.datum();
    let dx = T0.x - P.x,
      dy = T0.y - P.y;
    const len = Math.hypot(dx, dy) || 1;
    // keep going roughly the same way, wandering a little; stay under the ground and on screen
    const turn = (this.rand() - 0.5) * 0.7;
    const c = Math.cos(turn),
      s = Math.sin(turn);
    [dx, dy] = [(dx / len) * c - (dy / len) * s, (dx / len) * s + (dy / len) * c];
    const step = 0.2;
    let nx = clamp(T0.x + dx * step, X_MIN, X_MAX),
      ny = clamp(T0.y + dy * step, D - MAX_DEPTH, D - TOP_GAP);
    if (Math.hypot(nx - T0.x, ny - T0.y) < 0.05) {
      // dug into the edge of the farm: turn back the other way along x, a little deeper or shallower
      nx = clamp(T0.x - dx * step * 0.6, X_MIN, X_MAX);
      ny = clamp(T0.y + (this.rand() < 0.5 ? -1 : 1) * step * 0.8, D - MAX_DEPTH, D - TOP_GAP);
    }
    const w = this.edges.find((e) => (e.a === tip && e.b === T0.links[0]) || (e.b === tip && e.a === T0.links[0]))?.w ?? GALLERY_W;
    if (Math.hypot(nx - T0.x, ny - T0.y) < 0.05) return; // hit the edge of the dig area
    // the tunnel grows one short new segment (nodes never move, so ants standing anywhere stay on a tunnel)
    const n = this.addNode({ x: nx, y: ny, kind: 'tunnel' });
    this.link(tip, n, w);
    this.tips = this.tips.map((t) => (t === tip ? n : t));
    // now and then a side branch starts here too
    if (this.rand() < 0.08 && this.tips.length < 6) {
      const b = this.addNode({ x: clamp(T0.x + (this.rand() - 0.5) * 0.25, X_MIN, X_MAX), y: clamp(T0.y - 0.15, D - MAX_DEPTH, D - TOP_GAP), kind: 'tunnel' });
      this.link(tip, b, w);
      this.tips.push(b);
    }
  }

  // ── reactions to the battle ──────────────────────────────────────────────────────────────────
  /** Something big happened at (x, y): ants near it scatter (run away, deeper) for a few seconds. */
  impact(x: number, y: number, strength: number) {
    if (strength < 0.2) return;
    const R = 1 + 1.6 * Math.min(1.5, strength);
    for (const a of this.ants) {
      const d = Math.hypot(a.x - x, (a.y - y) * 0.6);
      if (d > R) continue;
      a.alarm = 2.5 + 2 * strength;
      a.job = 'flee';
      a.cargo = a.cargo === 1 ? 1 : 0; // a startled digger drops its dirt; a forager hangs on to food
      if (!Number.isNaN(a.surfaceTo)) {
        // outside: dash for the nearest doorway that isn't where the trouble is
        const doors = this.doors.filter((dd) => Math.abs(this.nodes[dd].x - x) > R * 0.6 && !((this.blocked.get(dd) || 0) > 0));
        const door = doors.sort((p, q) => Math.abs(this.nodes[p].x - a.x) - Math.abs(this.nodes[q].x - a.x))[0];
        if (door !== undefined) {
          a.door = door;
          a.surfaceTo = this.nodes[door].x;
          a.next = 'toStore'; // back inside (then to the store if it carries food, else just stays)
        } else a.surfaceTo = clamp(a.x + Math.sign(a.x - x || 1) * 2.5, X_MIN, X_MAX);
        continue;
      }
      // inside: run to the room or tunnel end farthest from the trouble, preferring deep ones
      let best = -1,
        score = -Infinity;
      this.nodes.forEach((n, i) => {
        if (n.kind === 'surface') return;
        const s = Math.abs(n.x - x) + (y - n.y) * 0.6;
        if (s > score) (score = s), (best = i);
      });
      if (best >= 0) this.go(a, best, 'done');
    }
  }
  /** The ground was dug at x (a weapon chewing dirt): ants nearby notice, and a crater may become a doorway. */
  dug_(x: number, y: number) {
    this.impact(x, y, 0.45);
    const k = Math.round(x * 2);
    const heat = (this.digHeat.get(k) || 0) + 1;
    this.digHeat.set(k, heat);
    this.paint?.clip(x - 1.2, x + 1.2); // the ground dropped: wipe any tunnel paint above the new ground
    if (heat < 3 || this.doors.length >= MAX_ENTRANCES) return;
    if (this.doors.some((d) => Math.abs(this.nodes[d].x - x) < 1.6)) return;
    const g = this.ground(x),
      near = this.nearest(x, g - 0.3, ['tunnel', 'chamber']);
    if (near < 0) return;
    const n = this.nodes[near];
    if (Math.abs(n.x - x) < 1.2 && g - n.y < CRATER_REACH) {
      // the crater broke through to a tunnel: a new doorway (straight down, it's a hole, not a dug shaft)
      const s = this.addNode({ x, y: g, kind: 'surface' });
      this.link(s, near, SHAFT_W);
      this.doors.push(s);
      this.digHeat.set(k, 0);
    }
  }
  /** Read the battle's effect notes for this frame (never changes them). */
  hear(events: readonly FxEvent[]) {
    for (const e of events) {
      if (e.x < X_MIN - 2 || e.x > X_MAX + 2) continue;
      switch (e.kind) {
        case 'crash':
          this.impact(e.x, e.y, clamp(e.power / 15, 0.3, 1.5));
          break;
        case 'break':
          this.impact(e.x, e.y, 0.9);
          break;
        case 'launch':
          this.impact(e.x, e.y, 0.8);
          break;
        case 'hit':
          this.impact(e.x, e.y, clamp(e.power / 30, 0, 1));
          break;
        case 'splat':
          this.impact(e.x, e.y, 0.35);
          break;
        case 'dig':
          this.dug_(e.x, e.y);
          break;
      }
    }
  }
  /** Machines (their x) on top of a doorway block it for a moment; ants outside near a machine run for cover. */
  watch(machines: readonly number[]) {
    for (const d of this.doors) {
      const n = this.nodes[d];
      if (near(machines, n.x, 0.9)) {
        if (!((this.blocked.get(d) || 0) > 0)) this.retreatFrom(d);
        this.blocked.set(d, 1.5);
      }
    }
    for (const a of this.ants) {
      if (Number.isNaN(a.surfaceTo) || a.alarm > 0) continue;
      if (near(machines, a.x, 1.6)) this.impact(a.x, a.y, 0.25);
    }
  }
  /** A doorway just got covered: ants on their way out turn back. */
  private retreatFrom(door: number) {
    for (const a of this.ants) {
      if (a.door !== door || !Number.isNaN(a.surfaceTo)) continue;
      if (a.next === 'toSurface' || a.path.includes(door)) {
        a.job = 'nurse';
        a.path = a.path.length ? [a.path[0]] : [];
        this.go(a, this.roomId('nest'), 'tend');
      }
    }
  }

  // ── the clock ──────────────────────────────────────────────────────────────────────────────
  /**
   * Advance the colony. `busy(x)` = is x on screen? (ants off-screen update 4× less often, with 4× the dt).
   */
  update(dt: number, busy: (x: number) => boolean = () => true) {
    this.time += dt;
    for (const [d, t] of this.blocked) this.blocked.set(d, t - dt);
    // now and then a crumb falls on the lawn near a doorway
    this.crumbTimer -= dt;
    if (this.crumbTimer <= 0 && this.doors.length) {
      this.crumbTimer = 2 + this.rand() * 3;
      if (this.crumbs.length < 12) {
        const d = this.nodes[this.doors[Math.floor(this.rand() * this.doors.length)]];
        this.crumbs.push(clamp(d.x + (this.rand() - 0.5) * 5, X_MIN, X_MAX));
      }
    }
    for (const a of this.ants) {
      let step = dt;
      if (!busy(a.x)) {
        a.lag += dt;
        if (a.lag < 0.066) continue;
        step = a.lag;
      }
      a.lag = 0;
      this.stepAnt(a, Math.min(step, 0.25));
    }
  }
  private stepAnt(a: Ant, dt: number) {
    if (a.alarm > 0) a.alarm -= dt;
    const speed = WALK * (a.alarm > 0 ? HURRY : 1);
    if (a.wait > 0) {
      a.wait -= dt;
      if (a.wait <= 0 && a.next !== 'toStore' && a.next !== 'pickCrumb') this.arrive(a);
      if (a.wait > 0) return;
    }
    // on the surface: walk along the ground
    if (!Number.isNaN(a.surfaceTo)) {
      const dx = a.surfaceTo - a.x;
      if (Math.abs(dx) < 0.03) {
        if (a.next === 'toStore') {
          // back at the doorway: in we go
          a.surfaceTo = NaN;
          a.x = this.nodes[a.door].x;
          a.y = this.nodes[a.door].y;
          a.at = a.door;
          a.path = [];
          if (a.job === 'flee') {
            a.job = 'nurse';
            if (!this.go(a, this.roomId('nest'), 'tend')) a.next = 'done';
          } else this.arrive(a);
        } else this.arrive(a);
        return;
      }
      const m = Math.sign(dx) * Math.min(Math.abs(dx), speed * dt);
      const y0 = a.y;
      a.x += m;
      a.y = this.ground(a.x);
      a.face = Math.sign(dx);
      a.pitch = Math.atan2(a.y - y0, Math.abs(m) || 1e-6) * 0.8;
      a.walkT += (Math.abs(m) / STRIDE) * Math.PI * 2;
      return;
    }
    // in the tunnels: walk the path node by node
    if (!a.path.length) {
      if (a.next === 'toSurface') {
        // standing in the doorway: step outside
        a.y = this.ground(a.x);
        this.arrive(a);
        return;
      }
      this.arrive(a);
      return;
    }
    const target = this.nodes[a.path[0]];
    let tx = target.x,
      ty = target.y;
    if (target.kind === 'chamber') {
      // inside a room ants stand on its floor, not in its middle
      ty = target.y - target.ry! * 0.55;
    }
    const dx = tx - a.x,
      dy = ty - a.y,
      d = Math.hypot(dx, dy);
    const m = Math.min(d, speed * dt);
    if (d > 1e-6) {
      a.x += (dx / d) * m;
      a.y += (dy / d) * m;
      if (Math.abs(dx) > 0.01) a.face = Math.sign(dx);
      // nose up/down along the tunnel (a steep shaft is climbed nose-up)
      a.pitch = Math.atan2(dy, Math.abs(dx) + 1e-6);
      a.walkT += (m / STRIDE) * Math.PI * 2;
    }
    if (d - m < 0.004) {
      a.at = a.path.shift()!;
      if (target.kind === 'chamber') {
        // wander a little across the room floor
        a.x = target.x + (this.rand() - 0.5) * target.rx! * 1.2;
        a.pitch = 0;
      }
      if (!a.path.length) this.arrive(a);
    }
  }

  // ── checks (used by the tests) ──────────────────────────────────────────────────────────────
  /** Is every node reachable from the nest? */
  connected() {
    const seen = new Set<number>([this.roomId('nest')]),
      q = [this.roomId('nest')];
    while (q.length) for (const v of this.nodes[q.pop()!].links) if (!seen.has(v)) seen.add(v), q.push(v);
    return seen.size === this.nodes.length;
  }
  /** How far an ant is from the nearest tunnel line or room (0 = right on it). Surface ants count as on the ground. */
  offTunnel(a: Ant) {
    if (!Number.isNaN(a.surfaceTo)) return Math.abs(a.y - this.ground(a.x));
    let best = Infinity;
    for (const e of this.edges) {
      const A = this.nodes[e.a],
        B = this.nodes[e.b],
        vx = B.x - A.x,
        vy = B.y - A.y,
        L2 = vx * vx + vy * vy || 1,
        t = clamp(((a.x - A.x) * vx + (a.y - A.y) * vy) / L2, 0, 1);
      best = Math.min(best, Math.hypot(a.x - (A.x + vx * t), a.y - (A.y + vy * t)));
    }
    for (const n of this.nodes)
      if (n.kind === 'chamber' && Math.abs(a.x - n.x) <= n.rx! * 1.1 && Math.abs(a.y - n.y) <= n.ry! * 1.1) best = 0;
    return best;
  }
}

// ─────────────────────────────────────────── the look ───────────────────────────────────────────
/** The tunnel picture: one canvas mapped onto the soil face (x X0…X1, y Y0…Y1). */
const PX0 = -13.5,
  PX1 = 13.5,
  PY0 = -3.6,
  PY1 = 1.7;

class TunnelPainter implements PaintOps {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tex: T.CanvasTexture;
  dirty = false;
  private ppu: number; // pixels per unit
  constructor(
    width: number,
    private ground: (x: number) => number,
  ) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = Math.round((width * (PY1 - PY0)) / (PX1 - PX0));
    this.ppu = width / (PX1 - PX0);
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.lineCap = 'round';
    this.tex = new T.CanvasTexture(this.canvas);
    this.tex.colorSpace = T.SRGBColorSpace;
  }
  private px(x: number) {
    return (x - PX0) * this.ppu;
  }
  private py(y: number) {
    return (PY1 - y) * this.ppu;
  }
  clear() {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.dirty = true;
  }
  tunnel(x0: number, y0: number, x1: number, y1: number, w: number) {
    const c = this.ctx;
    // a lighter rim of freshly-moved soil, drawn BEHIND what's already painted (so it never covers an
    // older tunnel's dark inside where two tunnels meet), then the dark open tunnel on top
    c.globalCompositeOperation = 'destination-over';
    c.strokeStyle = 'rgba(178,132,86,0.45)';
    c.lineWidth = w * 1.7 * this.ppu;
    c.beginPath();
    c.moveTo(this.px(x0), this.py(y0));
    c.lineTo(this.px(x1), this.py(y1));
    c.stroke();
    c.globalCompositeOperation = 'source-over';
    c.strokeStyle = 'rgba(52,32,19,0.92)';
    c.lineWidth = w * this.ppu;
    c.beginPath();
    c.moveTo(this.px(x0), this.py(y0));
    c.lineTo(this.px(x1), this.py(y1));
    c.stroke();
    this.dirty = true;
  }
  chamber(x: number, y: number, rx: number, ry: number) {
    const c = this.ctx;
    c.globalCompositeOperation = 'destination-over';
    c.fillStyle = 'rgba(178,132,86,0.45)';
    c.beginPath();
    c.ellipse(this.px(x), this.py(y), (rx + 0.05) * this.ppu, (ry + 0.05) * this.ppu, 0, 0, Math.PI * 2);
    c.fill();
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = 'rgba(52,32,19,0.92)';
    c.beginPath();
    c.ellipse(this.px(x), this.py(y), rx * this.ppu, ry * this.ppu, 0, 0, Math.PI * 2);
    c.fill();
    this.dirty = true;
  }
  dot(x: number, y: number, r: number, kind: 'egg' | 'crumb' | 'dirt') {
    const c = this.ctx;
    c.fillStyle = kind === 'egg' ? '#f4efe2' : kind === 'crumb' ? '#d8b56a' : '#8a6440';
    c.beginPath();
    c.ellipse(this.px(x), this.py(y), r * this.ppu * (kind === 'egg' ? 0.75 : 1), r * this.ppu, 0, 0, Math.PI * 2);
    c.fill();
    this.dirty = true;
  }
  clip(x0: number, x1: number) {
    // wipe the picture above the ground (plus a hair, for the rounded lip) so no tunnel floats in the air
    const a = Math.max(0, Math.floor(this.px(x0))),
      b = Math.min(this.canvas.width, Math.ceil(this.px(x1)));
    for (let p = a; p < b; p += 2) {
      const x = PX0 + (p + 1) / this.ppu,
        top = this.py(this.ground(x) - 0.07);
      if (top > 0) this.ctx.clearRect(p, 0, 2, top);
    }
    this.dirty = true;
  }
}

/** One ant's look, built once and shared by every ant (instanced). Faces +z, feet at y = 0. */
function antGeometries() {
  const parts: T.BufferGeometry[] = [];
  const ell = (x: number, y: number, z: number, rx: number, ry: number, rz: number) => {
    const g = new T.SphereGeometry(1, 10, 7);
    g.scale(rx, ry, rz);
    g.translate(x, y, z);
    return g;
  };
  const stick = (a: T.Vector3, b: T.Vector3, r: number) => {
    const d = new T.Vector3().subVectors(b, a);
    const g = new T.CylinderGeometry(r * 0.8, r, d.length(), 5, 1);
    g.translate(0, d.length() / 2, 0);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.clone().normalize()));
    g.translate(a.x, a.y, a.z);
    return g;
  };
  const L = ANT_LEN;
  parts.push(
    ell(0, 0.27 * L, -0.27 * L, 0.17 * L, 0.16 * L, 0.25 * L), // gaster (the big back end)
    ell(0, 0.24 * L, -0.03 * L, 0.06 * L, 0.06 * L, 0.06 * L), // petiole (the thin waist)
    ell(0, 0.25 * L, 0.11 * L, 0.09 * L, 0.09 * L, 0.16 * L), // thorax
    ell(0, 0.29 * L, 0.33 * L, 0.12 * L, 0.11 * L, 0.12 * L), // head
  );
  for (const s of [-1, 1]) {
    // elbowed antennae and little mandibles
    const base = new T.Vector3(s * 0.05 * L, 0.36 * L, 0.42 * L),
      elbow = new T.Vector3(s * 0.12 * L, 0.55 * L, 0.48 * L),
      tip = new T.Vector3(s * 0.15 * L, 0.5 * L, 0.66 * L);
    parts.push(stick(base, elbow, 0.012 * L), stick(elbow, tip, 0.01 * L));
    parts.push(stick(new T.Vector3(s * 0.05 * L, 0.24 * L, 0.42 * L), new T.Vector3(s * 0.015 * L, 0.21 * L, 0.5 * L), 0.014 * L));
  }
  const body = mergeGeometries(parts)!;
  // one leg, pointing out to the right (+x) from its hip: up and out (femur), then down to the foot (tibia)
  const leg = (side: number) => {
    const hip = new T.Vector3(0, 0, 0),
      knee = new T.Vector3(side * 0.17 * L, 0.1 * L, 0),
      foot = new T.Vector3(side * 0.35 * L, -0.25 * L, 0);
    return mergeGeometries([stick(hip, knee, 0.022 * L), stick(knee, foot, 0.016 * L)])!;
  };
  return { body, legR: leg(1), legL: leg(-1) };
}

/** Hips (x = side * HIP_X, y, z per row) and resting yaw per row (front legs reach forward, back legs back). */
const HIP_X = 0.05 * ANT_LEN,
  HIP_Y = 0.25 * ANT_LEN,
  HIP_Z = [0.18 * ANT_LEN, 0.1 * ANT_LEN, 0.02 * ANT_LEN],
  REST_YAW = [-0.6, 0, 0.6], // for the right side; the left side mirrors it
  SWING = 0.42, // leg swing (radians)
  LIFT = 0.55; // foot lift while swinging forward (radians)

/**
 * The ant farm in the scene: the tunnel picture on the soil face + all ants (instanced).
 * View owns one; attach() it to each new arena (the colony is rebuilt for that ground), update() it every frame.
 */
export class AntFarm {
  group = new T.Group();
  colony: AntColony | null = null;
  private painter: TunnelPainter | null = null;
  private plane: T.Mesh | null = null;
  private body: T.InstancedMesh;
  private legsR: T.InstancedMesh;
  private legsL: T.InstancedMesh;
  private cargo: T.InstancedMesh;
  private tier: AntTier = 'high';
  private faceZ = 2;
  private paintTimer = 0;
  private seed = 1;
  // scratch objects (no allocations per frame)
  private m = new T.Matrix4();
  private leg = new T.Matrix4();
  private q = new T.Quaternion();
  private qa = new T.Quaternion();
  private qb = new T.Quaternion();
  private p = new T.Vector3();
  private one = new T.Vector3(1, 1, 1);
  private Y = new T.Vector3(0, 1, 0);
  private Z = new T.Vector3(0, 0, 1);
  private col = new T.Color();
  private lo = -1e9;
  private hi = 1e9;
  /** made once (no new function every frame) */
  private onScreen = (x: number) => x > this.lo && x < this.hi;

  constructor() {
    const g = antGeometries(),
      max = ANT_CAP.high;
    // satin dark red-brown, like a garden ant (one shared material for all ants)
    const mat = new T.MeshStandardMaterial({ color: 0x9a3a18, roughness: 0.35, metalness: 0.05, emissive: 0x2a0a02 });
    this.body = new T.InstancedMesh(g.body, mat, max);
    this.legsR = new T.InstancedMesh(g.legR, mat, max * 3);
    this.legsL = new T.InstancedMesh(g.legL, mat, max * 3);
    this.cargo = new T.InstancedMesh(new T.IcosahedronGeometry(0.018, 0), new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), max);
    for (const im of [this.body, this.legsR, this.legsL, this.cargo]) {
      im.frustumCulled = false; // ants are spread along the whole face
      im.count = 0;
      this.group.add(im);
    }
    this.group.renderOrder = 1;
  }

  /** Graphics tier: how many ants live here (and how sharp the tunnel picture is, set on the next attach). */
  setQuality(tier: AntTier) {
    this.tier = tier;
    this.colony?.setTier(tier);
  }

  /** A new arena: dig a colony into this ground's soil face (at depth faceZ). */
  attach(ground: (x: number) => number, faceZ: number) {
    this.faceZ = faceZ;
    this.seed++;
    if (this.plane) {
      this.group.remove(this.plane);
      this.plane.geometry.dispose();
      (this.plane.material as T.Material).dispose();
      this.painter?.tex.dispose();
    }
    this.painter = typeof document === 'undefined' ? null : new TunnelPainter(this.tier === 'low' ? 1024 : 2048, ground);
    this.colony = new AntColony(ground, this.seed * 131 + 7, this.tier, this.painter);
    if (this.painter) {
      this.painter.clip(PX0, PX1);
      const mat = new T.MeshStandardMaterial({ map: this.painter.tex, transparent: true, depthWrite: false, roughness: 1 });
      this.plane = new T.Mesh(new T.PlaneGeometry(PX1 - PX0, PY1 - PY0).translate((PX0 + PX1) / 2, (PY0 + PY1) / 2, faceZ + 0.02), mat);
      this.plane.renderOrder = 1; // after the soil, before the glass
      this.group.add(this.plane);
    }
  }

  /**
   * Every frame in the arena. `camX` ± `halfW` is what's on screen; `events` = this frame's battle notes (read only);
   * `machines` = the two machines' x.
   */
  update(dt: number, camX: number, halfW: number, events: readonly FxEvent[] = [], machines: readonly number[] = []) {
    const c = this.colony;
    if (!c) return;
    c.hear(events);
    c.watch(machines);
    this.lo = camX - halfW - 0.6;
    this.hi = camX + halfW + 0.6;
    c.update(dt, this.onScreen);
    // repaint the tunnel picture at most 4× a second (and only when something was dug)
    this.paintTimer -= dt;
    if (this.painter?.dirty && this.paintTimer <= 0) {
      this.painter.tex.needsUpdate = true;
      this.painter.dirty = false;
      this.paintTimer = 0.25;
    }
    this.draw(this.lo, this.hi);
  }

  /** Write every visible ant's matrices (body, 6 legs, cargo). Off-screen ants are parked out of sight. */
  private draw(lo: number, hi: number) {
    const c = this.colony!;
    let n = 0,
      carried = 0;
    for (const a of c.ants) {
      if (a.x < lo || a.x > hi) continue;
      const outside = !Number.isNaN(a.surfaceTo);
      // inside, the body may never show above the ground (a crater can open a tunnel to the air)
      const y = outside ? a.y : Math.min(a.y, c.ground(a.x) - 0.03);
      const z = outside ? this.faceZ - 0.05 : this.faceZ + 0.05;
      // facing ±x (models face +z), then tilted nose-up/down along the tunnel around the world z axis
      this.qa.setFromAxisAngle(this.Y, a.face > 0 ? Math.PI / 2 : -Math.PI / 2);
      this.qb.setFromAxisAngle(this.Z, a.face > 0 ? a.pitch : -a.pitch);
      this.q.multiplyQuaternions(this.qb, this.qa);
      // feet on the tunnel FLOOR (half a tunnel under its centre line); outside, feet on the ground
      this.p.set(a.x, outside ? y : y - 0.06, z);
      this.m.compose(this.p, this.q, this.one);
      this.body.setMatrixAt(n, this.m);
      // legs: tripod gait — front+back legs of one side move with the middle leg of the other side
      for (let row = 0; row < 3; row++) {
        for (let si = 0; si < 2; si++) {
          const side = si === 0 ? 1 : -1;
          const phase = (row % 2 === 0) === (side === -1) ? 0 : Math.PI,
            t = a.walkT + phase,
            fwd = Math.sin(t) * SWING,
            lift = Math.max(0, Math.cos(t)) * LIFT * (a.wait > 0 && a.path.length === 0 && outside === false ? 0 : 1);
          this.qa.setFromAxisAngle(this.Y, side * REST_YAW[row] - side * fwd);
          this.qb.setFromAxisAngle(this.Z, side * lift);
          this.qa.multiply(this.qb);
          this.p.set(side * HIP_X, HIP_Y, HIP_Z[row]);
          this.leg.compose(this.p, this.qa, this.one);
          this.leg.premultiply(this.m);
          (side > 0 ? this.legsR : this.legsL).setMatrixAt(n * 3 + row, this.leg);
        }
      }
      if (a.cargo) {
        // held in the mandibles, just in front of the head
        this.p.set(0, 0.25 * ANT_LEN, 0.62 * ANT_LEN);
        this.leg.compose(this.p, this.qa.identity(), this.one).premultiply(this.m);
        this.cargo.setMatrixAt(carried, this.leg);
        this.cargo.setColorAt(carried, this.col.setHex(a.cargo === 1 ? 0xd8b56a : 0x8a6440));
        carried++;
      }
      n++;
    }
    this.body.count = n;
    this.legsR.count = n * 3;
    this.legsL.count = n * 3;
    this.cargo.count = carried;
    for (const im of [this.body, this.legsR, this.legsL, this.cargo]) im.instanceMatrix.needsUpdate = true;
    if (this.cargo.instanceColor) this.cargo.instanceColor.needsUpdate = true;
  }
}
