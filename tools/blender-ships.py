# КОРАБЛИ В BLENDER — рисунок по палубам и модулям сборки (2027-01-02). Схема — SpaceshipGenerator (MIT, a1studmuffin):
# столбец палуб = отрезок корпуса, модули палубы = навесные детали. Только рисунок: расчёты игры не трогает.
# Палуба — контейнер в раме (панели второго цвета), шаг палуб вдоль корпуса PITCH, между палубами — переходы без функции;
# нос — тупой ступенчатый; орудия и двигатели бортовых палуб — на крыльях (двигатель — гондола на конце); корма — X-крылья по краям.
# СИММЕТРИЯ: случайность палубы — от зерна (столбец, расстояние до оси), у зеркальных палуб форма одна.
# Запуск: node tools/blender-ships.js <папка> [имена сборок…]  → <папка>/ships.json
#         blender -b -P tools/blender-ships.py -- <папка>/ships.json <папка> [PITCH=1.8]
#         на выходе NN.png (3/4), NN_top.png (сверху), NN_nose.png (нос), NN.glb
import bpy, bmesh, json, sys, math, random, os
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
ships = json.load(open(args[0], encoding='utf-8'))
out = os.path.abspath(args[1])
PITCH = float(args[2]) if len(args) > 2 else 1.8
os.makedirs(out, exist_ok=True)

def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def mat(name, col, emit=0.0, metal=0.6, rough=0.45):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*col, 1)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    if emit:
        b.inputs['Emission Color'].default_value = (*col, 1)
        b.inputs['Emission Strength'].default_value = emit
    return m

def obj_from_bm(bm, name, m, m2=None):
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(o)
    o.data.materials.append(m)
    if m2: o.data.materials.append(m2)
    return o

PANEL = [None]
NOSE = [None]

def panelize(bm, rng, min_area=0.03, rim=(0.05, 0.08), sink=(0.02, 0.035)):
    """КОНТЕЙНЕР В РАМЕ: каждая крупная грань — обод рамы (материал 0) и утопленная панель (материал 1),
    на панели — вторая, чуть выпуклая плита: шов-разделка по кругу."""
    fs = [f for f in bm.faces if f.calc_area() > min_area]
    bmesh.ops.inset_individual(bm, faces=fs, thickness=rng.uniform(*rim), depth=-rng.uniform(*sink), use_even_offset=True)
    for f in fs: f.material_index = 1
    big = [f for f in fs if f.calc_area() > min_area * 2.5]
    if big:
        bmesh.ops.inset_individual(bm, faces=big, thickness=0.025, depth=0.012, use_even_offset=True)

def box(c, s, m, name='box', bevel=0.0):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts: v.co = Vector((v.co.x * s[0], v.co.y * s[1], v.co.z * s[2])) + Vector(c)
    o = obj_from_bm(bm, name, m)
    if bevel:
        md = o.modifiers.new('b', 'BEVEL'); md.width = bevel; md.segments = 2
    return o

def cyl(c, r, h, m, axis='Z', n=16, r2=None, name='cyl'):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=n, radius1=r, radius2=r if r2 is None else r2, depth=h)
    o = obj_from_bm(bm, name, m); o.location = c
    if axis == 'X': o.rotation_euler = (0, math.pi / 2, 0)
    if axis == '-X': o.rotation_euler = (0, -math.pi / 2, 0)
    if axis == 'Y': o.rotation_euler = (math.pi / 2, 0, 0)
    return o

def sphere(c, r, m):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=c, segments=16, ring_count=8)
    o = bpy.context.object; o.data.materials.append(m); return o

def torus(c, R, r, m, axis='Z'):
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, location=c, major_segments=24, minor_segments=6)
    o = bpy.context.object; o.data.materials.append(m)
    if axis == 'X': o.rotation_euler = (0, math.pi / 2, 0)
    return o

from mathutils import Matrix

def face_of(bm, fn):
    fs = [f for f in bm.faces if fn(f.normal)]
    return max(fs, key=lambda f: f.calc_area()) if fs else None

def extrude(bm, face, d, sc=(1, 1, 1), shift=(0, 0, 0)):
    """Выдавить грань на d вдоль нормали, сжать вокруг центра и сдвинуть — как extrude генератора."""
    n = face.normal.copy()
    r = bmesh.ops.extrude_face_region(bm, geom=[face])
    vs = [e for e in r['geom'] if isinstance(e, bmesh.types.BMVert)]
    nf = [e for e in r['geom'] if isinstance(e, bmesh.types.BMFace)][0]
    bmesh.ops.delete(bm, geom=[face], context='FACES')
    c = sum((v.co for v in vs), Vector()) / len(vs)
    bmesh.ops.scale(bm, vec=sc, verts=vs, space=Matrix.Translation(-c))
    bmesh.ops.translate(bm, vec=n * d + Vector(shift), verts=vs)
    return nf

def hull_cell(x, y, h, w, front, back, m, rng, outer):
    """Палуба: брусок с разной формой — скос бортов, надстройка, киль, бронеплиты; торцы — скос или срез.
    front/back: 'end' (ряд кончается, скос) | None; outer: -1/+1/0/2 — у каких бортов нет соседа.
    Возвращает подъём верха (надстройка), чтобы модули встали на неё."""
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts: v.co = Vector((v.co.x * 0.96, v.co.y * w, v.co.z * h))
    # скос бортов: верх и низ уже середины — корпус не кирпич
    t = face_of(bm, lambda n: n.z > 0.9); bmesh.ops.scale(bm, vec=(rng.uniform(0.85, 1), rng.uniform(0.7, 0.95), 1), verts=t.verts, space=Matrix.Translation(-t.calc_center_median()))
    b = face_of(bm, lambda n: n.z < -0.9); bmesh.ops.scale(bm, vec=(rng.uniform(0.8, 1), rng.uniform(0.6, 0.9), 1), verts=b.verts, space=Matrix.Translation(-b.calc_center_median()))
    if front == 'end':
        f = face_of(bm, lambda n: n.x > 0.9); extrude(bm, f, rng.uniform(0.15, 0.35), (1, 0.7, 0.6), (0, 0, -h * 0.1))
    if back == 'end':
        f = face_of(bm, lambda n: n.x < -0.9); extrude(bm, f, rng.uniform(0.1, 0.25), (1, 0.8, 0.7))
    raise_ = 0
    top = face_of(bm, lambda n: n.z > 0.9)
    bmesh.ops.inset_region(bm, faces=[top], thickness=rng.uniform(0.06, 0.18), depth=0)
    if rng.random() < 0.5:                                    # надстройка: ступень вверх
        raise_ = rng.uniform(0.08, 0.22)
        top = extrude(bm, top, raise_, (rng.uniform(0.6, 0.95), rng.uniform(0.6, 0.9), 1))
        if rng.random() < 0.4:                                # вторая ступень — рубка
            bmesh.ops.inset_region(bm, faces=[top], thickness=0.08, depth=0)
            d2 = rng.uniform(0.05, 0.12); extrude(bm, top, d2, (0.6, 0.7, 1)); raise_ += d2
    else:
        bmesh.ops.inset_region(bm, faces=[top], thickness=0.0, depth=-0.03)
    bot = face_of(bm, lambda n: n.z < -0.9)
    if rng.random() < 0.55:                                   # киль или подбрюшный блок
        bmesh.ops.inset_region(bm, faces=[bot], thickness=rng.uniform(0.08, 0.2), depth=0)
        extrude(bm, bot, rng.uniform(0.06, 0.2), (rng.uniform(0.7, 1), rng.uniform(0.4, 0.9), 1))
    plate = rng.random() < 0.6                                 # бронеплита на внешнем борту — одна мерка на оба борта
    pt, pd, px_, pz = rng.uniform(0.05, 0.12), rng.uniform(0.03, 0.08), rng.uniform(0.8, 1), rng.uniform(0.6, 0.9)
    for sgn in (-1, 1):
        if plate and outer in (sgn, 2):
            s = face_of(bm, lambda n, sgn=sgn: n.y * sgn > 0.9)
            if s:
                bmesh.ops.inset_region(bm, faces=[s], thickness=pt, depth=0)
                extrude(bm, s, pd, (px_, 1, pz))
    panelize(bm, rng)
    for v in bm.verts: v.co += Vector((x, y, 0))
    o = obj_from_bm(bm, 'deck', m, PANEL[0])
    md = o.modifiers.new('b', 'BEVEL'); md.width = rng.uniform(0.02, 0.035); md.segments = 3; md.limit_method = 'ANGLE'
    return raise_

def greebles(cx_, cy_, cz, axis, sgn, size, n, rng, M, ms=1, pair=False):
    """Мелкие блоки на грани (как add_grid_to_face генератора): axis — нормаль грани ('y' или 'z').
    ms — зеркало по борту (у палубы левого борта поперечные сдвиги с обратным знаком), pair — ставить парами ±y (палуба на оси)."""
    for _ in range(n):
        a = rng.uniform(-size[0] / 2, size[0] / 2); b = rng.uniform(-size[1] / 2, size[1] / 2)
        sx, sy, d = rng.uniform(0.04, 0.16), rng.uniform(0.04, 0.12), rng.uniform(0.015, 0.05)
        mm = M['dark'] if rng.random() < 0.6 else M['hull']
        if axis == 'y': box((cx_ + a, cy_ + sgn * d / 2, cz + b), (sx, d, sy), mm)
        else:
            for bb in ((b, -b) if pair else (b * ms,)): box((cx_ + a, cy_ + bb, cz + sgn * d / 2), (sx, sy, d), mm)

PROFILE_BOX = [(0.5, 0.3), (0.42, 0.5), (-0.5, 0.45), (-0.5, -0.45), (0.42, -0.5), (0.5, -0.3)]   # балка: тупая кромка
PROFILE = [(0.5, 0), (0.2, 0.5), (-0.3, 0.32), (-0.5, 0), (-0.3, -0.32), (0.2, -0.5)]   # сечение крыла: хорда × толщина

def nacelle(x, y, z, L, R, M):
    """Мотогондола на конце крыла: корпус-цилиндр с поясами, воздухозаборник спереди, сопло со свечением сзади."""
    cyl((x, y, z), R, L, M['hull'], 'X', n=14)
    cyl((x + L / 2 + 0.05, y, z), R * 1.08, 0.1, M['dark'], 'X', n=14, r2=R * 0.9)          # кольцо заборника
    cyl((x + L / 2 + 0.11, y, z), R * 0.7, 0.02, M['dark'], 'X', n=14)
    for j in (-0.25, 0.05, 0.3): cyl((x + L * j, y, z), R * 1.05, 0.05, M['dark'], 'X', n=14)  # пояса
    cyl((x - L / 2 - 0.1, y, z), R * 0.85, 0.2, M['dark'], 'X', n=14, r2=R * 1.05)           # сопло
    cyl((x - L / 2 - 0.2, y, z), R * 0.8, 0.02, M['burn'], 'X', n=14)
    box((x, y, z + R * 0.95), (L * 0.5, R * 0.6, 0.06), M['panel'], bevel=0.015)              # гребень-панель сверху

def wing_spec(rng, span, c0, c1, sweep, vert, up=1):
    """Форма крыла один раз на пару бортов: панели (длина, излом в градусах, стреловидность, сужение хорды) и законцовка.
    Горизонтальное — излом корня небольшой, дальше «чайка» или обратная; киль — около 90° с развалом."""
    n = rng.choice([1, 2, 2, 3]) if not vert else rng.choice([1, 2])
    cuts = sorted(rng.uniform(0.25, 0.75) for _ in range(n - 1)); sh = [b - a for a, b in zip([0] + cuts, cuts + [1])]
    k_all = c1 / c0; panels = []
    for i, f in enumerate(sh):
        if vert: d = up * (90 + rng.uniform(-25, 25))
        else: d = rng.uniform(-12, 8) if i == 0 else rng.choice([rng.uniform(15, 40), rng.uniform(-35, -12), rng.uniform(-8, 8)])
        panels.append((span * f, d, sweep * f * rng.uniform(0.6, 1.4), k_all ** f * rng.uniform(0.88, 1.08)))
    end = rng.choice(['none', 'pod']) if vert else rng.choice(['up', 'down', 'both', 'pod', 'none', 'up'])
    return {'panels': panels, 'c0': c0, 'end': end, 'endh': rng.uniform(0.2, 0.45), 'rail': rng.random() < 0.5}

def loft_wing(xr, yr, zr, sy, spec, th, M, tip_light=True):
    """Крыло из панелей: сечения PROFILE по ломаной в плоскости поперёк корпуса, между панелями — тёмный шов.
    sy — борт (±1). Возвращает {'tip', 'at(f)'} — точку на верхней поверхности по доле размаха (под орудия)."""
    bm = bmesh.new(); rings, dark = [], []
    C = Vector((xr, yr, zr)); ch = spec['c0']; t = th
    pts = [(C.copy(), Vector((0, 0, 1)), t)]; total = sum(p[0] for p in spec['panels'])
    def ring(c, tv, ch, t):
        rings.append([bm.verts.new(c + Vector((a * ch, 0, 0)) + tv * (b * t)) for a, b in (PROFILE_BOX if spec.get('box') else PROFILE)])
    prev_tv = None
    for i, (L, d, sw, k) in enumerate(spec['panels']):
        r = math.radians(d); dv = Vector((0, sy * math.cos(r), math.sin(r)))
        tv = Vector((0, -dv.z, dv.y))                                     # толщина — поперёк панели
        if tv.z < -1e-6 or (abs(tv.z) < 1e-6 and tv.y * sy < 0): tv = -tv  # «верх» панели — вверх, у киля — наружу
        jt = (tv if prev_tv is None else (tv + prev_tv).normalized())
        ring(C, jt, ch, t)
        if prev_tv is not None:                                           # шов: короткий тёмный отрезок
            dark.append(len(rings) - 1)
            C = C + dv * 0.03; ring(C, tv, ch, t * 1.05)
        C = C + dv * L + Vector((-sw, 0, 0)); ch *= k; t *= 0.8
        pts.append((C.copy(), tv, t)); prev_tv = tv
    ring(C, prev_tv, ch, t)
    for i in range(len(rings) - 1):
        a, b = rings[i], rings[i + 1]
        for j in range(6):
            f = bm.faces.new([a[j], a[(j + 1) % 6], b[(j + 1) % 6], b[j]]); f.material_index = 1 if i in dark else 0
    bm.faces.new(rings[0][::-1]); bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new('wing'); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new('wing', me); bpy.context.collection.objects.link(o)
    o.data.materials.append(M['hull']); o.data.materials.append(M['dark'])
    md = o.modifiers.new('b', 'BEVEL'); md.width = 0.008; md.limit_method = 'ANGLE'
    tip = C
    # законцовка: шайбы вверх/вниз, подвесной контейнер или рельс по передней кромке
    e = spec['end']
    for up in ((1,) if e == 'up' else (-1,) if e == 'down' else (1, -1) if e == 'both' else ()):
        ws = {'panels': [(spec['endh'] * (1 if up > 0 else 0.6), up * 88, ch * 0.4, 0.6)], 'c0': ch * 1.15, 'end': 'none', 'rail': False}
        loft_wing(tip.x - ch * 0.05, tip.y, tip.z, sy, ws, t * 0.8, M, False)
    if e == 'nacelle': nacelle(tip.x + ch * 0.1, tip.y, tip.z, max(ch * 1.6, 0.9), max(0.16, t * 1.1), M)
    if e == 'pod':
        cyl((tip.x, tip.y, tip.z), 0.06, ch * 1.6, M['dark'], 'X', n=10)
        cyl((tip.x + ch * 0.85, tip.y, tip.z), 0.06, 0.12, M['hull'], 'X', n=10, r2=0.01)
    if spec.get('rail'):                                                  # тёмная полоса по корню — стык с корпусом
        box((xr, yr + sy * 0.02, zr), (spec['c0'] * 0.9, 0.05, th * 1.3), M['dark'])
    if tip_light: sphere((tip.x + ch * 0.3, tip.y, tip.z), 0.03, M['red'] if sy < 0 else M['lights'])
    def at(f):
        s_ = f * total; acc = 0
        for (c0_, _, _), (c1_, tv, tt) in zip(pts, pts[1:]):
            L = (c1_ - c0_).length
            if acc + L >= s_ - 1e-9:
                u = (s_ - acc) / L if L else 0; p = c0_.lerp(c1_, u); return p + tv * tt * 0.5
            acc += L
        return pts[-1][0]
    return {'tip': tip, 'at': at}

def wing(xr, yr, zr, span, c0, c1, sweep, th, vert, s, M, tip_light=True, spec=None):
    """Обёртка: без spec — одна панель (прежняя трапеция); киль — излом 90° × s, борт +1."""
    if spec is None:
        spec = {'panels': [(span, (90 * s) if vert else 0, sweep, c1 / c0)], 'c0': c0, 'end': 'none', 'rail': False}
    return loft_wing(xr, yr, zr, 1 if vert else s, spec, th, M, tip_light)

def draw_gun(k, px, py, top, M):
    """Орудие на подставке: кинетика — двуствольная турель, луч — купол со стволом, ракеты — пусковая коробка."""
    cyl((px, py, top + 0.05), 0.15, 0.1, M['dark'])
    box((px, py, top + 0.14), (0.22, 0.2, 0.1), M['hull'], bevel=0.02)
    if k == 'gun_kinetic':
        for dy in (-0.05, 0.05): cyl((px + 0.2, py + dy, top + 0.15), 0.025, 0.3, M['dark'], 'X')
    elif k == 'gun_energy':
        sphere((px, py, top + 0.18), 0.09, M['dark']); cyl((px + 0.22, py, top + 0.18), 0.035, 0.3, M['red'], 'X')
    else:
        box((px, py, top + 0.22), (0.24, 0.22, 0.12), M['dark'])
        for j in range(4): cyl((px + 0.125, py - 0.06 + 0.04 * j, top + 0.22), 0.015, 0.01, M['red'], 'X')

def nblock(cx_, cy_, cz, L, W, H, rng, M, fy=0.85, fz=0.85, drop=0.0):
    """Блок носа: брусок, передний торец сжат (fy, fz) и опущен на drop — фаска; рама с панелями, скруглённые рёбра."""
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts: v.co = Vector((v.co.x * L, v.co.y * W, v.co.z * H))
    f = face_of(bm, lambda n: n.x > 0.9)
    bmesh.ops.scale(bm, vec=(1, fy, fz), verts=f.verts, space=Matrix.Translation(-f.calc_center_median()))
    bmesh.ops.translate(bm, vec=Vector((0, 0, -drop)), verts=f.verts)
    panelize(bm, rng, 0.015, (0.03, 0.05), (0.012, 0.025))
    for v in bm.verts: v.co += Vector((cx_, cy_, cz))
    o = obj_from_bm(bm, 'nose', M['hull'], M['panel'])
    md = o.modifiers.new('b', 'BEVEL'); md.width = 0.018; md.segments = 3; md.limit_method = 'ANGLE'
    return cx_ + L / 2

def front_greebles(xf, cy_, cz, W, H, n, seed, M, pair=False, ms=1):
    """Густая мелочь на переднем торце (нормаль +X): коробки, трубы, решётки. seed — общий у зеркальных блоков."""
    r = random.Random(seed)
    for _ in range(n):
        a = r.uniform(-W / 2 * 0.8, W / 2 * 0.8); b = r.uniform(-H / 2 * 0.8, H / 2 * 0.8)
        d = r.uniform(0.015, 0.06); sy_, sz = r.uniform(0.03, 0.12), r.uniform(0.03, 0.14)
        kind = r.random(); mm = M['dark'] if r.random() < 0.6 else M['hull']
        for aa in ((a, -a) if pair else (a * ms,)):
            if kind < 0.7: box((xf + d / 2, cy_ + aa, cz + b), (d, sy_, sz), mm)
            elif kind < 0.85: cyl((xf + 0.02, cy_ + aa, cz + b * 0.5), 0.015, H * r.uniform(0.2, 0.4), M['dark'], 'Z', n=8)   # короткая труба
            else: box((xf + 0.01, cy_ + aa, cz + b), (0.02, W * 0.35, 0.02), M['hull'])          # поперечная планка

def nose_assembly(x0, y0, width, h, rng, M):
    """ТУПОЙ СТУПЕНЧАТЫЙ НОС: центральный высокий блок выдвинут вперёд, перед ним вертикальный таран-лезвие и подбородок,
    по бортам — каскад блоков ниже и короче, торцы в густой мелочи, сверху гребень. Всё парами — симметрия."""
    tiers = rng.randint(2, 3)
    W0 = width * rng.uniform(0.34, 0.5); H0 = h * rng.uniform(0.9, 1.15); L0 = rng.uniform(0.75, 1.15)
    z0 = rng.uniform(-0.05, 0.05)
    # центр — стопка плит: нижняя выдвинута дальше всех, верхние отступают назад и сужаются
    layers = rng.randint(2, 3); hs = [rng.uniform(0.8, 1.2) for _ in range(layers)]; hs = [H0 * v / sum(hs) for v in hs]
    zb = z0 - H0 / 2; tip = x0
    for i, Hl in enumerate(hs):
        Ll = L0 * (1 - 0.22 * i) * rng.uniform(0.92, 1.0); Wl = W0 * (1 - 0.12 * i)
        xf = nblock(x0 + Ll / 2, y0, zb + Hl / 2, Ll, Wl, Hl * 1.02, rng, M, rng.uniform(0.85, 0.97), rng.uniform(0.7, 0.9), Hl * 0.06)
        front_greebles(xf, y0, zb + Hl / 2, Wl * 0.85, Hl * 0.75, rng.randint(5, 10), rng.random(), M, pair=True)
        box((xf - 0.03, y0, zb + Hl + 0.005), (0.06, Wl * 0.9, 0.02), M['dark'])              # тёмный уступ-кромка
        tip = max(tip, xf); zb += Hl
    # смотровая щель рубки — поперёк верхней плиты
    box((x0 + L0 * (1 - 0.22 * (layers - 1)) - 0.1, y0, z0 + H0 / 2 - hs[-1] * 0.4), (0.04, W0 * 0.6, hs[-1] * 0.25), M['lights'])
    # таран-лезвие по оси и подбородок под ним
    bl = rng.uniform(0.25, 0.45); bh = H0 * rng.uniform(0.6, 0.95)
    nblock(tip + bl / 2 - 0.02, y0, z0 - H0 * 0.05, bl, rng.uniform(0.06, 0.1), bh, rng, M, 0.6, 0.55, bh * 0.15)
    if rng.random() < 0.7:
        cl = rng.uniform(0.2, 0.35)
        nblock(tip + cl / 2 - 0.05, y0, z0 - H0 * 0.42, cl, W0 * 0.6, H0 * 0.18, rng, M, 0.8, 0.6)
    tipx = tip + bl
    # каскад бортовых блоков: каждый дальше от оси, ниже и короче; одна мерка на оба борта
    yoff = W0 / 2; Wt = (width - W0) / 2 / (tiers - 1)
    for t in range(1, tiers):
        Lt = L0 * rng.uniform(0.55, 0.8) ** t; Ht = H0 * rng.uniform(0.6, 0.85) ** t
        zt = z0 - (H0 - Ht) * rng.uniform(0.1, 0.4); Wk = Wt * rng.uniform(0.85, 1.0)
        fy, fz = rng.uniform(0.75, 0.95), rng.uniform(0.7, 0.9); gs = rng.random(); gn = rng.randint(7, 13)
        pipes = rng.random() < 0.6; pod = rng.random() < 0.4
        for s in (-1, 1):
            yc = y0 + s * (yoff + Wk / 2)
            xf = nblock(x0 + Lt / 2, yc, zt, Lt, Wk, Ht, random.Random(gs), M, fy, fz, Ht * 0.04)
            front_greebles(xf, yc, zt, Wk, Ht, gn, gs, M, ms=s)
            if pipes:                                                      # трубы вдоль торца у стыка с центром
                for j in (0, 1): cyl((xf + 0.02, y0 + s * (yoff + 0.04 + 0.05 * j), zt), 0.02, Ht * 0.4, M["dark"], "Z", n=8)
            if pod:                                                        # подвесной сенсорный блок на борту
                box((x0 + Lt * 0.4, yc + s * (Wk / 2 + 0.05), zt - Ht * 0.2), (Lt * 0.5, 0.1, Ht * 0.35), M['dark'], bevel=0.015)
        yoff += Wk
    # гребень по верху центрального блока с мелочью
    if rng.random() < 0.8:
        rl = L0 * rng.uniform(0.5, 0.8)
        nblock(x0 + rl / 2, y0, z0 + H0 / 2 + 0.05, rl, W0 * 0.35, 0.1, rng, M, 0.7, 0.6)
        greebles(x0 + rl / 2, y0, z0 + H0 / 2 + 0.1, 'z', 1, (rl * 0.8, W0 * 0.3), rng.randint(2, 4), rng, M, 1, True)
    return tipx

def build(ship, seed):
    rng = srng = random.Random(seed)
    # ДВА ЦВЕТА, как у контейнера в раме: рама (hull), панели (panel), тёмные узлы (dark)
    palette = [((0.28, 0.40, 0.40), (0.55, 0.20, 0.08), (0.12, 0.16, 0.17)),   # бирюзовая рама, ржаво-оранжевые панели
               ((0.50, 0.52, 0.55), (0.18, 0.28, 0.45), (0.15, 0.16, 0.18)),   # серая рама, синие панели
               ((0.60, 0.55, 0.42), (0.30, 0.36, 0.22), (0.18, 0.17, 0.14))][seed % 3]   # песочная рама, оливковые панели
    M = {'hull': mat('hull', palette[0], metal=0.7, rough=0.35), 'panel': mat('panel', palette[1], metal=0.3, rough=0.55), 'dark': mat('dark', palette[2], metal=0.8),
         'lights': mat('lights', (0.6, 0.85, 1.0), emit=6), 'burn': mat('burn', (1.0, 0.5, 0.15), emit=12),
         'red': mat('red', (0.9, 0.15, 0.1), emit=4), 'gold': mat('gold', (0.8, 0.6, 0.2), metal=1, rough=0.3)}
    PANEL[0] = M['panel']
    decks = ship['decks']
    cs = [d[1] for d in decks]; rs = [d[0] for d in decks]
    cx = (min(cs) + max(cs)) / 2; cy = (min(rs) + max(rs)) / 2
    # высота отрезка — по столбцу (как hull segment генератора): к носу и корме ниже
    # ВЫСОТА: часть столбцов — высокие (1,1…1,6), чтобы корабль не был плоским; по рядам — горб к оси
    colh = {c: (rng.uniform(1.1, 1.6) if rng.random() < 0.35 else rng.uniform(0.5, 0.85)) for c in sorted(set(cs))}
    dists = sorted({round(abs(r - cy), 2) for r in rs})
    rowk = {d: (rng.uniform(1.0, 1.35) if i == 0 else rng.uniform(0.7, 1.0)) for i, d in enumerate(dists)}
    maxc, minc = max(cs), min(cs)
    filled = {(d[0], d[1]) for d in decks}
    any_gw = [False]
    # ВЫТЯЖКА: шаг палуб вдоль корпуса P > 1, промежуток — переходный отсек без функции
    P = PITCH
    conn = {c: (rng.choice(['rib', 'tube', 'box']), rng.uniform(0.5, 0.75)) for c in set(cs)}
    for r, c, mods in decks:
        if (r, c + 1) not in filled: continue
        kind, wk = conn[c]
        x0 = (c - cx) * P + 0.48; x1 = (c + 1 - cx) * P - 0.48; L = x1 - x0; xm = (x0 + x1) / 2
        y = r - cy; h = min(colh[c], colh[c + 1]) * 0.75
        if kind == 'tube':
            o = cyl((xm, y, 0), h * 0.55, L, M['hull'], 'X', n=8)
            for j in range(1, int(L / 0.35) + 1):
                cyl((x0 + j * L / (int(L / 0.35) + 1), y, 0), h * 0.6, 0.05, M['dark'], 'X', n=8)
        else:
            box((xm, y, 0), (L + 0.02, wk, h), M['hull'], bevel=0.03)
            if kind == 'rib':
                n = max(2, int(L / 0.25))
                for j in range(n):
                    box((x0 + (j + 0.5) * L / n, y, 0), (0.06, wk + 0.06, h + 0.06), M['dark'])
            else:
                box((xm, y, h / 2 + 0.02), (L * 0.8, wk * 0.35, 0.04), M['dark'])
        # соседние ряды одного промежутка — сшить поперёк, чтобы корпус не рассыпался на трубы
        if (r + 1, c) in filled and (r + 1, c + 1) in filled:
            box((xm, y + 0.5, 0), (L * 0.6, 1 - wk + 0.1, h * 0.5), M['dark'])
        # трубы вдоль перехода — декор
        if random.Random("%d:%d:%s:p" % (seed, c, round(abs(r - cy), 2))).random() < 0.6:
            for s in (-1, 1): cyl((xm, y + s * (wk / 2 + 0.03), h * 0.2), 0.025, L + 0.2, M['dark'], 'X', n=6)
    for r, c, mods in decks:
        x, y = (c - cx) * P, r - cy
        # торцы по своему ряду: у передней палубы корабля — носовая сборка, у прочих концов ряда — скос
        nose = c == maxc
        front = None if nose or (r, c + 1) in filled else 'end'
        tail = (r, c - 1) not in filled
        back = 'end' if tail and c != minc else None
        outer = (1 if (r + 1, c) not in filled else 0) + (-1 if (r - 1, c) not in filled else 0)
        if (r + 1, c) not in filled and (r - 1, c) not in filled: outer = 2
        # СИММЕТРИЯ: форма палубы — от зерна (столбец, расстояние до оси); у зеркальных палуб она одна
        dist = round(abs(r - cy), 2); ms = 1 if r - cy > 0 else -1; axial = dist < 0.01
        key = '%d:%d:%s' % (seed, c, dist); rng = random.Random(key)
        h = colh[c] * rowk[dist]; w = rng.uniform(0.86, 0.98)
        lift = hull_cell(x, y, h, w, front, back, M['hull'], rng, outer)
        top = h / 2 + lift; side = ms if not axial else 1
        # декор без функции: блоки на внешних бортах и днище (каждому борту — то же зерно)
        for s in (-1, 1):
            if outer in (s, 2): greebles(x, y + s * w / 2, 0, 'y', s, (0.7, h * 0.6), 4, random.Random(key + 's'), M)
        # детали контейнера: зажимы поперёк рамы на бортах, щели вентиляции, ручки сверху (зерно борта — общее)
        cr = random.Random(key + 'c'); clamp = cr.random() < 0.7; ca = cr.uniform(0.18, 0.32); vent = cr.random() < 0.5
        for s in (-1, 1):
            if outer in (s, 2):
                if clamp:
                    for a in (-ca, ca): box((x + a, y + s * (w / 2 + 0.015), 0), (0.07, 0.05, h * 1.04), M['hull'], bevel=0.015)
                if vent:
                    for j in range(3): box((x - 0.08 + 0.08 * j, y + s * (w / 2 + 0.005), -h * 0.15), (0.03, 0.02, h * 0.3), M['dark'])
        if cr.random() < 0.6 and not axial or cr.random() < 0.6:
            for a in (-0.18, 0.18): box((x + a, y, top + 0.03), (0.05, w * 0.35, 0.03), M['hull'], bevel=0.01)
        if rng.random() < 0.7: greebles(x, y, -h / 2, 'z', -1, (0.7, w * 0.6), rng.randint(2, 5), rng, M, ms, axial)
        if not mods or rng.random() < 0.4: greebles(x, y, top, 'z', 1, (0.5, w * 0.4), rng.randint(1, 4), rng, M, ms, axial)
        # КРЫЛО С ОРУДИЯМИ: растёт от внешнего борта палубы, у которой (или у зеркальной) есть орудия;
        # орудия палубы переезжают на крыло. Форма крыла — от зерна палубы: у зеркальной то же крыло.
        guns = [k for k in mods if k.startswith('gun_')]
        mirror = next((d[2] for d in decks if d[1] == c and abs(d[0] - (2 * cy - r)) < 0.01), [])
        wsides = [s for s in (-1, 1) if outer in (s, 2) and (axial or s == ms)]
        gunwing = bool(wsides) and (bool(guns) or any(k.startswith('gun_') for k in mirror))
        engwing = bool(wsides) and ('engine' in mods or 'engine' in mirror)   # и на корме: двигатели уходят в гондолы крыльев
        if gunwing or engwing:
            any_gw[0] = True
            wr = random.Random(key + 'w')
            # корень — в две палубы, если за палубой в том же ряду есть ещё одна (крыло ложится и на переход)
            two = (r, c - 1) in filled and wr.random() < 0.75
            c0 = (P + 0.9) * wr.uniform(0.85, 1.0) if two else wr.uniform(0.7, 0.95)
            xr = x - P / 2 if two else x + 0.05
            span_ = wr.uniform(0.9, 1.5) * (1.2 if two else 1); c1 = c0 * wr.uniform(0.25, 0.45)
            sweep = c0 * wr.uniform(0.3, 0.7); zr = wr.uniform(-0.12, 0.05)
            spec = wing_spec(wr, span_, c0, c1, sweep, False)
            spec['box'] = True                                    # толстая балка с тупой кромкой (как у Pack06)
            if engwing:                                           # двигатель — гондола на конце крыла, крыло с наклоном вниз
                spec['panels'][0] = (spec['panels'][0][0], wr.uniform(-28, -8), spec['panels'][0][2] * 0.4, spec['panels'][0][3])
                spec['end'] = 'nacelle'; c1 = c0 * 0.7
            elif spec['end'] == 'none': spec['end'] = 'up'
            fr_ = [0.5, 0.85, 0.3, 0.7, 1.0]
            for si, s in enumerate(wsides):
                W = wing(xr, y + s * w / 2, zr, span_, c0, c1, sweep, wr.uniform(0.16, 0.24), False, s, M, spec=spec)
                my = guns[si::len(wsides)]                        # палуба на оси делит орудия между крыльями
                for j, k in enumerate(my):
                    p = W['at'](fr_[j % len(fr_)] * 0.9)
                    draw_gun(k, p.x, p.y, p.z, M)
        slots = [(-0.25, -0.25), (0.25, -0.25), (-0.25, 0.25), (0.25, 0.25), (0, 0), (0, 0.3)]; eng_done = False
        for i, k in enumerate(mods):
            sx, sy = slots[i % len(slots)]; px, py = x + sx, y + sy * ms
            if k == 'engine':
                if engwing: continue                              # двигатель этой палубы — в гондоле её крыла
                if tail:
                    for dy in (-0.22, 0.22):
                        cyl((x - 0.62, y + dy, 0), 0.17, 0.3, M['dark'], 'X', r2=0.22)
                        cyl((x - 0.78, y + dy, 0), 0.15, 0.02, M['burn'], 'X')
                elif engwing: continue                            # двигатель этой палубы — в гондоле её крыла
                elif not eng_done:                                # палуба внутри корпуса: гондолы сверху и снизу на пилонах
                    eng_done = True; ne = mods.count('engine'); R = 0.13 + 0.03 * min(ne, 3)
                    for sz, zz in ((1, top), (-1, -h / 2)):
                        box((x, y, zz + sz * 0.06), (0.35, 0.12, 0.12), M['dark'], bevel=0.01)   # пилон
                        nacelle(x, y, zz + sz * (0.12 + R), 0.95, R, M)
            elif k.startswith('gun_'):
                if gunwing or engwing: continue                   # орудия этой палубы стоят на её крыле
                draw_gun(k, px, py, top, M)
            elif k == 'radar':
                cyl((px, py, top + 0.12), 0.015, 0.25, M['dark'])
                cyl((px, py, top + 0.26), 0.13, 0.05, M['hull'], r2=0.02)
            elif k == 'shield':                                   # излучатель: кольцо и бортовые лопасти
                torus((px, py, top + 0.05), 0.13, 0.025, M['lights'])
                box((px, y + side * (w / 2 + 0.12), h * 0.2), (0.3, 0.2, 0.03), M['dark'], bevel=0.01)
                cyl((px, y + side * (w / 2 + 0.22), h * 0.2), 0.03, 0.04, M['lights'], 'Y', n=8)
            elif k == 'cargo':                                    # контейнер на борту, выступает за корпус
                box((x + sx * 0.6, y + side * (w / 2 + 0.1), rng.choice([-1, 1]) * h * 0.12), (0.4, 0.22, h * 0.6), M['dark'], bevel=0.02)
                box((x + sx * 0.6, y + side * (w / 2 + 0.215), 0), (0.3, 0.01, 0.04), M['red'])
            elif k == 'miner':
                cyl((px, y + side * 0.2, -h / 2 - 0.08), 0.1, 0.1, M['dark'])
                cyl((px, y + side * 0.2, -h / 2 - 0.22), 0.08, 0.2, M['gold'], r2=0.01)
            elif k == 'reactor_atomic':                           # выпуклость снизу со светящимся поясом
                sphere((x, y, -h / 2), min(0.32, w * 0.35), M['dark'])
                torus((x, y, -h / 2 - 0.05), min(0.3, w * 0.33), 0.02, M['burn'])
                cyl((px, py, top + 0.06), 0.1, 0.12, M['dark'])
            elif k == 'generator':
                cyl((px, py, top + 0.06), 0.13, 0.12, M['dark'])
                torus((px, py, top + 0.12), 0.1, 0.015, M['lights'])
            elif k in ('life_support', 'colonist'):
                for j in range(3): box((px - 0.12 + 0.12 * j, y + side * 0.485, 0.05), (0.06, 0.02, 0.05), M['lights'])
            elif k == 'teleport':
                torus((px, py, top + 0.18), 0.2, 0.03, M['lights'])
            elif k == 'battery':
                for j in range(2): cyl((px - 0.06 + 0.12 * j, py, top + 0.06), 0.045, 0.12, M['gold'])
    rng = srng
    # НОС — одна сборка на передний столбец, шириной по его рядам
    fr = sorted(r for r, c, _ in decks if c == maxc)
    nw = (fr[-1] - fr[0] + 1) * 0.95; ny = (fr[0] + fr[-1]) / 2 - cy
    tip = nose_assembly((maxc - cx) * P + 0.44, ny, nw, colh[maxc] * rowk[min(rowk)], rng, M)
    # хребет по оси корабля — от кормы до носа, поверх палуб
    if rng.random() < 0.7:
        box((((maxc + minc) / 2 - cx) * P, ny, max(colh.values()) / 2 + 0.05), ((maxc - minc) * P + 0.4, 0.12, 0.08), M['dark'], bevel=0.02)
    # КРЫЛЬЯ И КИЛИ — декор без функции, всегда парами (одно зерно на оба борта)
    rng = srng
    tx = (minc - cx) * P; Lx = tip - tx
    yl, yh = min(rs) - cy - 0.48, max(rs) - cy + 0.48          # внешние борта корабля
    wy = max(abs(yl), abs(yh))
    style = rng.choice(['swept', 'delta', 'stub', 'twin'])
    wingtips = []
    if not any_gw[0] and (style != "stub" or rng.random() < 0.5):   # крылья с орудиями уже есть — декоративных не ставим
        n = 2 if style == 'twin' else 1
        for j in range(n):
            ax = tx + Lx * (0.2 + 0.35 * j + rng.uniform(0, 0.15))    # место корня вдоль корпуса
            span_ = {'swept': rng.uniform(0.8, 1.5), 'delta': rng.uniform(0.9, 1.4), 'twin': rng.uniform(0.5, 0.9)}.get(style, 0.4) * (1 + Lx / 14)
            c0 = {'delta': Lx * 0.35}.get(style, (P + 0.9) * rng.uniform(0.6, 1.0)); c1 = c0 * rng.uniform(0.2, 0.45)   # корень — до двух палуб
            sweep = c0 * rng.uniform(0.3, 0.8); zr = rng.uniform(-0.15, 0.1)
            spec = wing_spec(rng, span_, c0, c1, sweep, False)
            for s in (-1, 1): wingtips.append(wing(ax, s * wy, zr, span_, c0, c1, sweep, 0.09, False, s, M, spec=spec))
    # КОРМА: крылья только по краям корабля, диагонально в стороны (X: вверх-наружу и вниз-наружу), стреловидность назад.
    # По оси ничего нет — соплам не мешают при любом месте двигателей (слово пользователя).
    hmax = max(colh[c] * rowk[round(abs(r - cy), 2)] for r, c, _ in decks) / 2
    ex = tx; ey = max(abs(r - cy) for r, c, _ in decks if c == minc) + 0.46                # края кормового столбца
    kc = (P + 0.9) * rng.uniform(0.4, 0.6); kl = rng.uniform(0.6, 1.0) * (1 + Lx / 25)
    up_d, dn_d = rng.uniform(30, 50), -rng.uniform(25, 45); two = rng.random() < 0.7
    ks = {'panels': [(kl * 0.65, 0, kc * 0.5, 0.75), (kl * 0.35, 0, kc * 0.35, 0.7)], 'c0': kc, 'box': True,
          'end': rng.choice(['none', 'pod']), 'endh': 0.2, 'rail': True}
    bend = rng.uniform(5, 15)
    for d0, zz in ((up_d, hmax * 0.4),) + (((dn_d, -hmax * 0.4),) if two else ()):
        spec = dict(ks, panels=[(L, d0 + (bend if i else 0) * (1 if d0 > 0 else -1), sw, k) for i, (L, _, sw, k) in enumerate(ks['panels'])])
        for s_ in (-1, 1): loft_wing(ex + kc * 0.2, ny + s_ * ey, zz, s_, spec, 0.12, M, True)
    span = max(Lx + 1, 2 * wy + 3) + 2
    NOSE[0] = (tip, ny, nw)
    return span

def scene_setup(span):
    sc = bpy.context.scene
    eng = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items]
    sc.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in eng else 'BLENDER_EEVEE_NEXT'
    sc.render.resolution_x, sc.render.resolution_y = 800, 500
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
    w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.01, 0.012, 0.02, 1)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
    d = span * 1.5 + 2
    cam.location = (d * 0.55, -d * 0.75, d * 0.55)
    dirv = Vector((0, 0, 0)) - cam.location; cam.rotation_euler = dirv.to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens = 45
    for loc, e in (((5, -5, 8), 4), ((-6, 4, 3), 1.5)):
        L = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); L.data.energy = e
        L.rotation_euler = (Vector((0, 0, 0)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        sc.collection.objects.link(L)

for i, ship in enumerate(ships):
    clear()
    span = build(ship, i)
    scene_setup(span)
    safe = '%02d' % i
    bpy.context.scene.render.filepath = os.path.join(out, safe + '.png')
    bpy.ops.render.render(write_still=True)
    cam = bpy.context.scene.camera; cam.data.type = 'ORTHO'; cam.data.ortho_scale = span * 1.05
    cam.location = (0, 0, 30); cam.rotation_euler = (0, 0, 0)
    bpy.context.scene.render.filepath = os.path.join(out, safe + '_top.png'); bpy.ops.render.render(write_still=True)
    tx_, ty_, tw_ = NOSE[0]; cam.data.type = 'PERSP'; cam.data.lens = 40
    cam.location = (tx_ + 2.2 + tw_, ty_ - 1.6 - tw_, 1.2 + tw_ * 0.4); aim = Vector((tx_ - 0.9, ty_, 0))
    cam.rotation_euler = (aim - cam.location).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.render.filepath = os.path.join(out, safe + '_nose.png'); bpy.ops.render.render(write_still=True)
    bpy.ops.export_scene.gltf(filepath=os.path.join(out, safe + '.glb'), export_format='GLB', export_apply=True)
    print('OK', safe, ship['name'])
