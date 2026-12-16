# Reelbox

A pocket FBX / GLB viewer for Android that doubles as an auto-cinema live wallpaper maker.

**Download:** grab `Reelbox.apk` from the [latest release](../../releases/latest), open it on your phone, and allow installs from that source when Android asks.

## What it does
- Opens FBX and GLB/GLTF models, with their textures picked alongside (missing textures are listed by name)
- Adds separate animation files (e.g. Mixamo) to a model; "in place" stops root motion walking off
- Animation list, play/pause, frame step, scrubbing, speed
- Wireframe, skeleton, double-sided, see-through fix, flat normals, grid, shadow, turntable
- Six lighting looks plus custom background colours, exposure, light angle, reflections
- **Auto cinema:** orbit, dolly, crane, low-hero, close-up and handheld shots blended into one loop, with letterbox, vignette and grain
- **Record wallpaper loop:** films one seamless loop at screen resolution, then **Set as live wallpaper** hands it to the built-in "Reelbox loop" wallpaper service (or save it to your gallery)

## Build it yourself
Pushing to `main` builds an APK (see the Actions tab); pushing a `v*` tag also publishes a release.
To keep one signing key across releases, add repo secrets `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD` and `KEY_ALIAS`.

Built with three.js (MIT). Demo model: three.js example "Samba Dancing" (Mixamo).
