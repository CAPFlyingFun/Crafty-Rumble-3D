import * as T from 'three';
import { BY_ID, CELL, cellRot, cellScale, copyCells, key, packRot, SCALE_MAX, SCALE_MIN, SCALE_STEP, buildCheck, TOUCH_RULE, wheel, type Cell, type PartId } from './catalog';
import { createPart, rotQuat, WHEELS } from './parts';
import { fitBox, fitMachine } from './snug';
import { BIG_WHEEL } from './household'; // ── parts ──

/** v0.1.21: 'resize' = tap a part, then grow/shrink it with the − / + panel (like Blender's S key). */
/** v0.1.24: 'rotate' = tap a part, then turn it with the Rotate panel (yaw around Y, tilt around Z). */
export type EditorMode = 'place' | 'replace' | 'move' | 'remove' | 'orbit' | 'resize' | 'rotate';
export type Point = Pick<Cell, 'x' | 'y' | 'z'>;
export interface Hit {
  cell: Cell;
  normal: Point;
}
export interface EditRequest {
  mode: EditorMode;
  part: PartId;
  hit: Hit;
  source?: Cell;
}
export interface EditPlan {
  target: Point;
  part: PartId;
  next: Cell[] | null;
  message: string;
  noop?: boolean;
}
const same = (a: Point, b: Point) => key(a) === key(b);
// ── parts: wheel spacing for every wheel size (v0.1.11) ──
/**
 * Round wheels are a bit bigger than one block (so they reach the ground under the chassis).
 * Two wheels in the same row (same z) overlap when the distance between their centres is less
 * than their two radii added up:
 *  - normal wheels (radius ≈ 0.5–0.64): side by side is too close, diagonal is fine (same as before).
 *  - big wheels (radius > BIG_WHEEL, e.g. jar lid, large tire): their disc also covers the blocks
 *    around them in their row, so those 8 cells must stay empty. They join the machine sideways
 *    (through the block next to them in z), like every wheel does.
 * Checks the part at `at` both ways (as a wheel, and as a block next to a big wheel).
 * Returns a message, or null when that spot is fine.
 */
export function wheelTouch(cells: Cell[], at: Point): string | null {
  const here = cells.find((c) => same(c, at));
  if (!here) return null;
  // v0.1.21: a resized wheel's disc is radius × its scale
  const sized = (c: Cell) => (WHEELS[c.id] ? { radius: WHEELS[c.id]!.radius * cellScale(c) } : undefined);
  const mine = sized(here);
  for (const c of cells) {
    if (c === here || c.z !== at.z) continue;
    const other = sized(c),
      dx = c.x - at.x,
      dy = c.y - at.y;
    if (mine && other && Math.hypot(dx, dy) < mine.radius + other.radius - 0.01)
      return 'Too close: wheels would touch. Leave one block between wheels.';
    // a big wheel's disc against a plain block (closest point of the block's square to the wheel centre)
    const big = mine && mine.radius > BIG_WHEEL ? mine : other && other.radius > BIG_WHEEL ? other : null;
    if (big && !(mine && other)) {
      const near = Math.hypot(Math.max(0, Math.abs(dx) - 0.5), Math.max(0, Math.abs(dy) - 0.5));
      if (near < big.radius - 0.02) return 'Big wheel needs room: keep the cells around it in its row empty.';
    }
  }
  return null;
}
// ── end parts ──
/**
 * v0.1.21 Resize: plan changing the part at `at` to size `s` (clamped to 0.5×…2× and snapped to 0.25 steps).
 * Same rules as building: a wheel grown too big to fit next to its neighbours is refused with the reason.
 * Returns the new layout (next) or a message why not.
 */
export function planResize(
  cells: Cell[],
  at: Point,
  s: number,
  extra?: (next: Cell[]) => string | null,
): { next: Cell[] | null; message: string; size: number } {
  const size = Math.round(Math.min(SCALE_MAX, Math.max(SCALE_MIN, s)) / SCALE_STEP) * SCALE_STEP,
    here = cells.find((c) => same(c, at));
  if (!here) return { next: null, message: 'Tap a part to resize it.', size };
  // (Joshua: every object can be resized — the core too.)
  const next = cells.map((c) => {
    if (!same(c, at)) return { ...c };
    const { s: _old, ...rest } = c;
    return size === 1 ? rest : { ...rest, s: size }; // 1× is stored as "no s" (old saves look the same)
  });
  const issue = wheelTouch(next, at) || extra?.(next) || null;
  if (issue) return { next: null, message: issue, size };
  return { next, message: `${BY_ID[here.id].name}: ${size}×`, size };
}
/**
 * v0.1.24 Rotate: plan turning the part at `at` by quarter turns — `yaw` around Y (it faces another way)
 * and `tilt` around Z (nose up / down). The model, collision shape, weapon direction and cockpit seat all
 * follow. Wheels and treads must keep their axle sideways (that's the only way they can roll), so they
 * can be flipped end-for-end or tilted, but not turned a quarter around Y.
 */
export function planRotate(
  cells: Cell[],
  at: Point,
  yaw: number,
  tilt: number,
  extra?: (next: Cell[]) => string | null,
): { next: Cell[] | null; message: string } {
  const here = cells.find((c) => same(c, at));
  if (!here) return { next: null, message: 'Tap a part to rotate it.' };
  const now = cellRot(here),
    y = (((now.yaw + yaw) % 4) + 4) % 4,
    t = (((now.tilt + tilt) % 4) + 4) % 4;
  if (wheel(here.id) && y % 2 === 1)
    return { next: null, message: `${BY_ID[here.id].name} must roll forward: its axle has to stay sideways.` };
  const r = packRot(y, t);
  const next = cells.map((c) => {
    if (!same(c, at)) return { ...c };
    const { r: _old, ...rest } = c;
    return r === undefined ? rest : { ...rest, r }; // the normal way up is stored as "no r"
  });
  const issue = wheelTouch(next, at) || extra?.(next) || null;
  if (issue) return { next: null, message: issue };
  return { next, message: `${BY_ID[here.id].name}: ${ROT_LABEL(y, t)}` };
}
/** Short words for a rotation (shown in the panel and the toast). */
export const ROT_LABEL = (yaw: number, tilt: number) =>
  yaw === 0 && tilt === 0 ? 'normal' : [yaw ? `turned ${yaw * 90}°` : '', tilt ? `tilted ${tilt * 90}°` : ''].filter(Boolean).join(', ');
/**
 * Plan putting `part` at an exact grid spot (used by the ghost: X/Y/Z nudges move `target`).
 *  place   → a new part at target (must be empty)
 *  move    → `source` moves to target
 *  replace → the block already at target is swapped for `part`
 */
export function planAt(
  cells: Cell[],
  target: Point,
  part: PartId,
  canUse: (part: PartId, count: number) => boolean,
  mode: 'place' | 'move' | 'replace' | 'remove' = 'place',
  source?: Cell,
  why?: (part: PartId) => string,
  /** lead (v0.1.12): extra rule for the machine's size class (block budget, build space, banned parts). */
  extra?: (next: Cell[]) => string | null,
): EditPlan {
  const bad = (message: string): EditPlan => ({ target, part, next: null, message });
  let next = copyCells(cells);
  if (mode === 'remove') {
    const old = next.find((c) => same(c, target));
    if (!old) return bad('Nothing here to remove.');
    next = next.filter((c) => !same(c, target)); // v0.1.23: the core can be removed too (put it back from Frame)
    const issue = buildCheck(next);
    if (issue) return bad(issue === TOUCH_RULE ? 'Other parts hold on through this one. Remove those first.' : issue);
    return { target, part: old.id, next, message: 'Remove ' + BY_ID[old.id].name + '?' };
  }
  if (mode === 'replace') {
    const old = next.find((c) => same(c, target));
    if (!old) return bad('Move the ghost onto a block to swap it.');
    if (old.id === part) return { target, part, next: null, message: BY_ID[part].name + ' already installed.', noop: true };
    next = next.map((c) => (same(c, target) ? { x: c.x, y: c.y, z: c.z, id: part } : c)); // a swapped-in part starts at 1×
  } else {
    if (mode === 'move' && source) {
      if (same(source, target)) return { target, part, next: null, message: 'Nudge the ghost to a new spot.', noop: true };
      next = next.filter((c) => !same(c, source));
    }
    if (next.some((c) => same(c, target))) return bad('This spot is taken.');
    // a moved part keeps its size (v0.1.21)
    next.push({ x: target.x, y: target.y, z: target.z, id: part, ...(mode === 'move' && source?.s !== undefined ? { s: source.s } : {}), ...(mode === 'move' && source?.r !== undefined ? { r: source.r } : {}) }); // a moved part keeps its size and turn
  }
  const issue = buildCheck(next) || wheelTouch(next, target) || (mode === 'place' || mode === 'move' || mode === 'replace' ? extra?.(next) ?? null : null);
  if (issue) return bad(issue === TOUCH_RULE ? 'Not touching your machine here.' : issue);
  if (mode !== 'move' && !canUse(part, next.filter((c) => c.id === part).length))
    return bad(why ? why(part) : 'Part locked or insufficient inventory.');
  return {
    target,
    part,
    next,
    message: (mode === 'move' ? 'Move ' : mode === 'replace' ? 'Swap in ' : 'Place ') + BY_ID[part].name + ' here?',
  };
}
/** A part waiting for the player to confirm (✓ Place) — shown as a see-through ghost they can nudge. */
export interface Pending {
  target: Point;
  part: PartId;
  mode: 'place' | 'move' | 'replace' | 'remove';
  source?: Cell;
  plan: EditPlan;
}
export function editPlan(
  cells: Cell[],
  req: EditRequest,
  canUse: (part: PartId, count: number) => boolean,
  fixed = false,
  extra?: (next: Cell[]) => string | null, // lead (v0.1.12): size-class rule
): EditPlan {
  const { mode, hit, source } = req,
    part = mode === 'move' && source ? source.id : mode === 'remove' ? hit.cell.id : req.part;
  const dest =
    mode === 'place' || mode === 'move'
      ? { x: hit.cell.x + hit.normal.x, y: hit.cell.y + hit.normal.y, z: hit.cell.z + hit.normal.z }
      : { x: hit.cell.x, y: hit.cell.y, z: hit.cell.z };
  const bad = (message: string): EditPlan => ({ target: dest, part, next: null, message });
  const good = (next: Cell[], message: string): EditPlan => ({ target: dest, part, next, message });
  if (mode === 'orbit') return bad('Drag to orbit the workshop.');
  if (fixed && mode !== 'replace') return bad('Fixed chassis supports replacement only.');
  let next = copyCells(cells);
  if (mode === 'move' && !source) return bad('Tap or drag a block to move it.');
  if (mode === 'move' && source && same(source, dest))
    return { target: dest, part, next: null, message: 'Release on another face to move.', noop: true };
  if (mode === 'remove') next = next.filter((c) => !same(c, hit.cell));
  else if (mode === 'replace') {
    if (hit.cell.id === part)
      return {
        target: dest,
        part,
        next: null,
        message: BY_ID[part].name + ' already installed.',
        noop: true,
      };
    next = next.map((c) => (same(c, hit.cell) ? { x: c.x, y: c.y, z: c.z, id: part } : c)); // a swapped-in part starts at 1×
  } else {
    if (mode === 'move') next = next.filter((c) => !same(c, source!));
    if (next.some((c) => same(c, dest))) return bad('This cell is occupied.');
    // a moved part keeps its size (v0.1.21)
    next.push({ x: dest.x, y: dest.y, z: dest.z, id: part, ...(mode === 'move' && source?.s !== undefined ? { s: source.s } : {}), ...(mode === 'move' && source?.r !== undefined ? { r: source.r } : {}) }); // a moved part keeps its size and turn
  }
  const issue = buildCheck(next) || (mode !== 'remove' ? wheelTouch(next, dest) ?? extra?.(next) ?? null : null);
  if (issue) return bad(issue === TOUCH_RULE ? (mode === 'remove' ? 'Other parts hold on through this one. Remove those first.' : 'Not touching your machine here.') : issue);
  if (mode !== 'remove' && mode !== 'move' && !canUse(part, next.filter((c) => c.id === part).length))
    return bad('Part locked or insufficient inventory.');
  return good(
    next,
    mode === 'remove'
      ? 'Remove ' + BY_ID[part].name
      : mode === 'move'
        ? 'Move ' + BY_ID[part].name
        : mode === 'replace'
          ? 'Replace with ' + BY_ID[part].name
          : 'Attach ' + BY_ID[part].name,
  );
}
interface EditorHooks {
  cells: () => Cell[];
  mode: () => EditorMode;
  part: () => PartId;
  fixed: () => boolean;
  allowed: (part: PartId, quantity: number) => boolean;
  commit: (cells: Cell[], message: string) => void;
  hint: (message: string) => void;
  orbit: (dx: number, dy: number) => void;
  zoom: (factor: number) => void;
  active: () => boolean;
  /** Called whenever the ghost appears, moves or goes away (main.ts redraws the X/Y/Z panel). */
  pendingChanged?: (p: Pending | null) => void;
  /** Why a part can't be used right now (locked, or none left), for the ghost's message. */
  why?: (part: PartId) => string;
  /** lead (v0.1.12): the size class's own rule for a new layout (null = fine). */
  extra?: (next: Cell[]) => string | null;
  /** v0.1.21 Resize mode: a part was tapped (null = tapped empty space). main.ts shows the − / + panel. */
  picked?: (cell: Cell | null) => void;
}
export class WorkshopEditor {
  /** True while main.ts is dragging a part from the tray; the editor's own hover preview pauses. */
  paletteDragging = false;
  /** The ghost part waiting for ✓ Place (null = nothing pending). */
  pending: Pending | null = null;
  /** Blender-style axis arrows shown on the ghost while it waits: X red, Y green, Z blue. */
  private axes = new T.AxesHelper(CELL * 0.95);
  private ray = new T.Raycaster();
  private bounds = new T.Box3();
  private ghost = new T.Group();
  private ghostModel: T.Group | null = null;
  private ghostPart: PartId | null = null;
  /** The ghost model's normal scale (the grid's size × the part's real size). */
  private ghostScale = new T.Vector3(1, 1, 1);
  private outline: T.LineSegments;
  private sourceOutline: T.LineSegments;
  private source: Cell | null = null;
  private down: {
    x: number;
    y: number;
    px: number;
    py: number;
    hit: Hit | null;
    drag: boolean;
    moving: boolean;
    id: number;
  } | null = null;
  private touches = new Map<number, T.Vector2>();
  private pinch = 0;
  private boxGeo = new T.BoxGeometry(CELL * 1.02, CELL * 1.02, CELL * 1.02);
  private edgeGeo = new T.EdgesGeometry(this.boxGeo);
  private lastKey = '';
  constructor(
    private canvas: HTMLCanvasElement,
    private camera: T.Camera,
    private scene: T.Group,
    private hooks: EditorHooks,
  ) {
    this.outline = new T.LineSegments(
      this.edgeGeo,
      new T.LineBasicMaterial({ color: 0x90e2a2, transparent: true, opacity: 0.95, depthTest: false }),
    );
    this.outline.renderOrder = 40;
    this.ghost.add(this.outline);
    this.ghost.visible = false;
    (this.axes.material as T.LineBasicMaterial).depthTest = false;
    this.axes.renderOrder = 42;
    this.axes.visible = false;
    this.ghost.add(this.axes);
    this.scene.add(this.ghost);
    this.sourceOutline = new T.LineSegments(
      this.edgeGeo,
      new T.LineBasicMaterial({ color: 0xf5b75e, depthTest: false }),
    );
    this.sourceOutline.renderOrder = 41;
    this.sourceOutline.visible = false;
    this.scene.add(this.sourceOutline);
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onCancel);
    canvas.addEventListener('pointerleave', () => {
      if (!this.down) this.hideGhost();
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (hooks.active()) {
          e.preventDefault();
          hooks.zoom(Math.exp(-e.deltaY * 0.0015));
        }
      },
      { passive: false },
    );
  }
  inside(x: number, y: number) {
    const r = this.canvas.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }
  pick(x: number, y: number, ignore?: Cell): Hit | null {
    if (!this.inside(x, y)) return null;
    const r = this.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    this.camera.updateMatrixWorld(true);
    this.ray.setFromCamera(
      new T.Vector2(((x - r.left) / r.width) * 2 - 1, (-(y - r.top) / r.height) * 2 + 1),
      this.camera,
    );
    let best: Hit | null = null,
      distance = Infinity;
    const half = CELL * 0.495;
    for (const c of this.hooks.cells()) {
      if (ignore && same(c, ignore)) continue;
      const center = new T.Vector3(c.x * CELL, c.y * CELL, c.z * CELL);
      this.bounds.min.copy(center).addScalar(-half);
      this.bounds.max.copy(center).addScalar(half);
      const point = this.ray.ray.intersectBox(this.bounds, new T.Vector3());
      if (!point) continue;
      const dist = point.distanceTo(this.ray.ray.origin);
      if (dist >= distance) continue;
      distance = dist;
      const delta = point.sub(center),
        abs = [Math.abs(delta.x), Math.abs(delta.y), Math.abs(delta.z)],
        axis = abs.indexOf(Math.max(...abs));
      let normal: Point = { x: 0, y: 0, z: 0 };
      if (axis === 0) normal.x = Math.sign(delta.x);
      else if (axis === 1) normal.y = Math.sign(delta.y);
      else normal.z = Math.sign(delta.z);
      best = { cell: c, normal };
    }
    return best;
  }
  private setSource(c: Cell | null) {
    this.source = c;
    this.sourceOutline.visible = !!c;
    if (c) this.hug(this.sourceOutline, this.hooks.cells(), c);
  }
  /**
   * v0.1.30: fit an outline box around a part as it really is: its true size, resized, turned, and slid snug
   * against its neighbour. (The boxes used to be one full block for everything.) Returns how far the part sits
   * from the middle of its block.
   */
  private hug(box: T.LineSegments, cells: Cell[], c: Cell, at: Point = { x: 0, y: 0, z: 0 }) {
    const i = cells.findIndex((o) => same(o, c));
    if (i < 0) return new T.Vector3();
    const fit = fitMachine(cells)[i],
      { center, size } = fitBox(cells[i], fit),
      air = 0.04; // a hair of space, so the lines don't sink into the part
    box.position.set(center[0] - at.x, center[1] - at.y, center[2] - at.z).multiplyScalar(CELL);
    box.scale.set(size[0] + air, size[1] + air, size[2] + air).divideScalar(1.02);
    return new T.Vector3(...fit.offset).multiplyScalar(CELL);
  }
  /** v0.1.21 Resize mode: outline the part being resized (main.ts calls this again after each size change). */
  highlight(c: Cell | null) {
    this.setSource(c);
  }
  reset() {
    this.clearPending();
    this.setSource(null);
    this.down = null;
    this.touches.clear();
    this.pinch = 0;
    this.hideGhost();
  }
  hideGhost() {
    if (this.pending) {
      // a waiting ghost stays visible until ✓ Place or ✕ Cancel
      this.lastKey = '';
      this.preview(this.pending.plan);
      return;
    }
    this.ghost.visible = false;
    this.lastKey = '';
  }
  // ───────────── Ghost placement (place → nudge X/Y/Z → ✓ Place) ─────────────
  /** Start (or replace) the waiting ghost from a plan. Invalid spots are allowed: the ghost turns red. */
  private hold(plan: EditPlan, mode: Pending['mode'], source?: Cell) {
    this.pending = { target: { ...plan.target }, part: plan.part, mode, source, plan };
    this.refresh();
  }
  private refresh() {
    const p = this.pending;
    if (!p) return;
    p.plan = planAt(this.hooks.cells(), p.target, p.part, this.hooks.allowed, p.mode, p.source, this.hooks.why, this.hooks.extra);
    this.lastKey = '';
    this.preview(p.plan);
    // remove: a red outline on the block (no X/Y/Z arrows, it isn't moving anywhere)
    if (p.mode === 'remove') (this.outline.material as T.LineBasicMaterial).color.setHex(p.plan.next ? 0xff5a4e : 0xe3bd79);
    this.axes.visible = p.mode !== 'remove';
    this.hooks.pendingChanged?.(p);
  }
  /** Move the ghost one grid block along x, y or z. */
  nudge(dx: number, dy: number, dz: number) {
    const p = this.pending;
    if (!p) return;
    p.target = { x: p.target.x + dx, y: p.target.y + dy, z: p.target.z + dz };
    this.refresh();
  }
  /** ✓ Place: commit the ghost if its spot is allowed. Returns true when it was placed. */
  confirm() {
    const p = this.pending;
    if (!p) return false;
    if (!p.plan.next) {
      this.hooks.hint(p.plan.message);
      return false;
    }
    const plan = p.plan;
    this.clearPending(false);
    this.apply(plan);
    return true;
  }
  /** ✕ Cancel: throw the ghost away, nothing changes. */
  clearPending(notify = true) {
    if (!this.pending) return;
    this.pending = null;
    this.axes.visible = false;
    this.setSource(null);
    this.ghost.visible = false;
    this.lastKey = '';
    if (notify) this.hooks.pendingChanged?.(null);
  }
  private preview(plan: EditPlan | null) {
    if (!plan) {
      this.hideGhost();
      return;
    }
    const hash = key(plan.target) + plan.part + plan.message + !!plan.next;
    if (hash === this.lastKey) return;
    this.lastKey = hash;
    this.ghost.position.set(plan.target.x * CELL, plan.target.y * CELL, plan.target.z * CELL);
    this.ghost.visible = true;
    // v0.1.30: show the part exactly as it will sit (real size, its own resize and turn, snug to its neighbour).
    // On a spot that isn't allowed, show it as if it were there anyway.
    const moving = this.pending?.mode === 'move' ? this.pending.source : this.hooks.mode() === 'move' ? this.source : null,
      placed: Cell = plan.next?.find((c) => same(c, plan.target)) ?? { ...plan.target, id: plan.part, ...(moving?.s !== undefined ? { s: moving.s } : {}), ...(moving?.r !== undefined ? { r: moving.r } : {}) },
      layout = plan.next ?? [...this.hooks.cells().filter((c) => !same(c, plan.target) && !(moving && same(c, moving))), placed],
      slide = this.hug(this.outline, layout, placed, plan.target);
    const line = this.outline.material as T.LineBasicMaterial;
    line.color.setHex(plan.next ? 0x9eeab1 : plan.noop ? 0xe3bd79 : 0xff7c70);
    if (this.ghostPart !== plan.part) {
      if (this.ghostModel) {
        this.ghostModel.traverse((o) => {
          if (o instanceof T.Mesh) (o.material as T.Material).dispose();
        });
        this.ghostModel.removeFromParent();
      }
      this.ghostModel = createPart(plan.part);
      this.ghostScale.copy(this.ghostModel.scale);
      this.ghostPart = plan.part;
      this.ghostModel.traverse((o) => {
        if (o instanceof T.Mesh) {
          const m = (o.material as T.MeshStandardMaterial).clone();
          m.transparent = true;
          m.opacity = 0.38;
          m.depthWrite = false;
          o.material = m;
          o.castShadow = false;
          o.receiveShadow = false;
          o.renderOrder = 38;
        }
      });
      this.ghost.add(this.ghostModel);
    }
    this.ghostModel!.position.copy(slide);
    this.ghostModel!.quaternion.copy(rotQuat(placed));
    this.ghostModel!.scale.copy(this.ghostScale).multiplyScalar(cellScale(placed));
    this.axes.position.copy(slide);
    this.ghostModel!.visible = this.hooks.mode() !== 'remove' && !plan.noop;
    this.hooks.hint(plan.message);
  }
  private plan(hit: Hit, mode: EditorMode, part = this.hooks.part(), source = this.source ?? undefined) {
    return editPlan(this.hooks.cells(), { mode, part, hit, source }, this.hooks.allowed, this.hooks.fixed(), this.hooks.extra);
  }
  // ───────────── Drag-from-tray support ─────────────
  // The six face directions a new block can attach on.
  private static FACES: Point[] = [
    { x: 1, y: 0, z: 0 },
    { x: -1, y: 0, z: 0 },
    { x: 0, y: 1, z: 0 },
    { x: 0, y: -1, z: 0 },
    { x: 0, y: 0, z: 1 },
    { x: 0, y: 0, z: -1 },
  ];
  /** Converts a point in the workshop (3D) into screen pixels, so we can measure how close it is to the finger. */
  private toScreen(p: T.Vector3) {
    const r = this.canvas.getBoundingClientRect();
    const v = this.scene.localToWorld(p.clone()).project(this.camera);
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }
  /**
   * Finds where a dragged part should go.
   * 1. If the finger is right on a face and that spot is allowed, use it.
   * 2. Otherwise snap to the closest allowed spot within `reach` pixels,
   *    so you don't have to land exactly on a tiny face on a phone screen.
   * Fixed chassis swaps an existing block (replace); Free blocks attach a new one (place).
   */
  snapPlan(x: number, y: number, part: PartId, reach = 80): EditPlan | null {
    if (!this.inside(x, y)) return null;
    const mode: EditorMode = this.hooks.fixed() ? 'replace' : 'place';
    const hit = this.pick(x, y),
      exact = hit ? this.plan(hit, mode, part) : null;
    if (exact?.next) return exact;
    this.camera.updateMatrixWorld(true);
    const look = this.camera.getWorldDirection(new T.Vector3());
    let best: EditPlan | null = null,
      bestDist = reach;
    for (const c of this.hooks.cells()) {
      const center = new T.Vector3(c.x * CELL, c.y * CELL, c.z * CELL);
      if (mode === 'replace') {
        const s = this.toScreen(center),
          d = Math.hypot(s.x - x, s.y - y);
        if (d >= bestDist) continue;
        const p = this.plan({ cell: c, normal: { x: 0, y: 1, z: 0 } }, 'replace', part);
        if (p.next) {
          best = p;
          bestDist = d;
        }
        continue;
      }
      for (const n of WorkshopEditor.FACES) {
        if (n.x * look.x + n.y * look.y + n.z * look.z > -0.05) continue; // skip faces pointing away from the camera (hidden sides)
        const face = center.clone().add(new T.Vector3(n.x, n.y, n.z).multiplyScalar(CELL * 0.5));
        const s = this.toScreen(face),
          d = Math.hypot(s.x - x, s.y - y);
        if (d >= bestDist) continue;
        const p = this.plan({ cell: c, normal: n }, 'place', part);
        if (p.next) {
          best = p;
          bestDist = d;
        }
      }
    }
    return best ?? exact; // no allowed spot nearby → show the red "why not" message from the exact face, if any
  }
  /** Live ghost while dragging from the tray. Returns 'ok' (green), 'bad' (red) or 'none' (not over the machine). */
  palettePreview(x: number, y: number, part: PartId): 'ok' | 'bad' | 'none' {
    if (!this.hooks.active() || !this.inside(x, y)) {
      this.hideGhost();
      return 'none';
    }
    const plan = this.snapPlan(x, y, part);
    if (!plan) {
      this.hideGhost();
      this.hooks.hint(
        this.hooks.fixed()
          ? 'Drag onto a block to swap it.'
          : 'Move closer to your machine — the part snaps to the nearest open spot.',
      );
      return 'none';
    }
    this.preview(plan);
    return plan.next ? 'ok' : 'bad';
  }
  /** Drop from the tray. Returns true when the part was actually attached/swapped. */
  paletteDrop(x: number, y: number, part: PartId) {
    const plan = this.snapPlan(x, y, part);
    if (!plan) {
      this.hideGhost();
      return false;
    }
    // Don't attach yet: leave a ghost the player can nudge with X/Y/Z, then ✓ Place.
    this.hold(plan, this.hooks.fixed() ? 'replace' : 'place');
    return true;
  }
  private apply(p: EditPlan) {
    this.hideGhost();
    if (p.next) {
      this.setSource(null);
      this.hooks.commit(p.next, p.message);
    } else this.hooks.hint(p.message);
  }
  private onDown = (e: PointerEvent) => {
    if (!this.hooks.active() || (e.button !== 0 && e.pointerType === 'mouse')) return;
    this.touches.set(e.pointerId, new T.Vector2(e.clientX, e.clientY));
    this.canvas.setPointerCapture(e.pointerId);
    if (this.touches.size > 1) {
      const a = [...this.touches.values()];
      this.pinch = a[0].distanceTo(a[1]);
      if (this.down) this.down.drag = true;
      this.hideGhost();
      return;
    }
    const hit = this.pick(e.clientX, e.clientY),
      mode = this.hooks.mode();
    this.down = {
      x: e.clientX,
      y: e.clientY,
      px: e.clientX,
      py: e.clientY,
      hit,
      drag: false,
      moving: mode === 'move' && !!hit,
      id: e.pointerId,
    };
    if (mode === 'move' && hit && !this.source) this.setSource(hit.cell);
  };
  private onMove = (e: PointerEvent) => {
    if (!this.hooks.active() || this.paletteDragging) return;
    if (this.touches.has(e.pointerId)) this.touches.get(e.pointerId)!.set(e.clientX, e.clientY);
    if (this.touches.size > 1) {
      const a = [...this.touches.values()];
      const d = a[0].distanceTo(a[1]);
      if (this.pinch > 0 && d > 0) this.hooks.zoom(d / this.pinch);
      this.pinch = d;
      return;
    }
    const mode = this.hooks.mode(),
      d = this.down;
    if (d) {
      if (d.id !== e.pointerId) return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) d.drag = true;
      if (d.drag && d.moving && this.source) {
        let hit = this.pick(e.clientX, e.clientY, this.source);
        this.preview(hit ? this.plan(hit, 'move') : null);
      } else if (d.drag) {
        this.hideGhost();
        this.hooks.orbit(e.clientX - d.px, e.clientY - d.py);
      }
      d.px = e.clientX;
      d.py = e.clientY;
      return;
    }
    if (mode === 'orbit' || mode === 'resize' || mode === 'rotate' || this.pending) {
      this.hideGhost();
      return;
    }
    const hit = this.pick(e.clientX, e.clientY, mode === 'move' ? (this.source ?? undefined) : undefined);
    if (mode === 'move' && !this.source) {
      this.hideGhost();
      if (hit) this.hooks.hint('Drag ' + BY_ID[hit.cell.id].name + ' to another face.');
      return;
    }
    this.preview(hit ? this.plan(hit, mode) : null);
  };
  private onUp = (e: PointerEvent) => {
    this.touches.delete(e.pointerId);
    if (this.pinch) {
      if (!this.touches.size) {
        this.down = null;
        this.pinch = 0;
      }
      return;
    }
    const d = this.down;
    this.down = null;
    if (!d || !this.hooks.active()) return;
    const mode = this.hooks.mode();
    if (d.drag) {
      if (d.moving && this.source) {
        let h = this.pick(e.clientX, e.clientY, this.source);
        if (h) this.hold(this.plan(h, 'move'), 'move', this.source);
        else {
          this.hideGhost();
          this.hooks.hint('Drop onto a visible face to move the part.');
        }
      }
      return;
    }
    if (mode === 'resize' || mode === 'rotate') {
      // tap a part to pick it for resizing / rotating (tapping empty space clears the pick)
      this.setSource(d.hit?.cell ?? null);
      this.hooks.picked?.(d.hit?.cell ?? null);
      return;
    }
    if (!d.hit || mode === 'orbit') return;
    if (mode === 'move') {
      if (!this.source) {
        this.setSource(d.hit.cell); // v0.1.23: the core moves like any part
        return;
      }
      if (same(d.hit.cell, this.source)) {
        this.hooks.hint('Now tap another exposed face, or drag the selected block.');
        return;
      }
      const h = this.pick(e.clientX, e.clientY, this.source);
      if (h) this.hold(this.plan(h, 'move'), 'move', this.source);
      return;
    }
    // tapping a face in Attach / Replace makes a ghost too; Remove happens right away
    // every change waits for ✓: Attach / Replace show the ghost, Remove outlines the block in red
    if (mode === 'remove') this.hold({ target: { ...d.hit.cell }, part: d.hit.cell.id, next: null, message: '' }, 'remove');
    else if (mode === 'place' || mode === 'replace') this.hold(this.plan(d.hit, mode), mode);
  };
  private onCancel = () => {
    this.down = null;
    this.touches.clear();
    this.pinch = 0;
    this.hideGhost();
  };
}
