import * as T from './vendor/three.module.min.js';
import { loadHall } from './hall.js';
import { spawn, fits, walkable, footprint } from './layout.js';

const equipmentUrl=new URL('./assets/equipment.json',import.meta.url);
equipmentUrl.search=new URL(import.meta.url).search;
const response=await fetch(equipmentUrl);
if(!response.ok)throw new Error('Не удалось получить расстановку');
const data=await response.json();
const names=['Жим ногами','Скамья 1','Скамья 2','Скамья 3','Кроссовер','Верхняя тяга',
  'Гантели у зеркала','Медболы слева','Медболы справа','Силовая рама 1','Силовая рама 2',
  'Гантели у дальней стены','Жим от груди','Беговая дорожка 1','Беговая дорожка 2',
  'Беговая дорожка 3','Беговая дорожка 4'];
export const equipment=data.equipment.map((item,i)=>({...item,...item.web,name:names[i]}));
export const zones=[
  ['strength','Общий вид',1],['freeweights','У входа справа',4],['machines','Центральный проход',7],
  ['cardio','У окон',3],['racks','У дальней стены',11],['turf','Вдоль зеркала',12]
].map(([id,name,n])=>({id,name,view:data.cameras[n-1]}));

// Справочная информация по типам оборудования, а не по порядку моделей.
const machineInfo=[
  [/^45 degree leg press$/, 'Жим ногами', 'Квадрицепсы, ягодицы', 'Силовая тренировка ног', 'Любой'],
  [/^Adjustable dumbbell bench /, 'Регулируемая скамья', 'Грудь, плечи, трицепсы', 'Упражнения с гантелями', 'Любой'],
  [/^Dual pulley cable crossover$/, 'Кроссовер', 'Грудь, спина, руки', 'Упражнения на блоках', 'Любой'],
  [/^Lat pulldown$/, 'Верхняя тяга', 'Широчайшие мышцы спины, бицепсы', 'Укрепление спины', 'Любой'],
  [/dumbbell rack/i, 'Стойка с гантелями', 'Руки, плечи, грудь, спина, ноги', 'Тренировка со свободными весами', 'Любой'],
  [/^Medicine ball storage /, 'Медболы', 'Мышцы корпуса, плечи, ноги', 'Функциональная тренировка', 'Любой'],
  [/^Power squat rack /, 'Силовая рама', 'Ноги, ягодицы, мышцы корпуса', 'Приседания и упражнения со штангой', 'С опытом или тренером'],
  [/^Seated chest press$/, 'Жим от груди', 'Грудные мышцы, трицепсы, передние дельты', 'Силовая тренировка груди', 'Любой'],
  [/^Treadmill /, 'Беговая дорожка', 'Мышцы ног, ягодицы', 'Кардио и выносливость', 'Любой']
];
export function getEquipmentInfo(id){
  const match=machineInfo.find(([pattern])=>pattern.test(id));
  if(!match)return null;
  const [,name,muscles,purpose,level]=match;
  return {name,muscles,purpose,level};
}

// Одна HTML-карточка поверх канваса: без новых 3D-текстур,
// перехвата касаний, запросов к серверу или изменений расстановки.
function createEquipmentCard(canvas,room,eye){
  const panel=canvas.parentElement,card=document.createElement('div');
  card.className='equipment-card';
  card.setAttribute('aria-hidden','true');
  card.innerHTML='<div class="equipment-card-kicker">ТРЕНАЖЁР</div><strong class="equipment-card-title"></strong><dl><div><dt>Мышцы</dt><dd></dd></div><div><dt>Назначение</dt><dd></dd></div><div><dt>Уровень</dt><dd></dd></div></dl>';
  panel.append(card);
  const title=card.querySelector('strong'),values=card.querySelectorAll('dd');
  const focus=new T.Vector3(),projected=new T.Vector3(),anchor=new T.Vector3(),anchorScreen=new T.Vector3(),forward=new T.Vector3();
  const items=[...room].map(([id,o])=>({id,o,info:getEquipmentInfo(id)})).filter(a=>a.info);
  let active=null,activePoint=null;
  function hide(){
    active=null;activePoint=null;card.classList.remove('visible');card.setAttribute('aria-hidden','true');
  }
  function update(enabled){
    if(!enabled||!canvas.clientWidth||!canvas.clientHeight){hide();return;}
    eye.updateMatrixWorld();
    eye.getWorldDirection(forward);
    let best=null,bestPoint=null,bestScore=Infinity;
    for(const item of items){
      const {o,id}=item,{box:b}=o;
      const dx=eye.position.x-b.x,dz=eye.position.z-b.z;
      const u=b.c*dx-b.s*dz,v=b.s*dx+b.c*dz;
      const distance=Math.hypot(Math.max(0,Math.abs(u)-b.w),Math.max(0,Math.abs(v)-b.d));
      if(distance>(active===id?2.15:1.9))continue;
      // У каждого объекта есть постоянная точка над верхней гранью.
      // У очень длинной стойки несколько неподвижных точек вдоль неё.
      const us=b.w>2?[-.78,-.39,0,.39,.78].map(t=>t*b.w):[0];
      const vs=b.d>2?[-.78,-.39,0,.39,.78].map(t=>t*b.d):[0];
      const top=o.item.bbox_local_m[1][2];
      for(const lu of us)for(const lv of vs){
        const pointId=id+':'+lu+':'+lv;
        const x=b.x+b.c*lu+b.s*lv,z=b.z-b.s*lu+b.c*lv;
        const y=top+.18;
        focus.set(x,Math.min(eye.position.y,top*.75),z);
        if(projected.copy(focus).sub(eye.position).dot(forward)<=0)continue;
        projected.copy(focus).project(eye);
        anchorScreen.set(x,y,z).project(eye);
        const inView=Math.abs(projected.x)<=.92&&Math.abs(projected.y)<=1.05;
        const labelInView=Math.abs(anchorScreen.x)<=1.1&&Math.abs(anchorScreen.y)<=1.1&&Math.abs(anchorScreen.z)<1;
        if(!inView&&!labelInView)continue;
        const score=distance+Math.hypot(eye.position.x-x,eye.position.z-z)*.12+
          Math.abs(projected.x)*.35+(activePoint===pointId?-.25:0);
        if(score<bestScore){bestScore=score;best=item;bestPoint=pointId;anchor.set(x,y,z);}
      }
    }
    if(!best){hide();return;}
    if(active!==best.id){
      active=best.id;title.textContent=best.info.name;
      [values[0].textContent,values[1].textContent,values[2].textContent]=[best.info.muscles,best.info.purpose,best.info.level];
      card.dataset.equipmentId=active;
    }
    activePoint=bestPoint;
    // Проецируем неизменную пространственную точку. Нижний центр
    // карточки точно совпадает с ней, без сдвигов к краям экрана.
    anchor.project(eye);
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(anchor.z<=-1||anchor.z>=1){hide();return;}
    const x=(anchor.x+1)*w/2,y=(1-anchor.y)*h/2;
    card.style.transform='translate3d('+x+'px,'+y+'px,0) translate(-50%,-100%)';
    card.classList.add('visible');card.setAttribute('aria-hidden','false');
  }
  return {update,hide,dispose(){card.remove();}};
}

export async function createScene(canvas,{onChange,onSelect,onModeChange,onPause,modelBytes,onHint,onFirstFrame,prepareTour=true}){
  const hall=await loadHall(canvas,equipment,modelBytes);
  const {scene,room,renderer}=hall;
  const eye=new T.PerspectiveCamera(67,1,.065,80);
  const plan=new T.OrthographicCamera(-1,1,1,-1,.1,65);
  eye.layers.enable(1);
  plan.layers.enable(1);
  const outline=new T.Box3Helper(new T.Box3(),0xcdff59);
  outline.material.depthTest=false;outline.material.transparent=true;outline.visible=false;
  outline.renderOrder=10;scene.add(outline);
  let mode='overview',edit=false,paused=false,selected=null,gesture=null,hintsEnabled=true;
  let yaw=0,pitch=0,axisX=0,axisZ=0,gain=1,dirty=true,raf;
  const infoCard=createEquipmentCard(canvas,room,eye);
  const clamp=T.MathUtils.clamp;
  const keys=new Set(),ray=new T.Raycaster(),ndc=new T.Vector2(),point=new T.Vector3();
  ray.layers.enable(1);
  const floor=new T.Plane(new T.Vector3(0,1,0),0);
  const events=new AbortController();
  function listen(el,name,fn){el.addEventListener(name,fn,{signal:events.signal});}
  function orient(){eye.rotation.set(pitch,yaw,0,'YXZ');dirty=true;}
  let mouseReady=false,lastMouseX=0,lastMouseY=0;
  function resetMouse(){mouseReady=false;}
  let previous=null;
  function stop(){
    keys.clear();axisX=axisZ=0;gesture=null;previous=null;resetMouse();
  }
  function pause(flag){
    paused=flag;stop();dirty=true;if(flag)infoCard.hide();onPause(flag);
    if(flag && document.pointerLockElement===canvas)document.exitPointerLock();
    if(!flag)canvas.focus({preventScroll:true});
  }
  function configure(m){
    stop();mode=m;infoCard.hide();hall.inside(m==='tour');dirty=true;
    if(document.pointerLockElement===canvas&&m==='overview')document.exitPointerLock();
    if(paused)pause(false);
    onModeChange(m);
  }
  function goTo(id){
    const {view} = zones.find(z=>z.id===id)||zones[0];
    const [x,y,z]=view.position_m, [u,v]=spawn(room,x,-y);
    configure('tour');eye.position.set(u,z,v);
    yaw=T.MathUtils.degToRad(view.rotation_euler_deg[2]);
    pitch=T.MathUtils.degToRad(view.rotation_euler_deg[0]-90);
    orient();canvas.focus({preventScroll:true});
  }
  function setMode(m){if(m==='overview')configure('overview');else goTo(zones[0].id);}
  function select(id){
    selected=room.has(id)?id:null;
    outline.visible=edit&&!!selected;
    if(outline.visible){
      const o=room.get(id);
      const [a,b]=o.item.bbox_local_m;
      outline.box.set(new T.Vector3(a[0],a[2],-b[1]),new T.Vector3(b[0],b[2],-a[1]));
      o.group.updateMatrix();outline.box.applyMatrix4(o.group.matrix);
    }
    dirty=true;return selected;
  }
  function setEditor(y){edit=y;select(null);if(y)setMode('overview');}
  function place(id,pose){
    const o=room.get(id);
    o.group.position.set(pose.x,0,pose.z);o.group.rotation.y=pose.rotation;
    o.box=footprint(o.item,pose);
    renderer.shadowMap.needsUpdate=dirty=true;
    if(id===selected)select(id);
  }
  function setLayout(layout){
    for(const [id,o] of room)place(id,layout[id]||o.item);
    const valid=[...room.keys()].every(id=>fits(room,id,layout[id]||room.get(id).item));
    if(!valid)for(const [id,o] of room)place(id,o.item);
    if(mode==='tour')hall.inside(true);
    if(!valid)throw new Error('В сохранённой расстановке обнаружены пересечения.');
  }
  function update(id,pose){
    if(!edit||!room.has(id)||!fits(room,id,pose))return false;
    place(id,pose);onChange(id,pose);return true;
  }
  function aim(e){
    const r=canvas.getBoundingClientRect();
    ndc.set((e.clientX-r.left)*2/r.width-1,1-(e.clientY-r.top)*2/r.height);
    ray.setFromCamera(ndc,plan);
    return ray.ray.intersectPlane(floor,point);
  }
  function lock(){
    if(!canvas.requestPointerLock||document.pointerLockElement)return;
    try{canvas.requestPointerLock()?.catch(()=>{});}catch{}
  }
  function pickEquipment(){
    const groups=[];
    for(const {group} of room.values()){
      group.updateWorldMatrix(true,true);
      groups.push(group);
    }
    for(const hit of ray.intersectObjects(groups,true)){
      let obj=hit.object;
      while(obj&&!room.has(obj.userData.equipmentId))obj=obj.parent;
      if(obj)return obj.userData.equipmentId;
    }
    // Рама или полая модель может не иметь меша над точкой внутри основания.
    let nearest=null,best=Infinity;
    for(const [id,{box:b}] of room){
      const dx=point.x-b.x,dz=point.z-b.z;
      const u=b.c*dx-b.s*dz,v=b.s*dx+b.c*dz;
      if(Math.abs(u)>b.w||Math.abs(v)>b.d)continue;
      const distance=dx*dx+dz*dz;
      if(distance<best){nearest=id;best=distance;}
    }
    return nearest;
  }
  function down(e){
    if(paused||e.button!==0||gesture)return;
    if(mode==='tour'&&e.pointerType==='mouse'){lock();return;}
    gesture={id:e.pointerId,x:e.clientX,y:e.clientY,lastX:e.clientX,lastY:e.clientY};
    canvas.setPointerCapture(e.pointerId);
    if(mode==='overview'&&edit&&aim(e)){
      const id=pickEquipment();
      if(id===null)return;
      const {position}=room.get(id).group;
      gesture.itemId=id;
      gesture.offset=[position.x-point.x,position.z-point.z];
      select(id);onSelect(id);
    }
  }
  function turn(dx,dy,scale){
    yaw-=dx*scale*gain;pitch=clamp(pitch-dy*scale*gain,-1.34,1.34);orient();
  }
  function mouseLook(e,locked){
    const dx=locked?e.movementX:e.clientX-lastMouseX;
    const dy=locked?e.movementY:e.clientY-lastMouseY;
    lastMouseX=e.clientX;lastMouseY=e.clientY;
    // Первый отсчёт задаёт начало движения, в том числе после захвата курсора.
    if(!mouseReady){mouseReady=true;return;}
    // Отбрасываем только скачок за одно событие, без сглаживания обычных движений.
    if(Math.hypot(dx,dy)<=320)turn(dx,dy,.0024);
  }
  function move(e){
    if(paused)return;
    if(mode==='tour'&&e.pointerType==='mouse'){
      if(document.pointerLockElement!==canvas)mouseLook(e,false);
      return;
    }
    if(!gesture||gesture.id!==e.pointerId)return;
    const g=gesture,dx=e.clientX-g.lastX,dy=e.clientY-g.lastY;
    g.lastX=e.clientX;g.lastY=e.clientY;
    const threshold=edit&&mode==='overview'?(e.pointerType==='touch'?6:3):5;
    if(Math.hypot(e.clientX-g.x,e.clientY-g.y)>=threshold)g.drag=true;
    if(mode==='tour')turn(dx,dy,.0055);
    else if(edit&&g.drag&&g.offset&&room.has(g.itemId)&&aim(e)){
      const x=Math.round((point.x+g.offset[0])*100)/100,z=Math.round((point.z+g.offset[1])*100)/100;
      update(g.itemId,{x,z,rotation:room.get(g.itemId).group.rotation.y});
    }
  }
  function up(e){
    const g=gesture;if(!g||g.id!==e.pointerId)return;
    gesture=null;
    if(e.type!=='pointerup'||g.drag||edit||mode!=='overview'||!aim(e))return;
    if(!walkable(room,point.x,point.z)){onHint('Выберите свободное место на полу');return;}
    configure('tour');eye.position.set(point.x,1.68,point.z);
    yaw=Math.atan2(point.x,point.z);pitch=-.085;orient();canvas.focus({preventScroll:true});
  }
  listen(canvas,'pointerdown',down);listen(canvas,'pointermove',move);
  for(const name of ['pointerup','pointercancel','lostpointercapture'])listen(canvas,name,up);
  for(const name of ['pointerleave','pointerenter'])listen(canvas,name,e=>{
    if(e.pointerType==='mouse'&&document.pointerLockElement!==canvas)resetMouse();
  });
  listen(document,'fullscreenchange',resetMouse);
  listen(document,'mousemove',e=>{
    if(!paused&&mode==='tour'&&document.pointerLockElement===canvas)mouseLook(e,true);
  });
  listen(document,'pointerlockchange',()=>{
    resetMouse();
    if(!document.pointerLockElement&&!paused&&mode==='tour')pause(true);
  });
  listen(window,'blur',stop);
  listen(document,'visibilitychange',stop);
  listen(window,'keydown',e=>{
    if(mode!=='tour')return;
    if(e.code==='Escape'&&!e.repeat){pause(!paused);return;}
    if(paused||e.target?.matches('input,select,textarea'))return;
    if(['KeyW','KeyS','KeyA','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)){
      e.preventDefault();keys.add(e.code);
    }
  });
  listen(window,'keyup',e=>keys.delete(e.code));
  let lastWidth=0,lastHeight=0,lastDpr=0;
  function resize(){
    const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;
    if(w===lastWidth&&h===lastHeight&&window.devicePixelRatio===lastDpr)return;
    lastWidth=w;lastHeight=h;lastDpr=window.devicePixelRatio;
    const ratio=w/h,wide=ratio>1.18;
    // На широком экране ограничиваем растяжение по краям при повороте.
    eye.fov=Math.min(67,T.MathUtils.radToDeg(2*Math.atan(Math.tan(T.MathUtils.degToRad(50))/ratio)));
    eye.aspect=ratio;eye.updateProjectionMatrix();hall.resize(w,h);
    const half=Math.max(wide?7:10.9,(wide?10.7:6.7)/ratio);
    Object.assign(plan,{left:-half*ratio,right:half*ratio,bottom:-half,top:half});
    plan.position.set(wide?-4:0,32,wide?0:3);plan.up.set(wide?1:0,0,wide?0:-1);
    plan.lookAt(0,0,0);plan.updateProjectionMatrix();plan.updateMatrixWorld();dirty=true;
  }
  const observer=new ResizeObserver(resize);observer.observe(canvas);resize();hall.inside(false);
  // Компиляция идёт, пока виден индикатор загрузки. В редакторе достаточно плана.
  if(renderer.extensions.has('KHR_parallel_shader_compile')){
    await renderer.compileAsync(scene,plan);
    if(prepareTour)await hall.prepareReflection(eye);
  }
  function loop(now){
    raf=requestAnimationFrame(loop);
    // После потери фокуса или долгого кадра не отыгрываем пропущенный путь.
    const elapsed=previous===null?0:clamp((now-previous)/1000,0,1/30);
    previous=now;
    if(!paused&&mode==='tour'){
      const x=axisX+Number(keys.has('KeyD')||keys.has('ArrowRight'))-Number(keys.has('KeyA')||keys.has('ArrowLeft'));
      const z=axisZ+Number(keys.has('KeyS')||keys.has('ArrowDown'))-Number(keys.has('KeyW')||keys.has('ArrowUp'));
      if(x||z){
        const p=eye.position,step=elapsed*2.85/Math.max(1,Math.hypot(x,z));
        const dx=(Math.cos(yaw)*x+Math.sin(yaw)*z)*step,dz=(-Math.sin(yaw)*x+Math.cos(yaw)*z)*step;
        const n=Math.max(1,Math.ceil(step/.065)),startX=p.x,startZ=p.z;
        for(let i=0;i<n;i++){
          if(walkable(room,p.x+dx/n,p.z))p.x+=dx/n;
          if(walkable(room,p.x,p.z+dz/n))p.z+=dz/n;
        }
        if(p.x!==startX||p.z!==startZ)dirty=true;
      }
    }
    if(dirty){
      renderer.render(scene,mode==='overview'?plan:eye);
      if(onFirstFrame){onFirstFrame();onFirstFrame=null;}
      infoCard.update(hintsEnabled&&mode==='tour'&&!edit&&!paused);dirty=false;
    }
  }
  raf=requestAnimationFrame(loop);
  return {goTo,setMode,setLayout,select,setEditor,update,pause,
    setEquipmentHints(enabled){
      hintsEnabled=Boolean(enabled);dirty=true;
      if(!hintsEnabled)infoCard.hide();
    },
    setControls(x,z){
      // Палец в центре джойстика не должен сдвигать камеру.
      const length=Math.hypot(x,z),deadZone=.09;
      const scale=length>deadZone?(Math.min(1,length)-deadZone)/((1-deadZone)*length):0;
      axisX=x*scale;axisZ=z*scale;
    },
    sensitivity(n){gain=n;},
    dispose(){cancelAnimationFrame(raf);events.abort();observer.disconnect();infoCard.dispose();hall.dispose();}
  };
}
