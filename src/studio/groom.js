import { KIND, underColor } from '../hair/hair.js'
import { browLayer } from './brows.js'
import { buffers, point, add, sub, mul, cross, unit } from './mesh.js'

// The three immutable groom textures describe roots, widths and strand-local points.
// Reading them avoids exporting a wind frame or retaining a second copy in the editor.
function read(gl,t,integer=false) {
  const fb=gl.createFramebuffer()
  try {
    const out=integer?new Uint32Array(t.w*t.h*4):new Float32Array(t.w*t.h*4)
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb)
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t.tex,0)
    gl.readPixels(0,0,t.w,t.h,integer?gl.RGBA_INTEGER:gl.RGBA,integer?gl.UNSIGNED_INT:gl.FLOAT,out)
    if(gl.getError())throw Error('Cannot read groom data')
    return out
  } finally {gl.deleteFramebuffer(fb)}
}
function frame(rest,ids,w,delta) {
  const [a,b,c]=ids.map(i=>delta?add(point(rest,i),point(delta,i)):point(rest,i))
  const u=unit(sub(b,a)),n=unit(cross(u,sub(c,a))),v=cross(n,u)
  const origin=add(mul(a,w[0]),add(mul(b,w[1]),mul(c,w[2])))
  return ([x,y,z])=>add(origin,add(mul(u,x),add(mul(v,y),mul(n,z))))
}
function strands(e,h,d,L) {
  const A=read(e.gl,L.A,true),B=read(e.gl,L.B),P=read(e.gl,L.pts)
  const {dark,light,grey}=underColor(e.params,L.kind)
  const count=Math.min(L.n,Math.floor(180000/L.K)),K=L.K
  const m=buffers(count*K*2),indices=[]
  m.color=new Float32Array(m.pos.length)
  const facial=L.kind===KIND.lashes
  const roots=[]
  for(let i=0;i<count;i++){
    const id=Math.floor(i*L.n/count),j=id*4,off=4*(Math.floor(id/L.per)*2048+(id%L.per)*K)
    const ids=[A[j]&65535,A[j]>>>16,A[j+1]&65535]
    const w=[(A[j+1]>>>16)/65535,(A[j+2]&65535)/65535]
    w.push(1-w[0]-w[1])
    const place=frame(h.rest,ids,w),local=[],centers=[]
    for(let k=0;k<K;k++){
      const p=Array.from(P.subarray(off+4*k,off+4*k+3))
      local.push(p);centers.push(place(p))
    }
    const color=(id*.618033989)%1<grey?light:dark
    if(facial)roots.push({ids,w,local,centers})
    const view=facial||L.kind===KIND.brows?[0,0,1]:unit(sub(centers[0],[0,h.eyes[0][1],0]))
    for(let k=0;k<K;k++){
      const t=unit(sub(centers[Math.min(K-1,k+1)],centers[Math.max(0,k-1)]))
      let side=cross(t,view)
      if(Math.hypot(...side)<.1)side=cross(t,[0,1,0])
      side=unit(side)
      const half=.5*B[j+1]*(L.n/count)*(1-.85*(k/(K-1))**2.2)
      const b=2*(i*K+k)
      for(let v=b;v<=b+1;v++){
        m.pos.set(add(centers[k],mul(side,v===b?-half:half)),3*v)
        m.norm.set(unit(cross(side,t)),3*v)
        m.color.set(color,3*v)
        m.joints[4*v]=5;m.weights[4*v]=1
      }
      if(k)indices.push(b-2,b-1,b,b,b-1,b+1)
    }
  }
  m.idx=new Uint32Array(indices)
  if(facial)for(const [key,delta] of Object.entries(d)){
    let target
    roots.forEach(({ids,w,local,centers},i)=>{
      if(!ids.some(v=>point(delta,v).some(x=>Math.abs(x)>1e-7)))return
      target??=new Float32Array(m.pos.length)
      const place=frame(h.rest,ids,w,delta)
      for(let k=0;k<K;k++){
        const diff=sub(place(local[k]),centers[k]),o=(i*K+k)*6
        target.set(diff,o);target.set(diff,o+3)
      }
    })
    if(target)m.shapes[key]=target
  }
  return m
}
export function grooms(e,h,d,head) {
  return Object.values(e.hair.layers).filter(L=>L?.n&&L.kind!==KIND.fuzz)
    .map(L=>{
      const m=strands(e,h,d,L)
      return [L.name,L.kind===KIND.brows?browLayer(head,m,L.K):m]
    })
}
