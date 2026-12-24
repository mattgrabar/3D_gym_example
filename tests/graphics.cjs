// Отдельная страница для проверки WebGL. Приложение и хранилище не запускаются.
const {chromium}=require('playwright');
const path=require('node:path');
const assert=require('node:assert/strict');

async function check(browser,mobile,noHDR){
  const page=await browser.newPage({
    viewport:mobile?{width:852,height:393}:{width:1064,height:606},
    hasTouch:mobile,isMobile:mobile,deviceScaleFactor:mobile?3:1
  });
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!=='http://localhost')return route.abort();
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:
      '<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/style.css"><body style="margin:0"><section class="viewport" style="height:100vh"><canvas></canvas></section>'});
    if(!/^\/(?:vendor\/|assets\/)?[\w.-]+\.(js|glb|json|css)$/.test(url.pathname))return route.abort();
    return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
  });
  await page.goto('http://localhost/');
  await page.evaluate(async noHDR=>{
    const expect=(ok,msg)=>{if(!ok)throw new Error(msg);};
    const canvas=document.querySelector('canvas');
    if(noHDR){
      const proto=WebGL2RenderingContext.prototype,original=proto.getExtension;
      proto.getExtension=function(name){
        if(/^EXT_color_buffer_(half_)?float$/.test(name))return null;
        return original.call(this,name);
      };
    }
    const T=await import('./vendor/three.module.min.js');
    const {createScene,equipment,getEquipmentInfo}=await import('./scene.js');
    const modelBytes=await (await fetch('./assets/Gym.glb')).arrayBuffer();
    const noop=()=>{};
    let frame,world,renderer,eye;
    // Управляем именно временем кадра, без зависимости от частоты монитора.
    window.requestAnimationFrame=callback=>{frame=callback;return 1;};
    T.Scene.prototype.onBeforeRender=function(r,s,c){
      if(!r.getRenderTarget()&&c.isPerspectiveCamera){world=s;renderer=r;eye=c;}
    };
    const api=await createScene(canvas,{modelBytes,onChange:noop,onSelect:noop,onModeChange:noop,onPause:noop});
    const layout=Object.fromEntries(equipment.map(o=>[o.id,o.web]));
    api.setLayout(layout);api.goTo('strength');frame(0);
    const start=eye.position.clone();
    api.setControls(.025,-.02);frame(16);
    expect(eye.position.equals(start),'Сдвиг при касании центра джойстика');
    api.setControls(0,-1);frame(160);
    const stop=eye.position.clone();
    expect(stop.distanceTo(start)>.01&&stop.distanceTo(start)<.096,'Скачок после пропуска кадра');
    api.setControls(0,0);frame(176);
    expect(eye.position.equals(stop),'Инерция после остановки');
    const architecture=world.getObjectByName('Architecture');
    const materials=new Map();world.traverse(o=>{if(o.isMesh&&o.material)materials.set(o.material.name,o.material)});
    const oak=materials.get('Warm white oak'),rubber=materials.get('Dense black rubber tile (micro-granules)'),ceiling=materials.get('Black painted industrial ceiling');
    expect(oak?.customProgramCacheKey()==='room-wall-detail-v2','Отдельная штукатурка и дерево');
    expect(rubber?.customProgramCacheKey()==='room-rubber-v2'&&ceiling?.customProgramCacheKey()==='room-ceiling-v2','Разные шейдеры резины и потолка');
    expect(rubber.normalScale.length()<.75&&ceiling.normalScale.length()<.65,'Не чрезмерный микрорельеф');
    expect(renderer.shadowMap.autoUpdate===false,'Тени не пересчитываются каждый кадр');
    const bar=architecture.children.find(o=>o.material?.name.startsWith('Machined chrome'));
    const pos=bar.geometry.getAttribute('position');
    let rightMin=Infinity,rightMax=-Infinity;
    for(let i=0;i<pos.count;i++)if(pos.getX(i)>0){
      rightMin=Math.min(rightMin,pos.getX(i));rightMax=Math.max(rightMax,pos.getX(i));
    }
    expect(Math.abs((rightMin+rightMax)/2-.25)<1e-5,'Right entrance handle alignment');
    expect(world.getObjectByName('Aligned entrance doors').children.length===12,'Door frame and mounts');
    const surround=world.getObjectByName('Sealed entrance surround');
    expect(surround.children.length===3,'Two jambs and one threshold');
    const bounds=surround.children.map(o=>new T.Box3().setFromObject(o));
    expect(bounds[0].min.x<=-2.4&&bounds[0].max.x>=-2.345,'Left wall gap closed');
    expect(bounds[1].min.x<=2.345&&bounds[1].max.x>=2.4,'Right wall gap closed');
    expect(bounds[2].min.y<=0&&bounds[2].max.y>=.025,'Threshold gap closed');
    const garden=world.getObjectByName('Garden');
    const backdrop=world.getObjectByName('Continuous garden panorama');
    const ground=world.getObjectByName('Continuous exterior ground');
    expect(garden.children.includes(backdrop)&&garden.children.includes(ground),'Continuous outdoor background');
    expect(garden.children.filter(o=>o.material?.name.startsWith('Exterior garden photographic')).length===1,'Single original photograph');
    const bp=backdrop.geometry.attributes.position,bu=backdrop.geometry.attributes.uv;
    expect(bp.count>200,'Curved photograph geometry');
    for(let k=0;k<2;k++){
      const a=new T.Vector3().fromBufferAttribute(bp,k),b=new T.Vector3().fromBufferAttribute(bp,bp.count-2+k);
      expect(a.distanceTo(b)<1e-4&&Math.abs(bu.getX(k)-bu.getX(bp.count-2+k))<1e-5,'Panorama closed without a seam');
    }
    ground.geometry.computeBoundingBox();
    expect(ground.geometry.boundingBox.max.x>=25&&ground.geometry.boundingBox.max.y>=25,'Ground reaches backdrop');
    const mirrors=world.children.filter(o=>o.isReflector);
    expect(mirrors.length===1,'Количество зеркал');
    const [mirror]=mirrors,virtual=mirror.camera,target=mirror.getRenderTarget();
    expect(mirror.geometry.parameters.width===18.55,'Размер зеркала');
    if(noHDR)expect(target.texture.type===T.UnsignedByteType,'Нет запасного формата отражения');
    const resolution=renderer.getDrawingBufferSize(new T.Vector2());
    const touch=navigator.maxTouchPoints>0;
    expect(renderer.getPixelRatio()===(touch?1.15:1),'Масштаб основного кадра');
    expect(renderer.getContext().getContextAttributes().antialias,'Сглаживание основного кадра');
    expect(target.texture.minFilter===T.LinearFilter&&target.texture.magFilter===T.LinearFilter,'Билинейная фильтрация');
    function checkSize(w,h){
      expect(target.width===w&&target.height===h,'Ожидалось '+w+' × '+h+', получено '+target.width+' × '+target.height);
      const uniforms=mirror.material.uniforms;
      expect(uniforms.texelSize.value.distanceTo(new T.Vector2(1/w,1/h))<1e-8,'Шаг текстуры');
      if(touch){
        const size=renderer.getDrawingBufferSize(new T.Vector2());
        expect(uniforms.sampleOffset.value.distanceTo(new T.Vector2(.28/size.x,.28/size.y))<1e-8,'Шаг по экрану');
      }
    }
    if(touch){
      checkSize(1440,Math.round(1440*resolution.y/resolution.x));
      const ratio=renderer.getPixelRatio(),size=renderer.getSize(new T.Vector2());
      for(const [w,h,rw,rh] of [[781,386,1440,712],[720,356,1440,712],[400,500,800,1000],[900,900,1039,1039]]){
        renderer.setDrawingBufferSize(w,h,1);
        renderer.render(world,eye);checkSize(rw,rh);
      }
      renderer.setDrawingBufferSize(size.x,size.y,ratio);
      renderer.render(world,eye);checkSize(1440,Math.round(1440*resolution.y/resolution.x));
    }else checkSize(resolution.x,resolution.y);
    const sun=world.children.find(o=>o.isDirectionalLight);
    expect(sun.shadow.mapSize.x===(navigator.maxTouchPoints>0?1024:2048),'Сохранено разрешение теней');
    expect(target.samples===0&&!target.scissorTest,'Полный кадр отражения без частичного MSAA');
    const draw=()=>{renderer.render(world,eye);return canvas.toDataURL();};
    for(const [x,y,z,yaw,pitch] of [
      [1.8,1.65,.25,-1.17,-.126],[-1.95,1.73,9.22,-.157,-.021],[1.95,1.6,.6,-Math.PI/2,-.08],
      [2,1.66,-5.94,-2.25,-.033],[3.72,1.74,8.55,-.48,-.044],
      [2.17,1.16,4.05,-.735,-.372],[-2.04,1.72,3.68,-.179,-.033],
      [5.35,1.68,-3,-2.8,.04],[5.45,1.68,1,-.15,-.1]
    ]){
      eye.position.set(x,y,z);eye.rotation.set(pitch,yaw,0,'YXZ');
      const image=draw(),reflected=eye.position.clone();
      reflected.x=2*mirror.position.x-x;
      expect(virtual.position.distanceTo(reflected)<1e-6,'Положение отражённой камеры');
      const p=new T.Vector3(2.2,1.4,0),uv=p.clone().project(virtual);
      p.x=2*mirror.position.x-p.x;p.project(eye);
      expect(Math.hypot(uv.x+p.x,uv.y-p.y)<1e-5,'Проекция в отражении');
      // Даже если в текстуре были яркие пиксели прошлого кадра,
      // новое отражение полностью перерисовывается.
      renderer.setRenderTarget(target);
      const prevColor=renderer.getClearColor(new T.Color()),prevAlpha=renderer.getClearAlpha();
      renderer.setClearColor(0xff00ff,1);renderer.clear();
      renderer.setClearColor(prevColor,prevAlpha);renderer.setRenderTarget(null);
      expect(draw()===image,'В отражение попали остатки предыдущего кадра');
      expect(!target.scissorTest,'Отражение частично обновляется');
      const inverseCheck=new T.Matrix4().multiplyMatrices(virtual.projectionMatrix,virtual.projectionMatrixInverse);
      expect(inverseCheck.elements.every((v,i)=>Math.abs(v-(i%5===0?1:0))<1e-6),'Обратная матрица отсечения зеркала');
    }
    const id='Adjustable dumbbell bench 01',pose={x:2,z:5,rotation:-.86};
    function view(){
      eye.position.set(1.95,1.6,.6);eye.rotation.set(-.08,-Math.PI/2,0,'YXZ');
      return draw();
    }
    const before=view();
    api.setEditor(true);frame(192);
    expect(!mirror.visible&&api.select(id)===id,'Выбор на плане');
    expect(api.update(id,pose),'Допустимая перестановка');
    expect(!api.update(id,{...pose,x:7}),'Выход за стену');
    api.setEditor(false);api.goTo('strength');frame(208);
    expect(view()!==before,'Обновление сцены после перестановки');
    api.setLayout(layout);frame(224);
    expect(view()===before,'Восстановление расстановки, теней и отражения');
    // Карточки привязаны к реальной модели, а не к исходным координатам.
    const card=document.querySelector('.equipment-card');
    expect(equipment.every(o=>Object.values(getEquipmentInfo(o.id)||{}).length===4),'Описание каждого из 17 объектов');
    expect(!card.querySelector('button'),'Нет кнопки инструкции');
    function aimCard(pose,target){
      eye.position.set(...pose);eye.lookAt(...target);api.pause(false);frame(240);
    }
    function checkFixedAnchor(e){
      // Восстанавливаем проекцию нижнего центра карточки из размеров модели.
      const [a,b]=e.bbox_local_m;
      const local=new T.Vector3((a[0]+b[0])/2,b[2]+.18,-(a[1]+b[1])/2);
      const group=world.children.flatMap(o=>o.children).find(o=>o.userData.equipmentId===e.id)
        ||world.children.find(o=>o.userData.equipmentId===e.id);
      // Поза текущей опубликованной расстановки, с учётом поворота.
      const p=group?group.localToWorld(local):local.applyAxisAngle(new T.Vector3(0,1,0),e.rotation).add(new T.Vector3(e.x,0,e.z));
      const projected=p.project(eye),r=card.getBoundingClientRect(),v=canvas.getBoundingClientRect();
      const x=v.left+(1+projected.x)*v.width/2,y=v.top+(1-projected.y)*v.height/2;
      expect(Math.abs(r.left+r.width/2-x)<1.5&&Math.abs(r.bottom-y)<1.5,'Карточка не смещается от фиксированной 3D-точки');
    }
    const press=equipment.find(o=>o.id==='45 degree leg press');
    aimCard([1.95,1.6,-1.13],[0,2.12,-1.13]);
    expect(card.classList.contains('visible')&&card.dataset.equipmentId===press.id,'Карточка жима ногами');
    expect(card.querySelector('strong').textContent==='Жим ногами'&&card.querySelectorAll('dd').length===3,'Название и три поля');
    const r=card.getBoundingClientRect(),v=canvas.getBoundingClientRect();
    expect(r.left>=v.left&&r.right<=v.right&&r.top>=v.top&&r.bottom<=v.bottom,'Карточка в пределах экрана при взгляде на неё');
    checkFixedAnchor(press);
    api.setEquipmentHints(false);
    expect(!card.classList.contains('visible'),'Выключатель сразу скрывает карточку');
    frame(241);
    expect(!card.classList.contains('visible'),'Карточка не появляется при выключенных подсказках');
    api.setEquipmentHints(true);frame(242);
    expect(card.classList.contains('visible')&&card.dataset.equipmentId===press.id,'Подсказки снова включаются на том же месте');
    aimCard([2.2,1.6,-1.4],[0,1.2,-1.13]);checkFixedAnchor(press);
    expect(getComputedStyle(card).pointerEvents==='none','Не перехватывает управление');
    api.pause(true);expect(!card.classList.contains('visible'),'Скрывается при паузе');
    aimCard([1.95,1.6,-1.13],[9,1.6,-1.13]);
    expect(card.dataset.equipmentId!=='45 degree leg press'||!card.classList.contains('visible'),'Нет карточки позади камеры');
    aimCard([-1.5,1.6,9],[0,1.2,6.35]);
    expect(!card.classList.contains('visible'),'Нет карточки вдали от оборудования');
    api.setEditor(true);frame(256);expect(!card.classList.contains('visible'),'Нет карточек на плане редактора');
    expect(api.update(id,pose),'Перестановка скамьи для проверки карточки');
    api.setEditor(false);api.goTo('strength');frame(272);
    aimCard([2.1,1.6,5.85],[2,.55,5]);
    expect(card.classList.contains('visible')&&card.dataset.equipmentId===id,'Карточка следует за переставленной скамьёй');
    api.setMode('overview');frame(288);expect(!card.classList.contains('visible'),'Нет карточек на общем плане');
    expect(renderer.getContext().getError()===0,'Ошибка WebGL');
    api.dispose();expect(!card.isConnected,'Карточка удалена при закрытии сцены');
  },noHDR);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('Камера, отражение с 9 ракурсов, перестановка и возврат',mobile?'• эмуляция касаний':'• ПК',noHDR?'• без HDR':'');
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH||undefined});
  try{
    await check(browser,false,false);
    await check(browser,true,false);
    await check(browser,true,true);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
