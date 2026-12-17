import test from 'node:test';
import assert from 'node:assert/strict';
import {inviteHandler} from './handler.ts';
const O='https://mattgrabar.github.io', I='83b32c34-429a-4984-8a02-606ef7d23005', U='c7fc5916-b81e-4e16-a4cf-8294e51ff73e';
const T='ab'.repeat(32), P='LocalOnlyPass!1', E='prime-editor-'+I+'@prime-gym.invalid';
const prod={mode:'production',publicOptIn:'enable-public-invites',ratePolicy:'global-handle-v1'};
const smokeKey=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
function setup(alternate:Record<string,[number,unknown]>={},override:Record<string,unknown>={}){
 const calls:Array<{action:string,headers:Headers,body:Record<string,unknown>}>=[];
 const routes:Record<string,[number,unknown]>={
  settings:[200,{disable_signup:true,external:{email:true,anonymous:false}}],
  prime_invite_rate_limit:[200,true],user:[200,{id:U}],
  prime_owner_create_invite:[200,'2026-12-18T10:00:00Z'],
  prime_owner_list_invites:[200,[{invite_id:I,expires_at:'soon',status:'active',token_hash:'must not leak'}]],
  prime_owner_revoke_invite:[200,true],prime_invite_claim:[200,[{invite_id:I}]],
  prime_invite_provisional:[200,[]],users:[200,{id:U}],prime_invite_finalize:[200,true],
  prime_invite_status:[200,true],prime_invite_release:[200,true],
  prime_username_lookup:[200,[{user_id:U,email:E}]],
  token:[200,{user:{id:U,email:E},access_token:'access',refresh_token:'refresh'}],...alternate
 };
 const handler=inviteHandler({url:'https://test.supabase.co',service:'service-only',publicKey:'public',origins:[O],...prod,...override},{fetch:async(input,init)=>{
   const action=new URL(String(input)).pathname.split('/').at(-1)!;
   calls.push({action,headers:new Headers(init?.headers),body:JSON.parse(String(init?.body||'{}'))});
   const [status,data]=routes[action]||[500,null];return Response.json(data,{status});
 }});
 return {calls,send:(body:unknown,origin=O,extra:Record<string,string>={})=>handler(new Request('https://test.invalid/function',{method:'POST',
  headers:{...(origin?{Origin:origin}:{}),Authorization:'Bearer signed-user','Content-Type':'application/json',...extra},body:JSON.stringify(body)}))};
}
const redeem={action:'redeem',token:T,username:'test_editor',password:P};
const signin={...redeem,action:'sign-in'};
test('create validates owner bearer and stores only SHA-256',async()=>{
 const {calls,send}=setup();const r=await send({action:'create'});assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');
 const {token}=await r.json();assert.match(token,/^[a-f0-9]{64}$/);assert.deepEqual(calls.map(x=>x.action),['settings','prime_invite_rate_limit','user','prime_invite_rate_limit','prime_owner_create_invite']);
 assert.equal(calls[2].headers.get('Authorization'),'Bearer signed-user');
 assert.equal(calls[4].headers.get('Authorization'),'Bearer service-only');assert.equal(calls[4].body.p_owner_id,U);
 assert.notEqual(calls[4].body.p_token_hash,token);assert.match(String(calls[4].body.p_token_hash),/^[a-f0-9]{64}$/);
});
test('non-owner cannot create; blocked origin does not call backend',async()=>{
 const {calls,send}=setup({prime_owner_create_invite:[403,null]});
 assert.equal((await send({action:'create'},'https://unknown.invalid')).status,403);assert.equal(calls.length,0);
 assert.equal((await send({action:'create'})).status,403);
});
test('owner list minimizes info and revoke reply is safe',async()=>{
 const {send}=setup();const l=await (await send({action:'list'})).json();
 assert.equal(l.invites[0].id,I);assert(!Object.hasOwn(l.invites[0],'token_hash'));
 assert.deepEqual(await (await send({action:'revoke',inviteId:I})).json(),{ok:true});
});
test('redeem creates one verified Auth user and completes exact user ID',async()=>{
 const {calls,send}=setup();assert.deepEqual(await (await send(redeem)).json(),{ok:true});
 const auth=calls.find(c=>c.action==='users')!;
 assert.equal(auth.body.email,E);assert.equal(auth.body.email_confirm,true);
 assert.deepEqual(auth.body.app_metadata,{prime_invite_id:I,prime_username:'test_editor'});
 assert.equal(calls.find(c=>c.action==='prime_invite_finalize')!.body.p_user_id,U);
 assert(!calls.some(c=>c.action==='prime_invite_claim'&&JSON.stringify(c.body).includes(T)));
});
test('used invitation creates no user and uncertain finalize confirms exact claim',async()=>{
 let {calls,send}=setup({prime_invite_claim:[200,[]]});
 assert.equal((await send(redeem)).status,409);assert(!calls.some(c=>c.action==='users'));
 ({calls,send}=setup({prime_invite_finalize:[503,null]}));
 assert.equal((await send(redeem)).status,200);assert(calls.some(c=>c.action==='prime_invite_status'));
});
test('provisional recovery requires original password',async()=>{
 const {calls,send}=setup({prime_invite_provisional:[200,[{user_id:U}]],token:[400,{}]});
 assert.equal((await send(redeem)).status,409);assert(!calls.some(c=>c.action==='users'||c.action==='prime_invite_finalize'));
});
test('wrong and missing usernames have uniform reply; rate-limit short circuits',async()=>{
 const bad=await setup({token:[400,{}]}).send(signin), missing=await setup({prime_username_lookup:[200,[]],token:[400,{}]}).send(signin);
 assert.equal(bad.status,401);assert.equal(missing.status,401);assert.deepEqual(await bad.json(),await missing.json());
 const limited=setup({prime_invite_rate_limit:[200,false]});assert.equal((await limited.send(signin)).status,429);assert.equal(limited.calls.length,2);
});
test('normal sign-in returns only user session tokens',async()=>{
 assert.deepEqual(await (await setup().send(signin)).json(),{access_token:'access',refresh_token:'refresh'});
});

test('configuration is fail-closed and makes no service calls',async()=>{
 for(const bad of [{mode:undefined},{mode:'other'},{publicOptIn:undefined},{ratePolicy:undefined},{ratePolicy:'trusted-forwarded'},{origins:[]},{url:'http://test.supabase.co'},{mode:'smoke',smokeKey:'short'}]){
  const h=setup({},bad);
  assert.equal((await h.send(signin,'')).status,503);
  assert.equal((await h.send({action:'list'},'')).status,503);
  assert.equal(h.calls.length,0);
 }
});
test('smoke only accepts its private server header, no origin, no account on invalid token',async()=>{
 const h=setup({prime_invite_claim:[200,[]]},{mode:'smoke',smokeKey,publicOptIn:undefined});
 assert.equal((await h.send(redeem,'',{'x-prime-smoke-key':'wrong'})).status,503);
 assert.equal((await h.send(redeem,O,{'x-prime-smoke-key':smokeKey})).status,503);
 assert.equal(h.calls.length,0);
 assert.equal((await h.send(redeem,'',{'x-prime-smoke-key':smokeKey})).status,409);
 assert.deepEqual(h.calls.map(x=>x.action),['prime_invite_rate_limit','prime_invite_rate_limit','prime_invite_rate_limit']);
});
test('production budgets ignore client network headers and contain no raw identifiers',async()=>{
 const h=setup(), h2=setup();
 assert.equal((await h.send(signin,O,{'x-forwarded-for':'192.0.2.1','x-real-ip':'192.0.2.1'})).status,200);
 assert.equal((await h2.send(signin,O,{'x-forwarded-for':'192.0.2.99','x-real-ip':'192.0.2.99'})).status,200);
 assert.deepEqual(h.calls.map(x=>x.action),['settings','prime_invite_rate_limit','prime_invite_rate_limit','prime_username_lookup','token']);
 assert.deepEqual(h.calls.slice(1,3).map(x=>x.body),h2.calls.slice(1,3).map(x=>x.body));
 for(const item of h.calls.slice(1,3)){
  assert.match(String(item.body.p_bucket),/^[0-9a-f]{64}$/);
  assert(!JSON.stringify(item.body).includes('test_editor'));
  assert(!JSON.stringify(item.body).includes('192.0.2.'));
 }
 const full=setup({prime_invite_rate_limit:[200,false]});
 assert.equal((await full.send({action:'list'})).status,429);
 assert.deepEqual(full.calls.map(x=>x.action),['settings','prime_invite_rate_limit']);
});

test('production refuses unknown or unsafe Auth settings',async()=>{
 for(const bad of [
  [200,{disable_signup:false,external:{email:true,anonymous:false}}],
  [200,{disable_signup:true,external:{email:false,anonymous:false}}],
  [200,{disable_signup:true,external:{email:true,anonymous:true}}],
  [200,{disable_signup:true,external:{email:true}}],
  [503,{}],
 ] as Array<[number,unknown]>){
  const h=setup({settings:bad});
  for(const payload of [{action:'create'},{action:'list'},{action:'revoke',inviteId:I},signin,redeem]){
   assert.equal((await h.send(payload)).status,503);
  }
  assert.deepEqual(h.calls.map(x=>x.action),['settings']);
  assert.equal(h.calls[0].headers.get('apikey'),'public');
  assert.equal(h.calls[0].headers.get('authorization'),null);
 }
});
test('smoke can only list after owner authorization and cannot return sessions or claim accounts',async()=>{
 const h=setup({},{mode:'smoke',smokeKey,publicOptIn:undefined});
 assert.equal((await h.send({action:'create'})).status,503);
 assert.equal((await h.send({action:'revoke',inviteId:I})).status,503);
 assert.equal(h.calls.length,0);
 assert.equal((await h.send({action:'list'})).status,200);
 const signed=await h.send(signin,'',{'x-prime-smoke-key':smokeKey});
 assert.equal(signed.status,401);
 assert.equal(Object.hasOwn(await signed.json(),'access_token'),false);
 assert.equal((await h.send(redeem,'',{'x-prime-smoke-key':smokeKey})).status,409);
 assert(h.calls.some(x=>x.action==='prime_owner_list_invites'));
 assert(!h.calls.some(x=>['settings','prime_invite_claim','users','token','prime_username_lookup'].includes(x.action)));
});
