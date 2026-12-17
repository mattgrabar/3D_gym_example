import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const {PGlite}=await import(process.env.PGLITE_PATH||'@electric-sql/pglite');
const db=new PGlite(), sql=(q,args)=>db.query(q,args);
const A='3d17dd23-83a3-4f4b-9c5e-46ff10619562',B='5e0ec2df-6fb9-4c80-a317-381b22b6d936',C='45809755-01b5-4585-8749-4f8e38265a27',L='c35df43c-af20-4798-bf3f-cde0beec1e86', H='ab'.repeat(32), H2='fe'.repeat(32);
await db.exec(`create role anon;create role authenticated;create role service_role;
 create schema prime_gym_private;create schema auth;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_app_meta_data jsonb);
 create table public.prime_gym_editors(user_id uuid primary key references auth.users(id));`);
await db.exec(await fs.readFile(process.env.BASE_SQL||new URL('./prime-invite.sql',import.meta.url),'utf8'));
await db.exec(await fs.readFile(new URL('./prime-invite-controls.sql',import.meta.url),'utf8'));
await sql('insert into auth.users(id) values($1),($2),($3)',[A,B,C]);
await sql('insert into public.prime_gym_editors values($1),($2)',[A,B]);
await sql('insert into prime_gym_private.invite_owners values($1)',[A]);
for(const role of ['anon','authenticated','service_role']){
 const {rows:[r]}=await sql("select has_function_privilege($1,'public.prime_owner_list_invites(uuid)','execute') l, has_function_privilege($1,'public.prime_owner_revoke_invite(uuid,uuid)','execute') r,has_function_privilege($1,'public.prime_invite_rate_limit(text,integer,integer)','execute') b",[role]);
 for(const x of Object.values(r))assert.equal(x,role==='service_role');
}
await db.exec('set role service_role');
await assert.rejects(sql('select * from public.prime_owner_list_invites($1)',[B]), /not authorized/);
await sql('select public.prime_owner_create_invite($1,$2,300)',[H,A]);
let {rows:[r]}=await sql('select * from public.prime_owner_list_invites($1)',[A]);
assert.deepEqual(Object.keys(r).sort(),['created_at','expires_at','invite_id','status']);
assert.equal(r.status,'active');
assert.equal((await sql('select public.prime_owner_revoke_invite($1,$2) ok',[A,r.invite_id])).rows[0].ok,true);
assert.equal((await sql('select * from public.prime_invite_claim($1,$2,$3)',[H,'alpha',L])).rows.length,0);
assert.equal((await sql('select * from public.prime_owner_list_invites($1)',[A])).rows[0].status,'revoked');
await sql('select public.prime_owner_create_invite($1,$2,300)',[H2,A]);
let {rows:[claim]}=await sql('select * from public.prime_invite_claim($1,$2,$3)',[H2,'bravo',L]);
assert.equal((await sql('select public.prime_owner_revoke_invite($1,$2) ok',[A,claim.invite_id])).rows[0].ok,false);
assert.equal((await sql('select * from public.prime_owner_list_invites($1)',[A])).rows[0].status,'pending');
for(const allowed of [true,true,false,false]){
 assert.equal((await sql('select public.prime_invite_rate_limit($1,3600,2) ok',[H])).rows[0].ok,allowed);
}
await db.exec('reset role');
await sql("update auth.users set email=$2,email_confirmed_at=clock_timestamp(),raw_app_meta_data=jsonb_build_object('prime_invite_id',$3::text,'prime_username','bravo') where id=$1",[C,'example@prime-gym.invalid',claim.invite_id]);
await db.exec('set role service_role');
assert.equal((await sql('select public.prime_invite_finalize($1,$2,$3) ok',[H2,L,C])).rows[0].ok,true);
assert.equal((await sql('select public.prime_owner_revoke_invite($1,$2) ok',[A,claim.invite_id])).rows[0].ok,false);
assert.equal((await sql('select * from public.prime_owner_list_invites($1)',[A])).rows[0].status,'used');
console.log('PASS: service-only grants, owner gates, listing minimization, revoke, live lease, rate limit, finalized username');
await db.close();
