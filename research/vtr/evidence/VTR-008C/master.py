"""Blender 5.3, factory startup. Keep all maps packed and edits separate."""
import bpy, math, json, sys
from mathutils import Vector
from pathlib import Path
out=Path(__file__).resolve().parents[2]/'generated'/'VTR-008C'
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
scene.render.engine='CYCLES'
scene.cycles.samples=32
scene.cycles.use_denoising=True
scene.cycles.max_bounces=4
scene.render.resolution_x=800
scene.render.resolution_y=1000
scene.render.resolution_percentage=100
scene.render.image_settings.file_format='PNG'
scene.view_settings.view_transform='Standard'
scene.view_settings.exposure=0
bpy.ops.import_scene.gltf(filepath=str(out/'north.glb'),import_pack_images=True)
obs=bpy.data.objects
arm=next(o for o in obs if o.type=='ARMATURE')
assert len(arm.data.bones)==16
head=obs['skinHead']
brows=obs['brows']
brows.active_material.surface_render_method='BLENDED'
# The glTF importer uses CHANNEL_PACKED, which makes the transparent area
# opaque in textured Solid mode. The coverage PNG uses straight alpha.
brow_image=next(n.image for n in brows.active_material.node_tree.nodes if n.type=='TEX_IMAGE')
brow_image.alpha_mode='STRAIGHT'
brows.visible_shadow=False
assert head.data.shape_keys and len(head.data.uv_layers)==1
for obj in list(obs):
    if obj.type!='MESH' or obj.parent!=arm: continue
    assert len(obj.vertex_groups)==16 and obj.data.materials
    print('mesh',obj.name,len(obj.data.vertices),len(obj.data.polygons))
    if obj.data.shape_keys and obj!=head:
        for k in list(obj.data.shape_keys.key_blocks)[1:]:
            if k.name in head.data.shape_keys.key_blocks:
                d=k.driver_add('value').driver
                d.type='AVERAGE'
                var=d.variables.new()
                var.type='SINGLE_PROP'
                var.targets[0].id_type='KEY'
                var.targets[0].id=head.data.shape_keys
                var.targets[0].data_path='key_blocks["'+k.name+'"].value'
bpy.ops.object.camera_add()
camera=scene.camera=bpy.context.object
camera.name='Photohuman portrait'
c=json.loads((out/'settings.json').read_text())['camera']
target=Vector((c['target'][0],-c['target'][2],c['target'][1]))
def view(yaw):
    y=math.radians(yaw)
    p=math.radians(c['pitch'])
    camera.location=target+c['dist']*Vector((math.sin(y)*math.cos(p),-math.cos(y)*math.cos(p),math.sin(p)))
    camera.rotation_euler=(target-camera.location).to_track_quat('-Z','Y').to_euler()
    camera.data.sensor_fit='HORIZONTAL'
    camera.data.lens=18/math.tan(math.radians(c['fov'])/2)
view(0)
world=scene.world=bpy.data.worlds.new('Office')
world.use_nodes=True
nodes=world.node_tree.nodes
worldtex=nodes.new('ShaderNodeTexEnvironment')
worldtex.image=bpy.data.images.load(str(out/'light.hdr'))
worldtex.image.pack()
worldtex.location=(-540,220)
bg=nodes.get('Background')
world.node_tree.links.new(worldtex.outputs['Color'],bg.inputs[0])
bg.inputs[1].default_value=1.18
# Keep the office lighting. A neutral camera background avoids displaying the low-resolution light map.
path=nodes.new('ShaderNodeLightPath')
path.location=(-520,-160)
mix=nodes.new('ShaderNodeMixRGB')
mix.location=(-180,270)
mix.inputs[2].default_value=(.41,.405,.40,1)
world.node_tree.links.new(path.outputs['Is Camera Ray'],mix.inputs[0])
world.node_tree.links.new(worldtex.outputs['Color'],mix.inputs[1])
world.node_tree.links.new(mix.outputs[0],bg.inputs[0])
def softbox(name,pos,energy,size):
    lamp=bpy.data.lights.new(name,'AREA')
    lamp.energy=energy
    lamp.shape='DISK'
    lamp.size=size
    ob=bpy.data.objects.new(name,lamp)
    scene.collection.objects.link(ob)
    ob.location=Vector(pos)
    ob.rotation_euler=(target-ob.location).to_track_quat('-Z','Y').to_euler()
softbox('Window',(-.85,-.55,2.15),1.6,1.25)
softbox('Catchlight',(-.10,-.76,1.78),.42,.055)
# Approximate the source skin scattering in Cycles. Keep the linked PBR maps editable.
for name in ('skinHead','skinBody'):
    mat=obs[name].active_material
    bsdf=next(n for n in mat.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
    bsdf.inputs['Subsurface Weight'].default_value=.28
    bsdf.inputs['Subsurface Scale'].default_value=.002
    bsdf.inputs['Specular IOR Level'].default_value=.32

# Photohuman's film response (post.glsl.js), independent of the editable materials.
tree=bpy.data.node_groups.new('Portrait response','CompositorNodeTree')
scene.compositing_node_group=tree
tree.interface.new_socket(name='Image',in_out='OUTPUT',socket_type='NodeSocketColor')
def node(kind,x,y):
    n=tree.nodes.new(kind)
    n.location=(x,y)
    return n
def vector(op,a,b,x,y):
    n=node('ShaderNodeVectorMath',x,y)
    n.operation=op
    for i,val in enumerate([a,b]):
        if isinstance(val,bpy.types.NodeSocket):tree.links.new(val,n.inputs[i])
        else:n.inputs[i].default_value=(val,val,val) if isinstance(val,(int,float)) else val
    return n.outputs[1 if op=='DOT_PRODUCT' else 0]
def sat(x,k,col):
    lum=vector('DOT_PRODUCT',x,(.2126,.7152,.0722),col,0)
    a=vector('MULTIPLY',lum,1-k,col+180,0)
    b=vector('MULTIPLY',x,k,col+180,220)
    return vector('ADD',a,b,col+360,220)
raw=node('CompositorNodeRLayers',-500,300).outputs[0]
x=sat(vector('ADD',raw,.0045,-220,200),.91,0)
def term(k,b,y):
    return vector('MULTIPLY',x,vector('ADD',vector('MULTIPLY',x,k,560,y),b,740,y),920,y)
num=term(1.2236,.0298,240)
den=vector('ADD',term(1.1879,.0492,0),.0999,1100,0)
result=sat(vector('DIVIDE',num,den,1280,220),.89,1460)
tree.links.new(result,node('NodeGroupOutput',2040,220).inputs[0])
for image in bpy.data.images:
    if image.source=='FILE' and not image.packed_file:image.pack()
bpy.ops.object.select_all(action='DESELECT')
head.select_set(True)
bpy.context.view_layer.objects.active=head
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        space=area.spaces.active
        space.region_3d.view_perspective='CAMERA'
        space.overlay.show_overlays=False
        space.shading.color_type='TEXTURE'
        space.shading.type='MATERIAL'
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(out/'north.blend'))
def render(name):
    scene.render.filepath=str(out/(name+'.png'))
    bpy.ops.render.render(write_still=True)
render('blender')
if '--more' in sys.argv:
    view(42)
    render('cheek')
    view(0)
    for s in ['l','r']:
        head.data.shape_keys.key_blocks['eyes_closed_'+s].value=1
        head.data.shape_keys.key_blocks['lip_corner_puller_'+s].value=.55
    render('blink')

