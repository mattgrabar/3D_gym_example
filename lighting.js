import * as T from './vendor/three.module.min.js';

// Яркие плоскости для отражений повторяют окна и ряды потолочных светильников.
// Карта строится один раз, отдельно от движущегося оборудования.
export function lightHall(scene,renderer,mobile){
  const studio=new T.Scene();
  studio.background=new T.Color(.035,.035,.038);
  const panel=new T.BoxGeometry();
  function source(x,y,z,w,h,d,r,g,b){
    const material=new T.MeshBasicMaterial({color:new T.Color(r,g,b)});
    const mesh=new T.Mesh(panel,material);
    mesh.position.set(x,y,z);
    mesh.scale.set(w,h,d);
    studio.add(mesh);
  }
  for(let i=-5;i<=5;i++)source(-6,0,i*1.65,.05,3.55,1.48,4.7,5.25,5.9);
  for(const x of [-2.9,2.9]){
    for(let i=-3;i<=3;i++)source(x,2.5,i*3,4.05,.05,.115,16,13.2,10.4);
  }
  source(6,.25,0,.05,2.5,17,1.15,.88,.68);
  source(0,0,10,4,3,.05,2.1,2.25,2.5);
  source(0,-1.7,0,12,.05,20,.17,.15,.13);
  const pmrem=new T.PMREMGenerator(renderer);
  const env=pmrem.fromScene(studio,.012,.1,30);
  pmrem.dispose();panel.dispose();
  for(const o of studio.children)o.material.dispose();
  scene.environment=env.texture;
  scene.environmentIntensity=.68;
  const sky=new T.HemisphereLight('#ebf1ff','#b3acaa',1.31);
  const sun=new T.DirectionalLight('#edf4ff',2.55);
  sun.position.set(-11,9,3.8);sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-12,right:12,top:12,bottom:-12,near:.25,far:31});
  sun.shadow.mapSize.setScalar(mobile?1024:2048);
  sun.shadow.bias=-.00015;sun.shadow.normalBias=.009;
  const fill=new T.DirectionalLight('#ffe8d5',1.32);
  fill.position.set(2,8,-2);
  scene.add(sky,sun,fill);
  return env;
}

// Учитываем расстояние до окон и примыкания пола к стенам в мировых координатах.
function roomLight(shader){
  shader.fragmentShader=shader.fragmentShader.replace(
    '#include <opaque_fragment>',`
    vec3 hallPosition = cameraPosition - vViewPosition * mat3(viewMatrix);
    float distanceToGlass = smoothstep(-5.95,5.85,hallPosition.x);
    float wall = min(5.89-abs(hallPosition.x),9.9-abs(hallPosition.z));
    float low = 1.-smoothstep(0.,.51,hallPosition.y);
    float ambient = mix(1.1,.78,distanceToGlass);
    ambient *= 1.-.43*low*(1.-smoothstep(.0,.44,wall));
    ambient *= 1.-.19*smoothstep(3.35,4.22,hallPosition.y);
    outgoingLight = mix(totalEmissiveRadiance,outgoingLight,ambient);
    #include <opaque_fragment>`);
}
export function finishMaterial(m,mobile,anisotropy,environment){
  if(m.map)m.map.anisotropy=Math.min(mobile?2:6,anisotropy);
  if(m.name.startsWith('Exterior garden')){
    m.toneMapped=false;
    m.emissiveIntensity=1.28;
    return;
  }
  m.onBeforeCompile=roomLight;
  if(m.transparent||m.emissiveMap||m.emissiveIntensity>1)return;
  const finishes=[
    // Оттенок, множитель карты шероховатости, сила нормалей, интенсивность отражений.
    ['Satin graphite',0xe2e1df,1.04,.63,1.12],
    ['Machined chrome',0xffffff,.68,.44,1.32],
    ['Brushed stainless',0xfbfafa,.84,.72,1.16],
    ['Dense black',0xf5f6fb,1.16,1.35,.72],
    ['Black textured vinyl',0xe8e8ec,1.05,1.05,.91],
    ['Textured black running',0xdfdfdf,1.18,1.12,.73],
    ['Warm white oak',0xe6d4c3,1.12,.76,.81],
    ['Matte black molded',0xdadada,1.1,.92,.82]
  ];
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
      const contact=.48*Math.exp(-closest*260)+.36*Math.exp(-closest*24);
      pixels[4*(j*nx+i)+3]=Math.round(255*Math.min(.92,contact+.42*broad));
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
