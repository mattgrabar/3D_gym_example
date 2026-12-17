import {inviteHandler} from './handler.ts';
Deno.serve(inviteHandler({
  url:Deno.env.get('SUPABASE_URL')||'',
  service:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',
  publicKey:Deno.env.get('SUPABASE_ANON_KEY')||'',
  origins:(Deno.env.get('PRIME_GYM_ALLOWED_ORIGINS')||'https://mattgrabar.github.io')
    .split(',').map(s=>s.trim()).filter(Boolean)
}));
