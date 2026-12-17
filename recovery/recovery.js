import {supabaseUrl,supabasePublishableKey} from '../gym-config.js';
import {recoveryEnabled,callback} from './config.js';

const payload=window.readRecoveryCallback?.()??{code:'',invalid:false};
const request=document.getElementById('request'), update=document.getElementById('update');
const say=text=>document.getElementById('status').textContent=text;
const key='primeGym.hall12x20.recovery.v1', marker=key+'.started', verifier=key+'-code-verifier';
const expiry=60*60*1000, cooldown=60*1000;
let client, verifiedUser, busy=false;
const memory=new Map();
const storage={
  getItem:name=>name===verifier?localStorage.getItem(name):memory.get(name)??null,
  setItem:(name,value)=>name===verifier?localStorage.setItem(name,value):memory.set(name,value),
  removeItem:name=>name===verifier?localStorage.removeItem(name):memory.delete(name),
};
const wrongLink='Ссылка недействительна или устарела. Запросите новую и откройте её в том же браузере.';
function clientConfig(){
  const url=new URL(supabaseUrl);
  return url.protocol==='https:'&&url.origin===supabaseUrl.replace(/\/$/,'')&&supabasePublishableKey.startsWith('sb_publishable_');
}
async function start(){
  if(!recoveryEnabled||location.href!==callback||!globalThis.crypto?.subtle||!clientConfig()||!globalThis.supabase?.createClient){
    say('Восстановление по почте пока недоступно. За помощью обратитесь к администратору зала.');
    return;
  }
  client=globalThis.supabase.createClient(supabaseUrl,supabasePublishableKey,{auth:{storageKey:key,storage,persistSession:true,autoRefreshToken:false,detectSessionInUrl:false,flowType:'pkce'}});
  if(payload.invalid){say(wrongLink);request.hidden=false;return;}
  if(!payload.code){say('Укажите почту редактора, чтобы запросить ссылку.');request.hidden=false;return;}
  const exchange=async()=>{
    const age=Date.now()-Number(localStorage.getItem(marker));
    if(age<0||age>expiry||!localStorage.getItem(verifier))return;
    localStorage.removeItem(marker);
    const {data,error}=await client.auth.exchangeCodeForSession(payload.code);
    if(error||data?.redirectType!=='PASSWORD_RECOVERY'||!data.session||!data.user?.id)return;
    const result=await client.from('prime_gym_editors').select('user_id').eq('user_id',data.user.id).maybeSingle();
    if(!result.error&&result.data?.user_id===data.user.id)verifiedUser=data.user.id;
  };
  if(navigator.locks?.request)await navigator.locks.request(key,exchange);
  else await exchange();
  if(!verifiedUser){
    try{await client.auth.signOut({scope:'local'});}catch{}
    say(wrongLink);request.hidden=false;return;
  }
  say('Введите новый пароль для входа в редактор.');
  update.hidden=false;update.elements.password.focus();
}
async function act(form, work){
  if(busy)return;
  busy=true;
  const button=form.querySelector('button');button.disabled=true;
  try{await work();}catch{say('Не удалось завершить действие. Попробуйте ещё раз.');}
  finally{busy=false;button.disabled=false;}
}
request.onsubmit=event=>{
  event.preventDefault();
  if(!client)return;
  const reset=async()=>{
    const now=Date.now(), age=now-Number(localStorage.getItem(marker));
    if(age>=0&&age<cooldown){say('Подождите минуту перед повторным запросом.');return;}
    localStorage.setItem(marker,String(now));
    const {error}=await client.auth.resetPasswordForEmail(request.elements.email.value.trim(),{redirectTo:callback});
    if(error)localStorage.removeItem(marker);
    say('Если для этой почты доступно восстановление, придёт письмо со ссылкой. Проверьте также папку «Спам».');
  };
  act(request,()=>navigator.locks?.request?navigator.locks.request(key,reset):reset());
};
update.onsubmit=event=>{
  event.preventDefault();
  if(!verifiedUser||!client)return;
  act(update,async()=>{
    const password=update.elements.password.value;
    if(password!==update.elements.again.value){say('Пароли не совпадают.');return;}
    if(new TextEncoder().encode(password).length>72){say('Пароль слишком длинный.');return;}
    const {data:session}=await client.auth.getSession();
    if(session?.session?.user?.id!==verifiedUser){say(wrongLink);update.hidden=true;request.hidden=false;return;}
    const {error}=await client.auth.updateUser({password});
    if(error){say('Пароль не изменён. Попробуйте другой пароль или запросите новую ссылку.');return;}
    verifiedUser=null;update.reset();update.hidden=true;
    try{await client.auth.signOut({scope:'local'});}catch{}finally{memory.clear();}
    say('Пароль изменён. Вернитесь ко входу и войдите с новым паролем.');
  });
};
start().catch(()=>{say('Не удалось проверить ссылку в этом браузере. Запросите новую ссылку или обратитесь к администратору.');});
