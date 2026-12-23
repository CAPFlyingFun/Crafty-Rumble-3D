/**
 * Wear & damage visuals (v0.1.19 + v0.1.21, visuals agent).
 *
 * The battle simulation already knows how hurt every part is (hp / max) and tints it red as it gets close
 * to breaking (Craft Clash style — that stays). This file adds what the part's REAL MATERIAL does when it
 * gets hurt, so a toothpick ram looks different from a tin can after the same fight:
 *
 *   splinter  birch (toothpicks, sticks, pencil)  tools get SHORTER in steps, splinters fly, wood goes pale
 *   crumble   sugar, eraser, cork                 the block shrinks / rounds, crumbs fall
 *   dent      tinplate, cardboard, coins, brass…  the front face pushes in and stays pushed in
 *   hole      aluminum can (+ cardboard, foam)    dark punch holes on the face that got hit
 *   split     pine, ABS, zinc, high-speed steel   crack lines, then it breaks into 2–3 chunks
 *   tear      rubber, PET, tape, foam             strips peel off, dark bits fly
 *   bend      stainless fork/whisk, spring steel  prongs and wires droop further each step
 *   shatter   glass lens                          cracks, then bursts into shards all at once
 *
 * How it works (cheap on purpose — iPhone 15 Plus at 60 FPS):
 *  - Damage is cut into WEAR_STEPS steps. Only when a part reaches a NEW step do we touch its model
 *    (scale / move / rotate its direct children, add a few tiny decals). Nothing per frame per part
 *    except one number check.
 *  - Flying bits (splinters, crumbs, chunks, shards) share a handful of geometries and live in one
 *    capped pool: at most 60 at once (fewer on lower graphics tiers); when it is full the oldest go first.
 *  - Nothing here touches physics. It only reads the match (Three.js-free tests import the pure helpers).
 */
import * as T from "three";
import { materialOf, type Failure } from "../materials";
import { isTool } from "../combat";
import type { PartId } from "../catalog";

/* ───────────── pure helpers (tested in tests/wear.test.ts) ───────────── */

/** How many visible wear steps a part goes through between new and broken. */
export const WEAR_STEPS = 5;

/** Hurt fraction (0 = new, 1 = broken) → wear step 0..WEAR_STEPS. */
export function wearStep(hurt: number) {
  const h = Math.max(0, Math.min(1, hurt));
  return Math.min(WEAR_STEPS, Math.floor(h * WEAR_STEPS + 1e-9));
}

/** Most flying bits allowed at once (best graphics tier). */
export const MAX_DEBRIS = 60;

/** The pool cap for a graphics tier's particle quality (0.3 low … 1 high). Never below 12. */
export function debrisCap(quality: number) {
  return Math.max(12, Math.round(MAX_DEBRIS * Math.max(0.2, Math.min(1, quality))));
}

/**
 * Add an item to a capped list. If the list goes over `cap`, the OLDEST items are removed and returned
 * (so the caller can hide / recycle them). The list keeps oldest-first order.
 */
export function pushCapped<V>(list: V[], item: V, cap: number): V[] {
  list.push(item);
  const evicted: V[] = [];
  while (list.length > Math.max(0, cap)) evicted.push(list.shift()!);
  return evicted;
}

/** Tool shortening: how long a worn tool's sticking-out part still is (1 = full, 0.4 = a stub). */
export function stubLength(step: number) {
  return 1 - 0.6 * (Math.max(0, Math.min(WEAR_STEPS, step)) / WEAR_STEPS);
}

/* ───────────── the renderer side ───────────── */

/** The bits of a battle part this file reads (simulation.ts keeps the full type private). */
interface WearPart {
  cell: { id: PartId; x: number; y: number; z: number };
  hp: number;
  max: number;
  active: boolean;
  mesh: T.Group;
}
interface WearMatch {
  player: { parts: WearPart[] };
  enemy: { parts: WearPart[] };
  terrain?: { surfaceHeight?(x: number): number };
}

/** What we remember about one part: its untouched child transforms and boxes, and the step shown. */
interface PartWear {
  fails: Failure;
  tool: boolean;
  step: number;
  lastHp: number;
  /** damage fraction lost since the last burst of bits */
  acc: number;
  kids: { o: T.Object3D; pos: T.Vector3; scale: T.Vector3; rotZ: number; box: T.Box3 }[];
  /** the whole part's box in its own (local) space */
  box: T.Box3;
  decals: T.Group;
  color: T.Color;
  seed: number;
  /** last known world position (for the burst when it breaks) */
  world: T.Vector3;
}

/** A flying bit. */
interface Bit {
  mesh: T.Mesh;
  vel: T.Vector3;
  spin: T.Vector3;
  life: number;
  max: number;
  /** stop at the ground and lie there (chunks) instead of falling through (dust) */
  lands: boolean;
}

// Shared geometry: every bit and decal reuses these (no new geometry during a fight).
const BOX = new T.BoxGeometry(1, 1, 1);
const SHARD = new T.TetrahedronGeometry(1);
const DISC = new T.CircleGeometry(1, 10);
const HOLE_MAT = new T.MeshBasicMaterial({ color: 0x120d0a, polygonOffset: true, polygonOffsetFactor: -2 });
const CRACK_MAT = new T.MeshBasicMaterial({ color: 0x241a14, polygonOffset: true, polygonOffsetFactor: -2 });
const PALE_WOOD = new T.Color(0xeadfc4);
const GLASS = 0xbfe6ff;

/** Small deterministic random (same fight → same cracks), 0..1. */
const rnd = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export class WearFX {
  /** Flying bits live here (added to the view's scene once). */
  group = new T.Group();
  private parts = new Map<WearPart, PartWear>();
  private bits: Bit[] = [];
  private cap = MAX_DEBRIS;
  private quality = 1;
  private tmp = new T.Vector3();

  setQuality(particles: number) {
    this.quality = Math.max(0.2, Math.min(1, particles));
    this.cap = debrisCap(this.quality);
    while (this.bits.length > this.cap) this.drop(this.bits.shift()!);
  }

  /** New fight (or back to the garage): forget every part and clear the flying bits. */
  reset() {
    for (const w of this.parts.values()) w.decals.removeFromParent();
    this.parts.clear();
    for (const b of this.bits) this.drop(b);
    this.bits = [];
  }

  update(dt: number, match: WearMatch | null) {
    if (match) {
      for (const side of [match.player, match.enemy]) for (const part of side.parts) this.watch(part);
    }
    this.moveBits(dt, match);
  }

  /* ── per part ── */

  private watch(part: WearPart) {
    let w = this.parts.get(part);
    if (!w) {
      if (!part.active) return;
      w = this.remember(part);
      this.parts.set(part, w);
    }
    if (w.step < 0) return; // already broke and burst
    const hurt = 1 - Math.max(0, part.hp) / part.max;
    // bits fly as damage comes in: one small burst per 4% of the part lost
    if (part.hp < w.lastHp) {
      w.acc += (w.lastHp - part.hp) / part.max;
      w.lastHp = part.hp;
      if (w.acc >= 0.04) {
        part.mesh.getWorldPosition(w.world);
        this.burst(w, Math.min(3, Math.floor(w.acc / 0.04)), false);
        w.acc = 0;
      }
    }
    if (!part.active) {
      // it broke or fell off: the last burst (split → chunks, shatter → shards…)
      if (part.hp <= 0) {
        part.mesh.getWorldPosition(w.world);
        this.breakBurst(part, w);
      }
      w.step = -1;
      return;
    }
    const step = wearStep(hurt);
    if (step !== w.step) {
      w.step = step;
      this.apply(part, w);
    }
  }

  /** First look at a part: store its untouched transforms and boxes so wear is always measured from new. */
  private remember(part: WearPart): PartWear {
    const root = part.mesh;
    root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert(),
      rel = new T.Matrix4(),
      box = new T.Box3(),
      kids: PartWear["kids"] = [];
    for (const o of root.children) {
      if (o.userData.peg) continue; // v0.1.27: the little toothpick pegs don't wear
      if (!(o instanceof T.Mesh || o instanceof T.Group)) continue;
      const kb = new T.Box3();
      o.traverse((m) => {
        if (!(m instanceof T.Mesh) || !m.geometry) return;
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        rel.multiplyMatrices(inv, m.matrixWorld); // child's place inside the part, whatever the chassis is doing
        kb.union(m.geometry.boundingBox!.clone().applyMatrix4(rel));
      });
      if (kb.isEmpty()) continue;
      box.union(kb);
      kids.push({ o, pos: o.position.clone(), scale: o.scale.clone(), rotZ: o.rotation.z, box: kb });
    }
    let color = new T.Color(0x999999);
    root.traverse((m) => {
      if (m instanceof T.Mesh && m.material instanceof T.MeshStandardMaterial && color.getHex() === 0x999999)
        color = m.material.color.clone();
    });
    const decals = new T.Group();
    decals.name = "wear-decals";
    root.add(decals);
    return {
      fails: materialOf(part.cell.id).fails,
      tool: isTool(part.cell.id),
      step: 0,
      lastHp: part.hp,
      acc: 0,
      kids,
      box: box.isEmpty() ? new T.Box3(new T.Vector3(-0.27, -0.27, -0.27), new T.Vector3(0.27, 0.27, 0.27)) : box,
      decals,
      color,
      seed: part.cell.x * 31 + part.cell.y * 17 + part.cell.z * 7 + (part.cell.id.length * 13),
      world: new T.Vector3(),
    };
  }

  /** Show wear step `w.step` on the model (always rebuilt from the stored "new" transforms). */
  private apply(part: WearPart, w: PartWear) {
    const h = w.step / WEAR_STEPS;
    // back to new, then add this step's wear
    for (const k of w.kids) {
      k.o.position.copy(k.pos);
      k.o.scale.copy(k.scale);
      k.o.rotation.z = k.rotZ;
    }
    w.decals.clear();
    // The face pointing at the rival (both machines face their rival on local +x). For a weapon that is
    // the front of its mount block, not the tip in the air (a crack can't float in front of a drill point).
    const front = Math.min(w.box.max.x, 0.28);
    switch (w.fails) {
      case "splinter": {
        // a worn wooden TOOL (toothpick ram, pencil): whatever sticks out past the mount gets shorter,
        // shrinking from its tip back toward the mount
        if (w.tool)
          for (const k of w.kids) if (k.box.max.x > 0.3) this.scaleX(k, stubLength(w.step), k.box.min.x);
        this.fade(part, PALE_WOOD, 0.4 * h, 0.35 * h);
        break;
      }
      case "crumble": {
        // the block shrinks toward its middle and its colour gets dustier
        const s = 1 - 0.3 * h;
        for (const k of w.kids) {
          k.o.position.copy(k.pos).multiplyScalar(s);
          k.o.scale.copy(k.scale).multiplyScalar(s);
        }
        this.fade(part, new T.Color(0xffffff), 0.15 * h, 0.4 * h);
        break;
      }
      case "dent":
      case "hole": {
        // the face toward the rival pushes in (squash on x from the back face), a little bulge in y
        for (const k of w.kids) {
          this.scaleX(k, 1 - 0.16 * h, w.box.min.x);
          k.o.scale.y = k.scale.y * (1 + 0.04 * h);
        }
        const holey = w.fails === "hole" || part.cell.id === "cardboard" || part.cell.id === "cardarmor" || part.cell.id === "matchbox"; // v0.1.24: the matchbox cab is cardboard too
        if (holey) this.holes(w, Math.min(4, w.step), front - (front - w.box.min.x) * 0.16 * h);
        break;
      }
      case "split": {
        // crack lines on the front face, one more each step (the break into chunks happens in breakBurst)
        this.cracks(w, Math.max(0, w.step - 1), front + 0.003);
        break;
      }
      case "tear": {
        // rubber / plastic / tape / foam: strips peel off the top and front
        this.flaps(w, Math.min(4, w.step));
        if (part.cell.id === "sponge") this.holes(w, Math.min(3, w.step - 1), front + 0.002);
        break;
      }
      case "bend": {
        // prongs and wires droop: rotate whatever sticks out past the mount down around the mount
        if (w.tool)
          for (const k of w.kids)
            if (k.box.max.x > 0.3) this.bendDown(k, -0.5 * h, k.box.min.x, (k.box.min.y + k.box.max.y) / 2);
        break;
      }
      case "shatter": {
        // a glass lens frosts over as it takes heat and knocks, then bursts into shards when it breaks
        this.fade(part, new T.Color(0xffffff), 0.45 * h, 0.5 * h);
        break;
      }
    }
  }

  /** Scale a child along x, keeping the plane x = pivot where it is. */
  private scaleX(k: PartWear["kids"][number], s: number, pivot: number) {
    k.o.scale.x = k.scale.x * s;
    k.o.position.x = pivot + (k.pos.x - pivot) * s;
  }

  /** Turn a child around the z axis through (px, py): a prong bending down. */
  private bendDown(k: PartWear["kids"][number], angle: number, px: number, py: number) {
    const dx = k.pos.x - px,
      dy = k.pos.y - py,
      c = Math.cos(angle),
      s = Math.sin(angle);
    k.o.position.x = px + dx * c - dy * s;
    k.o.position.y = py + dx * s + dy * c;
    k.o.rotation.z = k.rotZ + angle;
  }

  /**
   * Shift the part's "new" colour toward `to` (pale wood, dusty white) and make it rougher. The red damage
   * tint in simulation.ts is always measured from userData.base, so we move that base and the red still
   * fills in on top of the worn colour.
   */
  private fade(part: WearPart, to: T.Color, amount: number, rough: number) {
    part.mesh.traverse((o) => {
      if (!(o instanceof T.Mesh) || !(o.material instanceof T.MeshStandardMaterial)) return;
      if (!o.userData.base) {
        o.material = o.material.clone(); // shared between parts: clone once (same as tintPart does)
        o.userData.base = o.material.color.clone();
      }
      if (!o.userData.wearOrig) {
        o.userData.wearOrig = (o.userData.base as T.Color).clone();
        o.userData.wearRough = o.material.roughness;
      }
      (o.userData.base as T.Color).copy(o.userData.wearOrig).lerp(to, amount);
      o.material.roughness = Math.min(1, o.userData.wearRough + rough);
    });
  }

  /** Dark punch holes on the front face (x = faceX). */
  private holes(w: PartWear, n: number, faceX: number) {
    const b = w.box;
    for (let i = 0; i < n; i++) {
      const d = new T.Mesh(DISC, HOLE_MAT),
        r = 0.03 + rnd(w.seed + i * 5.1) * 0.025;
      d.scale.setScalar(r);
      d.rotation.y = Math.PI / 2; // the disc faces +x
      d.position.set(
        faceX + 0.004,
        T.MathUtils.lerp(b.min.y, b.max.y, 0.2 + 0.6 * rnd(w.seed + i * 2.3)),
        T.MathUtils.lerp(b.min.z, b.max.z, 0.2 + 0.6 * rnd(w.seed + i * 3.7)),
      );
      w.decals.add(d);
    }
  }

  /** Thin dark crack lines on the front face. */
  private cracks(w: PartWear, n: number, faceX: number) {
    const b = w.box,
      size = Math.min(b.max.y - b.min.y, b.max.z - b.min.z);
    for (let i = 0; i < Math.min(4, n); i++) {
      const c = new T.Mesh(BOX, CRACK_MAT);
      c.scale.set(0.004, 0.008, size * (0.45 + 0.35 * rnd(w.seed + i * 9.3)));
      c.position.set(
        faceX,
        T.MathUtils.lerp(b.min.y, b.max.y, 0.25 + 0.5 * rnd(w.seed + i * 4.1)),
        T.MathUtils.lerp(b.min.z, b.max.z, 0.3 + 0.4 * rnd(w.seed + i * 6.7)),
      );
      c.rotation.x = (rnd(w.seed + i * 8.9) - 0.5) * 2.4; // every crack runs a different way
      w.decals.add(c);
    }
  }

  /** Peeling strips (rubber tread chunks, tape, foam) sticking out of the top and front. */
  private flaps(w: PartWear, n: number) {
    const b = w.box,
      mat = new T.MeshStandardMaterial({ color: w.color.clone().multiplyScalar(0.7), roughness: 0.9 });
    for (let i = 0; i < n; i++) {
      const f = new T.Mesh(BOX, mat),
        top = i % 2 === 0;
      f.scale.set(0.11, 0.006, 0.035);
      const z = T.MathUtils.lerp(b.min.z, b.max.z, 0.2 + 0.6 * rnd(w.seed + i * 1.9));
      if (top) {
        f.position.set(T.MathUtils.lerp(b.min.x, b.max.x, 0.3 + 0.4 * rnd(w.seed + i)), b.max.y + 0.01, z);
        f.rotation.z = 0.5 + 0.4 * rnd(w.seed + i * 2.2); // lifted off the top
      } else {
        f.position.set(b.max.x + 0.01, T.MathUtils.lerp(b.min.y, b.max.y, 0.3 + 0.4 * rnd(w.seed + i * 3)), z);
        f.rotation.z = -1.1 - 0.3 * rnd(w.seed + i); // hanging off the front
      }
      w.decals.add(f);
    }
  }

  /* ── flying bits ── */

  /** A few bits while the part is being worn (splinters, crumbs, rubber bits). */
  private burst(w: PartWear, n: number, big: boolean) {
    const kind = w.fails,
      count = Math.max(1, Math.round(n * (kind === "dent" || kind === "bend" ? 1 : 2.5) * this.quality));
    for (let i = 0; i < count; i++) {
      const s = rnd(w.seed + this.bits.length * 1.7 + i * 3.1 + performance.now() * 0.001);
      switch (kind) {
        case "splinter":
          this.spawn(BOX, PALE_WOOD.getHex(), w.world, new T.Vector3(0.12, 0.012, 0.012), s, 1.1, false);
          break;
        case "crumble":
          this.spawn(BOX, w.color.getHex(), w.world, new T.Vector3(0.025, 0.025, 0.025).multiplyScalar(0.7 + s), s, 1.4, false);
          break;
        case "tear":
          this.spawn(BOX, w.color.clone().multiplyScalar(0.6).getHex(), w.world, new T.Vector3(0.05, 0.012, 0.03), s, 1.2, false);
          break;
        case "shatter":
          this.spawn(SHARD, GLASS, w.world, new T.Vector3(0.025, 0.025, 0.025), s, 1, false, true);
          break;
        default:
          // metals, wood blocks, plastic: a small flake now and then (the sparks come from combatFx)
          if (i === 0 || big) this.spawn(BOX, w.color.getHex(), w.world, new T.Vector3(0.03, 0.006, 0.03), s, 1, false);
      }
    }
  }

  /** The part broke: its material decides what it bursts into. */
  private breakBurst(part: WearPart, w: PartWear) {
    const c = w.color.getHex(),
      size = this.tmp.copy(w.box.max).sub(w.box.min);
    switch (w.fails) {
      case "split": {
        // 3 chunks instead of one whole block (the whole-part debris body stays, just not drawn)
        part.mesh.visible = false;
        for (let i = 0; i < 3; i++)
          this.spawn(BOX, c, w.world, size.clone().multiplyScalar(0.42 + 0.1 * rnd(w.seed + i)), rnd(w.seed + i * 7), 3.2, true);
        break;
      }
      case "shatter": {
        part.mesh.visible = false;
        for (let i = 0; i < Math.round(10 * this.quality) + 2; i++)
          this.spawn(SHARD, GLASS, w.world, new T.Vector3(0.04, 0.04, 0.04), rnd(w.seed + i * 3.3), 2, true, true);
        break;
      }
      case "crumble":
        for (let i = 0; i < Math.round(8 * this.quality) + 2; i++)
          this.spawn(BOX, c, w.world, new T.Vector3(0.05, 0.05, 0.05), rnd(w.seed + i * 2.9), 2.5, true);
        break;
      case "splinter":
        for (let i = 0; i < Math.round(6 * this.quality) + 2; i++)
          this.spawn(BOX, PALE_WOOD.getHex(), w.world, new T.Vector3(0.16, 0.014, 0.014), rnd(w.seed + i * 5.3), 2.5, true);
        break;
      case "tear":
        for (let i = 0; i < 4; i++)
          this.spawn(BOX, c, w.world, new T.Vector3(0.12, 0.012, 0.05), rnd(w.seed + i * 4.4), 2.5, true);
        break;
      default:
        for (let i = 0; i < 2; i++)
          this.spawn(BOX, c, w.world, new T.Vector3(0.06, 0.012, 0.06), rnd(w.seed + i * 6.1), 2.5, true);
    }
  }

  private spawn(
    geo: T.BufferGeometry, color: number, at: T.Vector3, size: T.Vector3, s: number, life: number, lands: boolean,
    glassy = false,
  ) {
    const mat = new T.MeshStandardMaterial({
        color, roughness: glassy ? 0.1 : 0.85, metalness: glassy ? 0.1 : 0, transparent: true, opacity: glassy ? 0.75 : 1,
      }),
      mesh = new T.Mesh(geo, mat);
    mesh.scale.copy(size);
    mesh.position.copy(at).add(new T.Vector3((s - 0.5) * 0.2, (rnd(s * 9) - 0.3) * 0.15, (rnd(s * 5) - 0.5) * 0.2));
    mesh.rotation.set(s * 6, rnd(s * 3) * 6, rnd(s * 7) * 6);
    mesh.castShadow = lands && this.quality > 0.6;
    this.group.add(mesh);
    const bit: Bit = {
      mesh,
      vel: new T.Vector3((s - 0.5) * 2.2, 1.2 + rnd(s * 11) * 1.6, (rnd(s * 13) - 0.5) * 1.4),
      spin: new T.Vector3((rnd(s * 2) - 0.5) * 14, (rnd(s * 4) - 0.5) * 14, (rnd(s * 6) - 0.5) * 14),
      life,
      max: life,
      lands,
    };
    for (const old of pushCapped(this.bits, bit, this.cap)) this.drop(old);
  }

  private moveBits(dt: number, match: WearMatch | null) {
    const ground = (x: number) => match?.terrain?.surfaceHeight?.(x) ?? -10;
    for (let i = this.bits.length - 1; i >= 0; i--) {
      const b = this.bits[i];
      b.life -= dt;
      if (b.life <= 0) {
        this.drop(b);
        this.bits.splice(i, 1);
        continue;
      }
      const p = b.mesh.position,
        floor = ground(p.x) + b.mesh.scale.y * 0.5;
      if (b.lands && p.y <= floor && b.vel.y <= 0) {
        // resting on the ground: stop, stop spinning
        p.y = floor;
        b.vel.set(0, 0, 0);
        b.spin.multiplyScalar(0);
      } else {
        b.vel.y -= 9 * dt;
        p.addScaledVector(b.vel, dt);
        b.mesh.rotation.x += b.spin.x * dt;
        b.mesh.rotation.y += b.spin.y * dt;
        b.mesh.rotation.z += b.spin.z * dt;
      }
      // fade out over the last 0.6 s
      const m = b.mesh.material as T.MeshStandardMaterial,
        base = m.metalness > 0.05 ? 0.75 : 1;
      m.opacity = base * Math.min(1, b.life / 0.6);
    }
  }

  private drop(b: Bit) {
    b.mesh.removeFromParent();
    (b.mesh.material as T.Material).dispose();
  }

  /** For tests / the debug overlay: how many bits are flying right now. */
  get bitCount() {
    return this.bits.length;
  }
}
