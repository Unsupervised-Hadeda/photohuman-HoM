// Private single-file viewer. Uses the existing local Babylon distribution.
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
const lib=process.env.VTR_BABYLON || 'D:/Development/microstudio-24.01.29-windows/microstudio-win32-x64/resources/app/microstudio/static/lib/babylonjs/v6'
const out=new URL('../../generated/VTR-008C/',import.meta.url)
const bytes=name=>readFileSync(new URL(name,out))
const camera=JSON.parse(bytes('settings.json')).camera
let html=readFileSync(new URL('viewer.html',import.meta.url),'utf8')
for(const file of ['babylon.js','babylonjs.loaders.min.js']){
  const js=readFileSync(join(lib,file),'utf8').replaceAll(/<\/script/gi,'<\\/script')
  html=html.replace('<script src="'+file+'"></script>',()=>'<script>'+js+'\n</script>')
}
html=html.replace('const B=BABYLON,V=',()=>`function localBlob(b64,type){
 const bytes=Uint8Array.from(atob(b64),ch=>ch.charCodeAt(0))
 return URL.createObjectURL(new Blob([bytes],{type}))
}
const B=BABYLON,V=`)
.replace("await (await fetch('settings.json')).json()",()=>JSON.stringify({camera}))
.replace("'light.hdr'",()=>"localBlob('"+bytes('light.hdr').toString('base64')+"','image/vnd.radiance')")
.replace("ImportMeshAsync('','','north.glb',scene)",()=>"ImportMeshAsync('','',localBlob('"+bytes('north.glb').toString('base64')+"','model/gltf-binary'),scene,null,'.glb')")
.replace('<meta charset="utf-8">','<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src blob: data:; style-src \'unsafe-inline\'; script-src \'unsafe-inline\' blob:; connect-src blob: data:">')
writeFileSync(new URL('north.html',out),html)
