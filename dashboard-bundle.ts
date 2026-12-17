type Obj = Record<string,unknown>;
type Config = {url:string; service:string; publicKey:string; origins:string[]; mode?:string; publicOptIn?:string; ratePolicy?:string; smokeKey?:string};
const NAME=/^[a-z][a-z0-9_]{2,31}$/, TOKEN=/^[a-f0-9]{64}$/, UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const unavailable='Сервис временно недоступен. Повторите попытку.', badLogin='Неверный логин или пароль.', badInvite='Приглашение недействительно или недоступно.';
const obj=(x:unknown):Obj=>x&&typeof x==='object'&&!Array.isArray(x)?x as Obj:{};
const row=(x:unknown)=>obj(Array.isArray(x)?x[0]:x);
const str=(x:unknown)=>typeof x==='string'?x:'';
const uid=(x:unknown)=>str(obj(x).id||obj(obj(x).user).id);
const OWNER_NAME=/^[A-Za-z]{3,20}$/;
const ownerPassword=(value:string)=>Array.from(value).length>=8&&bytes(value).length<=72;
const inputPassword=(value:string)=>value.length>0&&bytes(value).length<=72;
const asciiLower=(value:string)=>value.replace(/[A-Z]/g,c=>c.toLowerCase());
const alias=(invite:string)=>'prime-editor-'+invite+'@prime-gym.invalid';
function matchesProvisioned(value:unknown,id:string,invite:string,username?:string){
  const outer=obj(value);
  const user=typeof outer.id==='string'?outer:obj(outer.user), meta=obj(user.app_metadata);
  const name=str(meta.prime_username);
  return uid(user)===id&&user.email===alias(invite)&&meta.prime_invite_id===invite&&
    meta.prime_flow==='owner_selected'&&NAME.test(name)&&(username===undefined||name===username);
}
const bytes=(s:string)=>new TextEncoder().encode(s);
const PAGES_ORIGIN='https://mattgrabar.github.io';
function isProjectOrigin(base:string){
  try{const u=new URL(base);return u.origin===base&&u.protocol==='https:'&&/^[a-z0-9]+[.]supabase[.]co$/.test(u.hostname)&&!u.port;}catch{return false;}
}
function matchSmoke(actual:string,expected:string){
  if(!TOKEN.test(actual)||!TOKEN.test(expected))return false;
  let mismatch=0;
  for(let i=0;i<64;i++)mismatch|=actual.charCodeAt(i)^expected.charCodeAt(i);
  return mismatch===0;
}
const hex=(b:Uint8Array)=>Array.from(b,n=>n.toString(16).padStart(2,'0')).join('');
async function parse(req:Request){
  if(!req.body||Number(req.headers.get('Content-Length')||0)>4096)throw Error();
  const stream=req.body.getReader(), out=new Uint8Array(4096);
  let at=0;
  try{while(true){const {done,value}=await stream.read();if(done)break;if(at+value.length>out.length){void stream.cancel().catch(()=>{});throw Error();}out.set(value,at);at+=value.length;}}
  finally{stream.releaseLock();}
  return obj(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(out.subarray(0,at))));
}
function inviteHandler(cfg:Config, deps:{fetch?:typeof fetch; random?:Crypto}={}){
  const send=deps.fetch||fetch, crypt=deps.random||crypto, base=cfg.url.replace(/\/+$/,'');
  const ready=isProjectOrigin(base)&&cfg.service.length>0&&cfg.publicKey.length>0&&
    cfg.service!==cfg.publicKey&&cfg.origins.length===1&&cfg.origins[0]===PAGES_ORIGIN&&
    cfg.ratePolicy==='global-handle-v1'&&(
      cfg.mode==='smoke'?TOKEN.test(cfg.smokeKey||'')&&cfg.smokeKey!==cfg.service&&cfg.smokeKey!==cfg.publicKey:
      cfg.mode==='production'&&cfg.publicOptIn==='enable-public-invites'
    );
  const publicHeaders={'apikey':cfg.publicKey,'Content-Type':'application/json'};
  const serviceHeaders={'apikey':cfg.service,'Authorization':'Bearer '+cfg.service,'Content-Type':'application/json'};
  const hash=async(s:string)=>hex(new Uint8Array(await crypt.subtle.digest('SHA-256',bytes(s))));
  let hmacKey:Promise<CryptoKey>|undefined;
  const derive=async(domain:string,value:string)=>hex(new Uint8Array(await crypt.subtle.sign('HMAC',
    await(hmacKey??=crypt.subtle.importKey('raw',bytes(cfg.service),{name:'HMAC',hash:'SHA-256'},false,['sign'])),bytes(domain+':'+value))));
  const bucketHash=(value:string)=>derive('prime-gym-ratelimit',value);
  async function json(path:string,headers:Record<string,string>,body?:Obj){
    const r=await send(base+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(7000),redirect:'error'});
    let value:unknown=null;try{value=await r.json();}catch{}
    return {ok:r.ok,status:r.status,value};
  }
  const rpc=(s:string,p:Obj)=>json('/rest/v1/rpc/'+s,serviceHeaders,p);
  let settingsCache:{ok:boolean;until:number}|undefined, settingsCheck:Promise<boolean>|undefined;
  function productionAuthReady(){
    if(settingsCache&&Date.now()<settingsCache.until)return Promise.resolve(settingsCache.ok);
    return settingsCheck??=(async()=>{
      let ok=false;
      try{
        const result=await json('/auth/v1/settings',publicHeaders), settings=obj(result.value), external=obj(settings.external);
        ok=result.ok&&settings.disable_signup===true&&external.email===true&&external.anonymous_users===false&&(!Object.hasOwn(external,'anonymous')||external.anonymous===false);
      }catch{}
      settingsCache={ok,until:Date.now()+(ok?10000:3000)};
      return ok;
    })().finally(()=>{settingsCheck=undefined;});
  }
  const credentials=(email:string,password:string)=>json('/auth/v1/token?grant_type=password',publicHeaders,{email,password});
  return async(req:Request)=>{
    const origin=req.headers.get('Origin');
    const headers=new Headers({'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','Vary':'Origin','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
    if(origin&&cfg.origins.includes(origin)){
      headers.set('Access-Control-Allow-Origin',origin);headers.set('Access-Control-Allow-Methods','POST, OPTIONS');
      headers.set('Access-Control-Allow-Headers','authorization, apikey, content-type, x-client-info');
    }
    const ok=(x:Obj)=>new Response(JSON.stringify(x),{status:200,headers});
    const fail=(status:number,error:string)=>new Response(JSON.stringify({error}),{status,headers});
    if(origin&&!cfg.origins.includes(origin))return fail(403,'Недоступно.');
    if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
    if(req.method!=='POST')return fail(405,'Используйте POST.');
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('Content-Type')||''))return fail(415,'Требуется JSON.');
    if(!ready)return fail(503,unavailable);
    let p:Obj;try{p=await parse(req);}catch{return fail(400,'Некорректный запрос.');}
    try{
      const a=p.action;
      if(a!=='create'&&a!=='list'&&a!=='revoke'&&a!=='sign-in'&&a!=='redeem')return fail(400,'Некорректное действие.');
      if(cfg.mode==='production'&&!await productionAuthReady())return fail(503,unavailable);
      if(cfg.mode==='smoke'&&(a==='create'||a==='revoke'))return fail(503,unavailable);
      async function rate(bucket:string,limit:number){
        const r=await rpc('prime_invite_rate_limit',{p_bucket:await bucketHash(bucket),p_window_seconds:300,p_limit:limit});
        if(!r.ok||typeof r.value!=='boolean')throw Error();return r.value;
      }
      const limited=()=>fail(429,'Слишком много попыток. Попробуйте позже.');
      if(a==='create'||a==='list'||a==='revoke'){
        const Authorization=req.headers.get('Authorization')||'';
        if(!/^Bearer [^\s]+$/i.test(Authorization))return fail(401,'Войдите как владелец.');
        if(!await rate('owner:'+a+':global',30))return limited();
        const who=await json('/auth/v1/user',{...publicHeaders,Authorization}), owner=uid(who.value);
        if(!who.ok||!UUID.test(owner))return fail(401,'Войдите как владелец.');
        if(!await rate('owner:'+a+':principal:'+owner,12))return limited();
        const ownerError=(status:number)=>status>=500?fail(503,unavailable):fail(403,'Действие доступно только владельцу.');
        if(a==='list'){
          const r=await rpc('prime_owner_list_signups',{p_owner_id:owner});
          if(!r.ok||!Array.isArray(r.value))return ownerError(r.status);
          const invites=r.value.map(row).filter(x=>UUID.test(str(x.invite_id))).map(x=>{
            const username=str(x.username), status=str(x.status);
            return {id:x.invite_id,username:NAME.test(username)?username:null,createdAt:str(x.created_at),expiresAt:str(x.expires_at),
              status:['provisioning','active','pending','used','expired','revoked'].includes(status)?status:'unavailable'};
          });
          return ok({invites});
        }
        if(a==='revoke'){
          const id=str(p.inviteId);
          if(!UUID.test(id))return fail(400,'Некорректное приглашение.');
          const r=await rpc('prime_owner_revoke_invite',{p_owner_id:owner,p_invite_id:id});
          if(!r.ok)return ownerError(r.status);
          return r.value===true?ok({ok:true}):fail(409,'Приглашение недоступно для отзыва. Если идёт регистрация, попробуйте немного позже.');
        }
        const ttl=p.ttlSeconds??86400;
        if(typeof ttl!=='number'||!Number.isInteger(ttl)||ttl<300||ttl>86400)return fail(400,'Неверный срок приглашения.');
        const rawUsername=str(p.username),password=str(p.password),operationId=str(p.operationId);
        if(!UUID.test(operationId)||!OWNER_NAME.test(rawUsername)||!ownerPassword(password))
          return fail(400,'Логин: от 3 до 20 латинских букв. Пароль: от 8 символов, не больше 72 байт.');
        const username=asciiLower(rawUsername);
        const token=await derive('prime-gym-owner-invite-v1',JSON.stringify([base,owner.toLowerCase(),operationId.toLowerCase(),username]));
        const seed={p_owner_id:owner,p_token_hash:await hash(token),p_operation_id:operationId,p_username:username,p_ttl_seconds:ttl};
        const prepared=await rpc('prime_owner_prepare_signup',seed);
        if(!prepared.ok)return prepared.status===403?ownerError(403):prepared.status>=500?fail(503,unavailable):fail(409,'Не удалось подготовить приглашение. Проверьте логин или повторите ту же операцию.');
        const reservation=row(prepared.value), invite=str(reservation.invite_id), expiresAt=str(reservation.expires_at);
        if(!UUID.test(invite)||!expiresAt)return fail(409,'Приглашение недоступно. Проверьте логин или повторите ту же операцию.');
        const email=alias(invite);
        let id=str(reservation.provisional_user_id), requiresProof=Boolean(id);
        if(!id){
          const created=await json('/auth/v1/admin/users',serviceHeaders,{email,password,email_confirm:true,
            app_metadata:{prime_invite_id:invite,prime_username:username,prime_flow:'owner_selected'}});
          if(created.ok){
            id=uid(created.value);
            if(!UUID.test(id)||!matchesProvisioned(created.value,id,invite,username))return fail(503,unavailable);
          }else{
            const authError=obj(created.value);
            if(created.status>=400&&created.status<500&&(authError.code==='weak_password'||authError.error_code==='weak_password'))
              return fail(400,'Настройки проекта не приняли пароль.');
            // A concurrent retry or ambiguous Auth response may have created exactly this managed user.
            // Re-read the reservation; never overwrite or delete any Auth identity.
            const recovered=await rpc('prime_owner_prepare_signup',seed);
            const candidate=row(recovered.value);
            id=recovered.ok&&candidate.invite_id===invite?str(candidate.provisional_user_id):'';
            requiresProof=true;
          }
        }
        if(!UUID.test(id))return fail(503,unavailable);
        if(requiresProof){
          const proof=await credentials(email,password);
          if(proof.status===429)return limited();
          if(proof.status>=500)return fail(503,unavailable);
          if(!proof.ok||!matchesProvisioned(proof.value,id,invite,username))return fail(409,'Не удалось подтвердить исходный пароль. Повторите операцию с тем же паролем.');
        }
        const bound=await rpc('prime_owner_bind_signup',{p_token_hash:seed.p_token_hash,p_owner_id:owner,p_operation_id:operationId,p_username:username,p_user_id:id});
        if(!bound.ok||bound.value!==true)return bound.status>=500?fail(503,unavailable):fail(409,'Приглашение недоступно. Ссылка не выдана.');
        return ok({token,expiresAt});
      }
      if(cfg.mode==='smoke'&&(origin||!matchSmoke(req.headers.get('x-prime-smoke-key')||'',cfg.smokeKey||'')))return fail(503,unavailable);
      // Untrusted network headers deliberately never enter rate-limit decisions.
      if(!await rate(a+':global',a==='redeem'?12:40))return limited();
      const username=asciiLower(str(p.username)),password=str(p.password);
      if(a==='sign-in'){
        if(!NAME.test(username)||!inputPassword(password))return fail(401,badLogin);
        if(!await rate(a+':name:'+username,8))return limited();
        if(cfg.mode==='smoke')return fail(401,badLogin);
        const found=await rpc('prime_username_lookup',{p_username:username});
        if(!found.ok)return fail(503,unavailable);
        const u=row(found.value), id=str(u.user_id);
        const email=UUID.test(id)&&str(u.email)?str(u.email):'prime-editor-missing-'+(await hash(username)).slice(0,24)+'@prime-gym.invalid';
        const login=await credentials(email,password), session=obj(login.value);
        if(login.status===429)return limited();
        if(!login.ok||!UUID.test(id)||uid(session)!==id||!str(session.access_token)||!str(session.refresh_token))return fail(401,badLogin);
        return ok({access_token:session.access_token,refresh_token:session.refresh_token});
      }
      const token=str(p.token);
      if(!TOKEN.test(token)||!inputPassword(password)||Object.hasOwn(p,'username'))
        return fail(400,'Проверьте приглашение и пароль, который вы получили от владельца.');
      if(!await rate(a+':token:'+token,5))return limited();
      if(cfg.mode==='smoke')return fail(409,badInvite);
      const claim={p_token_hash:await hash(token),p_lease_id:crypt.randomUUID()};
      const locked=await rpc('prime_invite_claim_signup',claim), record=row(locked.value);
      const invite=str(record.invite_id), id=str(record.user_id);
      if(!locked.ok||!UUID.test(invite)||!UUID.test(id))return locked.status>=500?fail(503,unavailable):fail(409,badInvite);
      const proof=await credentials(alias(invite),password);
      if(proof.status>=500)return fail(503,unavailable);
      if(!proof.ok||!matchesProvisioned(proof.value,id,invite)){
        await rpc('prime_invite_release',claim);
        return proof.status===429?limited():fail(409,badInvite);
      }
      const bind={...claim,p_user_id:id};
      // Exact same lease+user may be retried if the first response was lost; never extend its expiry.
      for(let attempt=0;attempt<2;attempt++){
        try{
          const result=await rpc('prime_invite_activate_signup',bind), expiresAt=str(result.value);
          if(result.ok&&expiresAt&&Number.isFinite(Date.parse(expiresAt)))return ok({ok:true,expiresAt});
          if(result.status<500)return fail(409,badInvite);
        }catch{}
      }
      return fail(503,unavailable);
    }catch{return fail(503,unavailable);}
  };
}
Deno.serve(inviteHandler({
  url:Deno.env.get('SUPABASE_URL')||'',
  service:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',
  publicKey:Deno.env.get('SUPABASE_ANON_KEY')||'',
  mode:Deno.env.get('PRIME_GYM_INVITE_MODE'),
  publicOptIn:Deno.env.get('PRIME_GYM_INVITE_PUBLIC'),
  ratePolicy:Deno.env.get('PRIME_GYM_INVITE_RATE_POLICY'),
  smokeKey:Deno.env.get('PRIME_GYM_INVITE_SMOKE_KEY'),
  origins:(Deno.env.get('PRIME_GYM_ALLOWED_ORIGINS')||'')
    .split(',').map(s=>s.trim()).filter(Boolean)
}));
