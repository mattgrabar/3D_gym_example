(() => {
  "use strict";
  const endpoint = "https://bwaftmvhendsyjtunfsr.supabase.co/functions/v1/site-analytics";
  const origin = location.origin;
  if (!["https://mattgrabar.online","https://www.mattgrabar.online","https://gym.mattgrabar.online"].includes(origin)) return;
  if (origin === "https://gym.mattgrabar.online" && (location.pathname !== "/" || new URLSearchParams(location.search).has("admin"))) return;
  const optout = "matt.analytics.optout";
  const sessionKey = "matt.analytics.session";
  const protectedMode = navigator.doNotTrack === "1" || navigator.globalPrivacyControl === true;
  const footer = document.querySelector("footer");
  if (footer) {
    const notice = document.createElement("small");
    notice.className = "analytics-notice";
    notice.style.cssText = "display:block;flex-basis:100%;max-width:100%;opacity:.8;font-size:12px;line-height:1.5;margin-top:8px";
    notice.textContent = "Обезличенная статистика посещений: просмотры, сеансы, тип устройства, источник перехода и активное время. Для отказа добавьте ?analytics=off к адресу сайта.";
    footer.append(notice);
  }
  // Honor previous device choices and allow a direct, non-interactive opt-out URL.
  if (new URLSearchParams(location.search).get("analytics") === "off") {
    try {
      localStorage.setItem(optout,"1");
      sessionStorage.removeItem(sessionKey);
    } catch {}
    return;
  }
  if (protectedMode) return;
  let session;
  try {
    if (localStorage.getItem(optout) === "1") return;
    session = sessionStorage.getItem(sessionKey) || crypto.randomUUID();
    sessionStorage.setItem(sessionKey, session);
  } catch { return; }
  const device = matchMedia("(max-width: 767px) and (pointer: coarse)").matches ? "mobile" :
    matchMedia("(pointer: coarse)").matches ? "tablet" : "desktop";
  let source = "direct";
  if (document.referrer) {
    try {
      const hostname = new URL(document.referrer).hostname.toLowerCase();
      if (["mattgrabar.online","www.mattgrabar.online"].includes(hostname) && origin === "https://gym.mattgrabar.online") source = "portfolio";
      else if (["t.me","telegram.me","web.telegram.org"].includes(hostname)) source="telegram";
      else if (/^(www\.)?(google\.[a-z.]+|yandex\.[a-z.]+|bing\.com|duckduckgo\.com)$/.test(hostname)) source="search";
      else source="other";
    } catch { source="other"; }
  }
  const transmit = (kind, seconds) => {
    const payload = JSON.stringify({event:crypto.randomUUID(),session,kind,device,source,seconds});
    // The server derives the site from Origin; no personal identifiers or full referrers are sent.
    fetch(endpoint,{method:"POST",headers:{"Content-Type":"text/plain;charset=UTF-8"},body:payload,credentials:"omit",keepalive:true,referrerPolicy:"no-referrer"}).catch(()=>{});
  };
  transmit("view",0);
  let activeMs=0, visibleSince=document.visibilityState==="visible"?performance.now():null, finished=false;
  const measure=()=>{
    if (visibleSince!==null) { activeMs+=performance.now()-visibleSince; visibleSince=null; }
    if(document.visibilityState==="visible") visibleSince=performance.now();
  };
  document.addEventListener("visibilitychange",measure);
  window.addEventListener("pagehide",()=>{
    if(finished)return;
    if(visibleSince!==null) activeMs+=performance.now()-visibleSince;
    finished=true;
    const seconds=Math.min(1800,Math.round(activeMs/1000));
    if(seconds>0) transmit("engagement",seconds);
  },{once:true});
})();
