// The office panorama is already RGBE. Write Radiance RLE with Blender's longitude convention.
import {readFileSync,writeFileSync} from 'node:fs'
const out=new URL('../../generated/VTR-008C/',import.meta.url)
const {params}=JSON.parse(readFileSync(new URL('settings.json',out)))
const env=new URL('../../../../assets/env/',import.meta.url)
const {size:[w,h],envs}=JSON.parse(readFileSync(new URL('index.json',env)))
const {behind,id}=envs.find(x=>x.id===params.env)
const data=readFileSync(new URL(id+'.bin',env))
const shift=Math.round(w*(.25-behind-params.envYaw/360))
const rgbe=[]
for(let y=0;y<h;y++){
  rgbe.push(2,2,w>>8,w&255)
  for(let k=0;k<4;k++)for(let x=0;x<w;x++){
    if(!(x%128))rgbe.push(Math.min(128,w-x))
    rgbe.push(data[4*(w*y+(x-shift+w)%w)+k])
  }
}
writeFileSync(new URL('light.hdr',out),Buffer.concat([Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y '+h+' +X '+w+'\n'),Buffer.from(rgbe)]))
