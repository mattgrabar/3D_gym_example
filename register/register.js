import {invitesEnabled} from '../invite-config.js';
import {inviteCall,validToken,validUsername} from '../invite-api.js';
const form=document.getElementById('registration');
const say=text=>document.getElementById('status').textContent=text;
let token=window.takeInvite?.()??'';
if(!invitesEnabled){token='';say('Регистрация по приглашениям пока недоступна.');}
else if(!validToken(token)){token='';say('Откройте полную ссылку, которую вам передал владелец сайта.');}
else{form.hidden=false;say('Придумайте логин и пароль. Доступ к редактору действует 24 часа с успешной активации по этой ссылке. Почта не нужна.');}
let busy=false;
form.onsubmit=async event=>{
 event.preventDefault();
 if(busy||!token)return;
 const username=form.elements.login.value.trim(),password=form.elements.password.value;
 if(!validUsername(username)){say('Выберите логин из 3–32 строчных латинских букв, цифр или подчёркиваний. Первый символ — буква.');return;}
 if(password!==form.elements.again.value){say('Пароли не совпадают.');return;}
 if(password.length<12||new TextEncoder().encode(password).length>72){say('Используйте пароль от 12 символов и не длиннее 72 байт.');return;}
 busy=true;form.querySelector('button').disabled=true;
 try{
   const result=await inviteCall('redeem',{token,username,password});
   if(result.ok!==true)throw Error('Не удалось подтвердить регистрацию.');
   token='';form.reset();form.hidden=true;say('Аккаунт активирован. Доступ к редактору открыт на 24 часа с этого момента. Войдите со своим логином и паролем.');
 }catch(e){
   const uncertain=!e?.status||e.status===409||e.status===503;
   const hint=uncertain?' Если регистрация уже завершилась, попробуйте войти с этим логином и паролем. Если вход не работает, повторите по той же ссылке чуть позже.':'';
   say((e?.message||'Не удалось зарегистрироваться.')+hint);
 }
 finally{busy=false;form.querySelector('button').disabled=false;}
};
