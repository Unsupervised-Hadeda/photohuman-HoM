// Rebuild the minimal overlay from an available Git object database.
// With no argument verify the already materialised GitHub connector snapshot.
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
const pin=JSON.parse(readFileSync(new URL('pin.json',import.meta.url)))
const out=fileURLToPath(new URL('../../generated/VTR-008D/pin/',import.meta.url))
const git=(...args)=>execFileSync('git',args,{maxBuffer:32*1024*1024})
const repo=process.argv[2]
if(repo){
 const head=git('-C',repo,'rev-parse',pin.head+'^{commit}').toString().trim()
 if(head!==pin.head)throw Error('Wrong revision')
}
for(const [file,sha] of Object.entries(pin.blobs)){
 const p=join(out,file),exists=existsSync(p)
 if(!exists&&!repo)throw Error('Missing '+file+'. Pass the path to a repository containing '+pin.head)
 const b=exists?readFileSync(p):git('-C',repo,'show',pin.head+':'+file)
 if(createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex')!==sha)throw Error(file)
 if(!exists){mkdirSync(dirname(p),{recursive:true});writeFileSync(p,b,{flag:'wx'})}
}
console.log('Verified',Object.keys(pin.blobs).length,'pinned blobs at',pin.head)
