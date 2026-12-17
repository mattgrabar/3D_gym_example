import test from 'node:test';
import assert from 'node:assert/strict';
import {inviteHandler} from './handler.ts';
const O='https://mattgrabar.github.io', I='83b32c34-429a-4984-8a02-606ef7d23005', U='c7fc5916-b81e-4e16-a4cf-8294e51ff73e';
const OP='ac69f847-b8ad-426d-abef-d6afcf15ab31', T='ab'.repeat(32), P='abcdefgh';
const X='2026-12-18T10:00:00Z', E='prime-editor-'+I+'@prime-gym.invalid', N='tester';
const USER={id:U,email:E,app_metadata:{prime_invite_id:I,prime_username:N,prime_flow:'owner_selected'}};
const prod={mode:'production',publicOptIn:'enable-public-invites',ratePolicy:'global-handle-v1'};
const smokeKey=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
type Result=[number,unknown]|Error;
function setup(alternate:Record<string,Result|Result[]>={},override:Record<string,unknown>={}){
 const calls:Array<{action:string,headers:Headers,body:Record<string,unknown>}>=[];
 const routes:Record<string,Result|Result[]>={
  settings:[200,{disable_signup:true,external:{email:true,anonymous_users:false}}],
  prime_invite_rate_limit:[200,true],user:[200,{id:U}],
  prime_owner_prepare_signup:[200,[{invite_id:I,expires_at:X,provisional_user_id:null}]],
  prime_owner_bind_signup:[200,true],
  prime_owner_list_signups:[200,[{invite_id:I,username:N,created_at:X,expires_at:X,status:'provisioning',token_hash:'must not leak',auth_user_id:U,password:P}]],
  prime_owner_revoke_invite:[200,true],prime_invite_claim_signup:[200,[{invite_id:I,user_id:U}]],
  users:[200,USER],prime_invite_activate_signup:[200,X],prime_invite_release:[200,true],
  prime_username_lookup:[200,[{user_id:U,email:E}]],
  token:[200,{user:USER,access_token:'access',refresh_token:'refresh'}],...alternate
 };
 const handler=inviteHandler({url:'https://test.supabase.co',service:'service-only',publicKey:'public',origins:[O],...prod,...override},{fetch:async(input,init)=>{
   const action=new URL(String(input)).pathname.split('/').at(-1)!;
   calls.push({action,headers:new Headers(init?.headers),body:JSON.parse(String(init?.body||'{}'))});
   let route=routes[action]||[500,null];
   if(Array.isArray(route)&&typeof route[0]!=='number')route=(route as Result[]).shift()||[500,null];
   if(route instanceof Error)throw route;
   const [status,data]=route as [number,unknown];return Response.json(data,{status});
 }});
 return {calls,send:(body:unknown,origin=O,extra:Record<string,string>={})=>handler(new Request('https://test.invalid/function',{method:'POST',
  headers:{...(origin?{Origin:origin}:{}),Authorization:'Bearer signed-user','Content-Type':'application/json',...extra},body:JSON.stringify(body)}))};
}
const create={action:'create',username:N,password:P,operationId:OP};
const redeem={action:'redeem',token:T,password:P};
const signin={action:'sign-in',username:N,password:P};
test('owner create persists only token hash, creates exactly managed native Auth identity, then binds',async()=>{
 const {calls,send}=setup();const r=await send(create);assert.equal(r.status,200);
 const data=await r.json();assert.deepEqual(Object.keys(data).sort(),['expiresAt','token']);assert.match(data.token,/^[a-f0-9]{64}$/);
 assert.deepEqual(calls.map(x=>x.action),['settings','prime_invite_rate_limit','user','prime_invite_rate_limit','prime_owner_prepare_signup','users','prime_owner_bind_signup']);
 assert.equal(calls[2].headers.get('Authorization'),'Bearer signed-user');
 const [prepared,native,bound]=calls.slice(4);
 assert.equal(prepared.body.p_owner_id,U);assert.equal(prepared.body.p_operation_id,OP);
 assert.notEqual(prepared.body.p_token_hash,data.token);assert.match(String(prepared.body.p_token_hash),/^[a-f0-9]{64}$/);
 assert.deepEqual(native.body,{email:E,password:P,email_confirm:true,app_metadata:USER.app_metadata});
 assert.deepEqual(bound.body,{p_token_hash:prepared.body.p_token_hash,p_owner_id:U,p_operation_id:OP,p_username:N,p_user_id:U});assert(!calls.filter(x=>x.action!=='users').some(x=>JSON.stringify(x.body).includes(P)));
 assert(!calls.some(x=>x.action==='prime_invite_activate_signup'));
});
test('same idempotency key derives same exact token, retry proves original password, invalidated bind never emits link',async()=>{
 const first=await (await setup().send(create)).json();
 const existing=[200,[{invite_id:I,expires_at:X,provisional_user_id:U}]] as [number,unknown];
 const retry=setup({prime_owner_prepare_signup:existing});
 const second=await (await retry.send(create)).json();
 assert.equal(first.token,second.token);assert(!retry.calls.some(x=>x.action==='users'));
 assert(retry.calls.some(x=>x.action==='token'));
 const denied=setup({prime_owner_prepare_signup:existing,token:[400,{}]});
 assert.equal((await denied.send({...create,password:'DifferentPass88!'})).status,409);
 assert(!denied.calls.some(x=>x.action==='prime_owner_bind_signup'));
 const revoked=setup({prime_owner_prepare_signup:existing,prime_owner_bind_signup:[200,false]});
 assert.equal((await revoked.send(create)).status,409);
});
test('ambiguous Auth creation does not issue link; duplicate on retry reconciles exact provisional only',async()=>{
 const lost=setup({users:new Error('transport')});
 assert.equal((await lost.send(create)).status,503);
 assert(!lost.calls.some(x=>x.action==='prime_owner_bind_signup'));
 const duplicate=setup({
  prime_owner_prepare_signup:[[200,[{invite_id:I,expires_at:X}]],[200,[{invite_id:I,expires_at:X,provisional_user_id:U}]]],
  users:[422,{}],
 });
 assert.equal((await duplicate.send(create)).status,200);
 assert.equal(duplicate.calls.filter(x=>x.action==='users').length,1);
 assert(duplicate.calls.some(x=>x.action==='token'));
 const wrong=setup({users:[200,{...USER,app_metadata:{...USER.app_metadata,prime_flow:'other'}}]});
 assert.equal((await wrong.send(create)).status,503);
 assert(!wrong.calls.some(x=>x.action==='prime_owner_bind_signup'));
});
test('wrong origin/non-owner or malformed credential shape never creates Auth users',async()=>{
 const bad=setup({prime_owner_prepare_signup:[403,null]});
 assert.equal((await bad.send(create,'https://unknown.invalid')).status,403);assert.equal(bad.calls.length,0);
 assert.equal((await bad.send(create)).status,403);assert(!bad.calls.some(x=>x.action==='users'));
 for(const fields of [{operationId:undefined},{password:'abcdefg'},{username:'a'.repeat(32)}]){
  const h=setup();assert.equal((await h.send({...create,...fields})).status,400);
  assert(!h.calls.some(x=>x.action==='prime_owner_prepare_signup'||x.action==='users'));
 }
});
test('owner list minimizes info and revoke reply is safe',async()=>{
 const {send}=setup();const l=await (await send({action:'list'})).json();
 assert.deepEqual(l.invites,[{id:I,username:N,createdAt:X,expiresAt:X,status:'provisioning'}]);
 assert.deepEqual(await (await send({action:'revoke',inviteId:I})).json(),{ok:true});
});
test('activation only checks reserved native credentials and exact UUID then grants 24h server expiry',async()=>{
 const {calls,send}=setup();assert.deepEqual(await (await send(redeem)).json(),{ok:true,expiresAt:X});
 assert(!calls.some(x=>x.action==='users'||x.action==='prime_owner_bind_signup'));
 const claim=calls.find(x=>x.action==='prime_invite_claim_signup')!;
 assert(!Object.hasOwn(claim.body,'p_username'));
 assert(!JSON.stringify(claim.body).includes(T));
 assert.equal(calls.find(x=>x.action==='prime_invite_activate_signup')!.body.p_user_id,U);
 const malformed=setup();assert.equal((await malformed.send({...redeem,username:'replacement'})).status,400);
 assert(!malformed.calls.some(x=>x.action==='prime_invite_claim_signup'));
});
test('wrong password or wrong Auth metadata never activates; uncertain final retries same lease only',async()=>{
 for(const bad of [[400,{}],[200,{user:{...USER,app_metadata:{...USER.app_metadata,prime_invite_id:OP}}}]] as [number,unknown][]){
  const h=setup({token:bad});assert.equal((await h.send(redeem)).status,409);
  assert(h.calls.some(x=>x.action==='prime_invite_release'));
  assert(!h.calls.some(x=>x.action==='prime_invite_activate_signup'));
 }
 const h=setup({prime_invite_activate_signup:[new Error('lost'),[200,X]]});
 assert.equal((await h.send(redeem)).status,200);
 const tries=h.calls.filter(x=>x.action==='prime_invite_activate_signup');
 assert.equal(tries.length,2);assert.deepEqual(tries[0].body,tries[1].body);
});
test('spent invitation yields generic status, no native auth proof or activation; no username enumeration',async()=>{
 const spent=setup({prime_invite_claim_signup:[200,[]]});
 assert.equal((await spent.send(redeem)).status,409);
 assert(!spent.calls.some(x=>x.action==='token'||x.action==='prime_invite_activate_signup'));
 const bad=await setup({token:[400,{}]}).send(signin),missing=await setup({prime_username_lookup:[200,[]],token:[400,{}]}).send(signin);
 assert.equal(bad.status,401);assert.equal(missing.status,401);assert.deepEqual(await bad.json(),await missing.json());
 const limited=setup({prime_invite_rate_limit:[200,false]});assert.equal((await limited.send(signin)).status,429);
 assert.deepEqual(limited.calls.map(x=>x.action),['settings','prime_invite_rate_limit']);
 assert.deepEqual(await (await setup().send(signin)).json(),{access_token:'access',refresh_token:'refresh'});
});
test('disabled/unsafe settings fail closed, smoke never prepares, binds, claims, or returns any session',async()=>{
 for(const cfg of [{mode:undefined},{publicOptIn:undefined},{ratePolicy:undefined}]){
  const h=setup({},cfg);assert.equal((await h.send(create)).status,503);assert.equal(h.calls.length,0);
 }
 const unsafe=setup({settings:[200,{disable_signup:false,external:{email:true,anonymous_users:false}}]});
 assert.equal((await unsafe.send(create)).status,503);assert.deepEqual(unsafe.calls.map(x=>x.action),['settings']);
 const smoke=setup({},{mode:'smoke',smokeKey,publicOptIn:undefined});
 assert.equal((await smoke.send(create)).status,503);assert.equal(smoke.calls.length,0);
 const extra={'x-prime-smoke-key':smokeKey};
 assert.equal((await smoke.send(redeem,'',extra)).status,409);
 assert.equal((await smoke.send(signin,'',extra)).status,401);
 assert(smoke.calls.every(x=>x.action==='prime_invite_rate_limit'));
});
test('all unsafe Auth setting variants fail before any limiter or account action',async()=>{
 for(const bad of [
  [200,{disable_signup:false,external:{email:true,anonymous_users:false}}],
  [200,{disable_signup:true,external:{email:false,anonymous_users:false}}],
  [200,{disable_signup:true,external:{email:true,anonymous_users:true}}],
  [200,{disable_signup:true,external:{email:true}}],
  [200,{disable_signup:true,external:{email:true,anonymous:false}}],
  [200,{disable_signup:true,external:{email:true,anonymous_users:'false'}}],
  [200,{disable_signup:true,external:{email:true,anonymous_users:false,anonymous:true}}],
  [200,{disable_signup:true,external:{email:true,anonymous_users:false,anonymous:null}}],
  [200,{disable_signup:true,external:{email:true,anonymous_users:true,anonymous:false}}],
  [503,{}], new Error('test network refusal'),
 ] as Result[]){
  const h=setup({settings:bad});
  for(const payload of [create,{action:'list'},{action:'revoke',inviteId:I},signin,redeem]){
   assert.equal((await h.send(payload)).status,503);
  }
  assert.deepEqual(h.calls.map(x=>x.action),['settings']);
  assert.equal(h.calls[0].headers.get('apikey'),'public');
  assert.equal(h.calls[0].headers.get('authorization'),null);
 }
});
test('origin allowlist prevents backend requests and does not expose smoke header',async()=>{
 const smoke=setup({},{mode:'smoke',smokeKey,publicOptIn:undefined});
 const browser=await smoke.send(redeem,O,{'x-prime-smoke-key':smokeKey});
 assert.equal(browser.status,503);assert.equal(browser.headers.get('Access-Control-Allow-Origin'),O);
 assert(!browser.headers.get('Access-Control-Allow-Headers')?.includes('x-prime-smoke-key'));
 const blocked=await smoke.send(redeem,'https://different.invalid');
 assert.equal(blocked.status,403);assert.equal(blocked.headers.get('Access-Control-Allow-Origin'),null);
 assert.equal((await smoke.send(signin,'',{'x-prime-smoke-key':'wrong'})).status,503);
 assert.equal(smoke.calls.length,0);
});
test('untrusted network headers do not affect limiter input and raw request data never enter limiter buckets',async()=>{
 const h=setup(), h2=setup();
 assert.equal((await h.send(redeem,O,{'x-forwarded-for':'192.0.2.1','x-real-ip':'192.0.2.1'})).status,200);
 assert.equal((await h2.send(redeem,O,{'x-forwarded-for':'192.0.2.99','x-real-ip':'192.0.2.99'})).status,200);
 const buckets=(calls:typeof h.calls)=>calls.filter(x=>x.action==='prime_invite_rate_limit').map(x=>x.body);
 assert.deepEqual(buckets(h.calls),buckets(h2.calls));assert.equal(buckets(h.calls).length,2);
 for(const body of buckets(h.calls)){
  assert.match(String(body.p_bucket),/^[0-9a-f]{64}$/);
  for(const raw of [T,N,P,'192.0.2.'])assert(!JSON.stringify(body).includes(raw));
 }
 const limited=setup({prime_invite_rate_limit:[200,false]});
 assert.equal((await limited.send(create)).status,429);
 assert.deepEqual(limited.calls.map(x=>x.action),['settings','prime_invite_rate_limit']);
});
test('missing origin settings, HTTPS control and weak smoke secret make no service calls',async()=>{
 for(const config of [{origins:[]},{url:'http://test.supabase.co'},{mode:'smoke',smokeKey:'short'},{ratePolicy:'not-trusted'}]){
  const h=setup({},config);
  assert.equal((await h.send(create,'')).status,503);
  assert.equal((await h.send(redeem,'')).status,503);
  assert.equal(h.calls.length,0);
 }
});
test('lost admin response then same operation proves original password and never exposes proof tokens',async()=>{
 const h=setup({
  prime_owner_prepare_signup:[[200,[{invite_id:I,expires_at:X}]],[200,[{invite_id:I,expires_at:X,provisional_user_id:U}]]],
  users:new Error('response lost after native creation'),
 });
 assert.equal((await h.send(create)).status,503);
 const retry=await h.send(create), reply=await retry.json();
 assert.equal(retry.status,200);assert.deepEqual(Object.keys(reply).sort(),['expiresAt','token']);
 const prep=h.calls.filter(x=>x.action==='prime_owner_prepare_signup');
 assert.deepEqual(prep[0].body,prep[1].body);
 assert.equal(h.calls.filter(x=>x.action==='users').length,1);
 assert.deepEqual(h.calls.find(x=>x.action==='token')?.body,{email:E,password:P});
 const revoked=setup({prime_owner_prepare_signup:[200,[]]});
 const unavailable=await revoked.send(create);
 assert.equal(unavailable.status,409);
 assert.equal(Object.hasOwn(await unavailable.json(),'token'),false);
 assert(!revoked.calls.some(x=>x.action==='users'||x.action==='prime_owner_bind_signup'));
});

test('owner list denies unauthorized requests and does not trust extra or malformed metadata',async()=>{
 const denied=setup({prime_owner_list_signups:[403,{}]});
 assert.equal((await denied.send({action:'list'})).status,403);
 const h=setup({prime_owner_list_signups:[200,[
  {invite_id:I,username:null,status:'active',expires_at:X,operation_id:OP,token:T},
  {invite_id:U,username:'other@example.invalid',status:'unexpected',expires_at:X,password:P},
 ]]});
 const r=await h.send({action:'list'});
 assert.deepEqual(await r.json(),{invites:[
  {id:I,username:null,createdAt:'',expiresAt:X,status:'active'},
  {id:U,username:null,createdAt:'',expiresAt:X,status:'unavailable'},
 ]});
});

test('actual hosted settings shape is accepted with legacy field absent or explicit false',async()=>{
 for(const external of [{email:true,anonymous_users:false},{email:true,anonymous_users:false,anonymous:false}]){
  const h=setup({settings:[200,{disable_signup:true,external}]});
  const result=await h.send({action:'list'});
  assert.equal(result.status,200);
  assert(h.calls.some(x=>x.action==='prime_owner_list_signups'));
 }
});

test('new owner login accepts only ASCII letters 3–20 and canonicalizes case without changing the owner operation',async()=>{
 const upper=setup(), lower=setup();
 const a=await (await upper.send({...create,username:'TeStEr'})).json();
 const b=await (await lower.send(create)).json();
 assert.equal(a.token,b.token);
 assert.equal(upper.calls.find(x=>x.action==='prime_owner_prepare_signup')?.body.p_username,N);
 for(const username of ['ab','a'.repeat(21),'a1b','a_b','tést','тест']){
  const h=setup();assert.equal((await h.send({...create,username})).status,400);
  assert(!h.calls.some(x=>x.action==='prime_owner_prepare_signup'||x.action==='users'));
 }
});
test('new owner password counts Unicode codepoints, no composition, respects native byte limit',async()=>{
 for(const password of ['abcdefgh','11111111','😀'.repeat(8),'😀'.repeat(18)]){
  const h=setup();assert.equal((await h.send({...create,password})).status,200);
  assert.equal(h.calls.find(x=>x.action==='users')?.body.password,password);
 }
 for(const password of ['😀'.repeat(7),'😀'.repeat(19),'']){
  const h=setup();assert.equal((await h.send({...create,password})).status,400);
  assert(!h.calls.some(x=>x.action==='users'));
 }
});
test('existing sign-in and activation accept unchanged opaque legacy passwords and usernames',async()=>{
 const username='legacy_user_42', password='Legacy!Pass2026';
 const signer=setup();assert.equal((await signer.send({...signin,username:'LEGACY_USER_42',password})).status,200);
 assert.equal(signer.calls.find(x=>x.action==='prime_username_lookup')?.body.p_username,username);
 const oldUser={...USER,app_metadata:{...USER.app_metadata,prime_username:username}};
 for(const opaque of [password,'tiny','abcdefgh']){
  const h=setup({token:[200,{user:oldUser,access_token:'never expose',refresh_token:'never expose'}]});
  assert.deepEqual(await(await h.send({...redeem,password:opaque})).json(),{ok:true,expiresAt:X});
  assert.equal(h.calls.find(x=>x.action==='token')?.body.password,opaque);
 }
});
test('native weak-password refusal returns safe wording and never substitutes credentials',async()=>{
 for(const error of [{code:'weak_password',message:P},{error_code:'weak_password',msg:P}]){
  const h=setup({users:[422,error]});
  const response=await h.send(create);
  assert.equal(response.status,400);
  assert.deepEqual(await response.json(),{error:'Настройки проекта не приняли пароль.'});
  assert.equal(h.calls.filter(x=>x.action==='users').length,1);
  assert(!h.calls.some(x=>x.action==='prime_owner_bind_signup'||x.action==='token'));
 }
});
