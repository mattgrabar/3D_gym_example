import * as T from './vendor/three.module.min.js';
import { Reflector } from './vendor/Reflector.js';
import { lightHall, finishMaterial, contactShadow } from './lighting.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { MeshoptDecoder } from './vendor/meshopt_decoder.module.js';
import { footprint } from './layout.js';

const mobile = navigator.maxTouchPoints>0 || matchMedia('(pointer:coarse)').matches;
const mobilePixelBudget=1080000;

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

function pavingTexture(){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=256;
  const ctx=canvas.getContext('2d');
  const pixels=ctx.createImageData(256,256);
  let seed=1729;
  const random=()=>((seed=(1664525*seed+1013904223)>>>0)/4294967296);
  for(let y=0;y<256;y++)for(let x=0;x<256;x++){
    const i=(y*256+x)*4;
    const row=Math.floor(y/128),col=Math.floor((x+row*64)/128);
    const seam=y%128<2||(x+row*64)%128<2;
    const mottling=6*Math.sin(x*.09)*Math.sin(y*.073);
    const value=seam?160:219+((row+col)%3-1)*4+mottling+(random()-.5)*18;
    pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=value;
    pixels.data[i+3]=255;
  }
  ctx.putImageData(pixels,0,0);
  const texture=new T.CanvasTexture(canvas);
  texture.wrapS=texture.wrapT=T.RepeatWrapping;
  texture.colorSpace=T.SRGBColorSpace;
  return texture;
}

function repairGarden(garden){
  const photo=garden.children.find(o=>o.material?.name.startsWith('Exterior garden'));
  const grass=garden.children.find(o=>o.material?.name.startsWith('Outdoor grass'));
  const walk=garden.children.find(o=>o.material?.name.startsWith('Outdoor concrete'));
  if(!photo||!grass||!walk)throw new Error('Garden geometry is missing');

  // The original photograph was on two crossing planes at x=-13 and z=18.
  // A single curved backdrop uses the same photo, at a common horizon,
  // with the return section hidden behind the opaque walls of the hall.
  const radius=25,bottom=-8.8,top=17.2,segments=160;
  const positions=[],uv=[],indices=[];
  // Preserve the original photo's vertical perspective; the lawn meets
  // the lower grassy portion instead of exposing a backdrop edge.
  const levels=[[bottom,1],[top,0]];
  for(let i=0;i<=segments;i++){
    const t=i/segments,angle=(10+360*t)*Math.PI/180;
    const x=radius*Math.cos(angle),z=radius*Math.sin(angle);
    const u=t<=.75?t/.75:(1-t)/.25;
    for(const [y,v] of levels){positions.push(x,y,z);uv.push(u,v);}
    if(i<segments)for(let band=0;band<levels.length-1;band++){
      const a=i*levels.length+band,b=a+levels.length;
      indices.push(a,b,a+1,a+1,b,b+1);
    }
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geometry.setIndex(indices);geometry.computeVertexNormals();
  const panorama=new T.Mesh(geometry,photo.material);
  panorama.name='Continuous garden panorama';
  // Remove the obsolete intersecting backdrop without changing its photo.
  photo.removeFromParent();photo.geometry.dispose();garden.add(panorama);

  // One continuous lawn under both paths prevents gaps, floating lawn strips,
  // and seeing the lower edge of the photograph from any doorway/window.
  const lawnGeometry=new T.PlaneGeometry(2*(radius+2),2*(radius+2));
  const lawnUv=lawnGeometry.attributes.uv;
  for(let i=0;i<lawnUv.count;i++)lawnUv.setXY(i,lawnUv.getX(i)*28,lawnUv.getY(i)*28);
  // Sample an unobstructed patch of grass from this very same photograph,
  // so the extended ground has its texture, colour and exposure.
  const image=photo.material.emissiveMap.image;
  const sample=document.createElement('canvas');
  sample.width=sample.height=256;
  const grassCtx=sample.getContext('2d');
  // The distant lawn is a narrow horizontal strip in the photograph.
  // Resampling its actual colours avoids stretching that strip into bands.
  grassCtx.drawImage(image,image.width*.51,image.height*.638,
    image.width*.12,image.height*.025,0,0,128,32);
  const colours=grassCtx.getImageData(0,0,128,32).data;
  const grassPixels=grassCtx.createImageData(256,256);
  let seed=7829;
  const rand=()=>((seed=(1664525*seed+1013904223)>>>0)/4294967296);
  for(let y=0;y<256;y++)for(let x=0;x<256;x++){
    const i=(y*256+x)*4,src=Math.floor(rand()*128*32)*4;
    const grain=(rand()-.5)*18+5*Math.sin(x*.15)*Math.sin(y*.17);
    for(let c=0;c<3;c++)grassPixels.data[i+c]=colours[src+c]+grain;
    grassPixels.data[i+3]=255;
  }
  grassCtx.putImageData(grassPixels,0,0);
  const grassMap=new T.CanvasTexture(sample);
  grassMap.colorSpace=T.SRGBColorSpace;
  grassMap.wrapS=grassMap.wrapT=T.MirroredRepeatWrapping;
  const lawnMaterial=photo.material.clone();
  lawnMaterial.name='Outdoor lawn continuation';
  lawnMaterial.emissiveIntensity=1.0;
  lawnMaterial.emissiveMap=grassMap;
  const lawn=new T.Mesh(lawnGeometry,lawnMaterial);
  lawn.rotation.x=-Math.PI/2;lawn.position.y=-.065;
  lawn.name='Continuous exterior ground';
  grass.removeFromParent();grass.geometry.dispose();grass.material.dispose();garden.add(lawn);

  // The existing pavement stays in its original place. Map the small tile
  // texture in world units, avoiding a single flat grey surface.
  const walkGeometry=walk.geometry,walkPos=walkGeometry.attributes.position;
  const walkUv=walkGeometry.attributes.uv,walkNormal=walkGeometry.attributes.normal;
  for(let i=0;i<walkUv.count;i++){
    const x=walkPos.getX(i),y=walkPos.getY(i),z=walkPos.getZ(i);
    const vertical=Math.abs(walkNormal.getY(i))<.5;
    const u=vertical&&Math.abs(walkNormal.getX(i))>.5?z:x;
    walkUv.setXY(i,u/.92,(vertical?y:z)/.92);
  }
  walkUv.needsUpdate=true;
  walk.material.map=pavingTexture();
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
  // The existing mullions end at x=+/-2.345 while the wall opening is
  // +/-2.4. Cover each reveal through its full depth; overlap both edges.
  const surround=new T.Group();
  surround.name='Sealed entrance surround';
  const jambGeometry=new T.BoxGeometry(.11,2.92,.30);
  jambGeometry.computeTangents();
  for(const x of [-2.37,2.37]){
    const jamb=new T.Mesh(jambGeometry,profile.material);
    jamb.position.set(x,1.46,10.03);surround.add(jamb);
  }
  // The underside of the original lower rail starts at y=.025.
  // The threshold reaches the floor and overlaps the existing rail.
  const sillGeometry=new T.BoxGeometry(4.8,.065,.27);
  sillGeometry.computeTangents();
  const sill=new T.Mesh(sillGeometry,profile.material);
  sill.position.set(0,-.0025,10.03);surround.add(sill);
  architecture.add(surround);
}
// Отсекаем прямоугольник зеркала плоскостями камеры до деления на W.
// При взгляде вдоль стены пропускаем кадр только для полностью скрытого зеркала.
function mirrorRegion(mirror){
  const vp=new T.Matrix4(),frustum=new T.Frustum();
  const corners=[0,1,3,2].map(i=>new T.Vector3()
    .fromBufferAttribute(mirror.geometry.attributes.position,i).applyMatrix4(mirror.matrixWorld));
  // После отсечения выпуклого четырёхугольника шестью плоскостями не более 10 вершин.
  const points=()=>Array.from({length:10},()=>new T.Vector3());
  let input=points(),output=points();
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
    // Отсекаем только полностью невидимое зеркало. Частичное
    // обновление render target не используем: на некоторых GPU
    // разрешение MSAA и scissor могут оставлять пиксели прошлого кадра.
    return true;
  };
}

function wallMirror(scene,renderer,hdr){
  // Одна плоскость, один полноценный отражённый кадр. Сглаживание
  // основного канваса не меняем; в отражении устраняем спорный MSAA resolve.
  const mirror=new Reflector(new T.PlaneGeometry(18.55,2.62),{
    textureWidth:1,textureHeight:1,multisample:0,clipBias:.001,color:0xf1f6f6,
    shader:{
      ...Reflector.ReflectorShader,
      uniforms:{
        ...Reflector.ReflectorShader.uniforms,
        texelSize:{value:new T.Vector2(1,1)},
        sampleOffset:{value:new T.Vector2()}
      },
      fragmentShader:`
        uniform vec3 color;
        uniform sampler2D tDiffuse;
        uniform vec2 texelSize;
        #ifdef MOBILE_MIRROR
          uniform vec2 sampleOffset;
          // Сжимаем яркость при усреднении, чтобы блик не заливал соседние точки.
          vec3 sampleMirror(vec2 uv){
            return sqrt(max(texture2D(tDiffuse,uv).rgb,vec3(0.)));
          }
        #endif
        varying vec4 vUv;
        void main(){
          vec2 uv=clamp(vUv.xy/max(vUv.w,.00001),texelSize*.5,1.-texelSize*.5);
          #ifdef MOBILE_MIRROR
            vec2 d=sampleOffset;
            vec2 e=vec2(d.x,-d.y);
            vec3 mean=(sampleMirror(uv+d)+sampleMirror(uv-d)
                      +sampleMirror(uv+e)+sampleMirror(uv-e))*.25;
            vec3 reflection=mean*mean;
          #else
            vec2 d=texelSize*.45;
            vec3 reflection=texture2D(tDiffuse,uv).rgb*.60;
            reflection+=texture2D(tDiffuse,uv+vec2(d.x,d.y)).rgb*.10;
            reflection+=texture2D(tDiffuse,uv+vec2(d.x,-d.y)).rgb*.10;
            reflection+=texture2D(tDiffuse,uv+vec2(-d.x,d.y)).rgb*.10;
            reflection+=texture2D(tDiffuse,uv-d).rgb*.10;
          #endif
          gl_FragColor=vec4(reflection*color,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`
    }
  });
  mirror.position.set(5.8425,1.86,0);mirror.rotation.y=-Math.PI/2;
  if(mobile)mirror.material.defines.MOBILE_MIRROR=1;
  const target=mirror.getRenderTarget();
  if(!hdr)target.texture.type=T.UnsignedByteType;
  target.scissorTest=false;
  target.texture.minFilter=target.texture.magFilter=T.LinearFilter;
  const size=new T.Vector2();
  const project=mirror.onBeforeRender;
  mirror.updateMatrixWorld();
  const visible=mirrorRegion(mirror);
  mirror.onBeforeRender=function(r,world,camera,...args){
    if(!camera.isPerspectiveCamera||!visible(camera))return;
    r.getDrawingBufferSize(size);
    // На телефоне рисуем до 2× по каждой оси. На почти квадратном экране
    // ограничиваем также площадь, чтобы не выделять текстуру 1440 × 1440.
    const limit=1440/Math.max(size.x,size.y);
    const scale=mobile?Math.min(2,limit,Math.sqrt(mobilePixelBudget/(size.x*size.y))):Math.min(1,limit);
    // Шаг в долях экранного пикселя, даже когда размер текстуры уже достиг предела.
    if(mobile)mirror.material.uniforms.sampleOffset.value.set(.28/size.x,.28/size.y);
    const w=Math.max(1,Math.round(size.x*scale)),h=Math.max(1,Math.round(size.y*scale));
    if(w!==target.width||h!==target.height){
      target.setSize(w,h);
      mirror.material.uniforms.texelSize.value.set(1/w,1/h);
    }
    // Полная очистка и отрисовка текстуры для каждого видимого кадра.
    target.scissorTest=false;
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
    const budget=mobile?mobilePixelBudget:3686400;
    const ratio=Math.min(window.devicePixelRatio,mobile?1.15:1.55,Math.sqrt(budget/(w*h)));
    renderer.setDrawingBufferSize(w,h,ratio);
  }
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.11;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate=false;
  const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const modelReady=loader.parseAsync(modelBytes,new URL('./assets/',import.meta.url).href);
  const light=lightHall(scene,renderer,mobile,hdr);
  const model=await modelReady;
  const architecture=model.scene.getObjectByName('Architecture');
  const plaster=architecture.children.find(o=>o.material?.name.startsWith('Dark charcoal')).material;
  removeMirrorPanels(architecture);
  repairEntrance(architecture);
  repairGarden(model.scene.getObjectByName('Garden'));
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
      finishMaterial(m,mobile,anisotropy,scene.environment,plaster.map,plaster.normalMap);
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
  // Для линейной текстуры отражения Three.js использует другой вариант шейдеров.
  // Цель нужна лишь при запуске компиляции, до ожидания возвращаем экран.
  function prepareReflection(eye){
    const previous=renderer.getRenderTarget();
    renderer.setRenderTarget(mirror.getRenderTarget());
    try{return renderer.compileAsync(scene,eye);}
    finally{renderer.setRenderTarget(previous);}
  }
  return {renderer,scene,room,inside,resize,prepareReflection,dispose(){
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
