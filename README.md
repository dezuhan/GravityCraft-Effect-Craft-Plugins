# GravityCraft

**2D rigid and soft-body physics for [EffectCraft](https://github.com/storytold/effectcraft).**

Turn selected layers into physics bodies, simulate gravity, collisions, joints and buoyancy, then bake the result into standard Position and Rotation keyframes.

![Version](https://img.shields.io/badge/version-1.1.0--Beta-4F9DFF?style=flat-square)
![Host](https://img.shields.io/badge/host-EffectCraft-2b2b2b?style=flat-square)
![Engine](https://img.shields.io/badge/engine-2D%20physics-F2C744?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-3DA639?style=flat-square)

## What it does

- **7 body types**: Dynamic, Static, Kinematic, Dormant, Aematic, Dead, Sensor.
- **7 joints**: Weld, Distance, Piston, Pivot, Spring, Wheel, Blob.
- **Collisions** from shape paths and mask paths, with concave shapes and holes supported.
- **Waterlike buoyancy**, composition walls, grenade blasts, portals and triggers.
- **Replace or Add** mode, quality presets, sample scenes and auto-save.
- **Bakes** the simulation into normal Position and Rotation keyframes, in one undo step.

## Install

1. Copy `GravityCraft.jsx` to EffectCraft's ScriptUI Panels folder:

   ```
   ~/.var/app/ai.storyteller.effectcraft/config/effectcraft/Scripts/ScriptUI Panels/
   ```

   On Windows/macOS, use EffectCraft's own `Scripts/ScriptUI Panels` folder.

2. Restart EffectCraft.
3. Open **Window → GravityCraft.jsx**.

You can also run it as a floating panel via **File → Scripts → Run Script File...**

## How to use

1. Open a composition and select the layers to simulate.
2. On the **World** tab, set gravity, bounce, friction and the other material values.
3. Press **Simulate & Bake**.

Use the **Bodies**, **Joints**, **FX** and **Bake** tabs for more control. Static layers, floors and walls still collide even when they are not selected.

## Notes

- 2D simulation only; X/Y orientation of 3D layers is ignored.
- Keyframes are written on whole composition frames.
- Existing Position/Rotation keys inside the bake range are replaced; Undo restores them.
- Built on the standard After Effects scripting model, so the script also runs in After Effects.

## Credits

Created by **dezuhan** — [github.com/dezuhan](https://github.com/dezuhan).

## License

[MIT](LICENSE) © 2026 dezuhan.
