// Keep camera, lighting, display curve and downsampling identical to VTR-008C.
import {readFileSync} from 'node:fs'
export function viewer(){
 const html=readFileSync(new URL('../VTR-008C/viewer.html',import.meta.url),'utf8')
 return html.replaceAll('VTR-008C','VTR-008D')
 .replace(' const result=', ' const start=performance.now(); const result=')
 .replace(' const meshes=', ' const imported=performance.now(); scene.activeCamera=cam; if(scene.getTransformNodeByName("Hips"))result.meshes[0].position.y=-.01954354; const meshes=')
 .replace("scene.getTransformNodeByName(name)", "scene.getTransformNodeByName(name)||scene.getTransformNodeByName(name==='left_eye'?'LeftEye':'RightEye')")
 .replace(/ if\(meshes.length[\s\S]*?   const out=new/, `
 if(nodes.some(x=>!x))throw Error(JSON.stringify(checks))
 const neck=scene.getTransformNodeByName('neck')||scene.getTransformNodeByName('Neck')
 const gl=engine._gl,info=gl.getExtension('WEBGL_debug_renderer_info')
 checks.gpu=info&&gl.getParameter(info.UNMASKED_RENDERER_WEBGL)
 checks.importMs=imported-start
 const instrumentation=new B.SceneInstrumentation(scene)
 scene.render();await scene.whenReadyAsync();scene.render();gl.finish()
 checks.readyMs=performance.now()-start
 engine.setSize(800,1000,true)
 scene.render();await scene.whenReadyAsync();gl.finish()
 checks.frames=[]
 for(let i=0;i<24;i++){
   const t=performance.now()
   scene.render();gl.finish()
   checks.frames.push([performance.now()-t,instrumentation.drawCallsCounter.current])
 }
 engine.setSize(2400,3000,true)
 async function capture(name){
   const test=name
   if(name==='hidden')name='half'
   for(const m of meshes)if(/^(Eye[.][LR]$|Eyes_primitive)/.test(m.name))m.setEnabled(test!=='hidden')
   pose(name==='leg'?'body':name)
   const leg=scene.getTransformNodeByName('LeftUpLeg')
   if(leg)leg.rotationQuaternion=B.Quaternion.RotationYawPitchRoll(0,name==='leg'?-.65:0,0)
   const knee=scene.getTransformNodeByName('LeftLeg')
   if(knee)knee.rotationQuaternion=B.Quaternion.RotationYawPitchRoll(0,name==='leg'?.8:0,0)
   const sample=test.startsWith('sample')
   if(sample){
     engine.setSize(800,1000,true)
     cam.alpha-=Number(test.slice(6))*.002
   }
   if(name==='orbit')cam.alpha-=.008
   const combo=name==='combined'
   act(name==='blink'?1:name==='half'?.5:combo?.35:0,name==='smile'?.8:combo?.65:0,0)
   for(const t of targets){
     if(/^eyeBlink/.test(t.name))t.influence=name==='blink'?1:name==='half'?.5:combo?.35:0
     if(/^mouthSmile/.test(t.name))t.influence=name==='smile'?.8:combo?.65:0
     if(['outer_brow_raiser_l','browOuterUpLeft'].includes(t.name))t.influence=name==='brow'?1:combo?.85:0
   }
   for(const [i,node] of nodes.entries())node.rotationQuaternion=B.Quaternion.RotationYawPitchRoll(combo?.19:name==='left'&&!i?.26:name==='right'&&i?-.26:0,0,0)
   neck.rotationQuaternion=B.Quaternion.RotationYawPitchRoll(name==='neck'?.34:0,0,0)
   scene.render();await scene.whenReadyAsync();scene.render();scene.render()
   checks[test]={active:targets.filter(t=>t.influence).map(t=>t.name),eyeYaw:nodes.map(n=>n.rotationQuaternion.toEulerAngles().y),draws:instrumentation.drawCallsCounter.current,gl:gl.getError()}
   if(sample){const c=new OffscreenCanvas(800,1000);c.getContext('2d').drawImage(canvas,0,0);return c.convertToBlob()}
   const out=new`)
 .replace('engine.runRenderLoop(()=>scene.render())','')
}



