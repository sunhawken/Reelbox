# Reelbox Quest Q69

The Quest APK is a local WebXR launcher. Build via the Windows and Quest workflow on main. It assembles the current shared viewer, overlays the VR-specific interface and tools, uses the current Blender importer, preserves VR direct IK rotations in pose.js, and generates an offline cache for all assembled assets. Manual assembly must run `python quest-apk/cache_manifest.py <assets-directory>` before packaging. Quest Browser is required.


Wear mode uses **Body contact** for avatar hand collision. Enable **Effects → Pillow** for contact deformation. The driving arm is excluded from its own hand's surface tests.

For a wired PC link, authorize USB debugging and run `adb -d reverse tcp:47800 tcp:47800` on the PC with the headset connected. Choose **Link to PC → USB cable** and enter the code from **Model → Phone ↔ PC link**. Repeat the port mapping after disconnecting the cable.

## Large Blender models
Convert large scenes such as Ranni 2.0 on a PC using Reelbox’s Blender conversion option (1K textures recommended), then transfer/load the portable GLB. The shared Ranni profile provides facial controls and accessory visibility in the Q69 viewer. The original multi-gigabyte scene is not suitable for direct WebXR import.


Live capture depends on camera access through the headset browser. Native Android wallpaper installation is phone-only; cinema video export is available when the browser supports recording. Physical headset behavior is not yet verified.
