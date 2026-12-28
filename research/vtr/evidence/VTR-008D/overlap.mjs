import {execFileSync,spawnSync} from 'node:child_process'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
const pin=JSON.parse(readFileSync(new URL('pin.json',import.meta.url)))
const out=fileURLToPath(new URL('../../generated/VTR-008D/',import.meta.url))
const dir=out+'overlap/'
mkdirSync(dir,{recursive:true})
const shared=execFileSync('git',['diff','--name-only',pin.base,pin.fork],{encoding:'utf8'}).trim().split(/\r?\n/).filter(f=>f in pin.blobs)
for(const f of shared){
 for(const rev of ['fork','base'])writeFileSync(dir+rev,execFileSync('git',['show',pin[rev]+':'+f]))
 const m=spawnSync('git',['merge-file','-p',dir+'fork',dir+'base',out+'pin/'+f])
 if(m.status<0||m.status>127||m.error)throw Error(m.stderr)
 writeFileSync(dir+f.replaceAll('/','_'),m.stdout)
 console.log(f,m.status,'conflict regions')
}
// Optional in-memory studio smoke test. Keep upstream's "cover" and "still" alongside HoM's "tiles".
const cloth=readFileSync(dir+'src_clothes.js','utf8')
const fixed=cloth.replace(/<<<<<<<[^\n]*\n[\s\S]*?=======\r?\n    garments: ([^\n]*)\n>>>>>>>[^\n]*\n/,'    tiles, garments: $1\n')
if(!fixed.includes('tiles, garments: GARMENTS')||fixed.includes('<<<<<<<'))throw Error('Recheck overlap')
writeFileSync(dir+'combined.js',fixed)
