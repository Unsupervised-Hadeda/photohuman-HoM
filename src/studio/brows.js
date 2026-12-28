import { buffers, point } from './mesh.js'

// A brow hair covers a fraction of a pixel at portrait distance. Preserve its
// coverage in a filtered texture instead of sampling an opaque triangle per hair.
export function browLayer(head,strands,K){
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  strands.pos.forEach((x,i)=>{
    const a=i%3
    lo[a]=Math.min(lo[a],x)
    hi[a]=Math.max(hi[a],x)
  })
  // Orthographic projection in the neutral head frame. Keep only the front
  // surface near the groom and include whole triangles for exact deformation.
  const index=[],ids=new Map()
  for(let i=0;i<head.idx.length;i+=3){
    const tri=head.idx.subarray(i,i+3)
    if(tri.every(v=>head.pos[3*v+2]<lo[2]-.008)||tri.every(v=>head.norm[3*v+2]<=0))continue
    if([0,1].some(a=>tri.every(v=>head.pos[3*v+a]<lo[a]-.001)||
      tri.every(v=>head.pos[3*v+a]>hi[a]+.001)))continue
    for(const v of tri){
      if(!ids.has(v))ids.set(v,ids.size)
      index.push(ids.get(v))
    }
  }
  if(!ids.size)throw Error('No face surface under brows')
  const m=buffers(ids.size)
  m.idx=new Uint32Array(index)
  m.uv=new Float32Array(2*ids.size)
  for(const [v,i] of ids){
    m.pos.set(point(head.pos,v),3*i)
    m.pos[3*i+2]+=.00015
    m.norm.set(point(head.norm,v),3*i)
    for(const key of ['weights','joints'])m[key].set(head[key].subarray(4*v,4*v+4),4*i)
    for(const a of [0,1]){
      lo[a]=Math.min(lo[a],m.pos[3*i+a])
      hi[a]=Math.max(hi[a],m.pos[3*i+a])
    }
  }
  for(const [key,delta] of Object.entries(head.shapes)){
    const d=new Float32Array(m.pos.length)
    for(const [v,i] of ids)d.set(point(delta,v),3*i)
    if(d.some(Boolean))m.shapes[key]=d
  }
  const width=2048, pad=32, scale=(width-2*pad)/(hi[0]-lo[0])
  const height=Math.ceil((hi[1]-lo[1])*scale)+2*pad
  const xy=([x,y])=>[pad+(x-lo[0])*scale,pad+(hi[1]-y)*scale]
  for(const i of ids.values()){
    const [x,y]=xy(point(m.pos,i))
    m.uv.set([x/width,y/height],2*i)
  }
  const canvas=new OffscreenCanvas(width,height),ctx=canvas.getContext('2d')
  const srgb=x=>Math.round(255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055))
  for(let i=0;i<strands.pos.length/3;i+=2*K){
    ctx.fillStyle='rgb('+point(strands.color,i).map(srgb).join(',')+')'
    ctx.beginPath()
    for(let k=0;k<K;k++)ctx.lineTo(...xy(point(strands.pos,i+2*k)))
    for(let k=K-1;k>=0;k--)ctx.lineTo(...xy(point(strands.pos,i+2*k+1)))
    ctx.fill()
  }
  m.coverage=canvas.convertToBlob()
  return m
}
