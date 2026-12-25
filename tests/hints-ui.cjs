// Проверка переключателя в настоящем index.html и app.js, без запросов к БД.
const {chromium}=require('playwright');
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const release={revision:'test',modules:fs.readdirSync(root,{recursive:true}).filter(f=>f.endsWith('.js')).map(f=>'./'+f.replaceAll('\\','/'))};
async function run(browser,viewport,mobile){
  const page=await browser.newPage({viewport,isMobile:mobile,hasTouch:mobile});
  const assets=[];
  let revision=0;
  const pendingRelease=Promise.withResolvers();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!=='http://localhost')return route.fulfill({status:503,contentType:'application/json',body:'{}'});
    const name=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname.slice(1));
    if(name==='release.json'){
      await pendingRelease.promise;
      return route.fulfill({json:{...release,revision:'test'+revision}});
    }
    if(name.startsWith('assets/')&&!name.startsWith('assets/tab-dumbbell.'))assets.push([name,url.searchParams.get('v')]);
    const f=path.resolve(root,name);
    if(!f.startsWith(root+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile())return route.abort();
    return route.fulfill({path:f});
  });
  async function ready(){
    await page.locator('#zones button').first().waitFor({timeout:120000});
    await page.locator('#progress').waitFor({state:'hidden'});
    assert.equal(await page.locator('#sceneError').isVisible(),false);
    const version='test'+revision;
    assert.deepEqual(assets.splice(0).sort(),[['assets/Gym.glb',version],['assets/equipment.json',version]],
      'Один запрос на файл с текущей версией публикации');
    revision++;
    assert.equal(await page.locator('#objects option').count(),17);
    await page.locator('#layoutNotice').waitFor({state:'visible'}); // Ответ 503, исходный зал доступен.
  }
  try{
    await page.goto('http://localhost/',{waitUntil:'domcontentloaded'});
    await page.locator('#progress').waitFor({state:'visible'});
    pendingRelease.resolve();
    await ready();
    const input=page.getByRole('switch',{name:'Подсказки о тренажёрах'}),label=page.locator('#equipmentHintsLabel');
    assert.equal(await input.isChecked(),true,'По умолчанию включён');
    let box=await label.boundingBox(),screen=await page.locator('.viewport').boundingBox();
    assert.ok(box.y+box.height<=screen.y&&Math.abs(box.x+box.width-(screen.x+screen.width))<3,'Справа над 3D-окном');
    if(!mobile&&process.env.HINTS_SCREENSHOT_PATH)await page.screenshot({path:process.env.HINTS_SCREENSHOT_PATH});
    await label.click();
    assert.equal(await input.isChecked(),false);
    assert.equal(await page.evaluate(()=>localStorage.getItem('primeGym.equipmentHints')),'off');
    await page.reload();await ready();
    assert.equal(await input.isChecked(),false,'Сохраняется после обновления');
    await label.click();
    assert.equal(await input.isChecked(),true);
    assert.equal(await page.evaluate(()=>localStorage.getItem('primeGym.equipmentHints')),'on');
    await page.locator('#firstPerson').click();
    assert.equal(await page.locator('#modeFlag').textContent(),'ВИД ИЗНУТРИ');
    assert.deepEqual(errors,[]);
    console.log(mobile?'Эмуляция сенсорного экрана':'ПК','Переключатель, расположение, сохранение и запуск тура проверены.');
  }finally{pendingRelease.resolve();await page.close()}
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH||undefined,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  try{await run(browser,{width:1440,height:900},false);await run(browser,{width:390,height:844},true);}
  finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
