/*
 * Procedural textures for the backyard, painted in code on small canvases (no image files to
 * download, so the single-file build stays small). Each texture is made once and then shared by
 * every match (cached by name), so starting a new battle costs nothing.
 *
 * Ideas borrowed from the owner's Ant Scout game: dirt that gets darker with depth, little light
 * flecks and stones in the soil, an earthy shadow line where grass meets the ground, and blades
 * that are lighter at the tips.
 *
 * In Node (the automated tests) there is no `document`, so every function returns `null` and the
 * materials simply use their plain colour instead.
 */
import * as T from "three";

/** Tiny repeatable random numbers (same seed → same picture every time). */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/**
 * Seamless "value noise": random values on a coarse grid, smoothly blended. Because the grid wraps
 * around (period = `cells`), the left edge matches the right edge and the top matches the bottom,
 * so the picture tiles without visible seams.
 */
export function tileNoise(cells: number, seed: number) {
  const r = rng(seed),
    grid = Array.from({ length: cells * cells }, () => r());
  const at = (x: number, y: number) =>
    grid[(((y % cells) + cells) % cells) * cells + (((x % cells) + cells) % cells)];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  /** u, v in 0..1 → noise 0..1 */
  return (u: number, v: number) => {
    const x = u * cells,
      y = v * cells,
      x0 = Math.floor(x),
      y0 = Math.floor(y),
      fx = smooth(x - x0),
      fy = smooth(y - y0);
    const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * fx,
      b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * fx;
    return a + (b - a) * fy;
  };
}

const cache = new Map<string, T.Texture | null>();
/**
 * Paint a texture once and remember it. `draw` gets a 2D canvas context of size w × h.
 * Returns null outside the browser.
 */
export function canvasTexture(
  name: string,
  w: number,
  h: number,
  draw: (c: CanvasRenderingContext2D, w: number, h: number) => void,
  opts: { repeat?: boolean; srgb?: boolean } = {},
): T.Texture | null {
  if (cache.has(name)) return cache.get(name)!;
  let tex: T.Texture | null = null;
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const c = canvas.getContext("2d");
    if (c) {
      draw(c, w, h);
      tex = new T.CanvasTexture(canvas);
      if (opts.srgb !== false) tex.colorSpace = T.SRGBColorSpace;
      if (opts.repeat) tex.wrapS = tex.wrapT = T.RepeatWrapping;
      tex.anisotropy = 4;
      tex.userData.shared = true;
    }
  }
  cache.set(name, tex);
  return tex;
}

/** Fill every pixel from a function (u, v → [r, g, b, a] 0..255). Used for the noisy soil bases. */
function pixels(
  c: CanvasRenderingContext2D,
  w: number,
  h: number,
  f: (u: number, v: number, x: number, y: number) => [number, number, number, number?],
) {
  const img = c.createImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = f(x / w, y / h, x, y),
        i = (y * w + x) * 4;
      img.data[i] = r;
      img.data[i + 1] = g;
      img.data[i + 2] = b;
      img.data[i + 3] = a;
    }
  c.putImageData(img, 0, 0);
}
/** Draw `f(x, y)` 9 times (shifted by ±w, ±h) so shapes crossing an edge wrap around → seamless. */
function wrapDraw(w: number, h: number, f: (dx: number, dy: number) => void) {
  for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) f(dx, dy);
}
const hex = (n: number) => "#" + n.toString(16).padStart(6, "0");
const rgbOf = (n: number) => [(n >> 16) & 255, (n >> 8) & 255, n & 255];

/** A palette for the ground, so each location (backyard, garden path, sand pit…) can look different. */
export interface SoilPalette {
  /** soil colour on top (sRGB hex) */
  top: number;
  /** darker soil deep down in the cut-away front */
  deep: number;
  /** pebble colours */
  pebbles: number[];
  /** lawn / grass ground colour */
  lawn: number;
}

/**
 * TOP DIRT (seamless, 256²): packed soil with clumps, small pebbles with a light top and a dark
 * shadow, a few hairline cracks and light grit flecks.
 */
export function dirtTopTexture(p: SoilPalette, key: string) {
  return canvasTexture(
    "dirtTop-" + key,
    256,
    256,
    (c, w, h) => {
      const n1 = tileNoise(8, 11),
        n2 = tileNoise(32, 23),
        n3 = tileNoise(64, 37),
        [r, g, b] = rgbOf(p.top);
      pixels(c, w, h, (u, v) => {
        const k = 0.74 + n1(u, v) * 0.3 + n2(u, v) * 0.16 + n3(u, v) * 0.1 - 0.13;
        return [r * k, g * k, b * k];
      });
      const R = rng(5);
      // cracks: short dark wiggly lines
      c.strokeStyle = "rgba(40,22,10,0.35)";
      c.lineWidth = 1.2;
      for (let i = 0; i < 9; i++) {
        let x = R() * w,
          y = R() * h,
          a = R() * 6.28;
        const pts: [number, number][] = [[x, y]];
        for (let s = 0; s < 6; s++) {
          a += (R() - 0.5) * 1.2;
          x += Math.cos(a) * 9;
          y += Math.sin(a) * 9;
          pts.push([x, y]);
        }
        wrapDraw(w, h, (dx, dy) => {
          c.beginPath();
          pts.forEach(([px, py], j) => (j ? c.lineTo(px + dx, py + dy) : c.moveTo(px + dx, py + dy)));
          c.stroke();
        });
      }
      // pebbles: shadow, body, light top
      for (let i = 0; i < 70; i++) {
        const x = R() * w,
          y = R() * h,
          rr = 1.5 + R() * R() * 7,
          col = p.pebbles[Math.floor(R() * p.pebbles.length)],
          rot = R() * 3.14;
        wrapDraw(w, h, (dx, dy) => {
          c.fillStyle = "rgba(30,18,8,0.45)";
          c.beginPath();
          c.ellipse(x + dx + 1, y + dy + 1.5, rr, rr * 0.75, rot, 0, 7);
          c.fill();
          c.fillStyle = hex(col);
          c.beginPath();
          c.ellipse(x + dx, y + dy, rr, rr * 0.75, rot, 0, 7);
          c.fill();
          c.fillStyle = "rgba(255,255,240,0.28)";
          c.beginPath();
          c.ellipse(x + dx - rr * 0.25, y + dy - rr * 0.25, rr * 0.5, rr * 0.35, rot, 0, 7);
          c.fill();
        });
      }
      // grit: tiny light and dark specks
      for (let i = 0; i < 900; i++) {
        c.fillStyle = R() > 0.5 ? "rgba(255,240,210,0.25)" : "rgba(30,15,5,0.25)";
        c.fillRect(R() * w, R() * h, 1, 1);
      }
    },
    { repeat: true },
  );
}

/** LAWN GROUND (seamless, 256²): soil showing between thousands of tiny painted blades. */
export function lawnTexture(p: SoilPalette, key: string) {
  return canvasTexture(
    "lawn-" + key,
    256,
    256,
    (c, w, h) => {
      const n1 = tileNoise(6, 71),
        n2 = tileNoise(24, 72),
        [r, g, b] = rgbOf(p.lawn),
        [sr, sg, sb] = rgbOf(p.top);
      pixels(c, w, h, (u, v) => {
        // patches where soil shows through
        const bare = Math.max(0, n1(u, v) - 0.62) * 2.2,
          k = 0.8 + n2(u, v) * 0.35;
        return [
          (r * (1 - bare) + sr * bare) * k,
          (g * (1 - bare) + sg * bare) * k,
          (b * (1 - bare) + sb * bare) * k,
        ];
      });
      const R = rng(9);
      for (let i = 0; i < 2600; i++) {
        const x = R() * w,
          y = R() * h,
          len = 3 + R() * 6,
          a = -Math.PI / 2 + (R() - 0.5) * 1.6,
          light = R();
        c.strokeStyle =
          light > 0.7 ? "rgba(190,220,120,0.55)" : light > 0.35 ? "rgba(90,140,60,0.55)" : "rgba(40,80,35,0.55)";
        c.lineWidth = 1;
        wrapDraw(w, h, (dx, dy) => {
          c.beginPath();
          c.moveTo(x + dx, y + dy);
          c.lineTo(x + dx + Math.cos(a) * len, y + dy + Math.sin(a) * len);
          c.stroke();
        });
      }
    },
    { repeat: true },
  );
}

/**
 * FRONT CROSS-SECTION (256 × 512, repeats sideways): the cut-away side of the ground seen from
 * the camera. Top = a dark band of grass roots, then layers (strata) of soil, buried stones,
 * a worm burrow or two, getting darker and redder with depth (like Ant Scout's tunnels).
 * v = 1 is the surface (y = 0), v = 0 is 4 units down.
 */
export function dirtSideTexture(p: SoilPalette, key: string) {
  return canvasTexture(
    "dirtSide-" + key,
    256,
    512,
    (c, w, h) => {
      const nA = tileNoise(16, 101),
        nB = tileNoise(48, 102),
        [tr, tg, tb] = rgbOf(p.top),
        [dr, dg, db] = rgbOf(p.deep);
      pixels(c, w, h, (u, v) => {
        const depth = v; // 0 at top of picture (surface) → 1 at the bottom
        // wavy strata: bands that wobble sideways
        const band = Math.sin((depth * 26 + nA(u, v * 0.25) * 3) * Math.PI) * 0.06;
        const k = 0.82 + nB(u, v) * 0.28 + band - 0.08;
        const m = Math.min(1, depth * 1.3);
        return [(tr + (dr - tr) * m) * k, (tg + (dg - tg) * m) * k, (tb + (db - tb) * m) * k];
      });
      const R = rng(77);
      // the root band right under the grass
      const grad = c.createLinearGradient(0, 0, 0, 40);
      grad.addColorStop(0, "rgba(35,25,10,0.7)");
      grad.addColorStop(1, "rgba(35,25,10,0)");
      c.fillStyle = grad;
      c.fillRect(0, 0, w, 40);
      c.strokeStyle = "rgba(225,200,150,0.35)";
      for (let i = 0; i < 46; i++) {
        let x = R() * w,
          y = 0;
        c.lineWidth = 0.6 + R() * 1.2;
        const len = 10 + R() * 50;
        wrapDraw(w, 0, (dx) => {
          let px = x + dx,
            py = y;
          c.beginPath();
          c.moveTo(px, py);
          for (let s = 0; s < len; s += 5) {
            px += (R() - 0.5) * 5;
            py += 4;
            c.lineTo(px, py);
          }
          c.stroke();
        });
      }
      // buried stones (bigger and rounder deeper down)
      for (let i = 0; i < 60; i++) {
        const y = 30 + R() * (h - 30),
          x = R() * w,
          rr = 2 + R() * R() * (6 + (y / h) * 12),
          col = p.pebbles[Math.floor(R() * p.pebbles.length)],
          dark = 1 - (y / h) * 0.45;
        wrapDraw(w, 0, (dx) => {
          c.fillStyle = "rgba(20,10,5,0.5)";
          c.beginPath();
          c.ellipse(x + dx, y + 1.5, rr * 1.05, rr * 0.8, 0, 0, 7);
          c.fill();
          const [r, g, b] = rgbOf(col);
          c.fillStyle = `rgb(${r * dark},${g * dark},${b * dark})`;
          c.beginPath();
          c.ellipse(x + dx, y, rr, rr * 0.75, 0, 0, 7);
          c.fill();
          c.fillStyle = "rgba(255,255,255,0.18)";
          c.beginPath();
          c.ellipse(x + dx - rr * 0.3, y - rr * 0.3, rr * 0.45, rr * 0.3, 0, 0, 7);
          c.fill();
        });
      }
      // a couple of old worm burrows (dark wiggly tubes)
      c.strokeStyle = "rgba(25,12,5,0.45)";
      c.lineCap = "round";
      for (let i = 0; i < 3; i++) {
        let x = R() * w,
          y = 120 + R() * 300,
          a = R() * 6.28;
        c.lineWidth = 3 + R() * 2;
        c.beginPath();
        c.moveTo(x, y);
        for (let s = 0; s < 14; s++) {
          a += (R() - 0.5) * 0.9;
          x += Math.cos(a) * 6;
          y += Math.sin(a) * 6;
          c.lineTo(x, y);
        }
        c.stroke();
      }
      // grit
      for (let i = 0; i < 2500; i++) {
        c.fillStyle = R() > 0.5 ? "rgba(255,235,200,0.18)" : "rgba(20,10,0,0.25)";
        c.fillRect(R() * w, R() * h, 1, 1);
      }
    },
    { repeat: true },
  );
}

/** A FALLEN LEAF (with transparent background): orange-brown with a midrib, veins and a few holes. */
export function leafTexture(color = 0xc9822e) {
  return canvasTexture("leaf-" + color, 256, 256, (c, w, h) => {
    const [r, g, b] = rgbOf(color);
    c.translate(w / 2, h / 2);
    const leaf = () => {
      c.beginPath();
      c.moveTo(0, -118);
      c.bezierCurveTo(80, -70, 85, 50, 0, 112);
      c.bezierCurveTo(-85, 50, -80, -70, 0, -118);
    };
    const gr = c.createRadialGradient(-20, -20, 10, 0, 0, 130);
    gr.addColorStop(0, `rgb(${r + 30},${g + 30},${b + 10})`);
    gr.addColorStop(1, `rgb(${r * 0.6},${g * 0.5},${b * 0.4})`);
    c.fillStyle = gr;
    leaf();
    c.fill();
    c.save();
    leaf();
    c.clip();
    // brown speckled edges (it's been lying here a while)
    const R = rng(3);
    for (let i = 0; i < 260; i++) {
      c.fillStyle = `rgba(90,50,20,${R() * 0.25})`;
      const a = R() * 6.28,
        d = 60 + R() * 70;
      c.beginPath();
      c.arc(Math.cos(a) * d * 0.7, Math.sin(a) * d, 2 + R() * 6, 0, 7);
      c.fill();
    }
    c.restore();
    c.strokeStyle = `rgba(255,225,160,0.7)`;
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(0, -112);
    c.lineTo(0, 124);
    c.stroke();
    c.lineWidth = 1.5;
    for (let i = -4; i <= 4; i++) {
      const y = i * 22;
      for (const s of [-1, 1]) {
        c.beginPath();
        c.moveTo(0, y);
        c.quadraticCurveTo(s * 25, y - 18, s * 52 * Math.cos(i * 0.3), y - 34);
        c.stroke();
      }
    }
    // two little holes nibbled by a caterpillar
    c.globalCompositeOperation = "destination-out";
    c.beginPath();
    c.ellipse(28, 20, 9, 6, 0.4, 0, 7);
    c.ellipse(-30, -40, 6, 5, 0, 0, 7);
    c.fill();
  });
}

/** Top of a BOTTLE CAP: an original star logo and ring (no real brand). */
export function capTexture(color = 0xd23a2c) {
  return canvasTexture("cap-" + color, 256, 256, (c, w) => {
    const [r, g, b] = rgbOf(color);
    c.fillStyle = `rgb(${r},${g},${b})`;
    c.fillRect(0, 0, w, w);
    c.translate(w / 2, w / 2);
    c.strokeStyle = "rgba(255,255,255,0.85)";
    c.lineWidth = 8;
    c.beginPath();
    c.arc(0, 0, 92, 0, 7);
    c.stroke();
    c.fillStyle = "#fff6dc";
    c.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5,
        d = i % 2 ? 30 : 70;
      c.lineTo(Math.cos(a) * d, Math.sin(a) * d);
    }
    c.fill();
    // a scratch or two
    c.strokeStyle = "rgba(255,255,255,0.25)";
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(-80, 40);
    c.lineTo(-20, 70);
    c.stroke();
  });
}

/** A DANDELION seed puff on a stalk (transparent background, 128 × 512), for billboards far back. */
export function dandelionTexture() {
  return canvasTexture("dandelion", 128, 512, (c, w, h) => {
    c.strokeStyle = "#6f9a48";
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(w / 2, h);
    c.quadraticCurveTo(w / 2 + 10, h * 0.5, w / 2, 70);
    c.stroke();
    const R = rng(13);
    c.translate(w / 2, 64);
    for (let i = 0; i < 140; i++) {
      const a = R() * 6.28,
        d = 30 + R() * 26;
      c.strokeStyle = `rgba(255,255,250,${0.35 + R() * 0.4})`;
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(Math.cos(a) * d, Math.sin(a) * d);
      c.stroke();
      c.fillStyle = "rgba(255,255,255,0.8)";
      c.beginPath();
      c.arc(Math.cos(a) * d, Math.sin(a) * d, 2, 0, 7);
      c.fill();
    }
    c.fillStyle = "#b9a46a";
    c.beginPath();
    c.arc(0, 0, 8, 0, 7);
    c.fill();
  });
}

/** A DAISY on a stalk (transparent, 128 × 512). */
export function daisyTexture() {
  return canvasTexture("daisy", 128, 512, (c, w, h) => {
    c.strokeStyle = "#5f8e3e";
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(w / 2, h);
    c.quadraticCurveTo(w / 2 - 12, h * 0.55, w / 2, 64);
    c.stroke();
    c.fillStyle = "#5f8e3e";
    c.beginPath();
    c.ellipse(w / 2 - 18, h * 0.62, 20, 7, -0.5, 0, 7);
    c.fill();
    c.translate(w / 2, 64);
    for (let i = 0; i < 16; i++) {
      c.save();
      c.rotate((i / 16) * Math.PI * 2);
      c.fillStyle = i % 2 ? "#fffdf4" : "#f1ecdc";
      c.beginPath();
      c.ellipse(0, -30, 9, 26, 0, 0, 7);
      c.fill();
      c.restore();
    }
    const g = c.createRadialGradient(-4, -4, 2, 0, 0, 16);
    g.addColorStop(0, "#ffe36a");
    g.addColorStop(1, "#e0a21d");
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, 15, 0, 7);
    c.fill();
  });
}

/** BUTTERFLY wing (one wing, transparent): the body side is on the left edge (u = 0). */
export function wingTexture(color: number) {
  return canvasTexture("wing-" + color, 128, 128, (c) => {
    const [r, g, b] = rgbOf(color);
    c.fillStyle = `rgb(${r},${g},${b})`;
    c.strokeStyle = "#2a1c12";
    c.lineWidth = 5;
    // fore wing + hind wing
    c.beginPath();
    c.moveTo(4, 60);
    c.bezierCurveTo(40, -10, 130, 0, 118, 48);
    c.bezierCurveTo(110, 66, 60, 64, 4, 64);
    c.fill();
    c.stroke();
    c.beginPath();
    c.moveTo(4, 66);
    c.bezierCurveTo(70, 70, 100, 120, 60, 122);
    c.bezierCurveTo(30, 124, 10, 100, 4, 70);
    c.fill();
    c.stroke();
    c.fillStyle = "rgba(255,255,255,0.85)";
    for (const [x, y, rr] of [
      [96, 32, 7],
      [80, 22, 5],
      [58, 100, 6],
    ]) {
      c.beginPath();
      c.arc(x, y, rr, 0, 7);
      c.fill();
    }
  });
}

/** Soft round glow dot (for dust motes / pollen in the sunlight). */
export function moteTexture() {
  return canvasTexture("mote", 32, 32, (c) => {
    const g = c.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, "rgba(255,250,225,1)");
    g.addColorStop(0.4, "rgba(255,240,200,0.5)");
    g.addColorStop(1, "rgba(255,240,200,0)");
    c.fillStyle = g;
    c.fillRect(0, 0, 32, 32);
  });
}

/** Soft round shadow blob (under props on the Home diorama, cheap fake shadows). */
export function blobTexture() {
  return canvasTexture("blob", 64, 64, (c) => {
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(0,0,0,0.55)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
  });
}
