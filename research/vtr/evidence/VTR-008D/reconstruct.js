  const config=await (await fetch('settings.json')).json()
  if(mode!=='export'){
    e.params.hair.style=mode==='hair'?'short':'bald'
    await e.settled(60000)
    await e.hair.ready()
  }
  const freeze=()=>{
    e.params.acting.alive=false;e.acting.off=true
    e.human.expr.fill(0);e.human.pose.fill(0);e.human.root.fill(0)
    Object.assign(e.camera,structuredClone(config.camera))
    e.render(0)
  }
  freeze()
  const scene={...structuredClone(config.camera),width:800,height:1000}
  const settings={camera:e.camera,params:e.params,sliders:e.human.sliders,eyes:e.human.eyes,quality:p.quality,notes:p.notes,pose:[...e.human.pose],expr:[...e.human.expr],layers:Object.values(e.hair.layers).map(l=>l&&[l.name,l.n,l.K]),expressions:e.human.meta.expressions}
  await post(mode+'.json',JSON.stringify(settings,null,2))
  if(mode==='export'){
    await log('rendering')
    const im=await e.renderPhoto({width:800,height:1000,samples:96,budgetMs:0})
    const canvas=new OffscreenCanvas(im.width,im.height)
    canvas.getContext('2d').putImageData(new ImageData(im.data,im.width,im.height),0,0)
    await post('upstream.png',await canvas.convertToBlob())
  }
  if(mode==='legacy'||mode==='mix'){
    const module=await import('/src/studio/export.js')
    await post(mode==='mix'?'M.glb':'Y.glb',await module.character(e))
    return
  }
  const script=d.createElement('script');script.type='module'
  script.textContent="import {exportModel} from '/src/export/model.js'; window.exportModel=exportModel; window.hom=()=>import('/legacy/src/studio/export.js')"
  d.body.append(script)
  while(!w.exportModel)await sleep(100)
  const state=()=>JSON.stringify([p.id,e.params,e.human.sliders,...e.human.rest,...e.human.expr,...e.human.pose])
  for(const id of mode==='hair'?['H']:['B','C','X']){
    freeze()
    const before=state(),t=performance.now()
    await log('exporting',id)
    let file
    if(id==='X'){
      e.people.studioMaps=async()=>{const {albedo,relief}=await e.people.figure();return {albedo,relief}}
      file=await (await w.hom()).character(e)
    }else file=await w.exportModel(e,{onProgress:f=>log(id,f),scene:id==='B'?null:structuredClone(scene)})
    await log(id,file.size,Math.round(performance.now()-t),'ms, unchanged',before===state(),'gl',e.gl.getError())
    await post(id+'.glb',file)
  }



