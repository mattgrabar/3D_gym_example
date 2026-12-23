import * as T from './vendor/three.module.min.js';

// Координаты окон и двух рядов светильников в Gym.glb, в метрах.
const sunDirection=new T.Vector3(-1,.55,.39);
const rows=[-9,-7,-4,-1,2,5,8];

function roomMap(renderer){
  // Центр карты отражений на высоте 1,70 м. Вместо отдельных источников
  // на каждый светильник строим одну карту с рассеянием по шероховатости.
  const studio=new T.Scene();
  studio.background=new T.Color(.05,.054,.06);
  const panel=new T.BoxGeometry();
  function source(x,y,z,w,h,d,r,g,b){
    const material=new T.MeshBasicMaterial({color:new T.Color(r,g,b)});
    const mesh=new T.Mesh(panel,material);
    mesh.position.set(x,y,z);
    mesh.scale.set(w,h,d);
    studio.add(mesh);
  }
  for(let i=0;i<12;i++)source(-6,.37,(i-5.5)*10/6,.05,3.55,1.54,3.9,4.55,5.35);
  for(const x of [-2.9,2.9]){
    for(const z of rows)source(x,2.15,z,4.08,.05,.09,13,11.75,10.1);
  }
  source(5.85,.16,0,.05,2.62,18.55,.9,1,1.1);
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
  scene.environmentIntensity=.65;
  const sky=new T.HemisphereLight('#e7f0ff','#eddcd1',hdr?1.16:2.65);
  const sun=new T.DirectionalLight('#fff4e3',7.8);
  sun.position.copy(sunDirection).multiplyScalar(12);sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-12,right:12,top:9,bottom:-9,near:.25,far:31});
  sun.shadow.mapSize.setScalar(mobile?1024:2048);
  sun.shadow.bias=-.00016;sun.shadow.normalBias=.012;
  sun.shadow.intensity=.85;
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
  float penumbra = .025+.032*depth;
  float opening = min(min(pane.x-.29,3.85-pane.x),9.94-abs(pane.y));
  float post = abs(mod(pane.y+1.65,3.30)-1.65);
  float frame = min(min(post-.11,1.615-post),abs(pane.x-1.55)-.035);
  float sunlit = smoothstep(-penumbra,penumbra,opening) * smoothstep(-penumbra,penumbra,frame);
  reflectedLight.directDiffuse *= sunlit;
  reflectedLight.directSpecular *= sunlit;

  // Рассеянный свет неба и тёплые полосы на высоте 3,85 м.
  float skylight = (1.-smoothstep(.0,10.8,depth)) * (.6+.4*max(0.,-n.x));
  float lampX = p.x<0. ? -2.9 : 2.9;
  float lampZ = p.z < -8. ? -9. : clamp(2.+3.*floor((p.z-.5)/3.),-7.,8.);
  vec3 toLamp = vec3(lampX-p.x,3.85-p.y,lampZ-p.z);
  toLamp.x -= clamp(toLamp.x,-1.95,1.95);
  float falloff = dot(toLamp,toLamp);
  // На границе соседних полос гасим поперечную составляющую.
  toLamp.x *= smoothstep(0.,.65,abs(p.x));
  toLamp.z *= 1.-smoothstep(.55,1.,abs(toLamp.z));
  float led = (.25+.75*max(0.,dot(n,toLamp)*inversesqrt(.35+falloff))) / (1.+.14*falloff);
  float spill = smoothstep(3.25,4.10,p.y) / (1.+6.*falloff);
  irradiance += vec3(1.2,1.5,1.94)*skylight + vec3(4.25,3.73,3.12)*(led+1.3*spill);
  float bounce = smoothstep(-1.,5.85,p.x)*(.75+.45*max(0.,n.x));
  irradiance += vec3(1.12,1.29,1.44)*bounce;
  if(isOrthographic)irradiance += vec3(2.05)*(1.-sunlit);
  #include <lights_fragment_end>

  float wall = min(5.91-abs(p.x),9.91-abs(p.z));
  float edge = (1.-smoothstep(.0,.48,wall))*(1.-smoothstep(.0,.55,p.y));
  float joint = smoothstep(3.4,4.25,p.y)*(1.-smoothstep(0.,.62,wall));
  float occlusion = 1.-.44*edge-.37*joint;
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
function wallLight(shader,plasterMap){
  roomLight(shader);
  shader.uniforms.wallPlaster={value:plasterMap};
  shader.fragmentShader='uniform sampler2D wallPlaster;\n'+shader.fragmentShader
    .replace('#include <color_fragment>',`
      float boardPixel = max(fwidth(vColor.g),.001);
      float gap = abs(fract(vColor.g+.5)-.5);
      float groove = clamp((.0125+.5*boardPixel-gap)/boardPixel,0.,min(1.,.025/boardPixel));
      diffuseColor.rgb *= mix(vColor.r,.18,groove);
      vec3 wallPos = cameraPosition - vViewPosition * mat3(viewMatrix);
      vec2 wallUV = vec2(abs(wallPos.z)>9.85 ? wallPos.x : wallPos.z,wallPos.y);
      float grain = texture2D(wallPlaster,wallUV*.43).r/.086;
      vec3 graphite = vec3(.046,.053,.064)*mix(1.,grain,.32);
      float seam = wallPos.y-3.05;
      float pixel = max(fwidth(wallPos.y),.001);
      float wallEdge = max(.0065,pixel*.5);
      float oak = smoothstep(-wallEdge,wallEdge,max(seam,.54-wallPos.y));
      diffuseColor.rgb = mix(graphite,diffuseColor.rgb*.55,oak);`)
    .replace('#include <opaque_fragment>',`
      // Покрытие пикселя тонкой лентой при удалении и взгляде под углом.
      float h = abs(seam);
      float width = max(pixel,.013);
      float coverage = clamp((.0185+.5*width-h)/width,0.,min(1.,.037/width));
      outgoingLight += vec3(1.,.62,.285)*(2.2*coverage+.35*exp(-h*8.));
      #include <opaque_fragment>`);
}

const finishes=[
  // Оттенок, множители шероховатости и нормалей, интенсивность отражений.
  ['Satin graphite',0xedeeef,1.15,.5,1.02],
  ['Machined chrome',0xf4f6fa,.85,.46,1.02],
  ['Brushed stainless',0xf5f8ff,.94,.62,.98],
  ['Dense black',0xebf1fc,1.025,.70,.85],
  ['Black textured vinyl',0xf3f7fd,.97,.76,.9],
  ['Textured black running',0xe6ebef,1.08,.78,.7],
  ['Warm white oak',0xdfe3e1,1.25,.61,.64],
  ['Matte black molded',0xededf0,1.06,.7,.82],
  ['Black painted industrial',0xffffff,1.03,.58,.95],
  ['Dark charcoal',0xe2e7e9,1.04,.64,.78],
  ['Olive green',0xe0e9db,1.08,.63,.68]
];

export function finishMaterial(m,mobile,anisotropy,environment,plasterMap){
  if(m.map)m.map.anisotropy=Math.min(mobile?2:6,anisotropy);
  if(m.emissiveMap)m.emissiveMap.anisotropy=Math.min(mobile?2:4,anisotropy);
  if(/^(Dense black|Warm white oak|Textured black running|Olive green)/.test(m.name)){
    m.normalMap.anisotropy=m.roughnessMap.anisotropy=Math.min(2,anisotropy);
  }
  // Без HDR нет карты окружения. Сохраняем рассеянную составляющую металла.
  if(!environment)m.metalness*=.55;
  if(m.name.startsWith('Exterior garden')){
    m.emissiveIntensity=1.25;
    return;
  }
  if(m.name.startsWith('Warm white linear')){
    m.emissiveIntensity=3.4;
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
  m.onBeforeCompile=m.name.startsWith('Warm white oak') ? shader=>wallLight(shader,plasterMap) : roomLight;
  const spec=finishes.find(([key])=>m.name.startsWith(key));
  if(!spec)return;
  const [,tint,roughness,detail,reflection]=spec;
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
  for(let j=0;j<ny;j++){
    const z=((j+.5)/ny-.5)*d;
    for(let i=0;i<nx;i++){
      const x=((i+.5)/nx-.5)*w;
      const broad=Math.exp(-1.85*((x/local.w)**4+(z/local.d)**4));
      let closest=Infinity;
      for(const [px,pz,sx,sz] of pads){
        const u=Math.max(0,Math.abs(x+local.x-px)-sx/2);
        const v=Math.max(0,Math.abs(z+local.z-pz)-sz/2);
        closest=Math.min(closest,u*u+v*v);
      }
      const contact=.52*Math.exp(-closest*220)+.29*Math.exp(-closest*21);
      pixels[4*(j*nx+i)+3]=Math.round(255*Math.min(.86,contact+.38*broad));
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
