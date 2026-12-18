# Reelbox

A pocket FBX / GLB viewer for Android that doubles as an auto-cinema live wallpaper maker.

**Download:** grab `Reelbox.apk` from the [latest release](../../releases/latest), open it on your phone, and allow installs from that source when Android asks.

## What it does
- Opens FBX, GLB/GLTF and Blender .blend files (meshes, UDIM tiles, Principled textures; rig widgets and render-hidden collections are skipped), or a ZIP containing the model and its textures (missing textures are listed by name)
- Import ZIP button, plus a From Downloads list that shows ZIPs/models in your Downloads folder for one-tap import (asks for All files access once)
- Tap a .zip / .fbx / .glb in your file manager (or share it) and pick Reelbox — it opens and loads straight away
- Adds separate animation files (e.g. Mixamo) to a model; "in place" stops root motion walking off
- Recent models: every model you open (with its textures, ZIPs and added animations) is kept on the phone with a thumbnail for one-tap reopening
- **Pose with Claude**: describe a pose in words and Claude poses the model (works on Mixamo, Auto-Rig Pro, Rigify and UE-style rigs, including skinned .blend files); mirror, pose history per model, and pose packs: import a .json/.txt pose file (Import poses, open-with, From Downloads, or paste the JSON into the prompt box). The app uses your own Anthropic API key, stored only on the phone
- **Effects panel** (12 tiles): LUT 1/2 (built-in looks or your .cube / PNG-strip LUTs), Tone, Bloom, Glint, Glow/halation, Focus (DOF), Vignette, FXAA, Sharpen, Pixel, Grain, plus one-tap Looks and hold-to-compare. Effects also apply to snapshots and wallpaper loops
- Sun rays, fog, soft/contact shadows, mirror-floor reflection
- Skin controls: wetness + droplets, gloss, specular, bump, subsurface glow, translucency, rim light, oil iridescence, reflections, emission, tint
- Jiggle physics (chest, glutes, belly, hair, tail, ears) with bounce and idle sway
- Showcase motions: walk, run, catwalk, jog, idle sway, jump, bounce dance (in place, any rig); import keyframed motion files
- Animation list, play/pause, frame step, scrubbing, speed
- Wireframe, skeleton, double-sided, see-through fix, flat normals, grid, shadow, turntable
- Six lighting looks plus custom background colours, exposure, light angle, reflections
- **Auto cinema:** orbit, dolly, crane, low-hero, close-up and handheld shots blended into one loop, with letterbox, vignette and grain
- **Record wallpaper loop:** films one seamless loop at screen resolution, then **Set as live wallpaper** hands it to the built-in "Reelbox loop" wallpaper service (or save it to your gallery)

## Build it yourself
Every push to `main` builds the APK and publishes it as a new release (`v1.0.<build number>`).
To keep one signing key across releases, add repo secrets `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD` and `KEY_ALIAS`.

Built with three.js (MIT). Demo model: three.js example "Samba Dancing" (Mixamo).
