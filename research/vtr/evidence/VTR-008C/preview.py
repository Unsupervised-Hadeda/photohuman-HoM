"""Compare saved masters with a short EEVEE accumulation under a studio light. Never save edits."""
import bpy
from pathlib import Path
out=Path(__file__).resolve().parents[2]/'generated'/'VTR-008C'
for folder in [out/'pre-brow',out]:
    bpy.ops.wm.open_mainfile(filepath=str(folder/'north.blend'))
    scene=bpy.context.scene
    scene.render.engine='BLENDER_EEVEE'
    scene.render.use_compositing=False
    scene.eevee.taa_render_samples=4
    scene.render.resolution_percentage=175
    scene.render.use_border=scene.render.use_crop_to_border=True
    scene.render.border_min_x=.275
    scene.render.border_max_x=.725
    scene.render.border_min_y=.55
    scene.render.border_max_y=.705
    for o in scene.objects:
        if o.type=='LIGHT':o.hide_render=True
    world=scene.world.node_tree
    env=next(n for n in world.nodes if n.type=='TEX_ENVIRONMENT')
    env.image=bpy.data.images.load(str(Path(bpy.utils.system_resource('DATAFILES'))/'studiolights/world/forest.exr'))
    world.nodes.get('Background').inputs[1].default_value=.7
    scene.render.filepath=str(folder/'eevee.png')
    bpy.ops.render.render(write_still=True)

