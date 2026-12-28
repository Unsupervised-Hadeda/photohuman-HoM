"""Run against the saved master. The test changes only a separate scratch copy."""
import bpy, json, tempfile
from pathlib import Path
out=Path(bpy.data.filepath).parent
def inspect():
    meshes=[o for o in bpy.context.scene.objects if o.type=='MESH' and o.find_armature()]
    assert len(meshes)==13
    assert all(o.data.uv_layers for o in meshes if o.name.startswith('skin'))
    packed=[i for i in bpy.data.images if i.packed_file]
    assert len(packed)>=19
    brow=bpy.data.objects['brows']
    assert brow.active_material.surface_render_method=='BLENDED' and not brow.visible_shadow
    image=next(n.image for n in brow.active_material.node_tree.nodes if n.type=='TEX_IMAGE')
    assert image.alpha_mode=='STRAIGHT' and image.packed_file
    views=[a.spaces.active for a in bpy.context.screen.areas if a.type=='VIEW_3D']
    assert views and all(v.shading.type=='MATERIAL' for v in views)
    assert len(brow.data.uv_layers)==1
    assert not [i.name for i in bpy.data.images if i.source=='FILE' and not i.packed_file]
    keys={k.name for o in meshes if o.data.shape_keys for k in list(o.data.shape_keys.key_blocks)[1:]}
    assert len(keys)==68
    head=bpy.data.objects['skinHead']
    assert len(head.find_armature().data.bones)==16
    assert len(head.data.vertices)==12608
    return head,len(packed)
head,packed=inspect()
keys=head.data.shape_keys.key_blocks
before=keys[0].data[0].co.x
keys[0].data[0].co.x+=.0005
head.data.vertices[0].co.x=before+.0005
keys['eyes_closed_l'].value=.55
keys['lip_corner_puller_r'].value=.4
keys['outer_brow_raiser_l'].value=.7
bpy.context.view_layer.update()
with tempfile.TemporaryDirectory(dir=out) as d:
    file=str(Path(d)/'edit.blend')
    bpy.ops.wm.save_as_mainfile(filepath=file)
    bpy.ops.wm.open_mainfile(filepath=file)
    head,_=inspect()
    bpy.context.view_layer.update()
    keys=head.data.shape_keys.key_blocks
    assert abs(keys[0].data[0].co.x-before-.0005)<1e-7
    assert abs(keys['lip_corner_puller_r'].value-.4)<1e-5
    assert abs(bpy.data.objects['brows'].data.shape_keys.key_blocks['outer_brow_raiser_l'].value-.7)<1e-5
    for part in ['skinHead','lashes','Eye.L rim','brows']:
        blink=bpy.data.objects[part].data.shape_keys.key_blocks['eyes_closed_l'].value
        assert abs(blink-.55)<1e-5,(part,blink)
    bpy.ops.wm.open_mainfile(filepath=str(out/'north.blend'))
    head,_=inspect()
    assert head.data.shape_keys.key_blocks['eyes_closed_l'].value==0
    assert abs(head.data.shape_keys.key_blocks[0].data[0].co.x-before)<1e-7
result=dict(version=bpy.app.version_string,packed=packed,meshes=13,bones=16,expressions=68,vertexEditMm=.5,blink=.55,smile=.4,browRaise=.7,masterNeutral=True)
print(result)
(out/'reopen.json').write_text(json.dumps(result,indent=2))

