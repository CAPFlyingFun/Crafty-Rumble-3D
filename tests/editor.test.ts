import assert from 'node:assert/strict';
import {editPlan,type Hit} from '../src/editor';
import {type Cell,validate} from '../src/catalog';
const core:Cell={id:'core',x:0,y:0,z:0},sugar:Cell={id:'sugar',x:1,y:0,z:0};
const east:Hit={cell:core,normal:{x:1,y:0,z:0}},up:Hit={cell:core,normal:{x:0,y:1,z:0}},depth:Hit={cell:core,normal:{x:0,y:0,z:-1}};
const allow=()=>true;
let plan=editPlan([core],{mode:'place',part:'sugar',hit:east},allow);assert(plan.next);assert.deepEqual(plan.next,[core,sugar]);
let p2=editPlan(plan.next,{mode:'move',part:'wood',source:sugar,hit:depth},allow);assert(p2.next);assert.equal(p2.next[1].id,'sugar');assert.equal(p2.next[1].z,-1);assert.equal(validate(p2.next),null);
let p3=editPlan(p2.next,{mode:'replace',part:'drill',hit:{cell:p2.next[1],normal:{x:0,y:0,z:-1}}},allow,true);assert(p3.next);assert.equal(p3.next[1].id,'drill');
assert(!editPlan([core],{mode:'place',part:'sugar',hit:up},()=>false).next);
assert(!editPlan([core],{mode:'place',part:'sugar',hit:east},allow,true).next);
assert(!editPlan([core],{mode:'remove',part:'sugar',hit:east},allow).next);
const distal:Cell={id:'wood',x:2,y:0,z:0};assert(!editPlan([core,sugar,distal],{mode:'remove',part:'wood',hit:{cell:sugar,normal:east.normal}},allow).next);
assert(!editPlan([core,sugar,distal],{mode:'move',part:'wood',source:sugar,hit:up},allow).next);
let removal=editPlan([core,sugar,distal],{mode:'remove',part:'wood',hit:{cell:distal,normal:east.normal}},allow);assert(removal.next);assert.equal(removal.next.length,2);
// v0.1.23 (Joshua): the core is a normal block while building — move it, remove it, put it back; parts only need to touch
{const wood:Cell={id:'wood',x:1,y:0,z:0},w2:Cell={id:'wood',x:2,y:0,z:0};
 const moved=editPlan([core,wood,w2],{mode:'move',part:'core',source:core,hit:{cell:w2,normal:{x:1,y:0,z:0}}},allow);
 assert(moved.next,'the core can move to any face that touches the machine');assert(moved.next.some(c=>c.id==='core'&&c.x===3));
 const gone=editPlan([core,wood],{mode:'remove',part:'core',hit:{cell:core,normal:east.normal}},allow);
 assert(gone.next,'the core can be removed');assert.equal(gone.next.length,1);
 assert(validate(gone.next),'a machine with no core is not battle-ready');
 assert(!editPlan([core],{mode:'remove',part:'core',hit:{cell:core,normal:east.normal}},allow).next,'keep at least one block');}
console.log('PASS: direct face attachment in X/Y/Z, moving blocks, fixed replacement, inventory and touching rules, free core');
// v0.1.8: ghost placement (planAt) and the wheels-can't-touch rule
import {planAt,wheelTouch} from '../src/editor';
const base:Cell[]=[core,{id:'wood',x:1,y:0,z:0},{id:'cap',x:0,y:0,z:1}];
assert(planAt(base,{x:1,y:0,z:1},'wood',allow).next,'ghost can place a block on an open, connected spot');
assert(!planAt(base,{x:1,y:0,z:1},'cap',allow).next,'a wheel right next to another wheel is refused');
assert(planAt(base,{x:1,y:0,z:-1},'cap',allow).next,'a wheel on the other side is fine');
assert(!planAt(base,{x:5,y:0,z:0},'wood',allow).next,'a floating spot is refused');
assert(!planAt(base,{x:1,y:0,z:0},'wood',allow).next,'an occupied spot is refused');
assert.equal(planAt(base,{x:1,y:0,z:0},'drill',allow,'replace').next?.[1].id,'drill','replace swaps the block under the ghost');
assert.equal(wheelTouch([...base,{id:'cap',x:1,y:0,z:1}],{x:1,y:0,z:1})!==null,true);
assert(!editPlan(base,{mode:'place',part:'cap',hit:{cell:base[2],normal:{x:1,y:0,z:0}}},allow).next,'drag-drop also refuses touching wheels');
console.log('PASS: ghost placement with X/Y/Z nudges, touching wheels refused');
// v0.1.9: remove waits for confirmation and explains why it can't
assert.equal(planAt(base,{x:1,y:0,z:0},'wood',allow,'remove').next?.length,2,'remove plan drops the block');
assert(!planAt([core,{id:'wood',x:1,y:0,z:0},{id:'wood',x:2,y:0,z:0}],{x:1,y:0,z:0},'wood',allow,'remove').next,'cannot remove a block others hang on');
assert(!planAt(base,{x:0,y:0,z:0},'core',allow,'remove').next,'core stays');
assert.equal(planAt(base,{x:1,y:0,z:1},'wood',()=>false,'place',undefined,()=>'You have no Wood cube left.').message,'You have no Wood cube left.');
console.log('PASS: remove/replace confirmation plans and clear inventory messages');
