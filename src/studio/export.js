import { accessories } from './accessories.js'
import { GLB } from './glb.js'
import { normals, expressions, surface } from './mesh.js'
import { eyes, neutral } from './eyes.js'
import { atlases } from './bake.js'
import { grooms } from './groom.js'

function material(color,roughnessFactor,baseColorTexture) {
  return {doubleSided:true,pbrMetallicRoughness:{
    baseColorFactor:[...color,1],metallicFactor:0,roughnessFactor,baseColorTexture}}
}
async function baked(glb,name,maps) {
  const [base,normal,orm]=await Promise.all(maps)
  const mat=material([1,1,1],1,await glb.texture(name+' color',base))
  mat.normalTexture=await glb.texture(name+' detail',normal)
  const texture=await glb.texture(name+' ORM',orm)
  mat.pbrMetallicRoughness.metallicRoughnessTexture=texture
  mat.occlusionTexture={...texture,strength:.85}
  return mat
}
function snapshot(e) {
  const gl=e.gl,fb=gl.getParameter(gl.FRAMEBUFFER_BINDING),vp=gl.getParameter(gl.VIEWPORT)
  const vao=gl.getParameter(gl.VERTEX_ARRAY_BINDING),program=gl.getParameter(gl.CURRENT_PROGRAM)
  const flags=[gl.DEPTH_TEST,gl.CULL_FACE,gl.BLEND].map(k=>[k,gl.isEnabled(k)])
  try {
    const d=expressions(e.human),h=neutral(e.human,d),norm=normals(h)
    const meshes=new Map(),engine={human:h,gl,clothes:e.clothes}
    for(const name of ['skinHead','skinBody','teeth','tongue'])meshes.set(name,surface(engine,name,norm,d))
    for(const g of h.extras)meshes.set(g.id,surface(engine,g.id,norm,d,g))
    const glb=new GLB()
    glb.rig(h)
    accessories(glb,h,e.params)
    const {skin,hair,brows,lashes,beard,eyes:eye,clothes,earrings,glasses}=e.params
    glb.doc.extras={photohuman:structuredClone({skin,hair,brows,lashes,beard,eyes:eye,clothes,earrings,glasses,sliders:h.sliders})}
    return {glb,meshes,hairs:grooms(e,h,d,meshes.get('skinHead')),eyes:eyes(e,h,d),maps:atlases(e,h,norm)}
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.viewport(...vp);gl.bindVertexArray(vao);gl.useProgram(program)
    for(const [k,on] of flags)on?gl.enable(k):gl.disable(k)
  }
}

export async function character(e,id=e.people.current?.id) {
  const person=e.people.current
  if(!person?.local||person.id!==id)throw Error('Select a person made from a photo.')
  await e.clothes.busy()
  await e.hair.ready()
  const raw=await e.people.studioMaps(id)
  if(person!==e.people.current||e.human.dirtyShape||e.hair.busy||e.photo||e.people.making)
    throw Error('Wait for the person to finish loading.')
  if(!['top','bottom'].every(kind=>e.human.extras.some(g=>g.def.kind===kind&&g.count)))
    throw Error('Clothes are still loading.')
  const {glb,meshes,hairs,eyes,maps}=snapshot(e)
  for(const [name,m] of meshes){
    const mat=maps.has(name)?await baked(glb,name,maps.get(name)):
      name==='teeth'?material([.64,.56,.45],.32):material([.32,.065,.06],.42)
    glb.mesh(name,m,mat)
  }
  for(const [i,{map,ball,rim}] of eyes.entries()){
    const name=i?'Eye.R':'Eye.L'
    glb.mesh(name,ball,material([1,1,1],.125,await glb.texture(name,await map)))
    glb.mesh(name+' rim',rim,material([.36,.18,.145],.19))
  }
  for(const [name,m] of hairs){
    if(!m.coverage){glb.mesh(name,m,material([1,1,1],.54));continue}
    const map=await glb.texture(name+' coverage',await m.coverage)
    glb.mesh(name,m,{...material([1,1,1],.97,map),alphaMode:'BLEND',doubleSided:false})
  }
  for(const [key,blob] of Object.entries(raw))
    glb.doc.extras.photohuman[key]={mimeType:blob.type,bufferView:glb.view(await blob.arrayBuffer())}
  return glb.finish()
}
export async function download(app,id) {
  const e=app.engine
  if(app.build.active||app.add.active||app.store.going)throw Error('Wait for the person to finish loading.')
  const name=e.people.current.name.replace(/[^\p{L}\p{N}_-]+/gu,'-')||'person'
  const blob=await character(e,id)
  const a=document.createElement('a')
  a.download=name+'.glb';a.href=URL.createObjectURL(blob)
  document.body.append(a);a.click();a.remove()
  setTimeout(()=>URL.revokeObjectURL(a.href),60000)
  return 'GLB prepared. Check your downloads.'
}
