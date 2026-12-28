// Diagnostic copies. Change only how the same sparse deltas are stored.
import {readFileSync,writeFileSync} from 'node:fs'
const out=new URL('../../generated/VTR-008D/',import.meta.url)
const b=readFileSync(new URL('B.glb',out)),n=b.readUInt32LE(12),bin=b.subarray(28+n)
for(const id of ['U','P']){
 const d=JSON.parse(b.subarray(20,20+n)),parts=[bin]
 for(const a of d.accessors){
   if(!a.sparse)continue
   if(id==='U'){delete a.bufferView;continue}
   const s=a.sparse,get=i=>bin.subarray(d.bufferViews[i].byteOffset||0)
   const idx=get(s.indices.bufferView),values=get(s.values.bufferView),v=Buffer.alloc(12*a.count)
   const width=s.indices.componentType===5123?2:4
   for(let i=0;i<s.count;i++)values.copy(v,12*idx.readUIntLE(i*width,width),12*i,12*i+12)
   delete a.sparse
   a.bufferView=d.bufferViews.push({buffer:0,byteOffset:d.buffers[0].byteLength,byteLength:v.length,target:34962})-1
   d.buffers[0].byteLength+=v.length;parts.push(v)
 }
 const j=Buffer.from(JSON.stringify(d)),pad=Buffer.alloc((-j.length)&3,32),size=j.length+pad.length
 writeFileSync(new URL(id+'.glb',out),Buffer.concat([Buffer.from(new Uint32Array([0x46546c67,2,28+size+d.buffers[0].byteLength,size,0x4e4f534a]).buffer),j,pad,Buffer.from(new Uint32Array([d.buffers[0].byteLength,0x004e4942]).buffer),...parts]))
}
