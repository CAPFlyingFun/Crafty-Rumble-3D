/**
 * Joints (v0.1.20): every two touching parts are glued by a joint as strong as the WEAKER material;
 * a part falls off only when no chain of joints still reaches the core.
 */
import assert from 'node:assert/strict';
import * as R from '@dimforge/rapier3d-compat';
import { Match } from '../src/simulation';
import type { Cell } from '../src/catalog';
import { glue, jointGlue } from '../src/materials';
await R.init();

const C = (id: Cell['id'], x: number, y: number, z = 0): Cell => ({ id, x, y, z });

// 1. the weaker material decides the joint
assert.equal(jointGlue('drill', 'cardboard'), glue('cardboard'), 'steel on cardboard holds like cardboard');
assert(glue('cardboard') < glue('wood') && glue('wood') < glue('drill'), 'cardboard < pine < steel grip');
{
  const onWood = new Match([C('core', 0, 0), C('wood', 1, 0), C('ram', 2, 0)], {}),
    onCard = new Match([C('core', 0, 0), C('cardboard', 1, 0), C('ram', 2, 0)], {});
  const mount = (m: Match) => m.bondsOf(m.player, m.player.parts.find((p) => p.cell.id === 'ram')!)[0].max;
  assert(mount(onCard) < mount(onWood), 'a ram glued to cardboard comes off easier than one on wood');
  onWood.dispose();
  onCard.dispose();
}

// 2. a wheel held by TWO parts stays when one of them breaks, and drops when both are gone
{
  const m = new Match([C('core', 0, 0), C('wood', 1, 0), C('cardboard', 0, 0, 1), C('cap', 1, 0, 1)], {}),
    find = (id: string) => m.player.parts.find((p) => p.cell.id === id)!,
    cap = find('cap');
  assert.equal(m.bondsOf(m.player, cap).length, 2, 'the wheel is glued to the wood block and the cardboard');
  m.damage(m.player, find('wood'), 1e6);
  assert.equal(find('wood').active, false, 'wood block destroyed');
  assert.equal(cap.active, true, 'wheel still held on by the cardboard');
  assert(m.attached(m.player).has(cap), 'and still connected to the core');
  m.damage(m.player, find('cardboard'), 1e6);
  assert.equal(cap.active, false, 'no joint path left: the wheel falls off');
  m.dispose();
}

// 3. a hurt part grips less, and jointHealth shows it (0..1)
{
  const m = new Match([C('core', 0, 0), C('wood', 1, 0), C('ram', 2, 0)], {}),
    wood = m.player.parts.find((p) => p.cell.id === 'wood')!;
  assert.equal(wood.jointHealth, 1, 'fresh joints are full');
  m.damage(m.player, wood, wood.max * 0.8);
  assert(wood.jointHealth! < 0.6 && wood.jointHealth! > 0, 'a cracked block holds on weaker, but does not fall by itself');
  assert.equal(wood.active, true);
  assert.equal(m.player.core.jointHealth, 1, 'the core is always 1');
  m.dispose();
}
console.log('PASS: joints — weaker material decides, two-mount wheel stays, falls when fully loose, hurt parts grip less');
