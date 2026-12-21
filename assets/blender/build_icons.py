"""Render the equipment icon set for the dashboard and demo video.

Every icon uses the same isometric orthographic camera, lighting, outline and
transparent background so the set stays consistent.

Usage (from repo root):
  blender --background --factory-startup --python assets/blender/build_icons.py -- <out_dir> [size] [names...]

Set ICON_FORMAT=WEBP for the dashboard (smaller files); default is PNG.
"""
import math
import os
import sys

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT_DIR = argv[0] if argv else "icons_out"
SIZE = int(argv[1]) if len(argv) > 1 else 512
ONLY = set(argv[2:])
FORMAT = os.environ.get("ICON_FORMAT", "PNG").upper()
EXT = ".webp" if FORMAT == "WEBP" else ".png"

# Palette shared by all icons (linear-ish sRGB values).
C = {
    "ink": (0.06, 0.08, 0.11, 1),
    "pcb_blue": (0.05, 0.22, 0.55, 1),
    "pcb_purple": (0.22, 0.12, 0.42, 1),
    "pcb_green": (0.06, 0.32, 0.14, 1),
    "black": (0.035, 0.04, 0.045, 1),
    "graphite": (0.12, 0.13, 0.15, 1),
    "grey": (0.45, 0.48, 0.52, 1),
    "light": (0.80, 0.82, 0.85, 1),
    "white": (0.92, 0.93, 0.94, 1),
    "metal": (0.72, 0.74, 0.77, 1),
    "gold": (0.85, 0.65, 0.20, 1),
    "copper": (0.75, 0.40, 0.20, 1),
    "red": (0.80, 0.08, 0.06, 1),
    "relay_blue": (0.10, 0.35, 0.80, 1),
    "terminal_green": (0.10, 0.55, 0.25, 1),
    "wood": (0.38, 0.22, 0.12, 1),
    "concrete": (0.62, 0.62, 0.60, 1),
    "accent": (0.12, 0.44, 0.70, 1),
}

_mats = {}


def mat(name, color, metallic=0.0, rough=0.55, emit=None, emit_strength=0.0, alpha=1.0):
    key = (name, color, metallic, rough, emit, emit_strength, alpha)
    if key in _mats:
        return _mats[key]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = rough
    if emit is not None:
        bsdf.inputs["Emission Color"].default_value = emit
        bsdf.inputs["Emission Strength"].default_value = emit_strength
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        try:
            m.surface_render_method = "BLENDED"
        except AttributeError:
            pass
    _mats[key] = m
    return m


def clear():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()
    for block in (bpy.data.meshes, bpy.data.curves, bpy.data.lights, bpy.data.cameras):
        for b in list(block):
            if b.users == 0:
                block.remove(b)


def assign(obj, m):
    obj.data.materials.clear()
    obj.data.materials.append(m)
    return obj


def box(size, loc, m, bevel=0.0, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.object
    o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    if bevel:
        mod = o.modifiers.new("bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 3
    bpy.ops.object.shade_smooth() if bevel else None
    return assign(o, m)


def cyl(r, depth, loc, m, rot=(0, 0, 0), verts=32):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=depth, location=loc, rotation=rot, vertices=verts)
    o = bpy.context.object
    bpy.ops.object.shade_smooth()
    return assign(o, m)


def sphere(r, loc, m, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=loc, segments=48, ring_count=24)
    o = bpy.context.object
    o.scale = scale
    bpy.ops.object.shade_smooth()
    return assign(o, m)


def cable(points, r, m):
    cu = bpy.data.curves.new("cable", "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = r
    cu.bevel_resolution = 4
    sp = cu.splines.new("BEZIER")
    sp.bezier_points.add(len(points) - 1)
    for bp, p in zip(sp.bezier_points, points):
        bp.co = p
        bp.handle_left_type = bp.handle_right_type = "AUTO"
    o = bpy.data.objects.new("cable", cu)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(m)
    return o


def text(body, loc, size, m, rot=(math.radians(90), 0, 0), extrude=0.004):
    cu = bpy.data.curves.new("txt", "FONT")
    cu.body = body
    cu.size = size
    cu.align_x = "CENTER"
    cu.align_y = "CENTER"
    cu.extrude = extrude
    o = bpy.data.objects.new("txt", cu)
    o.location = loc
    o.rotation_euler = rot
    bpy.context.collection.objects.link(o)
    o.data.materials.append(m)
    return o


def pins(start, count, step, m, axis="x", h=0.12):
    for i in range(count):
        x, y, z = start
        if axis == "x":
            x += i * step
        else:
            y += i * step
        box((0.03, 0.03, h), (x, y, z + h / 2), m)
        box((0.07, 0.07, 0.07), (x, y, z + 0.035), mat("pinbase", C["black"]))


def screw_terminal(loc, n, m_body):
    x, y, z = loc
    w = 0.2 * n
    box((w, 0.22, 0.2), (x, y, z + 0.1), m_body, bevel=0.01)
    for i in range(n):
        cx = x - w / 2 + 0.1 + i * 0.2
        cyl(0.055, 0.02, (cx, y, z + 0.205), mat("screw", C["metal"], metallic=1, rough=0.3))


# ---------------------------------------------------------------- icons

def icon_pln():
    m_pole = mat("concrete", C["concrete"], rough=0.8)
    cyl(0.15, 4.2, (0, 0, 2.1), m_pole, verts=24)
    box((1.7, 0.18, 0.18), (0, 0, 3.85), mat("arm", C["graphite"]))
    box((1.0, 0.13, 0.13), (0, 0, 3.35), mat("arm", C["graphite"]))
    m_ins = mat("insulator", C["white"], rough=0.25)
    for x in (-0.7, -0.25, 0.25, 0.7):
        cyl(0.05, 0.22, (x, 0, 4.02), m_ins)
        for k in range(3):
            cyl(0.075, 0.02, (x, 0, 3.95 + k * 0.06), m_ins)
    # Pole transformer.
    cyl(0.3, 0.7, (0.42, 0, 2.85), mat("trafo", C["grey"], metallic=0.4, rough=0.4))
    cyl(0.31, 0.05, (0.42, 0, 3.22), mat("trafo_top", C["graphite"]))
    m_wire = mat("wire", C["ink"])
    for x in (-0.7, -0.25, 0.25, 0.7):
        cable([(x, -0.9, 3.98), (x, -0.45, 3.9), (x, 0, 4.12)], 0.016, m_wire)
        cable([(x, 0, 4.12), (x, 0.45, 3.9), (x, 0.9, 3.98)], 0.016, m_wire)
    box((0.7, 0.7, 0.06), (0, 0, 0.03), mat("ground", C["light"], rough=0.9))


def icon_adaptor():
    body = box((1.3, 0.75, 0.38), (0, 0, 0.25), mat("brick", C["black"], rough=0.45), bevel=0.08)
    box((0.7, 0.012, 0.16), (0, -0.378, 0.27), mat("label", C["grey"]))
    text("12V 3A", (0, -0.39, 0.27), 0.11, mat("labeltext", C["white"]))
    sphere(0.025, (0.5, -0.36, 0.38), mat("led", C["terminal_green"], emit=(0.1, 1, 0.3, 1), emit_strength=6))
    m_cord = mat("cord", C["graphite"], rough=0.6)
    cable([(-0.65, 0, 0.25), (-1.0, 0.1, 0.12), (-1.3, 0.5, 0.06), (-1.4, 0.95, 0.12)], 0.035, m_cord)
    box((0.22, 0.3, 0.18), (-1.4, 1.05, 0.15), mat("plug", C["black"]), bevel=0.03)
    for dx in (-0.05, 0.05):
        cyl(0.018, 0.16, (-1.4 + dx, 1.25, 0.15), mat("prong", C["metal"], metallic=1, rough=0.3), rot=(math.radians(90), 0, 0))
    cable([(0.65, 0, 0.25), (1.0, -0.1, 0.12), (1.25, -0.5, 0.06), (1.35, -0.9, 0.1)], 0.028, m_cord)
    cyl(0.06, 0.22, (1.35, -1.0, 0.1), mat("barrel", C["black"]), rot=(math.radians(90), 0, 0))
    cyl(0.035, 0.08, (1.35, -1.13, 0.1), mat("barreltip", C["metal"], metallic=1, rough=0.3), rot=(math.radians(90), 0, 0))
    return body


def icon_charger():
    box((1.3, 0.85, 0.6), (0, 0, 0.33), mat("charger", C["accent"], rough=0.45), bevel=0.06)
    box((1.36, 0.9, 0.08), (0, 0, 0.66), mat("chargertop", C["graphite"]), bevel=0.03)
    box((0.55, 0.012, 0.22), (-0.22, -0.43, 0.38), mat("screen", (0.05, 0.25, 0.1, 1), emit=(0.25, 1, 0.4, 1), emit_strength=2.5))
    text("13.6V", (-0.22, -0.443, 0.38), 0.1, mat("screentext", C["ink"]))
    sphere(0.03, (0.35, -0.43, 0.45), mat("led_red", C["red"], emit=(1, 0.15, 0.1, 1), emit_strength=5))
    sphere(0.03, (0.47, -0.43, 0.45), mat("led_grn", C["terminal_green"], emit=(0.1, 1, 0.3, 1), emit_strength=5))
    text("FLOAT", (0.41, -0.443, 0.3), 0.07, mat("labeltext", C["white"]))
    for i, col in enumerate((C["red"], C["black"])):
        m = mat("clampcord%d" % i, col, rough=0.5)
        y = -0.15 + i * 0.3
        cable([(0.65, y, 0.3), (0.85, y - 0.05, 0.12), (0.98, y * 1.6, 0.05)], 0.03, m)
        box((0.24, 0.1, 0.1), (1.08, y * 1.6, 0.06), m, bevel=0.03)
        box((0.1, 0.12, 0.04), (1.23, y * 1.6, 0.06), mat("jaw", C["metal"], metallic=1, rough=0.35))
    cable([(-0.65, 0, 0.3), (-0.85, 0.15, 0.08), (-0.95, 0.4, 0.05)], 0.03, mat("cord", C["graphite"], rough=0.6))


def icon_ina219():
    box((1.3, 0.9, 0.06), (0, 0, 0.03), mat("pcb", C["pcb_purple"], rough=0.5), bevel=0.01)
    box((0.42, 0.18, 0.08), (-0.1, 0.12, 0.1), mat("shunt", C["black"], rough=0.4))
    text("R100", (-0.1, 0.12, 0.142), 0.07, mat("shunttext", C["white"]), rot=(0, 0, 0))
    box((0.16, 0.16, 0.05), (0.3, -0.12, 0.085), mat("chip", C["black"]))
    screw_terminal((0.45, 0.22, 0.06), 2, mat("term", C["terminal_green"], rough=0.5))
    pins((-0.45, -0.32, 0.06), 6, 0.18, mat("pin", C["gold"], metallic=1, rough=0.3))
    text("INA219", (0.12, -0.12, 0.062), 0.09, mat("silk", C["white"]), rot=(0, 0, 0))
    for x in (-0.52, 0.52):
        for y in (-0.33, 0.33):
            cyl(0.05, 0.065, (x, y, 0.03), mat("hole", C["gold"], metallic=1, rough=0.3))


def icon_relay():
    box((1.5, 1.0, 0.06), (0, 0, 0.03), mat("pcb", C["pcb_blue"], rough=0.5), bevel=0.01)
    box((0.72, 0.58, 0.58), (-0.05, 0.05, 0.35), mat("relay", C["relay_blue"], rough=0.35), bevel=0.02)
    text("SRD-05VDC", (-0.05, 0.05, 0.645), 0.09, mat("relaytext", C["white"]), rot=(0, 0, 0))
    text("10A 250VAC", (-0.05, -0.05, 0.645), 0.065, mat("relaytext", C["white"]), rot=(0, 0, 0))
    screw_terminal((0.55, 0.05, 0.06), 3, mat("term", C["terminal_green"], rough=0.5))
    pins((-0.58, -0.38, 0.06), 3, 0.18, mat("pin", C["gold"], metallic=1, rough=0.3))
    sphere(0.035, (-0.6, 0.3, 0.1), mat("led_red", C["red"], emit=(1, 0.15, 0.1, 1), emit_strength=6))
    box((0.12, 0.08, 0.06), (-0.4, -0.12, 0.09), mat("transistor", C["black"]))


def icon_battery():
    m_case = mat("vrla", C["graphite"], rough=0.55)
    box((1.5, 0.7, 0.95), (0, 0, 0.48), m_case, bevel=0.03)
    box((1.52, 0.72, 0.1), (0, 0, 0.98), mat("lid", C["black"]), bevel=0.02)
    box((1.1, 0.012, 0.42), (0, -0.356, 0.5), mat("label", C["white"]))
    text("12V 7Ah", (0, -0.366, 0.58), 0.17, mat("labeltext", C["ink"]))
    text("VRLA", (0, -0.366, 0.4), 0.11, mat("labelaccent", C["accent"]))
    for x, col, sign in ((-0.55, C["red"], "+"), (0.55, C["black"], "-")):
        box((0.16, 0.16, 0.05), (x, 0.12, 1.055), mat("term_%s" % sign, col, rough=0.4))
        box((0.12, 0.03, 0.12), (x, 0.12, 1.14), mat("tab", C["metal"], metallic=1, rough=0.3))
        text(sign, (x, -0.12, 1.035), 0.16, mat("signtext", C["white"]), rot=(0, 0, 0))


def _lamp(on):
    if on:
        glass = mat("glass_on", (1.0, 0.72, 0.12, 1), rough=0.3, emit=(1.0, 0.62, 0.08, 1), emit_strength=0.9)
    else:
        glass = mat("glass_off", (0.86, 0.88, 0.9, 1), rough=0.15, alpha=0.75)
    sphere(0.5, (0, 0, 1.15), glass, scale=(1, 1, 1.05))
    cyl(0.22, 0.25, (0, 0, 0.62), glass)
    m_base = mat("base", C["metal"], metallic=1, rough=0.35)
    for k in range(4):
        cyl(0.2, 0.06, (0, 0, 0.42 - k * 0.07), m_base)
    cyl(0.16, 0.08, (0, 0, 0.14), mat("tip", C["black"]))
    cyl(0.45, 0.08, (0, 0, 0.04), mat("socketbase", C["graphite"]))
    if on:
        cyl(0.035, 0.35, (0, 0, 1.0), mat("filament", (1, 0.6, 0.2, 1), emit=(1, 0.45, 0.05, 1), emit_strength=2.5))
    else:
        cyl(0.02, 0.35, (0, 0, 1.0), mat("filament_off", C["grey"]))


def icon_beban_on():
    _lamp(True)


def icon_beban_off():
    _lamp(False)


def icon_esp32():
    box((1.1, 2.0, 0.06), (0, 0, 0.03), mat("pcb_dark", (0.03, 0.05, 0.08, 1), rough=0.5), bevel=0.01)
    box((0.7, 0.9, 0.08), (0, 0.4, 0.1), mat("shield", C["metal"], metallic=1, rough=0.3), bevel=0.01)
    text("ESP32", (0, 0.45, 0.142), 0.15, mat("shieldtext", C["graphite"]), rot=(0, 0, 0))
    text("WROOM-32", (0, 0.27, 0.142), 0.08, mat("shieldtext", C["graphite"]), rot=(0, 0, 0))
    box((0.7, 0.25, 0.02), (0, 0.98, 0.07), mat("antenna", C["gold"], metallic=1, rough=0.35))
    box((0.28, 0.2, 0.12), (0, -0.95, 0.12), mat("usb", C["metal"], metallic=1, rough=0.3))
    for x in (-0.42, 0.42):
        pins((x, -0.85, 0.06), 10, 0.19, mat("pin", C["gold"], metallic=1, rough=0.3), axis="y")
    for x in (-0.2, 0.2):
        box((0.14, 0.1, 0.06), (x, -0.6, 0.09), mat("button", C["black"]))


def icon_lcd():
    box((2.0, 0.9, 0.06), (0, 0, 0.03), mat("pcb", C["pcb_green"], rough=0.5), bevel=0.01)
    box((1.8, 0.62, 0.12), (0, 0, 0.12), mat("bezel", C["black"]), bevel=0.01)
    box((1.6, 0.46, 0.01), (0, 0, 0.185), mat("lcdglass", (0.05, 0.2, 0.55, 1), emit=(0.15, 0.4, 1.0, 1), emit_strength=1.5))
    lines = ["PLN  : AKTIF", "BAT  : 13.2V  96%", "BEBAN: 12.1W", "MQTT : ONLINE"]
    for i, ln in enumerate(lines):
        text(ln, (0, 0.165 - i * 0.11, 0.192), 0.075, mat("lcdtext", C["white"], emit=(0.9, 0.95, 1, 1), emit_strength=1.0), rot=(0, 0, 0), extrude=0.0)
    for x in (-0.9, 0.9):
        for y in (-0.38, 0.38):
            cyl(0.04, 0.065, (x, y, 0.03), mat("hole", C["gold"], metallic=1, rough=0.3))


def _front_terminals(x0, y, z, n, step=0.17, m_body=None, h=0.2, w_each=None):
    """Row of screw terminals on a -y facing surface, centred on x0."""
    m_body = m_body or mat("term", C["terminal_green"], rough=0.5)
    w = step * n
    box((w, 0.16, h), (x0, y - 0.06, z), m_body, bevel=0.01)
    for i in range(n):
        cx = x0 - w / 2 + step / 2 + i * step
        cyl(0.045, 0.02, (cx, y - 0.15, z), mat("screw", C["metal"], metallic=1, rough=0.3), rot=(math.radians(90), 0, 0), verts=16)
        box((0.07, 0.01, 0.012), (cx, y - 0.162, z), mat("slot", C["ink"]))


def _led(loc, kind="green", r=0.03):
    cols = {
        "green": (C["terminal_green"], (0.1, 1, 0.3, 1)),
        "red": (C["red"], (1, 0.15, 0.1, 1)),
        "amber": ((0.9, 0.6, 0.1, 1), (1, 0.6, 0.1, 1)),
        "blue": ((0.1, 0.35, 0.9, 1), (0.2, 0.55, 1, 1)),
    }
    base, em = cols[kind]
    sphere(r, loc, mat("led_" + kind, base, emit=em, emit_strength=6))


def icon_ups():
    m = mat("upsbody", C["black"], rough=0.5)
    box((0.85, 1.35, 1.7), (0, 0, 0.85), m, bevel=0.05)
    box((0.87, 0.05, 0.3), (0, -0.665, 0.25), mat("upsbase", C["graphite"], rough=0.6), bevel=0.01)
    # Front panel strip with LCD and buttons.
    box((0.6, 0.02, 0.5), (0, -0.675, 1.2), mat("upspanel", C["graphite"], rough=0.4))
    box((0.34, 0.012, 0.14), (-0.06, -0.69, 1.3), mat("upslcd", (0.05, 0.25, 0.1, 1), emit=(0.25, 1, 0.4, 1), emit_strength=2.0))
    _led((0.2, -0.69, 1.32), "green", 0.04)
    _led((0.2, -0.69, 1.2), "green", 0.025)
    for i in range(3):
        cyl(0.04, 0.02, (-0.2 + i * 0.14, -0.69, 1.1), mat("btn", C["grey"], rough=0.4), rot=(math.radians(90), 0, 0), verts=16)
    # Ventilation slots.
    for i in range(6):
        box((0.5, 0.012, 0.025), (0, -0.676, 0.6 - i * 0.07), mat("vent", C["ink"]))
    for x in (-0.3, 0.3):
        box((0.12, 0.12, 0.05), (x, -0.4, 0.025), mat("foot", C["ink"]))


def icon_pzem():
    box((0.95, 0.65, 1.3), (0, 0, 0.65), mat("din_white", C["white"], rough=0.45), bevel=0.04)
    box((0.99, 0.5, 0.06), (0, -0.02, 1.31), mat("din_cap", C["light"], rough=0.5), bevel=0.01)
    # Bezel + blue LCD.
    box((0.8, 0.02, 0.5), (0, -0.335, 0.85), mat("bezel", C["graphite"], rough=0.4))
    box((0.7, 0.012, 0.4), (0, -0.348, 0.85), mat("lcdblue", (0.05, 0.2, 0.7, 1), emit=(0.15, 0.4, 1.0, 1), emit_strength=2.2))
    for i, w in enumerate((0.5, 0.4, 0.45)):
        box((w, 0.006, 0.05), (0, -0.356, 0.97 - i * 0.12), mat("lcdline", C["white"], emit=(0.9, 0.95, 1, 1), emit_strength=1.5))
    # Terminal screws top and bottom.
    for x in (-0.28, 0, 0.28):
        cyl(0.07, 0.04, (x, -0.1, 1.34), mat("screw", C["metal"], metallic=1, rough=0.3))
        box((0.1, 0.014, 0.014), (x, -0.1, 1.362), mat("slot", C["ink"]))
        cyl(0.07, 0.04, (x, -0.1, -0.0), mat("screw", C["metal"], metallic=1, rough=0.3))
    box((0.7, 0.012, 0.12), (0, -0.335, 0.3), mat("din_label", C["light"]))
    _led((0.32, -0.34, 0.5), "green")


def icon_psu24():
    m_metal = mat("psumetal", C["metal"], metallic=0.8, rough=0.35)
    box((1.5, 0.95, 0.85), (0, 0, 0.45), m_metal, bevel=0.02)
    m_hole = mat("psuvent", C["ink"])
    for i in range(9):
        box((0.06, 0.55, 0.012), (-0.54 + i * 0.135, 0.0, 0.879), m_hole)
    for i in range(6):
        box((0.012, 0.5, 0.05), (0.752, 0, 0.7 - i * 0.1), m_hole)
    # Front terminal strip with blocks.
    box((1.4, 0.04, 0.3), (0, -0.49, 0.3), mat("psufront", C["graphite"], rough=0.5))
    _front_terminals(-0.4, -0.5, 0.3, 3)
    _front_terminals(0.4, -0.5, 0.3, 3)
    box((0.2, 0.012, 0.12), (0, -0.505, 0.62), mat("psulabel", C["light"]))
    _led((-0.5, -0.49, 0.65), "green")
    cyl(0.04, 0.02, (0.5, -0.49, 0.65), mat("trim", C["gold"], metallic=1, rough=0.3), rot=(math.radians(90), 0, 0), verts=16)


def icon_gateway():
    box((1.4, 0.8, 0.9), (0, 0, 0.45), mat("gwbody", C["graphite"], rough=0.45), bevel=0.04)
    box((1.3, 0.02, 0.38), (0, -0.405, 0.45), mat("gwpanel", C["black"], rough=0.4))
    # Green terminal rows on top front and bottom front edges.
    m_t = mat("term", C["terminal_green"], rough=0.5)
    for z in (0.78, 0.12):
        w = 1.2
        box((w, 0.2, 0.16), (0, -0.33, z), m_t, bevel=0.01)
        for i in range(7):
            cx = -w / 2 + 0.1 + i * 0.167
            cyl(0.04, 0.02, (cx, -0.33, z + 0.085), mat("screw", C["metal"], metallic=1, rough=0.3), verts=16)
    # LEDs and a small label.
    for i, k in enumerate(("green", "amber", "green", "red")):
        _led((-0.4 + i * 0.14, -0.425, 0.5), k, 0.028)
    box((0.35, 0.01, 0.1), (0.3, -0.42, 0.48), mat("gwlabel", C["grey"]))
    box((0.2, 0.012, 0.07), (0.3, -0.425, 0.36), mat("gwport", C["metal"], metallic=1, rough=0.3))


def icon_mcb(on):
    box((0.5, 0.8, 1.6), (0, 0, 0.8), mat("mcbbody", C["white"], rough=0.4), bevel=0.03)
    # Darker front window and ridge.
    box((0.42, 0.02, 0.5), (0, -0.405, 0.8), mat("mcbwin", C["light"], rough=0.4))
    box((0.34, 0.1, 0.16), (0, -0.4, 0.8), mat("mcbslot", C["ink"]))
    z = 1.0 if on else 0.6
    box((0.2, 0.18, 0.28), (0, -0.4, z), mat("lever", C["black"], rough=0.35), bevel=0.02)
    # Top and bottom screw terminals.
    for zz in (1.62, -0.02):
        cyl(0.1, 0.04, (0, -0.1, zz), mat("screw", C["metal"], metallic=1, rough=0.3))
    box((0.3, 0.012, 0.12), (0, -0.405, 1.3), mat("mcblabel", C["light"]))
    if not on:
        box((0.18, 0.012, 0.1), (0, -0.405, 0.3), mat("mcbred", C["red"], emit=(1, 0.1, 0.05, 1), emit_strength=1.0))
    else:
        box((0.18, 0.012, 0.1), (0, -0.405, 0.3), mat("mcbgrey", C["grey"]))


def icon_mcb_on():
    icon_mcb(True)


def icon_mcb_off():
    icon_mcb(False)


def _blades(y, n=7, r_in=0.14, r_out=0.64, m=None):
    from mathutils import Matrix
    m = m or mat("blade", (0.3, 0.32, 0.36, 1), rough=0.4)
    rc = (r_in + r_out) / 2 + 0.04
    half = (r_out - r_in) / 2
    for k in range(n):
        a = 2 * math.pi * k / n
        o = sphere(1.0, (rc * math.cos(a), y, rc * math.sin(a)), m, scale=(half, 0.025, 0.2))
        rot = Matrix.Rotation(-a, 3, "Y") @ Matrix.Rotation(math.radians(28), 3, "X")
        o.rotation_euler = rot.to_euler()
    cyl(r_in + 0.03, 0.12, (0, y, 0), mat("hub", C["black"], rough=0.35), rot=(math.radians(90), 0, 0))
    cyl(0.06, 0.02, (0, y - 0.07, 0), mat("hubcap", C["grey"], metallic=0.5, rough=0.4), rot=(math.radians(90), 0, 0))


def icon_fan():
    m_f = mat("fanframe", (0.17, 0.18, 0.2, 1), rough=0.5)
    s, t = 1.5, 0.34
    r_hole = 0.68
    # Square frame = block with a round hole cut out.
    frame_o = box((s, t, s), (0, 0, 0.75), m_f)
    cutter = cyl(r_hole, t + 0.2, (0, 0, 0.75), m_f, rot=(math.radians(90), 0, 0), verts=48)
    mod = frame_o.modifiers.new("hole", "BOOLEAN")
    mod.operation = "DIFFERENCE"
    mod.object = cutter
    mod.solver = "EXACT"
    bpy.context.view_layer.objects.active = frame_o
    bpy.ops.object.modifier_apply(modifier="hole")
    bpy.data.objects.remove(cutter, do_unlink=True)
    # Corner screw holes.
    for x in (-0.6, 0.6):
        for z in (0.15, 1.35):
            cyl(0.05, 0.02, (x, -0.17, z), mat("fanhole", C["ink"]), rot=(math.radians(90), 0, 0), verts=16)
    # Blades, lifted to the centre of the frame.
    ob = bpy.context.scene.objects
    before = set(ob)
    _blades(-0.02)
    for o in set(bpy.context.scene.objects) - before:
        o.location.z += 0.75


def icon_fan_blade():
    _blades(0.0, r_in=0.12, r_out=0.66)


def icon_md02():
    box((1.0, 0.55, 1.25), (0, 0, 0.7), mat("md02body", (0.9, 0.87, 0.78, 1), rough=0.5), bevel=0.04)
    # Vent grille on the upper front.
    for i in range(8):
        box((0.7, 0.012, 0.035), (0, -0.28, 1.17 - i * 0.075), mat("md02vent", C["ink"]))
    box((0.8, 0.012, 0.06), (0, -0.282, 0.52), mat("md02label", C["white"]))
    # Terminal block at the bottom.
    box((0.96, 0.4, 0.2), (0, -0.02, 0.0), mat("term", C["terminal_green"], rough=0.5), bevel=0.01)
    for i in range(4):
        cx = -0.36 + i * 0.24
        cyl(0.07, 0.02, (cx, -0.23, 0.0), mat("screw", C["metal"], metallic=1, rough=0.3), rot=(math.radians(90), 0, 0), verts=16)
        box((0.1, 0.01, 0.014), (cx, -0.242, 0.0), mat("slot", C["ink"]))
    _led((0.38, -0.282, 0.4), "green", 0.025)


def icon_rack():
    W, D, H = 1.2, 0.9, 2.0
    m_frame = mat("rackframe", C["black"], rough=0.45)
    m_inner = mat("rackinner", C["ink"], rough=0.6)
    # Cabinet shell: back/sides/top/bottom plus posts, front left open for the units.
    box((W, D, 0.08), (0, 0, 0.04), m_frame, bevel=0.01)
    box((W, D, 0.08), (0, 0, H - 0.04), m_frame, bevel=0.01)
    for x in (-W / 2 + 0.03, W / 2 - 0.03):
        box((0.06, D, H), (x, 0, H / 2), m_frame, bevel=0.01)
    box((W, 0.04, H), (0, D / 2 - 0.02, H / 2), m_inner)
    for x in (-W / 2 + 0.08, W / 2 - 0.08):
        box((0.05, 0.05, H - 0.1), (x, -D / 2 + 0.03, H / 2), mat("rackpost", C["graphite"], rough=0.4))
    # Plinth feet.
    for x in (-0.38, 0.38):
        box((0.1, 0.1, 0.05), (x, -0.4, 0.0), mat("foot", C["ink"]))
    m_unit = mat("rackunit", C["graphite"], rough=0.4)
    m_bezel = mat("rackbezel", C["black"], rough=0.4)
    m_vent = mat("vent", C["ink"])
    y = -D / 2 + 0.02
    uw = W - 0.2
    z = 0.2
    layout = [("1u", "green"), ("2u", "blue"), ("1u", "green"), ("1u", "green"), ("2u", "blue"),
              ("1u", "green"), ("blank", None), ("2u", "green"), ("1u", "blue")]
    for kind, led in layout:
        h = {"1u": 0.17, "2u": 0.34, "blank": 0.17}[kind]
        gap = 0.03
        zc = z + h / 2
        if kind == "blank":
            box((uw, 0.03, h), (0, y, zc), m_bezel)
            for i in range(3):
                box((uw * 0.8, 0.012, 0.018), (0, y - 0.02, zc - 0.045 + i * 0.045), m_vent)
        else:
            box((uw, 0.04, h), (0, y, zc), m_unit, bevel=0.008)
            # Vent slots on the left.
            n = 3 if kind == "1u" else 6
            for i in range(n):
                box((0.26, 0.012, 0.014), (-0.28, y - 0.026, zc + (i - (n - 1) / 2) * (h - 0.05) / max(n - 1, 1)), m_vent)
            box((0.3, 0.012, h * 0.45), (0.0, y - 0.026, zc), m_bezel)
            _led((0.32, y - 0.03, zc + h * 0.18), led, 0.018)
            _led((0.38, y - 0.03, zc + h * 0.18), "green" if led == "blue" else "amber", 0.018)
        z += h + gap


ICONS = {
    "pln": icon_pln,
    "adaptor": icon_adaptor,
    "charger": icon_charger,
    "ina219": icon_ina219,
    "relay": icon_relay,
    "baterai": icon_battery,
    "beban-on": icon_beban_on,
    "beban-off": icon_beban_off,
    "esp32": icon_esp32,
    "lcd": icon_lcd,
    "ups": icon_ups,
    "pzem": icon_pzem,
    "psu24": icon_psu24,
    "gateway": icon_gateway,
    "mcb-on": icon_mcb_on,
    "mcb-off": icon_mcb_off,
    "fan": icon_fan,
    "fan-blade": icon_fan_blade,
    "md02": icon_md02,
    "rack": icon_rack,
}

# Icons rendered with a straight-on (non-isometric) camera, looking along +y.
FLAT = {"fan-blade"}

# ---------------------------------------------------------------- scene


def setup_scene():
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_EEVEE"
    sc.render.resolution_x = SIZE
    sc.render.resolution_y = SIZE
    sc.render.film_transparent = True
    sc.render.image_settings.file_format = FORMAT
    sc.render.image_settings.color_mode = "RGBA"
    if FORMAT == "WEBP":
        sc.render.image_settings.quality = 90
    try:
        sc.eevee.taa_render_samples = 32
    except AttributeError:
        pass
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.look = "None"
    # Outline: helps the icons read on both light and dark dashboards.
    sc.render.use_freestyle = True
    sc.render.line_thickness_mode = "ABSOLUTE"
    sc.render.line_thickness = max(1.0, SIZE / 400)
    vl = sc.view_layers[0]
    vl.use_freestyle = True
    ls = vl.freestyle_settings.linesets[0] if vl.freestyle_settings.linesets else vl.freestyle_settings.linesets.new("outline")
    ls.select_by_visibility = True
    ls.select_silhouette = True
    ls.select_border = True
    ls.select_crease = False
    ls.linestyle.color = (0.07, 0.1, 0.14)
    ls.linestyle.thickness = 1.0
    world = sc.world or bpy.data.worlds.new("World")
    sc.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.55, 0.6, 0.66, 1)
    bg.inputs["Strength"].default_value = 0.9


def add_lights_and_camera():
    sun = bpy.data.lights.new("key", "SUN")
    sun.energy = 3.2
    so = bpy.data.objects.new("key", sun)
    so.rotation_euler = (math.radians(50), math.radians(10), math.radians(25))
    bpy.context.collection.objects.link(so)
    fill = bpy.data.lights.new("fill", "SUN")
    fill.energy = 0.9
    fo = bpy.data.objects.new("fill", fill)
    fo.rotation_euler = (math.radians(65), 0, math.radians(-120))
    bpy.context.collection.objects.link(fo)
    cam = bpy.data.cameras.new("cam")
    cam.type = "ORTHO"
    co = bpy.data.objects.new("cam", cam)
    bpy.context.collection.objects.link(co)
    bpy.context.scene.camera = co
    return co


def frame(cam_obj, margin=1.12, flat=False):
    # Measure real geometry: curve bounding boxes include Bezier handles and are far too large.
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    pts = []
    for o in bpy.context.scene.objects:
        if o.type in {"MESH", "CURVE", "FONT"}:
            ev = o.evaluated_get(dg)
            me = ev.to_mesh()
            pts += [ev.matrix_world @ v.co for v in me.vertices]
            ev.to_mesh_clear()
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    center = (lo + hi) / 2
    # Classic isometric view: 45 degree turn, camera tilted about 54.7 degrees from vertical.
    if flat:
        cam_obj.rotation_euler = (math.radians(90), 0, 0)  # front view, looks along +y
    else:
        cam_obj.rotation_euler = (math.radians(54.736), 0, math.radians(45))
    bpy.context.view_layer.update()
    direction = cam_obj.matrix_world.to_quaternion() @ Vector((0, 0, 1))
    cam_obj.location = center + direction * 30
    bpy.context.view_layer.update()
    inv = cam_obj.matrix_world.inverted()
    loc = [inv @ p for p in pts]
    xs = [p.x for p in loc]
    ys = [p.y for p in loc]
    w = max(xs) - min(xs)
    h = max(ys) - min(ys)
    # Re-centre in camera space so the object sits in the middle of the frame.
    shift = cam_obj.matrix_world.to_quaternion() @ Vector(((max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2, 0))
    cam_obj.location += shift
    cam_obj.data.ortho_scale = max(w, h) * margin
    cam_obj.data.clip_end = 100


def main():
    import os

    os.makedirs(OUT_DIR, exist_ok=True)
    for name, build in ICONS.items():
        if ONLY and name not in ONLY:
            continue
        clear()
        _mats.clear()
        setup_scene()
        cam = add_lights_and_camera()
        build()
        frame(cam, flat=name in FLAT)
        bpy.context.scene.render.filepath = os.path.join(OUT_DIR, name + EXT)
        bpy.ops.render.render(write_still=True)
        print("ICON_DONE", name)


main()
