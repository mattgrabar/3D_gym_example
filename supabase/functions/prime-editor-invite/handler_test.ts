import test from 'node:test';
import assert from 'node:assert/strict';
import {inviteHandler} from './handler.ts';
const O='https://mattgrabar.github.io', I='83b32c34-429a-4984-8a02-606ef7d23005', U='c7fc5916-b81e-4e16-a4cf-8294e51ff73e';
const T='ab'.repeat(32), P='LocalOnlyPass!1', E='prime-editor-'+I+'@prime-gym.invalid';
function setup(alternate:Record<string,[number,unknown]>={}){
 const calls:Array<{action:string,headers:Headers,body:Record<string,unknown>}>=[];
 const routes:Record<string,[number,unknown]>={
  prime_invite_rate_limit:[200,true],user:[200,{id:U}],
  prime_owner_create_invite:[200,'2026-12-18T10:00:00Z'],
  prime_owner_list_invites:[200,[{invite_id:I,expires_at:'soon',status:'active',token_hash:'must not leak'}]],
  prime_owner_revoke_invite:[200,true],prime_invite_claim:[200,[{invite_id:I}]],
  prime_invite_provisional:[200,[]],users:[200,{id:U}],prime_invite_finalize:[200,true],
  prime_invite_status:[200,true],prime_invite_release:[200,true],
  prime_username_lookup:[200,[{user_id:U,email:E}]],
  token:[200,{user:{id:U,email:E},access_token:'access',refresh_token:'refresh'}],...alternate
 };
 const handler=inviteHandler({url:'https://test.invalid',service:'service-only',publicKey:'public',origins:[O]},{fetch:async(input,init)=>{
   const action=new URL(String(input)).pathname.split('/').at(-1)!;
   calls.push({action,headers:new Headers(init?.headers),body:JSON.parse(String(init?.body||'{}'))});
   const [status,data]=routes[action]||[500,null];return Response.json(data,{status});
 }});
 return {calls,send:(body:unknown,origin=O)=>handler(new Request('https://test.invalid/function',{method:'POST',
  headers:{Origin:origin,Authorization:'Bearer signed-user','Content-Type':'application/json'},body:JSON.stringify(body)}))};
}
const redeem={action:'redeem',token:T,username:'test_editor',password:P};
const signin={...redeem,action:'sign-in'};
test('create validates owner bearer and stores only SHA-256',async()=>{
 const {calls,send}=setup();const r=await send({action:'create'});assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');
 const {token}=await r.json();assert.match(token,/^[a-f0-9]{64}$/);assert.equal(calls[0].headers.get('Authorization'),'Bearer signed-user');
 assert.equal(calls[1].headers.get('Authorization'),'Bearer service-only');assert.equal(calls[1].body.p_owner_id,U);
 assert.notEqual(calls[1].body.p_token_hash,token);assert.match(String(calls[1].body.p_token_hash),/^[a-f0-9]{64}$/);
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
 const limited=setup({prime_invite_rate_limit:[200,false]});assert.equal((await limited.send(signin)).status,429);assert.equal(limited.calls.length,1);
});
test('normal sign-in returns only user session tokens',async()=>{
 assert.deepEqual(await (await setup().send(signin)).json(),{access_token:'access',refresh_token:'refresh'});
});
