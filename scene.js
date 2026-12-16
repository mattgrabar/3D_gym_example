import * as T from './vendor/three.module.min.js';
import {Reflector} from './vendor/Reflector.js';
export const zones=[
{id:'entrance',name:'Вход',position:[-7,1.7,7.8],target:[0,1.5,-4]},
{id:'cardio',name:'Кардио',position:[-6,1.7,-2],target:[-9,1.35,-7]},
{id:'strength',name:'Силовая',position:[1,1.7,5],target:[2,1.35,-5]},
{id:'functional',name:'Функциональная',position:[9,1.7,5],target:[9,1.35,-5]}];
const item=(id,name,x,z,rotation=0)=>({id,name,x,z,rotation});
export const equipment=[
...Array.from({length:5},(_,i)=>item('treadmill-'+i,'Беговая дорожка '+(i+1),-10.2+i*1.52,-6.2)),
...Array.from({length:3},(_,i)=>item('bike-'+i,'Велотренажёр '+(i+1),-10+i*1.65,-2.5)),
...Array.from({length:3},(_,i)=>item('rack-'+i,'Силовая рама '+(i+1),-2+i*3,-6.3)),
...Array.from({length:3},(_,i)=>item('bench-'+i,'Скамья '+(i+1),-2+i*3,-1.7)),
item('dumbbells','Стойка с гантелями',1,5,Math.PI/2),item('rig','Функциональная рама',9,-5),item('boxes','Плиобоксы',10,3),item('balls','Медболы',7.4,1.4)];
export function createScene(canvas, {onSelect=()=>{},onChange=()=>{},onModeChange=()=>{}}={}){
const r=new T.WebGLRenderer({canvas,antialias:true});r.setPixelRatio(Math.min(devicePixelRatio,1.75));r.shadowMap.enabled=true;r.shadowMap.type=T.PCFSoftShadowMap;r.toneMapping=T.ACESFilmicToneMapping;r.toneMappingExposure=1.1;
const s=new T.Scene();s.background=new T.Color('#161a20');s.fog=new T.Fog('#161a20',32,80);
const cam=new T.PerspectiveCamera(54,1,.05,110);
const M=(color,roughness=.7,metalness=0)=>new T.MeshStandardMaterial({color,roughness,metalness});
const black=M('#16191d'),metal=M('#535960',.42,.55),steel=M('#bdc6c8',.22,.78),orange=M('#ea612a',.51),wood=M('#a9764e'),pad=M('#22252a'),screen=M('#49b9cf'),wall=M('#3c4148'),white=M('#deded2'),turf=M('#304d44');
const emit=new T.MeshBasicMaterial({color:'#fff1d2'});
function mesh(geo,m,x,y,z,p=s){const o=new T.Mesh(geo,m);o.position.set(x,y,z);o.castShadow=true;o.receiveShadow=true;p.add(o);return o;}
const b=(x,y,z,a,h,c,m,p)=>mesh(new T.BoxGeometry(a,h,c),m,x,y,z,p);
function cylinder(x,y,z,a,h,m,p,axis){const o=mesh(new T.CylinderGeometry(a,a,h,16),m,x,y,z,p);if(axis==='x')o.rotation.z=Math.PI/2;if(axis==='z')o.rotation.x=Math.PI/2;return o;}
function lettering(msg,w,x,y,z,color='#eeeae0'){const c=document.createElement('canvas');c.width=1024;c.height=192;const h=c.getContext('2d');h.font='800 95px sans-serif';h.textBaseline='middle';h.fillStyle=color;h.fillText(msg,10,96);const map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace;return mesh(new T.PlaneGeometry(w,w*.1875),new T.MeshBasicMaterial({map,transparent:true,depthWrite:false,side:T.DoubleSide}),x,y,z);}
const c=document.createElement('canvas');c.width=c.height=128;const ctx=c.getContext('2d');ctx.fillStyle='#414345';ctx.fillRect(0,0,128,128);let seed=523;const rnd=()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/4294967296;
for(let i=0;i<3200;i++){ctx.fillStyle=rnd()>.5?'#4c4e51':'#2b2d2e';ctx.fillRect(rnd()*128,rnd()*128,1,1);}
ctx.strokeStyle='#282a2b';ctx.strokeRect(.5,.5,127,127);
const tex=new T.CanvasTexture(c);tex.colorSpace=T.SRGBColorSpace;tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.repeat.set(24,18);tex.anisotropy=r.capabilities.getMaxAnisotropy();
b(0,-.17,0,24,.34,18,new T.MeshStandardMaterial({map:tex,roughness:.99}));
b(0,2.4,-9,24,4.8,.22,wall);b(-12,2.4,0,.24,4.8,18,wall);b(12,2.4,0,.24,4.8,18,wall);
const front=b(0,2.4,9,24,4.8,.14,wall);
const high=new T.Group();s.add(high);
for(let z=-7.6;z<9;z+=3.8){b(0,4.59,z,23.9,.26,.24,black,high);for(let x=-8;x<=8;x+=4)b(x,4.45,z+.3,2.85,.055,.12,emit,high);}
const glass=M('#6b7981',.19,.7);const fake=M('#919ba0',.3,.4);
for(let x=-11.2;x<=11.2;x+=1.6){b(x,1.86,-8.86,1.51,2.24,.037,glass);b(x,3,-8.82,1.53,.036,.038,steel);b(x+.08,2.43,-8.828,1.28,.027,.008,fake).rotation.z=-.09;}
const mirror=new Reflector(new T.PlaneGeometry(4.7,2.2),{textureWidth:448,textureHeight:224,color:0x9ca5af,multisample:0});
mirror.position.set(-.8,1.86,-8.812);s.add(mirror);
lettering('01  /  CARDIO',7,-8.25,3.64,-8.81);
lettering('02  /  STRENGTH',7,-.15,3.64,-8.81);
lettering('03  /  FUNCTIONAL',7,7.8,3.64,-8.81);
b(8.7,.014,.87,5.75,.026,14.4,turf);
for(let z=-5.5;z<=7.5;z+=1.3)b(8.7,.031,z,5.45,.013,.024,white);
for(const x of [6.02,11.38])b(x,.031,.87,.035,.01,14.2,white);
for(const x of [-4.6,5.65])b(x,.011,0,.04,.018,17.4,orange);
for(const x of [-11.9,11.9])b(x,.19,0,.09,.38,17.7,black);
b(-7,.55,7.25,4,1.1,.8,wood);b(-7,1.12,7.25,4.15,.095,.95,black);b(-7,.16,6.83,3.7,.045,.02,emit);
lettering('ORBITA GYM',4.65,-7,.6,6.8,'#ffb37b').rotation.y=Math.PI;
for(let i=0;i<18;i++)b(-8.9+i*.224,.57,6.83,.1,1.02,.04,black);
const leaf=M('#4a6b55');
for(const [x,z] of [[-11,5.8],[11,7.8],[-11,-7.8]]){cylinder(x,.25,z,.31,.52,black);for(let j=0;j<12;j++){const a=j*2.39;const o=mesh(new T.SphereGeometry(.12,7,5),leaf,x+Math.cos(a)*.27,.61+rnd()*.65,z+Math.sin(a)*.27);o.scale.set(.85,2.8,.53);o.rotation.set(Math.sin(a)*.65,0,Math.cos(a)*.65);}}
for(let i=0;i<3;i++){b(-11.83,2.75,6-i*2.5,.04,1.35,1.7,black);lettering(['ORBITA','GYM','TRAINING'][i],2.65,-11.80,2.77,5.7-i*2.5,'#ef7a40').rotation.y=Math.PI/2;}
const map={},objects=[];
for(const e of equipment){
const g=new T.Group();g.userData.id=e.id;s.add(g);objects.push(g);map[e.id]=g;
const B=(x,y,z,a,h,c,m)=>b(x,y,z,a,h,c,m,g),C=(x,y,z,a,h,m,axis)=>cylinder(x,y,z,a,h,m,g,axis);
if(e.id.startsWith('treadmill')){
B(0,.15,0,.9,.24,1.98,metal);B(0,.28,.05,.67,.055,1.66,black);B(0,.28,-.85,.86,.16,.32,black);
for(const x of [-.38,.38]){B(x,.67,-.73,.062,.77,.07,metal).rotation.x=.12;B(x,1.08,-.47,.067,.07,.63,pad);B(x,.28,.05,.055,.056,1.66,orange);}
B(0,1.2,-.77,.67,.097,.34,black).rotation.x=-.28;B(0,1.25,-.77,.34,.023,.20,screen).rotation.x=-.28;
}else if(e.id.startsWith('bike')){
for(const z of [-.6,.6])B(0,.08,z,.64,.12,.08,metal);
B(0,.16,0,.11,.13,1.2,orange);C(0,.38,-.24,.32,.19,metal,'x');C(0,.38,-.24,.22,.21,black,'x');
B(0,.57,.34,.1,.79,.09,metal).rotation.x=-.24;B(0,.99,.29,.26,.09,.30,pad);B(0,.71,-.51,.1,.88,.08,metal).rotation.x=.19;B(0,1.17,-.45,.49,.055,.06,pad);B(0,1.22,-.49,.18,.05,.12,screen);
}else if(e.id.startsWith('rack')||e.id==='rig'){
const big=e.id==='rig',u=big?1.98:.88,v=big?1.05:.68;
for(const x of [-u,u])for(const z of [-v,v]){B(x,1.3,z,.092,2.6,.095,orange);B(x,.045,z,.25,.09,.26,metal);for(let i=0;i<10;i++)B(x,1+i*.13,z+.051,.039,.037,.005,black);}
for(const x of [-u,u])B(x,2.52,0,.1,.10,v*2,metal);for(const z of [-v,v])B(0,2.52,z,u*2,.1,.09,metal);
if(big){for(let x=-1.8;x<=1.81;x+=.29)C(x,2.53,0,.025,v*2,steel,'z');}else{C(0,1.27,.55,.027,2.39,steel,'x');for(const sign of [-1,1]){C(sign*.99,1.27,.55,.26,.09,black,'x');C(sign*1.07,1.27,.55,.19,.09,metal,'x');}B(0,.025,0,2.06,.05,2.35,wood);}
}else if(e.id.startsWith('bench')){B(0,.22,0,.094,.1,1.24,orange);for(const z of [-.5,.5]){B(0,.19,z,.09,.37,.09,metal);B(0,.05,z,.61,.09,.11,metal);}B(0,.47,.06,.37,.11,1.02,pad);B(0,.47,-.60,.37,.11,.25,pad);
}else if(e.id==='dumbbells'){for(const x of [-1.4,1.4])B(x,.48,0,.1,.93,.62,metal);for(const y of [.5,.8]){B(0,y,-.13,3,.07,.48,black);for(let x=-1.33;x<=1.33;x+=.29){C(x,y+.13,-.1,.036,.24,steel,'z');for(const z of [-.23,.035])C(x,y+.13,z,.096+x*.018,.062,pad,'z');}}}
else if(e.id==='boxes'){B(0,.28,0,.82,.56,.64,wood);B(.10,.75,.03,.62,.38,.55,wood);B(.09,.75,.311,.24,.065,.012,black);B(0,.28,.33,.31,.069,.014,black);}
else for(let i=0;i<5;i++)mesh(new T.SphereGeometry(.21,16,12),i%2?orange:pad,(i%3)*.43,.22+Math.floor(i/3)*.32,Math.floor(i/3)*.17,g);
g.position.set(e.x,0,e.z);g.rotation.y=e.rotation;
}
s.add(new T.HemisphereLight('#cfdef1','#575153',2.45));
const key=new T.DirectionalLight('#fff0d6',2.45);key.position.set(-5,12,6);key.castShadow=true;Object.assign(key.shadow.camera,{left:-14,right:14,top:11,bottom:-11,near:.5,far:34});key.shadow.mapSize.set(2048,2048);key.shadow.normalBias=.035;s.add(key);
const fill=new T.DirectionalLight('#8bbcff',.9);fill.position.set(-9,6,-6);s.add(fill);
let mode='tour',editor=false,yaw=0,pitch=0,frame,selected=null,gesture=null,touch={},disposed=false;const keys=new Set();
const ray=new T.Raycaster(),ndc=new T.Vector2(),plane=new T.Plane(new T.Vector3(0,1,0),0),pos=new T.Vector3(),v=new T.Vector3(),clock=new T.Clock();
const ring=mesh(new T.RingGeometry(.68,.75,40),new T.MeshBasicMaterial({color:'#ff9c5e',side:T.DoubleSide,depthTest:false}),0,.06,0);ring.rotation.x=-Math.PI/2;ring.castShadow=false;ring.visible=false;ring.renderOrder=10;
const clamp=T.MathUtils.clamp;
function select(id){selected=map[id]?id:null;ring.visible=editor&&selected!==null;return selected;}
function setLayout(layout={}){for(const e of equipment){const q=layout[e.id]||e;map[e.id].position.set(Number.isFinite(q.x)?q.x:e.x,0,Number.isFinite(q.z)?q.z:e.z);map[e.id].rotation.y=Number.isFinite(q.rotation)?q.rotation:e.rotation;}}
function orientation(){cam.rotation.set(pitch,yaw,0,'YXZ');}
function goTo(id){const previous=mode;const z=zones.find(z=>z.id===id)||zones[0];mode='tour';high.visible=front.visible=true;cam.position.fromArray(z.position);cam.lookAt(...z.target);const e=new T.Euler().setFromQuaternion(cam.quaternion,'YXZ');yaw=e.y;pitch=e.x;if(previous!==mode)onModeChange(mode);}
function fitOverview(){const scale=Math.max(1,.97/cam.aspect);cam.position.set(0,28*scale,21*scale);cam.lookAt(0,0,0);}
function setMode(m){if(m==='overview'){const previous=mode;mode=m;high.visible=front.visible=false;fitOverview();if(previous!==mode)onModeChange(mode);}else if(mode!=='tour')goTo('entrance');}
function setEditor(flag){editor=!!flag;if(editor)setMode('overview');if(!editor)select(null);}
function hit(e){const a=canvas.getBoundingClientRect();ndc.set((e.clientX-a.left)/a.width*2-1,-((e.clientY-a.top)/a.height)*2+1);ray.setFromCamera(ndc,cam);}
function down(e){if(e.button!==0)return;const g={x:e.clientX,y:e.clientY,lastX:e.clientX,lastY:e.clientY,id:e.pointerId,dragged:false};gesture=g;canvas.setPointerCapture?.(e.pointerId);if(editor&&mode==='overview'){hit(e);const hits=ray.intersectObjects(objects,true);let o=hits[0]?.object;while(o&&!o.userData.id)o=o.parent;const id=select(o?.userData.id);onSelect(id);if(id&&ray.ray.intersectPlane(plane,pos)){const p=map[id].position;g.offset=[p.x-pos.x,p.z-pos.z];}}}
function move(e){const g=gesture;if(!g||g.id!==e.pointerId)return;const dx=e.clientX-g.lastX,dy=e.clientY-g.lastY;g.lastX=e.clientX;g.lastY=e.clientY;if(Math.hypot(e.clientX-g.x,e.clientY-g.y)>4)g.dragged=true;if(mode==='tour'){yaw-=dx*.004;pitch=clamp(pitch-dy*.004,-1.28,1.28);orientation();}else if(editor&&selected&&g.offset&&g.dragged){hit(e);if(ray.ray.intersectPlane(plane,pos)){const p=map[selected].position;p.x=clamp(Math.round((pos.x+g.offset[0])*20)/20,-10.65,10.65);p.z=clamp(Math.round((pos.z+g.offset[1])*20)/20,-7.6,7.6);}}}
function up(e){const g=gesture;if(!g||g.id!==e.pointerId)return;gesture=null;if(e.type==='pointercancel')return;if(editor&&selected&&g.offset&&g.dragged){const o=map[selected];onChange(selected,{x:o.position.x,z:o.position.z,rotation:o.rotation.y});}if(mode==='overview'&&!editor&&!g.dragged){hit(e);if(ray.ray.intersectPlane(plane,pos)&&Math.abs(pos.x)<12&&Math.abs(pos.z)<9){goTo('entrance');cam.position.set(clamp(pos.x,-11.5,11.5),1.7,clamp(pos.z,-8.5,8.5));}}}
function kd(e){if(/input|button|select|textarea/i.test(e.target?.tagName||'')||e.target?.isContentEditable)return;if(mode==='tour'&&['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)){e.preventDefault();keys.add(e.code);}}
function ku(e){keys.delete(e.code);}function blur(){keys.clear();touch={};gesture=null;}
canvas.style.touchAction='none';const handlers=[[canvas,'pointerdown',down],[canvas,'pointermove',move],[canvas,'pointerup',up],[canvas,'pointercancel',up],[window,'keydown',kd],[window,'keyup',ku],[window,'blur',blur]];handlers.forEach(([o,k,f])=>o.addEventListener(k,f));
function loop(){if(disposed)return;frame=requestAnimationFrame(loop);const dt=Math.min(.05,clock.getDelta()),w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;if(cam.aspect!==w/h||r.domElement.width!==Math.floor(w*r.getPixelRatio())){cam.aspect=w/h;cam.updateProjectionMatrix();r.setSize(w,h,false);if(mode==='overview')fitOverview();}
if(mode==='tour'){const z=+(touch.back||keys.has('KeyS')||keys.has('ArrowDown'))-(+(touch.forward||keys.has('KeyW')||keys.has('ArrowUp')));const x=+(touch.right||keys.has('KeyD')||keys.has('ArrowRight'))-(+(touch.left||keys.has('KeyA')||keys.has('ArrowLeft')));if(x||z){v.set(x,0,z).normalize().applyAxisAngle(T.Object3D.DEFAULT_UP,yaw);cam.position.x=clamp(cam.position.x+v.x*dt*3,-11.55,11.55);cam.position.z=clamp(cam.position.z+v.z*dt*3,-8.55,8.55);}}
if(selected){ring.position.x=map[selected].position.x;ring.position.z=map[selected].position.z;}
r.render(s,cam);}
goTo('entrance');loop();
return {goTo,setMode,setLayout,setEditor,setEditable:setEditor,select,setControls(v){touch=v||{};},dispose(){disposed=true;cancelAnimationFrame(frame);handlers.forEach(([o,k,f])=>o.removeEventListener(k,f));s.traverse(o=>{o.geometry?.dispose();o.material?.map?.dispose();o.material?.dispose();});mirror.dispose();r.dispose();}};
}
