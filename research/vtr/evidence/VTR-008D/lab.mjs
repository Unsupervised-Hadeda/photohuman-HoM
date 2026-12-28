// Loopback transport adapted from 008C. All output is confined to the new ticket.
import {createServer} from 'node:http'
import {existsSync,readFileSync} from 'node:fs'
import {readFile,writeFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import {viewer} from './viewer.mjs'

const here=fileURLToPath(new URL('.',import.meta.url)),root=path.resolve(here,'../../../..')
const out=path.resolve(here,'../../generated/VTR-008D'),old=path.resolve(out,'../VTR-008C')
const lib=process.env.VTR_BABYLON||'D:/Development/microstudio-24.01.29-windows/microstudio-win32-x64/resources/app/microstudio/static/lib/babylonjs/v6'
const reference=path.join(process.env.VTR_ROOT||'D:/Development/Projects/ChaseTheLady/HeartsCTL/research/vtr','generated/north-reference/North-v1/meshy/single/front.png')
const read=f=>readFileSync(path.join(here,f),'utf8')
const pin=JSON.parse(read('pin.json')),mode=process.argv[2],key=randomUUID()
if(!['export','hair','legacy','mix','M','A','B','C','X','Y','H','U','P'].includes(mode))throw Error('Unknown mode')
const view=mode.length===1
if(!view){
 if(createHash('sha256').update(await readFile(reference)).digest('hex')!=='c6ea22283be9137733d3eeb9b76778e34b59c9d839ed49700a73d665ebc6c7d2')throw Error('Wrong reference')
 for(const [f,sha] of Object.entries(pin.blobs)){
  const b=await readFile(path.join(out,'pin',f))
  if(createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex')!==sha)throw Error(f)
 }
}
// Share the original Add a photo handler and the Woman selection. Reload the saved identity for subsequent runs.
const start=read('../VTR-008C/run.js')
const load=start.slice(start.indexOf("  const w=await open('index.html"),start.indexOf("  if(['export'"))
 .replaceAll("['cached','variant','neutral'].includes(mode)","e.people.list.some(x=>x.local)")
if(!load.includes('woman.click()'))throw Error('Check VTR-008C harness')
const run=start.slice(0,start.indexOf('async function run'))+'async function run(){\n'+
 (view?read(process.env.DETAIL?'detail.js':'capture.js'):load+read('reconstruct.js'))+
 '\n}\n'+start.slice(start.indexOf('run().then'))
const mime={'.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.glb':'model/gltf-binary'}
let browser,origin,done
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,origin),f=decodeURIComponent(url.pathname.slice(1))
  if(req.headers.host!==new URL(origin).host||/(^|[\/\\])\.|[:\\]/.test(f))throw Error('path')
  if(req.method==='POST'){
   if(req.headers.origin!==origin||url.searchParams.get('key')!==key)throw Error('request')
   const chunks=[];for await(const chunk of req)chunks.push(chunk)
   const data=Buffer.concat(chunks)
   if(f==='log')console.log(new Date().toTimeString().slice(0,8),data.toString().slice(0,1600))
   else if(f==='done'){done=data.length?1:0;console.log('done',data.toString());setTimeout(()=>browser.kill(),250)}
   else if(/^[A-Za-z0-9_-]+\.(glb|json|png)$/.test(f)){await writeFile(path.join(out,f),data);console.log(f,data.length)}
   else throw Error('output')
   return res.end('ok')
  }
  res.setHeader('Content-Security-Policy',"default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; frame-ancestors 'self'")
  res.setHeader('Content-Type',mime[path.extname(f)]||'application/octet-stream')
  res.setHeader('Cache-Control','no-store')
  if(f==='run.html')return res.end('<body><script type=module>const key="'+key+'",mode="'+mode+'";\n'+run+'</script>')
  if(f==='viewer.html')return res.end(viewer())
  let file
  if(f==='front.png'&&!view)file=reference
  else if(['babylon.js','babylonjs.loaders.min.js'].includes(f))file=path.join(lib,f)
  else if(f==='north.glb'&&view&&mode!=='A')file=path.join(out,mode+'.glb')
  else if(['settings.json','light.hdr','north.glb'].includes(f))file=path.join(old,f)
  else if(f.startsWith('legacy/src/'))file=path.join(root,f.slice(7))
  else if(/^(index\.html$|(?:src|assets|vendor|css|docs\/licenses)\/)/.test(f)){
   if(mode!=='legacy'&&pin.excluded.includes(f)&&!f.endsWith('thumb.jpg'))throw Error('Missing pinned asset')
   file=mode!=='legacy'&&pin.blobs[f]?path.join(out,'pin',f):path.join(root,f)
   if(mode==='mix'&&process.env.PROBE_FIELDS&&f==='src/studio/bake.js'){
    const source=await readFile(file,'utf8')
    return res.end(source.replace('vec3 albedo;vec3 N;','vec3 albedo;vec3 N;float rough;float open;'))
   }
   if(mode==='mix'&&f.startsWith('src/')){
    const overlap=path.join(out,'overlap',f==='src/clothes.js'?'combined.js':f.replaceAll('/','_'))
    if(existsSync(overlap))file=overlap
   }
  }else throw Error('unknown resource')
  res.end(await readFile(file))
 }catch(e){console.log(req.url,e.message);res.writeHead(404);res.end()}
})
await new Promise(r=>server.listen(view?0:64010,'127.0.0.1',r))
origin='http://127.0.0.1:'+server.address().port
console.log(origin,mode)
browser=spawn(process.env.VTR_EDGE||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
 ['--headless=new','--disable-crash-reporter','--disable-breakpad','--proxy-bypass-list=127.0.0.1','--enable-logging=stderr','--no-first-run','--no-default-browser-check','--disable-background-networking','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--window-size=1040,840','--user-data-dir='+path.join(out,'profile-'+(view?mode:'export')),origin+'/run.html'],{windowsHide:true,stdio:['ignore','ignore','pipe']})
browser.stderr.on('data',d=>{if(/WebGL|FATAL|crash|memory/.test(String(d)))console.log(String(d).slice(-500))})
browser.on('exit',code=>{console.log('Edge exit',code);server.close();process.exit(done??1)})
setTimeout(()=>{browser.kill();process.exit(2)},600000)


