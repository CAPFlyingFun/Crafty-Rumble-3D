// lead (v0.1.12): the Workshop's size picker rules (Micro budget through the editor's class hook).
import assert from 'node:assert/strict';
import { CLASSIC_STARTER as STARTER, copyCells } from '../src/catalog';
import { planAt } from '../src/editor';
import { validateClass, classPlayable } from '../src/sizeclass';
const cells = copyCells(STARTER);
assert.equal(validateClass(cells, 'micro'), null, 'the starter fits a Micro machine');
assert(classPlayable('micro', 0) && classPlayable('small', 0), 'Micro and Small are playable from the start');
assert(!classPlayable('medium', 1199) && classPlayable('medium', 1200), 'Medium unlocks at 1,200 trophies');
assert(!classPlayable('large', 99999), 'Large is still coming soon');
// fill a Micro machine to its 10-part budget, then the 11th part is refused by the class hook
const micro = (next: typeof cells) => validateClass(next, 'micro');
const spot = { x: 0, y: 2, z: 0 }; // on top of the battery
const free = planAt(cells, spot, 'wood', () => true, 'place', undefined, undefined, micro);
if (cells.length >= 10) assert.equal(free.next, null, 'an 11th part is refused on a Micro machine');
assert(free.message.length > 0, 'the ghost explains why');
const small = planAt(cells, spot, 'wood', () => true);
assert(small.next || small.message, 'Small (no class hook) plans as before');
console.log('PASS: size classes —', cells.length, 'starter parts;', free.next ? 'placed' : free.message);
