param([string]$Vtr='D:/Development/Projects/ChaseTheLady/HeartsCTL/research/vtr')
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$out=[IO.Path]::GetFullPath("$PSScriptRoot/../../generated/VTR-008C")
$paper=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(241,235,226))
$gold=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(225,178,123))
$small=[Drawing.Font]::new('Segoe UI',21,[Drawing.FontStyle]::Regular,[Drawing.GraphicsUnit]::Pixel)
$large=[Drawing.Font]::new('Segoe UI',35,[Drawing.FontStyle]::Bold,[Drawing.GraphicsUnit]::Pixel)
function New-Board([int]$w,[int]$h,[string]$title){
  $script:page=[Drawing.Bitmap]::new($w,$h)
  $script:ctx=[Drawing.Graphics]::FromImage($page)
  $ctx.Clear([Drawing.Color]::FromArgb(29,25,28))
  $ctx.InterpolationMode='HighQualityBicubic'
  $ctx.TextRenderingHint='AntiAliasGridFit'
  $ctx.DrawString('HOUSE OF MISRULE     /     VTR-008C     /     NORTH',$small,$gold,30,20)
  $ctx.DrawString($title,$large,$paper,27,49)
}
function Add-Panel($file,$label,$x,$y,$w,$h,$sx=0,$sy=0,$sw=800,$sh=1000){
  $b=[Drawing.Bitmap]::new("$out/$file.png")
  try{
    $ctx.DrawImage($b,[Drawing.Rectangle]::new($x,$y,$w,$h),$sx,$sy,$sw,$sh,[Drawing.GraphicsUnit]::Pixel)
    $ctx.DrawString($label,$small,$paper,$x,($y+$h+8))
  }finally{$b.Dispose()}
}
function Save-Board($name){
  $ctx.Dispose()
  $page.Save("$out/$name.png",[Drawing.Imaging.ImageFormat]::Png)
  $page.Dispose()
}
New-Board 2112 1110 'What survives the GLB export?'
$src=[Drawing.Bitmap]::new("$Vtr/generated/north-reference/North-v1/meshy/single/front.png")
$ctx.FillRectangle([Drawing.SolidBrush]::new($src.GetPixel(5,5)),32,112,500,625)
$ctx.DrawImage($src,[Drawing.Rectangle]::new(32,193,500,519),23,0,1208,1254,[Drawing.GraphicsUnit]::Pixel)
$ctx.DrawString('01    Original modelling reference',$small,$paper,32,745)
$ctx.DrawImage($src,[Drawing.Rectangle]::new(32,794,500,232),308,219,637,295,[Drawing.GraphicsUnit]::Pixel)
$src.Dispose()
Add-Panel 'neutral' '02    Photohuman   /   original renderer' 548 112 500 625
Add-Panel 'blender' '03    Blender   /   Cycles' 1064 112 500 625
Add-Panel 'babylon' '04    Babylon.js   /   WebGL 2' 1580 112 500 625
foreach($i in 0,1,2){
  Add-Panel @('neutral','blender','babylon')[$i] '' (548+516*$i) 794 500 232 190 275 420 195
}
$ctx.DrawString('Matched portrait camera in 02–04. The reference is scaled to approximate eye spacing. Each import uses its own lighting.',$small,$gold,32,1055)
Save-Board 'comparison'
New-Board 1660 1216 'Expression, gaze and form'
Add-Panel 'cheek' 'Blender   /   42 degrees' 32 114 512 640
Add-Panel 'side' 'Babylon.js   /   42 degrees' 574 114 512 640
Add-Panel 'body' 'Babylon.js   /   full length' 1116 114 512 640
Add-Panel 'blink' 'Blender   /   blink and smile' 32 818 512 330 152 318 496 320
Add-Panel 'action' 'Babylon.js   /   blink and smile' 574 818 512 330 152 318 496 320
Add-Panel 'profile' 'Babylon.js   /   gaze 15 degrees' 1116 818 512 330 152 318 496 320
Save-Board 'controls'
if((Test-Path "$out/pre-brow/offline.png") -and (Test-Path "$out/eevee.png")){
  New-Board 1370 950 'Eyebrow detail     /     Before and after'
  $ctx.InterpolationMode='NearestNeighbor'
  $ctx.PixelOffsetMode='Half'
  foreach($i in 0,1){
    $prefix=@('pre-brow/','')[$i]
    $label=@('Before','After')[$i]
    $x=32+660*$i
    Add-Panel ($prefix+'offline') ("$label    /    Babylon.js    /    2x crop") $x 114 646 196 268 283 323 98
    Add-Panel ($prefix+'eevee') ("$label    /    Blender EEVEE    /    4 samples") ($x+8) 370 630 245 0 0 630 245
    Add-Panel ($prefix+'blender') ("$label    /    Blender Cycles    /    2x crop") $x 675 646 212 239 305 323 106
  }
  Save-Board 'brows'
}
if((Test-Path "$out/solid.png") -and (Test-Path "$out/eevee.png")){
  New-Board 976 741 'Blender    /    Brow transparency'
  Add-Panel 'solid-old' 'Before    /    Textured Solid' 32 113 448 260 96 153 448 260
  Add-Panel 'solid' 'After    /    Textured Solid' 496 113 448 260 96 153 448 260
  Add-Panel 'eevee' 'After    /    EEVEE under studio lighting' 173 430 630 245 0 0 630 245
  Save-Board 'viewport'
}
