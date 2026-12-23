# Celular 3D con una captura real de la app en la pantalla. Requiere: pip install bpy (Blender, gratuito).
#   python scripts/3d/celular.py captura.png salida.png 1040 1640 80 <giro> <inclinación> <balanceo>
# Ángulos usados: dueño 24 -8 5 · barbero -8 -12 -2 · historial -24 -6 -4. Las capturas salen de
# scripts/capture-product-screens.mjs a escala 4.
# Con "-" en lugar de la captura, la pantalla sale lisa y escribe dónde quedan sus esquinas (en píxeles):
# es el celular de la primera pantalla, donde la cuenta es HTML. Ángulo usado: 17 -7 3.
import bpy, sys, math
from mathutils import Vector, Euler
shot, out = sys.argv[1:3]; W, H, SPP = map(int, sys.argv[3:6]); yaw, pitch, roll = [math.radians(float(x)) for x in sys.argv[6:9]]
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.samples = SPP; sc.cycles.use_denoising = True; sc.cycles.sample_clamp_indirect = 4
sc.render.resolution_x, sc.render.resolution_y = W, H; sc.view_settings.view_transform = 'Standard'
sc.render.film_transparent = True; sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGBA'
lin = lambda h: tuple(((c/255)/12.92 if c/255 <= .04045 else ((c/255+.055)/1.055)**2.4) for c in bytes.fromhex(h)) + (1,)
def mat(name, **kw):
    m = bpy.data.materials.new(name); m.use_nodes = True
    for k, v in kw.items(): m.node_tree.nodes['Principled BSDF'].inputs[k].default_value = v
    return m
metal = mat('metal', **{'Base Color': lin('B9CBE8'), 'Metallic': 1.0, 'Roughness': .22})
back = mat('back', **{'Base Color': lin('0A1838'), 'Roughness': .3, 'Coat Weight': 1.0})
bezel = mat('bezel', **{'Base Color': lin('02040A'), 'Roughness': .12})
live = shot == '-'; img = None if live else bpy.data.images.load(shot); asp = 3376/1560 if live else img.size[1]/img.size[0]
sw, sh = 6.8, 6.8*asp
screen = mat('screen', **{'Base Color': (0, 0, 0, 1), 'Roughness': .08, 'Specular IOR Level': .0, 'Emission Strength': 1.0})
if live:
    screen.node_tree.nodes['Principled BSDF'].inputs['Emission Color'].default_value = lin('F5F8FD')
else:
    t = screen.node_tree.nodes.new('ShaderNodeTexImage'); t.image = img; t.interpolation = 'Cubic'
    screen.node_tree.links.new(t.outputs[0], screen.node_tree.nodes['Principled BSDF'].inputs['Emission Color'])
root = bpy.data.objects.new('root', None); sc.collection.objects.link(root)
def ring(w, h, r, n=24):
    pts = []
    for cx, cy, a0 in ((w/2-r, h/2-r, 0), (-w/2+r, h/2-r, 90), (-w/2+r, -h/2+r, 180), (w/2-r, -h/2+r, 270)):
        for i in range(n+1):
            a = math.radians(a0+90*i/n); pts.append((cx+r*math.cos(a), cy+r*math.sin(a)))
    return pts
def slab(name, w, h, r, z0, z1, m, bevel=0):
    p = ring(w, h, r); n = len(p); vs = [(x, y, z0) for x, y in p]+[(x, y, z1) for x, y in p]
    fs = [tuple(range(n))[::-1], tuple(range(n, 2*n))]+[(i, (i+1) % n, (i+1) % n+n, i+n) for i in range(n)]
    me = bpy.data.meshes.new(name); me.from_pydata(vs, [], fs); me.update(); me.shade_smooth()
    o = bpy.data.objects.new(name, me); sc.collection.objects.link(o); o.parent = root; me.materials.append(m)
    if bevel:
        b = o.modifiers.new('b', 'BEVEL'); b.width = bevel; b.segments = 6; b.limit_method = 'ANGLE'; b.angle_limit = math.radians(50); b.harden_normals = True
    uv = me.uv_layers.new()
    for l in me.loops:
        x, y, _ = me.vertices[l.vertex_index].co; uv.data[l.index].uv = (x/w+.5, y/h+.5)
    return o
slab('body', sw+.52, sh+.52, 1.22, -.40, .36, metal, .16)
slab('back', sw+.2, sh+.2, 1.06, -.42, -.39, back)
slab('bezel', sw+.30, sh+.30, 1.11, .30, .385, bezel, .03)
slab('screen', sw, sh, .96, .38, .392, screen)
for y, l in ((2.9, .7), (1.5, 1.2), (.0, 1.2)):   # botones
    o = slab('btn', .12, l, .05, -.09, .09, metal, .03); o.location = (-(sw+.52)/2-.03, y+1.2, 0)
o = slab('btn', .12, 1.9, .05, -.09, .09, metal, .03); o.location = ((sw+.52)/2+.03, 2.2, 0)
root.rotation_euler = Euler((math.radians(90)+pitch, roll, yaw), 'XYZ')
def area(loc, sx, sy, power, color='FFFFFF'):
    d = bpy.data.lights.new('a', 'AREA'); d.energy = power; d.color = lin(color)[:3]; d.shape = 'RECTANGLE'; d.size = sx; d.size_y = sy
    o = bpy.data.objects.new('a', d); o.location = loc; o.rotation_euler = (-Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); sc.collection.objects.link(o)
area((-16, -8, 6), 4, 20, 5200); area((17, -6, 2), 3, 22, 4600, '9CC8FF'); area((0, -4, 20), 14, 4, 4200); area((0, 14, 4), 14, 14, 2600, '6DB0FF')
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = lin('9FB9E6'); w.node_tree.nodes['Background'].inputs[1].default_value = .5
cd = bpy.data.cameras.new('c'); cam = bpy.data.objects.new('c', cd); sc.collection.objects.link(cam); sc.camera = cam
cd.lens = 88; cam.location = (0, -44, 0); cam.rotation_euler = (math.radians(90), 0, 0)
if live:
    from bpy_extras.object_utils import world_to_camera_view as project
    bpy.context.view_layer.update()
    corners = [project(sc, cam, root.matrix_world @ Vector((x*sw/2, y*sh/2, .392))) for x, y in ((-1, 1), (1, 1), (1, -1), (-1, -1))]
    print('ESQUINAS', [[round(c.x*W, 2), round((1-c.y)*H, 2)] for c in corners])
sc.render.filepath = out; bpy.ops.render.render(write_still=True)
