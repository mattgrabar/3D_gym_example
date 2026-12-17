import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { footprint, fits, walkable, spawn } from '../layout.js';

const {equipment,cameras}=JSON.parse(await readFile(new URL('../assets/equipment.json',import.meta.url)));
const room=new Map(equipment.map(item=>[item.id,{item,box:footprint(item,item.web)}]));
assert.equal(room.size,17);
assert.equal(cameras.length,22);
for (const {id,web,position_m,rotation_z_deg} of equipment) {
  assert(Math.abs(web.x-position_m[0])<1e-6);
  assert(Math.abs(web.z+position_m[1])<1e-6);
  assert(Math.abs(web.rotation*180/Math.PI-rotation_z_deg)<1e-4);
  assert(fits(room,id,web));
  assert(!fits(room,id,{...web,x:6}));
  assert(!fits(room,id,{...web,z:-10}));
  assert(!walkable(room,web.x,web.z));
  const [x,z]=spawn(room,web.x,web.z);
  assert(walkable(room,x,z));
  const {box:b}=room.get(id);
  for (const sign of [-1,1]) {
    const u=sign*(b.w+.20),v=sign*(b.d+.20);
    assert(!walkable(room,b.x+b.c*u,b.z-b.s*u));
    assert(!walkable(room,b.x+b.s*v,b.z+b.c*v));
  }
}
for(const s of [-1,1]){
  assert(!walkable(room,5.6*s,0));
  assert(!walkable(room,0,s*9.5));
}
for(const n of [1,3,4,7,11,12]){
  const [x,y]=cameras[n-1].position_m;
  assert(walkable(room,x,-y));
}
const bench=equipment[1];
assert(!fits(room,bench.id,equipment[2].web));
const moved={x:2,z:5,rotation:-.86};
assert(fits(room,bench.id,moved));
room.get(bench.id).box=footprint(bench,moved);
assert(!walkable(room,2,5));
assert(walkable(room,bench.web.x,bench.web.z));
console.log('Проверены 17 групп, границы стен, повороты, перенос, 6 точек входа и поиск свободного места.');
