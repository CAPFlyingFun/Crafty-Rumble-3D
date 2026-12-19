export type PartId =
  | 'core'
  | 'sugar'
  | 'wood'
  | 'cardboard'
  | 'stick'
  | 'cap'
  | 'tire'
  | 'track'
  | 'battery'
  | 'motor'
  | 'can'
  | 'ram'
  | 'drill'
  | 'saw'
  | 'gear'
  | 'axle';
export interface Part {
  id: PartId;
  name: string;
  category: 'Frame' | 'Drive' | 'Power' | 'Tool';
  hp: number;
  mass: number;
  price: number;
  unlock: number;
  color: number;
  damage?: number;
  energy?: number;
  desc: string;
}
const p = (
  id: PartId,
  name: string,
  category: Part['category'],
  hp: number,
  mass: number,
  price: number,
  unlock: number,
  color: number,
  desc: string,
  damage?: number,
  energy?: number,
): Part => ({ id, name, category, hp, mass, price, unlock, color, desc, damage, energy });
export const PARTS: Part[] = [
  p('core', 'Starter core', 'Frame', 110, 2.3, 0, 1, 0x9fbbaf, 'Keep this alive! The heart of your vehicle.'),
  p('sugar', 'Sugar cube', 'Frame', 18, 0.24, 8, 1, 0xfff3d6, 'Light and crumbly; very fragile.'),
  p('wood', 'Wood cube', 'Frame', 46, 0.55, 20, 1, 0xb77e46, 'Tougher, heavier structural block.'),
  p('cardboard', 'Cardboard cube', 'Frame', 25, 0.17, 9, 1, 0xbfa47b, 'Lightweight and forgiving.'),
  p(
    'stick',
    'Craft-stick frame',
    'Frame',
    38,
    0.36,
    14,
    1,
    0xd0a06a,
    'A compact cross-braced frame segment.',
  ),
  p('cap', 'Bottle-cap wheel', 'Drive', 32, 0.4, 18, 1, 0xd94c3d, 'Starter wheel made from a metal cap.'),
  p('tire', 'Rubber tire', 'Drive', 60, 0.72, 52, 2, 0x303536, 'Better traction and durability.'),
  p('track', 'Mini tracked wheel', 'Drive', 86, 1.18, 85, 3, 0x4f5c55, 'Heavy, high-traction rolling unit.'),
  p('battery', 'Toy battery', 'Power', 42, 0.55, 27, 1, 0x64ac94, 'Adds energy capacity.'),
  p('motor', 'Toy motor', 'Power', 35, 0.52, 28, 1, 0x9baab0, 'Electric drive motor.'),
  p('can', 'Soda-can armor', 'Frame', 53, 0.38, 31, 1, 0xb0bec5, 'Thin metal shielding.'),
  p('ram', 'Toothpick ram', 'Tool', 30, 0.22, 17, 1, 0xdab688, 'Passive little spikes.', 8, 0.35),
  p(
    'drill',
    'Twist drill',
    'Tool',
    50,
    0.72,
    65,
    1,
    0xe6aa60,
    'Steady contact damage and dirt removal.',
    22,
    1.8,
  ),
  p('saw', 'Rotary blade', 'Tool', 44, 0.6, 77, 3, 0xb4c5c7, 'Fast contact damage.', 27, 2.6),
  p('gear', 'Brass gear', 'Drive', 34, 0.38, 39, 2, 0xc2924a, 'Decorative transmission block for now.'),
  p('axle', 'Mini axle', 'Drive', 32, 0.32, 21, 1, 0x909fa6, 'Structural axle adapter for now.'),
];
export const BY_ID = Object.fromEntries(PARTS.map((p) => [p.id, p])) as Record<PartId, Part>;
export interface Cell {
  x: number;
  y: number;
  z: number;
  id: PartId;
}
export const FIELD = { minX: -4, maxX: 4, minY: -1, maxY: 4, minZ: -1, maxZ: 1 };
export const CELL = 0.56; // normalized physics units; visual micro-grid nominally 1 cm
export const STARTER: Cell[] = [
  { id: 'core', x: 0, y: 0, z: 0 },
  { id: 'stick', x: -1, y: 0, z: 0 },
  { id: 'sugar', x: 1, y: 0, z: 0 },
  { id: 'battery', x: 0, y: 1, z: 0 },
  { id: 'motor', x: -1, y: 1, z: 0 },
  { id: 'ram', x: 2, y: 0, z: 0 },
  ...[-1, 1].flatMap((x) => [-1, 1].map((z) => ({ id: 'cap' as const, x, y: 0, z }))),
];
export function copyCells(cells: Cell[]) {
  return cells.map((c) => ({ ...c }));
}
export const key = (c: Pick<Cell, 'x' | 'y' | 'z'>) => `${c.x},${c.y},${c.z}`;
export function adjacent(a: Cell, b: Cell) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z) === 1;
}
export function connected(cells: Cell[]): Set<string> {
  const core = cells.find((c) => c.id === 'core');
  const seen = new Set<string>();
  if (!core) return seen;
  const queue = [core];
  while (queue.length) {
    const c = queue.pop()!;
    if (seen.has(key(c))) continue;
    seen.add(key(c));
    for (const n of cells) if (adjacent(c, n) && !seen.has(key(n))) queue.push(n);
  }
  return seen;
}
export const wheel = (id: PartId) => id === 'cap' || id === 'tire' || id === 'track';
export function validate(cells: Cell[]): string | null {
  if (cells.filter((c) => c.id === 'core').length !== 1) return 'Exactly one core is required.';
  if (
    cells.some(
      (c) =>
        !Object.hasOwn(BY_ID, c.id) ||
        !Number.isInteger(c.x) ||
        !Number.isInteger(c.y) ||
        !Number.isInteger(c.z) ||
        c.x < FIELD.minX ||
        c.x > FIELD.maxX ||
        c.y < FIELD.minY ||
        c.y > FIELD.maxY ||
        c.z < FIELD.minZ ||
        c.z > FIELD.maxZ,
    )
  )
    return 'A component is outside the grid.';
  if (new Set(cells.map(key)).size !== cells.length) return 'Two parts occupy the same cell.';
  if (connected(cells).size !== cells.length) return 'Every part must connect to the core.';
  return null;
}
export function ready(cells: Cell[]): string | null {
  return (
    validate(cells) ||
    (!cells.some((c) => wheel(c.id))
      ? 'Add a wheel or track.'
      : !cells.some((c) => c.id === 'motor')
        ? 'Add a motor.'
        : !cells.some((c) => c.id === 'battery')
          ? 'Add a battery.'
          : null)
  );
}
export const rank = (xp: number) => 1 + Math.floor(xp / 100);
export function stats(cells: Cell[], levels: Partial<Record<PartId, number>> = {}) {
  return cells.reduce(
    (a, c) => {
      const p = BY_ID[c.id],
        lv = levels[c.id] || 1;
      return {
        hp: a.hp + p.hp * (1 + 0.22 * (lv - 1)),
        mass: a.mass + p.mass,
        dps: a.dps + (p.damage || 0) * (1 + 0.2 * (lv - 1)),
        wheels: a.wheels + Number(wheel(c.id)),
      };
    },
    { hp: 0, mass: 0, dps: 0, wheels: 0 },
  );
}
export interface Save {
  credits: number;
  xp: number;
  wins: number;
  losses: number;
  inventory: Partial<Record<PartId, number>>;
  levels: Partial<Record<PartId, number>>;
  blueprints: { Fixed: Cell[]; Free: Cell[] };
  build: 'Fixed' | 'Free';
  mode: { portrait: 'auto' | 'manual'; landscape: 'auto' | 'manual' };
  quality: 'auto' | 'low' | 'high';
}
export function fresh(): Save {
  const inventory: Save['inventory'] = {};
  for (const c of STARTER) inventory[c.id] = (inventory[c.id] || 0) + 1;
  inventory.sugar = 8;
  inventory.wood = 4;
  inventory.cardboard = 4;
  inventory.stick = 4;
  inventory.cap = 6;
  inventory.battery = 2;
  inventory.motor = 2;
  inventory.ram = 2;
  inventory.can = 2;
  inventory.drill = 1;
  return {
    credits: 300,
    xp: 0,
    wins: 0,
    losses: 0,
    inventory,
    levels: {},
    blueprints: { Fixed: copyCells(STARTER), Free: copyCells(STARTER) },
    build: 'Fixed',
    mode: { portrait: 'auto', landscape: 'manual' },
    quality: 'auto',
  };
}
export function resultFor(
  pCore: number,
  eCore: number,
  pRemaining: number,
  eRemaining: number,
): 'VICTORY' | 'DEFEAT' | 'DRAW' {
  if (pCore <= 0 && eCore <= 0) return 'DRAW';
  if (eCore <= 0) return 'VICTORY';
  if (pCore <= 0) return 'DEFEAT';
  return Math.abs(pRemaining - eRemaining) < 0.001 ? 'DRAW' : pRemaining > eRemaining ? 'VICTORY' : 'DEFEAT';
}
export const reward = (r: 'VICTORY' | 'DEFEAT' | 'DRAW') =>
  r === 'VICTORY'
    ? { credits: 120, xp: 100 }
    : r === 'DRAW'
      ? { credits: 55, xp: 60 }
      : { credits: 35, xp: 45 };
