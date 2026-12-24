import * as T from './vendor/three.module.min.js';

// Координаты окон и двух рядов светильников в Gym.glb, в метрах.
const sunDirection=new T.Vector3(-1,.55,.39);
const rows=[-9,-7,-4,-1,2,5,8];

function roomMap(renderer){
  // Центр карты отражений на высоте 1,70 м. Вместо отдельных источников
  // на каждый светильник строим одну карту с рассеянием по шероховатости.
  const studio=new T.Scene();
  studio.background=new T.Color(.105,.108,.113);
  const panel=new T.BoxGeometry();
  function source(x,y,z,w,h,d,r,g,b){
    const material=new T.MeshBasicMaterial({color:new T.Color(r,g,b)});
    const mesh=new T.Mesh(panel,material);
    mesh.position.set(x,y,z);
    mesh.scale.set(w,h,d);
    studio.add(mesh);
  }
  for(let i=0;i<12;i++)source(-6,.37,(i-5.5)*10/6,.05,3.55,1.54,3.4,3.65,4.1);
  for(const x of [-2.9,2.9]){
    for(const z of rows)source(x,2.15,z,4.08,.05,.09,8.5,8.0,7.2);
  }
  source(5.85,.16,0,.05,2.62,18.55,1.12,1.15,1.2);
  source(0,-.2,10,4.5,2.7,.05,2.1,2.4,2.7);
  source(0,.3,-9.9,11.5,3.65,.05,.26,.21,.17);
  source(0,-1.72,0,12,.05,20,.155,.16,.17);
  const pmrem=new T.PMREMGenerator(renderer);
  const env=pmrem.fromScene(studio,.018,.1,30);
  pmrem.dispose();panel.dispose();
  for(const o of studio.children)o.material.dispose();
  return env;
}

export function lightHall(scene,renderer,mobile,hdr){
  const env=hdr?roomMap(renderer):null;
  if(env)scene.environment=env.texture;
  scene.environmentIntensity=.8;
  const sky=new T.HemisphereLight('#edf1f7','#e6d9ce',hdr?1.5:2.8);
  const sun=new T.DirectionalLight('#fff6e9',5.7);
  sun.position.copy(sunDirection).multiplyScalar(12);sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-12,right:12,top:9,bottom:-9,near:.25,far:31});
  sun.shadow.mapSize.setScalar(mobile?1024:2048);
  sun.shadow.bias=-.00016;sun.shadow.normalBias=.012;
  sun.shadow.intensity=.76;
  scene.add(sky,sun);
  return env;
}

// Пересекаем луч к солнцу с плоскостью остекления. По мере удаления
// от переплётов полутень расширяется. Карта теней нужна только для инвентаря.
const roomIrradiance=`
  vec3 p = cameraPosition - vViewPosition * mat3(viewMatrix);
  vec3 n = inverseTransformDirection(normal,viewMatrix);
  float depth = max(0.,p.x+6.07);
  vec2 pane = p.yz + depth * vec2(${sunDirection.y},${sunDirection.z});
  float penumbra = .055+.052*depth;
  float opening = min(min(pane.x-.29,3.85-pane.x),9.94-abs(pane.y));
  float post = abs(mod(pane.y+1.65,3.30)-1.65);
  float frame = min(min(post-.11,1.615-post),abs(pane.x-1.55)-.035);
  float sunlit = smoothstep(-penumbra,penumbra,opening) * smoothstep(-penumbra,penumbra,frame);
  reflectedLight.directDiffuse *= sunlit;
  reflectedLight.directSpecular *= sunlit;

  // Небо, отражённый свет и два протяжённых ряда потолочных светильников.
  // Между соседними светильниками плавно смешиваем вклад, без полос на полу.
  float skylight = (1.-smoothstep(.0,12.5,depth)) * (.65+.35*max(0.,-n.x));
  float lampX = p.x<0. ? -2.9 : 2.9;
  float z0 = p.z < -7. ? -9. : clamp(-7.+3.*floor((p.z+7.)/3.),-7.,5.);
  float z1 = p.z < -7. ? -7. : z0+3.;
  float blend = smoothstep(z0,z1,p.z);
  vec3 toLamp = vec3(lampX-p.x,3.85-p.y,z0-p.z);
  toLamp.x -= clamp(toLamp.x,-1.95,1.95);
  vec3 toNext = vec3(toLamp.xy,z1-p.z);
  float falloff = dot(toLamp,toLamp), falloff2 = dot(toNext,toNext);
  // Плавная смена левого и правого рядов над центральным проходом.
  float mid = smoothstep(0.,.75,abs(p.x));
  toLamp.x *= mid;
  toNext.x *= mid;
  float led0 = (.35+.65*max(0.,dot(n,toLamp)*inversesqrt(.45+falloff))) / (1.+.11*falloff);
  float led1 = (.35+.65*max(0.,dot(n,toNext)*inversesqrt(.45+falloff2))) / (1.+.11*falloff2);
  float led = mix(led0,led1,blend);
  float spill = smoothstep(3.18,4.10,p.y) / (1.+3.5*mix(falloff,falloff2,blend));
  irradiance += vec3(1.48,1.65,1.88)*skylight + vec3(4.65,4.35,3.95)*(led+1.15*spill);
  float bounce = smoothstep(-2.,5.85,p.x)*(.7+.3*max(0.,n.x));
  irradiance += vec3(1.53,1.48,1.40)*bounce;
  if(isOrthographic)irradiance += vec3(2.05)*(1.-sunlit);
  #include <lights_fragment_end>

  float wall = min(5.91-abs(p.x),9.91-abs(p.z));
  // Контактные зоны неподвижной архитектуры: стены/пол/потолок.
  float edge = (1.-smoothstep(.0,.36,wall))*(1.-smoothstep(.0,.40,p.y));
  float joint = smoothstep(3.65,4.25,p.y)*(1.-smoothstep(0.,.45,wall));
  float corner = (1.-smoothstep(.0,.55,5.91-abs(p.x)))*(1.-smoothstep(.0,.55,9.91-abs(p.z)));
  float occlusion = 1.-.34*edge-.31*joint-.15*corner;
  reflectedLight.indirectDiffuse *= occlusion;
  reflectedLight.indirectSpecular *= occlusion;
`;

// Привязываем блики металла к стенам, полу и потолку помещения.
// У матовых поверхностей преобладает рассеянное освещение.
const roomEnvironment=T.ShaderChunk.envmap_physical_pars_fragment.replace(
  'reflectVec = inverseTransformDirection( reflectVec, viewMatrix );',`
  reflectVec = inverseTransformDirection(reflectVec,viewMatrix);
  vec3 p = cameraPosition - vViewPosition * mat3(viewMatrix);
  vec3 boundary = mix(vec3(-6.,0.,-10.),vec3(6.,3.85,10.),step(vec3(0.),reflectVec));
  vec3 dist = abs(boundary-p) / max(abs(reflectVec),vec3(.0001));
  vec3 hit = p + reflectVec * min(min(dist.x,dist.y),dist.z);
  vec3 corrected = normalize(hit-vec3(0.,1.7,0.));
  reflectVec = mix(corrected,reflectVec,smoothstep(.22,.62,roughness));`);

function roomLight(shader){
  shader.fragmentShader=shader.fragmentShader
    .replace('#include <envmap_physical_pars_fragment>',roomEnvironment)
    .replace('#include <lights_fragment_end>',roomIrradiance);
}

// Высота в метрах одинакова на всех стенах и в отражении. Световую
// полосу и мягкий ореол рисуем вместе с отделкой, без прохода постобработки.
function wallLight(shader,plasterMap,plasterNormal){
  roomLight(shader);
  shader.uniforms.wallPlaster={value:plasterMap};
  shader.uniforms.wallPlasterNormal={value:plasterNormal};
  shader.fragmentShader='uniform sampler2D wallPlaster;\nuniform sampler2D wallPlasterNormal;\n'+shader.fragmentShader
    .replace('#include <color_fragment>',`
      float boardPixel = max(fwidth(vColor.g),.001);
      float gap = abs(fract(vColor.g+.5)-.5);
      float groove = clamp((.0125+.5*boardPixel-gap)/boardPixel,0.,min(1.,.025/boardPixel));
      diffuseColor.rgb *= mix(vColor.r,.18,groove);
      vec3 wallPos = cameraPosition - vViewPosition * mat3(viewMatrix);
      vec2 wallUV = vec2(abs(wallPos.z)>9.85 ? wallPos.x : wallPos.z,wallPos.y);
      float grain = texture2D(wallPlaster,wallUV*.62).r/.086;
      vec3 graphite = vec3(.053,.058,.065)*mix(1.,grain,.19);
      float seam = wallPos.y-3.05;
      float pixel = max(fwidth(wallPos.y),.001);
      float wallEdge = max(.0065,pixel*.5);
      float oak = smoothstep(-wallEdge,wallEdge,max(seam,.54-wallPos.y));
      diffuseColor.rgb = mix(graphite,diffuseColor.rgb*.50,oak);`)
    .replace('#include <roughnessmap_fragment>',`
      #include <roughnessmap_fragment>
      roughnessFactor = mix(.84,roughnessFactor,oak);`)
    .replace('#include <normal_fragment_maps>',`
      #include <normal_fragment_maps>
      // Штукатурка имеет собственные микронеровности, без древесного рисунка.
      vec3 plasterN = texture2D(wallPlasterNormal,wallUV*.62).xyz*2.-1.;
      plasterN.xy *= .38;
      vec3 plasterView = normalize(tbn*plasterN);
      normal = normalize(mix(plasterView,normal,oak));`)
    .replace('#include <opaque_fragment>',`
      // Покрытие пикселя тонкой лентой при удалении и взгляде под углом.
      float h = abs(seam);
      float width = max(pixel,.013);
      float coverage = clamp((.0185+.5*width-h)/width,0.,min(1.,.037/width));
      outgoingLight += vec3(1.,.76,.48)*(1.95*coverage+.29*exp(-h*7.));
      #include <opaque_fragment>`);
}

// Масштаб микрорельефа и шероховатости соответствует типу поверхности.
const finishes=[
  ['Satin graphite',0xf2f2f2,1.38,.38,.77,.74],
  ['Machined chrome',0xdfe3e6,1.35,.27,.84,.97],
  ['Brushed stainless',0xe5e7e9,1.26,.40,.85,.98],
  ['Dense black',0xf0f0f0,1.24,.36,.60,1.0],
  ['Black textured vinyl',0xf7f6f5,1.22,.56,.66,1.0],
  ['Textured black running',0xecedee,1.20,.56,.54,1.0],
  ['Warm white oak',0xf1ebdf,1.26,.44,.62,1.0],
  ['Matte black molded',0xf1f1f1,1.22,.52,.66,.75],
  ['Black painted industrial',0xf0f1f2,1.21,.30,.67,.75],
  ['Dark charcoal',0xf2f2f2,1.08,.44,.58,1.0],
  ['Olive green',0xe6eadf,1.08,.63,.62,1.0]
];

// Сохраняем зерно резины и краски, убирая неестественные крупные пятна.
function calmSurface(shader,average,amount){
  roomLight(shader);
  shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
    #include <map_fragment>
    diffuseColor.rgb = mix(diffuseColor.rgb,vec3(${average})*diffuse,${amount});`);
}

export function finishMaterial(m,mobile,anisotropy,environment,plasterMap,plasterNormal){
  if(m.map)m.map.anisotropy=Math.min(mobile?2:6,anisotropy);
  if(m.emissiveMap)m.emissiveMap.anisotropy=Math.min(mobile?2:4,anisotropy);
  if(/^(Dense black|Warm white oak|Textured black running|Olive green)/.test(m.name)){
    m.normalMap.anisotropy=m.roughnessMap.anisotropy=Math.min(2,anisotropy);
  }
  // Без HDR нет карты окружения. Сохраняем рассеянную составляющую металла.
  if(!environment)m.metalness*=.55;
  if(m.name.startsWith('Exterior garden')){
    m.emissiveIntensity=1.19;
    return;
  }
  if(m.name.startsWith('Warm white linear')){
    m.emissiveIntensity=3.0;
    return;
  }
  if(m.transparent||m.emissiveMap)return;
  if(/^(Outdoor|Leaves|Tree bark)/.test(m.name)){
    m.color.multiplyScalar(.61);
    return;
  }
  if(/^(Dark charcoal|Black painted industrial|Satin graphite)/.test(m.name)){
    for(const map of [m.map,m.roughnessMap,m.normalMap]){
      map.wrapS=map.wrapT=T.MirroredRepeatWrapping;
    }
  }
  if(m.name.startsWith('Warm white oak')){
    m.onBeforeCompile=shader=>wallLight(shader,plasterMap,plasterNormal);
    m.customProgramCacheKey=()=> 'room-wall-detail-v2';
  }else if(m.name.startsWith('Dense black')){
    m.onBeforeCompile=shader=>calmSurface(shader,.038,.50);
    m.customProgramCacheKey=()=> 'room-rubber-v2';
  }else if(m.name.startsWith('Black painted industrial')){
    m.onBeforeCompile=shader=>calmSurface(shader,.016,.58);
    m.customProgramCacheKey=()=> 'room-ceiling-v2';
  }else m.onBeforeCompile=roomLight;
  const spec=finishes.find(([key])=>m.name.startsWith(key));
  if(!spec)return;
  const [,tint,roughness,detail,reflection,metal]=spec;
  m.metalness*=metal;
  m.color.multiply(new T.Color(tint));
  m.roughness=roughness;
  m.normalScale.multiplyScalar(detail);
  m.envMap=environment;
  m.envMapIntensity=reflection;
}

// Маска в локальной плоскости группы. Узкая часть тени повторяет реальные пятки опор.
export function contactShadow(group,local){
  const w=2*local.w+.68,d=2*local.d+.68;
  const nx=Math.ceil(w*64),ny=Math.ceil(d*64);
  const pixels=new Uint8Array(4*nx*ny);
  const pads=group.userData.pads||[];
  // Расстояние до прямоугольной опоры раскладывается по осям.
  // Считаем его один раз для каждой строки и колонки, сохраняя исходную маску.
  function axis(count,size,center,radius,offset){
    const falloff=new Float64Array(count),distance=new Float64Array(count*pads.length);
    for(let i=0;i<count;i++){
      const x=((i+.5)/count-.5)*size;
      falloff[i]=(x/radius)**4;
      for(let k=0;k<pads.length;k++){
        const pad=pads[k];
        const delta=Math.max(0,Math.abs(x+center-pad[offset])-pad[offset+2]/2);
        distance[i*pads.length+k]=delta*delta;
      }
    }
    return {falloff,distance};
  }
  const x=axis(nx,w,local.x,local.w,0),z=axis(ny,d,local.z,local.d,1);
  for(let j=0;j<ny;j++){
    for(let i=0;i<nx;i++){
      const broad=Math.exp(-2.1*(x.falloff[i]+z.falloff[j]));
      let closest=Infinity;
      for(let k=0;k<pads.length;k++){
        closest=Math.min(closest,x.distance[i*pads.length+k]+z.distance[j*pads.length+k]);
      }
      const contact=.51*Math.exp(-closest*220)+.25*Math.exp(-closest*17);
      pixels[4*(j*nx+i)+3]=Math.round(255*Math.min(.83,contact+.29*broad));
    }
  }
  const map=new T.DataTexture(pixels,nx,ny);
  map.flipY=true;map.generateMipmaps=true;
  map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter;map.needsUpdate=true;
  const shadow=new T.Mesh(new T.PlaneGeometry(w,d),new T.MeshBasicMaterial({map,transparent:true,depthWrite:false}));
  shadow.rotation.x=-Math.PI/2;
  shadow.position.set(local.x,.003,local.z);
  return shadow;
}
