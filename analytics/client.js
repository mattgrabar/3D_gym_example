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
    const panel = document.createElement("details");
    panel.className = "analytics-privacy";
    panel.style.cssText = "display:block;flex-basis:100%;max-width:100%;font-size:12px;line-height:1.5;margin-top:8px";
    const summary = document.createElement("summary");
    summary.textContent = "Конфиденциальность";
    summary.style.cssText = "cursor:pointer;opacity:.8";
    panel.append(summary);
    const notice = document.createElement("small");
    notice.className = "analytics-notice";
    notice.style.cssText = "display:block;flex-basis:100%;max-width:100%;opacity:.8;font-size:12px;line-height:1.5;margin-top:8px";
    notice.append(document.createTextNode("Статистика: обезличенные просмотры, сеансы, тип устройства, источник перехода и активное время. "));
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.style.cssText = "background:none;border:0;color:inherit;text-decoration:underline;cursor:pointer;font:inherit;padding:0";
    const refreshToggle = () => {
      try {
        const disabled = localStorage.getItem(optout) === "1" || protectedMode;
        toggle.textContent = protectedMode ? "Отключена настройками браузера" : disabled ? "Разрешить со следующего посещения" : "Отключить";
        toggle.disabled = protectedMode;
      } catch { toggle.hidden=true; }
    };
    toggle.addEventListener("click", () => {
      try {
        if (localStorage.getItem(optout) === "1") localStorage.removeItem(optout);
        else {
          localStorage.setItem(optout,"1");
          sessionStorage.removeItem(sessionKey);
          window.dispatchEvent(new Event("matt-analytics-optout"));
        }
        refreshToggle();
      } catch {}
    });
    refreshToggle();
    notice.append(toggle);
    panel.append(notice);
    footer.append(panel);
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
  let enabled = true;
  const transmit = (kind, seconds) => {
    if (!enabled) return;
    const payload = JSON.stringify({event:crypto.randomUUID(),session,kind,device,source,seconds});
    // The server derives the site from Origin; no personal identifiers or full referrers are sent.
    fetch(endpoint,{method:"POST",headers:{"Content-Type":"text/plain;charset=UTF-8"},body:payload,credentials:"omit",keepalive:true,referrerPolicy:"no-referrer"}).catch(()=>{});
  };
  window.addEventListener("matt-analytics-optout",()=>{ enabled=false; });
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
