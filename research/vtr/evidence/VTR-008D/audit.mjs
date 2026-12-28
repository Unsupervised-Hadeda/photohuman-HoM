// Focused independent checks for the two writers' indexed GLBs.
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {shapes} from '../../generated/VTR-008D/pin/src/export/rig.js'
const file=f=>new URL('../../generated/VTR-008D/'+f,import.meta.url)
const hash=b=>createHash('sha256').update(b).digest('hex')
const read=f=>JSON.parse(readFileSync(file(f)))
const results={},heads={}
function dimensions(b){
 if(b.readUInt32BE(0)===0x89504e47)return [b.readUInt32BE(16),b.readUInt32BE(20)]
 assert.equal(b.readUInt16BE(0),0xffd8)
 for(let k=2;k<b.length;k+=2+b.readUInt16BE(k+2))
    if([192,193,194].includes(b[k+1]))return [b.readUInt16BE(k+7),b.readUInt16BE(k+5)]
 throw Error('bad image')
}
const info=read('export.json'),mapping=shapes(info.expressions)
for(const name of ['A','B','C','X','Y','H','U','P','M']){
 const path=file(name==='A'?'../VTR-008C/north.glb':name+'.glb')
 if(!existsSync(path))continue
 const b=readFileSync(path),end=20+b.readUInt32LE(12),d=JSON.parse(b.subarray(20,end)),bin=b.subarray(end+8)
 assert.equal(b.readUInt32LE(0),0x46546c67)
 assert.equal(b.readUInt32LE(4),2)
 assert.equal(b.readUInt32LE(8),b.length)
 assert.equal(b.readUInt32LE(16),0x4e4f534a)
 assert.equal(b.readUInt32LE(end+4),0x004e4942)
 assert.equal(b.readUInt32LE(end),bin.length)
 assert.equal(d.buffers[0].byteLength,bin.length)
 const skin=d.skins[0],count=skin.joints.length
 const r=results[name]={sha:hash(b),bytes:b.length,meshes:d.meshes.length,materials:d.materials.length,textures:d.textures.length,joints:count,images:[],rgba:0,vertices:0,triangles:0,hair:0,primitives:0,expanded:0,parts:[],empty:[],inverseError:0,uvOutside:0,meta:Object.keys(d.asset.extras||{}),scene:d.asset.extras?.photohuman}
 const view=i=>{const v=d.bufferViews[i],s=v.byteOffset||0;assert(!v.buffer&&s%4===0&&s+v.byteLength<=bin.length);return bin.subarray(s,s+v.byteLength)}
 d.bufferViews.forEach((_,i)=>view(i))
 const raw=(i,type,n,off=0)=>{const bytes=view(i),T=({5121:Uint8Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array})[type];assert(off+n*T.BYTES_PER_ELEMENT<=bytes.length);return new T(bytes.buffer,bytes.byteOffset+off,n)}
 const stored=new Set(),targets=new Set(),live=new Set(),morphHash=createHash('sha256')
 function attr(i,morph=false){
   const a=d.accessors[i],w=({VEC2:2,VEC3:3,VEC4:4,SCALAR:1,MAT4:16})[a.type],n=a.count*w
   const v=a.bufferView==null?new Float32Array(n):raw(a.bufferView,a.componentType,n,a.byteOffset||0).slice()
   if(morph){r.expanded+=v.byteLength;if(a.bufferView!=null)stored.add(a.bufferView)}
   if(a.sparse){
     const s=a.sparse,idx=raw(s.indices.bufferView,s.indices.componentType,s.count),x=raw(s.values.bufferView,5126,w*s.count)
     stored.add(s.indices.bufferView);stored.add(s.values.bufferView)
     idx.forEach((j,k)=>{assert(j<a.count&&(!k||j>idx[k-1]));v.set(x.subarray(k*w,k*w+w),j*w)})
   }
   assert(v.every(Number.isFinite))
   if(a.min)assert(v.every((x,k)=>x>=a.min[k%w]-1e-6&&x<=a.max[k%w]+1e-6))
   if(morph)morphHash.update(v)
   return v
 }
 for(const img of d.images){
   const bytes=view(img.bufferView),[w,h]=dimensions(bytes)
   r.images.push([img.name,w,h,hash(bytes)]);r.rgba+=4*w*h
 }
 for(const t of d.textures)assert(d.images[t.source])
 const inv=attr(skin.inverseBindMatrices),world=[]
 for(const [j,id] of skin.joints.entries()){
   const parent=d.nodes.findIndex(n=>n.children?.includes(id))
   const p=world[id]=d.nodes[id].translation.map((x,k)=>x+(world[parent]?.[k]||0))
   for(let k=0;k<16;k++)r.inverseError=Math.max(r.inverseError,Math.abs(inv[16*j+k]-(k%5===0?1:k>=12&&k<15?-p[k-12]:0)))
 }
 assert(r.inverseError<.00001)
 for(const mesh of d.meshes)for(const [j,p] of mesh.primitives.entries()){
   const a=p.attributes,P=attr(a.POSITION),n=P.length/3,N=attr(a.NORMAL),idx=attr(p.indices),J=attr(a.JOINTS_0),W=attr(a.WEIGHTS_0),uv=a.TEXCOORD_0!=null&&attr(a.TEXCOORD_0)
   const mat=d.materials[p.material],t=idx.length/3
   assert(mat&&Number.isInteger(t)&&idx.every(x=>x<n))
   assert(J.every(x=>x<count)&&W.every(x=>x>=0))
   for(const k of Object.values(a))assert.equal(d.accessors[k].count,n)
   if(uv)r.uvOutside+=uv.filter(x=>x<0||x>1).length
   const seams=new Map()
   for(let i=0;i<n;i++){
     assert(Math.abs(Math.hypot(...N.subarray(i*3,i*3+3))-1)<.001)
     assert(Math.abs(W.subarray(i*4,i*4+4).reduce((s,x)=>s+x,0)/(d.accessors[a.WEIGHTS_0].normalized?255:1)-1)<.00001)
     seams.set(P.subarray(i*3,i*3+3).join(),i)
   }
   if(!r.primitives)heads[name]=P
   r.primitives++;r.vertices+=n;r.triangles+=t
   if(/hair|brows|lashes/i.test(mat.name))r.hair+=t
   const names=mesh.extras?.targetNames||[]
   assert.equal(names.length,p.targets?.length||0)
   const active=[]
   for(const [k,m] of (p.targets||[]).entries()){
     targets.add(names[k])
     const delta=attr(m.POSITION,true);assert.equal(delta.length,P.length)
     if(m.NORMAL!=null)assert.equal(attr(m.NORMAL,true).length,P.length)
     if(delta.some(Boolean)){live.add(names[k]);active.push(names[k])}
   }
   r.parts.push([mesh.name,j,mat.name,n,t,n-seams.size,active.length])
 }
 r.morphHash=morphHash.digest('hex')
 r.stored=[...stored].reduce((s,i)=>s+d.bufferViews[i].byteLength,0)
 r.targets=targets.size;r.empty=[...targets].filter(n=>!live.has(n))
 if(count===24){
   assert(mapping.every(m=>targets.has(m.name)))
   r.unmapped=info.expressions.filter(n=>!mapping.some(m=>Object.keys(m.set).length===1&&m.set[n]&&live.has(m.name)))
 }
 if(d.extras?.photohuman)for(const key of ['albedo','relief'])r[key]=hash(view(d.extras.photohuman[key].bufferView))
 if(existsSync(file(name+'-checks.json'))){
   const c=read(name+'-checks.json'),f=c.frames.map(x=>x[0]).sort((a,b)=>a-b)
   r.runtime=[c.importMs,c.readyMs,c.neutral.draws,f[11],f[22],c.reset&&hash(readFileSync(file(name+'-neutral.png')))===hash(readFileSync(file(name+'-reset.png')))]
 }
 console.log(name,...['vertices','triangles','hair','primitives','targets','rgba','expanded','stored','uvOutside','inverseError'].map(k=>r[k]),r.empty,r.unmapped,r.runtime)
}
for(const id of ['C','P','U'])assert.equal(results.B.morphHash,results[id].morphHash)
for(const [name,v] of Object.entries(heads)){
 const ref=heads.A
 const shift=results[name].joints===24?.01954354:0
 const dist=[]
 for(let i=0;i<v.length;i+=3)dist.push(Math.hypot(v[i]-ref[i],v[i+1]-ref[i+1]-shift,v[i+2]-ref[i+2])*1000)
 results[name].headMm=[Math.sqrt(dist.reduce((s,x)=>s+x*x,0)/dist.length),Math.max(...dist)]
}
writeFileSync(file('audit.json'),JSON.stringify({results,mapping},null,2))


