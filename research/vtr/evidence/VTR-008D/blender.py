"""Run with factory startup, no autoexec or add-on installation. Never save to the input master."""
import bpy, sys, json, time, runpy, math
from pathlib import Path
from mathutils import Vector
out=Path(__file__).resolve().parents[2]/'generated'/'VTR-008D'
old=out.parent/'VTR-008C'
variant=sys.argv[-1]
source={'D':'C','E':'B'}.get(variant,variant)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version=0
path=str(out/(source+'.glb'))
start=time.perf_counter()
if variant in ['D','H','E']:
    load=runpy.run_path(str(out/'pin/tools/blender/photohuman_import.py'))['load']
    empty=bpy.context.scene
    scene=load(path)
    if scene!=empty:bpy.data.scenes.remove(empty)
elif variant=='A':
    bpy.ops.wm.open_mainfile(filepath=str(old/'north.blend'))
    scene=bpy.context.scene
else:
    bpy.ops.import_scene.gltf(filepath=path,import_pack_images=True)
    scene=bpy.context.scene
stats={'import':time.perf_counter()-start}
def match(scene):
    # Append only the existing light, camera, world and display settings.
    for obj in list(scene.objects):
        if obj.type in ('LIGHT','CAMERA'):obj.hide_render=True
    with bpy.data.libraries.load(str(old/'north.blend'),link=False) as (src,dst):
        dst.scenes=[src.scenes[0]]
    ref=dst.scenes[0]
    for obj in list(ref.objects):
        if obj.type in ('LIGHT','CAMERA'):
            scene.collection.objects.link(obj)
            obj.location.z+=.01954354  # upstream sole offset (C camera and hips vs X)
        else:bpy.data.objects.remove(obj,do_unlink=True)
    scene.world=ref.world
    scene.camera=ref.camera
    scene.compositing_node_group=ref.compositing_node_group
    for n in scene.compositing_node_group.nodes:
        if n.type=='R_LAYERS':n.scene=scene
    scene.render.engine='CYCLES'
    scene.view_settings.view_transform='Standard'
    scene.render.resolution_x=800
    scene.render.resolution_y=1000
    scene.render.resolution_percentage=100
    scene.cycles.samples=32
    scene.cycles.max_bounces=4
    scene.cycles.use_denoising=True
    bpy.data.scenes.remove(ref)
    bpy.ops.outliner.orphans_purge(do_recursive=True)
if variant in ['B','C','E','X']:match(scene)
def inspect(scene):
    objects=list(scene.objects)
    arm=next(o for o in objects if o.type=='ARMATURE')
    meshes=[o for o in objects if o.type=='MESH']
    return dict(bones=len(arm.data.bones),meshes={o.name:[len(o.data.vertices),len(o.data.polygons),len(o.data.uv_layers),len(o.data.shape_keys.key_blocks)-1 if o.data.shape_keys else 0,len(o.vertex_groups),o.hide_render] for o in meshes},
        curves={o.name:[len(o.data.curves),len(o.data.points),o.parent_bone] for o in objects if o.type=='CURVES'},
        keys={o.name:len(o.data.shape_keys.animation_data.drivers) if o.data.shape_keys.animation_data else 0 for o in meshes if o.data.shape_keys},
        packed=sum(bool(i.packed_file) for i in bpy.data.images),
        missing=[i.name for i in bpy.data.images if i.source=='FILE' and not i.packed_file],
        camera=scene.camera.name if scene.camera else None)
stats['start']=inspect(scene)
master=out/(variant+'.blend') if variant!='A' else old/'north.blend'
if variant!='A':
    bpy.ops.wm.save_as_mainfile(filepath=str(master),compress=True)
start=time.perf_counter()
bpy.ops.wm.open_mainfile(filepath=str(master))
stats['reopen']=time.perf_counter()-start
scene=bpy.context.scene
stats['bytes']=master.stat().st_size
stats['after']=inspect(scene)
print(stats,flush=True)
def report():(out/(variant+'-blend.json')).write_text(json.dumps(stats,indent=2))
report()
assert stats['start']['meshes']==stats['after']['meshes'] and not stats['after']['missing']
assert stats['start']['curves']==stats['after']['curves']
head=next(o for o in scene.objects if o.type=='MESH' and o.data.shape_keys and len(o.data.shape_keys.key_blocks)>50)
keys=head.data.shape_keys.key_blocks
blink=[k for k in keys if k.name.startswith(('eyeBlink','eyes_closed_'))]
assert len(blink)==2
def render(label):
    scene.render.filepath=str(out/(variant+'-'+label+'.png'))
    scene.render.image_settings.file_format='PNG'
    scene.cycles.samples=32
    bpy.ops.render.render(write_still=True)
if variant!='C':
    render('cycles')
    if variant=='D':
        match(scene)
        render('matched')
    if variant in ['A','B','D']:
        for k in blink:k.value=1
        render('cycles-blink')
        for k in blink:k.value=0
# Check a real edit in a separate file.
bpy.context.preferences.filepaths.save_version=0
before=keys[0].data[0].co.x
keys[0].data[0].co.x+=.0005
blink[0].value=.55
name=head.name
key=blink[0].name
curves=next((o for o in scene.objects if o.type=='CURVES'),None)
if curves:
    initial=curves.data.points[1].position.x
    curves.data.points[1].position.x+=.001
edited=str(out/(variant+'-edit.blend'))
bpy.ops.wm.save_as_mainfile(filepath=edited,compress=True)
bpy.ops.wm.open_mainfile(filepath=edited)
check=bpy.data.objects[name].data.shape_keys.key_blocks
assert abs(check[0].data[0].co.x-before-.0005)<1e-6 and abs(check[key].value-.55)<1e-5
if variant=='H':
    hair=next(o for o in bpy.context.scene.objects if o.type=='CURVES')
    assert abs(hair.data.points[1].position.x-initial-.001)<1e-6
stats['edit']=True
report()


