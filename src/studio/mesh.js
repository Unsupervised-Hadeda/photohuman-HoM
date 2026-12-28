// Work in geometry space until the final scatter to seam-split render vertices.
export const sub=(a,b)=>a.map((x,i)=>x-b[i])
export const add=(a,b)=>a.map((x,i)=>x+b[i])
export const mul=(a,s)=>a.map(x=>x*s)
export const unit=a=>mul(a,1/(Math.hypot(...a)||1))
export const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a]
export const point=(v,i)=>[v[i*3],v[i*3+1],v[i*3+2]]
export function buffers(count){
  return {pos:new Float32Array(count*3),norm:new Float32Array(count*3),joints:new Uint8Array(count*4),
    weights:new Float32Array(count*4),shapes:{}}
}
export function normals(h){
  const sums=new Float32Array(h.nGeo*3)
  for(const part of [h.a.idx_skinHead,h.a.idx_skinBody,h.a.idx_teeth,h.a.idx_tongue,...h.extras]){
    const idx=part.idx||part, geo=part.rGeo||h.a.rGeo, off=part.off||0
    for(let i=0;i<idx.length;i+=3){
      const a=geo[idx[i]]+off,b=geo[idx[i+1]]+off,c=geo[idx[i+2]]+off
      const p=point(h.rest,a),n=cross(sub(point(h.rest,b),p),sub(point(h.rest,c),p))
      for(const j of [a,b,c])for(let k=0;k<3;k++)sums[3*j+k]+=n[k]
    }
  }
  for(let j=0;j<h.nGeo;j++)sums.set(unit(point(sums,j)),3*j)
  return sums
}
export function expressions(h){
  const a=h.a, out={}
  h.meta.expressions.forEach((name,s)=>{
    const d=new Float32Array(h.nHead*3)
    for(let k=a.exprOff[s];k<a.exprOff[s+1];k++)
      d.set(a.exprDelta.subarray(k*3,k*3+3),a.exprIdx[k]*3)
    out[name]=d
  })
  return out
}
export function surface(e,name,norm,deltas,g){
  const h=e.human,a=g||h.a,off=g?.off||0
  let index=g?(g.shown||g.idx).subarray(0,g.count):a['idx_'+name]
  if(name==='skinBody'){
    const hide=e.clothes.mask
    index=index.filter((_,k)=>{
      const i=k-k%3
      return ![0,1,2].every(j=>hide[a.rGeo[index[i+j]]])
    })
    if(index.length!==h.range.skinBody.count)throw Error('Clothing mask mismatch')
  }
  let uv=a.rUV
  if(g){
    const gl=e.gl, previous=gl.getParameter(gl.ARRAY_BUFFER_BINDING)
    gl.bindBuffer(gl.ARRAY_BUFFER,g.bufs[1])
    uv=new Float32Array(g.rGeo.length*2)
    gl.getBufferSubData(gl.ARRAY_BUFFER,0,uv)
    gl.bindBuffer(gl.ARRAY_BUFFER,previous)
  }
  const render=[...new Set(index)], map=new Map(render.map((x,i)=>[x,i]))
  const m=buffers(render.length)
  m.idx=Uint32Array.from(index,r=>map.get(r))
  m.geo=Uint32Array.from(render,r=>a.rGeo[r]+off)
  m.uv=new Float32Array(render.length*2)
  render.forEach((r,i)=>{
    const v=a.rGeo[r]
    m.pos.set(point(h.rest,v+off),3*i)
    const normal=point(norm,v+off)
    m.norm.set(Math.hypot(...normal)>0?normal:[0,1,0],3*i)
    m.uv.set([uv[2*r],1-uv[2*r+1]],2*i)
    let sum=0
    for(let k=0;k<4;k++)sum+=a.skinWgt[v*4+k]
    if(!sum)throw Error('Missing weights '+name)
    for(let k=0;k<4;k++){
      const w=a.skinWgt[v*4+k]
      m.joints[i*4+k]=w?a.skinIdx[v*4+k]:0
      m.weights[i*4+k]=w/sum
    }
  })
  if(!g&&name!=='skinBody')for(const [key,d] of Object.entries(deltas)){
    const target=new Float32Array(m.pos.length)
    m.geo.forEach((v,i)=>target.set(point(d,v),i*3))
    if(target.some(Boolean))m.shapes[key]=target
  }
  return m
}
