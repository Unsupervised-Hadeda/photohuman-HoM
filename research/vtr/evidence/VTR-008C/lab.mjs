// Private VTR lab. Serve the live checkout, keeping generated evidence under generated/.

import {createServer} from 'node:http'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
const here=fileURLToPath(new URL('.',import.meta.url)), v=path.resolve(here,'../..')
const ph=process.env.VTR_PHOTO || path.resolve(v,'../..')
const lib=process.env.VTR_BABYLON || 'D:/Development/microstudio-24.01.29-windows/microstudio-win32-x64/resources/app/microstudio/static/lib/babylonjs/v6'
const out=path.join(v,'generated/VTR-008C'), mode=process.argv[2]||'studio'
await mkdir(out,{recursive:true})
const mime={'.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.glb':'model/gltf-binary'}
if(!['studio','baseline','seed','neutral','export','cached','variant','viewer'].includes(mode))throw Error('Unknown lab mode')
const key=randomUUID(), automatic=mode!=='studio'
let browser,origin
const server=createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,origin), f=decodeURIComponent(url.pathname.slice(1))||'index.html'
    if(!f.includes('/'))console.log(f);if(req.headers.host!==new URL(origin).host || /(^|[\/\\])\.|[:\\]/.test(f))throw Error('path')
    if(req.method==='POST'){
      if(!automatic||req.headers.origin!==origin||url.searchParams.get('key')!==key)throw Error('request')
      const chunks=[];for await(const b of req)chunks.push(b)
      const data=Buffer.concat(chunks)
      if(f==='log')console.log(new Date().toTimeString().slice(0,8),data.toString().slice(0,1600))
      else if(f==='done'){console.log(data.toString());setTimeout(()=>{browser.kill();server.close();process.exit(data.length?1:0)},250)}
      else if(/^(baseline|neutral|variant|north|reload|settings|babylon|action|body|profile|checks|test|side|light)\.(glb|json|png|jpg|hdr)$/.test(f)){
        await writeFile(path.join(out,f),data); console.log(f,data.length)
      }else throw Error('output')
      return res.end('ok')
    }
    res.setHeader('Content-Security-Policy',"default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; frame-ancestors 'self'")
    res.setHeader('Content-Type',mime[path.extname(f)]||'application/octet-stream')
    res.setHeader('Cache-Control','no-store')
    if(f==='run.html'&&automatic)return res.end('<body><script type=module>const key="'+key+'", mode="'+mode+'";\n'+await readFile(path.join(here,'run.js'),'utf8')+'</script>')
    let file
    if(f==='front.png'&&automatic)file=path.join(process.env.VTR_ROOT || 'D:/Development/Projects/ChaseTheLady/HeartsCTL/research/vtr','generated/north-reference/North-v1/meshy/single/front.png')
    else if(['babylon.js','babylonjs.loaders.min.js'].includes(f))file=path.join(lib,f)
    else if(['north.glb','settings.json','light.hdr'].includes(f))file=path.join(out,f)
    else if(f==='viewer.html')file=path.join(here,f)
    else if(/^(index\.html$|(?:src|assets|vendor|css)\/)/.test(f))file=path.join(ph,f)
    else throw Error('unknown resource')
    const bytes=['baseline','neutral','seed'].includes(mode)&&f.startsWith('src/') ?
      execFileSync('git',['show','2010c5a:'+f],{cwd:ph,windowsHide:true}) : await readFile(file)

    res.end(bytes)
  }catch(e){console.log(req.url,e.message);res.writeHead(404);res.end()}
})
await new Promise(r=>server.listen(automatic?(['export','cached','variant','neutral','seed'].includes(mode)?8074:0):8073,'127.0.0.1',r))
origin='http://127.0.0.1:'+server.address().port
console.log(origin,mode)
if(automatic){
  browser=spawn(process.env.VTR_EDGE||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    ['--headless=new','--disable-crash-reporter','--disable-breakpad','--proxy-bypass-list=127.0.0.1','--enable-logging=stderr','--no-first-run','--no-default-browser-check','--disable-background-networking','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--window-size=1040,840','--user-data-dir='+path.join(process.env.VTR_CACHE || out,'vtr8c-'+(['export','cached','variant','neutral','seed'].includes(mode)?'export-profile':'lab-'+key)),origin+'/run.html'],{windowsHide:true,stdio:['ignore','ignore','pipe']})
  browser.stderr.on('data',d=>{if(/WebGL|FATAL|crash|memory/.test(String(d)))console.log(String(d).slice(-500))})
  browser.on('exit',code=>{console.log('Edge exit',code);process.exit(1)})
  setTimeout(()=>{browser.kill();process.exit(2)},600000)
}
