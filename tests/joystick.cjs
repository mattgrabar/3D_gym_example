// Загружаем локальную страницу, включая настоящий джойстик и камеру, без запросов к БД.
const {chromium,webkit}=require('playwright');
const path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');

async function run(engine){
  const browser=await engine.launch(engine===chromium?{
    executablePath:process.env.BROWSER_PATH||undefined,
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']
  }:{});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.protocol==='blob:')return route.continue();
      if(url.origin!=='http://localhost')return route.fulfill({status:503,body:'{}'});
      const f=path.resolve(root,url.pathname==='/'?'index.html':url.pathname.slice(1));
      if(!f.startsWith(root+path.sep))return route.abort();
      return route.fulfill({path:f});
    });
    await page.addInitScript(()=>{
      // Имитируем потерю завершающих Pointer Events при сохранении touchend.
      for(const name of ['pointerup','pointercancel','lostpointercapture']){
        window.addEventListener(name,e=>{
          if(window.dropRelease)e.stopImmediatePropagation();
        },true);
      }
    });
    await page.goto('http://localhost/');
    await page.locator('#zones button').first().waitFor({timeout:120000});
    await page.evaluate(async()=>{
      const T=await import('./vendor/three.module.min.js');
      T.Scene.prototype.onBeforeRender=function(renderer,scene,camera){
        if(!renderer.getRenderTarget()&&camera.isPerspectiveCamera)window.eye=camera;
      };
    });
    await page.locator('#firstPerson').tap();
    await page.waitForFunction(()=>window.eye);
    const stick=page.locator('#stick'),thumb=stick.locator('span');
    const {x,y,width,height}=await stick.boundingBox();
    const center={x:x+width/2,y:y+height/2,id:1};
    const diagonal={x:center.x+30,y:center.y-30,id:1};
    const offset=()=>thumb.evaluate(el=>el.style.transform);
    const position=()=>page.evaluate(()=>window.eye.position.toArray());
    await page.evaluate(()=>{
      window.dropRelease=true;
      document.querySelector('#stick').addEventListener('pointerdown',()=>{
        window.deflection=document.querySelector('#stick span').style.transform;
      });
    });
    await page.touchscreen.tap(diagonal.x,diagonal.y);
    assert.match(await page.evaluate(()=>window.deflection),/^translate\([\d.]+px,\s*-[\d.]+px\)/);
    assert.equal(await offset(),'','После touchend ручка должна вернуться в центр');
    await page.touchscreen.tap(center.x-25,center.y+20);
    assert.match(await page.evaluate(()=>window.deflection),/^translate\(-[\d.]+px,\s*[\d.]+px\)/);
    assert.equal(await offset(),'','Следующее касание не блокируется');
    if(engine===chromium){
      const client=await page.context().newCDPSession(page);
      const send=(type,...touchPoints)=>client.send('Input.dispatchTouchEvent',{type,touchPoints});
      const start=await position();
      await send('touchStart',center);
      await send('touchMove',{...diagonal,x:center.x+92,y:center.y-92});
      await page.waitForFunction(p=>window.eye.position.toArray().some((v,i)=>v!==p[i]),start);
      assert.notEqual(await offset(),'');
      await send('touchEnd');
      assert.equal(await offset(),'');
      const stop=await position();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.deepEqual(await position(),stop,'Камера должна остановиться сразу после отпускания');
      await send('touchStart',diagonal);
      assert.notEqual(await offset(),'');
      await send('touchCancel');
      assert.equal(await offset(),'','Системная отмена жеста');
      // CDP завершает все касания разом. Отдельно проигрываем отпускание каждого пальца.
      const look={x:center.x+210,y:center.y-100,id:2};
      await page.evaluate(()=>window.addEventListener('touchstart',e=>window.fingers=Array.from(e.touches)));
      await send('touchStart',diagonal);
      await send('touchStart',diagonal,look);
      const yaw=await page.evaluate(()=>window.eye.rotation.y);
      await send('touchMove',diagonal,{...look,x:look.x-40});
      await page.waitForFunction(y=>window.eye.rotation.y!==y,yaw);
      const lift=id=>page.evaluate(id=>{
        const lifted=window.fingers.find(t=>t.target.id===id);
        const remaining=window.fingers.filter(t=>t!==lifted);
        lifted.target.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:remaining,changedTouches:[lifted]}));
      },id);
      await lift('scene');
      assert.notEqual(await offset(),'','Отпускание камеры не должно остановить движение');
      await lift('stick');
      assert.equal(await offset(),'','Касание камеры не должно удерживать джойстик');
      await page.evaluate(()=>window.dropRelease=false);
      await send('touchEnd');
      await send('touchStart',diagonal);
      await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
      assert.equal(await offset(),'','Смена видимости страницы');
      await send('touchEnd');
    }
    assert.deepEqual(errors,[]);
    console.log(engine.name(),'— отпускание и повторный захват джойстика проверены');
  }finally{await browser.close();}
}

run(process.argv.includes('--webkit')?webkit:chromium).catch(e=>{console.error(e);process.exitCode=1;});
