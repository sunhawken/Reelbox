"""Convert a local Blender scene to a viewer-ready GLB without saving the source.

Run with Blender in background mode, with auto-execution disabled:
blender -b --factory-startup --disable-autoexec input.blend --python-exit-code 1 \
  --python convert_blend.py -- output.glb --scope character
"""
import argparse
import os
import sys
import bpy
# Blender launches scripts with the source directory outside sys.path.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ranni_geometry import bake_geometry, part_for

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("output")
    parser.add_argument("--scope", choices=["character", "scene"], default="character")
    parser.add_argument("--texture-size", type=int, choices=[1024, 2048, 4096], default=2048)
    parser.add_argument("--animations", action="store_true", help="Export the saved active actions and NLA tracks (can take minutes)")
    parser.add_argument("--no-expressions", action="store_true", help="Use the simpler modifier export without sampled facial morphs")
    parser.add_argument("--frame-step", type=int, choices=[1,2,4,8], default=4)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    scene = bpy.context.scene
    layer = bpy.context.view_layer
    # In the Ranni 2.0 scene the character is in its own collection, with
    # several alternative meshes, proxy objects and a separate environment.
    # Select the saved, visible variant, never unhide alternatives or proxies.
    collection = bpy.data.collections.get("Ranni The Thicc 8.1")
    rig = bpy.data.objects.get("Ranni 8.1")
    is_ranni = collection is not None and rig is not None and rig.type == "ARMATURE"
    character = args.scope == "character" and is_ranni
    ranni_objects = set(collection.all_objects) if is_ranni else set()
    candidates = set(collection.all_objects) if character else set(layer.objects)
    def is_visible(o):
        return o.name in layer.objects and o.visible_get(view_layer=layer) and not o.hide_render
    objects = {o for o in candidates if o.type in {"MESH", "ARMATURE", "CURVE", "CURVES", "SURFACE", "FONT"} and is_visible(o)}
    if not any(o.type == "MESH" for o in objects):
        raise RuntimeError("No visible meshes in the selected Blender scene")
    # Include armatures and parent transforms even when rig controls themselves
    # are hidden. Do not select unrelated environment geometry in character mode.
    queue = list(objects)
    while queue:
        o = queue.pop()
        deps = [o.parent] + [m.object for m in o.modifiers if m.type == 'ARMATURE']
        for dep in deps:
            if dep and dep.name in layer.objects and dep not in objects and dep.type in {'ARMATURE', 'EMPTY'}:
                objects.add(dep)
                queue.append(dep)
    print("REELBOX: selected", len(objects), "objects;", "character" if character else "visible scene", flush=True)
    for o in layer.objects:
        try:
            o.select_set(False)
        except RuntimeError:
            pass
    # Blender selection restrictions (common on accessory collections) otherwise
    # silently drop visible objects from the glTF exporter.
    for c in bpy.data.collections:
        c.hide_select = False
    for o in objects:
        try:
            o.hide_select = False
            o.hide_set(False)
            o.select_set(True)
        except RuntimeError:
            pass

    print("REELBOX: preparing selected geometry", flush=True)
    # A temporary export collection is more reliable than selection alone
    # when rigs have bone-parented props and collection selection is locked.
    export_collection = bpy.data.collections.new("Reelbox export")
    scene.collection.children.link(export_collection)
    for o in objects:
        export_collection.objects.link(o)
    # Preserve the saved pose and geometry. Apply non-armature modifiers
    # (including masks and cloth's current evaluated state) while leaving
    # deformation bones/weights intact. Cap subdivision for real-time viewers.
    for o in objects:
        for mod in o.modifiers:
            if mod.type == "SUBSURF":
                mod.levels = min(mod.levels, 1)
    # Preserve native evaluated geometry with selected live facial shapes.
    # The source has hundreds of driven shape keys; only the explicit facial
    # channels are sampled to keep portable files within mobile memory budgets.
    deep = is_ranni and not args.no_expressions
    if is_ranni:
        rig['reelboxProfile']='ranni-2'
        for o in objects:
            if o.type=='MESH' and o in ranni_objects:
                o['reelboxProfile']='ranni-2'
                o['reelboxPart']=part_for(o.name)
    if deep:
        bake_geometry(objects, expression_objects=ranni_objects)
    # Avoid decoding all of the packed images. Only resize images used by the
    # selected meshes, and keep the original .blend completely untouched.
    materials = {slot.material for o in objects if o.type == 'MESH' for slot in o.material_slots if slot.material}
    images = set()
    seen = set()
    def visit(tree):
        if not tree or tree in seen:
            return
        seen.add(tree)
        for node in tree.nodes:
            if node.type == 'TEX_IMAGE' and node.image:
                images.add(node.image)
            elif node.type == 'GROUP':
                visit(node.node_tree)
    for material in materials:
        visit(material.node_tree)
    for im in images:
        w, h = im.size
        if im.source == 'FILE' and w and h and max(w, h) > args.texture_size:
            scale = args.texture_size / max(w, h)
            im.scale(max(1, round(w * scale)), max(1, round(h * scale)))
    bpy.context.view_layer.update()
    print("REELBOX: exporting", len(materials), "materials and", len(images), "referenced images", flush=True)
    options = dict(filepath=os.path.abspath(args.output), export_format='GLB',
                   use_selection=False, collection=export_collection.name, export_apply=not deep, export_skins=True,
                   export_extras=True, export_morph=deep, export_morph_normal=deep, export_morph_animation=False, export_animations=args.animations, export_animation_mode="ACTIVE_ACTIONS", export_frame_step=args.frame_step, export_frame_range=True,
                   export_rest_position_armature=False, export_def_bones=False,
                   export_image_format='AUTO', export_image_quality=90)
    # Compatibility with Blender's older glTF exporter.
    supported = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    result = bpy.ops.export_scene.gltf(**{k:v for k,v in options.items() if k in supported})
    if 'FINISHED' not in result or not os.path.isfile(args.output):
        raise RuntimeError("Blender did not create a GLB")
    print("REELBOX: finished", flush=True)

if __name__ == '__main__':
    main()
