import assert from 'node:assert/strict';
import {generate} from './public/cut.mjs';
import init from './public/vendor/manifold.js';
import {inspect} from './public/mechanics.mjs';
import {unzipSync} from './public/vendor/browser.js';

const api=await init();
api.setup();
const {Manifold}=api;
const cube=Manifold.cube(10,true);
assert.deepEqual(inspect(Manifold,[cube,cube.translate([5,0,0])],undefined,0).collisions,[[1,2]]);
const cage=Manifold.cube(20,true).subtract(Manifold.cube(12,true));
assert.equal(inspect(Manifold,[cube,cage],undefined,0).verified,false);
const config={mode:'layered',axis:2,count:6,height:120,rotation:0,seed:2468,gap:.25,
  joint:'dovetail',depth:3,width:8,clearance:.25};
for (const axis of [0,1,2]) {
  const result=await generate({...config,axis});
  assert.equal(result.joints,5);
  assert.equal(result.checks.verified,true);
  const files=unzipSync(result.zip);
  assert.equal(Object.keys(files).length,6);
  for (const [name,bytes] of Object.entries(files)) {
    const file=new File([bytes],name);
    const roundTrip=await generate({...config,file,joint:'none',count:2,repair:false});
    assert.ok(roundTrip.volume>0);
  }
}
const obj='v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 3 2\nf 1 4 2\nf 2 3 4\n';
const file=new File([obj],'broken.obj');
const repaired=await generate({...config,file,joint:'none',count:2,gap:0});
assert.equal(repaired.repair.removed,1);
assert.equal(repaired.repair.holes,1);
assert.ok(repaired.repair.flipped>0);
assert.ok(Math.abs(repaired.volume-288000)<1);
await assert.rejects(generate({...config,depth:21}));
for (const mode of ['grid','voronoi']) {
  const result=await generate({...config,mode,joint:'none',count:12});
  assert.equal(result.checks.verified,true);
  assert.equal(result.checks.steps.length,result.pieces.length);
}
console.log('Mechanics checks passed');
