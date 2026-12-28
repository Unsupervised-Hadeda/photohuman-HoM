import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
const bytes=f=>readFileSync(new URL('../../generated/VTR-008D/'+f,import.meta.url))
const json=f=>JSON.parse(bytes(f))
const hash=f=>createHash('sha256').update(bytes(f)).digest('hex')
const {results:r,mapping}=json('audit.json')
assert.equal(r.A.sha,'1f683826719d50c5ca226b2dae63dda21b1548b39a0d85044266c86926a18c19')
assert.equal(hash('../VTR-008C/north.blend'),'bf1883a3e8539315c0a57764f7ad841bf262b57efb993bc54fba7018456b7ff4')
assert.equal(r.B.unmapped.length,0)
assert.equal(mapping.length,74)
assert.equal(r.B.headMm[1]<.001,true)
assert.equal(r.M.headMm[1],0)
for(const id of ['X','Y','M'])for(const k of ['relief','albedo'])assert.equal(r[id][k],r.X[k])
for(const id of ['A','B','C','D','H']){
 const b=json(id+'-blend.json')
 assert(b.edit)
 assert.deepEqual(b.after.meshes,b.start.meshes)
 assert(!b.after.missing.length)
}
assert.deepEqual(json('H-blend.json').after.curves['Hair strands'],[73357,733570,'Head'])
assert.equal(json('M-blend.json').drivers,33)
for(const id of ['A','B','C','U','P','M','X','Y']){
 const c=json(id+'-checks.json')
 assert(r[id].runtime[5])
 assert.deepEqual(c.reset.active,[])
 assert.deepEqual(c.reset.eyeYaw,[0,0])
 assert(c.combined.active.length)
 for(const e of Object.values(c))if(e?.gl!=null)assert.equal(e.gl,0)
 if(id==='C')continue
 assert.deepEqual(c.left.eyeYaw,[.26,0])
 assert.deepEqual(c.right.eyeYaw,[0,-.26])
}
for(const pose of ['neutral','blink','half','smile','brow','left','right','combined','reset','side','body','neck','orbit'])
 assert.equal(hash('U-'+pose+'.png'),hash('P-'+pose+'.png'),pose)
for(const f of ['portraits','decision','details','expressions','angles','sampling','lids','legs','blender','hair','hairline','workbench','transfer','failure','mixed-blink'])
 assert.equal(bytes(f+'.png').readUInt32BE(0),0x89504e47)
console.log('Verified baseline, poses, equivalent encodings, master edits, scalp curves and 15 sheets.')
