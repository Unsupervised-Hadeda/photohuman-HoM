param([string]$Vtr='D:/Development/Projects/ChaseTheLady/HeartsCTL/research/vtr')
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$out=[IO.Path]::GetFullPath("$PSScriptRoot/../../generated/VTR-008D")
$cream=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(248,240,227))
$gold=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(236,185,124))
$font=[Drawing.Font]::new('Segoe UI',20,[Drawing.FontStyle]::Regular,[Drawing.GraphicsUnit]::Pixel)
$heading=[Drawing.Font]::new('Georgia',34,[Drawing.FontStyle]::Regular,[Drawing.GraphicsUnit]::Pixel)
function New-Sheet($w,$h,$title){
  $script:canvas=[Drawing.Bitmap]::new([int]$w,[int]$h)
  $script:ctx=[Drawing.Graphics]::FromImage($canvas)
  $ctx.Clear([Drawing.Color]::FromArgb(28,22,27))
  $ctx.InterpolationMode='HighQualityBicubic'
  $ctx.TextRenderingHint='AntiAliasGridFit'
  $ctx.DrawString('HOUSE OF MISRULE      /      NORTH      /      VTR-008D',$font,$gold,22,14)
  $ctx.DrawString($title,$heading,$cream,20,45)
}
function Add-Crop($name,$x,$y,$w,$h,$sx=0,$sy=0,$sw=800,$sh=1000){
  $p=if($name -eq 'source'){"$Vtr/generated/north-reference/North-v1/meshy/single/front.png"}else{"$out/$name.png"}
  $b=[Drawing.Bitmap]::new($p)
  try{
    if($name -eq 'source'){
      $ctx.FillRectangle([Drawing.SolidBrush]::new($b.GetPixel(5,5)),$x,$y,$w,$h)
      $sy=0;$sx=23;$sw=1208;$sh=1254;$y+=[int]($h*.13);$h=[int]($w*1254/1208)
    }
    $ctx.DrawImage($b,[Drawing.Rectangle]::new($x,$y,$w,$h),[int]$sx,[int]$sy,[int]$sw,[int]$sh,[Drawing.GraphicsUnit]::Pixel)
  }finally{$b.Dispose()}
}
function Save-Sheet($name){
 $ctx.Dispose()
 $canvas.Save("$out/$name.png",[Drawing.Imaging.ImageFormat]::Png)
 $canvas.Dispose()
}
function New-Grid($name,$title,$cols,$w,$h,$files,$labels,$note,$sx=0,$sy=0,$sw=800,$sh=1000){
 $rows=[math]::Ceiling($files.Count/$cols)
 New-Sheet (36+($w+12)*$cols) (147+($h+46)*$rows) $title
 for($i=0;$i -lt $files.Count;$i++){
   $x=24+($w+12)*($i%$cols);$y=102+($h+46)*[int][math]::Floor($i/$cols)
   Add-Crop $files[$i] $x $y $w $h $sx $sy $sw $sh
   $ctx.DrawString($labels[$i],$font,$cream,$x,($y+$h+5))
 }
 $ctx.DrawString($note,$font,$gold,22,(104+($h+46)*$rows))
 Save-Sheet $name
}
New-Grid 'portraits' 'Where does North change?' 4 350 438 @('source','../VTR-008C/neutral','upstream','D-cycles','A-cycles','B-cycles','A-neutral','B-neutral') @('01   Original modelling reference','02   HoM reconstruction','03   Upstream reconstruction','04   Enhanced Blender scene','05   HoM master  /  Cycles','06   Standard import  /  Cycles','07   HoM  /  Babylon.js','08   Upstream  /  Babylon.js') 'Reference scaled by eye spacing. Compare 02 with 03, 05 with 06 and 07 with 08. Panel 04 restores the upstream room and lighting.'
New-Grid 'blender' 'One camera, three material treatments' 3 448 560 @('A-cycles','B-cycles','D-matched','A-cycles-blink','B-cycles-blink','D-cycles-blink') @('A    HoM master','B    Standard glTF','D    Enhanced import, matched light','A    Full blink','B    Full blink','D    Full blink') 'Blender 5.3.1    /    Cycles, 32 samples    /    VTR-008C office rig and film response. All models reopened from disk.'
New-Grid 'failure' 'Babylon.js 6.7   /   The same blink, three encodings' 3 368 460 @('B-blink','U-blink','P-blink') @('B    Official GLB','U    Implicit zero base','P    Expanded deltas') 'The three decoded morph payloads match. U and P produce identical blink images.'
New-Grid 'angles' 'Silhouette, clothing and neck rotation' 3 360 450 @('A-side','A-body','A-neck','B-side','B-body','B-neck') @('A    Three-quarter','A    Full length','A    Neck turn','B    Three-quarter','B    Full length','B    Neck turn') 'Babylon.js    /    Official B uses joint rotation only in this test.'
New-Grid 'hair' 'Scalp study   /   Temporary short hair on North' 3 416 520 @('H-neutral','H-side','H-cycles') @('H    Hair cards, Babylon.js','H    Hair cards, three-quarter','H    Curves, enhanced Blender scene') 'Same identity, different groom. Blender restores 73,357 curves. The brows and lashes remain strips.'
New-Grid 'transfer' 'Testing the same reconstructed identity across versions' 3 408 510 @('Y-neutral','X-neutral','B-neutral') @('Y    HoM studio with upstream person','X    Old shader on new engine','B    Official GLB') 'X exposes an incompatible texture layout. Y reloads the saved person in the original studio.'
New-Sheet 1392 1120 'Brows, lashes, lips and skin at portrait distance'
$i=0
foreach($id in 'A-neutral','B-neutral','A-cycles','B-cycles','D-matched'){
 $y=104+197*$i
 $ctx.DrawString(@('HoM Babylon','Official Babylon','HoM Blender','Standard Blender','Enhanced Blender')[$i],$font,$gold,18,($y+72))
 Add-Crop $id 204 $y 564 178 190 297 420 133
 Add-Crop $id 780 $y 300 178 290 511 220 131
 Add-Crop $id 1092 $y 276 178 455 420 148 95
 $i++
}
$ctx.DrawString('Same office rig within each renderer. Crops enlarged from the neutral 800 × 1000 portraits.',$font,$cream,18,1080)
Save-Sheet 'details'
New-Sheet 1210 1518 'Facial controls   /   Babylon.js'
$ctx.DrawString('A    HoM',$font,$gold,185,99)
$ctx.DrawString('U    Upstream with sparse data fix',$font,$gold,704,99)
$i=0
foreach($id in 'blink','half','smile','brow','left','right','combined','reset'){
 $y=135+$i*166
 $ctx.DrawString(@('Full blink','Half blink','Smile','Outer brow L','Left eye','Right eye','Combined','Reset')[$i],$font,$cream,20,($y+62))
 $sy=if($id -eq 'smile'){480}else{295}
 foreach($j in 0,1){Add-Crop (@('A','U')[$j]+'-'+$id) (184+507*$j) $y 496 155 178 $sy 444 139}
 $i++
}
$ctx.DrawString('Separate eye joints rotate by 0.26 rad. The combined pose includes a smile, blink, brow lift and gaze shift.',$font,$gold,20,1471)
Save-Sheet 'expressions'
New-Grid 'lids' 'Half blink   /   What crosses the eyelid?' 2 532 175 @('A-probe-half','A-probe-hidden','U-probe-half','U-probe-hidden') @('A    HoM','A    Eye meshes hidden','U    Upstream, diagnostic encoding','U    Eye meshes hidden') 'Only the eyeballs are hidden on the right. Inspect the two dark marks just above the lash line.' 180 301 440 145
New-Grid 'sampling' 'Brow tails and lashes   /   Small camera turns' 4 328 206 @('A-probe-sample0','A-probe-sample1','A-probe-sample2','A-probe-sample3','U-probe-sample0','U-probe-sample1','U-probe-sample2','U-probe-sample3') @('A    Front','A    0.002 rad','A    0.004 rad','A    0.006 rad','U    Front','U    0.002 rad','U    0.004 rad','U    0.006 rad') '800 × 1000 direct frames, enlarged for inspection. These frames omit the portrait downsampling pass.' 220 296 180 113
New-Grid 'legs' 'Extra joints   /   Left hip and knee' 2 400 500 @('U-body','U-probe-leg') @('U    Rest','U    Hip and knee flexion') 'Babylon.js   /   Left upper leg −0.65 rad, lower leg +0.80 rad.'
New-Grid 'workbench' 'Textured Solid   /   Brow coverage in Blender' 2 560 202 @('packed-solid','A-solid','B-solid','D-solid') @('A    Channel Packed, fault reproduced','A    Saved master, Straight alpha','B    Standard import','D    Enhanced import') 'Workbench renders, with the old fault recreated in memory. The saved master was never modified.' 180 291 440 159
New-Grid 'hairline' 'Hairline and strand silhouette' 3 408 240 @('H-neutral','H-side','H-cycles') @('H    Browser, front','H    Browser, three-quarter','H    Blender, curves') 'Enlarged hairline crops. The native Blender light differs from the Babylon.js rig.' 138 16 524 308
New-Grid 'decision' 'North   /   Which details should we keep?' 3 416 520 @('A-neutral','B-neutral','M-neutral','A-cycles','B-cycles','M-cycles-neutral') @('A    HoM','B    Official','M    HoM with upstream materials','A    HoM master','B    Standard import','M    HoM master treatment') 'Top row   /   Babylon.js      Bottom row   /   Blender Cycles      M is a temporary compatibility test.'
New-Grid 'mixed-blink' 'M   /   Blink progression in the temporary build' 3 416 164 @('M-neutral','M-half','M-blink','M-cycles-neutral','M-cycles-half','M-cycles-blink') @('Babylon    Rest','Babylon    Half','Babylon    Closed','Blender    Rest','Blender    Half','Blender    Closed') 'The intermediate shape needs a clearance correction in both renderers.' 185 280 430 170
