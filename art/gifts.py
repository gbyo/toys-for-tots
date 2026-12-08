"""Renders the gift and plinth artwork for the leaderboard.

    /Applications/Blender.app/Contents/MacOS/Blender -b -P art/gifts.py -- [names...]

Every asset shares one orthographic camera and one light rig, so the 2D
anchors written to art/renders/manifest.json line up when stacked.
"""

import json
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "renders")
os.makedirs(OUT, exist_ok=True)

RES = 640          # square frame, pixels
ORTHO = 3.2        # frame width in world units  -> 200 px / unit
ELEV = math.radians(22)
FRAME_Z = 0.78     # world height the camera aims at
SAMPLES = int(os.environ.get("SAMPLES", "160"))


def srgb(hexstr):
    h = hexstr.lstrip("#")
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def lin(hexstr):
    def f(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return tuple(f(c) for c in srgb(hexstr)) + (1.0,)


RED = "#B3202C"
DEEP_RED = "#8E1622"
CREAM = "#F3EAD7"
GREEN = "#1F4C38"
PINE = "#2A6247"
GOLD = "#C9A25A"

# ---------------------------------------------------------------- patterns
N = 512
yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
U = (xx + 0.5) / N
V = (yy + 0.5) / N
PX = 1.0 / N


def smooth(edge, x, w=1.5 * PX):
    return np.clip((x - (edge - w)) / (2 * w), 0, 1)


def mix(a, b, t):
    a = np.array(srgb(a) if isinstance(a, str) else a, dtype=np.float32)
    b = np.array(srgb(b) if isinstance(b, str) else b, dtype=np.float32)
    return a[None, None, :] * (1 - t[..., None]) + b[None, None, :] * t[..., None]


def layer(base, col, t):
    c = np.array(srgb(col), dtype=np.float32)
    return base * (1 - t[..., None]) + c[None, None, :] * t[..., None]


def periodic_dist(cx, cy):
    dx = np.abs(U - cx)
    dx = np.minimum(dx, 1 - dx)
    dy = np.abs(V - cy)
    dy = np.minimum(dy, 1 - dy)
    return np.sqrt(dx * dx + dy * dy), (U - cx + 0.5) % 1 - 0.5, (V - cy + 0.5) % 1 - 0.5


def dots(bg, fg, r, centers):
    m = np.zeros_like(U)
    for cx, cy in centers:
        d, _, _ = periodic_dist(cx, cy)
        m = np.maximum(m, 1 - smooth(r, d))
    return mix(bg, fg, m), m


def star_mask(cx, cy, R, r, rot):
    _, dx, dy = periodic_dist(cx, cy)
    ang = (np.arctan2(dy, dx) - rot) % (2 * math.pi / 5)
    ang = np.minimum(ang, 2 * math.pi / 5 - ang)  # fold to [0, pi/5]
    p0 = np.array([R, 0.0])
    p1 = np.array([r * math.cos(math.pi / 5), r * math.sin(math.pi / 5)])
    n = np.array([-(p1 - p0)[1], (p1 - p0)[0]])
    c = n @ p0
    rho = c / (n[0] * np.cos(ang) + n[1] * np.sin(ang))
    d = np.sqrt(dx * dx + dy * dy)
    return 1 - smooth(rho, d)


def stripes(coord, period, width, offset=0.0):
    t = ((coord + offset) % period) / period
    w = width / period
    edge = 1.5 * PX / period
    a = np.clip((t + edge) / (2 * edge), 0, 1) * (1 - np.clip((t - w + edge) / (2 * edge), 0, 1))
    return a


def pattern(kind):
    metal = np.zeros_like(U)
    if kind == "ruby-dots":
        img, _ = dots(RED, CREAM, 0.075, [(0.25, 0.25), (0.75, 0.75)])
    elif kind == "evergreen-plaid":
        img = mix(GREEN, GREEN, U * 0)
        sett = [  # (start, width, colour, alpha)
            (0.00, 0.22, "#173B2C", 0.9), (0.30, 0.04, RED, 0.85), (0.38, 0.012, CREAM, 0.8),
            (0.55, 0.16, "#14342A", 0.7), (0.80, 0.03, GOLD, 0.7), (0.90, 0.012, CREAM, 0.6),
        ]
        twill = ((xx + yy) // 2 % 2).astype(np.float32)
        for start, w, col, a in sett:
            sx = stripes(U, 1.0, w, -start)
            sy = stripes(V, 1.0, w, -start)
            img = layer(img, col, a * np.maximum(sx * (0.55 + 0.45 * twill), sy * (0.55 + 0.45 * (1 - twill))))
    elif kind == "cream-pinstripe":
        img = mix(CREAM, CREAM, U * 0)
        img = layer(img, RED, stripes(U, 1 / 6, 0.018))
        img = layer(img, GREEN, 0.9 * stripes(U, 1 / 6, 0.006, -0.04))
    elif kind == "gold-star":
        img = mix(GREEN, GREEN, U * 0)
        m = np.zeros_like(U)
        for cx, cy, rot in [(0.25, 0.25, 0.3), (0.75, 0.75, 1.1), (0.75, 0.25, 0.7), (0.25, 0.75, 1.5)]:
            s = 0.6 if (cx, cy) in [(0.75, 0.25), (0.25, 0.75)] else 1.0
            m = np.maximum(m, star_mask(cx, cy, 0.085 * s, 0.036 * s, rot))
        img = layer(img, GOLD, m)
        metal = m
    elif kind == "peppermint":
        img = mix(CREAM, CREAM, U * 0)
        diag = (U + V) / 2
        img = layer(img, RED, stripes(diag, 1 / 4, 0.12))
        img = layer(img, GREEN, stripes(diag, 1 / 4, 0.014, -0.165))
    elif kind == "gilded":
        img = mix(GOLD, GOLD, U * 0)
        d1 = stripes((U + V) / 2, 1 / 4, 0.008)
        d2 = stripes((U - V + 1) / 2, 1 / 4, 0.008)
        img = layer(img, "#9E7A3A", np.maximum(d1, d2) * 0.8)
        dm, _ = dots(GOLD, CREAM, 0.016, [(0.0, 0.0), (0.5, 0.5), (0.5, 0.0), (0.0, 0.5)])
        img = layer(img, "#F6E7C2", (dm[..., 0] > srgb(GOLD)[0] + 0.01).astype(np.float32) * 0.0)
        metal = np.ones_like(U) * 0.55
    elif kind == "gingham":
        a = stripes(U, 1 / 5, 0.1)
        b = stripes(V, 1 / 5, 0.1)
        img = mix(CREAM, CREAM, U * 0)
        img = layer(img, "#8FAE98", np.maximum(a, b) * 0.85)
        img = layer(img, PINE, a * b)
    elif kind == "scarlet-gloss":
        img = mix(RED, RED, U * 0)
    elif kind == "holly-dots":
        img, _ = dots(CREAM, PINE, 0.035,
                      [(0.125, 0.125), (0.625, 0.125), (0.375, 0.375), (0.875, 0.375),
                       (0.125, 0.625), (0.625, 0.625), (0.375, 0.875), (0.875, 0.875)])
    else:
        raise ValueError(kind)
    return img, metal


def np_image(name, rgb, colorspace="sRGB"):
    img = bpy.data.images.new(name, N, N, alpha=False)
    img.colorspace_settings.name = colorspace
    rgba = np.ones((N, N, 4), dtype=np.float32)
    if rgb.ndim == 2:
        rgba[..., :3] = rgb[..., None]
    else:
        rgba[..., :3] = rgb
    img.pixels.foreach_set(rgba.ravel())
    img.pack()
    return img


# ---------------------------------------------------------------- materials
def paper_material(kind, rough=0.5, coat=0.15):
    mat = bpy.data.materials.new(f"paper-{kind}")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    rgb, metal = pattern(kind)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (2.3, 2.3, 2.3)
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])

    def tex(img):
        t = nt.nodes.new("ShaderNodeTexImage")
        t.image = img
        t.projection = "BOX"
        t.projection_blend = 0.08
        t.interpolation = "Cubic"
        nt.links.new(mp.outputs["Vector"], t.inputs["Vector"])
        return t

    col = tex(np_image(f"{kind}-col", rgb))
    nt.links.new(col.outputs["Color"], bsdf.inputs["Base Color"])
    if metal.max() > 0:
        mt = tex(np_image(f"{kind}-metal", metal, "Non-Color"))
        nt.links.new(mt.outputs["Color"], bsdf.inputs["Metallic"])
        # gold areas a touch shinier
        rr = nt.nodes.new("ShaderNodeMapRange")
        rr.inputs["To Min"].default_value = rough
        rr.inputs["To Max"].default_value = 0.3
        nt.links.new(mt.outputs["Color"], rr.inputs["Value"])
        nt.links.new(rr.outputs["Result"], bsdf.inputs["Roughness"])
    else:
        bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Coat Weight"].default_value = coat
    bsdf.inputs["Coat Roughness"].default_value = 0.25
    # crinkled paper
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 9.0
    noise.inputs["Detail"].default_value = 6.0
    noise.inputs["Roughness"].default_value = 0.6
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.06
    bump.inputs["Distance"].default_value = 0.02
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def ribbon_material(hexcol, metallic=0.0):
    mat = bpy.data.materials.new(f"ribbon-{hexcol}")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = lin(hexcol)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = 0.3 if metallic else 0.34
    bsdf.inputs["Specular IOR Level"].default_value = 0.7
    bsdf.inputs["Sheen Weight"].default_value = 0.35
    bsdf.inputs["Sheen Tint"].default_value = (1, 1, 1, 1)
    bsdf.inputs["Coat Weight"].default_value = 0.25
    bsdf.inputs["Coat Roughness"].default_value = 0.2
    # satin weave: fine directional sheen
    tc = nt.nodes.new("ShaderNodeTexCoord")
    wave = nt.nodes.new("ShaderNodeTexWave")
    wave.inputs["Scale"].default_value = 160
    wave.inputs["Distortion"].default_value = 2
    nt.links.new(tc.outputs["Object"], wave.inputs["Vector"])
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.03
    nt.links.new(wave.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


# ---------------------------------------------------------------- geometry
def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def cube(name, dims, loc, mat, bevel=0.0, segments=3):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(dims), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(loc), verts=bm.verts)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    ob.data.materials.append(mat)
    if bevel:
        m = ob.modifiers.new("bevel", "BEVEL")
        m.width = bevel
        m.segments = segments
        m.limit_method = "NONE"
    for p in ob.data.polygons:
        p.use_smooth = True
    return ob


def strip(name, rows, mat, thickness=0.006, subsurf=1):
    """rows: list of lists of Vector (one row per cross-section)."""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    vrows = [[bm.verts.new(v) for v in row] for row in rows]
    for a, b in zip(vrows, vrows[1:]):
        for j in range(len(a) - 1):
            bm.faces.new((a[j], a[j + 1], b[j + 1], b[j]))
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    ob.data.materials.append(mat)
    s = ob.modifiers.new("solid", "SOLIDIFY")
    s.thickness = thickness
    s.offset = 0
    if subsurf:
        ss = ob.modifiers.new("sub", "SUBSURF")
        ss.levels = subsurf
        ss.render_levels = subsurf
    for p in ob.data.polygons:
        p.use_smooth = True
    return ob


def bow_loop(knot, alpha, length, height, tilt, width, mat, name):
    d = Vector((math.cos(alpha), math.sin(alpha), 0))
    p = Vector((-d.y, d.x, 0))
    z = Vector((0, 0, 1))
    e1 = d * math.cos(tilt) + z * math.sin(tilt)
    e2 = -d * math.sin(tilt) + z * math.cos(tilt)
    a, b = length / 2, height / 2
    rows = []
    steps = 36
    for i in range(steps + 1):
        t = 2 * math.pi * i / steps
        c = knot + e1 * (a * (1 - math.cos(t))) + e2 * (b * math.sin(t))
        w = width * (0.42 + 0.58 * math.sin(t / 2) ** 0.8)
        # slight cupping across the ribbon
        cup = e1 * (0.012 * math.sin(t / 2))
        rows.append([c - p * (w / 2) + cup, c, c + p * (w / 2) + cup])
    return strip(name, rows, mat)


def bow_tail(knot, alpha, length, top_z, width, mat, name):
    d = Vector((math.cos(alpha), math.sin(alpha), 0))
    p = Vector((-d.y, d.x, 0))
    rows = []
    steps = 16
    h0 = knot.z - top_z
    for i in range(steps + 1):
        s = i / steps
        c = Vector((knot.x, knot.y, 0)) + d * (length * s)
        c.z = top_z + 0.006 + h0 * (1 - s) ** 2.2 + 0.012 * math.sin(s * math.pi * 1.5) * s
        w = width * (0.6 + 0.4 * min(1, s * 3))
        notch = 0.0
        if i == steps:
            notch = -width * 0.35
        rows.append([c - p * (w / 2), c + d * notch, c + p * (w / 2)])
    return strip(name, rows, mat, subsurf=1)


def knot(center, width, mat):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=1, location=center, segments=24, ring_count=12)
    ob = bpy.context.active_object
    ob.scale = (width * 0.48, width * 0.4, width * 0.3)
    ob.data.materials.append(mat)
    bpy.ops.object.shade_smooth()
    return ob


GIFTS = [
    # name, W, D, H, yaw, paper, ribbon, ribbon metallic, bow style, rough, coat
    ("ruby-dots", 1.45, 1.15, 0.62, -18, "ruby-dots", GOLD, 0.55, "classic", 0.5, 0.15),
    ("evergreen-plaid", 1.25, 1.05, 0.78, 14, "evergreen-plaid", RED, 0.0, "full", 0.62, 0.05),
    ("cream-pinstripe", 1.05, 0.95, 0.66, -8, "cream-pinstripe", "#1B4E36", 0.0, "classic", 0.5, 0.15),
    ("gold-star", 1.32, 1.05, 0.55, 22, "gold-star", CREAM, 0.0, "rosette", 0.55, 0.1),
    ("peppermint", 1.15, 0.95, 0.5, -26, "peppermint", "#1B4E36", 0.0, "classic", 0.42, 0.3),
    ("gilded", 0.95, 0.9, 0.72, 10, "gilded", DEEP_RED, 0.0, "full", 0.38, 0.2),
    ("gingham", 0.9, 0.85, 0.52, -14, "gingham", RED, 0.0, "classic", 0.6, 0.05),
    ("scarlet-gloss", 0.8, 0.78, 0.6, 28, "scarlet-gloss", GOLD, 0.55, "rosette", 0.22, 0.7),
    ("holly-dots", 0.86, 0.76, 0.46, -4, "holly-dots", RED, 0.0, "classic", 0.5, 0.15),
]


def build_gift(spec, with_bow):
    name, W, D, H, yaw, paper, rib, rib_metal, style, rough, coat = spec
    paper_mat = paper_material(paper, rough, coat)
    rmat = ribbon_material(rib, rib_metal)
    parts = []
    parts.append(cube("box", (W, D, H), (0, 0, H / 2), paper_mat, bevel=0.022))
    rw = min(W, D) * 0.16
    e, e2 = 0.007, 0.011
    parts.append(cube("bandX", (W + 2 * e, rw, H + 2 * e), (0, 0, H / 2), rmat, bevel=0.004, segments=2))
    parts.append(cube("bandY", (rw, D + 2 * e2, H + 2 * e2), (0, 0, H / 2), rmat, bevel=0.004, segments=2))
    top = H + e2
    if with_bow:
        k = Vector((0, 0, top + rw * 0.18))
        scale = min(W, D)
        if style == "classic":
            for i, a in enumerate((0.25, 0.25 + math.pi)):
                parts.append(bow_loop(k, a, scale * 0.5, scale * 0.25, math.radians(32), rw * 1.3, rmat, f"loop{i}"))
            for i, a in enumerate((-math.pi / 2 - 0.55, -math.pi / 2 + 0.75)):
                parts.append(bow_tail(k, a, scale * 0.4, top, rw * 1.15, rmat, f"tail{i}"))
        elif style == "full":
            for i in range(4):
                a = 0.4 + i * math.pi / 2
                parts.append(bow_loop(k, a, scale * (0.42 if i % 2 else 0.5), scale * 0.24,
                                      math.radians(36 + 8 * (i % 2)), rw * 1.2, rmat, f"loop{i}"))
            for i, a in enumerate((-math.pi / 2 - 0.45, -math.pi / 2 + 0.6)):
                parts.append(bow_tail(k, a, scale * 0.42, top, rw * 1.1, rmat, f"tail{i}"))
        else:  # rosette
            for i in range(7):
                a = i * 2 * math.pi / 7 + 0.2
                parts.append(bow_loop(k + Vector((0, 0, 0.01)), a, scale * 0.3, scale * 0.17,
                                      math.radians(46), rw * 1.15, rmat, f"loop{i}"))
            for i in range(4):
                a = i * 2 * math.pi / 4 + 0.6
                parts.append(bow_loop(k + Vector((0, 0, 0.03)), a, scale * 0.2, scale * 0.13,
                                      math.radians(70), rw * 1.0, rmat, f"inner{i}"))
        parts.append(knot(k, rw * 1.05, rmat))
    root = bpy.data.objects.new("gift", None)
    bpy.context.scene.collection.objects.link(root)
    for p in parts:
        p.parent = root
    root.rotation_euler = (0, 0, math.radians(yaw))
    return root, (W, D, H, top, yaw)


def build_plinth(color):
    """A low lacquered display riser with a gold band, on a shadow catcher."""
    lacquer = bpy.data.materials.new("lacquer")
    lacquer.use_nodes = True
    b = lacquer.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = lin(color)
    b.inputs["Roughness"].default_value = 0.5
    b.inputs["Specular IOR Level"].default_value = 0.16
    b.inputs["Coat Weight"].default_value = 0.0
    b.inputs["Coat Roughness"].default_value = 0.2
    gold = ribbon_material(GOLD, 0.85)
    r, h = 1.08, 0.26
    bpy.ops.mesh.primitive_cylinder_add(vertices=160, radius=r, depth=h, location=(0, 0, h / 2))
    body = bpy.context.active_object
    body.data.materials.append(lacquer)
    bv = body.modifiers.new("bevel", "BEVEL")
    bv.width = 0.025
    bv.segments = 4
    bpy.ops.object.shade_smooth()
    for z, t in ((h - 0.06, 0.022), (0.035, 0.014)):
        bpy.ops.mesh.primitive_cylinder_add(vertices=160, radius=r + 0.006, depth=t, location=(0, 0, z))
        band = bpy.context.active_object
        band.data.materials.append(gold)
        bv = band.modifiers.new("bevel", "BEVEL")
        bv.width = 0.004
        bv.segments = 2
        bpy.ops.object.shade_smooth()
    bpy.ops.mesh.primitive_plane_add(size=3.0, location=(0, 0, 0))
    floor = bpy.context.active_object
    floor.is_shadow_catcher = True
    return h


# ---------------------------------------------------------------- scene
def setup_scene():
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    try:
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for d in prefs.devices:
            d.use = True
        sc.cycles.device = "GPU"
    except Exception as exc:  # CPU is fine, just slower
        print("GPU unavailable:", exc)
    sc.cycles.samples = SAMPLES
    sc.cycles.use_denoising = True
    sc.render.film_transparent = True
    sc.render.resolution_x = RES
    sc.render.resolution_y = RES
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGBA"
    sc.render.image_settings.compression = 30
    sc.view_settings.view_transform = "AgX"
    for look in ("AgX - Punchy", "Punchy"):
        try:
            sc.view_settings.look = look
            break
        except TypeError:
            pass
    sc.view_settings.exposure = float(os.environ.get("EXPOSURE", "0.0"))

    world = bpy.data.worlds.new("world")
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = lin("#EFE6D6")
    bg.inputs["Strength"].default_value = 0.4
    sc.world = world

    cam_data = bpy.data.cameras.new("cam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = ORTHO
    cam = bpy.data.objects.new("cam", cam_data)
    sc.collection.objects.link(cam)
    dist = 20
    cam.location = (0, -dist * math.cos(ELEV), FRAME_Z + dist * math.sin(ELEV))
    cam.rotation_euler = (math.pi / 2 - ELEV, 0, 0)
    sc.camera = cam

    def area(name, loc, energy, size, color):
        ld = bpy.data.lights.new(name, "AREA")
        ld.energy = energy
        ld.size = size
        ld.color = color
        ob = bpy.data.objects.new(name, ld)
        sc.collection.objects.link(ob)
        ob.location = loc
        direction = Vector((0, 0, 0.4)) - Vector(loc)
        ob.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    area("key", (-3.2, -4.0, 5.2), 900, 3.5, (1.0, 0.94, 0.86))
    area("fill", (4.5, -3.0, 1.8), 180, 4.0, (0.92, 0.95, 1.0))
    area("rim", (1.5, 4.5, 4.5), 650, 2.5, (1.0, 0.92, 0.82))
    area("top", (0, 0, 6), 260, 4.0, (1.0, 0.97, 0.92))
    return cam


def project(cam, p):
    v = world_to_camera_view(bpy.context.scene, cam, Vector(p))
    return (v.x * RES, (1 - v.y) * RES)


def render(path, threshold=0.01):
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(path)
    a = np.array(img.pixels[:], dtype=np.float32).reshape(RES, RES, 4)[::-1, :, 3]
    bpy.data.images.remove(img)
    ys, xs = np.where(a > threshold)
    pad = 2
    x0, x1 = max(0, xs.min() - pad), min(RES, xs.max() + pad + 1)
    y0, y1 = max(0, ys.min() - pad), min(RES, ys.max() + pad + 1)
    return [int(x0), int(y0), int(x1 - x0), int(y1 - y0)]


def main():
    wanted = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    manifest_path = os.path.join(OUT, "manifest.json")
    manifest = json.load(open(manifest_path)) if os.path.exists(manifest_path) else {}
    manifest["frame"] = {"res": RES, "pxPerUnit": RES / ORTHO, "elevationDeg": math.degrees(ELEV)}
    gifts = manifest.setdefault("gifts", {})

    for spec in GIFTS:
        name = spec[0]
        if wanted and name not in wanted:
            continue
        for variant in ("bow", "flat"):
            clear_scene()
            cam = setup_scene()
            root, (W, D, H, top, yaw) = build_gift(spec, variant == "bow")
            bpy.context.view_layer.update()
            path = os.path.join(OUT, f"{name}-{variant}.png")
            crop = render(path)
            corners = []
            c, s = math.cos(math.radians(yaw)), math.sin(math.radians(yaw))
            for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                x, y = sx * W / 2, sy * D / 2
                corners.append(project(cam, (x * c - y * s, x * s + y * c, 0)))
            gifts.setdefault(name, {})
            gifts[name].update({
                "size": [W, D, H],
                "yaw": yaw,
                "bottom": project(cam, (0, 0, 0)),
                "top": project(cam, (0, 0, top)),
                "footprint": corners,
            })
            gifts[name][f"crop_{variant}"] = crop
            json.dump(manifest, open(manifest_path, "w"), indent=1)

    for pname, color in (("plinth-ivory", "#F4E8CF"), ("plinth-green", "#1C4733"), ("plinth-red", "#9E1B27")):
        if wanted and pname not in wanted:
            continue
        clear_scene()
        cam = setup_scene()
        h = build_plinth(color)
        bpy.context.view_layer.update()
        path = os.path.join(OUT, f"{pname}.png")
        crop = render(path, 0.03)
        manifest.setdefault("plinths", {})[pname] = {
            "radius": 1.08,
            "top": project(cam, (0, 0, h)),
            "crop": crop,
        }
        json.dump(manifest, open(manifest_path, "w"), indent=1)


main()
