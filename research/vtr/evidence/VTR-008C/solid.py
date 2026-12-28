"""Reproduce the Workbench brow regression in memory. No changes to the saved master."""
import bpy
from pathlib import Path
import numpy as np

out=Path(bpy.data.filepath).parent
scene=bpy.context.scene
brows=bpy.data.objects['brows']
tex=next(n.image for n in brows.active_material.node_tree.nodes if n.type=='TEX_IMAGE')
assert tex.alpha_mode=='STRAIGHT'
scene.render.engine='BLENDER_WORKBENCH'
scene.render.use_compositing=False
scene.display.shading.light='STUDIO'
scene.display.shading.color_type='TEXTURE'
scene.render.resolution_percentage=80

def render(name):
    path=str(out/(name+'.png'))
    scene.render.filepath=path
    bpy.ops.render.render(write_still=True)
    img=bpy.data.images.load(path)
    pixels=np.empty(len(img.pixels),dtype=np.float32)
    img.pixels.foreach_get(pixels)
    return pixels.reshape(img.size[1],img.size[0],4)[::-1,:,:3]

after=render('solid')
tex.alpha_mode='CHANNEL_PACKED'
before=render('solid-old')
brows.hide_render=True
base=render('solid-base')
# Compare transparent skin between North's brows with the layer hidden.
def bridge_error(pixels):
    return np.abs((pixels-base)[259:282,312:328]).mean()
print('Bridge mean absolute change, before and after',bridge_error(before),bridge_error(after))
assert bridge_error(before)>.01 and bridge_error(after)<.005
assert np.abs((after-base)[250:290,205:292]).max()>.01
