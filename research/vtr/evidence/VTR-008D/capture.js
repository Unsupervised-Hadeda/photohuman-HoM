  const w=await open('viewer.html')
  for(const name of mode==='C'?['neutral','combined','reset']:mode==='H'?['neutral','side']:['neutral','blink','half','smile','brow','left','right','combined','reset','side','body','neck','orbit']){
    await post(mode+'-'+name+'.png',await w.lab.capture(name))
  }
  await post(mode+'-checks.json',JSON.stringify(w.lab.checks,null,2))
