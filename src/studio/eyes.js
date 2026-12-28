import { eyeballMesh, fitLids, lidState, rimIndices, NS, SUB, CROSS, CG } from '../materials/eyes.js'
import { buffers, cross, point, add, mul, sub } from './mesh.js'
import { eyeMap } from './bake.js'

// Apply the runtime cornea clearance to a private neutral copy and to shape endpoints.
export function neutral(human,deltas) {
  const h=Object.create(human)
  h.J=human.J.map(()=>[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1])
  h.head=h.J[5]
  h.pose=new Float32Array(human.pose.length)
  h.lids=human.lids.map(a=>a.slice())
  h.cur=human.cur.slice()
  h.rest=human.rest.slice()
  for(let i=0;i<h.nHead;i++)h.cur.set(point(h.rest,i),4*i)
  const state={src:[],off:[]}
  function solve(delta) {
    for(const L of h.lids)for(let k=0;k<L.length;k+=2){
      const v=L[k],p=point(human.rest,v)
      h.cur.set(delta?add(p,point(delta,v)):p,4*v)
    }
    fitLids(h,state)
    h.lids.forEach((L,i)=>{
      const c=h.eyes[i].slice(0,3)
      for(let k=0;k<L.length;k+=2){
        const v=L[k],p=sub(Array.from(h.cur.subarray(4*v,4*v+3)),c)
        const q=add(c,mul(p,Math.max(1,L[k+1]/(Math.hypot(...p)||1))))
        if(delta)delta.set(sub(q.map(Math.fround),point(h.rest,v)),3*v)
        else h.rest.set(q,3*v)
      }
    })
  }
  solve()
  for(const d of Object.values(deltas))solve(d)
  return h
}

// Frontal refraction approximation using Photohuman's iris grain and sclera atlas.
// Highlights are left to the importing renderer.
const iris=`in vec2 vUV;out vec4 o;
uniform sampler2D tIris,tSclera;
uniform vec4 uToneA,uToneB,uToneC;
uniform float radius,flip;
uniform vec3 uSkinTone;
void main(){
 vec2 q=(vUV-.5)*vec2(30.,-30.); float rho=length(q);
 vec2 dir=q/max(.0001,rho);dir.x*=flip;
 float a=flip>0.?.35:2.1,c=cos(a),s=sin(a);
 float R=radius,r=rho*.91,rp=uToneA.w;
 float t=r<rp?.25*r/rp:.25+.75*min((r-rp)/(R-rp),1.);
 vec3 m=textureLod(tIris,.5+.4975*mat2(c,s,-s,c)*dir*t,1.).rgb;
 vec3 color=mix(uToneB.rgb,uToneA.rgb,smoothstep(.1,.75,m.b))*pow(m.r/.4+.03,.97);
 color+=uToneC.rgb*(.55*m.r*m.r*m.r*(.6+.8*m.b));
 color*=smoothstep(rp-.07,rp+.08,r)*(1.-uToneB.w*.88*smoothstep(.76,1.,r/R)) * 1.45;
 float red=uToneC.w,dk=saturate((.30-luma(uSkinTone))/.24);
 vec3 S=textureLod(tSclera,.5+.5*dir*asin(min(1.,rho/14.6))/1.74533,1.).rgb;
 vec3 white=mix(vec3(.59,.532,.472),vec3(.285,.23,.176),dk);
 white*=exp(-S.r*vec3(.16,1.05,.95)*(.5+1.6*red+1.6*red*red)-S.g*(.45+1.5*red)*vec3(.1,.44,.4));
 white*=.86-.48*smoothstep(6.,13.,rho);
 o=vec4(toSRGB(mix(color+.001,white,smoothstep(R-.55,R+.55,rho))),1.);
}`
export function eyes(e,h,deltas) {
  const u=e.materials.find(m=>m.name==='eyes').uniforms(e,'SHADE')
  u.uToneA[3]=1.15+2.6*e.params.eyes.pupil
  const {v,x}=eyeballMesh()
  return h.eyes.map((eye,side)=>{
    const scale=eye[3]/14.5,c=eye.slice(0,3)
    const map=eyeMap(e,iris,{...u,radius:5.72*e.params.eyes.irisSize,flip:side?-1:1})
    function mesh(data,idx,joint) {
      const n=data.length/8,m=buffers(n)
      m.idx=idx
      for(let i=0;i<n;i++){
        m.pos.set(add(c,mul(Array.from(data.subarray(8*i,8*i+3)),scale)),3*i)
        m.norm.set(data.subarray(8*i+3,8*i+6),3*i)
        m.joints[i*4]=joint;m.weights[i*4]=1
      }
      return m
    }
    const ball=mesh(v,x,6+side)
    ball.uv=new Float32Array(v.length/4)
    for(let i=0;i<v.length/8;i++)ball.uv.set([.5+v[8*i]/30,.5-v[8*i+1]/30],2*i)
    const data=side?e.eyes.data.lidR:e.eyes.data.lidL,n=data.loop[0].length
    const V=new Float32Array((n*SUB*CROSS+CG[0]*CG[1])*8),idx=rimIndices(n)
    const ids=new Set(data.loop.flat())
    function rimAt(delta) {
      for(const id of ids)h.cur.set(add(point(h.rest,id),delta?point(delta,id):[0,0,0]),4*id)
      lidState(h,side,data,{lid:new Float32Array((NS+1)*4)},V)
      return mesh(V,idx,5)
    }
    const rim=rimAt()
    // The runtime draws both sides. Orient the mirrored rim for importers using face normals.
    for(let i=0;i<idx.length;i+=3){
      const a=point(rim.pos,idx[i]),b=point(rim.pos,idx[i+1]),c=point(rim.pos,idx[i+2])
      const n=cross(sub(b,a),sub(c,a)),normal=point(rim.norm,idx[i])
      if(n.reduce((s,x,k)=>s+x*normal[k],0)<0)[idx[i+1],idx[i+2]]=[idx[i+2],idx[i+1]]
    }
    for(const [key,d] of Object.entries(deltas)){
      if(![...ids].some(i=>point(d,i).some(Boolean)))continue
      const q=rimAt(d).pos
      const shape=q.map((p,i)=>p-rim.pos[i])
      if(shape.some(Boolean))rim.shapes[key]=shape
    }
    return {map,ball,rim}
  })
}
