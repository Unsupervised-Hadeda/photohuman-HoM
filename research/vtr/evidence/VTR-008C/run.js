const post=async(name,body)=>{const r=await fetch('/'+name+'?key='+key,{method:'POST',body});if(!r.ok)throw Error(name)}
const log=(...a)=>post('log',a.join(' ')), sleep=ms=>new Promise(r=>setTimeout(r,ms))
const frame=document.createElement('iframe')
frame.width=980;frame.height=710
document.body.append(frame)
async function open(src){
  await new Promise(r=>{frame.onload=r;frame.src=src})
  const w=frame.contentWindow,d=w.document
  w.addEventListener('error',e=>log(e.message,e.filename,e.lineno))
  w.addEventListener('unhandledrejection',e=>log(e.reason?.stack||e.reason))
  for(const k of ['warn','error'])w.console[k]=(...a)=>log(...a)
  let last=''
  while(!w.ready){
    if(w.failure)throw Error(w.failure)
    const s=d.querySelector('#load')?.innerText
    if(s!==last){last=s;await log(s)}
    if(d.querySelector('#load.error'))throw Error(s)
    await sleep(300)
  }
  return w
}
async function run(){
  if(mode==='viewer'){
    const w=await open('viewer.html')
    for(const name of ['babylon','action','profile','body','side'])await post(name+'.png',await w.lab.capture(name))
    return post('checks.json',JSON.stringify(w.lab.checks,null,2))
  }
  const w=await open('index.html?dev&scale=0.42'),app=w.app,e=app.engine,d=w.document
  await log('loaded',Object.keys(e.failed),Object.keys(app))
  if(Object.keys(e.failed).length)throw Error('failed modules')
  if(!['cached','variant','neutral'].includes(mode)){
    const src=await (await fetch('front.png')).blob()
    const task=app.add.start(new w.File([src],'front.png',{type:'image/png'}))
    const woman=[...d.querySelectorAll('#add button')].find(b=>b.textContent==='Woman')
    if(!woman)throw Error('figure')
    woman.click()
    let step=''
    while(app.add.active){
      let s=d.querySelector('#addtitle').textContent
      if(s!==step){step=s;await log(step)}
      if(d.querySelector('#add.error'))throw Error(d.querySelector('#add').innerText)
      await sleep(300)
    }
    await task
    while(app.build.active)await sleep(300)
  }
  if(['cached','variant','neutral'].includes(mode)&&!e.people.current.local){
    const card=e.people.list.find(x=>x.local)
    if(!card)throw Error('No saved person')
    await app.store.person(card.id)
    await sleep(2000)
  }
  app.paused=true
  await e.settled(30000)
  const p=e.people.current
  if(!p.local)throw Error('missing local')
  await log(p.name,JSON.stringify(p.notes),JSON.stringify(e.params.clothes),JSON.stringify(e.params.body))
  app.rig.setView('face',{instant:true,front:true})
  app.rig.arrive()
  app.rig.frame({x:0,y:0,w:800,h:1000},{w:800,h:1000},app.rig.now)
  e.acting.pause(true)
  if(['export','cached','variant','neutral','seed'].includes(mode)){
    e.params.acting.alive=false
    e.human.expr.fill(0);e.human.pose.fill(0);e.human.root.fill(0);e.acting.off=true
    e.render(0)
    await log('state',e.people.storage,e.people.find(p.id).saved,p.id,e.human.sliders.body.figure,JSON.stringify(e.human.extras.map(g=>[g.id,g.n,g.count])),JSON.stringify(Object.values(e.hair.layers).map(x=>x&&[x.name,x.n,x.K,x.width])))
    const im=await e.renderPhoto({width:800,height:1000,samples:96,budgetMs:0})
    const c=new OffscreenCanvas(im.width,im.height)
    c.getContext('2d').putImageData(new ImageData(im.data,im.width,im.height),0,0)
    await post(mode==='neutral'?'neutral.png':'test.png',await c.convertToBlob())
    app.store.flush()
    if(['neutral','seed'].includes(mode))return;
    if(!d.querySelector('#export-glb'))throw Error('Missing button')
    await log('export ready')
    if(mode==='variant'){
      e.params.glasses.style='round';e.params.earrings.style='hoop'
      e.params.hair.style='short';e.params.skin.lipTint=.45
      await e.settled(60000)
      e.render(0)
    }
    if(mode==='cached'){
      e.human.expr[e.human.exprIndex.eyes_closed_l]=.6
      e.human.pose[19]=.23
      e.human.root[0]=.011
      e.render(0)
    }
    const state=()=>JSON.stringify([e.params,e.human.sliders,e.people.find(p.id).params,p.id,
      e.human.shapeVersion,Array.from(e.human.rest),Array.from(e.human.pose),Array.from(e.human.expr)])
    const button=d.getElementById('export-glb'),before=state()
    let file
    w.HTMLAnchorElement.prototype.click=function(){file=w.fetch(this.href).then(r=>r.blob())}
    button.click()
    await sleep(100)
    while(button.disabled)await sleep(100)
    if(!file)throw Error('Button failed to offer a file')
    if(state()!==before)throw Error('Person changed during export')
    const data=await file
    await log('button download, person unchanged',data.size,e.gl.getError())
    await post(mode==='cached'?'reload.glb':mode==='variant'?'variant.glb':'north.glb',data)
  }
  if(mode==='baseline'){
    const settings={camera:e.camera,params:e.params,eyes:e.human.eyes,sliders:e.human.sliders,notes:p.notes,quality:p.quality,pose:[...e.human.pose],expr:[...e.human.expr]}
    await log('photo',JSON.stringify(e.camera),Object.keys(e.hair),Object.keys(e.clothes))
    await post('settings.json',JSON.stringify(settings,null,2))
    e.params.hairSamples=2;e.params.shadowSize=Math.max(e.params.shadowSize,2048)
    let old=-1
    const im=await e.renderPhoto({width:800,height:1000,samples:96,budgetMs:0,onProgress:f=>{if(Math.floor(f*10)>old){old=Math.floor(f*10);log('pass',old)}}})
    const c=new OffscreenCanvas(im.width,im.height)
    c.getContext('2d').putImageData(new ImageData(im.data,im.width,im.height),0,0)
    await post('baseline.png',await c.convertToBlob())
  }
}
run().then(()=>post('done','')).catch(e=>post('done',e.stack||String(e)))
