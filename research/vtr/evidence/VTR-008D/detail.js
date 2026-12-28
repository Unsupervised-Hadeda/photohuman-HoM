  const w=await open('viewer.html')
  for(const name of ['half','hidden','leg','sample0','sample1','sample2','sample3']){
    await post(mode+'-probe-'+name+'.png',await w.lab.capture(name))
  }
  await post(mode+'-detail.json',JSON.stringify(w.lab.checks,null,2))
