import * as store from './store.js';
import {invitesEnabled,registrationUrl} from './invite-config.js';
import {inviteCall,validToken,validUsername,validOwnerUsername,validOwnerInvitePassword} from './invite-api.js';

const $ = id => document.getElementById(id);
const admin = new URLSearchParams(location.search).get('admin') === '1';
let scene, defaults, layout, selected, editing = false, busy = false;
let currentMode = 'overview';
const fields = ['coordX','coordZ','rotation'].map($);
const say = message => $('status').textContent = message;
let publicKey, savedKey, publicAt, draftAt, revisions=[], retry = false;
const shared = store.mode==='supabase';
let copy=null;
const copyDirty=()=>Boolean(copy&&(keyOf(layout)!==copy.initialKey||$('copyPublicationName').value!==copy.initialName));
function protectCopy(event){event.preventDefault();event.returnValue='';}
function copyUnloadGuard(){
  window.removeEventListener('beforeunload',protectCopy);
  if(copyDirty())window.addEventListener('beforeunload',protectCopy);
}
const keyOf = JSON.stringify;
const pending = () => Boolean(layout && keyOf(layout)!==publicKey);
const normalize = loaded => Object.fromEntries(Object.entries(defaults).map(([id,pose])=>[id,Object.fromEntries(Object.entries(pose).map(([key,v])=>[key,Number.isFinite(loaded?.[id]?.[key])?loaded[id][key]:v]))]));
function factoryResetBlock(){
  if(copy)return 'Сначала завершите редактирование копии.';
  if(!publicAt)return 'Не удалось определить текущую публикацию.';
  if(defaults&&publicKey===keyOf(defaults))return 'Исходная расстановка уже опубликована.';
  return '';
}
function editorButtons(){
  $('publish').disabled = busy || !editing || Boolean(copy) || (!pending() && !retry);
  $('publish').hidden=Boolean(copy);
  $('publicationLabel').hidden=!editing||!shared||Boolean(copy);
  $('copyMode').hidden=!editing||!copy;
  $('editVersionCopy').disabled=busy||!editing||Boolean(copy)||!selectedRevision();
  $('publishVersionCopy').disabled=busy||!editing||!copy;
  $('cancelVersionCopy').disabled=busy||!copy;
  $('copyPublicationName').disabled=busy;
  $('loginButton').disabled=busy;$('signOut').disabled=busy;
  const revision=selectedRevision(), unsaved=pending()&&keyOf(layout)!==savedKey;
  $('historyList').disabled=busy||!editing||!revisions.length;
  const revisionName=$('revisionName').value.trim();
  $('renameRevision').disabled=busy||!editing||Boolean(copy)||!revision||!revisionName||revisionName===revision.name;
  const restoreBlock=copy?'Сначала завершите редактирование копии.':unsaved||retry?'Сначала завершите публикацию либо отмените правки или обновите страницу.':revision&&revision.created_at===publicAt?'Эта версия уже опубликована.':'';
  $('restoreRevision').disabled=busy||!editing||!revision||Boolean(restoreBlock);
  $('restoreRevision').title=restoreBlock;$('restoreHint').textContent=restoreBlock;
  const deleteBlock=!publicAt?'Не удалось определить текущую публикацию.':revision?.created_at===publicAt?'Нельзя удалить текущую версию.':copy?'Сначала завершите редактирование копии.':'';
  $('deleteRevision').disabled=busy||!editing||!revision||Boolean(deleteBlock);
  $('deleteRevision').title=deleteBlock;$('deleteHint').textContent=revision?deleteBlock:'';
  const factoryBlock=factoryResetBlock();
  $('resetFactory').disabled=busy||!editing||!shared||Boolean(factoryBlock);
  $('resetFactory').title=factoryBlock;$('resetFactoryHint').textContent=factoryBlock;
  $('publicationName').disabled=busy;$('revisionName').disabled=busy;
  $('createInvite').disabled=busy||!ownerInvites;
  $('inviteUsername').readOnly=Boolean(inviteAttempt);
  $('invitePassword').disabled=busy||!ownerInvites;$('invitePasswordAgain').disabled=busy||!ownerInvites;
  $('newInviteAttempt').hidden=!inviteAttempt;$('newInviteAttempt').disabled=busy;

}
function selectedRevision(){return revisions.find(r=>String(r.id)===$('historyList').value);}
function showRevision(){
  $('revisionName').value=selectedRevision()?.name??'';
  editorButtons();
}
async function refreshHistory(selectCurrent=false){
  if(!editing||!shared){revisions=[];return;}
  const select=$('historyList'), previous=select.value;
  revisions=(await store.loadHistory()).slice().sort((a,b)=>{
    const aid=BigInt(a.id), bid=BigInt(b.id);
    return aid===bid?String(b.created_at).localeCompare(String(a.created_at)):aid>bid?-1:1;
  }).slice(0,5);
  select.replaceChildren(...revisions.map(r=>{
    const date=new Date(r.created_at), stamp=Number.isFinite(date.getTime())?date.toLocaleString('ru-RU'):'';
    const option=document.createElement('option');
    option.value=String(r.id);
    const author=typeof r.author_nickname==='string'&&r.author_nickname&&!r.author_nickname.includes('@')?' · '+r.author_nickname:'';
    option.textContent=r.name+(r.kind==='publish'&&r.source_id!=null?' · Копия':'')+(r.created_at===publicAt?' · Текущая':'')+(stamp?' · '+stamp:'')+author;
    return option;
  }));
  const current=revisions.find(r=>r.created_at===publicAt);
  if(!selectCurrent&&revisions.some(r=>String(r.id)===previous))select.value=previous;
  else if(current)select.value=String(current.id);
  else {
    const placeholder=new Option('Выберите версию','');
    placeholder.disabled=true;select.prepend(placeholder);select.value='';
  }
  $('historyNotice').textContent=revisions.length?'':'Пока нет сохранённых публикаций.';
  showRevision();
}
async function updateHistory(selectCurrent=false){
  try{await refreshHistory(selectCurrent);}
  catch{$('historyNotice').textContent='Не удалось обновить историю. Обновите страницу для проверки.';}
}
async function reloadVersions(){
  try{
    const [published,saved]=await Promise.all([store.loadPublished(),store.loadDraft()]);
    publicAt=published?.updatedAt??null;draftAt=saved?.updatedAt??null;
    publicKey=keyOf(normalize(published?.layout));savedKey=saved?.layout?keyOf(normalize(saved.layout)):null;retry=false;
    await updateHistory(true);
  }catch{}
}
let ownerInvites=false,inviteAttempt=null;
const inviteSay=text=>$('inviteNotice').textContent=text;
function clearInvite(){
  $('inviteLink').value='';$('newInvite').hidden=true;
}
function clearInvitePasswords(){
  $('invitePassword').value='';$('invitePasswordAgain').value='';
}
function clearInviteAttempt(){
  inviteAttempt=null;$('inviteCreateForm').reset();clearInvitePasswords();
}
async function ownerCall(action,fields){
  return inviteCall(action,fields,await store.inviteAccessToken());
}
function inviteDate(value){
  const date=new Date(value);
  return Number.isFinite(date.getTime())?date.toLocaleString('ru-RU'):'';
}
async function updateInvites(){
  const {invites}=await ownerCall('list');
  if(!Array.isArray(invites))throw Error('Список приглашений недоступен.');
  ownerInvites=true;
  $('invitePanel').hidden=false;editorButtons();
  $('inviteList').replaceChildren(...invites.map(item=>{
    const row=document.createElement('li'), text=document.createElement('span');
    const status={active:'Активно',provisioning:'Подготовка не подтверждена',pending:'Активация идёт',expired:'Истекло',used:'Использовано',revoked:'Отозвано'};
    const nick=typeof item.username==='string'&&validUsername(item.username)?item.username:'';
    const date=item.expiresAt?inviteDate(item.expiresAt):'';
    text.textContent=[nick,status[item.status]||'Недоступно',date?'до '+date:''].filter(Boolean).join(' · ');
    row.append(text);
    if(item.status==='active'||item.status==='provisioning'){
      const revoke=document.createElement('button');revoke.type='button';revoke.textContent='Отозвать';
      revoke.onclick=()=>{
        if(!ownerInvites||busy||!window.confirm('Отозвать это приглашение? Ссылка перестанет работать.'))return;
        action(async()=>{await ownerCall('revoke',{inviteId:item.id});if(nick&&inviteAttempt?.username===nick)clearInviteAttempt();clearInvite();await updateInvites();inviteSay('Приглашение отозвано.');});
      };
      row.append(' ',revoke);
    }
    return row;
  }));
}
function setLoginMode(){
  const byLogin=invitesEnabled&&$('loginMode').value==='login';
  $('editorEmailLabel').hidden=byLogin;$('editorEmail').disabled=byLogin;$('editorEmail').required=!byLogin;
  $('editorLoginLabel').hidden=!byLogin;$('editorLogin').disabled=!byLogin;$('editorLogin').required=byLogin;
  if($('emailRecovery'))$('emailRecovery').hidden=byLogin;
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
  select(id);copyUnloadGuard();
  say(copy?(copyDirty()?'В копии есть изменения. Основной черновик не затронут.':'Копия совпадает с исходной версией.'):pending()?'Есть неопубликованные изменения.':'Расстановка совпадает с опубликованной.');
  editorButtons();
}
function buildEditorExtras(){
  $('nicknamePanel')?.remove();
  const extras=document.createElement('div');
  extras.id='editorExtras';extras.className='editor-extras';extras.hidden=true;
  document.querySelector('.workbench').after(extras);extras.append($('historyPanel'));
}
const expiredAccess='24 часа доступа к редактору истекли. Сам 3D-тур доступен без входа.';
const uncheckedAccess='Не удалось подтвердить, что срок доступа ещё действует. Войдите снова после восстановления связи. Сам 3D-тур открыт без входа.';
let expiryTimer,expiryGeneration=0, timedEditor=false, expiryCutoff=Infinity, expirySuspended=false;
function suspendExpiryUI(){
  if(expirySuspended)return;
  expirySuspended=true;
  $('scene').style.visibility='hidden';
  $('editorBody').hidden=true;$('editorExtras').hidden=true;
  scene.setEditor?.(false);
  say('Проверяем срок доступа к редактору…');
}
function resumeExpiryUI(){
  if(!expirySuspended)return;
  expirySuspended=false;$('scene').style.visibility='';
  if(editing){
    scene.setLayout(layout);scene.setEditor?.(true);scene.select?.(selected);
    $('editorBody').hidden=false;$('editorExtras').hidden=!shared;
  }
}
function checkedAccess(){
  let timeout;
  return Promise.race([store.getEditor(),new Promise((_,reject)=>{
    timeout=setTimeout(()=>reject(Error('Проверка доступа не отвечает.')),4000);
  })]).finally(()=>clearTimeout(timeout));
}
function stopExpiryCheck(){
  clearTimeout(expiryTimer);expiryTimer=undefined;timedEditor=false;expiryCutoff=Infinity;
  return ++expiryGeneration;
}
function planExpiryCheck(access,generation){
  clearTimeout(expiryTimer);expiryTimer=undefined;
  const ends=Date.parse(access?.expiresAt), server=Date.parse(access?.serverTime);
  timedEditor=access?.active===true&&Number.isFinite(ends);
  if(!timedEditor)return;
  // This timer only asks the server. It never grants access.
  const remaining=ends-(Number.isFinite(server)?server:Date.now());
  expiryCutoff=performance.now()+Math.max(0,remaining);
  expiryTimer=setTimeout(()=>void recheckExpiry(generation),Math.max(0,Math.min(remaining,86400000)));
}
async function recheckExpiry(generation=expiryGeneration){
  if(generation!==expiryGeneration||!timedEditor||!editing)return;
  if(performance.now()>=expiryCutoff)suspendExpiryUI();
  if(busy){clearTimeout(expiryTimer);expiryTimer=setTimeout(()=>void recheckExpiry(generation),750);return;}
  let access, failed=false;
  try{access=await checkedAccess();}
  catch{failed=true;}
  if(generation!==expiryGeneration||!timedEditor||!editing)return;
  if(busy){clearTimeout(expiryTimer);expiryTimer=setTimeout(()=>void recheckExpiry(generation),750);return;}
  if(failed&&performance.now()<expiryCutoff){
    clearTimeout(expiryTimer);expiryTimer=setTimeout(()=>void recheckExpiry(generation),Math.min(5000,Math.max(0,expiryCutoff-performance.now())));return;
  }
  if(access?.active===true){resumeExpiryUI();planExpiryCheck(access,generation);return;}
  stopExpiryCheck();editing=false;
  const hadCopy=Boolean(copy);copy=null;if(hadCopy)copyUnloadGuard();
  scene.setEditor?.(false);
  layout=normalize(null);scene.setLayout(layout);
  selected=null;
  $('objects').value='';for(const field of fields)field.value='';
  $('copyPublicationName').value='';$('copySource').textContent='';
  revisions=[];$('historyList').replaceChildren();$('revisionName').value='';$('publicationName').value='';
  $('historyNotice').textContent='';
  ownerInvites=false;$('invitePanel').hidden=true;$('inviteList').replaceChildren();clearInvite();clearInviteAttempt();inviteSay('');
  savedKey=null;draftAt=null;retry=false;
  $('editorBody').hidden=true;$('editorExtras').hidden=true;
  resumeExpiryUI();
  const notice=failed?uncheckedAccess:access?.active===false?expiredAccess:'Доступ к редактору больше недоступен. Сам 3D-тур открыт без входа.';
  say(notice);
  await action(async()=>{
    try{await refresh({guestOnly:failed});}catch{}
    say(editing?'Доступ к редактору подтверждён.':notice);
  });
}
async function readPublication(){
  try{return {published:await store.loadPublished()};}
  catch(failure){return {failure};}
}
async function refresh({guestOnly=false,publication=readPublication()}={}){
  const generation=stopExpiryCheck();
  const {published,failure:loadError}=await publication;
  let saved=null,editor=null,failure=loadError;
  if(admin&&!guestOnly){
    try{
      editor=store.mode==='local'?{email:''}:await store.getEditor();
      if(editor&&editor.active!==false)saved=await store.loadDraft();
    }catch(e){failure||=e;}
  }
  editing=Boolean(admin&&editor&&editor.active!==false&&!failure);
  const loaded=editing?(saved?.layout||published?.layout):published?.layout;
  layout=normalize(loaded);
  publicKey=keyOf(normalize(published?.layout));savedKey=saved?.layout?keyOf(normalize(saved.layout)):null;retry=false;
  publicAt=published?.updatedAt??null;draftAt=saved?.updatedAt??null;
  const showHistory=editing&&shared;
  $('editorExtras').hidden=!showHistory;
  $('historyPanel').hidden=!showHistory;$('publicationLabel').hidden=!showHistory;
  if(!showHistory){
    revisions=[];$('historyList').replaceChildren();$('revisionName').value='';$('publicationName').value='';$('historyNotice').textContent='';
  }
  scene.setLayout(layout);scene.setEditor?.(editing);showMode(editing?'overview':currentMode);
  $('editorBody').hidden=!editing;$('loginForm').hidden=!admin||store.mode==='local'||Boolean(editor&&editor.active!==false);
  $('signOut').hidden=!admin||store.mode==='local'||!editor;
  const date=Date.parse(editor?.expiresAt);
  $('editorIdentity').textContent=editor?.active===false?expiredAccess:Number.isFinite(date)?'Доступ к редактору до '+new Date(date).toLocaleString('ru-RU'):editor?.email||'';
  $('firstPerson').disabled=editing;
  if(editing)planExpiryCheck(editor,generation);
  select(Object.keys(defaults)[0]);if(editing)scene.select?.(selected);editorButtons();
  $('layoutNotice').hidden=admin||!failure;
  if(failure&&admin)throw failure;
  ownerInvites=false;$('invitePanel').hidden=true;$('inviteList').replaceChildren();clearInvite();clearInviteAttempt();inviteSay('');
  if(showHistory&&invitesEnabled)await updateInvites().catch(()=>{});
  if(showHistory)await updateHistory(true);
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
    const url=new URL('./assets/Gym.glb',import.meta.url);
    url.search=new URL(import.meta.url).search;
    req.open('GET',url);
    req.responseType='arraybuffer';
    req.onprogress=e=>{
      const size=(e.loaded/1048576).toFixed(1).replace('.',',');
      $('progress').textContent='Загружаем модель · '+size+' МиБ';
    };
    req.timeout=120000;
    req.onerror=req.ontimeout=()=>reject(new Error('Ошибка сети при загрузке модели'));
    req.onload=()=>{
      if(req.status!==200)return reject(new Error('Ошибка загрузки модели '+req.status));
      $('progress').textContent='Подготавливаем материалы…';
      resolve(req.response);
    };
    req.send();
  });
}

function buildCopyUI(){
  const button=document.createElement('button');
  button.id='editVersionCopy';button.type='button';button.textContent='Редактировать копию';
  $('restoreRevision').after(button);
  const remove=document.createElement('button'), hint=document.createElement('p');
  remove.id='deleteRevision';remove.type='button';remove.textContent='Удалить';remove.setAttribute('aria-describedby','deleteHint');remove.disabled=true;
  hint.id='deleteHint';hint.setAttribute('aria-live','polite');
  button.after(remove);remove.closest('.editor-buttons').after(hint);
  const reset=document.createElement('button'), resetHint=document.createElement('p'), resetRow=document.createElement('div');
  reset.id='resetFactory';reset.type='button';reset.textContent='Вернуть исходную расстановку';reset.setAttribute('aria-describedby','resetFactoryHint');reset.disabled=true;
  resetHint.id='resetFactoryHint';resetHint.setAttribute('aria-live','polite');
  resetRow.className='editor-buttons';resetRow.append(reset);hint.after(resetRow,resetHint);
  const panel=document.createElement('section');
  panel.id='copyMode';panel.hidden=true;panel.setAttribute('aria-labelledby','copyTitle');
  panel.innerHTML='<h3 id="copyTitle">Редактирование копии</h3><p id="copySource"></p><p>Исходная версия и обычный черновик не изменятся.</p><label>Название новой версии<input id="copyPublicationName" maxlength="80"></label><div class="editor-buttons"><button id="publishVersionCopy" class="primary" type="button">Опубликовать изменения</button><button id="cancelVersionCopy" type="button">Вернуться к черновику</button></div>';
  $('publish').closest('.editor-buttons').after(panel);
}
function showLayout(value,id){
  layout=value;scene.setLayout(layout);
  select(id);scene.select?.(selected);editorButtons();
}
function leaveCopy(){
  const source=copy;
  if(!source)return;
  copy=null;copyUnloadGuard();$('copyPublicationName').value='';$('copySource').textContent='';
  showLayout(source.main,source.selected);
}
function buildInviteUI(){
  const form=$('loginForm'), email=$('editorEmail').closest('label');
  email.id='editorEmailLabel';
  const selector=document.createElement('label');
  selector.id='loginModeLabel';selector.hidden=true;
  selector.append('Способ входа');
  const mode=document.createElement('select');mode.id='loginMode';
  mode.add(new Option('По почте','email'));mode.add(new Option('По логину','login'));
  mode.value=invitesEnabled&&shared?'login':'email';
  selector.append(mode);email.before(selector);
  const label=document.createElement('label');label.id='editorLoginLabel';label.hidden=true;label.append('Логин');
  const login=document.createElement('input');login.id='editorLogin';login.autocomplete='username';login.maxLength=32;login.disabled=true;
  label.append(login);email.after(label);
  const recovery=form.querySelector('a[href="./recovery/"]');if(recovery)recovery.id='emailRecovery';
  const panel=document.createElement('section');
  panel.id='invitePanel';panel.hidden=true;panel.setAttribute('aria-labelledby','inviteTitle');
  panel.innerHTML='<h2 id="inviteTitle">Приглашения редакторам</h2><p>Задайте логин и пароль. Логин станет первым псевдонимом редактора. Одноразовая ссылка даёт 24 часа доступа с успешной активации, не с выпуска ссылки. Сайт никому не отправляет сообщения.</p><form id="inviteCreateForm" autocomplete="off"><label>Логин редактора<input id="inviteUsername" autocomplete="off" minlength="3" maxlength="20" required></label><p>От 3 до 20 латинских букв, без цифр и других знаков. Заглавные буквы сохраняются как строчные.</p><label>Пароль для редактора<input id="invitePassword" type="password" maxlength="72" autocomplete="new-password" required></label><label>Повторите пароль<input id="invitePasswordAgain" type="password" maxlength="72" autocomplete="new-password" required></label><p>Не меньше 8 символов и не больше 72 байт. Цифры и спецсимволы не обязательны.</p><div class="editor-buttons"><button id="createInvite" type="submit">Создать приглашение</button><button id="newInviteAttempt" type="button" hidden>Начать новый запрос</button></div></form><div id="newInvite" hidden><label>Новая ссылка<input id="inviteLink" type="url" readonly></label><button id="copyInvite" type="button">Скопировать ссылку</button><p>Передайте пароль отдельно от ссылки. Пароль здесь не показывается.</p></div><ul id="inviteList"></ul><p>Если подготовка не подтверждена и вы уже закрыли или обновили страницу, отзовите незавершённое приглашение, прежде чем повторно использовать его логин.</p><p id="inviteNotice" role="status" aria-live="polite"></p>';
  $('editorExtras').append(panel);
}
async function start(){
  buildEditorExtras();
  buildCopyUI();
  buildInviteUI();
  window.addEventListener('focus',()=>void recheckExpiry());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void recheckExpiry();});
  $('tourPanel').hidden = admin;
  $('editorPanel').hidden = !admin;
  (admin ? $('adminLink') : document.querySelector('nav a')).setAttribute('aria-current','page');
  if (admin) {
    document.title = 'Редактор плана';
    $('headline').innerHTML = 'Редактор плана<span>.</span>';
    $('subtitle').textContent = 'Расставьте объекты на плане. Нажмите «Опубликовать изменения», чтобы обновить тур.';
    $('storageNote').textContent = store.mode==='local'?'Локальный деморежим: изменения видны только в этом браузере.':'Публикация обновляет расстановку для всех посетителей.';
  }
  const hints=$('equipmentHints');
  if(hints){
    $('equipmentHintsLabel').hidden=admin;
    try{hints.checked=localStorage.getItem('primeGym.equipmentHints')!=='off';}catch{}
    hints.addEventListener('change',()=>{
      scene?.setEquipmentHints?.(hints.checked);
      try{localStorage.setItem('primeGym.equipmentHints',hints.checked?'on':'off');}catch{}
    });
  }
  const stick=$('stick'),thumb=stick.firstElementChild;
  let finger=null;
  // Ошибку чтения обрабатываем сразу, даже если загрузка GLB ещё продолжается.
  const publication=readPublication();
  const [{createScene,equipment,zones},modelBytes]=await Promise.all([import('./scene.js'),downloadModel()]);
  defaults = Object.fromEntries(equipment.map(({id,x,z,rotation=0}) => [id,{x,z,rotation}]));
  scene = await createScene($('scene'),{
    onSelect:select,onChange:change,onModeChange:mode=>{resetStick();showMode(mode);},
    onFirstFrame:()=>{$('progress').hidden=true;},
    prepareTour:!admin,
    onHint:text=>$('sceneHint').textContent=text,
    onPause:flag=>{
      $('pause').hidden=!flag;
      if(flag){resetStick();$('resume').focus({preventScroll:true});}
    },
    modelBytes
  });
  if(hints)scene.setEquipmentHints?.(hints.checked);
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
  function resetStick(){
    if(finger===null)return;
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
    if(finger!==null){
      // Новое первое касание означает, что предыдущий жест уже закончился.
      if(e.pointerType!=='touch'||!e.isPrimary)return;
      resetStick();
    }
    try{stick.setPointerCapture(e.pointerId);}catch{return;}
    finger=e.pointerId;steer(e);
  };
  stick.onpointermove=steer;
  for(const name of ['pointerup','pointercancel','lostpointercapture']){
    window.addEventListener(name,e=>{if(finger===e.pointerId)resetStick();},true);
  }
  // В Safari touchend может остаться единственным сигналом отпускания.
  // Палец, который поворачивает камеру на canvas, не управляет джойстиком.
  for(const name of ['touchend','touchcancel']){
    window.addEventListener(name,e=>{
      if(finger!==null&&!Array.from(e.touches).some(t=>t.target===stick))resetStick();
    },{capture:true,passive:true});
  }
  for(const name of ['blur','pagehide','orientationchange'])window.addEventListener(name,resetStick);
  document.addEventListener('visibilitychange',resetStick);
  document.addEventListener('fullscreenchange',resetStick);
  $('loginModeLabel').hidden=!invitesEnabled||!shared;
  $('loginMode').onchange=setLoginMode;setLoginMode();
  $('inviteCreateForm').onsubmit=event=>{
    event.preventDefault();
    if(!ownerInvites||busy)return;
    const rawUsername=$('inviteUsername').value.trim(),password=$('invitePassword').value;
    const matches=password===$('invitePasswordAgain').value;
    clearInvitePasswords();
    if(!validOwnerUsername(rawUsername)){inviteSay('В логине должно быть от 3 до 20 латинских букв. Цифры и другие знаки не подходят.');return;}
    const username=rawUsername.toLowerCase();
    if(!matches){inviteSay('Пароли не совпадают. Введите их заново.');return;}
    if(!validOwnerInvitePassword(password)){inviteSay('Пароль должен содержать не меньше 8 символов и не больше 72 байт.');return;}
    if(inviteAttempt&&inviteAttempt.username!==username){inviteSay('Повторите запрос с тем же логином и точно тем же паролем либо начните новый запрос.');return;}
    if(!inviteAttempt){
      if(!globalThis.crypto?.randomUUID){inviteSay('Не удалось безопасно начать запрос в этом браузере.');return;}
      inviteAttempt={username,id:crypto.randomUUID()};
      $('inviteUsername').value=username;
    }
    const operationId=inviteAttempt.id;
    action(async()=>{
      clearInvite();inviteSay('Подготавливаем приглашение…');
      try{
        const result=await ownerCall('create',{username,password,operationId});
        if(!validToken(result.token))throw Error();
        const link=new URL(registrationUrl);link.hash=new URLSearchParams({invite:result.token}).toString();
        clearInviteAttempt();
        $('inviteLink').value=link.href;$('newInvite').hidden=false;
        await updateInvites().catch(()=>{});
        inviteSay('Ссылка готова. Передайте её лично, а пароль сообщите отдельно. Повторно посмотреть ссылку нельзя.');
      }catch(e){
        await updateInvites().catch(()=>{});
        inviteSay(e?.status===403?'Недостаточно прав для создания приглашения.':e?.status===429?'Слишком много попыток. Подождите и повторите с тем же логином и точно тем же паролем.':e?.status===400&&e.message==='Настройки проекта не приняли пароль.'?'Настройки проекта не приняли пароль. Задайте другой пароль.':'Создание не подтверждено. Повторите с тем же логином и точно тем же паролем. Если вы обновили страницу, сначала проверьте список приглашений.');
      }
    });
  };
  $('newInviteAttempt').onclick=()=>{
    if(!ownerInvites||busy||!inviteAttempt||!window.confirm('Начать новый запрос? Если прежняя подготовка осталась незавершённой, отзовите её в списке перед повторным использованием того же логина.'))return;
    clearInviteAttempt();clearInvite();editorButtons();inviteSay('Готово к новому запросу.');$('inviteUsername').focus();
  };
  window.addEventListener('pagehide',()=>{clearInvitePasswords();clearInvite();});
  $('copyInvite').onclick=async()=>{
    const field=$('inviteLink');
    if(!ownerInvites||!field.value)return;
    try{await navigator.clipboard.writeText(field.value);inviteSay('Ссылка скопирована.');}
    catch{field.select();inviteSay('Скопируйте выделенную ссылку вручную.');}
  };
  $('loginForm').onsubmit=event=>{event.preventDefault();action(async()=>{say('Входим…');const pwd=$('editorPassword');
    try{
      if(invitesEnabled&&$('loginMode').value==='login')await store.signInByUsername($('editorLogin').value.trim(),pwd.value);
      else await store.signIn($('editorEmail').value.trim(),pwd.value);
    }finally{pwd.value='';}
    await refresh();say(editing?'Вход выполнен.':$('editorIdentity').textContent===expiredAccess?expiredAccess:'Нет доступа к редактору.');
  });};
  $('signOut').onclick=()=>action(async()=>{if(copyDirty()&&!window.confirm('Выйти и отбросить правки в копии?'))return;if((copy?keyOf(copy.main)!==publicKey&&keyOf(copy.main)!==savedKey:pending()&&keyOf(layout)!==savedKey)&&!window.confirm('Выйти без сохранения изменений?'))return;await store.signOut();leaveCopy();await refresh();say('Вы вышли из редактора.');});
  $('copyPublicationName').oninput=copyUnloadGuard;
  $('editVersionCopy').onclick=()=>action(async()=>{
    const chosen=selectedRevision();
    if(!editing||!shared||copy||!chosen)return;
    const source=await store.loadVersionCopy(chosen.id);
    if(!source.layout||!source.published_at||String(source.id)!==String(chosen.id))throw Error('Не удалось открыть выбранную версию.');
    const value=normalize(source.layout);
    try{scene.setLayout(value);}
    catch{
      scene.setLayout(layout);scene.select?.(selected);
      say('Не удалось открыть копию: расстановка старой версии несовместима с текущей моделью. Обычный черновик не изменился.');return;
    }
    const initialName=('Копия: '+source.name).slice(0,80);
    copy={id:source.id,name:source.name,publicAt:source.published_at,initialKey:keyOf(value),initialName,main:layout,selected};
    $('copySource').textContent='Исходная версия: '+source.name;
    $('copyPublicationName').value=initialName;
    layout=value;select(selected);scene.select?.(selected);editorButtons();say('Открыта копия. Правки обычного черновика не изменены. Вернуться к нему можно кнопкой ниже.');
    $('copyTitle').scrollIntoView?.({block:'nearest'});
  });
  $('cancelVersionCopy').onclick=()=>{
    if(!copy||busy||(copyDirty()&&!window.confirm('Отбросить изменения в копии и вернуться к черновику?')))return;
    leaveCopy();say('Открыт обычный черновик.');$('editVersionCopy').focus();
  };
  $('publishVersionCopy').onclick=()=>action(async()=>{
    if(!editing||!shared||!copy)return;
    const name=$('copyPublicationName').value.trim();
    if(!name){say('Укажите название новой версии.');return;}
    const rebaseText=copy.changedPublic?'С момента открытия копии другой редактор обновил тур. Новая публикация заменит уже обновлённую расстановку. ':'';
    if(!window.confirm(rebaseText+'Опубликовать копию как «'+name+'»? Посетители увидят новую расстановку. Исходная версия и черновик останутся без изменений.'))return;
    const session=copy, snapshot=structuredClone(layout), key=keyOf(snapshot);
    let result;
    try{result=await store.publishVersionCopy(session.id,session.publicAt,name,snapshot);}
    catch(e){
      if(!e?.conflict){await updateHistory(true);say('Не удалось подтвердить публикацию копии. Копия осталась открыта. Проверьте историю перед повтором.');return;}
      try{
        const published=await store.loadPublished();
        if(published?.updatedAt){publicAt=published.updatedAt;publicKey=keyOf(normalize(published.layout));session.publicAt=publicAt;session.changedPublic=true;await updateHistory(true);}
      }catch{}
      say('В туре уже опубликована другая версия. Копия осталась открыта. Проверьте её перед повторной публикацией.');return;
    }
    if(!result?.layout||!result.updatedAt)throw Error('Не удалось подтвердить публикацию копии. Проверьте историю перед повтором.');
    publicAt=result.updatedAt;publicKey=keyOf(normalize(result.layout));session.publicAt=publicAt;
    await updateHistory(true);
    if(publicKey!==key||keyOf(layout)!==key){
      say('Публикация подтверждена, но в копии есть другие правки. Они остались на плане.');return;
    }
    leaveCopy();say('Копия опубликована новой версией. Исходная версия и обычный черновик не изменились.');
  });
  $('historyList').onchange=showRevision;
  const renameButton=$('renameRevision'), revisionNameInput=$('revisionName');
  renameButton.textContent='Сохранить';
  renameButton.setAttribute('aria-label','Сохранить название версии');
  revisionNameInput.addEventListener('input',editorButtons);
  revisionNameInput.addEventListener('keydown',event=>{
    if(event.key!=='Enter'||event.isComposing||renameButton.disabled)return;
    event.preventDefault();renameButton.click();
  });
  renameButton.onclick=()=>action(async()=>{
    const r=selectedRevision(), name=$('revisionName').value.trim();
    if(!editing||!shared||copy||!r||!name||name===r.name)return;
    try{await store.renameRevision(r.id,name,r.name);}
    catch(e){if(e.conflict)await updateHistory();throw e;}
    await updateHistory();say('Название версии обновлено.');
  });
  $('deleteRevision').onclick=()=>{
    const r=selectedRevision();
    if(busy||!editing||!shared||copy||!r||!publicAt||r.created_at===publicAt)return;
    if(!window.confirm('Удалить версию «'+r.name+'» из истории? Текущая публикация и обычный черновик не изменятся.'))return;
    action(async()=>{
      try{await store.archiveRevision(r.id,publicAt);}
      catch(e){
        if(e?.conflict||e?.archiveCode==='22023'){
          try{
            const live=await store.loadPublished();
            if(live?.updatedAt){publicAt=live.updatedAt;publicKey=keyOf(normalize(live.layout));}
          }catch{}
        }
        if(e?.conflict||e?.archiveCode)await updateHistory(true);
        throw e;
      }
      revisions=revisions.filter(item=>String(item.id)!==String(r.id));
      for(const option of $('historyList').options)if(option.value===String(r.id)){option.remove();break;}
      showRevision();await updateHistory(true);say('Версия удалена из истории. Действующий тур не изменился.');
    });
  };
  $('resetFactory').onclick=()=>{
    if(busy||!editing||!shared||factoryResetBlock())return;
    if(!window.confirm('Опубликовать «Исходную расстановку» для всех посетителей прямо сейчас? Она станет новой текущей версией. Предыдущие версии и обычный черновик останутся без изменений.'))return;
    action(async()=>{
      const before=keyOf(layout), showPublished=savedKey===null&&!pending();
      let result;
      try{result=await store.resetFactory(publicAt);}
      catch(e){
        if(e?.conflict){
          try{
            const live=await store.loadPublished();
            if(live?.updatedAt){publicAt=live.updatedAt;publicKey=keyOf(normalize(live.layout));}
          }catch{}
          await updateHistory(true);
          say('Текущая публикация изменилась. Черновик и правки остались на плане. Проверьте историю перед повтором.');
          return;
        }
        throw e;
      }
      if(!result?.layout||!result.updatedAt)throw Error('Не удалось подтвердить публикацию исходной расстановки. Проверьте историю.');
      const live=normalize(result.layout), nextKey=keyOf(live);
      publicKey=nextKey;publicAt=result.updatedAt;
      if(showPublished&&keyOf(layout)===before)showLayout(live,selected);
      await updateHistory(true);
      say(result.revisionId==null?'Исходная расстановка уже опубликована.':'Исходная расстановка опубликована новой версией. Обычный черновик не изменился.');
    });
  };
  $('restoreRevision').onclick=()=>{
    const r=selectedRevision();
    if(!editing||!shared||busy||copy||!r||r.created_at===publicAt||(pending()&&keyOf(layout)!==savedKey)||retry)return;
    if(!window.confirm('Восстановить «'+r.name+'»? Это сразу опубликует выбранную расстановку для всех посетителей. Черновик останется без изменений.'))return;
    action(async()=>{
      const before=keyOf(layout), showRestored=savedKey===null&&!pending();
      let result;
      try{result=await store.restoreRevision(r.id,publicAt);}
      catch(e){if(e.conflict)await reloadVersions();throw e;}
      if(!result?.layout)throw Error('Не удалось подтвердить восстановление версии.');
      const live=normalize(result.layout);
      publicKey=keyOf(live);publicAt=result.updatedAt;retry=false;
      if(showRestored&&keyOf(layout)===before){layout=live;scene.setLayout(layout);select(selected);}
      await updateHistory(true);say(savedKey===null?'Версия восстановлена и опубликована.':'Версия восстановлена и опубликована. В редакторе по-прежнему открыт сохранённый черновик.');
    });
  };
  $('publish').onclick=()=>action(async()=>{
    if(!editing||copy||(!pending()&&!retry))return;
    const snapshot=structuredClone(layout), key=keyOf(snapshot), name=$('publicationName').value.trim();
    if(shared&&!name){say('Введите название публикации.');setTimeout(()=>$('publicationName').focus(),0);return;}
    const publish=async()=>{
      if(savedKey!==key){
        say('Сохраняем изменения…');
        try{const saved=await store.saveDraft(snapshot,draftAt);savedKey=key;draftAt=saved?.updatedAt??null;}
        catch(e){if(e.conflict){await reloadVersions();say(e.message+' Ваши правки остались на плане.');return;}say('Не удалось сохранить изменения. Публикация не запускалась. Повторите попытку.');return;}
      } else {
        let saved;
        try{saved=await store.loadDraft();}
        catch{say('Не удалось проверить сохранённые изменения. Публикация не запускалась. Повторите попытку.');return;}
        if(!saved?.layout||keyOf(normalize(saved.layout))!==key){
          savedKey=null;
          say('Черновик изменился в другой вкладке или на другом устройстве. Ваши правки остались на плане; проверьте и нажмите ещё раз.');
          return;
        }
        draftAt=saved.updatedAt;
      }
      say('Публикуем расстановку…');
      let result;
      try{result=shared?await store.publishNamed(name,draftAt,publicAt):await store.publishDraft();if(!result?.layout)throw Error();}
      catch(e){if(e.conflict){await reloadVersions();say(e.message+' Ваши правки остались на плане.');return;}retry=true;say('Изменения сохранены, но публикация не подтверждена. Нажмите кнопку ещё раз.');return;}
      publicKey=keyOf(normalize(result.layout));publicAt=result.updatedAt;retry=false;
      if(shared){$('publicationName').value='';await updateHistory(true);}
      if(publicKey!==key){savedKey=null;say('Другой редактор изменил сохранённую версию. Ваши правки остались на плане. Проверьте их перед повторной публикацией.');return;}
      say(pending()?'Опубликована сохранённая версия. Есть более новые изменения.':store.mode==='local'?'Опубликовано в этом браузере.':'Опубликовано. Посетители увидят новую расстановку при открытии или обновлении тура.');
    };
    if(navigator.locks?.request)await navigator.locks.request('primeGym.hall12x20.publish',publish);
    else await publish();
  });
  try { await refresh({publication}); }
  catch(e){
    if(admin) say(e?.message||'Хранилище недоступно.');
    else $('sceneHint').textContent='Хранилище недоступно. Показана исходная планировка.';
  }
}
start().catch(e=>{
  $('progress').hidden=true; console.error(e); $('sceneError').hidden=false;
  $('sceneError').textContent='3D-модель не удалось загрузить. Откройте страницу в браузере с поддержкой WebGL.';
});
