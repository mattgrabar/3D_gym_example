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
      if(!mesh.isMesh||mesh.instanceColor||mesh.material.transparent)continue;
      const key=mesh.geometry.uuid+mesh.material.uuid;
      if(!copies.has(key))copies.set(key,[]);
      copies.get(key).push(mesh);
    }
  }
  const batches=[];
  for(const items of copies.values()){
    if(items.length<2)continue;
    const source=items[0];
    const count=items.reduce((sum,m)=>sum+(m.isInstancedMesh?m.count:1),0);
    const batch=new T.InstancedMesh(source.geometry,source.material,count);
    batch.castShadow=batch.receiveShadow=true;
    batch.layers.mask=source.layers.mask;
    scene.add(batch);
    batches.push({batch,items});
  }
  const local=new T.Matrix4();
  return enabled=>{
    if(enabled)scene.updateMatrixWorld(true);
    for(const {batch,items} of batches){
      batch.visible=enabled;
      let index=0;
      for(const o of items){
        o.visible=!enabled;
        if(!enabled)continue;
        if(o.isInstancedMesh){
          // Повторяющиеся группы в GLB уже содержат наборы деталей.
          for(let i=0;i<o.count;i++){
            o.getMatrixAt(i,local);
            batch.setMatrixAt(index++,local.premultiply(o.matrixWorld));
          }
        }else batch.setMatrixAt(index++,o.matrixWorld);
      }
      if(enabled){
        batch.instanceMatrix.needsUpdate=true;
        batch.computeBoundingSphere();
      }
    }
  };
}

// Единая плоскость для графита и дубовых полос. В цвете вершин храним
// оттенок доски (R) и координату по её ширине (G) для сглаживания стыков.
function wallPanels(material){
  const positions=[],uv=[],colors=[],indices=[];
  // Направление обхода задаёт нормаль внутрь зала. Все участки в одном меше.
  function strip(x,z,dx,dz,bottom=0,top=4.2){
    const length=Math.hypot(dx,dz),count=Math.round(length/.16);
    const width=length/count,tx=dx/length,tz=dz/length;
    for(let i=0;i<count;i++){
      const u=(i*.618034)%1;
      const start=positions.length/3,shade=.87+.12*Math.sin(i*2.3);
      for(let side=0;side<=1;side++){
        const along=(i+side)*width;
        const px=x+tx*along,pz=z+tz*along;
        positions.push(px,bottom,pz,px,top,pz);
        const s=u+side*width*.45;
        colors.push(shade,side,0,shade,side,0);
        uv.push(s,.99-.98*bottom/4.2,s,.99-.98*top/4.2);
      }
      indices.push(start,start+2,start+1,start+1,start+2,start+3);
    }
  }
  strip(-6.05,-9.87,12,0);
  strip(5.9,-9.91,0,19.83); // За плоскостью зеркала
  // Вход шириной 4,8 м и высотой 2,9 м.
  strip(5.94,9.89,-3.54,0);
  strip(2.4,9.89,-4.8,0,2.9);
  strip(-2.4,9.89,-3.65,0);
  // Только глухие полосы под окнами и над ними.
  strip(-5.93,9.92,0,-19.83,0,.26);
  strip(-5.93,9.92,0,-19.83,3.88);
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeTangents();
  material.vertexColors=true;
  return new T.Mesh(geometry,material);
}

// В GLB стекло обеих стен объединено, как и стыки с рамами.
// Сохраняем раму длинного зеркала, старые рейки заменяем общей обшивкой.
function removeMirrorPanels(architecture){
  for(const mesh of [...architecture.children]){
    const name=mesh.material?.name||'';
    if(name.startsWith('Silvered mirror')||name.startsWith('Matte black molded')){
      mesh.removeFromParent();
    }else if(name.startsWith('Warm white oak')){
      mesh.removeFromParent();
      architecture.add(wallPanels(mesh.material));
    }else if(name.startsWith('Blackened machined')){
      const geometry=mesh.geometry,{index,attributes:{position}}=geometry;
      const kept=[];
      for(let i=0;i<index.count;i+=3){
        const a=index.getX(i);
        if(position.getX(a)>5.7)kept.push(a,index.getX(i+1),index.getX(i+2));
      }
      geometry.setIndex(kept);
    }
  }
}

function repairEntrance(architecture){
  const chrome=architecture.children.find(o=>o.material?.name.startsWith('Machined chrome'));
  const steel=architecture.children.find(o=>o.material?.name.startsWith('Brushed stainless steel'));
  const profile=architecture.children.find(o=>o.material?.name.startsWith('Satin graphite'));
  if(!chrome||!steel||!profile)throw new Error('Entrance geometry is missing');
  // The two pull bars were exported at x=-.25 and x=.89, but their brackets
  // are already correctly installed at x=-.25 and x=.25.
  const geometry=chrome.geometry,position=geometry.getAttribute('position');
  for(let i=0;i<position.count;i++){
    if(position.getX(i)>.5)position.setX(i,position.getX(i)-.64);
  }
  position.needsUpdate=true;
  geometry.computeBoundingBox();geometry.computeBoundingSphere();
  const doors=new T.Group();
  doors.name='Aligned entrance doors';
  const mounts=new T.CylinderGeometry(.029,.029,.016,12);
  mounts.computeTangents();
  for(const x of [-.25,.25]){
    for(const y of [1.052,1.319]){
      const mount=new T.Mesh(mounts,steel.material);
      mount.rotation.x=Math.PI/2;
      mount.position.set(x,y,10.017);
      doors.add(mount);
    }
  }
  // The fixed facade mullions remain in place; these thin profiles identify
  // the two central leaves and fit exactly inside their glass openings.
  const upright=new T.BoxGeometry(.026,2.78,.04);
  const crossbar=new T.BoxGeometry(1.05,.026,.04);
  upright.computeTangents();crossbar.computeTangents();
  for(const x of [-.575,.575]){
    for(const side of [-1,1]){
      const rail=new T.Mesh(upright,profile.material);
      rail.position.set(x+side*.515,1.5,10.029);doors.add(rail);
      const bar=new T.Mesh(crossbar,profile.material);
      bar.position.set(x,1.5+side*1.39,10.029);doors.add(bar);
    }
  }
  architecture.add(doors);
}
// Отсекаем прямоугольник зеркала плоскостями камеры до деления на W.
// Так и при взгляде вдоль стены не закрашиваем весь буфер отражения.
function mirrorRegion(mirror,target){
  const vp=new T.Matrix4(),frustum=new T.Frustum();
  const corners=[0,1,3,2].map(i=>new T.Vector3()
    .fromBufferAttribute(mirror.geometry.attributes.position,i).applyMatrix4(mirror.matrixWorld));
  // После отсечения выпуклого четырёхугольника шестью плоскостями не более 10 вершин.
  const points=()=>Array.from({length:10},()=>new T.Vector3());
  let input=points(),output=points();
  target.scissorTest=true;
  return camera=>{
    vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(vp);
    let count=corners.length;
    for(let i=0;i<count;i++)input[i].copy(corners[i]);
    for(const plane of frustum.planes){
      let n=0,prev=input[count-1],a=plane.distanceToPoint(prev);
      for(let i=0;i<count;i++){
        const next=input[i],b=plane.distanceToPoint(next);
        if((a<0)!==(b<0))output[n++].lerpVectors(prev,next,a/(a-b));
        if(b>=0)output[n++].copy(next);
        prev=next;a=b;
      }
      if(n<3)return false;
      const swap=input;input=output;output=swap;count=n;
    }
    const w=target.width,h=target.height;
    let left=w,right=0,bottom=h,top=0;
    for(let i=0;i<count;i++){
      const p=input[i].applyMatrix4(vp);
      // У виртуальной камеры горизонтальная ось развёрнута.
      const x=(1-p.x)*w*.5,y=(1+p.y)*h*.5;
      left=Math.min(left,x);right=Math.max(right,x);
      bottom=Math.min(bottom,y);top=Math.max(top,y);
    }
    // Запас для билинейной фильтрации и граничных сэмплов MSAA.
    left=Math.max(0,Math.floor(left)-2);bottom=Math.max(0,Math.floor(bottom)-2);
    right=Math.min(w,Math.ceil(right)+2);top=Math.min(h,Math.ceil(top)+2);
    target.scissor.set(left,bottom,right-left,top-bottom);
    return true;
  };
}

function wallMirror(scene,renderer,hdr){
  const gl=renderer.getContext();
  const samples=mobile?null:gl.getInternalformatParameter(gl.RENDERBUFFER,hdr?gl.RGBA16F:gl.RGBA8,gl.SAMPLES);
  const mirror=new Reflector(new T.PlaneGeometry(18.55,2.62),{
    textureWidth:1,textureHeight:1,multisample:samples?.some(n=>n>=2)?2:0,color:0xf1f6f6,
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
  const visible=mirrorRegion(mirror,target);
  mirror.onBeforeRender=function(r,world,camera,...args){
    if(!camera.isPerspectiveCamera)return;
    r.getDrawingBufferSize(size);
    const scale=Math.min(1,(mobile?768:1440)/Math.max(size.x,size.y));
    target.setSize(Math.max(1,Math.round(size.x*scale)),Math.max(1,Math.round(size.y*scale)));
    if(!visible(camera))return;
    mirror.camera.layers.mask=camera.layers.mask;
    project.call(this,r,world,camera,...args);
  };
  scene.add(mirror);
  return mirror;
}

export async function loadHall(canvas,equipment,modelBytes){
  const scene=new T.Scene();
  scene.background=new T.Color('#1a1e20');
  const renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'});
  const hdr=renderer.extensions.has('EXT_color_buffer_float')||renderer.extensions.has('EXT_color_buffer_half_float');
  function resize(w,h){
    // Стабильная сетка пикселей при движении, в том числе на экранах с высоким DPR.
    const budget=mobile?1080000:3686400;
    const ratio=Math.min(window.devicePixelRatio,mobile?1.15:1.55,Math.sqrt(budget/(w*h)));
    renderer.setDrawingBufferSize(w,h,ratio);
  }
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.055;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate=false;
  const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const modelReady=loader.parseAsync(modelBytes,new URL('./assets/',import.meta.url).href);
  const light=lightHall(scene,renderer,mobile,hdr);
  const model=await modelReady;
  const architecture=model.scene.getObjectByName('Architecture');
  const plasterMap=architecture.children.find(o=>o.material?.name.startsWith('Dark charcoal')).material.map;
  removeMirrorPanels(architecture);
  repairEntrance(architecture);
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
      finishMaterial(m,mobile,anisotropy,scene.environment,plasterMap);
      materials.add(m);
    }
  });
  const arrange=batchCopies(scene,room);
  const roof=model.scene.getObjectByName('Ceiling'),garden=model.scene.getObjectByName('Garden');
  const mirror=wallMirror(scene,renderer,hdr);
  function inside(tour){
    // В прогулке геометрия неподвижна. При смене расстановки arrange
    // пересчитывает мировые матрицы, а на плане их снова обновляет Three.
    scene.matrixWorldAutoUpdate=!tour;
    arrange(tour);
    garden.visible=roof.visible=tour;
    mirror.visible=tour;
    scene.background.set(tour?'#c3d6e0':'#1a1e20');
  }
  renderer.shadowMap.needsUpdate=true;
  return {renderer,scene,room,inside,resize,dispose(){
    mirror.dispose();
    const maps=new Set();
    scene.traverse(o=>{
      if(o.isInstancedMesh)o.dispose();
      o.shadow?.dispose();
      if(o.material)for(const value of Object.values(o.material))if(value?.isTexture&&value!==scene.environment)maps.add(value);
      o.geometry?.dispose();o.material?.dispose();
    });
    for(const map of maps)map.dispose();
    light?.dispose();renderer.dispose();
  }};
}
