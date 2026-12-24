import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { MeshoptDecoder } from '../vendor/meshopt_decoder.module.js';

const model=await readFile(new URL('../assets/Gym.glb',import.meta.url));
const {equipment}=JSON.parse(await readFile(new URL('../assets/equipment.json',import.meta.url)));
assert.equal(model.toString('ascii',0,4),'glTF');
assert.equal(model.readUInt32LE(4),2);
assert.equal(model.readUInt32LE(8),model.length);
const end=20+model.readUInt32LE(12);
const doc=JSON.parse(model.subarray(20,end));
const bin=model.subarray(end+8);
assert.equal(bin.length,doc.buffers[0].byteLength);
const roots=doc.scenes[doc.scene].nodes.map(i=>doc.nodes[i]);
const groups=roots.filter(n=>n.extras?.equipmentId);
assert.equal(groups.length,equipment.length);
for(const item of equipment){
  const n=groups.find(n=>n.extras.equipmentId===item.id);
  assert(n?.children.length,item.id);
  assert(n.extras.pads?.length,item.id);
  for(const pad of n.extras.pads){
    assert.equal(pad.length,4);
    assert(pad.every(Number.isFinite)&&pad[2]>0&&pad[3]>0,item.id);
  }
  const [x,h,z]=n.translation;
  assert.equal(h,0);
  assert(Math.abs(x-item.web.x)<1e-6&&Math.abs(z-item.web.z)<1e-6);
  assert(Math.abs(2*Math.atan2(n.rotation[1],n.rotation[3])-item.web.rotation)<1e-6);
}
const readView=v=>bin.subarray(v.byteOffset,v.byteOffset+v.byteLength);
const images=new Set();
for(const [index,image] of doc.images.entries()){
  const bytes=readView(doc.bufferViews[image.bufferView]);
  const digest=createHash('sha256').update(bytes).digest('hex');
  assert(!images.has(digest),'Повтор текстуры '+image.name);
  images.add(digest);
  const texture=doc.textures.find(t=>(t.extensions?.EXT_texture_webp?.source??t.source)===index);
  assert(texture,'Нет ссылки на '+image.name);
  if(image.mimeType==='image/webp'){
    assert.equal(texture.extensions?.EXT_texture_webp?.source,index);
    assert.equal(bytes.toString('ascii',0,4),'RIFF');
    assert.equal(bytes.toString('ascii',8,12),'WEBP');
  }else{
    assert(['image/jpeg','image/png'].includes(image.mimeType));
    assert.equal(bytes.readUInt16BE(),image.mimeType==='image/jpeg'?0xffd8:0x8950);
  }
}
const garden=doc.materials.find(m=>m.name.startsWith('Exterior garden')).emissiveTexture.index;
const photo=doc.images[doc.textures[garden].extensions.EXT_texture_webp.source];
assert.equal(createHash('sha256').update(readView(doc.bufferViews[photo.bufferView])).digest('hex'),
  'e8947e3d21e4b64a2b27a1f288f1639235f2b62c4259f2fc62ec58038023c121','Исходная панорама');
await MeshoptDecoder.ready;
let compressed=0;
const filters=new Set();
const decoded=[];
for(const [index,v] of doc.bufferViews.entries()){
  const p=v.extensions?.EXT_meshopt_compression;
  if(!p)continue;
  if(p.filter)filters.add(p.filter);
  const bytes=readView(p);
  assert.equal(bytes.length,p.byteLength);
  assert.equal(v.byteLength,p.count*p.byteStride);
  const raw=new Uint8Array(v.byteLength);
  MeshoptDecoder.decodeGltfBuffer(raw,p.count,p.byteStride,bytes,p.mode,p.filter);
  decoded[index]=raw;
  compressed++;
}
assert(filters.has('OCTAHEDRAL')&&filters.has('EXPONENTIAL'));
for(const mesh of doc.meshes)for(const p of mesh.primitives){
  const pos=doc.accessors[p.attributes.POSITION];
  const array=decoded[pos.bufferView];
  const xyz=new Float32Array(array.buffer);
  for(let i=0;i<xyz.length;i++){
    assert(xyz[i]>=pos.min[i%3]&&xyz[i]<=pos.max[i%3],'Вершина за границами модели');
  }
  const material=doc.materials[p.material];
  if(material.normalTexture||material.emissiveTexture||material.pbrMetallicRoughness?.baseColorTexture){
    assert.equal(doc.accessors[p.attributes.TEXCOORD_0].count,pos.count);
  }
}
const parts=group=>group.children.map(i=>doc.nodes[i].mesh);
for(const family of ['Treadmill','Adjustable dumbbell bench','Power squat rack','Medicine ball storage']){
  const copies=groups.filter(g=>g.extras.equipmentId.startsWith(family));
  assert(copies.length>1);
  for(const copy of copies.slice(1))assert.deepEqual(parts(copy),parts(copies[0]),family);
}
let triangles=0;
for(const n of doc.nodes){
  if(n.mesh===undefined)continue;
  const attr=n.extensions?.EXT_mesh_gpu_instancing?.attributes;
  const count=attr?doc.accessors[attr.TRANSLATION].count:1;
  for(const p of doc.meshes[n.mesh].primitives){
    if(doc.materials[p.material].normalTexture){
      const tangent=doc.accessors[p.attributes.TANGENT];
      assert.equal(tangent.type,'VEC4');
      assert.equal(tangent.count,doc.accessors[p.attributes.POSITION].count);
      assert.equal(tangent.componentType,5122);
      assert.equal(tangent.normalized,true);
    }
    triangles+=doc.accessors[p.indices].count*count/3;
  }
}
assert.equal(triangles,300076);
assert.equal(doc.images.length,38);
assert.equal(doc.materials.length,34);
console.log('Групп',groups.length,'• треугольников',triangles,'• изображений',doc.images.length,'• декодировано блоков',compressed);
