# Reelbox Quest Q31

The Quest APK is a separate Android launcher for the local WebXR viewer. To assemble the web assets, copy the contents of `app/src/main/assets/www` into the APK assets directory, then overlay the contents of `quest-apk/assets`. Use this directory's manifest, resources and Java sources for the launcher. The Quest browser must be available on the headset.

Wear mode uses **Body contact** for avatar hand collision. Enable **Effects → Pillow** for contact deformation. The driving arm is excluded from its own hand's surface tests.

For a wired PC link, authorize USB debugging and run `adb -d reverse tcp:47800 tcp:47800` on the PC with the headset connected. Choose **Link to PC → USB cable** and enter the code from **Model → Phone ↔ PC link**. Repeat the port mapping after disconnecting the cable.

## Large Blender models
Convert large scenes such as Ranni 2.0 on a PC using Reelbox’s Blender conversion option (1K textures recommended), then transfer/load the portable GLB. The shared Ranni profile provides facial controls and accessory visibility in the Q31 viewer. The original multi-gigabyte scene is not suitable for direct WebXR import.
