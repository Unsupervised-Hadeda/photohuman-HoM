import { Earrings } from '../earrings.js'
import { Glasses } from '../glasses.js'
import { METALS } from '../jewels.js'
import { buffers, unit } from './mesh.js'

// Run the original fitting routines in neutral space. Intercept their upload on
// private instances so no live buffers, swing history or editor settings change.
function piece({n,data,index},matrix) {
  const m=buffers(n)
  m.idx=index
  for(let i=0;i<n;i++){
    const j=i*10,M=matrix(data[j+9]>>4)
    const transform=(k,w)=>[0,1,2].map(r=>M[r]*data[k]+M[r+4]*data[k+1]+M[r+8]*data[k+2]+w*M[r+12])
    m.pos.set(transform(j,1),i*3)
    m.norm.set(unit(transform(j+3,0)),i*3)
    m.joints[i*4]=5;m.weights[i*4]=1
  }
  return m
}
export function accessories(glb,h,params) {
  const engine={human:h,params}
  const capture=(_,mesh)=>mesh
  function add(name,m,color,metallicFactor,roughnessFactor,alpha=1){
    glb.mesh(name,m,{doubleSided:true,alphaMode:alpha===1?'OPAQUE':'BLEND',
      pbrMetallicRoughness:{baseColorFactor:[...color,alpha],metallicFactor,roughnessFactor}})
  }
  if(params.glasses.style!=='none'){
    const g=new Glasses(engine)
    g._upload=capture
    g._fit(true)
    if(!g.frame||!g.lens)throw Error('Could not fit glasses.')
    const {uBody,uTint,uMetal,uPaint}=g.look
    const wire=!uPaint[3]&&!uBody[3]&&Math.max(...uBody.slice(0,3))<.001
    add('Frames',piece(g.frame,()=>h.head),(wire?uMetal:uBody).slice(0,3),wire?1:0,.24)
    add('Lenses',piece(g.lens,()=>h.head),uTint.slice(0,3),0,.09,.08+.8*uTint[3])
  }
  if(params.earrings.style!=='none'){
    const g=new Earrings(engine)
    g._upload=capture
    g._place();g._settle()
    const metal=METALS[params.earrings.metal]||METALS.gold
    for(const i of [0,1]){
      const m=piece(g.mesh,k=>g.M.subarray((i*3+k)*16))
      add(i?'Earring.R':'Earring.L',m,metal.f0,1,metal.rough)
    }
  }
}
