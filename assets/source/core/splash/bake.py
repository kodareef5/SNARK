# The splash flipbook's simulation and renders (BRIEF.md beside this file): a body dropped into a pool, simulated by
# Mantaflow and drawn from the side by Cycles with an orthographic camera, every frame as four plain pictures in EXR.
# Each variant of the set is a run with its own settings:
#
#   blender -b --python bake.py -- --out DIR --stage sim [--kind plunge|slap] [--shape sphere|capsule|box]
#       [--size L] [--speed V] [--seed N] [--res 64] [--upres 1] [--fps 24] [--frames 64]
#   blender -b --python bake.py -- --out DIR --stage render [--size-px 256] [--samples 16]
#
# `sim` builds the scene, bakes the liquid, its mesh and its spray into DIR/cache and saves DIR/scene.blend and its
# settings in DIR/settings.json; `render` opens that file and writes DIR/frames/<pass>_<k>.exr for k from 0 (the frame
# the body meets the water) and DIR/extent.json. assemble.py makes the atlases from the frames. Everything is made
# here: no third-party art.
#
# Every length is in L, the body's size (a ball's radius, a hull's half width): the pool, the domain and the camera's
# square (VIEW × L) grow with it, so a variant's pictures are of the same share of its square at any L.
#
# The passes, all emission so no light is baked in:
#   look    rgb the camera-space normal × 0.5 + 0.5, alpha what covers (the liquid above the water and the spray)
#   white   rgb how aerated: drops in the air WHITE_DROPS, the body of water WHITE_BODY
#   thick   rgb exp(-metres of water along the ray), seen against white, for the thickness
# The motion between frames is found from the pictures (assemble.py).
import argparse
import json
import math
import os
import random
import sys

import bpy

ap = argparse.ArgumentParser()
ap.add_argument("--out", required=True)
ap.add_argument("--stage", choices=["sim", "render", "all"], default="all")
ap.add_argument("--kind", choices=["plunge", "slap"], default="plunge")
ap.add_argument("--shape", choices=["sphere", "capsule", "box"], default="sphere")
ap.add_argument("--size", type=float, default=1.0, help="L, metres: a ball's radius, a hull's half width")
ap.add_argument("--speed", type=float, default=10.8, help="metres a second in (10.8 is a drop of 6 m)")
ap.add_argument("--seed", type=int, default=1)
ap.add_argument("--res", type=int, default=64)
ap.add_argument("--upres", type=int, default=1)
ap.add_argument("--fps", type=int, default=20)
ap.add_argument("--frames", type=int, default=64)
ap.add_argument("--size-px", dest="px", type=int, default=256)
ap.add_argument("--samples", type=int, default=16)
ap.add_argument("--spray", type=int, default=0, help="Mantaflow's spray, which hovers like mist: the game's own drops are used")
ap.add_argument("--view", type=float, default=8.0, help="the camera's square, in L")
ap.add_argument("--only", default="", help="render only these frames, comma separated")
args = ap.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])

OUT = os.path.abspath(args.out)
CACHE = os.path.join(OUT, "cache")
BLEND = os.path.join(OUT, "scene.blend")
SETTINGS = os.path.join(OUT, "settings.json")

L = args.size
# The body slows as it goes in over this many seconds; a slapping hull floats, so it stops within SLAP_SINK × L.
SLOWS = 0.3
SLAP_SINK = 0.35
# The pool and the domain, in L; the water's surface is z = 0.
HALF = 4.5 * L
FLOOR = -4.0 * L
TOP = 6.5 * L
# The frame the body meets the water. One frame before, its foot is one frame's travel above.
HIT = 3
# What is drawn: water over SHOW_LOW above the surface and within SHOW_OUT of the middle, metres.
SHOW_LOW = (0.08 * L, 0.3 * L)
SHOW_OUT = (3.2 * L, 3.8 * L)
SPRAY_SIZE = 0.012
WHITE_DROPS, WHITE_BODY = 0.85, 0.15
# The spray's speed, in Mantaflow's own units for its particles, under which it is gone and over which it is whole.
SPRAY_SLOW = (0.06, 0.12)
# The seed's turn of the body, its tilt, its place off the middle and its speed, so two seeds differ.
# Seed 0 is the body as asked, square and in the middle.
rng = random.Random(args.seed)
still = args.seed == 0
YAW = 0.0 if still else rng.uniform(0, math.pi)
TILT = (0.0, 0.0) if still else (rng.uniform(-0.1, 0.1), rng.uniform(-0.1, 0.1))
OFF = (0.0, 0.0) if still else (rng.uniform(-0.05, 0.05) * L, rng.uniform(-0.05, 0.05) * L)
SPEED = args.speed * (1.0 if still else rng.uniform(0.95, 1.05))


def half_height():
    """How far the body's foot is under its middle, in metres."""
    if args.kind == "slap":
        return 0.3 * L
    return {"sphere": 1.0, "capsule": 0.6, "box": 0.7}[args.shape] * L


def body_height(frame):
    t = (frame - HIT) / args.fps
    h = half_height()
    if t < 0:
        return h - SPEED * t
    if args.kind == "slap":
        slows = SLAP_SINK * L / SPEED
        return h - SPEED * slows * (1 - math.exp(-t / slows))
    return h - SPEED * SLOWS * (1 - math.exp(-t / SLOWS))


def make_body():
    """The body, centred on its origin: a ball, a lying capsule (a long animal), a box (a car), or a flat hull."""
    if args.kind == "slap":
        bpy.ops.mesh.primitive_cube_add(size=2)
        o = bpy.context.active_object
        o.scale = (2.5 * L, L, 0.3 * L)
    elif args.shape == "sphere":
        bpy.ops.mesh.primitive_uv_sphere_add(radius=L, segments=48, ring_count=24)
        o = bpy.context.active_object
    elif args.shape == "capsule":
        bpy.ops.mesh.primitive_uv_sphere_add(radius=1, segments=48, ring_count=24)
        o = bpy.context.active_object
        o.scale = (1.6 * L, 0.6 * L, 0.6 * L)
    else:
        bpy.ops.mesh.primitive_cube_add(size=2)
        o = bpy.context.active_object
        o.scale = (2.2 * L, L, 0.7 * L)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    o.rotation_euler = (TILT[0], TILT[1], YAW)
    return o


def box(name, x0, x1, y0, y1, z0, z1):
    bpy.ops.mesh.primitive_cube_add(size=2, location=((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2))
    o = bpy.context.active_object
    o.name = name
    o.scale = ((x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return o


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = args.fps
    scene.frame_start = 1
    scene.frame_end = HIT + args.frames + 1
    scene.gravity = (0, 0, -9.81)
    scene.unit_settings.system = "METRIC"

    domain = box("domain", -HALF, HALF, -HALF, HALF, FLOOR, TOP)
    pool = box("pool", -HALF - 0.1, HALF + 0.1, -HALF - 0.1, HALF + 0.1, FLOOR - 0.1, 0.0)
    ball = make_body()
    ball.name = "ball"
    for f in range(scene.frame_start, scene.frame_end + 1):
        ball.location = (OFF[0], OFF[1], body_height(f))
        ball.keyframe_insert("location", frame=f)
    for fc in ball.animation_data.action.fcurves if hasattr(ball.animation_data.action, "fcurves") else []:
        for k in fc.keyframe_points:
            k.interpolation = "LINEAR"

    m = pool.modifiers.new("fluid", "FLUID")
    m.fluid_type = "FLOW"
    fs = m.flow_settings
    fs.flow_type = "LIQUID"
    fs.flow_behavior = "GEOMETRY"
    fs.flow_source = "MESH"
    fs.surface_distance = 0.0

    m = ball.modifiers.new("fluid", "FLUID")
    m.fluid_type = "EFFECTOR"
    es = m.effector_settings
    es.effector_type = "COLLISION"
    es.use_effector = True
    es.subframes = 2
    es.surface_distance = 0.0

    m = domain.modifiers.new("fluid", "FLUID")
    m.fluid_type = "DOMAIN"
    ds = m.domain_settings
    ds.domain_type = "LIQUID"
    ds.resolution_max = args.res
    ds.cache_directory = CACHE
    ds.cache_type = "ALL"
    ds.cache_frame_start = scene.frame_start
    ds.cache_frame_end = scene.frame_end
    ds.cache_data_format = "OPENVDB"
    ds.openvdb_data_depth = "16"
    ds.use_collision_border_top = False
    ds.use_adaptive_timesteps = True
    ds.timesteps_min = 2
    ds.timesteps_max = 10
    ds.cfl_condition = 1.5
    ds.use_fractions = True
    ds.use_mesh = True
    ds.mesh_scale = args.upres
    ds.mesh_generator = "IMPROVED"
    ds.mesh_particle_radius = 2.2
    ds.mesh_smoothen_pos = 1
    ds.mesh_smoothen_neg = 1
    ds.use_speed_vectors = True
    ds.use_spray_particles = bool(args.spray)
    ds.sndparticle_combined_export = "OFF"
    ds.sndparticle_potential_min_wavecrest = 1.0
    ds.sndparticle_potential_max_wavecrest = 6.0
    ds.sndparticle_potential_min_energy = 0.5
    ds.sndparticle_potential_max_energy = 4.0
    ds.sndparticle_sampling_wavecrest = 120
    ds.sndparticle_life_min = 6.0
    ds.sndparticle_life_max = 14.0
    ds.sndparticle_boundary = "DELETE"
    ball.hide_render = True
    pool.hide_render = True
    return scene, domain


def sim():
    scene, domain = build()
    os.makedirs(CACHE, exist_ok=True)
    bpy.context.view_layer.objects.active = domain
    domain.select_set(True)
    with bpy.context.temp_override(object=domain, active_object=domain, selected_objects=[domain], scene=scene):
        bpy.ops.fluid.bake_all()
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
    with open(SETTINGS, "w") as f:
        json.dump({**vars(args), "speed_in": SPEED, "yaw": YAW, "tilt": TILT}, f, indent=1)
    print("bake: saved", BLEND)


def node(tree, kind, **values):
    n = tree.nodes.new(kind)
    for k, v in values.items():
        setattr(n, k, v)
    return n


def shown_factor(tree, position_socket):
    """1 where the water is drawn: over the surface and within SHOW_OUT of the middle."""
    sep = node(tree, "ShaderNodeSeparateXYZ")
    tree.links.new(position_socket, sep.inputs[0])
    low = node(tree, "ShaderNodeMapRange", interpolation_type="SMOOTHSTEP")
    low.inputs["From Min"].default_value, low.inputs["From Max"].default_value = SHOW_LOW
    tree.links.new(sep.outputs["Z"], low.inputs["Value"])
    flat = node(tree, "ShaderNodeCombineXYZ")
    tree.links.new(sep.outputs["X"], flat.inputs["X"])
    tree.links.new(sep.outputs["Y"], flat.inputs["Y"])
    length = node(tree, "ShaderNodeVectorMath", operation="LENGTH")
    tree.links.new(flat.outputs[0], length.inputs[0])
    out = node(tree, "ShaderNodeMapRange", interpolation_type="SMOOTHSTEP")
    out.inputs["From Min"].default_value, out.inputs["From Max"].default_value = SHOW_OUT
    out.inputs["To Min"].default_value, out.inputs["To Max"].default_value = 1.0, 0.0
    tree.links.new(length.outputs["Value"], out.inputs["Value"])
    both = node(tree, "ShaderNodeMath", operation="MULTIPLY")
    tree.links.new(low.outputs["Result"], both.inputs[0])
    tree.links.new(out.outputs["Result"], both.inputs[1])
    return both.outputs[0]


def surface(mat, mode, spray):
    """Rebuilds `mat` for pass `mode`; `spray` is the drops' material, white and with no water of their own to see through."""
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    out = node(tree, "ShaderNodeOutputMaterial")
    geo = node(tree, "ShaderNodeNewGeometry")
    shown = shown_factor(tree, geo.outputs["Position"])
    if spray:
        # Mantaflow's spray slows to a hover like mist: what has slowed is not drawn.
        speed = node(tree, "ShaderNodeVectorMath", operation="LENGTH")
        tree.links.new(node(tree, "ShaderNodeParticleInfo").outputs["Velocity"], speed.inputs[0])
        moving = node(tree, "ShaderNodeMapRange", interpolation_type="SMOOTHSTEP")
        moving.inputs["From Min"].default_value, moving.inputs["From Max"].default_value = SPRAY_SLOW
        tree.links.new(speed.outputs["Value"], moving.inputs["Value"])
        both = node(tree, "ShaderNodeMath", operation="MULTIPLY")
        tree.links.new(shown, both.inputs[0])
        tree.links.new(moving.outputs["Result"], both.inputs[1])
        shown = both.outputs[0]
    clear = node(tree, "ShaderNodeBsdfTransparent")
    if mode == "thick":
        tree.links.new(clear.outputs[0], out.inputs["Surface"])
        if not spray:
            vol = node(tree, "ShaderNodeVolumeAbsorption")
            vol.inputs["Density"].default_value = 1.0
            vol.inputs["Color"].default_value = (0, 0, 0, 1)
            tree.links.new(vol.outputs[0], out.inputs["Volume"])
        return
    glow = node(tree, "ShaderNodeEmission")
    glow.inputs["Strength"].default_value = 1.0
    if mode == "look":
        turn = node(tree, "ShaderNodeVectorTransform", vector_type="NORMAL", convert_from="WORLD", convert_to="CAMERA")
        tree.links.new(geo.outputs["Normal"], turn.inputs[0])
        half = node(tree, "ShaderNodeVectorMath", operation="MULTIPLY_ADD")
        half.inputs[1].default_value = (0.5, 0.5, 0.5)
        half.inputs[2].default_value = (0.5, 0.5, 0.5)
        tree.links.new(turn.outputs[0], half.inputs[0])
        tree.links.new(half.outputs[0], glow.inputs["Color"])
    else:
        w = WHITE_DROPS if spray else WHITE_BODY
        glow.inputs["Color"].default_value = (w, w, w, 1)
    mix = node(tree, "ShaderNodeMixShader")
    tree.links.new(shown, mix.inputs["Fac"])
    tree.links.new(clear.outputs[0], mix.inputs[1])
    tree.links.new(glow.outputs[0], mix.inputs[2])
    tree.links.new(mix.outputs[0], out.inputs["Surface"])


def render():
    bpy.ops.wm.open_mainfile(filepath=BLEND)
    scene = bpy.context.scene
    domain = bpy.data.objects["domain"]
    frames = os.path.join(OUT, "frames")
    os.makedirs(frames, exist_ok=True)

    # The spray as small balls, one per particle, where the bake made any.
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=1.0, location=(0, 0, -50))
    dot = bpy.context.active_object
    dot.name = "spray-dot"
    dot.hide_render = False
    water = bpy.data.materials.new("water")
    spray = bpy.data.materials.new("spray")
    domain.data.materials.clear()
    domain.data.materials.append(water)
    dot.data.materials.append(spray)
    systems = [ps for ps in domain.particle_systems]
    for ps in systems:
        st = ps.settings
        # The liquid's own particles are inside its mesh or under the water; the spray is drawn.
        if ps.name != "Spray":
            st.render_type = "NONE"
            continue
        st.render_type = "OBJECT"
        st.instance_object = dot
        st.particle_size = SPRAY_SIZE
        st.size_random = 0.5
    domain.show_instancer_for_render = True
    print("render: particle systems", [ps.name for ps in systems])

    cam_data = bpy.data.cameras.new("side")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = args.view * L
    cam_data.clip_start = 0.1
    cam_data.clip_end = 100 * L
    cam = bpy.data.objects.new("side", cam_data)
    scene.collection.objects.link(cam)
    # Looking along +y, its bottom edge a little under the water.
    cam.location = (0, -40 * L, args.view * L / 2 - 0.15 * L)
    cam.rotation_euler = (math.pi / 2, 0, 0)
    scene.camera = cam

    world = bpy.data.worlds.new("plain")
    world.use_nodes = True
    scene.world = world
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")

    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == "OPTIX"
    scene.cycles.device = "GPU"
    scene.cycles.samples = args.samples
    scene.cycles.use_denoising = False
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.max_bounces = 0
    scene.cycles.transparent_max_bounces = 128
    scene.cycles.volume_bounces = 0
    scene.cycles.caustics_reflective = False
    scene.cycles.caustics_refractive = False
    scene.render.resolution_x = scene.render.resolution_y = args.px
    scene.render.resolution_percentage = 100
    scene.render.use_motion_blur = False
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0
    scene.view_settings.gamma = 1
    scene.render.image_settings.file_format = "OPEN_EXR"
    scene.render.image_settings.color_depth = "16"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.exr_codec = "ZIP"

    extent = []
    wanted = [int(k) for k in args.only.split(",")] if args.only else range(args.frames)
    for k in wanted:
        scene.frame_set(HIT + k)
        # How far the drawn water reaches this frame, from the mesh.
        ev = domain.evaluated_get(bpy.context.evaluated_depsgraph_get())
        mesh = ev.to_mesh()
        top, wide, n = 0.0, 0.0, 0
        for v in mesh.vertices:
            x, y, z = v.co
            if z > SHOW_LOW[1] and math.hypot(x, y) < SHOW_OUT[0]:
                top = max(top, z)
                wide = max(wide, abs(x))
                n += 1
        ev.to_mesh_clear()
        sprays = sum(len(ps.particles) for ps in ev.particle_systems if ps.name == "Spray")
        extent.append({"frame": k, "top": round(top, 3), "wide": round(wide, 3), "vertices": n, "spray": sprays})
        print(f"render: frame {k} top {top:.2f} wide {wide:.2f} vertices {n} spray {sprays}", flush=True)
        for mode in ("look", "white", "thick"):
            surface(water, mode, False)
            surface(spray, mode, True)
            dot.hide_render = mode == "thick"
            scene.render.film_transparent = mode != "thick"
            bg.inputs["Color"].default_value = (1, 1, 1, 1)
            bg.inputs["Strength"].default_value = 1.0 if mode == "thick" else 0.0
            scene.cycles.samples = args.samples if mode != "thick" else max(4, args.samples // 2)
            scene.render.filepath = os.path.join(frames, f"{mode}_{k:03d}.exr")
            bpy.ops.render.render(write_still=True)
    with open(os.path.join(OUT, "extent.json"), "w") as f:
        json.dump({"view": args.view * L, "fps": args.fps, "size": L, "speed": SPEED, "kind": args.kind, "shape": args.shape, "seed": args.seed, "frames": extent}, f, indent=1)
    print("render: done")


if args.stage in ("sim", "all"):
    sim()
if args.stage in ("render", "all"):
    render()
