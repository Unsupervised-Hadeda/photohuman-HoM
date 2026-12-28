import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const out=new URL('../../generated/VTR-008C/',import.meta.url)
const hash=b=>createHash('sha256').update(b).digest('hex')
const results={},files={}
for(const name of process.argv.slice(2)){
  const b=readFileSync(new URL(name+'.glb',out)),jlen=b.readUInt32LE(12),offset=28+jlen
  assert.equal(b.readUInt32LE(0),0x46546c67)
  assert.equal(b.readUInt32LE(4),2)
  assert.equal(b.readUInt32LE(8),b.length)
  assert.equal(b.readUInt32LE(16),0x4e4f534a)
  assert.equal(b.readUInt32LE(offset-4),0x004e4942)
  const d=JSON.parse(b.subarray(20,20+jlen))
  assert.equal(d.buffers.length,1)
  assert.equal(d.buffers[0].byteLength,b.length-offset)
  assert(!d.buffers[0].uri)
  function view(id){
    const v=d.bufferViews[id]
    assert.equal(v.byteOffset%4,0)
    assert(v.byteOffset+v.byteLength<=b.length-offset)
    return b.subarray(offset+v.byteOffset,offset+v.byteOffset+v.byteLength)
  }
  function attr(id){
    const a=d.accessors[id],buf=view(a.bufferView)
    const arr=new ({5126:Float32Array,5125:Uint32Array,5123:Uint16Array,5121:Uint8Array}[a.componentType])(buf.buffer,buf.byteOffset,buf.byteLength/({5126:4,5125:4,5123:2,5121:1}[a.componentType]))
    assert.equal(a.count*({VEC2:2,VEC3:3,VEC4:4,SCALAR:1,MAT4:16}[a.type]),arr.length)
    assert(arr.every(Number.isFinite))
    return arr
  }
  files[name]={d,view,attr}
  const result=results[name]={bytes:b.length,sha256:hash(b),parts:{},images:d.images.length}
  for(const image of d.images){
    assert(!image.uri&&image.mimeType==='image/png')
    assert.equal(view(image.bufferView).readUInt32BE(0),0x89504e47)
  }
  for(const key of ['albedo','relief']){
    const image=d.extras.photohuman[key]
    assert.equal(view(image.bufferView).readUInt16BE(0),0xffd8)
    result[key]=hash(view(image.bufferView))
  }
  const skin=d.skins[0],inverse=attr(skin.inverseBindMatrices)
  assert.equal(skin.joints.length,16)
  const world=[]
  for(const [i,id] of skin.joints.entries()){
    const parent=d.nodes.findIndex(n=>n.children?.includes(id))
    const p=world[id]=d.nodes[id].translation.map((v,k)=>v+(world[parent]?.[k]||0))
    p.forEach((x,k)=>assert(Math.abs(x+inverse[i*16+12+k])<1e-6))
  }
  const names=new Set()
  let minY=1,maxY=0
  for(const m of d.meshes){
    const p=m.primitives[0],a=p.attributes,pos=attr(a.POSITION),n=pos.length/3,norm=attr(a.NORMAL),idx=attr(p.indices)
    const joints=attr(a.JOINTS_0),weights=attr(a.WEIGHTS_0),uv=a.TEXCOORD_0==null?null:attr(a.TEXCOORD_0)
    assert(d.materials[p.material].name===m.name&&idx.length%3===0&&idx.every(i=>i<n))
    assert(joints.every(j=>j<16)&&weights.every(w=>w>=0&&w<=1))
    for(const id of Object.values(a))assert.equal(d.accessors[id].count,n)
    const morphs=(p.targets||[]).map((t,i)=>{
      names.add(m.extras.targetNames[i])
      const d=attr(t.POSITION)
      assert(d.some(Boolean)&&d.length===pos.length,m.name+' '+m.extras.targetNames[i])
      return d
    })
    if(m.name==='brows'){
      const mat=d.materials[p.material],tex=mat.pbrMetallicRoughness.baseColorTexture
      assert.equal(mat.alphaMode,'BLEND')
      const png=view(d.images[d.textures[tex.index].source].bufferView)
      assert.equal(png[25],6,'expected RGBA')
      assert(uv&&uv.every(x=>x>0&&x<1))
      assert(m.extras.targetNames.includes('outer_brow_raiser_l'))
      result.browTexture=[png.readUInt32BE(16),png.readUInt32BE(20)]
    }
    const seams=new Map()
    let split=0
    for(let i=0;i<n;i++){
      minY=Math.min(minY,pos[3*i+1]);maxY=Math.max(maxY,pos[3*i+1])
      assert(Math.abs(Math.hypot(...norm.subarray(3*i,3*i+3))-1)<.001,m.name+' normal '+i)
      assert(Math.abs(weights.subarray(4*i,4*i+4).reduce((a,b)=>a+b)-1)<1e-5)
      if(m.name!=='skinHead')continue
      const k=pos.subarray(i*3,i*3+3).join(),j=seams.get(k)
      if(j!==undefined&&(uv[j*2]!==uv[i*2]||uv[j*2+1]!==uv[i*2+1])){
        for(const array of [norm,weights,joints,...morphs]){
          const size=array.length/n
          for(let l=0;l<size;l++)assert.equal(array[i*size+l],array[j*size+l])
        }
        split++
      }
      seams.set(k,i)
    }
    if(m.name==='skinHead')assert(split>0)
    result.parts[m.name]={vertices:n,triangles:idx.length/3,morphs:morphs.length,split}
  }
  assert.equal(names.size,68)
  assert(maxY-minY>1.4&&maxY-minY<2.2)
  result.height=maxY-minY
  result.expressions=names.size
  console.log(name,result.sha256,result.height,result.expressions,Object.keys(result.parts))
}
if(files.north&&files.reload){
  const a=files.north,b=files.reload
  assert.deepEqual(results.north.parts,results.reload.parts)
  assert.deepEqual(a.d.extras,b.d.extras)
  assert.deepEqual(a.d.nodes,b.d.nodes)
  const differences=results.reload.differences={}
  const cloth=a.d.meshes.find(m=>m.name==='sweatshirt').primitives[0].attributes
  const allowed=new Map()
  for(const key of ['POSITION','NORMAL'])allowed.set(a.d.accessors[cloth[key]].bufferView,key)
  for(const image of a.d.images)if(image.name.startsWith('sweatshirt '))allowed.set(image.bufferView,image.name)
  assert.equal(a.d.bufferViews.length,b.d.bufferViews.length)
  for(let i=0;i<a.d.bufferViews.length;i++){
    if(a.view(i).equals(b.view(i)))continue
    const name=allowed.get(i)
    assert(name,'Unexpected changed view '+i)
    if(name in cloth){
      const x=a.attr(cloth[name]),y=b.attr(cloth[name])
      const max=Math.max(...x.map((p,j)=>Math.abs(p-y[j])))
      differences[name]=max
      assert(max<(name==='POSITION'?.00005:.01))
    }else differences[name]='rebaked'
  }
  console.log('Reload differences',differences)
}
writeFileSync(new URL('validation.json',out),JSON.stringify(results,null,2))
