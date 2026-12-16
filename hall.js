import * as T from './vendor/three.module.min.js';
import { Reflector } from './vendor/Reflector.js';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { MeshoptDecoder } from './vendor/meshopt_decoder.module.js';
import { footprint } from './layout.js';

const mobile = navigator.maxTouchPoints>0 || matchMedia('(pointer:coarse)').matches;

function contactTexture(){
  const side=96, pixels=new Uint8Array(side*side*4);
  for(let i=0;i<side*side;i++){
    const u=Math.abs((i%side+.5)/side*2-1),v=Math.abs((Math.floor(i/side)+.5)/side*2-1);
    pixels[i*4+3]=Math.round(142*Math.pow(Math.max(0,1-u**3-v**3),2));
  }
  const map=new T.DataTexture(pixels,side,side);
  map.magFilter=map.minFilter=T.LinearFilter;
  map.needsUpdate=true;
  return map;
}

function reflections(scene, renderer){
  const mirrors=[];
  if(!renderer.extensions.has('EXT_color_buffer_float') && !renderer.extensions.has('EXT_color_buffer_half_float'))return;
  const res=mobile?320:640;
  for(const [w,x,z,angle] of [[10.7,0,-9.821,0],[18.55,5.841,0,-Math.PI/2]]){
    const mirror=new Reflector(new T.PlaneGeometry(w,2.62),{
      textureWidth:res,textureHeight:res*.625,multisample:0,color:0x888888,clipBias:.001
    });
    mirror.position.set(x,1.86,z);mirror.rotation.y=angle;
    const project=mirror.onBeforeRender;
    // Отражаем зал один раз, исключая вложенный проход между двумя зеркалами.
    mirror.onBeforeRender=function(r,world,camera,...args){
      if(!camera.isPerspectiveCamera)return;
      const hidden=mirrors.filter(m=>m!==mirror&&m.visible);
      for(const m of hidden)m.visible=false;
      try{project.call(this,r,world,camera,...args);}
      finally{for(const m of hidden)m.visible=true;}
    };
    mirrors.push(mirror);scene.add(mirror);
  }
  return mirrors;
}

export async function loadHall(canvas,equipment,progress){
  const scene=new T.Scene();
  scene.background=new T.Color('#241e1e');
  const renderer=new T.WebGLRenderer({canvas,antialias:!mobile,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio,mobile?1.25:1.55));
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.18;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate=false;
  const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const model=await loader.loadAsync(new URL('./assets/Gym.glb',import.meta.url).href,e=>{
    if(e.total>0)progress(Math.round(e.loaded/e.total*100));
  });
  const pmrem=new T.PMREMGenerator(renderer), env=new RoomEnvironment();
  const light=pmrem.fromScene(env,.04);scene.environment=light.texture;scene.environmentIntensity=.57;
  env.dispose();pmrem.dispose();
  const sky=new T.HemisphereLight('#e4eeff','#968372',1.45);
  const sun=new T.DirectionalLight('#e8f3ff',2.03);
  sun.position.set(-7,12,2);sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-12,right:12,top:12,bottom:-12,near:.25,far:31});
  sun.shadow.mapSize.setScalar(mobile?1024:2048);
  sun.shadow.bias=-.0002;sun.shadow.normalBias=.012;
  const fill=new T.DirectionalLight('#ffe3c5',1.28);fill.position.set(6,9,-4);
  scene.add(sky,sun,fill,model.scene);
  const room=new Map();
  const contact=new T.MeshBasicMaterial({map:contactTexture(),transparent:true,depthWrite:false});
  for(const item of equipment){
    const group=model.scene.children.find(g=>g.userData.equipmentId===item.id);
    if(!group)throw new Error('В модели отсутствует группа '+item.id);
    const box=footprint(item,item),local=footprint(item,{x:0,z:0,rotation:0});
    room.set(item.id,{item,group,box});
    group.traverse(o=>{if(o.isMesh)o.castShadow=true;});
    const shadow=new T.Mesh(new T.PlaneGeometry(local.w*2.9,local.d*2.9),contact);
    shadow.rotation.x=-Math.PI/2;shadow.position.set(local.x,.003,local.z);group.add(shadow);
  }
  model.scene.traverse(o=>{
    if(!o.isMesh||o.material===contact)return;
    const m=o.material;
    o.receiveShadow=!m.transparent;
    if(m.map)m.map.anisotropy=Math.min(mobile?2:6,renderer.capabilities.getMaxAnisotropy());
    if(m.name.startsWith('Exterior garden'))m.toneMapped=false;
    if(m.name.startsWith('Silvered mirror'))o.userData.mirrorBacking=true;
  });
  const roof=model.scene.getObjectByName('Ceiling'),garden=model.scene.getObjectByName('Garden');
  const mirrors=reflections(scene,renderer)||[];
  function inside(tour){
    garden.visible=roof.visible=tour;
    for(const mirror of mirrors)mirror.visible=tour;
    model.scene.traverse(o=>{if(o.userData.mirrorBacking)o.visible=!tour||mirrors.length===0;});
    scene.background.set(tour?'#c3d6e0':'#241e1e');
  }
  renderer.shadowMap.needsUpdate=true;
  return {renderer,scene,room,inside,dispose(){
    for(const m of mirrors)m.dispose();
    scene.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
    light.dispose();renderer.dispose();
  }};
}
