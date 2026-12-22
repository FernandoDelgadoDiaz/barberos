# Poste de barbero 3D de la portada, modelado de cero. Requiere: pip install bpy (Blender, gratuito).
#   python scripts/3d/poste.py salida.png 1120 1800 110 hero 0        foto grande (poste-*.webp)
#   python scripts/3d/poste.py salida.png 1920 1080 90 macro 0        detalle (poste-detalle-*.webp)
#   python scripts/3d/poste.py cuadro 448 720 40 hero 0 0.0333 ...    30 cuadros del giro, en 6 columnas (poste-giro.webp)
import bpy, sys, math
from mathutils import Quaternion, Vector
out, W, H, SPP, CAM = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
phases = [float(x) for x in sys.argv[6:]] or [0.0]
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = SPP
sc.cycles.use_denoising = True; sc.cycles.max_bounces = 14; sc.cycles.transmission_bounces = 10
sc.cycles.caustics_reflective = False; sc.cycles.caustics_refractive = False; sc.cycles.sample_clamp_indirect = 4
sc.render.resolution_x, sc.render.resolution_y = W, H
sc.view_settings.view_transform = 'Khronos PBR Neutral'
sc.render.film_transparent = True; sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGBA'
lin = lambda h: tuple(((c/255)/12.92 if c/255 <= .04045 else ((c/255+.055)/1.055)**2.4) for c in bytes.fromhex(h)) + (1,)

def mat(name, **kw):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    for k, v in kw.items(): b.inputs[k].default_value = v
    return m
chrome = mat('chrome', **{'Base Color': lin('D9E2F0'), 'Metallic': 1.0, 'Roughness': .07})
satin = mat('satin', **{'Base Color': lin('9FB0CC'), 'Metallic': 1.0, 'Roughness': .28})
black = mat('black', **{'Base Color': lin('0A1020'), 'Metallic': .2, 'Roughness': .35, 'Coat Weight': 1.0, 'Coat Roughness': .05})
glass = bpy.data.materials.new('glass'); glass.use_nodes = True
_n = glass.node_tree.nodes; _l = glass.node_tree.links; _n.clear()
_o = _n.new('ShaderNodeOutputMaterial'); _m = _n.new('ShaderNodeMixShader'); _t = _n.new('ShaderNodeBsdfTransparent'); _g = _n.new('ShaderNodeBsdfGlossy'); _w = _n.new('ShaderNodeFresnel')
_g.inputs['Roughness'].default_value = .03; _t.inputs[0].default_value = (.93,.96,1,1); _w.inputs[0].default_value = 1.5
_l.new(_w.outputs[0], _m.inputs[0]); _l.new(_t.outputs[0], _m.inputs[1]); _l.new(_g.outputs[0], _m.inputs[2]); _l.new(_m.outputs[0], _o.inputs[0])

def lathe(name, prof, material, seg=160, bevel=.012):
    vs, fs, n = [], [], len(prof)
    for i in range(seg):
        a = 2*math.pi*i/seg
        vs += [(r*math.cos(a), r*math.sin(a), z) for r, z in prof]
    for i in range(seg):
        for j in range(n-1):
            a, b = i*n+j, ((i+1) % seg)*n+j
            fs.append((a, b, b+1, a+1))
    me = bpy.data.meshes.new(name); me.from_pydata(vs, [], fs); me.validate(); me.update()
    ob = bpy.data.objects.new(name, me); sc.collection.objects.link(ob)
    ob.data.materials.append(material)
    me.shade_smooth()
    if bevel:
        bv = ob.modifiers.new('b', 'BEVEL'); bv.width = bevel; bv.segments = 4; bv.limit_method = 'ANGLE'; bv.angle_limit = math.radians(28); bv.harden_normals = True
    return ob

R, L = .68, 2.05   # radio del cilindro, media altura
# Cilindro interior con la cinta de la marca
core = lathe('core', [(.0001, -L), (R, -L), (R, L), (.0001, L)], None or black, bevel=0)
m = bpy.data.materials.new('stripes'); m.use_nodes = True; nt = m.node_tree; N = nt.nodes; Lk = nt.links
bs = N['Principled BSDF']; bs.inputs['Roughness'].default_value = .32; bs.inputs['Coat Weight'].default_value = .6; bs.inputs['Coat Roughness'].default_value = .06
tc = N.new('ShaderNodeTexCoord'); sp = N.new('ShaderNodeSeparateXYZ'); Lk.new(tc.outputs['Object'], sp.inputs[0])
at = N.new('ShaderNodeMath'); at.operation = 'ARCTAN2'; Lk.new(sp.outputs['Y'], at.inputs[0]); Lk.new(sp.outputs['X'], at.inputs[1])
def math_(op, a, b):
    n = N.new('ShaderNodeMath'); n.operation = op
    for i, v in enumerate((a, b)):
        if hasattr(v, 'links'): Lk.new(v, n.inputs[i])
        else: n.inputs[i].default_value = v
    return n
turn = math_('MULTIPLY', at.outputs[0], 1/(2*math.pi))
z = math_('MULTIPLY', sp.outputs['Z'], -.56)      # paso de la hélice
s = math_('ADD', turn.outputs[0], z.outputs[0]); ph = math_('ADD', s.outputs[0], 0.0)
fr = math_('FRACT', ph.outputs[0], 0)
cr = N.new('ShaderNodeValToRGB'); Lk.new(fr.outputs[0], cr.inputs[0]); e = cr.color_ramp; e.interpolation = 'CONSTANT'
stops = [(0, '006CF0'), (.36, 'FFFFFF'), (.64, '06122F'), (.86, 'FFFFFF')]
while len(e.elements) < len(stops): e.elements.new(.5)
for el, (p, c) in zip(e.elements, stops): el.position = p; el.color = lin(c)
Lk.new(cr.outputs[0], bs.inputs['Base Color']); Lk.new(cr.outputs[0], bs.inputs['Emission Color']); bs.inputs['Emission Strength'].default_value = .30
core.data.materials[0] = m
# Vidrio
G = R + .07
lathe('glass', [(G, -L-.02), (G, L+.02)], glass, bevel=0)
# Remates (perfil hacia arriba; abajo se espeja)
def cap(sign):
    p = [(.0001, L-.02), (G+.05, L-.02), (G+.05, L+.10), (G+.16, L+.10), (G+.16, L+.24), (G+.05, L+.24), (G+.05, L+.32), (G+.10, L+.32), (G+.10, L+.62), (G-.06, L+.62), (G-.06, L+.69)]
    dome = [(( G-.06)*math.cos(t), L+.69+.50*math.sin(t)) for t in [math.pi/2*i/22 for i in range(1, 22)]]
    p += dome + [(.13, L+1.185), (.13, L+1.26)]
    p += [(max(.0001, .17*math.cos(t)), L+1.40+.17*math.sin(t)) for t in [-.95+(math.pi/2+.95)*i/16 for i in range(17)]]
    o = lathe('cap', [(r, sign*z) for r, z in p], chrome)
    if sign < 0: o.data.flip_normals()
    # aros oscuros que cortan el cromo
    for zz, w in ((L+.17, .045), (L+.47, .16)):
        rr = (G+.165) if w < .1 else (G+.105)
        lathe('ring', [(rr-.05, sign*zz-w/2), (rr, sign*zz-w/2), (rr, sign*zz+w/2), (rr-.05, sign*zz+w/2)], black if w > .1 else satin, bevel=.006)
cap(1); cap(-1)

def area(loc, tgt, size, power, color='FFFFFF', sy=None):
    d = bpy.data.lights.new('a', 'AREA'); d.energy = power; d.color = lin(color)[:3]; d.shape = 'RECTANGLE'; d.size = size; d.size_y = sy or size
    o = bpy.data.objects.new('a', d); o.location = loc; o.rotation_euler = (Vector(tgt)-Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); sc.collection.objects.link(o)
area((-5.0, -4.2, .5), (0, 0, 0), 2.6, 620, 'FFFFFF', 7)        # ventana grande izquierda
area((-1.2, -7.5, 3.5), (0, 0, 0), 1.2, 240, 'EAF2FF', 5)      # relleno frontal
area((4.6, -1.6, .2), (0, 0, 0), .8, 520, '6DB6FF', 8)         # canto azul derecho
area((3.2, 3.6, 2), (0, 0, 0), 2, 420, '9CC4FF', 7)
area((-3.0, 3.6, 0), (0, 0, 0), 1.6, 300, '2E8CFF', 7)
area((0, -1.5, 7), (0, 0, 1.5), 3, 420, 'FFFFFF')
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; wn = w.node_tree.nodes; wl = w.node_tree.links
wt = wn.new('ShaderNodeTexCoord'); ws = wn.new('ShaderNodeSeparateXYZ'); wr = wn.new('ShaderNodeValToRGB'); wl.new(wt.outputs['Generated'], ws.inputs[0])
wm = wn.new('ShaderNodeMapRange'); wm.inputs[1].default_value = -1; wl.new(ws.outputs['Z'], wm.inputs[0]); wl.new(wm.outputs[0], wr.inputs[0])
we = wr.color_ramp; cols = [(0, '03091C'), (.42, '0A1F52'), (.50, '6FA4F5'), (.56, '10286A'), (1, 'DCE9FF')]
while len(we.elements) < len(cols): we.elements.new(.5)
for el, (p, c) in zip(we.elements, cols): el.position = p; el.color = lin(c)
wl.new(wr.outputs[0], wn['Background'].inputs[0]); wn['Background'].inputs[1].default_value = .75

cd = bpy.data.cameras.new('c'); cam = bpy.data.objects.new('c', cd); sc.collection.objects.link(cam); sc.camera = cam
if CAM == 'hero':
    loc, tgt, cd.lens, roll = (-1.2, -13.6, -2.2), (0, 0, 0), 62, math.radians(17)
else:  # macro
    loc, tgt, cd.lens, roll = (-1.6, -4.6, .9), (.1, 0, .9), 40, math.radians(-62)
    cd.dof.use_dof = True; cd.dof.focus_distance = (Vector(loc)-Vector((-.4, -.6, .6))).length; cd.dof.aperture_fstop = 1.1
cam.location = loc
q = (Vector(tgt)-Vector(loc)).to_track_quat('-Z', 'Y'); cam.rotation_euler = (q @ Quaternion((0, 0, 1), roll)).to_euler()
for i, p in enumerate(phases):
    ph.inputs[1].default_value = p
    sc.render.filepath = out if len(phases) == 1 else f'{out}_{round(p*1000):04d}.png'
    bpy.ops.render.render(write_still=True)
