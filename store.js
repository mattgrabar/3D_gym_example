import {supabaseUrl,supabasePublishableKey} from './gym-config.js';
import {invitesEnabled} from './invite-config.js';
const url=supabaseUrl.trim().replace(/\/+$/,''), key=supabasePublishableKey.trim(), table='prime_gym_layouts', prefix='primeGym.hall12x20.v2.';
export const mode=url||key?'supabase':'local';
let library,connection;
function check(){
 let valid=key.startsWith('sb_publishable_');
 if(!valid&&key.split('.').length===3){try{valid=JSON.parse(atob(key.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).role==='anon';}catch{}}
 let endpoint;try{endpoint=new URL(url);}catch{}
 if(!endpoint||endpoint.protocol!=='https:'||endpoint.origin!==url||!valid)throw Error('Нужны URL HTTPS и открытый ключ Supabase.');
}
function client(){
 check();
 library??=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=new URL('./vendor/supabase/supabase.js',import.meta.url).href;s.onload=()=>typeof globalThis.supabase?.createClient==='function'?resolve(globalThis.supabase):reject(Error('Не удалось запустить Supabase.'));s.onerror=()=>reject(Error('Не удалось загрузить Supabase.'));document.head.append(s);}).catch(e=>{library=null;throw e;});
 return connection??=library.then(api=>api.createClient(url,key,{auth:{storageKey:'primeGym.hall12x20.auth.v1',detectSessionInUrl:false}})).catch(e=>{connection=null;throw e;});
}
const row=data=>data?{layout:data.layout,updatedAt:data.updated_at,revisionId:data.revision_id}:null;
const localRead=stage=>JSON.parse(localStorage.getItem(prefix+stage)||'null');
function localWrite(stage,layout){const data={layout,updatedAt:new Date().toISOString()};localStorage.setItem(prefix+stage,JSON.stringify(data));return data;}
export async function loadPublished(){
 if(mode==='local')return localRead('published');check();
 const endpoint=new URL('/rest/v1/'+table,url);endpoint.search=new URLSearchParams({select:'layout,updated_at',stage:'eq.published'});
 let r;try{r=await fetch(endpoint,{headers:{apikey:key,Accept:'application/json'},cache:'no-store',credentials:'omit',signal:globalThis.AbortSignal?.timeout?.(8000)});}catch{throw Error('Нет связи с общей базой.');}
 if(!r.ok)throw Error('Не удалось загрузить общую расстановку ('+r.status+').');
 const data=await r.json();if(!Array.isArray(data)||data.length!==1)throw Error('Общая расстановка ещё не настроена.');
 return row(data[0]);
}
export async function loadDraft(){if(mode==='local')return localRead('draft');const {data,error}=await(await client()).from(table).select('layout,updated_at').eq('stage','draft').maybeSingle();if(error||!data)throw Error('Не удалось загрузить черновик.');return row(data);}
export async function saveDraft(layout,expectedAt){
 if(!layout||typeof layout!=='object'||Array.isArray(layout)||!Object.keys(layout).length||JSON.stringify(layout).length>12000||!Object.entries(layout).every(([id,p])=>/^[-A-Za-z0-9_ ]{1,100}$/.test(id)&&p&&Object.keys(p).length===3&&['x','z','rotation'].every(k=>Object.hasOwn(p,k)&&Number.isFinite(p[k]))))throw Error('Некорректная расстановка.');
 if(mode==='local')return localWrite('draft',layout);
 let query=(await client()).from(table).update({layout}).eq('stage','draft');
 if(expectedAt)query=query.eq('updated_at',expectedAt);
 const {data,error}=await query.select('layout,updated_at').maybeSingle();
 if(expectedAt&&!error&&!data)throw historyFailure({code:'40001'},'');
 if(error||!data)throw Error('Не удалось сохранить общий черновик. Проверьте подключение и права редактора.');
 return row(data);
}
export async function publishDraft(){
 if(mode==='local'){const d=localRead('draft');if(!d)throw Error('Сначала сохраните черновик.');return localWrite('published',d.layout);}
 const {data,error}=await(await client()).rpc('prime_gym_publish').maybeSingle();
 if(error||!data)throw Error('Не удалось опубликовать. Проверьте подключение, черновик и права редактора.');
 return row(data);
}
async function editorFor(c,user){
 if(!user?.id)return null;
 if(invitesEnabled){
  const {data,error}=await c.rpc('prime_gym_editor_access').maybeSingle();
  if(error||(data&&typeof data.active!=='boolean'))throw Error('Не удалось проверить доступ к редактору.');
  if(!data)return null;
  const email=typeof user.email==='string'&&!user.email.endsWith('@prime-gym.invalid')?user.email:'';
  return {email,active:data.active,expiresAt:data.expires_at??null,serverTime:data.server_time??null};
 }
 const {data,error}=await c.from('prime_gym_editors').select('user_id').eq('user_id',user.id).maybeSingle();
 if(error)throw Error('Не удалось проверить доступ к редактору.');
 return data?{email:user.email??''}:null;
}
export async function getEditor(){
 if(mode==='local')return {email:''};
 const c=await client();const {data,error}=await c.auth.getUser();
 if(error&&![401,403].includes(error.status)&&error.name!=='AuthSessionMissingError')throw Error('Не удалось проверить вход в редактор.');
 return editorFor(c,data?.user);
}
export async function signIn(email,password){
 if(mode==='local')return getEditor();
 const c=await client();const {data,error}=await c.auth.signInWithPassword({email,password});
 if(error)throw Error(error.code==='invalid_credentials'?'Проверьте почту и пароль.':'Не удалось войти.');
 const editor=await editorFor(c,data?.user);
 if(!editor){await c.auth.signOut({scope:'local'});throw Error('Этой учётной записи не выданы права редактора.');}
 return editor;
}
export async function signOut(){if(mode==='local')return;const {error}=await(await client()).auth.signOut({scope:'local'});if(error)throw Error('Не удалось выйти.');}

function historyFailure(error,message){
 if(error?.code==='40001')return Object.assign(new Error('Версия изменилась в другой вкладке или на другом устройстве.'),{conflict:true});
 return new Error(message);
}
function revisionName(name){
 const clean=name?.trim();
 if(!clean||clean.length>80||/[\u0000-\u001f\u007f]/.test(clean))throw Error('Введите название версии до 80 символов.');
 return clean;
}
async function rpcOne(rpc,args,message){
 const {data,error}=await(await client()).rpc(rpc,args).maybeSingle();
 if(error||!data)throw historyFailure(error,message);
 return data;
}
export async function publishNamed(name,draftAt,publishedAt){
 return row(await rpcOne('prime_gym_publish_named',{p_name:revisionName(name),p_expected_draft_at:draftAt,p_expected_published_at:publishedAt},'Не удалось подтвердить публикацию версии.'));
}
export async function loadHistory(){
 const {data,error}=await(await client()).rpc('prime_gym_history_v2');
 if(error||!Array.isArray(data))throw Error('История публикаций недоступна.');
 return data;
}
export async function renameRevision(id,name,expectedName){
 return rpcOne('prime_gym_rename_revision',{p_id:id,p_name:revisionName(name),p_expected_name:expectedName},'Не удалось переименовать версию.');
}
export async function restoreRevision(id,publishedAt){
 return row(await rpcOne('prime_gym_restore_revision',{p_id:id,p_expected_published_at:publishedAt},'Не удалось подтвердить восстановление версии.'));
}

export async function getNickname(){
 const {data,error}=await(await client()).rpc('prime_gym_get_nickname');
 if(error||(data!==null&&typeof data!=='string'))throw Error('Не удалось загрузить псевдоним.');
 return data;
}
export async function setNickname(nickname){
 const {data,error}=await(await client()).rpc('prime_gym_set_nickname',{p_nickname:nickname.trim()});
 if(error||typeof data!=='string')throw Error('Не удалось сохранить псевдоним. Проверьте его и повторите попытку.');
 return data;
}

export async function loadVersionCopy(id){
 return rpcOne('prime_gym_load_revision',{p_id:id},'Не удалось открыть выбранную версию.');
}
export async function publishVersionCopy(id,publishedAt,name,layout){
 return row(await rpcOne('prime_gym_publish_revision_copy',{
  p_source_id:id,p_expected_published_at:publishedAt,p_name:revisionName(name),p_layout:layout,
 },'Не удалось подтвердить публикацию копии. Если результат неизвестен, проверьте историю перед повтором.'));
}

export async function archiveRevision(id,publishedAt){
 const {data,error}=await(await client()).rpc('prime_gym_archive_revision',{
  p_id:id,p_expected_published_at:publishedAt,
 }).maybeSingle();
 if(error?.code==='22023')throw Object.assign(Error('Нельзя удалить текущую опубликованную версию.'),{archiveCode:error.code});
 if(error?.code==='P0002')throw Object.assign(Error('Этой версии больше нет в истории.'),{archiveCode:error.code});
 if(error||!data)throw historyFailure(error,'Не удалось подтвердить удаление. Обновите список версий.');
 return data;
}

export async function inviteAccessToken(){
 const {data,error}=await(await client()).auth.getSession();
 if(error||!data?.session?.access_token)throw Error('Войдите в редактор.');
 return data.session.access_token;
}
export async function signInByUsername(username,password){
 const {inviteCall,validUsername}=await import('./invite-api.js');
 const login=username.replace(/[A-Z]/g,letter=>letter.toLowerCase());
 if(!validUsername(login))throw Error('Проверьте логин и пароль.');
 const c=await client();
 const tokens=await inviteCall('sign-in',{username:login,password});
 if(typeof tokens.access_token!=='string'||typeof tokens.refresh_token!=='string')throw Error('Не удалось войти.');
 const {data,error}=await c.auth.setSession({access_token:tokens.access_token,refresh_token:tokens.refresh_token});
 if(error)throw Error('Не удалось войти.');
 const editor=await editorFor(c,data?.user);
 if(!editor){await c.auth.signOut({scope:'local'});throw Error('Этой учётной записи не выданы права редактора.');}
 return editor;
}

export async function resetFactory(publishedAt){
 return row(await rpcOne('prime_gym_reset_factory',{
  p_expected_published_at:publishedAt,
 },'Не удалось подтвердить публикацию исходной расстановки. Проверьте историю перед повтором.'));
}
