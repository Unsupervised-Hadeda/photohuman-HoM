// Rasterise the renderer's actual shade inputs onto each UV atlas, before lighting.
import { Program, texture, target, freeTarget, freeTex, fullscreen, FULL_VS } from '../core/gl.js'
import { VERTEX } from '../shaders/common.glsl.js'
import { VS, FS } from '../materials/skin.js'
import { VERT, FRAG, clothUniforms } from '../materials/cloth.js'

const vertex = `
out vec3 vP,vN;out vec2 vUV;
void main(){
 vec3 prev;geometry(vP,vN,prev,vUV);
 gl_Position=vec4(TUV(vUV)*2.-1.,0.,1.);
}`
const fragment = `
in vec3 vP,vN;in vec2 vUV;
layout(location=0) out vec4 colorMap;
layout(location=1) out vec4 normalMap;
layout(location=2) out vec4 ormMap;
struct Out{vec3 diffuse;float sss;vec3 specular;vec3 albedo;vec3 N;};
#define uExprA vec4(0.)
#define uExprB vec4(0.)
#define uLayA vec4(-9.)
#define uLayB vec4(1.)
void bake(vec3 color,vec3 normal,float rough,float ao){
 vec3 n=normalize(vN),x=dFdx(vP),y=-dFdy(vP);
 vec3 t=normalize(x-n*dot(n,x)+1e-12),b=cross(n,t);
 b*=dot(b,y)<0.?-1.:1.;
 vec3 ts=normalize(normal)*mat3(t,b,n);
 colorMap=vec4(toSRGB(color),1.);
 normalMap=vec4(.5+.5*ts,1.);
 ormMap=vec4(ao,rough,0.,1.);
}
`
const main = 'void main(){ Out o; surface(o); }'

// Eight pixels of bleed across UV borders, without touching texels inside islands.
function pad(bytes,n) {
  const pixels=new Uint32Array(bytes.buffer), queue=new Uint32Array(n*n)
  let a=0,b=0
  for(let i=n+1;i<pixels.length-n-1;i++)
    if(pixels[i]&&(!pixels[i-1]||!pixels[i+1]||!pixels[i-n]||!pixels[i+n]))queue[b++]=i
  const fill=(i,j)=>{if(!pixels[j]){pixels[j]=pixels[i];queue[b++]=j}}
  for(let pass=0;pass<8;pass++){
    const end=b
    while(a<end){
      const i=queue[a++]
      if(i%n)fill(i,i-1)
      if(i%n<n-1)fill(i,i+1)
      if(i>=n)fill(i,i-n)
      if(i<pixels.length-n)fill(i,i+n)
    }
  }
  for(let i=3;i<bytes.length;i+=4)bytes[i]=255
}
function capture(gl,rt,i) {
  const n=rt.w,data=new Uint8ClampedArray(n*n*4)
  gl.bindFramebuffer(gl.FRAMEBUFFER,rt.fb)
  gl.readBuffer(gl.COLOR_ATTACHMENT0+i)
  gl.readPixels(0,0,n,n,gl.RGBA,gl.UNSIGNED_BYTE,data)
  if(gl.getError()||!data.some(Boolean))throw Error('Could not read material atlas')
  if(rt.tex.length>1)pad(data,n)
  const canvas=new OffscreenCanvas(n,n)
  canvas.getContext('2d').putImageData(new ImageData(data,n,n),0,0)
  return canvas.convertToBlob()
}
export function eyeMap(e,src,values) {
  const gl=e.gl,rt=target(gl,512,512,['RGBA8'])
  const p=new Program(gl,'eye atlas',FULL_VS,e.prefix+src)
  try {
    fullscreen(gl,p,rt,values)
    return capture(gl,rt,0)
  } finally {gl.deleteProgram(p.p);freeTarget(gl,rt)}
}

export function atlases(e,h,norm) {
  const gl=e.gl,rows=Math.ceil(h.nGeo/512),maps=new Map()
  function pack(data) {
    const rgba=new Float32Array(rows*512*4)
    for(let i=0;i<h.nGeo;i++)rgba.set(data.subarray(3*i,3*i+3),4*i)
    return texture(gl,512,rows,'RGBA32F',rgba)
  }
  const pos=pack(h.rest),nrm=pack(norm)
  const program=(vs,fs)=>new Program(gl,'UV bake',e.prefix+VERTEX+vs+vertex,e.prefix+fragment+fs+main,{SHADE:1,STUDIO_BAKE:1})
  const skin=program(VS,FS),cloth=program(VERT,FRAG)
  function draw(name,n,vao,count,offset,p,uniforms) {
    const rt=target(gl,n,n,['RGBA8','RGBA8','RGBA8'])
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER,rt.fb)
      gl.viewport(0,0,n,n)
      gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND)
      p.use({tPos:pos,tPrev:pos,tNrm:nrm,tRestPos:pos,...uniforms})
      gl.bindVertexArray(vao)
      gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_INT,offset)
      maps.set(name,rt.tex.map((_,i)=>capture(gl,rt,i)))
    } finally {gl.bindVertexArray(null);freeTarget(gl,rt)}
  }
  try {
    for(const name of ['skinHead','skinBody']){
      const r=h.range[name],part=h.meta.materials.indexOf(name)
      draw(name,part===0?2048:1024,h.vao,r.count,r.off,skin,{...e.skin.material.uniforms(e,'SHADE'),uPart:part})
    }
    for(const g of h.extras)
      draw(g.id,g.def.kind==='top'?2048:1024,g.vao,g.count,0,cloth,{uOff:g.off,uSize:g.size,...clothUniforms(e,g)})
    return maps
  } finally {
    gl.deleteProgram(skin.p);gl.deleteProgram(cloth.p)
    freeTex(gl,pos);freeTex(gl,nrm)
  }
}
