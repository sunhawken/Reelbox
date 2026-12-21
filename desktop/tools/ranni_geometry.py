"""Bake the supplied model's supported facial expression deltas at its saved frame.

Only the temporary Blender process is edited.  Keep active shape, geometry
modifiers, weights and UVs; sample a bounded set of facial keys without copying
the hundreds of pose-corrective keys into the portable GLB.
"""
from array import array
import math
import bpy

FACE = {
    "Ranni Blink Left": "facs_cbs_EyeBlinkLeft_div2",
    "Ranni Blink Right": "facs_cbs_EyeBlinkRight_div2",
    "Ranni Smile Left": "facs_bs_MouthSmileLeft_div2",
    "Ranni Smile Right": "facs_bs_MouthSmileRight_div2",
    "Ranni Brow Down Left": "facs_BrowDownLeft",
    "Ranni Brow Down Right": "facs_BrowDownRight",
    "Ranni Jaw Open": "facs_cbs_JawOpen_div2",
    "Ranni Frown Left": "facs_bs_MouthFrownLeft_div2",
    "Ranni Frown Right": "facs_bs_MouthFrownRight_div2",
}
BODY_VARIANTS = {"Ranni Shape Forward": "Shaft Forward", "Ranni Shape Back": "Shaft Back",
                 "Ranni Shape Variant 1": "Dick Detail 1", "Ranni Shape Variant 2": "Dick Detail 2",
                 "Ranni Shape Variant 3": "Dick Detail 3"}
GHOST = {"Ghost Blink": "Eye Close", "Ghost Smile": "Smile 1",
         "Ghost Jaw Open": "Mouth Open 1", "Ghost Frown": "Frow 1"}

def part_for(name):
    n = name.lower()
    if 'ghost' in n: return 'Ghost accessories'
    if 'hat' in n: return 'Hat'
    if 'mant' in n or 'cape' in n: return 'Cape'
    if 'hair' in n: return 'Hair'
    if 'ring' in n: return 'Ring'
    if 'lash' in n or 'brow' in n: return 'Lashes / brows'
    if 'head pattern' in n: return 'Face markings'
    return ''

def expression_keys(obj):
    if 'ghost' in obj.name.lower():
        return GHOST
    if obj.name.lower().startswith('ranni 8.1') and 'combine' in obj.name.lower():
        return {**FACE, **BODY_VARIANTS}
    return FACE

def coords(mesh):
    v = array('f', [0.0]) * (3 * len(mesh.vertices))
    mesh.vertices.foreach_get('co', v)
    return v

def update(obj):
    if obj.data.shape_keys:
        obj.data.shape_keys.update_tag()
    obj.data.update()
    bpy.context.view_layer.update()

def sample(obj, depsgraph, baseline, key, target=1.0):
    # Temporarily suspend only this key's driver. Other saved shape values are
    # left intact. No driver scripts are executed by the converter.
    animation = obj.data.shape_keys.animation_data
    path = key.path_from_id('value')
    drivers = [(fc, fc.mute) for fc in animation.drivers if fc.data_path == path] if animation else []
    original = key.value
    result = None
    try:
        for fc, _ in drivers:
            fc.mute = True
        key.value = min(target, key.slider_max)
        update(obj)
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh(preserve_all_data_layers=False, depsgraph=depsgraph)
        try:
            if mesh and len(mesh.vertices) * 3 == len(baseline):
                candidate = coords(mesh)
                if all(math.isfinite(x) for x in candidate) and any(abs(x-y)>1e-7 for x,y in zip(candidate,baseline)):
                    result = candidate
        finally:
            evaluated.to_mesh_clear()
    finally:
        key.value = original
        for fc, muted in drivers:
            fc.mute = muted
        update(obj)
    return result

def bake_geometry(objects, expression_objects):
    """Evaluate non-armature modifiers and sample supported morphs *before*
    replacing any source mesh, so dependencies see the original geometry."""
    meshes = sorted((o for o in objects if o.type == 'MESH'), key=lambda o:o.name)
    baked = []
    for obj in meshes:
        armatures = [(mod, mod.show_viewport) for mod in obj.modifiers if mod.type == 'ARMATURE']
        print('REELBOX: Baking geometry: ' + obj.name, flush=True)
        try:
            for mod, _ in armatures:
                mod.show_viewport = False
            update(obj)
            dg = bpy.context.evaluated_depsgraph_get()
            evaluated = obj.evaluated_get(dg)
            mesh = bpy.data.meshes.new_from_object(evaluated, preserve_all_data_layers=True, depsgraph=dg)
            if mesh is None or not len(mesh.vertices):
                if mesh:
                    bpy.data.meshes.remove(mesh)
                print('REELBOX: Empty evaluated mesh skipped: ' + obj.name, flush=True)
                continue
            mesh.name = obj.data.name + ' (Reelbox evaluated)'
            targets = []
            keys = obj.data.shape_keys
            if obj in expression_objects and keys and keys.use_relative:
                base = coords(mesh)
                for label, name in expression_keys(obj).items():
                    key = keys.key_blocks.get(name)
                    if not key or abs(key.value - key.slider_max) < 1e-5:
                        continue
                    result = sample(obj,dg,base,key)
                    if result is not None:
                        targets.append((label,result))
            baked.append((obj,mesh,targets))
        finally:
            for mod, enabled in armatures:
                mod.show_viewport = enabled
            update(obj)
    morph_count=0
    for obj, mesh, targets in baked:
        # Keep the object, parent, local/world transform and vertex group names;
        # mesh vertex deform weights are copied by new_from_object.
        obj.data = mesh
        for mod in list(obj.modifiers):
            if mod.type != 'ARMATURE':
                obj.modifiers.remove(mod)
        if targets:
            obj.shape_key_add(name='Reelbox saved shape', from_mix=False)
            for label, values in targets:
                shape=obj.shape_key_add(name=label,from_mix=False)
                shape.data.foreach_set('co',values)
                shape.value=0.0
                morph_count+=1
    bpy.context.view_layer.update()
    print('REELBOX: Retained %d evaluated meshes with %d facial morph targets' % (len(baked),morph_count),flush=True)
    return morph_count
