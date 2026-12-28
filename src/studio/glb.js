// Small binary glTF writer for Photohuman's indexed, skinned triangle meshes.
export class GLB {
  constructor() {
    this.doc = {asset:{version:'2.0',generator:'Photohuman - House of Misrule',
      copyright:'Photohuman (MIT), Google GNM v4 (Apache-2.0), tongue Salvador Medina (MIT). See docs/CREDITS.md.'},
      scene:0, scenes:[{nodes:[]}], nodes:[], meshes:[], materials:[], skins:[],
      accessors:[], bufferViews:[], textures:[], images:[], buffers:[{byteLength:0}]}
    this.parts = []
  }
  view(data) {
    const d=this.doc, buffer=d.buffers[0], size=data.byteLength, pad=(-size)&3
    const index=d.bufferViews.push({buffer:0,byteOffset:buffer.byteLength,byteLength:size})-1
    this.parts.push(data,new Uint8Array(pad))
    buffer.byteLength+=size+pad
    return index
  }
  attr(data,type,bounds=false) {
    const n={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}[type]
    const componentType={Float32Array:5126,Uint32Array:5125,Uint16Array:5123,Uint8Array:5121}[data.constructor.name]
    if(!componentType||!data.length||data.length%n)throw Error('Invalid '+type)
    const a={bufferView:this.view(data),componentType,type,count:data.length/n}
    if(componentType===5126&&!data.every(Number.isFinite))throw Error('Invalid vertex data')
    if(bounds){
      a.min=Array(n).fill(Infinity);a.max=Array(n).fill(-Infinity)
      for(let i=0;i<data.length;i++){
        const k=i%n
        a.min[k]=Math.min(a.min[k],data[i]);a.max[k]=Math.max(a.max[k],data[i])
      }
    }
    return this.doc.accessors.push(a)-1
  }
  async texture(name,blob) {
    const source=this.doc.images.push({name,mimeType:blob.type,bufferView:this.view(await blob.arrayBuffer())})-1
    return {index:this.doc.textures.push({source})-1}
  }
  rig(h) {
    const d=this.doc, m=h.meta, inv=[]
    for(const [i,name] of m.joints.entries()){
      const j=m.parents[i], xyz=Array.from(h.joints.subarray(3*i,3*i+3))
      const translation=xyz.map((x,k)=>j<0?x:x-h.joints[j*3+k])
      const id=d.nodes.push({name,translation})-1
      if(j<0)d.scenes[0].nodes.push(id)
      else (d.nodes[j].children??=[]).push(id)
      inv.push(1,0,0,0,0,1,0,0,0,0,1,0,...xyz.map(x=>-x),1)
    }
    d.skins.push({name:'GNM',skeleton:0,joints:m.joints.map((_,i)=>i),inverseBindMatrices:this.attr(new Float32Array(inv),'MAT4')})
  }
  mesh(name,m,mat) {
    const vertexCount=m.pos.length/3
    for(let i=0;i<m.idx.length;i++)
      if(m.idx[i]>=vertexCount)throw Error(`Invalid index ${m.idx[i]} in mesh ${name} (vertex count ${vertexCount})`)
    const d=this.doc, attributes={POSITION:this.attr(m.pos,'VEC3',true),
      NORMAL:this.attr(m.norm,'VEC3'),JOINTS_0:this.attr(m.joints,'VEC4'),WEIGHTS_0:this.attr(m.weights,'VEC4')}
    if(m.uv)attributes.TEXCOORD_0=this.attr(m.uv,'VEC2')
    if(m.color)attributes.COLOR_0=this.attr(m.color,'VEC3')
    const p={attributes,indices:this.attr(m.idx,'SCALAR'),material:d.materials.push({name,...mat})-1}
    const mesh={name,primitives:[p]}
    const names=Object.keys(m.shapes||{})
    if(names.length){
      mesh.extras={targetNames:names}
      p.targets=names.map(k=>({POSITION:this.attr(m.shapes[k],'VEC3',true)}))
    }
    const id=d.nodes.push({name,mesh:d.meshes.push(mesh)-1,skin:0})-1
    d.scenes[0].nodes.push(id)
  }
  finish() {
    const json=new TextEncoder().encode(JSON.stringify(this.doc)), pad=(-json.length)&3
    const len=json.length+pad, size=this.doc.buffers[0].byteLength
    return new Blob([new Uint32Array([0x46546c67,2,28+len+size,len,0x4e4f534a]),json,
      new Uint8Array(pad).fill(32),new Uint32Array([size,0x004e4942]),...this.parts],{type:'model/gltf-binary'})
  }
}
