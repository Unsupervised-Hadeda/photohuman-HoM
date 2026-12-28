"""Use the existing HoM authoring treatment on the experimental M file only."""
import bpy, json, time
from pathlib import Path
outdir=Path(__file__).resolve().parents[2]/'generated'/'VTR-008D'
old=outdir.parent/'VTR-008C'
src=(Path(__file__).resolve().parent.parent/'VTR-008C/master.py').read_text(encoding='utf8')
src=src.replace("out=Path(__file__).resolve().parents[2]/'generated'/'VTR-008C'","out=outdir")
src=src.replace("out/'settings.json'","old/'settings.json'").replace("out/'light.hdr'","old/'light.hdr'")
src=src.replace("out/'north.glb'","out/'M.glb'").replace("out/'north.blend'","out/'M.blend'")
assert 'out=outdir' in src and 'north.blend' not in src and 'north.glb' not in src
start=time.perf_counter()
exec(src[:src.index('def render(name)')])
setup=time.perf_counter()-start
start=time.perf_counter()
bpy.ops.wm.open_mainfile(filepath=str(outdir/'M.blend'))
elapsed=time.perf_counter()-start
scene=bpy.context.scene
head=bpy.data.objects['skinHead']
brows=bpy.data.objects['brows']
for name,amount in [('neutral',0),('half',.5),('blink',1)]:
    for side in ['l','r']:
        head.data.shape_keys.key_blocks['eyes_closed_'+side].value=amount
    scene.render.filepath=str(outdir/('M-cycles-'+name+'.png'))
    bpy.ops.render.render(write_still=True)
    assert abs(bpy.data.objects['lashes'].data.shape_keys.key_blocks['eyes_closed_l'].value-amount)<1e-5
assert all(i.packed_file for i in bpy.data.images if i.source=='FILE')
(outdir/'M-blend.json').write_text(json.dumps(dict(setupAndSave=setup,reopen=elapsed,bytes=(outdir/'M.blend').stat().st_size,drivers=len(brows.data.shape_keys.animation_data.drivers))))
