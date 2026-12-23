/*
 * Crafty Rumble 3D — household part models (agent: parts, v0.1.11).
 *
 * Original procedural models for the everyday-object parts in catalog.ts (HOUSEHOLD section).
 * Same rules as parts.ts:
 *  - Built in "cell units" (a cell runs from -0.5 to +0.5); createPart() scales by CELL.
 *  - Blocks reach every face of their cell, so neighbours look bolted on.
 *  - Wheels are centred on their axle (the origin) and roll around z.
 *  - Treads reach a bit BELOW their cell (to y -0.62, like a wheel's bottom), so a tracked
 *    machine rides on its treads instead of dragging its blocks.
 * All the little boxes/cylinders get merged per material by partkit.ts, so a model with 60
 * details still costs only a handful of draw calls.
 */
import * as T from 'three';
import type {HouseholdId} from './catalog';
import {box, cyl, cone, ring, mat, tex, rnd, ledMat, spinner} from './partkit';

// ───────────── wheel sizes (cell units) ─────────────
/**
 * Round wheels: radius and half width. A wheel's centre is its cell's centre, so a wheel with
 * radius > 0.5 reaches below the blocks beside it — that's the ground clearance.
 *  - radius ≈ 0.52 (button): almost no clearance, fast and light.
 *  - radius 0.55–0.64 (spool, small tire, cap, tire): normal.
 *  - radius > 0.7 (large tire, jar lid): "big wheels" — they lift the chassis higher and roll faster,
 *    but their disc covers the neighbouring cells of their row, so the Workshop asks for a clear
 *    ring of space around them (see wheelTouch in editor.ts and BIG_WHEEL in this file).
 */
export const HOUSEHOLD_WHEELS: Partial<Record<HouseholdId, {radius: number; halfWidth: number}>> = {
  button: {radius: 0.52, halfWidth: 0.09},
  spool: {radius: 0.55, halfWidth: 0.3},
  tire_s: {radius: 0.56, halfWidth: 0.2},
  tire_l: {radius: 0.82, halfWidth: 0.28},
  lid: {radius: 0.9, halfWidth: 0.18},
};
/** Wheels with a radius above this need empty cells around them in their own row. */
export const BIG_WHEEL = 0.7;

// ───────────── canvas textures (painted once, shared) ─────────────
const corkTex = () =>
  tex('cork', (c, s) => {
    c.fillStyle = '#c59a63';
    c.fillRect(0, 0, s, s);
    for (let i = 0; i < 420; i++) {
      const v = rnd(i);
      c.fillStyle = v < 0.45 ? '#8e6334' : v < 0.8 ? '#e1bd86' : '#6d4a22';
      c.fillRect(rnd(i + 1) * s, rnd(i + 2) * s, 1 + rnd(i + 3) * 2.5, 1 + rnd(i + 4) * 2);
    }
  });
const spongeTex = () =>
  tex('sponge', (c, s) => {
    c.fillStyle = '#f5d547';
    c.fillRect(0, 0, s, s);
    for (let i = 0; i < 90; i++) {
      c.fillStyle = rnd(i + 5) < 0.6 ? '#c9a826' : '#ffe98a';
      c.beginPath();
      c.arc(rnd(i) * s, rnd(i + 9) * s, 0.8 + rnd(i + 3) * 2.6, 0, Math.PI * 2);
      c.fill();
    }
  });
const corrugatedTex = () =>
  tex('corrugated', (c, s) => {
    c.fillStyle = '#b08a5a';
    c.fillRect(0, 0, s, s);
    for (let x = 0; x < s; x += 6) {
      c.fillStyle = '#946f43';
      c.fillRect(x, 0, 2, s);
      c.fillStyle = '#c4a172';
      c.fillRect(x + 3, 0, 1, s);
    }
  });
const coinTex = () =>
  tex('coin', (c, s) => {
    // a coin face: raised rim, an inner ring and a little star (original design, no real currency)
    c.fillStyle = '#d29a55';
    c.fillRect(0, 0, s, s);
    c.strokeStyle = '#8f5f2a';
    c.lineWidth = 3;
    c.beginPath();
    c.arc(s / 2, s / 2, s * 0.42, 0, Math.PI * 2);
    c.stroke();
    c.lineWidth = 1.5;
    c.beginPath();
    c.arc(s / 2, s / 2, s * 0.3, 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = '#f0c27e';
    c.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5 - Math.PI / 2,
        r = i % 2 ? s * 0.08 : s * 0.19;
      c.lineTo(s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r);
    }
    c.fill();
  });
const eraserSleeveTex = () =>
  tex('eraser-sleeve', (c, s) => {
    c.fillStyle = '#2f6fd6';
    c.fillRect(0, 0, s, s);
    c.fillStyle = '#ffffff';
    c.fillRect(0, s * 0.38, s, s * 0.24);
    c.fillStyle = '#2f6fd6';
    c.font = `bold ${Math.round(s * 0.17)}px sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('ERASE', s / 2, s / 2 + 1);
  }, 128);
const canLabelTex = () =>
  tex('can-label', (c, s) => {
    // a made-up "BEANS" label: red band, cream stripe, little bean dots
    c.fillStyle = '#c23b2e';
    c.fillRect(0, 0, s, s);
    c.fillStyle = '#f3e6c4';
    c.fillRect(0, s * 0.35, s, s * 0.3);
    c.fillStyle = '#7a3b1c';
    for (let i = 0; i < 8; i++) {
      c.beginPath();
      c.ellipse((i + 0.5) * (s / 8), s / 2, s * 0.035, s * 0.05, 0.4, 0, Math.PI * 2);
      c.fill();
    }
  });

// ───────────── shared helpers ─────────────
const AXLE = 0x8d989b;
/** Axle stub through the whole cell along z, so a wheel meets the block beside it. */
function axleStub(g: T.Object3D) {
  cyl(g, 0, 0, 0, 0.08, 1, mat(AXLE, 0.4, 0.8), 'z');
}
/** A rubber tire of any size: tyre body, tread blocks, side bead, metal hub. */
function tireModel(g: T.Group, radius: number, halfWidth: number, color: number) {
  axleStub(g);
  const rubber = mat(color, 0.9),
    tread = mat(0x1b1f1f, 0.95),
    hub = mat(0xa3aba5, 0.35, 0.7),
    w = halfWidth * 2;
  cyl(g, 0, 0, 0, radius * 0.92, w, rubber, 'z');
  const n = Math.round(radius * 30); // more tread blocks on a bigger tire
  for (let i = 0; i < n; i++) {
    const a = (i * Math.PI * 2) / n,
      t = box(g, Math.cos(a) * radius * 0.94, Math.sin(a) * radius * 0.94, 0, 0.09, radius * 0.17, w * 1.0, tread);
    t.rotation.z = a;
  }
  for (const z of [-1, 1]) {
    ring(g, 0, 0, z * (halfWidth + 0.002), radius * 0.72, 0.5, rubber); // sidewall bead
    cyl(g, 0, 0, z * (halfWidth - 0.005), radius * 0.48, 0.03, hub, 'z');
    cyl(g, 0, 0, z * halfWidth, radius * 0.15, 0.04, mat(0x5b6462, 0.4, 0.8), 'z');
    for (let k = 0; k < 5; k++) {
      const a = (k * Math.PI * 2) / 5;
      cyl(g, Math.cos(a) * radius * 0.3, Math.sin(a) * radius * 0.3, z * (halfWidth + 0.01), 0.035, 0.03, mat(0x5b6462, 0.4, 0.8), 'z', true); // lug nuts
    }
  }
}
/**
 * One tank tread unit. Fills its cell along x (so several in a row join into one long track) and
 * reaches down to `bottom` (below the cell, like a wheel). `hw` = half width in z.
 */
function treadModel(g: T.Group, color: number, bottom: number, top: number, hw: number, wheels: number) {
  const belt = mat(0x2b312e, 0.95),
    pad = mat(0x6a756c, 0.8, 0.2),
    roller = mat(color, 0.5, 0.5),
    h = top - bottom,
    cy = (top + bottom) / 2;
  axleStub(g);
  box(g, 0, top - 0.04, 0, 1, 0.08, hw * 2, belt); // upper belt run
  box(g, 0, bottom + 0.04, 0, 1, 0.08, hw * 2, belt); // lower belt run (touches the ground)
  for (const z of [-1, 1]) box(g, 0, cy, z * (hw - 0.03), 0.96, h * 0.7, 0.04, mat(0x3d4641, 0.7, 0.4)); // side plates
  const rr = Math.min(0.2, h * 0.3);
  for (let i = 0; i < wheels; i++) {
    const x = -0.5 + (i + 0.5) / wheels;
    cyl(g, x, bottom + rr + 0.08, 0, rr, hw * 2 + 0.02, roller, 'z'); // road wheels peeking out
    cyl(g, x, bottom + rr + 0.08, 0, rr * 0.4, hw * 2 + 0.05, mat(0x8d989b, 0.4, 0.8), 'z', true);
  }
  for (let i = 0; i < 8; i++) {
    const x = -0.4375 + i * 0.125;
    box(g, x, bottom + 0.005, 0, 0.07, 0.05, hw * 2 + 0.02, pad); // cleats under
    box(g, x, top - 0.005, 0, 0.07, 0.05, hw * 2 + 0.02, pad); // cleats on top
  }
  cyl(g, 0, top - 0.1, 0, 0.11, hw * 2 + 0.04, mat(0xcfd6d8, 0.3, 0.8), 'z'); // drive sprocket hub
}
/** Two full-size end plates on the x faces (battery-style cradle) so the part reaches its neighbours. */
function cradle(g: T.Group, color = 0x3a4744) {
  const m = mat(color, 0.6, 0.4);
  for (const x of [-0.44, 0.44]) box(g, x, 0, 0, 0.08, 0.96, 0.96, m);
  box(g, 0, -0.44, 0, 0.8, 0.08, 0.96, m);
}

// ───────────── the models ─────────────
export const HOUSEHOLD_BUILD: Record<HouseholdId, (g: T.Group, c: number) => void> = {
  popsicle: (g, c) => {
    // a log-cabin crib of popsicle sticks: layers alternate x/z, rounded stick ends
    const wood = mat(c, 0.85),
      glue = mat(0xf7f1e1, 0.4);
    for (let i = 0; i < 6; i++) {
      const y = -0.42 + i * 0.168,
        alongX = i % 2 === 0;
      for (const s of [-0.36, 0.36]) {
        if (alongX) {
          box(g, 0, y, s, 0.84, 0.13, 0.16, wood);
          for (const e of [-0.42, 0.42]) cyl(g, e, y, s, 0.08, 0.13, wood, 'y', true);
        } else {
          box(g, s, y, 0, 0.16, 0.13, 0.84, wood);
          for (const e of [-0.42, 0.42]) cyl(g, s, y, e, 0.08, 0.13, wood, 'y', true);
        }
      }
    }
    for (const x of [-0.36, 0.36]) for (const z of [-0.36, 0.36]) cyl(g, x, 0.47, z, 0.05, 0.02, glue, 'y', true); // glue dots
  },
  band: (g) => {
    // a cardboard block wrapped in colourful rubber bands
    box(g, 0, 0, 0, 0.92, 0.92, 0.92, mat(0xc9ae84, 0.95));
    const cols = [0xd9534a, 0xf2b134, 0x3f8fd6, 0x58b368, 0xd9534a, 0x9a62c7];
    cols.forEach((col, i) => {
      const m = mat(col, 0.7),
        o = -0.3 + (i % 3) * 0.3,
        t = 0.035;
      if (i < 3) {
        // loops around the y axis (horizontal bands at height o)
        box(g, 0.475, o, 0, t, 0.07, 0.98, m);
        box(g, -0.475, o, 0, t, 0.07, 0.98, m);
        box(g, 0, o, 0.475, 0.98, 0.07, t, m);
        box(g, 0, o, -0.475, 0.98, 0.07, t, m);
      } else {
        // loops around the x axis (vertical bands at x = o)
        box(g, o, 0.475, 0, 0.07, t, 0.98, m);
        box(g, o, -0.475, 0, 0.07, t, 0.98, m);
        box(g, o, 0, 0.475, 0.07, 0.98, t, m);
        box(g, o, 0, -0.475, 0.07, 0.98, t, m);
      }
    });
  },
  lego: (g, c) => {
    // toy brick: glossy plastic body with four studs on top, small hollow underneath
    const plastic = mat(c, 0.28),
      dark = mat(0x1d3f80, 0.5);
    box(g, 0, -0.05, 0, 0.96, 0.86, 0.96, plastic);
    for (const x of [-0.22, 0.22])
      for (const z of [-0.22, 0.22]) {
        cyl(g, x, 0.43, z, 0.15, 0.1, plastic);
        cyl(g, x, 0.481, z, 0.1, 0.005, mat(0x5a8ee6, 0.3), 'y', true); // stud shine
      }
    box(g, 0, -0.481, 0, 0.7, 0.01, 0.7, dark);
  },
  cork: (g) => {
    // cork board block: speckled texture, a darker branded ring stamped on the sides
    box(g, 0, 0, 0, 0.96, 0.96, 0.96, mat(0xffffff, 0.95, 0, corkTex()));
    for (const z of [-1, 1]) ring(g, 0, 0, z * 0.482, 0.28, 0.3, mat(0x7a5530, 0.9));
  },
  eraser: (g, c) => {
    // pink eraser with a blue paper sleeve around its middle and rubbed-round corners
    const rubber = mat(c, 0.95);
    box(g, 0, 0, 0, 0.96, 0.9, 0.9, rubber);
    box(g, 0, 0, 0, 0.9, 0.96, 0.9, rubber);
    box(g, 0, 0, 0, 0.9, 0.9, 0.96, rubber);
    box(g, 0, 0, 0, 0.5, 0.98, 0.98, mat(0xffffff, 0.8, 0, eraserSleeveTex()));
  },
  sponge: (g, c) => {
    // kitchen sponge: porous yellow body with a green scrubber layer on top
    box(g, 0, -0.07, 0, 0.96, 0.82, 0.96, mat(spongeTex() ? 0xffffff : c, 1, 0, spongeTex())); // texture already has the colour
    box(g, 0, 0.41, 0, 0.96, 0.14, 0.96, mat(0x3d8f4a, 1));
    for (let i = 0; i < 14; i++) box(g, -0.42 + rnd(i) * 0.84, 0.485, -0.42 + rnd(i + 30) * 0.84, 0.12, 0.012, 0.02, mat(0x2c6b36, 1)); // scrubby fibres
  },
  spring: (g, c) => {
    // two metal plates with a chunky coil spring between them, plus guide posts
    const plate = mat(c, 0.45, 0.6),
      coil = mat(0xd9dee0, 0.25, 0.9);
    box(g, 0, 0.43, 0, 0.96, 0.1, 0.96, plate);
    box(g, 0, -0.43, 0, 0.96, 0.1, 0.96, plate);
    for (let i = 0; i < 7; i++) ring(g, 0, -0.32 + i * 0.107, 0, 0.3, 1.1, coil, 'y');
    for (const x of [-0.4, 0.4]) for (const z of [-0.4, 0.4]) cyl(g, x, 0, z, 0.03, 0.78, mat(0x5f6a6e, 0.4, 0.8), 'y', true);
    for (const z of [-0.485, 0.485]) box(g, 0, 0.43, z, 0.5, 0.05, 0.01, mat(0xf2b134, 0.6)); // yellow "boing" stripe
  },
  cardarmor: (g) => {
    // stacked corrugated cardboard sheets taped together with an X of tape
    const sheet = mat(0xffffff, 0.95, 0, corrugatedTex());
    for (let i = 0; i < 4; i++) box(g, 0, -0.36 + i * 0.24, 0, 0.96 - (i % 2) * 0.02, 0.22, 0.96 - ((i + 1) % 2) * 0.02, sheet);
    const tape = mat(0xe3cf9e, 0.6);
    for (const z of [-0.485, 0.485])
      for (const r of [Math.PI / 4, -Math.PI / 4]) {
        const t = box(g, 0, 0, z, 1.2, 0.14, 0.01, tape);
        t.rotation.z = r;
        t.scale.x = 1.25;
      }
  },
  coin: (g) => {
    // dark plate covered in overlapping coins (copper and silver), like scale mail
    box(g, 0, 0, 0, 0.94, 0.94, 0.94, mat(0x3b4142, 0.6, 0.5));
    const copper = mat(0xffffff, 0.35, 0.75, coinTex()),
      silver = mat(0xd5dbe0, 0.3, 0.85);
    let n = 0;
    for (const [axis, sgn] of [['x', 1], ['x', -1], ['z', 1], ['z', -1], ['y', 1]] as const)
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++) {
          const m = (n++ + a) % 3 === 0 ? silver : copper,
            o = 0.48 + ((a + b + 2) % 2) * 0.012; // alternate rows overlap
          if (axis === 'x') cyl(g, sgn * o, a * 0.29, b * 0.29, 0.17, 0.025, m, 'x');
          else if (axis === 'z') cyl(g, a * 0.29, b * 0.29, sgn * o, 0.17, 0.025, m, 'z');
          else cyl(g, a * 0.29, o, b * 0.29, 0.17, 0.025, m, 'y');
        }
  },
  tin: (g) => {
    // a standing tin can: ribbed metal, printed label, rolled rims and a ring-pull lid
    const metal = mat(0xc7ccd0, 0.3, 0.85);
    cyl(g, 0, 0, 0, 0.47, 0.6, mat(0xffffff, 0.6, 0.1, canLabelTex()));
    for (const y of [-0.39, 0.39]) cyl(g, 0, y, 0, 0.47, 0.16, metal);
    for (const y of [-0.47, 0.47]) ring(g, 0, y, 0, 0.45, 0.6, metal, 'y');
    for (const y of [-0.33, -0.43, 0.33, 0.43]) ring(g, 0, y, 0, 0.475, 0.25, mat(0x9aa2a8, 0.35, 0.8), 'y');
    cyl(g, 0, 0.475, 0, 0.42, 0.01, mat(0xb4bbc0, 0.3, 0.9));
    ring(g, 0.15, 0.49, 0, 0.09, 0.5, metal, 'y'); // ring pull
  },
  button: (g, c) => {
    // a big sewing button: rimmed plastic disc, four holes, thread cross
    axleStub(g);
    const w = HOUSEHOLD_WHEELS.button!.halfWidth * 2,
      plastic = mat(c, 0.35);
    cyl(g, 0, 0, 0, 0.5, w, plastic, 'z');
    for (const z of [-1, 1]) {
      ring(g, 0, 0, z * (w / 2), 0.46, 0.45, plastic);
      cyl(g, 0, 0, z * (w / 2 - 0.01), 0.36, 0.01, mat(0xc4442f, 0.4), 'z');
      for (const [x, y] of [[0.12, 0.12], [-0.12, 0.12], [0.12, -0.12], [-0.12, -0.12]]) cyl(g, x, y, z * (w / 2 + 0.004), 0.055, 0.01, mat(0x3a1712, 0.6), 'z', true);
      for (const r of [Math.PI / 4, -Math.PI / 4]) {
        const t = box(g, 0, 0, z * (w / 2 + 0.008), 0.36, 0.035, 0.008, mat(0xf2ead8, 0.8));
        t.rotation.z = r;
      }
    }
  },
  spool: (g, c) => {
    // wooden thread spool: two wide flanges, thread wound on the barrel
    axleStub(g);
    const hw = HOUSEHOLD_WHEELS.spool!.halfWidth,
      wood = mat(c, 0.8),
      thread = mat(0x3f8fd6, 0.9);
    for (const z of [-1, 1]) {
      cyl(g, 0, 0, z * (hw - 0.035), 0.55, 0.07, wood, 'z');
      cyl(g, 0, 0, z * hw, 0.12, 0.02, mat(0x7a5530, 0.8), 'z'); // hole ring
    }
    cyl(g, 0, 0, 0, 0.4, hw * 2 - 0.12, thread, 'z');
    for (let i = 0; i < 5; i++) ring(g, 0, 0, -hw + 0.1 + i * ((hw * 2 - 0.2) / 4), 0.4, 0.12, mat(0x2c6fae, 0.9)); // wound turns
  },
  tire_s: (g, c) => tireModel(g, 0.56, 0.2, c),
  tire_l: (g, c) => tireModel(g, 0.82, 0.28, c),
  lid: (g, c) => {
    // a painted jam-jar lid: metal skirt with screw ridges, gingham-dot top, rubber band for grip
    axleStub(g);
    const w = HOUSEHOLD_WHEELS.lid!.halfWidth * 2,
      paint = mat(c, 0.4, 0.5),
      steel = mat(0xd7dde0, 0.3, 0.85);
    cyl(g, 0, 0, 0, 0.86, w, paint, 'z');
    for (let i = 0; i < 48; i++) {
      const a = (i * Math.PI) / 24;
      cyl(g, Math.cos(a) * 0.86, Math.sin(a) * 0.86, 0, 0.022, w * 0.95, paint, 'z', true);
    }
    ring(g, 0, 0, 0, 0.88, 0.25, mat(0x2b2f30, 0.95)); // rubber band round the rim
    for (const z of [-1, 1]) {
      const f = z * (w / 2 + 0.004);
      cyl(g, 0, 0, f, 0.8, 0.008, steel, 'z');
      cyl(g, 0, 0, f + z * 0.004, 0.66, 0.006, mat(0xf3efe6, 0.7), 'z');
      for (let k = 0; k < 16; k++) {
        const a = (k * Math.PI * 2) / 16,
          r = k % 2 ? 0.45 : 0.3;
        cyl(g, Math.cos(a) * r, Math.sin(a) * r, f + z * 0.008, 0.06, 0.005, paint, 'z', true); // gingham dots
      }
      cyl(g, 0, 0, f + z * 0.01, 0.1, 0.008, mat(AXLE, 0.4, 0.8), 'z');
    }
  },
  tread: (g, c) => treadModel(g, c, -0.62, 0.28, 0.24, 2),
  tread_l: (g, c) => {
    treadModel(g, c, -0.78, 0.42, 0.3, 2);
    for (const z of [-1, 1]) box(g, 0, 0.18, z * 0.31, 0.9, 0.3, 0.02, mat(0x6e7a72, 0.5, 0.6)); // armour skirts
  },
  aa: (g, c) => {
    // two AA cells lying in a black plastic holder, with a status LED
    cradle(g, 0x22282a);
    const label = mat(c, 0.5, 0.2),
      top = mat(0xcfb36a, 0.3, 0.8),
      end = mat(0xc9ccc4, 0.3, 0.8);
    for (const z of [-0.22, 0.22]) {
      cyl(g, -0.03, -0.1, z, 0.19, 0.66, label, 'x');
      cyl(g, 0.3, -0.1, z, 0.192, 0.07, top, 'x');
      cyl(g, 0.37, -0.1, z, 0.07, 0.06, end, 'x', true);
      box(g, -0.03, 0.09, z, 0.4, 0.01, 0.06, mat(0xf2f2f2, 0.5)); // label stripe
    }
    cyl(g, -0.44, 0.36, 0.3, 0.05, 0.04, ledMat(0x6cff9a), 'x', true);
  },
  nine: (g, c) => {
    // a 9-volt battery standing in a cradle: two-tone wrap, snap terminals on top, LED
    cradle(g);
    box(g, 0, -0.04, 0, 0.6, 0.68, 0.5, mat(c, 0.45, 0.2));
    box(g, 0, -0.2, 0, 0.61, 0.3, 0.51, mat(0xf2b134, 0.45, 0.2));
    box(g, 0, 0.32, 0, 0.62, 0.06, 0.52, mat(0x2a2f30, 0.4, 0.6));
    cyl(g, -0.13, 0.4, 0, 0.08, 0.1, mat(0xcfd6d8, 0.3, 0.9), 'y', true); // round snap
    cyl(g, 0.13, 0.4, 0, 0.09, 0.1, mat(0xcfd6d8, 0.3, 0.9)); // hex snap
    cyl(g, 0, 0.36, 0.44, 0.05, 0.04, ledMat(0x7fd4ff), 'z', true);
  },
  fuel: (g, c) => {
    // a plastic fuel bottle strapped into a craft-stick cage
    const stick = mat(0xd0a06a, 0.85),
      e = 0.42;
    for (const a of [-e, e]) for (const b of [-e, e]) box(g, a, 0, b, 0.1, 0.96, 0.1, stick); // corner posts
    for (const y of [-e, e]) {
      for (const z of [-e, e]) box(g, 0, y, z, 0.96, 0.1, 0.1, stick);
      for (const x of [-e, e]) box(g, x, y, 0, 0.1, 0.1, 0.96, stick);
    }
    cyl(g, 0, -0.08, 0, 0.32, 0.62, mat(c, 0.35, 0.05)); // bottle
    cyl(g, 0, -0.04, 0, 0.325, 0.18, mat(0xf2e6c4, 0.6)); // label
    box(g, 0, -0.04, 0.325, 0.2, 0.1, 0.01, mat(0xd93a2e, 0.5)); // hazard flame mark
    cone(g, 0, 0.3, 0, 0.32, 0.18, mat(c, 0.35, 0.05));
    cyl(g, 0, 0.42, 0, 0.09, 0.1, mat(0xd93a2e, 0.5)); // red cap
  },
  windup: (g, c) => {
    // a clockwork tin box: a turning wind-up key on top and a spinning gear on the side
    const tin = mat(c, 0.35, 0.6),
      brass = mat(0xd5a54a, 0.3, 0.85);
    // v0.1.30: everything fits inside its own block. (The key used to stick up into whatever was placed on top.)
    // The tin box is low, and four corner posts carry the part above, with the key turning between them.
    box(g, 0, -0.17, 0, 0.96, 0.54, 0.96, tin);
    for (const y of [-0.45, 0.12]) box(g, 0, y, 0, 0.96, 0.07, 0.96, mat(0x2a4d78, 0.4, 0.6));
    for (const x of [-0.43, 0.43]) for (const z of [-0.43, 0.43]) box(g, x, 0.31, z, 0.09, 0.34, 0.09, mat(0x2a4d78, 0.4, 0.6));
    for (let i = 0; i < 3; i++) box(g, 0.485, -0.33 + i * 0.16, 0, 0.01, 0.05, 0.7, mat(0xf2ead8, 0.6)); // painted stripes
    const key = spinner(g, 'windup-key', 'y', 0.35);
    key.position.y = 0.15;
    cyl(key, 0, 0.06, 0, 0.04, 0.14, brass, 'y', true);
    for (const x of [-0.14, 0.14]) ring(key, x, 0.2, 0, 0.115, 0.6, brass, 'z');
    const gear = spinner(g, 'windup-gear', 'z', 0.6);
    gear.position.set(0, -0.17, 0.49);
    cyl(gear, 0, 0, 0, 0.26, 0.04, brass, 'z');
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5,
        t = box(gear, Math.cos(a) * 0.29, Math.sin(a) * 0.29, 0, 0.08, 0.08, 0.04, brass);
      t.rotation.z = a;
    }
    cyl(gear, 0, 0, 0.01, 0.06, 0.05, mat(0x3a3328, 0.5, 0.8), 'z', true);
  },
  engine: (g, c) => {
    // a little toy-car engine: block, four chrome cylinder heads, air filter, exhausts, spinning flywheel
    const block = mat(0x4b5456, 0.5, 0.6),
      chrome = mat(0xe2e7ea, 0.2, 0.95),
      red = mat(c, 0.4, 0.3);
    box(g, 0, -0.12, 0, 0.96, 0.72, 0.96, block);
    for (let i = 0; i < 4; i++) {
      const x = -0.33 + i * 0.22;
      cyl(g, x, 0.3, -0.16, 0.09, 0.16, chrome);
      cyl(g, x, 0.3, 0.16, 0.09, 0.16, chrome);
      cyl(g, x, 0.39, -0.16, 0.1, 0.03, red, 'y', true);
      cyl(g, x, 0.39, 0.16, 0.1, 0.03, red, 'y', true);
    }
    cyl(g, 0, 0.43, 0, 0.2, 0.1, red); // air filter
    for (const z of [-0.3, 0.3]) cyl(g, -0.46, -0.05, z, 0.06, 0.12, chrome, 'x', true); // exhausts
    const fly = spinner(g, 'flywheel', 'z', 3);
    fly.position.set(0.1, -0.12, 0.49);
    cyl(fly, 0, 0, 0, 0.25, 0.04, chrome, 'z');
    for (let k = 0; k < 4; k++) box(fly, 0, 0, 0.022, 0.42, 0.05, 0.01, mat(0x2a2f30, 0.5)).rotation.z = (k * Math.PI) / 4;
  },
};
