# SIM-04 station props

Four meshes from [Kenney's Factory Kit](https://kenney.nl/assets/factory-kit), released as **CC0 1.0**. Attribution is not required. It is recorded here so the source stays traceable. Support Kenney at https://kenney.nl/donate.

| Station | Vendored file | Upstream file |
| --- | --- | --- |
| Dev desk | `machine.glb` | `3d/factory/machine.glb` |
| Review bay | `screen-wide.glb` | `3d/factory/screen-wide.glb` |
| Verification bench | `scanner-high.glb` | `3d/factory/scanner-high.glb` |
| Merge gate | `door.glb` | `3d/factory/door.glb` |

Fetched from the shorepine mirror of Kenney's library, commit `3694c6879e487c108f55677be7dd2ca75b07cc3b` (`https://github.com/shorepine/kenney`). The upstream GLBs point at an external `Textures/colormap.png`. That image is not in this repo. `app/scripts/strip-station-props.ts` removes images, textures, samplers, animations, and `KHR_texture_transform`, then writes a `baseColorFactor` material. The geometry chunk is copied unchanged.

The Delivery Bay loads the copies with `GLTFLoader` from `three` 0.187.0 (already a dependency). No new package. No content-security-policy change. The runtime refuses a file that still has an image, a texture, an external URI, a decoder extension, or embedded PNG, JPEG, or GIF bytes. If a file fails that check or the fetch fails, that station stays the existing box pad.

Device B (mid-range Android Chrome) was not measured. The owner authorized this slice on 2026-12-01 without waiting for that check.

**Reuse.** Kawalys already had the procedural Delivery Bay on `three` and `@react-three/fiber`. `docs/planning/BACK-14` has no glTF prop to copy. Strategy: **BUILD** the guard and the loader; the meshes are CC0 copies, not Retail Tower code.
