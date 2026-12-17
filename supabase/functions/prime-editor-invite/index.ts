import {inviteHandler} from './handler.ts';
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
