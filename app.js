import * as store from './store.js';

const $ = id => document.getElementById(id);
const admin = new URLSearchParams(location.search).get('admin') === '1';
const local = store.mode === 'local';
let scene, defaults, layout, selected, editing = false, dirty = false, draft = false, busy = false;
let currentMode = 'overview';
const fields = ['coordX','coordZ','rotation'].map($);
const say = message => $('status').textContent = message;
function editorButtons(){
  $('saveDraft').disabled = busy || !editing || (!dirty && draft);
  $('publish').disabled = busy || !editing || !draft || dirty;
}
function showMode(mode) {
  currentMode = mode;
  const walking = mode === 'tour';
  $('modeFlag').textContent = walking ? 'ВИД ИЗНУТРИ' : editing ? 'РЕДАКТОР ПЛАНА' : 'ОБЗОР СВЕРХУ';
  $('overview').setAttribute('aria-pressed',String(!walking));
  $('firstPerson').setAttribute('aria-pressed',String(walking));
  document.querySelector('.touch-controls').hidden = !walking || !scene?.setControls;
  $('sceneHint').textContent = walking ? 'WASD или стрелки · мышь / свайп для обзора' : editing ? 'Выберите тренажёр и перетащите его по полу' : 'Нажмите на пол, чтобы перейти в выбранную точку';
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
async function refresh(editor) {
  const published = await store.loadPublished();
  editing = Boolean(admin && editor);
  const saved = editing ? await store.loadDraft() : null;
  layout = {...structuredClone(defaults),...structuredClone(saved?.layout || published?.layout || {})};
  dirty = false; draft = Boolean(saved);
  scene.setLayout(layout); scene.setEditor?.(editing);
  showMode(editing ? 'overview' : currentMode);
  $('editorBody').hidden = !editing;
  $('loginForm').hidden = !admin || editing || local;
  $('firstPerson').disabled = editing;
  $('signOut').hidden = local;
  select(Object.keys(defaults)[0]);
  if (editing) scene.select?.(selected);
  editorButtons();
}
async function action(work) {
  if (busy) return;
  busy = true; editorButtons();
  try { await work(); }
  catch(e) { say(e?.message || 'Не удалось выполнить действие.'); }
  finally { busy = false; editorButtons(); }
}
async function start(){
  $('tourPanel').hidden = admin;
  $('editorPanel').hidden = !admin;
  (admin ? $('adminLink') : document.querySelector('nav a')).setAttribute('aria-current','page');
  if (admin) {
    $('headline').innerHTML = 'Редактор зала<span>.</span>';
    $('subtitle').textContent = 'Сохраните рабочую версию отдельно и опубликуйте, когда будете готовы.';
    $('storageNote').textContent = local ? 'Демо: черновик и публикация доступны только в этом браузере. Для общей ссылки нужно настроить Supabase.' : 'Публикация изменит расстановку для всех посетителей. Черновик видит только редактор.';
  }
  const {createScene, equipment, zones} = await import('./scene.js');
  defaults = Object.fromEntries(equipment.map(({id,x,z,rotation=0}) => [id,{x,z,rotation}]));
  scene = createScene($('scene'),{onSelect: select,onChange:change,onModeChange:showMode});
  scene.setMode('overview');
  showMode('overview');
  const enterTour = (id, event) => {
    scene.goTo(id); showMode('tour');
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
    const limit=i===0 ? 10.65 : 7.6;
    const v=i===2 ? (n%360)*Math.PI/180 : Math.min(limit,Math.max(-limit,n));
    change(selected,{[['x','z','rotation'][i]]:v}); scene.setLayout(layout); scene.select?.(selected);
  }));
  $('overview').onclick=()=>{scene.setMode('overview');showMode('overview');};
  $('firstPerson').onclick=event=>enterTour(zones[0].id,event);
  const move = {};
  document.querySelectorAll('[data-move]').forEach(b=>{
    const update=value=>{move[b.dataset.move]=value;scene.setControls?.(move);};
    b.addEventListener('pointerdown',e=>{b.setPointerCapture(e.pointerId);update(true);});
    for(const ev of ['pointerup','pointercancel','lostpointercapture'])b.addEventListener(ev,()=>update(false));
  });
  $('saveDraft').onclick=()=>action(async()=>{
    const snapshot=structuredClone(layout);
    await store.saveDraft(snapshot); draft=true;
    dirty=JSON.stringify(layout)!==JSON.stringify(snapshot);
    say(dirty?'Черновик сохранён. Есть более новые несохранённые изменения.':'Черновик сохранён. В туре пока ничего не изменилось.');
  });
  $('publish').onclick=()=>action(async()=>{
    await store.publishDraft();
    say(local?'Опубликовано в этом браузере. Откройте «3D-тур» для проверки.':'Опубликовано. Посетители увидят новую расстановку по прежней ссылке.');
  });
  $('loginForm').onsubmit=e=>{
    e.preventDefault();
    const data=new FormData(e.target);
    return action(async()=>{await refresh(await store.signIn(data.get('email'),data.get('password')));e.target.reset();say('');});
  };
  $('signOut').onclick=()=>action(async()=>{await store.signOut();await refresh(null);say('Вы вышли.');});
  let editor=null;
  try { if(admin) editor=await store.getEditor(); await refresh(editor); }
  catch(e){
    scene.setLayout(defaults);
    if(admin){say(e?.message||'Хранилище недоступно.');$('loginForm').hidden=local;}
    else $('sceneHint').textContent='Хранилище недоступно. Показана исходная планировка.';
  }
}
start().catch(e=>{
  console.error(e); $('sceneError').hidden=false;
  $('sceneError').textContent='3D-модель не удалось загрузить. Откройте страницу в браузере с поддержкой WebGL.';
});
