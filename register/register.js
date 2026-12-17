import {invitesEnabled} from '../invite-config.js';
import {inviteCall,validToken,validActivationPassword} from '../invite-api.js?v=owner-invite-simple';
const form=document.getElementById('registration');
const say=text=>document.getElementById('status').textContent=text;
let token=window.takeInvite?.()??'';
if(!invitesEnabled){token='';say('Регистрация по приглашениям пока недоступна.');}
else if(!validToken(token)){token='';say('Откройте полную ссылку, которую вам передал владелец сайта.');}
else{form.hidden=false;say('Введите пароль, который владелец передал отдельно. Доступ к редактору действует 24 часа с успешной активации.');}
let busy=false;
window.addEventListener('pagehide',()=>{form.elements.password.value='';});
form.onsubmit=async event=>{
 event.preventDefault();
 if(busy||!token)return;
 const password=form.elements.password.value;
 form.elements.password.value='';
 if(!validActivationPassword(password)){say('Проверьте пароль, который передал владелец.');return;}
 busy=true;form.querySelector('button').disabled=true;
 try{
   const result=await inviteCall('redeem',{token,password});
   if(result.ok!==true)throw Error();
   token='';form.reset();form.hidden=true;say('Доступ активирован на 24 часа с этого момента. Войдите с логином и паролем, которые передал владелец.');
 }catch(e){
   const uncertain=!e?.status||e.status===409||e.status===503;
   if(uncertain)say('Активация не подтверждена. Если доступ уже активирован, попробуйте войти с выданным логином и паролем. Иначе повторите по той же ссылке чуть позже.');
   else if(e.status===429)say('Слишком много попыток. Подождите и повторите.');
   else say('Не удалось активировать доступ. Проверьте ссылку и пароль, которые передал владелец.');
 }
 finally{busy=false;form.querySelector('button').disabled=false;}
};
