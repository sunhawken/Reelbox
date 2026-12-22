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
- Soft physics (chest, glutes, belly, hair, tail, ears) with bounce and idle sway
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

## Large Blender scenes (including Ranni The Thicc 2.0)

The lightweight reader now recognizes the Blender 5.x file header and 64-bit block IDs. Very large or complex files need the **Blender conversion** path because they can exhaust a phone or WebView's memory. The original Ranni 2.0 file is approximately 974 MiB compressed and 1.7 GiB uncompressed; it is not bundled with Reelbox.

1. On Windows, install **Blender 5.1 or newer** and download/extract your .blend locally.
2. Open Reelbox → Model → **Blender conversion** (or open a large .blend through the normal file picker). Reelbox locates Blender automatically or asks you to select blender.exe.
3. Choose **Character / visible model** for Ranni's saved visible character, or **Entire visible scene** to include the visible surroundings. Hidden variants, collision proxies and excluded collections are not deliberately enabled. Use 1K or 2K textures for a phone; 4K may require substantial GPU RAM.
4. Reelbox opens the temporary, self-contained GLB and adds it to Recent. Select **Save portable GLB** to save a portable copy, or use the existing phone/PC link to send the converted model to Android or Meta Quest. For Quest Q31, the shared web assets are included before applying the Quest overlay.

The conversion is local and does not overwrite the .blend, execute its Python scripts, or upload the asset. It evaluates the saved scene, exports skinning and bone transforms, applies non-armature modifiers (subdivision capped at one viewport level), and exports glTF-compatible materials and packed images. **Facial morphs** is enabled by default for Ranni. The converter samples the available blink, smile, frown, brow and jaw channels for the primary face and the ghost companion, leaving the saved baseline intact. The RANNI panel exposes independent eye blink, auto-blink, expressions, surface detail, eye/hair tint and accessory visibility. The pose engine prefers the primary Rigify armature for anatomical joints while retaining secondary skins. **Export animations** optionally exports saved active actions/NLA tracks and supports frame sampling every 1, 2, 4 or 8 frames; it can take considerable time. Blender-only procedural material graphs, driver scripts, live simulation, and editable shape-key stacks are not reproduced exactly by GLB; the saved evaluated geometry is favored. Missing external files and invalid/uncached modifiers remain source-file limitations. Quest opens the converted GLB, not the original massive scene directly. Android additionally supports direct import of the supplied Ranni 2.0 Blender 5.1 scene: choose Open files and select the original extracted .blend. A Web Worker incrementally decompresses and retains only the supported visible character's meshes, four rigs, packed textures (body color/normal atlas up to 2K, other images up to 1K) and sampled facial shapes. The Android material translator honors the body atlas UV, the secondary UV and saved blend mask, multiplies the authored AO map into color, separates normal/bump and opacity inputs, and uses depth-safe alpha hashing or smooth blending for source transparent surfaces. Some procedural tint/glow remains an approximation. This is a memory-bounded viewer subset, not a fully editable Blender project; saved modifier stacks, scripted drivers, full-scene environment and simulation/animation evaluation still require desktop conversion. Other oversized .blend files are rejected safely. The Android test uses the exact original source; actual device/WebView performance remains to be verified. The 1K character-only test of the supplied file produced a 54 MiB GLB with 13 mesh assets, four skins, 39 embedded images and 19 sampled mesh morph targets (10 viewer controls). Native Windows packaging, optional full-scene and animation exports, and on-device headset/mobile rendering are not covered by that test.

Advanced / command-line conversion:

    blender -b --factory-startup --disable-autoexec "input.blend" --python-exit-code 1 --python desktop/tools/convert_blend.py -- "output.glb" --scope character --texture-size 1024

Use --scope scene for all visible meshes, add --animations --frame-step 4 for active-action export, or --no-expressions for a simpler fallback conversion. Run regression tests with node --test tests/*.test.*.

### Ranni-specific motion and body calibration

Ranni uses a separate saved physics profile, actual deformation-joint names for all four arms, body-measured scale and foot-support points, and surface distances on the selected body mesh rather than the cape or accessories. Fitted stockings inherit nearby body weights; hair, hat, ring, ghost and cape do not enter the tissue solver. The seven showcase motions use separate four-arm and high-heel trajectories. Compatible imported humanoid FBX and GLB clips can be retargeted by sampling the source anatomical frame and baking Ranni-only tracks, with in-place root motion support. Long clips are bounded to 1,201 sample frames for mobile memory. Procedural Blender drivers, collision simulation, exact artist-authored motion and physical Android rendering are not reproduced or verified. Nano and other characters keep their existing shared settings and generic motion path.

### Resume your last model session

On Android and desktop, open the same model again (including via Recent or a renamed byte-identical file) and choose **Resume session** or **Start fresh**. Reelbox keeps lightweight local checkpoints per imported model content, not per filename. It autosaves approximately every 2.5 seconds, on backgrounding, when switching models, and after common controls are used. **Model → Save state → Save now** writes a checkpoint immediately. Camera orbit/zoom, scene and effects settings, the model's own physics, expression/visibility controls, static poses, procedural and keyframed motions, and selected native/imported clip time and paused status are restored. Recent retains associated textures and animation files; if those have been removed or evicted, reimport them to restore the animation. Ranni and Nano keep independent checkpoints and physics profiles. Starting fresh resets only the selected model's session; on a model's first import its existing compatible defaults/preferences are used.

Use **Backup & restore → Model save states** to carry checkpoints across reinstalls. Include the model's Recent files and any custom LUTs/motions needed by that session. These checkpoints don't rewrite the original Blender file, record live tracking or cinema/recording state, or persist transient simulation particles/forces. Original direct Blender imports and converted GLBs have distinct identities. Up to 32 recent checkpoints are stored on the device, subject to browser storage limits.

### Ranni effects and autonomous secondary arms

Ranni has separate appearance presets from Nano. Skin effects preserve the two opaque body atlases and change their roughness in place. Transparent hair, eye, marking and ghost layers are not modified. Skin → Droplets uses separate, persistent surface-attached beads, independently of Water Drips. Water starts with visible moving drops, samples body-atlas triangles proportional to surface area, follows the animated surface and uses a mobile-compatible standard physical material. Ranni glute soft motion and ripples now directly update calibrated body and stocking mesh positions in inverse animated skin space (not a custom vertex shader), restoring original positions each frame and when disabled. Both droplet systems sample the same final geometry. Bounce! tests the spring response; the Soft tissue ripple buttons test the traveling wave. Ranni glute soft motion can run independently of the separate soft-tissue switch and uses measured foot support. The original generic/Nano material, water and animation behavior is retained.

The RANNI panel includes **Independent lower arms** with an autonomous toggle, independence, speed, body responsiveness and collision clearance. The layer reacts to the primary arms and torso while preserving each secondary limb's lengths. It evaluates candidate two-bone IK targets and their transition paths against approximate arm and torso capsules. A two-stage chest-relative angular filter limits joint speed during target changes, without falling back to sudden collision-correction snaps. This reduces intersections, not a guarantee of collision-free poses against every finger, clothing mesh or arbitrary extreme animation. Disable the layer to retain the original clips exactly.

Direct Ranni imports retain five additional authored same-topology body-part morphs. The **Body part shape** selector switches among available source variants or returns to the saved original shape. These are not independent replacement meshes: arbitrary cross-character part transplant needs a compatible alternate mesh and its own rig/texture mapping. Existing converted GLBs without the extra morphs need reconversion using Blender expression export. Skin effects approximate the saved materials; Blender-specific drivers and exact GPU rendering on a physical phone have not been validated.

### Independent lower-arm poses and blinking

The RANNI panel offers Adaptive, Independent, and Follow animation modes, plus separate left/right held-pose selectors with relaxed, waist, attentive, open-palm, presenting, reach, guard, balance, upper-torso and outer-hip gestures. Auto selection is staggered between the arms and favors restrained movements during energetic clips. A configurable pose hold time, eased pose transitions, chest-relative joint and wrist filtering, and transition-aware capsule checks keep the lower chains independent without stretching them. Adaptive mode detects authored lower-arm tracks per side, including metadata retained when retargeting imported animations, and yields to those tracks; manual pose selections override the corresponding side. Extreme torso/arm configurations can still prevent a planned pose from being reached.

Upper-torso and outer-hip contacts are calibrated to actual weighted body vertices. Pillow adds a bounded, layered CPU surface indentation for a nearby lower palm while leaving the arms themselves undistorted; water and skin droplets sample this same deformed geometry. A contact that is blocked by another arm will not artificially indent the body. This augments rather than replaces the existing Pillow controls.

Ranni auto blink uses the source's twelve upper/lower eyelid deform bones together with the sampled corrective morphs. The close/hold/open cycle varies intervals and includes occasional double blinks; it is designed to reach closure even at reduced frame rates. Manual per-eye blinks and the separate ghost morph remain available. Nano continues using its own original animation and effect paths. Physical Android rendering and perfect mesh collision clearance remain device/model-specific limitations.

### Ranni startup stance

Fresh Ranni imports use the optional **Ranni ready stance**: raised primary forearms, relaxed fists, relaxed secondary arms and a slightly staggered grounded standing pose, calibrated from the imported rig. In the RANNI panel, disable **Use Ranni startup pose** to start normally, or choose **Apply startup pose now** to reset the current pose. The setting is local to the device and separate from Nano. Resuming a saved session restores its saved pose or playback instead of imposing the startup stance. The ready stance is a base pose: independent secondary arms, expressions and enabled effects run from its first frame. Disable autonomous arms to retain the static lower-arm stance. The visual reference is approximated from the front view, not reconstructed in 3D.

### Source geometry integrity and collision safeguards

Ranni direct imports now honor the Blender file's enabled hard vertex-group visibility masks, including blocks already retained by older mobile subsets after an unsupported modifier interrupts the saved modifier list. Muted relative shape keys are not applied, and shape-key vertex-group weighting is honored. Normals are accumulated only from visible faces. In the supplied file, this excludes exactly 1,654 source faces, matching the active Blender mask. Unsupported modifiers, including smooth masks and the complete evaluated corrective/subdivision stack, still require Blender conversion. Existing models must be reopened to rebuild their geometry. Ranni-only CPU effects use welded material/UV seam displacement, local edge smoothing and bounded displacement; the original geometry is restored when the effect is off. Independent arm routing uses a conservative torso envelope derived from weighted source geometry and rejects transitions that deepen its intersection. This is a proxy collision system, not full continuous triangle collision detection. Other character profiles retain their existing paths.

### Low-frame-rate physics and held poses

The Ranni spring loop keeps its state at 10 FPS instead of reinitializing on each slow frame. Root normalization is flushed before rig calibration. The general surface guard uses the largest bind-space extent regardless of source axis and retains coherent displacement while limiting abrupt gradients. Physics stages log a warning once per model if an effect fails, allowing other stages and rendering to continue. The startup stance is not treated as an authored arm animation, so autonomous movement remains active. Nano and other character profiles keep their original timing and settings. Desktop runtime tests exercise the first startup frame, stage error isolation, and low-frame-rate integration; a physical Android device is still required for on-device performance verification.

### Breathing and upper-body posture

The RANNI panel has a separate **Breathing & upper-body posture** layer with an on/off switch, breathing rate, breathing movement, postural sway, stiffness and damping. It uses a gentle skeletal breathing cycle and a damped angular counterbalance driven by the animated pelvis's acceleration. Motion is bounded, restores the previous local transforms, and runs before autonomous arms, expressions and the existing general effects. It does not scale individual anatomy or simulate localized soft tissue. The layer is active by default on supported Ranni rigs; controls persist and are included in per-model character checkpoints. Nano is unchanged. The direct Blender-subset and converted GLB runtime tests verify fixed feet, preserved shoulder/limb spans and restoration across the held startup stance at simulated 10 FPS; physical phone rendering is not tested.
