import * as store from './store.js';

const $ = id => document.getElementById(id);
const admin = new URLSearchParams(location.search).get('admin') === '1';
let scene, defaults, layout, selected, editing = false, dirty = false, draft = false, busy = false;
let currentMode = 'overview';
const fields = ['coordX','coordZ','rotation'].map($);
const say = message => $('status').textContent = message;
function editorButtons(){
  $('saveDraft').disabled = busy || !editing || (!dirty && draft);
  $('publish').disabled = busy || !editing || !draft || dirty;
  $('loginButton').disabled=busy;$('signOut').disabled=busy;
}
function showMode(mode) {
  currentMode = mode;
  const walking = mode === 'tour';
  $('menu').hidden=!walking;
  $('scene').closest('.viewport').classList.toggle('walking',walking);
  $('modeFlag').textContent = walking ? 'ВИД ИЗНУТРИ' : editing ? 'РЕДАКТОР ПЛАНА' : 'ОБЗОР СВЕРХУ';
  $('overview').setAttribute('aria-pressed',String(!walking));
  $('firstPerson').setAttribute('aria-pressed',String(walking));
  document.querySelector('.touch-controls').hidden = !walking || !scene?.setControls;
  $('sceneHint').textContent = walking ? 'WASD или стрелки · мышь для обзора · Esc для паузы' : editing ? 'Перетащите объект на свободное место' : 'Нажмите на пол, чтобы перейти в выбранную точку';
}
function select(id) {
  if (!id || !layout?.[id]) return;
  selected = id;
  $('objects').value = id;
  const {x,z,rotation} = layout[id];
  fields[0].value = Number(x.toFixed(2));
  fields[1].value = Number(z.toFixed(2));
  fields[2].value = Math.round(rotation * 180 / Math.PI);
}
function change(id, transform) {
  if (!editing || !layout[id]) return;
  layout[id] = {...layout[id],...transform};
  select(id); dirty = true;
  say('Есть несохранённые изменения.');
  editorButtons();
}
async function refresh(){
  let published=null,saved=null,editor=null,failure=null;
  try{published=await store.loadPublished();}catch(e){failure=e;}
  if(admin){
    try{
      editor=store.mode==='local'?{email:''}:await store.getEditor();
      if(editor)saved=await store.loadDraft();
    }catch(e){failure||=e;}
  }
  editing=Boolean(admin&&editor&&!failure);
  const loaded=editing?(saved?.layout||published?.layout):published?.layout;
  layout=Object.fromEntries(Object.entries(defaults).map(([id,pose])=>[id,Object.fromEntries(Object.entries(pose).map(([key,v])=>[key,Number.isFinite(loaded?.[id]?.[key])?loaded[id][key]:v]))]));
  dirty=false;draft=Boolean(editing&&saved);scene.setLayout(layout);scene.setEditor?.(editing);showMode(editing?'overview':currentMode);
  $('editorBody').hidden=!editing;$('loginForm').hidden=!admin||store.mode==='local'||!!editor;
  $('signOut').hidden=!admin||store.mode==='local'||!editor;$('editorIdentity').textContent=editor?.email||'';$('firstPerson').disabled=editing;
  select(Object.keys(defaults)[0]);if(editing)scene.select?.(selected);editorButtons();
  $('layoutNotice').hidden=admin||!failure;
  if(failure&&admin)throw failure;
}
async function action(work) {
  if (busy) return;
  busy = true; editorButtons();
  try { await work(); }
  catch(e) { say(e?.message || 'Не удалось выполнить действие.'); }
  finally { busy = false; editorButtons(); }
}
// Начинаем передачу модели параллельно с разбором модулей Three.js.
function downloadModel(){
  return new Promise((resolve,reject)=>{
    const req=new XMLHttpRequest();
    req.open('GET',new URL('./assets/Gym.glb',import.meta.url));
    req.responseType='arraybuffer';
    req.onprogress=e=>{
      const size=(e.loaded/1048576).toFixed(1).replace('.',',');
      $('progress').textContent='Загружаем модель · '+size+' МиБ';
    };
    req.onerror=()=>reject(new Error('Ошибка сети при загрузке модели'));
    req.onload=()=>{
      if(req.status!==200)return reject(new Error('Ошибка загрузки модели '+req.status));
      $('progress').textContent='Подготавливаем материалы…';
      resolve(req.response);
    };
    req.send();
  });
}

async function start(){
  $('tourPanel').hidden = admin;
  $('editorPanel').hidden = !admin;
  (admin ? $('adminLink') : document.querySelector('nav a')).setAttribute('aria-current','page');
  if (admin) {
    document.title = store.mode==='local'?'Редактор плана · Демо':'Редактор плана · Prime Gym';
    $('headline').innerHTML = 'Редактор плана<span>.</span>';
    $('subtitle').textContent = 'Расставьте объекты на плане. Сохраните черновик и опубликуйте его, чтобы увидеть изменения в туре.';
    $('storageNote').textContent = store.mode==='local'?'Локальный деморежим: изменения видны только в этом браузере.':'Черновик доступен редакторам. Публикация обновляет расстановку для всех посетителей.';
  }
  const [{createScene,equipment,zones},modelBytes]=await Promise.all([import('./scene.js'),downloadModel()]);
  defaults = Object.fromEntries(equipment.map(({id,x,z,rotation=0}) => [id,{x,z,rotation}]));
  scene = await createScene($('scene'),{
    onSelect:select,onChange:change,onModeChange:showMode,
    onHint:text=>$('sceneHint').textContent=text,
    onPause:flag=>{
      $('pause').hidden=!flag;
      if(flag){resetStick();$('resume').focus({preventScroll:true});}
    },
    modelBytes
  });
  $('progress').hidden=true;
  const panel=$('scene').closest('.viewport');
  $('expand').hidden=!(panel.requestFullscreen&&document.fullscreenEnabled);
  $('expand').onclick=async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await panel.requestFullscreen();
    }catch{ $('sceneHint').textContent='Браузер не разрешил полноэкранный режим.'; }
  };
  document.addEventListener('fullscreenchange',()=>{
    const active=!!document.fullscreenElement;
    $('expand').setAttribute('aria-pressed',String(active));
    $('expand').setAttribute('aria-label',active?'Выйти из полноэкранного режима':'Во весь экран');
  });
  const applyGain=()=>{
    scene.sensitivity($('gain').valueAsNumber/100);
    $('gainLabel').value=$('gain').value+'%';
  };
  try{$('gain').value=localStorage.getItem('primeGym.gain')||100;}catch{}
  applyGain();
  $('gain').oninput=()=>{
    applyGain();
    try{localStorage.setItem('primeGym.gain',$('gain').value);}catch{}
  };
  $('menu').onclick=()=>scene.pause(true);
  $('resume').onclick=()=>scene.pause(false);
  $('leave').onclick=()=>scene.setMode('overview');
  scene.setMode('overview');
  showMode('overview');
  const enterTour = (id, event) => {
    scene.goTo(id); panel.scrollIntoView({block:'nearest'});
    if (event.pointerType !== 'touch') $('scene').focus({preventScroll:true});
  };
  zones.forEach(({id,name},i) => {
    const b = document.createElement('button');
    const icon = document.createElement('span'), arrow = document.createElement('span');
    icon.className='zone-icon'; icon.textContent=String(i+1).padStart(2,'0');
    arrow.className='zone-arrow'; arrow.textContent='↗'; arrow.setAttribute('aria-hidden','true');
    b.append(icon, document.createTextNode(name),arrow);
    b.addEventListener('click',event=>enterTour(id,event));
    $('zones').append(b);
  });
  for (const {id,name} of equipment) $('objects').add(new Option(name,id));
  $('objects').addEventListener('change',e=>{select(e.target.value);scene.select?.(selected);});
  fields.forEach((f,i)=>f.addEventListener('change',()=>{
    const n=f.valueAsNumber;
    if (!selected || !Number.isFinite(n)) {select(selected);return;}
    const v=i===2?(n%360)*Math.PI/180:n;
    const pose={...layout[selected],[['x','z','rotation'][i]]:v};
    if(!scene.update(selected,pose)){
      select(selected);say('Объект выходит за границы помещения или пересекается с другим объектом.');
    }
  }));
  $('overview').onclick=()=>{scene.setMode('overview');showMode('overview');};
  $('firstPerson').onclick=event=>enterTour(zones[0].id,event);
  const stick=$('stick'),thumb=stick.firstElementChild;
  let finger=null;
  function resetStick(){
    finger=null;thumb.style.transform='';scene.setControls(0,0);
  }
  function steer(e){
    if(finger!==e.pointerId)return;
    const rect=stick.getBoundingClientRect();
    const x=e.clientX-rect.left-rect.width/2,z=e.clientY-rect.top-rect.height/2;
    const limit=rect.width*.31,scale=Math.max(limit,Math.hypot(x,z));
    thumb.style.transform='translate('+x*limit/scale+'px,'+z*limit/scale+'px)';
    scene.setControls(x/scale,z/scale);
  }
  stick.onpointerdown=e=>{
    if(finger!==null)return;
    finger=e.pointerId;stick.setPointerCapture(finger);steer(e);
  };
  stick.onpointermove=steer;
  for(const name of ['pointerup','pointercancel','lostpointercapture']){
    stick.addEventListener(name,e=>{if(finger===e.pointerId)resetStick();});
  }
  window.addEventListener('blur',resetStick);
  $('loginForm').onsubmit=event=>{event.preventDefault();action(async()=>{say('Входим…');const pwd=$('editorPassword');try{await store.signIn($('editorEmail').value.trim(),pwd.value);}finally{pwd.value='';}await refresh();say(editing?'Вход выполнен.':'Нет доступа к редактору.');});};
  $('signOut').onclick=()=>action(async()=>{if(dirty&&!window.confirm('Выйти без сохранения изменений?'))return;await store.signOut();await refresh();say('Вы вышли из редактора.');});
  $('saveDraft').onclick=()=>action(async()=>{
    const snapshot=structuredClone(layout);
    await store.saveDraft(snapshot); draft=true;
    dirty=JSON.stringify(layout)!==JSON.stringify(snapshot);
    say(dirty?'Черновик сохранён. Есть более новые несохранённые изменения.':'Черновик сохранён. В туре пока ничего не изменилось.');
  });
  $('publish').onclick=()=>action(async()=>{
    await store.publishDraft();
    say(store.mode==='local'?'Опубликовано в этом браузере. Откройте «3D-тур» для проверки.':'Опубликовано. Посетители увидят новую расстановку при открытии или обновлении тура.');
  });
  try { await refresh(); }
  catch(e){
    if(admin) say(e?.message||'Хранилище недоступно.');
    else $('sceneHint').textContent='Хранилище недоступно. Показана исходная планировка.';
  }
}
start().catch(e=>{
  $('progress').hidden=true; console.error(e); $('sceneError').hidden=false;
  $('sceneError').textContent='3D-модель не удалось загрузить. Откройте страницу в браузере с поддержкой WebGL.';
});
