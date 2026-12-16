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
  ...[-3.4,.15,3.8].map((x,i)=>entry('machine-'+i,['Верхняя тяга','Горизонтальная тяга','Рычажный жим'][i],x,2.1,Math.PI)),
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
    const L=(a,b,r,m)=>line(a,b,r,m,g);
    const beam=(a,b,w,d,m)=>{
      const start=new T.Vector3().fromArray(a),delta=new T.Vector3().fromArray(b).sub(start);
      const mid=start.addScaledVector(delta,.5);
      const o=B(mid.x,mid.y,mid.z,w,delta.length(),d,m);
      o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize());return o;
    };
    const bolt=(x,y,z,axis='z')=>C(x,y,z,.017,.027,chrome,axis);
    const index=Number(e.id.split('-').at(-1));
    if(e.id.startsWith('rack')){
      const frame=index===2?metal:red;
      for(const x of [-.78,.78])for(const z of [-.59,.59]){
        B(x,1.15,z,.10,2.30,.10,frame);
        B(x,.035,z,.26,.07,.29,black);
        for(const q of [-1,1])bolt(x+q*.087,.077,z,'y');
        for(let y=.63;y<2.1;y+=.105)B(x,y,z+.055,.032,.031,.007,black);
      }
      for(const x of [-.78,.78]){
        B(x,2.26,0,.10,.11,1.28,metal);
        B(x,.13,0,.11,.14,1.30,frame);
        B(x,.79,0,.098,.105,1.24,metal);
        B(x,.89,.53,.157,.29,.12,black);
        B(x,1.25,.56,.14,.21,.195,black);
        bolt(x,1.25,.664);
        L([x,1.98,-.53],[x,2.25,-.28],.036,frame);
        C(x,.69,-.76,.020,.31,chrome,'z');
        C(x,.69,-.73,.145,.072,index%2?red:metal,'z');
      }
      for(const z of [-.6,.6])B(0,2.26,z,1.63,.085,.085,metal);
      C(0,2.16,.63,.025,1.63,chrome,'x');
      for(const x of [-.49,.49])C(x,2.16,.63,.030,.26,rubber,'x');
      C(0,1.25,.63,.022,2.12,chrome,'x');
      for(const q of [-1,1]){
        C(q*.45,1.25,.63,.024,.20,metal,'x');
        C(q*.95,1.25,.63,.222,.063,red,'x');
        C(q*1.01,1.25,.63,.16,.056,index%2?red:metal,'x');
        C(q*1.062,1.25,.63,.042,.024,chrome,'x');
      }
    }else if(e.id.startsWith('bench')){
      const tilt=[.14,.42,.25,.085][index];
      B(0,.15,0,.13,.12,1.1,red);
      for(const z of [-.47,.47]){
        B(0,.21,z,.10,.39,.09,red);B(0,.045,z,.61,.09,.11,metal);
        for(const x of [-.28,.28])B(x,.045,z,.10,.091,.13,rubber);
      }
      const hinge=[0,.47,.29], backCenter=[0,hinge[1]+Math.sin(tilt)*.44,hinge[2]-Math.cos(tilt)*.44];
      const back=B(...backCenter,.33,.109,.91,rubber);back.rotation.x=tilt;
      const trim=B(backCenter[0],backCenter[1]-.056,backCenter[2],.339,.013,.915,red);trim.rotation.x=tilt;
      B(0,.442,.453,.305,.080,.25,rubber); B(0,.400,.453,.31,.012,.255,red);
      C(0,.42,.30,.038,.16,chrome,'x'); bolt(.093,.42,.30,'x');
      L([0,.17,-.28],[0,backCenter[1]-.072,backCenter[2]],.036,red);
      for(let j=0;j<4;j++)B(0,.223,-.32+j*.065,.098,.022,.035,metal);
      for(const x of [-.25,.25])C(x,.087,-.53,.056,.055,black,'x');
    }else if(e.id==='machine-2'){
      // Plate-loaded incline press from the same-branch close-up: twin red levers
      // on a black splayed frame, independent loading pegs and low seat.
      for(const x of [-.54,.54]){
        B(x,.079,0,.123,.14,1.58,black);
        for(const z of [-.70,.70])B(x,.043,z,.19,.085,.20,rubber);
        beam([x,.11,.58],[x,1.62,-.54],.116,.104,black);
        beam([x,.10,-.62],[x,1.63,-.50],.088,.103,metal);
        beam([x,.48,-.02],[x,1.14,-.50],.074,.095,black);
        const q=Math.sign(x);
        C(x,1.62,-.51,.092,.116,metal,'x');bolt(x+q*.067,1.62,-.51,'x');
        beam([x,1.04,.60],[x,2.05,-.66],.106,.151,red);
        C(x+q*.136,1.50,.02,.032,.271,chrome,'x');
        C(x+q*.229,1.50,.02,.176,.065,black,'x');
        C(x+q*.270,1.50,.02,.145,.019,red,'x');
        C(x+q*.288,1.50,.02,.044,.024,chrome,'x');
        L([x,1.065,.60],[x*.75,1.07,.70],.024,metal);
        C(x*.68,1.07,.70,.028,.155,rubber,'x');
        for(const [y,z,r] of [[.38,-.54,.19],[.77,-.50,.146]]){
          C(x+q*.14,y,z,.027,.265,chrome,'x');
          C(x+q*.218,y,z,r,.067,black,'x');
          C(x+q*.259,y,z,r*.89,.016,red,'x');
          C(x+q*.274,y,z,.039,.022,chrome,'x');
          for(let k=0;k<3;k++){
            const angle=k*2*Math.PI/3;
            const face=B(x+q*.270,y+Math.cos(angle)*r*.60,z+Math.sin(angle)*r*.60,.008,r*.26,r*.49,black);
            face.rotation.x=angle;
          }
        }
        bolt(x+q*.067,.14,.56,'x');
      }
      B(0,.098,.56,1.16,.11,.12,black); B(0,.099,-.67,1.16,.12,.12,black);
      beam([0,.15,.57],[0,.49,.38],.101,.125,metal);
      beam([0,.43,.42],[0,1.51,-.08],.12,.13,black);
      B(0,.481,.443,.39,.100,.31,rubber).rotation.x=.12;
      B(0,1.00,.181,.416,.75,.112,rubber).rotation.x=-.43;
      B(0,1.437,-.012,.343,.215,.102,rubber).rotation.x=-.43;
      C(.185,.39,.445,.023,.103,chrome,'x');
    }else if(e.id.startsWith('machine')){
      const arm=index===1?'row':'pulldown';
      const height=arm==='pulldown'?2.29:2.08;
      for(const x of [-.53,.53]){
        B(x,.08,0,.13,.15,1.6,red);
        B(x,.07,.76,.147,.10,.16,rubber);
        B(x,.07,-.76,.147,.10,.16,rubber);
        B(x,height/2,-.57,.084,height,.084,red);
        L([x,.11,.54],[x,.75,-.53],.040,red);
      }
      B(0,height-.035,-.57,1.1,.10,.14,red);
      B(0,.28,-.73,.82,.39,.055,black);
      B(0,1.52,-.72,.8,.42,.046,metal);
      B(0,1.61,-.684,.35,.17,.011,black);
      for(let i=0;i<5;i++)B(-.126+i*.063,1.61,-.676,.024,.087,.006,chrome);
      for(let i=0;i<12;i++){
        const y=.18+i*.052;
        B(0,y,-.55,.47,.043,.225,black);
        B(-.154,y,-.435,.062,.015,.007,i%3===0?red:metal);
      }
      C(.14,.43,-.386,.029,.052,red,'z');
      for(const x of [-.244,.244])C(x,height*.49,-.55,.012,height*.80,chrome);
      function pulley(x,y,z){
        C(x,y,z,.077,.038,black,'x'); C(x,y,z,.058,.042,metal,'x');
        bolt(x-.033,y,z,'x');bolt(x+.033,y,z,'x');
      }
      pulley(0,height-.16,-.54);L([0,.825,-.523],[0,height-.13,-.523],.009,metal);
      if(arm==='pulldown'){
        B(0,height-.055,-.01,.095,.105,1.08,red);
        pulley(0,height-.14,.51);
        L([0,height-.094,-.54],[0,height-.072,.51],.009,black);
        L([0,height-.072,.51],[0,1.77,.51],.009,metal);
        C(0,1.755,.51,.027,.039,chrome); C(0,1.70,.51,.018,.77,chrome,'x');
        for(const x of [-.38,.38]){
          L([x,1.70,.51],[x*1.18,1.63,.51],.021,metal);
          C(x*1.17,1.631,.51,.027,.14,rubber,'x').rotation.z=Math.PI/2+Math.sign(x)*.66;
        }
        C(0,.70,.38,.085,.48,rubber,'x'); B(0,.46,.54,.39,.093,.37,rubber);
      }else if(arm==='row'){
        B(0,.43,.48,.41,.13,.36,rubber);
        B(0,.73,.01,.28,.35,.083,rubber).rotation.x=.20;
        pulley(0,.33,-.40);
        L([0,.34,-.48],[0,.34,.36],.010,chrome);
        const handle=mesh(new T.TorusGeometry(.090,.017,6,14),chrome,0,.40,.39,g);handle.rotation.x=Math.PI/2;
        for(const x of [-.23,.23]){
          B(x,.37,.11,.14,.31,.09,metal).rotation.x=-.50;
          for(let j=0;j<4;j++)B(x,.28+j*.041,.188-j*.021,.119,.012,.008,black);
        }
      }
      for(const x of [-.52,.52])bolt(x,.16,-.57,'y');
    }else if(e.id==='dumbbells'){
      for(const u of [-1.4,1.4]){
        beam([u,.07,.28],[u,.84,-.09],.103,.14,black); B(u,.06,0,.18,.11,.60,black);
      }
      for(const [tier,y] of [.42,.74].entries()){
        B(0,y,0,2.9,.062,.44,metal);B(0,y+.021,.213,2.9,.065,.044,black);
        for(let j=0;j<10;j++){
          const x=-1.24+j*.271,r=.060+j*.0037+(tier===0?.025:0);
          C(x,y+.10,0,.022,.27,chrome,'z');
          for(const z of [-.107,.107]){
            C(x,y+.10,z,r,.091,black,'z');
            C(x,y+.10,z+Math.sign(z)*.047,r*.84,.007,metal,'z');
            const face=mesh(new T.TorusGeometry(r*.66,.0035,4,14),red,x,y+.10,z+Math.sign(z)*.052,g);
            face.castShadow=false;
          }
        }
      }
    }else{
      B(0,.45,0,.092,.90,.09,red);B(0,.052,0,.72,.10,.6,metal);
      for(const y of [.22,.48,.73]){
        C(0,y,0,.027,.60,chrome,'x');
        for(const q of [-1,1]){
          C(q*.22,y,0,.13+(1-y)*.06,.08,y===.48?red:black,'x');
          C(q*.264,y,0,.049,.015,metal,'x'); C(q*.292,y,0,.033,.02,chrome,'x');
        }
      }
    }
    // Merge static detail meshes per material without changing the draggable group.
    // These primitive geometries all share the same position/normal/UV attributes.
    const materialParts=new Map();
    for(const child of [...g.children]){
      child.updateMatrix();
      const p=child.geometry.index?child.geometry.toNonIndexed():child.geometry.clone();
      p.applyMatrix4(child.matrix);
      if(!materialParts.has(child.material))materialParts.set(child.material,[]);
      materialParts.get(child.material).push(p);
      child.geometry.dispose();g.remove(child);
    }
    for(const [material,parts] of materialParts){
      const combined=new T.BufferGeometry();
      for(const key of ['position','normal','uv']){
        const itemSize=parts[0].attributes[key].itemSize;
        const values=new Float32Array(parts.reduce((n,p)=>n+p.attributes[key].array.length,0));
        let offset=0;
        for(const part of parts){const data=part.attributes[key].array;values.set(data,offset);offset+=data.length;}
        combined.setAttribute(key,new T.BufferAttribute(values,itemSize));
      }
      combined.computeBoundingSphere();for(const part of parts)part.dispose();
      mesh(combined,material,0,0,0,g);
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
