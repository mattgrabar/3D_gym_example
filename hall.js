import * as T from './vendor/three.module.min.js';
import { Reflector } from './vendor/Reflector.js';
import { lightHall, finishMaterial, contactShadow } from './lighting.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { MeshoptDecoder } from './vendor/meshopt_decoder.module.js';
import { footprint } from './layout.js';

const mobile = navigator.maxTouchPoints>0 || matchMedia('(pointer:coarse)').matches;

// В режиме прогулки повторяющиеся части рисуются вместе. В редакторе
// активны исходные объекты, поэтому выбор и перемещение работают по ID.
function batchCopies(scene,room){
  const copies=new Map();
  for(const {group} of room.values()){
    for(const mesh of group.children){
      if(!mesh.isMesh||mesh.isInstancedMesh||mesh.material.transparent)continue;
      const key=mesh.geometry.uuid+mesh.material.uuid;
      if(!copies.has(key))copies.set(key,[]);
      copies.get(key).push(mesh);
    }
  }
  const batches=[];
  for(const items of copies.values()){
    if(items.length<2)continue;
    const source=items[0];
    const batch=new T.InstancedMesh(source.geometry,source.material,items.length);
    batch.castShadow=batch.receiveShadow=true;
    batch.layers.mask=source.layers.mask;
    scene.add(batch);
    batches.push({batch,items});
  }
  return enabled=>{
    if(enabled)scene.updateMatrixWorld(true);
    for(const {batch,items} of batches){
      batch.visible=enabled;
      items.forEach((o,i)=>{
        o.visible=!enabled;
        if(enabled)batch.setMatrixAt(i,o.matrixWorld);
      });
      if(enabled){
        batch.instanceMatrix.needsUpdate=true;
        batch.computeBoundingSphere();
      }
    }
  };
}

function reflections(scene, renderer){
  const mirrors=[];
  if(!renderer.extensions.has('EXT_color_buffer_float') && !renderer.extensions.has('EXT_color_buffer_half_float'))return;
  const res=mobile?288:560;
  for(const [w,x,z,angle] of [[10.7,0,-9.821,0],[18.55,5.841,0,-Math.PI/2]]){
    const mirror=new Reflector(new T.PlaneGeometry(w,2.62),{
      textureWidth:res,textureHeight:res*.625,multisample:0,color:0xb3b6b9,clipBias:.001
    });
    mirror.position.set(x,1.86,z);mirror.rotation.y=angle;
    const project=mirror.onBeforeRender;
    mirror.updateMatrixWorld();
    const bounds=new T.Box3().setFromObject(mirror);
    const frustum=new T.Frustum(),vp=new T.Matrix4();
    // Отражаем зал один раз, исключая вложенный проход между двумя зеркалами.
    mirror.onBeforeRender=function(r,world,camera,...args){
      if(!camera.isPerspectiveCamera)return;
      vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
      if(!frustum.setFromProjectionMatrix(vp).intersectsBox(bounds))return;
      const hidden=mirrors.filter(m=>m!==mirror&&m.visible);
      for(const m of hidden)m.visible=false;
      try{project.call(this,r,world,camera,...args);}
      finally{for(const m of hidden)m.visible=true;}
    };
    mirrors.push(mirror);scene.add(mirror);
  }
  return mirrors;
}

export async function loadHall(canvas,equipment,modelBytes){
  const scene=new T.Scene();
  scene.background=new T.Color('#241e1e');
  const renderer=new T.WebGLRenderer({canvas,antialias:!mobile,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio,mobile?1.15:1.55));
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.11;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate=false;
  const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const model=await loader.parseAsync(modelBytes,new URL('./assets/',import.meta.url).href);
  const light=lightHall(scene,renderer,mobile);
  scene.add(model.scene);
  const room=new Map();
  const shadows=new Map();
  for(const item of equipment){
    const group=model.scene.children.find(g=>g.userData.equipmentId===item.id);
    if(!group)throw new Error('В модели отсутствует группа '+item.id);
    const box=footprint(item,item),local=footprint(item,{x:0,z:0,rotation:0});
    room.set(item.id,{item,group,box});
    group.traverse(o=>{if(o.isMesh)o.castShadow=true;});
    const key=JSON.stringify([local,group.userData.pads]);
    if(!shadows.has(key))shadows.set(key,contactShadow(group,local));
    const shadow=shadows.get(key).clone();
    shadow.raycast=()=>{};
    group.add(shadow);
  }
  const materials=new Set();
  const anisotropy=renderer.capabilities.getMaxAnisotropy();
  model.scene.traverse(o=>{
    if(!o.isMesh||o.material.isMeshBasicMaterial)return;
    const m=o.material;
    o.receiveShadow=!m.transparent;
    if(!materials.has(m)){
      finishMaterial(m,mobile,anisotropy,light.texture);
      materials.add(m);
    }
    if(m.name.startsWith('Silvered mirror'))o.userData.mirrorBacking=true;
    // Мелкая фурнитура остаётся на основной камере. У отражения отдельный слой.
    if(/^(Blackened|Dark recessed|Metallic details|Vinyl edge|Charcoal satin|Маркировка|Printed stack|Neutral instructional|Console blue)/.test(m.name)){
      o.layers.set(1);
    }
  });
  const arrange=batchCopies(scene,room);
  const roof=model.scene.getObjectByName('Ceiling'),garden=model.scene.getObjectByName('Garden');
  const mirrors=reflections(scene,renderer)||[];
  function inside(tour){
    arrange(tour);
    garden.visible=roof.visible=tour;
    for(const mirror of mirrors)mirror.visible=tour;
    model.scene.traverse(o=>{if(o.userData.mirrorBacking)o.visible=!tour||mirrors.length===0;});
    scene.background.set(tour?'#c3d6e0':'#241e1e');
  }
  renderer.shadowMap.needsUpdate=true;
  return {renderer,scene,room,inside,dispose(){
    for(const m of mirrors)m.dispose();
    const maps=new Set();
    scene.traverse(o=>{
      if(o.isInstancedMesh)o.dispose();
      o.shadow?.dispose();
      if(o.material)for(const value of Object.values(o.material))if(value?.isTexture&&value!==light.texture)maps.add(value);
      o.geometry?.dispose();o.material?.dispose();
    });
    for(const map of maps)map.dispose();
    light.dispose();renderer.dispose();
  }};
}
