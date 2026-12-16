import * as T from './vendor/three.module.min.js';
import { Reflector } from './vendor/Reflector.js';
// Visual reconstruction of the photographed strength zone only. Dimensions,
// equipment counts, exact positions and mirror placement are representative.
export const zones=[
  {id:'strength',name:'Общий вид',position:[-6,1.66,5.4],target:[1,1.5,-4]},
  {id:'freeweights',name:'Свободные веса',position:[-3,1.66,-3.9],target:[-5,1.35,-6.8]},
  {id:'machines',name:'Силовые тренажёры',position:[5.5,1.66,4],target:[3,1.4,-5]}
];
const entry=(id,name,x,z,rotation=0)=>({id,name,x,z,rotation});
export const equipment=[
  ...[-5.2,-1.7,2,5.7].map((x,i)=>entry('rack-'+i,'Силовая рама '+(i+1),x,-4.95)),
  ...[-5.2,-1.7,2,5.7].map((x,i)=>entry('bench-'+i,'Скамья '+(i+1),x,-1.8)),
  ...[-3.4,.15,3.8].map((x,i)=>entry('machine-'+i,'Блочный тренажёр '+(i+1),x,2.1,Math.PI)),
  entry('dumbbells','Стойка с гантелями',-5.8,-6.65), entry('plates','Стойка с дисками',5.9,-6.6)
];

export function createScene(canvas,{onChange=()=>{},onSelect=()=>{},onModeChange=()=>{}}={}){
  const scene=new T.Scene();scene.background=new T.Color('#17191c');
  const renderer=new T.WebGLRenderer({canvas,antialias:true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.6)); renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap; renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.28;
  const camera=new T.PerspectiveCamera(54,1,.05,95);
  const M=(color,roughness=.7,metalness=0)=>new T.MeshStandardMaterial({color,roughness,metalness});
  const black=M('#17181a'), rubber=M('#211f22'), metal=M('#353840',.42,.58),chrome=M('#c4cbd0',.29,.75),
  red=M('#b51621',.48,.15), gray=M('#48494b'), wall=M('#252629'), raw=M('#777b80'),windowFrame=M('#14171a');
  const whiteLight=new T.MeshBasicMaterial({color:'#fff0df'}),redLight=new T.MeshBasicMaterial({color:'#ff362e'});
  function mesh(geometry,material,x,y,z,parent=scene){const o=new T.Mesh(geometry,material);parent.add(o);o.position.set(x,y,z);o.castShadow=o.receiveShadow=true;return o;}
  const box=(x,y,z,w,h,d,m,p)=>mesh(new T.BoxGeometry(w,h,d),m,x,y,z,p);
  function cyl(x,y,z,r,h,m,p,axis='y'){const o=mesh(new T.CylinderGeometry(r,r,h,18),m,x,y,z,p);if(axis==='x')o.rotation.z=Math.PI/2;if(axis==='z')o.rotation.x=Math.PI/2;return o;}
  function line(a,b,r,m,p){const v=new T.Vector3().fromArray(b).sub(new T.Vector3().fromArray(a));const mid=new T.Vector3().fromArray(a).addScaledVector(v,.5);const o=mesh(new T.CylinderGeometry(r,r,v.length(),6),m,mid.x,mid.y,mid.z,p);o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),v.normalize());return o;}
  const noise=document.createElement('canvas');noise.width=noise.height=128;
  const ctx=noise.getContext('2d');ctx.fillStyle='#777';ctx.fillRect(0,0,128,128);let seed=582;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/4294967296;
  for(let i=0;i<4300;i++){ctx.fillStyle=rand()>.5?'#999':'#656565';ctx.fillRect(rand()*128,rand()*128,1,1);}
  const tex=new T.CanvasTexture(noise);tex.colorSpace=T.SRGBColorSpace;tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.repeat.set(2,2);
  const matt=M('#3e3f40'),redTile=M('#a91d25');matt.map=redTile.map=tex;
  const floor=new T.Group();scene.add(floor);
  for(let x=-7.5;x<=7.5;x++)for(let z=-6.5;z<=6.5;z++){const isRed=(z< -3&& x>=-6.5&&x<=6.5)||Math.abs(x)>6||z>5;box(x,-.084,z,.993,.166,.993,isRed?redTile:matt,floor).castShadow=false;}
  const front=box(0,1.94,7.03,16,3.88,.18,wall);
  box(0,1.94,-7.03,16,3.88,.18,wall);
  box(8.04,1.94,0,.18,3.88,14,wall);
  box(-8.04,.43,0,.18,.86,14,wall);box(-8.04,3.5,0,.18,.76,14,wall);
  const glass=new T.MeshBasicMaterial({color:'#b8cbdf'}),skyshade=new T.MeshBasicMaterial({color:'#8da4b6'});
  for(let i=0;i<7;i++){
    const z=-6+i*2;box(-8.07,2.01,z,.035,2.33,1.83,glass).castShadow=false;
    box(-8.055,1.16,z,.04,.62,1.83,skyshade).castShadow=false;
    box(-7.94,2,z+1,.18,2.34,.12,windowFrame);box(-7.94,1.57,z,.16,.07,1.94,windowFrame);
    box(-7.88,.85,z,.34,.11,1.96,raw);
  }
  for(const x of [-7.8,7.8])for(const z of [-6.6,.05,6.6])box(x,1.93,z,.35,3.86,.42,gray);
  const mirror=new Reflector(new T.PlaneGeometry(10.3,1.9),{textureWidth:448,textureHeight:224,multisample:0,color:0x9ea5ae});mirror.position.set(-.3,2,-6.907);scene.add(mirror);
  for(let x=-5.45;x<=4.9;x+=1.72)box(x,2,-6.89,.038,1.92,.025,chrome);
  box(-.3,1.04,-6.88,10.36,.055,.035,metal);box(-.3,2.97,-6.88,10.36,.055,.035,metal);
  const roof=new T.Group();scene.add(roof);
  const roofDeck=box(0,3.89,0,16,.22,14,black,roof);roofDeck.castShadow=false;
  for(let z=-6.8;z<=6.9;z+=2.72){const o=box(0,3.72,z,15.9,.13,.11,metal,roof);o.castShadow=false;}
  for(let row=0;row<4;row++)for(let i=0;i<5;i++){
    const x=-5.8+i*2.83+(row%2)*.40,z=-4.6+row*2.96,rad=1.05,y=3.56;
    for(let k=0;k<6;k++){const a=k*Math.PI/3,b=(k+1)*Math.PI/3;
      const o=line([x+Math.cos(a)*rad,y,z+Math.sin(a)*rad],[x+Math.cos(b)*rad,y,z+Math.sin(b)*rad],.021,(row+i)%3===1?redLight:whiteLight,roof);o.castShadow=false;
    }
  }
  const map=new Map(),groups=[];
  for(const e of equipment){
    const g=new T.Group();g.userData.id=e.id;scene.add(g);map.set(e.id,g);groups.push(g);
    const B=(x,y,z,a,h,d,m)=>box(x,y,z,a,h,d,m,g),C=(x,y,z,r,h,m,axis)=>cyl(x,y,z,r,h,m,g,axis);
    if(e.id.startsWith('rack')){
      for(const x of [-.78,.78])for(const z of [-.59,.59]){
        B(x,1.15,z,.10,2.30,.10,e.id==='rack-2'?metal:red);
        B(x,.035,z,.26,.07,.29,black);for(let y=.63;y<2.1;y+=.105)B(x,y,z+.055,.035,.038,.007,black);
      }
      for(const x of [-.78,.78])B(x,2.26,0,.10,.11,1.28,metal);
      for(const z of [-.6,.6])B(0,2.26,z,1.63,.085,.085,metal);
      C(0,1.25,.44,.022,2.08,chrome,'x');
      for(const q of [-1,1]){C(q*.94,1.25,.44,.232,.088,red,'x');C(q*1.04,1.25,.44,.145,.05,metal,'x');}
    }else if(e.id.startsWith('bench')){
      B(0,.15,0,.13,.12,1.1,red);
      for(const z of [-.47,.47]){B(0,.21,z,.10,.39,.09,red);B(0,.045,z,.61,.09,.13,metal);}
      const back=B(0,.48,-.17,.33,.13,.92,rubber);back.rotation.x=.15;B(0,.42,.48,.30,.11,.26,rubber);
    }else if(e.id.startsWith('machine')){
      for(const x of [-.53,.53])B(x,.08,0,.13,.15,1.6,red);
      B(0,.97,-.57,.79,1.86,.27,metal);
      for(let y=.22;y<.92;y+=.069)B(0,y,-.395,.46,.046,.09,black);
      for(const x of [-.28,.28])C(x,1.12,-.402,.015,1.75,chrome);
      for(const x of [-.52,.52])line([x,.07,.46],[x,1.92,-.53],.045,red,g);
      B(0,.53,.44,.36,.15,.37,rubber);B(0,.86,.27,.39,.57,.11,rubber);
      for (const x of [-.52,.52]){C(x,1.48,.12,.038,.47,chrome,'z');C(x,1.48,.39,.052,.17,rubber,'z');}
    }else if(e.id==='dumbbells'){
      for(const u of [-1.4,1.4])B(u,.42,0,.11,.83,.57,red);
      for(const y of [.42,.74]){B(0,y,0,2.9,.062,.44,metal);for(let x=-1.24;x<=1.25;x+=.27){C(x,y+.10,0,.022,.27,chrome,'z');for(const z of [-.107,.107])C(x,y+.1,z,.082+x*.013,.072,black,'z');}}
    }else{
      B(0,.45,0,.092,.90,.09,red);B(0,.052,0,.72,.10,.6,metal);
      for(const y of [.22,.48,.73]){C(0,y,0,.026,.55,chrome,'x');for(const x of [-.22,.22])C(x,y,0,.13+(1-y)*.06,.08,y===.48?red:black,'x');}
    }
    g.position.set(e.x,0,e.z);g.rotation.y=e.rotation;
  }
  const sky=new T.HemisphereLight('#cfdeff','#666069',2.45);scene.add(sky);
  const sun=new T.DirectionalLight('#e2eaff',2.8);sun.position.set(-9,8,2);sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-10,right:10,top:10,bottom:-10,near:.5,far:31});sun.shadow.mapSize.set(1024,1024);sun.shadow.normalBias=.03;scene.add(sun);
  const fill=new T.DirectionalLight('#ffd4c5',.7);fill.position.set(6,5,-4);scene.add(fill);
  const ring=mesh(new T.RingGeometry(.58,.65,36),new T.MeshBasicMaterial({color:'#ffb660',side:T.DoubleSide,depthTest:false}),0,.04,0);
  ring.rotation.x=-Math.PI/2;ring.castShadow=false;ring.visible=false;ring.renderOrder=10;
  let mode='tour',edit=false,selected=null,yaw=0,pitch=0,gesture=null,touch={},disposed=false,raf;
  const keys=new Set(),clock=new T.Clock(),ray=new T.Raycaster(),mouse=new T.Vector2(),plane=new T.Plane(new T.Vector3(0,1,0),0),point=new T.Vector3(),v=new T.Vector3();
  const clamp=T.MathUtils.clamp;
  const moved=id=>{const g=map.get(id);onChange(id,{x:g.position.x,z:g.position.z,rotation:g.rotation.y});};
  function select(id){selected=map.has(id)?id:null;ring.visible=edit&&!!selected;return selected;}
  function configure(m){const changed=mode!==m;mode=m;roof.visible=front.visible=m==='tour';if(changed)onModeChange(m);}
  function orient(){camera.rotation.set(pitch,yaw,0,'YXZ');}
  function goTo(id){const z=zones.find(x=>x.id===id)||zones[0];configure('tour');camera.position.fromArray(z.position);camera.lookAt(...z.target);const e=new T.Euler().setFromQuaternion(camera.quaternion,'YXZ');yaw=e.y;pitch=e.x;}
  function fit(){const scale=Math.max(1,.95/camera.aspect);camera.position.set(0,19*scale,15*scale);camera.lookAt(0,0,0);}
  function setMode(m){if(m==='overview'){configure(m);fit();}else if(mode!=='tour')goTo(zones[0].id);}
  function setEditor(next){edit=!!next;if(edit)setMode('overview');else select(null);}
  function setLayout(layout={}){for(const e of equipment){const data=layout[e.id]||e,g=map.get(e.id);g.position.set(Number.isFinite(data.x)?data.x:e.x,0,Number.isFinite(data.z)?data.z:e.z);g.rotation.y=Number.isFinite(data.rotation)?data.rotation:e.rotation;}}
  function aim(e){const a=canvas.getBoundingClientRect();mouse.set(((e.clientX-a.left)/a.width)*2-1,-((e.clientY-a.top)/a.height)*2+1);ray.setFromCamera(mouse,camera);}
  function down(e){if(e.button!==0||gesture)return;gesture={id:e.pointerId,x:e.clientX,y:e.clientY,lastX:e.clientX,lastY:e.clientY};canvas.setPointerCapture?.(e.pointerId);
    if(edit&&mode==='overview'){aim(e);let o=ray.intersectObjects(groups,true)[0]?.object;while(o&&!o.userData.id)o=o.parent;const id=select(o?.userData.id);onSelect(id);
      if(id&&ray.ray.intersectPlane(plane,point)){const p=map.get(id).position;gesture.offset=[p.x-point.x,p.z-point.z];}}
  }
  function move(e){const g=gesture;if(!g||g.id!==e.pointerId)return;const dx=e.clientX-g.lastX,dy=e.clientY-g.lastY;g.lastX=e.clientX;g.lastY=e.clientY;
    if(Math.hypot(e.clientX-g.x,e.clientY-g.y)>4)g.drag=true;
    if(mode==='tour'){yaw-=dx*.004;pitch=clamp(pitch-dy*.004,-1.30,1.30);orient();}
    else if(edit&&g.drag&&g.offset&&selected){aim(e);if(ray.ray.intersectPlane(plane,point)){const p=map.get(selected).position;p.x=clamp(Math.round((point.x+g.offset[0])*20)/20,-6.8,6.8);p.z=clamp(Math.round((point.z+g.offset[1])*20)/20,-6,6);}}
  }
  function up(e){const g=gesture;if(!g||g.id!==e.pointerId)return;gesture=null;
    if(edit&&g.drag&&g.offset&&selected)moved(selected);
    else if(e.type==='pointerup'&&mode==='overview'&&!edit&&!g.drag){aim(e);if(ray.ray.intersectPlane(plane,point)&&Math.abs(point.x)<8&&Math.abs(point.z)<7){const x=point.x,z=point.z;goTo(zones[0].id);camera.position.set(x,1.66,z);}}
  }
  const codes=['KeyW','KeyS','KeyA','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'];
  function keydown(e){if(mode!=='tour'||!codes.includes(e.code)||e.target?.matches?.('input,button,select,textarea,[contenteditable=true]'))return;e.preventDefault();keys.add(e.code);}
  const binds=[[canvas,'pointerdown',down],[canvas,'pointermove',move],[canvas,'pointerup',up],[canvas,'pointercancel',up],[window,'blur',()=>{keys.clear();touch={};gesture=null;}],[window,'keydown',keydown],[window,'keyup',e=>keys.delete(e.code)]];
  canvas.style.touchAction='none';for(const[t,k,f] of binds)t.addEventListener(k,f);
  let width=0,height=0;
  function loop(){if(disposed)return;raf=requestAnimationFrame(loop);const dt=Math.min(.05,clock.getDelta()),w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;
    if(width!==w||height!==h){width=w;height=h;camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h,false);if(mode==='overview')fit();}
    if(mode==='tour'){const x=Number(!!(touch.right||keys.has('KeyD')||keys.has('ArrowRight')))-Number(!!(touch.left||keys.has('KeyA')||keys.has('ArrowLeft')));
      const z=Number(!!(touch.back||keys.has('KeyS')||keys.has('ArrowDown')))-Number(!!(touch.forward||keys.has('KeyW')||keys.has('ArrowUp')));
      if(x||z){v.set(x,0,z).normalize().applyAxisAngle(T.Object3D.DEFAULT_UP,yaw);camera.position.x=clamp(camera.position.x+v.x*dt*2.9,-7.55,7.55);camera.position.z=clamp(camera.position.z+v.z*dt*2.9,-6.57,6.57);}
    }
    if(selected){const p=map.get(selected).position;ring.position.x=p.x;ring.position.z=p.z;}
    renderer.render(scene,camera);
  }
  goTo(zones[0].id);loop();
  return {goTo,setMode,setLayout,select,setEditor,setEditable:setEditor,setControls(controls){touch=controls||{};},dispose(){disposed=true;cancelAnimationFrame(raf);for(const[t,k,f] of binds)t.removeEventListener(k,f);scene.traverse(o=>{if(o!==mirror){o.geometry?.dispose();o.material?.dispose();}});mirror.geometry.dispose();mirror.dispose();tex.dispose();renderer.dispose();}};
}
