import {supabaseUrl,supabasePublishableKey} from './gym-config.js';
import {invitesEnabled,inviteFunction} from './invite-config.js';

export const validUsername = value => /^[a-z][a-z0-9_]{2,31}$/.test(value);
export const validOwnerUsername = value => typeof value==='string'&&/^[A-Za-z]{3,20}$/.test(value);
export const validActivationPassword = value => typeof value==='string'&&value.length>0&&new TextEncoder().encode(value).length<=72;
export const validOwnerInvitePassword = value => validActivationPassword(value)&&[...value].length>=8;
 export const validInvitePassword = validOwnerInvitePassword; // Existing cached consumers.
export const validToken = value => typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
export async function inviteCall(action,fields={},accessToken){
 if(!invitesEnabled)throw Error('Приглашения пока недоступны.');
 const project=new URL(supabaseUrl);
 if(project.protocol!=='https:'||project.origin!==supabaseUrl.replace(/\/$/,'')||!supabasePublishableKey.startsWith('sb_publishable_'))throw Error('Приглашения пока недоступны.');
 const headers={apikey:supabasePublishableKey,'Content-Type':'application/json'};
 if(accessToken)headers.Authorization='Bearer '+accessToken;
 const response=await fetch(new URL('/functions/v1/'+inviteFunction,project),{
   method:'POST',headers,body:JSON.stringify({action,...fields}),cache:'no-store',credentials:'omit',
   referrerPolicy:'no-referrer',signal:globalThis.AbortSignal?.timeout?.(12000),
 });
 const data=await response.json().catch(()=>null);
 if(!response.ok||!data)throw Object.assign(Error(typeof data?.error==='string'&&data.error.length<180?data.error:'Не удалось выполнить запрос. Попробуйте ещё раз.'),{status:response.status});
 return data;
}
