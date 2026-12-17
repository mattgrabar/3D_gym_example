import {supabaseUrl,supabasePublishableKey} from './gym-config.js';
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
const row=data=>data?.layout?{layout:data.layout,updatedAt:data.updated_at}:null;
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
export async function saveDraft(layout){
 if(!layout||typeof layout!=='object'||Array.isArray(layout)||!Object.keys(layout).length||JSON.stringify(layout).length>12000||!Object.entries(layout).every(([id,p])=>/^[-A-Za-z0-9_ ]{1,100}$/.test(id)&&p&&Object.keys(p).length===3&&['x','z','rotation'].every(k=>Object.hasOwn(p,k)&&Number.isFinite(p[k]))))throw Error('Некорректная расстановка.');
 if(mode==='local')return localWrite('draft',layout);
 const {data,error}=await(await client()).from(table).update({layout}).eq('stage','draft').select('layout,updated_at').maybeSingle();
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
