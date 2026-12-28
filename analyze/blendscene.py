"""Read a .blend with Blender (headless) and write the scene as phantasma's own compact format.

    Blender -b file.blend --factory-startup --python analyze/blendscene.py -- <outDir> [<source label>]

Writes <outDir>/scene.json + scene.bin (+ tex/*.png). The format is documented in src/core/blenderScene.ts, which is what
the editor's 3D stage reads. Everything in scene.bin is float32; scene.json holds offsets (in floats) into it.

What is read: mesh-like objects (meshes, curves, text, metaballs: as evaluated, so modifiers are applied) as triangles with
smooth/sharp normals, UVs and a material per range; cameras and lights with their settings; the world colour; the timeline's
markers (and the cameras bound to them); the transform of every object that moves (parents, constraints and drivers are
baked: the WORLD transform at every frame), the values of animated camera and light settings, meshes that deform over time
(armatures, shape keys, lattices, other deform modifiers: the vertices at every frame, topology unchanged) and instances
(collection instances, geometry-node and particle instances: each becomes an object of its own). Not read (yet): node materials
beyond the Principled BSDF's colour / texture, meshes whose topology changes over time.
"""
import json
import math
import os
import sys

import bpy
import numpy as np

VERSION = 2
DEFORM = {'ARMATURE', 'LATTICE', 'CURVE', 'HOOK', 'SURFACE_DEFORM', 'MESH_DEFORM', 'SIMPLE_DEFORM', 'CAST', 'WAVE', 'WARP', 'DISPLACE', 'SHRINKWRAP',
          'MESH_CACHE', 'MESH_SEQUENCE_CACHE', 'NODES', 'CLOTH', 'SOFT_BODY', 'CORRECTIVE_SMOOTH', 'LAPLACIANDEFORM', 'SMOOTH', 'OCEAN'}


def _limit(key, default):
    """a limit from Settings → Machine → Performance (MV_SETTINGS, from the server; Blender's Python can't import mvsettings)"""
    try:
        v = json.loads(os.environ.get('MV_SETTINGS') or '{}').get(key)
    except Exception:
        v = None
    return int(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0 else default


MAX_INSTANCES = _limit('blender.maxInstances', 5000)
MAX_OBJ_VERTS = _limit('blender.maxObjectVerts', 1_500_000)    # per deforming object: vertices × frames
MAX_ALL_VERTS = _limit('blender.maxVerts', 12_000_000)         # all of them together
MESHLIKE = {'MESH', 'CURVE', 'SURFACE', 'FONT', 'META', 'CURVES'}


def progress(phase, done, total):
    print('@progress %s %d %d' % (phase, done, total), flush=True)


class Bin:
    """float32 arrays appended one after the other; `put` returns [offset in floats, count]"""

    def __init__(self):
        self.parts = []
        self.n = 0

    def put(self, a):
        a = np.ascontiguousarray(a, dtype=np.float32).ravel()
        off = self.n
        self.parts.append(a)
        self.n += a.size
        return [off, int(a.size)]

    def write(self, path):
        with open(path, 'wb') as f:
            for p in self.parts:
                f.write(p.tobytes())


def round3(v, k=5):
    return [round(float(x), k) for x in v]


# ---- visibility ------------------------------------------------------------------------------------------------------

def collection_state(scene):
    """collection name → does it render (not excluded from the view layer, not hidden for render, no parent that is not)"""
    ok = {}

    def walk(lc, parent_ok):
        good = parent_ok and not lc.exclude and not lc.collection.hide_render
        ok[lc.collection.name] = good
        for c in lc.children:
            walk(c, good)

    walk(bpy.context.view_layer.layer_collection, True)
    return ok


def renders(obj, cols, orig=None):
    """does the object render: not hidden itself, and in a collection that does (`orig`: the original of an evaluated copy)"""
    if obj.hide_render:
        return False
    users = (orig or obj).users_collection
    if not users:
        return True
    return any(cols.get(c.name, True) for c in users)


def hidden_for_render(obj):
    """hidden by its own flag or by a collection's render flag (an instanced collection may be excluded from the view layer: its instances still show)"""
    return obj.hide_render or any(c.hide_render for c in obj.users_collection)


# ---- animation ---------------------------------------------------------------------------------------------------------

def fcurves_of(idb):
    ad = getattr(idb, 'animation_data', None)
    if not ad or not ad.action:
        return []
    act = ad.action
    try:  # slotted actions (Blender 4.4+)
        from bpy_extras import anim_utils
        cb = anim_utils.action_get_channelbag_for_slot(act, ad.action_slot)
        return list(cb.fcurves) if cb else []
    except Exception:
        return list(getattr(act, 'fcurves', []))


def key_frames(obj):
    out = set()
    for idb in (obj, obj.data if hasattr(obj, 'data') else None):
        if idb is None:
            continue
        for fc in fcurves_of(idb):
            for kp in fc.keyframe_points:
                out.add(round(float(kp.co[0]), 3))
    return sorted(out)


def root_name(obj):
    """the top of an object's parent chain: a prefab's empty (PF_Bookshelf) for the boxes inside it; the object itself when it has no parent"""
    while obj.parent is not None:
        obj = obj.parent
    return obj.name


def may_move(obj):
    """could this object's world transform (or its settings) change over time"""
    o = obj
    while o is not None:
        if o.animation_data is not None or len(o.constraints) > 0:
            return True
        o = o.parent
    d = getattr(obj, 'data', None)
    if d is not None and getattr(d, 'animation_data', None) is not None:
        return True
    return False


# ---- materials ---------------------------------------------------------------------------------------------------------

class Materials:
    def __init__(self, outdir):
        self.list = []
        self.index = {}
        self.outdir = outdir
        self.textures = {}

    def default(self):
        return self.get(None)

    def get(self, mat):
        key = mat.name_full if mat else ''
        if key in self.index:
            return self.index[key]
        m = {'name': mat.name if mat else 'default', 'base': [0.8, 0.8, 0.8], 'alpha': 1.0, 'metallic': 0.0, 'roughness': 0.5,
             'emissive': [0, 0, 0], 'tex': None, 'blend': False, 'double': True}
        if mat is not None:
            try:
                self.fill(m, mat)
            except Exception as e:  # a material that cannot be read is a grey one
                print('material %s: %s' % (mat.name, e), file=sys.stderr)
        self.index[key] = len(self.list)
        self.list.append(m)
        return self.index[key]

    def fill(self, m, mat):
        m['base'] = round3(mat.diffuse_color[:3], 4)
        m['double'] = not mat.use_backface_culling
        m['blend'] = getattr(mat, 'surface_render_method', 'DITHERED') == 'BLENDED'
        if not mat.use_nodes or not mat.node_tree:
            m['metallic'] = float(mat.metallic)
            m['roughness'] = float(mat.roughness)
            return
        nodes = mat.node_tree.nodes
        out = next((n for n in nodes if n.type == 'OUTPUT_MATERIAL' and n.is_active_output), None) or next((n for n in nodes if n.type == 'OUTPUT_MATERIAL'), None)
        surf = None
        if out is not None and out.inputs['Surface'].links:
            surf = out.inputs['Surface'].links[0].from_node
            hops = 0
            while surf is not None and surf.type in ('MIX_SHADER', 'ADD_SHADER') and hops < 4:  # the first shader of a mix
                nxt = [l.from_node for i in surf.inputs for l in i.links if i.type == 'SHADER']
                surf = nxt[0] if nxt else None
                hops += 1
        if surf is None or surf.type not in ('BSDF_PRINCIPLED', 'EMISSION', 'BSDF_DIFFUSE'):
            surf = next((n for n in nodes if n.type == 'BSDF_PRINCIPLED'), surf)
        if surf is None:
            return
        i = surf.inputs
        if surf.type == 'EMISSION':
            m['base'] = [0, 0, 0]
            m['emissive'] = round3([c * i['Strength'].default_value for c in i['Color'].default_value[:3]], 4)
            return
        if surf.type == 'BSDF_DIFFUSE':
            m['base'] = round3(i['Color'].default_value[:3], 4)
            m['roughness'] = 1.0
            self.texture(m, i['Color'])
            return
        m['base'] = round3(i['Base Color'].default_value[:3], 4)
        m['metallic'] = float(i['Metallic'].default_value)
        m['roughness'] = float(i['Roughness'].default_value)
        m['alpha'] = float(i['Alpha'].default_value)
        if 'Transmission Weight' in i:
            m['alpha'] = min(m['alpha'], 1.0 - 0.75 * float(i['Transmission Weight'].default_value))
        if 'Emission Color' in i:
            st = float(i['Emission Strength'].default_value)
            if st > 0:
                m['emissive'] = round3([c * st for c in i['Emission Color'].default_value[:3]], 4)
        self.texture(m, i['Base Color'])
        if m['alpha'] < 0.999:
            m['blend'] = True

    def texture(self, m, sock):
        if not sock.links:
            return
        n = sock.links[0].from_node
        hops = 0
        while n is not None and n.type != 'TEX_IMAGE' and hops < 3:  # through a colour mix / ramp to the image
            nxt = [l.from_node for s in n.inputs for l in s.links if s.type in ('RGBA', 'VALUE')]
            n = nxt[0] if nxt else None
            hops += 1
        if n is None or n.type != 'TEX_IMAGE' or n.image is None:
            return
        m['tex'] = self.export_image(n.image)

    def export_image(self, img):
        if img.name_full in self.textures:
            return self.textures[img.name_full]
        rel = None
        try:
            if img.size[0] > 0:
                os.makedirs(os.path.join(self.outdir, 'tex'), exist_ok=True)
                rel = 'tex/%d-%s.png' % (len(self.textures), ''.join(c if c.isalnum() else '_' for c in img.name)[:40])
                cp = img.copy()
                cp.file_format = 'PNG'
                cp.save(filepath=os.path.join(self.outdir, rel))
                bpy.data.images.remove(cp)
        except Exception as e:
            print('image %s: %s' % (img.name, e), file=sys.stderr)
            rel = None
        self.textures[img.name_full] = rel
        return rel


# ---- geometry ----------------------------------------------------------------------------------------------------------

def read_mesh(ev, bin_, mats):
    """the triangles of an evaluated object; returns (mesh dict, the source vertex of every soup vertex) or None"""
    me = ev.to_mesh()
    try:
        if len(me.polygons) == 0:
            return None
        me.calc_loop_triangles()
        nt = len(me.loop_triangles)
        if nt == 0:
            return None
        tl = np.empty(nt * 3, np.int32)
        me.loop_triangles.foreach_get('loops', tl)
        tm = np.empty(nt, np.int32)
        me.loop_triangles.foreach_get('material_index', tm)
        nv = len(me.vertices)
        co = np.empty(nv * 3, np.float32)
        me.vertices.foreach_get('co', co)
        co = co.reshape(-1, 3)
        nl = len(me.loops)
        lv = np.empty(nl, np.int32)
        me.loops.foreach_get('vertex_index', lv)
        try:
            cn = np.empty(nl * 3, np.float32)
            me.corner_normals.foreach_get('vector', cn)
            cn = cn.reshape(-1, 3)
        except Exception:  # no corner normals: the face's own
            fn = np.empty(nt * 3, np.float32)
            me.loop_triangles.foreach_get('normal', fn)
            cn = np.zeros((nl, 3), np.float32)
            cn[tl] = np.repeat(fn.reshape(-1, 3), 3, axis=0)
        uv = None
        if me.uv_layers.active is not None:
            u = np.empty(nl * 2, np.float32)
            me.uv_layers.active.uv.foreach_get('vector', u)
            uv = u.reshape(-1, 2)
        slots = [s.material for s in ev.material_slots]
        gi = np.array([mats.get(slots[k] if k < len(slots) else None) for k in range(max(1, len(slots)))], np.int32)
        tmi = gi[np.clip(tm, 0, len(gi) - 1)]
        order = np.argsort(tmi, kind='stable')
        tl3 = tl.reshape(-1, 3)[order].reshape(-1)
        tmi = tmi[order]
        vsoup = lv[tl3]
        pos = co[vsoup]
        nrm = cn[tl3]
        ranges = []
        start = 0
        for k in range(1, nt + 1):
            if k == nt or tmi[k] != tmi[start]:
                ranges.append([int(tmi[start]), start * 3, (k - start) * 3])
                start = k
        r = {'pos': bin_.put(pos), 'nrm': bin_.put(nrm), 'uv': bin_.put(uv[tl3]) if uv is not None else None, 'ranges': ranges,
             'bbox': [pos.min(axis=0).tolist(), pos.max(axis=0).tolist()]}
        return r, vsoup, nv
    finally:
        ev.to_mesh_clear()


def deformer(o):
    """could this object's vertices change over time (a deform modifier, or animated shape keys)"""
    if o.type not in MESHLIKE:
        return False
    sk = getattr(o.data, 'shape_keys', None)
    if sk is not None and sk.animation_data is not None:
        return True
    return any(md.type in DEFORM for md in o.modifiers)


def trs_of(m):
    loc, rot, sc = m.decompose()
    return [loc.x, loc.y, loc.z, rot.x, rot.y, rot.z, rot.w, sc.x, sc.y, sc.z]


def inst_key(inst):
    pr = inst.parent.original if inst.parent else None
    return (pr.name_full if pr else '', inst.instance_object.original.name_full, tuple(inst.persistent_id))


# ---- main --------------------------------------------------------------------------------------------------------------

def put_track(bin_, e, rows, vis=None):
    """the world transform per frame (rows: N × 10), once when it never changes; visibility per frame when it does"""
    a = np.array(rows, np.float32)
    if len(a) > 1 and not np.allclose(a, a[0], atol=1e-6):
        e['track'] = bin_.put(a)
        e['frames'] = len(a)
    else:
        e['track'] = bin_.put(a[0])
        e['frames'] = 1
    if vis is not None:
        v = np.array(vis, np.float32)
        if not np.all(v == v[0]):
            e['vis'] = bin_.put(v)
        elif v[0] == 0.0:
            e['hidden'] = True


def main():
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    if not args:
        raise SystemExit('usage: blendscene.py -- <outDir> [<source label>]')
    outdir = args[0]
    os.makedirs(outdir, exist_ok=True)
    scene = bpy.context.scene
    fps = scene.render.fps / (scene.render.fps_base or 1.0)
    f0, f1 = scene.frame_start, scene.frame_end
    if f1 < f0:
        f1 = f0
    N = f1 - f0 + 1
    keep_frame = scene.frame_current
    cols = collection_state(scene)
    bin_ = Bin()
    mats = Materials(outdir)
    mats.default()
    warnings = []

    objs = [o for o in scene.objects if o.type in MESHLIKE or o.type in ('CAMERA', 'LIGHT')]
    scene.frame_set(f0)
    dg = bpy.context.evaluated_depsgraph_get()

    meshes = []
    mesh_of = {}   # share key → index in `meshes` (None: nothing to draw)
    vsoups = {}    # mesh index → (soup vertex → source vertex, source vertex count), for the ones that deform
    items = []     # (obj, entry)

    def add_mesh(key, ev, deforms):
        if key not in mesh_of:
            try:
                r = read_mesh(ev, bin_, mats)
            except Exception as ex:
                print('mesh %s: %s' % (ev.name, ex), file=sys.stderr)
                r = None
            if r is None:
                mesh_of[key] = None
            else:
                meshes.append(r[0])
                mesh_of[key] = len(meshes) - 1
                if deforms:
                    vsoups[mesh_of[key]] = (r[1], r[2])
        return mesh_of[key]

    for k, o in enumerate(objs):
        e = {'name': o.name, 'kind': {'CAMERA': 'camera', 'LIGHT': 'light'}.get(o.type, 'mesh')}
        if e['kind'] == 'mesh':
            dfm = deformer(o)
            key = o.data.name_full if (len(o.modifiers) == 0 and o.type == 'MESH') else 'obj:' + o.name_full
            mi = add_mesh(key, o.evaluated_get(dg), dfm)
            if mi is None:
                continue
            e['mesh'] = mi
            if o.parent is not None:
                e['group'] = root_name(o)
        items.append((o, e))
        if k % 50 == 0:
            progress('geometry', k, len(objs))

    # instances (collection instances, geometry nodes, particles): each one is an object of its own
    insts = {}  # key → {'e': entry, 'dyn': bool, 'trs': [...], 'vis': [...], 'hidden': bool}
    count = 0
    for inst in dg.object_instances:
        if not inst.is_instance or inst.instance_object.type not in MESHLIKE:
            continue
        count += 1
        if count > MAX_INSTANCES:
            warnings.append('More than %d instances: the rest are not shown.' % MAX_INSTANCES)
            break
        io = inst.instance_object
        orig = io.original
        pr = inst.parent.original if inst.parent else None
        key = 'inst:' + orig.name_full if len(orig.modifiers) else orig.data.name_full
        mi = add_mesh(key, io, False)
        if mi is None:
            continue
        e = {'name': orig.name if pr is None else '%s · %s' % (pr.name, orig.name), 'kind': 'mesh', 'mesh': mi}
        if pr is not None:
            e['group'] = root_name(pr)
        insts[inst_key(inst)] = {'e': e, 'dyn': bool((pr is not None and may_move(pr)) or may_move(orig)), 'trs': [trs_of(inst.matrix_world)], 'vis': [1.0],
                                 'hidden': bool((pr is not None and not renders(pr, cols)) or hidden_for_render(orig))}
    dyn_insts = [k for k, v in insts.items() if v['dyn']]

    # cameras and lights: the settings at the first frame (and per frame below when they move)
    for o, e in items:
        if e['kind'] == 'camera':
            c = o.data
            e['camera'] = {'type': 'ORTHO' if c.type == 'ORTHO' else 'PERSP', 'sensorW': c.sensor_width, 'sensorH': c.sensor_height, 'fit': c.sensor_fit,
                           'near': c.clip_start, 'far': c.clip_end, 'lens': c.lens, 'ortho': c.ortho_scale, 'shiftX': c.shift_x, 'shiftY': c.shift_y}
        elif e['kind'] == 'light':
            l = o.data
            e['light'] = {'type': l.type, 'color': round3(l.color, 4), 'energy': l.energy, 'shadow': bool(l.use_shadow),
                          'size': float(getattr(l, 'size', 0.0) or 0.0), 'sizeY': float(getattr(l, 'size_y', 0.0) or 0.0), 'shape': getattr(l, 'shape', ''),
                          'spot': float(getattr(l, 'spot_size', 0.0) or 0.0), 'blend': float(getattr(l, 'spot_blend', 0.0) or 0.0),
                          'angle': float(getattr(l, 'angle', 0.0) or 0.0), 'radius': float(getattr(l, 'shadow_soft_size', 0.0) or 0.0)}
        e['hidden'] = not renders(o, cols)

    # tracks: the world transform at every frame, for what moves; once, for the rest
    moving = [(o, e) for o, e in items if may_move(o)]
    moving_set = {id(o) for o, _ in moving}
    ch_n = {'camera': 4, 'light': 4}

    def chan(ev, kind):
        if kind == 'camera':
            c = ev.data
            return [c.lens, c.ortho_scale, c.shift_x, c.shift_y]
        l = ev.data
        return [l.energy, l.color[0], l.color[1], l.color[2]]

    still = {id(o): trs_of(o.evaluated_get(dg).matrix_world) for o, _ in items if id(o) not in moving_set}
    series = {id(o): [] for o, _ in moving}
    chseries = {id(o): [] for o, e in moving if e['kind'] in ch_n}
    visseries = {id(o): [] for o, _ in moving}
    # the objects that deform: their vertices at every frame (topology must not change)
    deforming = {}
    for o, e in items:
        if e['kind'] == 'mesh' and e['mesh'] in vsoups and deformer(o):
            nv = vsoups[e['mesh']][1]
            if nv * N > MAX_OBJ_VERTS:
                warnings.append('%s deforms, but it has too many vertices (%d) × frames (%d) to read: shown as at the first frame.' % (o.name, nv, N))
                continue
            deforming[id(o)] = {'o': o, 'e': e, 'nv': nv, 'rows': [], 'ok': True}
    budget = MAX_ALL_VERTS
    for d in list(deforming.values()):
        budget -= d['nv'] * N
        if budget < 0:
            warnings.append('Too many deforming meshes: %s and others are shown as at the first frame.' % d['o'].name)
            del deforming[id(d['o'])]
    for fi in range(N):
        scene.frame_set(f0 + fi)
        dg = bpy.context.evaluated_depsgraph_get()
        for o, e in moving:
            ev = o.evaluated_get(dg)
            series[id(o)].append(trs_of(ev.matrix_world))
            visseries[id(o)].append(1.0 if renders(ev, cols, o) else 0.0)
            if id(o) in chseries:
                chseries[id(o)].append(chan(ev, e['kind']))
        for d in deforming.values():
            if not d['ok']:
                continue
            ev = d['o'].evaluated_get(dg)
            me = ev.to_mesh()
            try:
                if len(me.vertices) != d['nv']:
                    d['ok'] = False
                    continue
                co = np.empty(d['nv'] * 3, np.float32)
                me.vertices.foreach_get('co', co)
                d['rows'].append(co)
            finally:
                ev.to_mesh_clear()
        if dyn_insts:
            cur = {}
            for inst in dg.object_instances:
                if inst.is_instance and inst.instance_object.type in MESHLIKE:
                    k = inst_key(inst)
                    if k in insts and insts[k]['dyn']:
                        cur[k] = trs_of(inst.matrix_world)
            if fi > 0:  # frame 0 was read with the instances above
                for k in dyn_insts:
                    v = insts[k]
                    if k in cur:
                        v['trs'].append(cur[k]); v['vis'].append(1.0)
                    else:
                        v['trs'].append(v['trs'][-1]); v['vis'].append(0.0)
        if fi % 20 == 0:
            progress('animation', fi, N)

    for o, e in items:
        if id(o) in moving_set:
            put_track(bin_, e, series[id(o)], visseries[id(o)])
            if id(o) in chseries:
                c = np.array(chseries[id(o)], np.float32)
                if not np.allclose(c, c[0], atol=1e-7):
                    e['ch'] = bin_.put(c)
                    e['chFrames'] = N
                elif e['kind'] == 'camera':
                    e['camera'].update(lens=float(c[0][0]), ortho=float(c[0][1]), shiftX=float(c[0][2]), shiftY=float(c[0][3]))
                else:
                    e['light'].update(energy=float(c[0][0]), color=round3(c[0][1:4], 4))
            keys = key_frames(o)
            if keys:
                e['keys'] = keys
        else:
            e['track'] = bin_.put(np.array(still[id(o)], np.float32))
            e['frames'] = 1
    for d in deforming.values():
        if not d['ok'] or len(d['rows']) != N:
            warnings.append('%s changes its shape in a way that cannot be read over time (its vertex count changes): shown as at the first frame.' % d['o'].name)
            continue
        a = np.stack(d['rows'])
        if np.allclose(a, a[0], atol=1e-6):
            continue
        m = meshes[d['e']['mesh']]
        vsoup = vsoups[d['e']['mesh']][0]
        m['anim'] = {'frames': N, 'nv': d['nv'], 'vidx': bin_.put(vsoup), 'pos': bin_.put(a)}
        v3 = a.reshape(-1, 3)
        m['bbox'] = [v3.min(axis=0).tolist(), v3.max(axis=0).tolist()]
    for v in insts.values():
        put_track(bin_, v['e'], v['trs'], v['vis'])
        if v['hidden']:
            v['e']['hidden'] = True
        items.append((None, v['e']))

    # world
    world = {'color': [0.05, 0.05, 0.05], 'strength': 1.0}
    w = scene.world
    if w is not None and w.node_tree:
        bg = next((n for n in w.node_tree.nodes if n.type == 'BACKGROUND'), None)
        if bg is not None:
            world = {'color': round3(bg.inputs[0].default_value[:3], 4), 'strength': float(bg.inputs[1].default_value)}
        else:
            world = {'color': round3(w.color, 4), 'strength': 1.0}
    elif w is not None:
        world = {'color': round3(w.color, 4), 'strength': 1.0}

    names = {o.name: i for i, (o, _) in enumerate(items) if o is not None}
    markers = [{'name': m.name, 'frame': m.frame, 'camera': names.get(m.camera.name) if m.camera else None} for m in scene.timeline_markers]
    cam = scene.camera
    vs = scene.view_settings
    meta = {
        'format': 'phantasma-blender-scene', 'version': VERSION, 'blender': bpy.app.version_string,
        'source': args[1] if len(args) > 1 else os.path.basename(bpy.data.filepath),
        'scene': {'name': scene.name, 'fps': fps, 'frameStart': f0, 'frameEnd': f1, 'frameCurrent': keep_frame,
                  'width': int(scene.render.resolution_x * scene.render.resolution_percentage / 100), 'height': int(scene.render.resolution_y * scene.render.resolution_percentage / 100),
                  'camera': names.get(cam.name) if cam else None, 'exposure': float(vs.exposure), 'view': vs.view_transform, 'look': vs.look, 'engine': scene.render.engine},
        'world': world, 'materials': mats.list, 'meshes': meshes, 'objects': [e for _, e in items], 'markers': markers, 'bin': 'scene.bin',
        'floats': bin_.n, 'warnings': warnings,
    }
    bin_.write(os.path.join(outdir, 'scene.bin'))
    with open(os.path.join(outdir, 'scene.json'), 'w') as f:
        json.dump(meta, f, separators=(',', ':'))
    for wmsg in warnings:
        print('warning: ' + wmsg, file=sys.stderr)
    progress('done', 1, 1)


main()
