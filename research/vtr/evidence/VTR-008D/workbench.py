"""Textured Solid regression. All changes in memory."""
import bpy
from pathlib import Path
out=Path(__file__).resolve().parents[2]/'generated'/'VTR-008D'
for name in ['A','B','D']:
    path=out.parent/'VTR-008C'/'north.blend' if name=='A' else out/(name+'.blend')
    bpy.ops.wm.open_mainfile(filepath=str(path))
    scene=bpy.context.scene
    scene.render.engine='BLENDER_WORKBENCH'
    scene.render.use_compositing=False
    scene.display.shading.light='STUDIO'
    scene.display.shading.color_type='TEXTURE'
    scene.render.resolution_percentage=100
    def render(label):
        scene.render.filepath=str(out/(label+'-solid.png'))
        bpy.ops.render.render(write_still=True)
    if name=='A':
        brow=bpy.data.objects['brows']
        tex=next(n.image for n in brow.active_material.node_tree.nodes if n.type=='TEX_IMAGE')
        assert tex.alpha_mode=='STRAIGHT'
        render(name)
        tex.alpha_mode='CHANNEL_PACKED'
        render('packed')
    else:
        render(name)
