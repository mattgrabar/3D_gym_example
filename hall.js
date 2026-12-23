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

// В GLB стекло обеих стен объединено, как и стыки с рамами.
// Оставляем отделку дальней стены и раму длинного зеркала у x=5.84.
function removeMirrorPanels(architecture){
  for(const mesh of [...architecture.children]){
    const name=mesh.material?.name||'';
    if(name.startsWith('Silvered mirror')||name.startsWith('Matte black molded')){
      mesh.removeFromParent();
    }else if(name.startsWith('Blackened machined')||name.startsWith('Warm white oak')){
      // За короткой подложкой уже есть стена со штукатуркой.
      const frame=name.startsWith('Blackened machined');
      const geometry=mesh.geometry,{index,attributes:{position}}=geometry;
      const kept=[];
      for(let i=0;i<index.count;i+=3){
        const a=index.getX(i);
        if(frame?position.getX(a)>5.7:position.getZ(a)>-9.835)kept.push(a,index.getX(i+1),index.getX(i+2));
      }
      geometry.setIndex(kept);
    }
  }
}

function wallMirror(scene,renderer){
  const hdr=renderer.extensions.has('EXT_color_buffer_float')||renderer.extensions.has('EXT_color_buffer_half_float');
  const mirror=new Reflector(new T.PlaneGeometry(18.55,2.62),{
    textureWidth:1,textureHeight:1,multisample:mobile?0:2,color:0xf1f6f6,
    shader:{
      ...Reflector.ReflectorShader,
      fragmentShader:`
        uniform vec3 color;
        uniform sampler2D tDiffuse;
        varying vec4 vUv;
        void main(){
          gl_FragColor=vec4(texture2DProj(tDiffuse,vUv).rgb*color,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`
    }
  });
  mirror.position.set(5.8425,1.86,0);mirror.rotation.y=-Math.PI/2;
  const target=mirror.getRenderTarget();
  if(!hdr)target.texture.type=T.UnsignedByteType;
  const size=new T.Vector2();
  const project=mirror.onBeforeRender;
  mirror.updateMatrixWorld();
  const bounds=new T.Box3().setFromObject(mirror);
  const frustum=new T.Frustum(),vp=new T.Matrix4();
  mirror.onBeforeRender=function(r,world,camera,...args){
    if(!camera.isPerspectiveCamera)return;
    vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    if(!frustum.setFromProjectionMatrix(vp).intersectsBox(bounds))return;
    r.getDrawingBufferSize(size);
    const scale=Math.min(1,(mobile?768:1440)/Math.max(size.x,size.y));
    target.setSize(Math.max(1,Math.round(size.x*scale)),Math.max(1,Math.round(size.y*scale)));
    mirror.camera.layers.mask=camera.layers.mask;
    project.call(this,r,world,camera,...args);
  };
  scene.add(mirror);
  return mirror;
}

export async function loadHall(canvas,equipment,modelBytes){
  const scene=new T.Scene();
  scene.background=new T.Color('#1a1e20');
  const renderer=new T.WebGLRenderer({canvas,antialias:!mobile,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio,mobile?1.15:1.55));
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.055;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate=false;
  const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const model=await loader.parseAsync(modelBytes,new URL('./assets/',import.meta.url).href);
  const light=lightHall(scene,renderer,mobile);
  removeMirrorPanels(model.scene.getObjectByName('Architecture'));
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
  });
  const arrange=batchCopies(scene,room);
  const roof=model.scene.getObjectByName('Ceiling'),garden=model.scene.getObjectByName('Garden');
  const mirror=wallMirror(scene,renderer);
  function inside(tour){
    arrange(tour);
    garden.visible=roof.visible=tour;
    mirror.visible=tour;
    scene.background.set(tour?'#c3d6e0':'#1a1e20');
  }
  renderer.shadowMap.needsUpdate=true;
  return {renderer,scene,room,inside,dispose(){
    mirror.dispose();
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
