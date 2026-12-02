# GravityCraft

**2D rigid and soft-body physics for [EffectCraft](https://github.com/storytold/effectcraft).**

Turn selected layers into physics bodies, simulate gravity, collisions, joints and buoyancy, then bake the result into standard Position and Rotation keyframes.

![Version](https://img.shields.io/badge/version-1.2.0-4F9DFF?style=flat-square)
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

## Key budget (1.2.0)

A per-frame bake costs one key per frame per channel, so a 20-layer,
8-second comp at 30fps ends up with 9600 keys and scrubbing gets slow.
1.2.0 keeps the simulation identical and offers a **Keys** menu on the
**Bake** tab:

| Mode | What it writes | Typical result (300-frame bounce) |
| --- | --- | --- |
| **Exact (per frame)** | One key per frame, as in 1.1.0 | 300 keys |
| **Reduce** | Only the frames a straight segment cannot cover | 173 keys (42% fewer) |
| **Fit Curves** | Two keys plus ease handles per covered run | 23 keys (92% fewer) |

**Tolerance** is the accuracy knob, in px for Position and degrees for
Rotation. It is the largest drift the written curve is allowed to have against
the simulated one; 0 disables thinning, 0.1 is invisible, 1 suits motion blur.

**Exact is the default**, so a bake produces the same keys 1.1.0 did until you
pick **Reduce** or **Fit Curves** yourself.

- Runs are always cut at a collision, an impulse or a velocity flip, so a
  bounce keeps its corner instead of being rounded into an arc.
- A body at rest collapses to two keys, and a clean fall or spin collapses to
  two as well, because constant acceleration is exactly a cubic Bezier.
- Every fitted run is read back from the host and compared with the simulated
  frames. If the host stores the handles without applying them, that run falls
  back to its Reduce keys, so the tolerance holds either way.
- Runs that start and end on the same value - a bounce arc coming back to the
  same height - cannot be expressed as an ease handle, because the speed is a
  percentage of the value change. Those runs are split at their peak instead of
  being written as a flat hold.
- The first two channels of a bake are always read back, then every eighth one,
  so a host that behaves differently for Position and Rotation is still caught
  without paying for a read-back on all of them.
- Keys are looked up by their time, not by `numKeys + 1`. A channel that
  already has keys after the bake range - or a bake that starts mid-timeline -
  puts new keys in the middle of the channel, and styling the wrong key there
  is what makes a bake shake or drift.
- Layers that are parented, or that have animated Anchor Point or Scale, keep
  the exact per-frame path: their Position is solved through the world matrix.

## Credits

Created by **dezuhan** — [github.com/dezuhan](https://github.com/dezuhan).

## License

[MIT](LICENSE) © 2026 dezuhan.
