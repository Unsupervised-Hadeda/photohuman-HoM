# VTR-008C | North from the complete Photohuman pipeline

27 December 2026 · Codex GPT-6 · Owner review pending

[Four portraits and eye crops](../../generated/VTR-008C/comparison.png) · [Expressions and angles](../../generated/VTR-008C/controls.png) · [Live baseline](../../generated/VTR-008C/baseline.png) · [Neutral baseline](../../generated/VTR-008C/neutral.png) · [Blender](../../generated/VTR-008C/north.blend) · [GLB](../../generated/VTR-008C/north.glb) · [Standalone Babylon viewer](../../generated/VTR-008C/north.html)

## Decision for review

The reconstruction carries through to an editable, relightable portrait. Compare the eyelid folds, arch and separate hairs of the brows, lip border, small mark on the viewer's right, forehead lines and collar ribs. The largest change from the illustration happens in Photohuman itself. The gaze opens, the jaw narrows and the lip colour and forehead furrows soften. The supplied website portrait shows the same tendencies. The live local capture has a slightly different tilt and catchlights. The hosted revision and its exact camera and pose are unknown. Comparison to the supplied portrait was visual only.

For the export decision compare panels 02 through 04. The imports preserve the silhouette and placement of these features. The whites of the eyes are more exposed, the upper eyelids shade the iris less, and reflections differ. The Cycles cheek is smoother. Babylon gives the lips and cheek a stronger highlight and shows more detail around the nostrils. Fine lashes can still shimmer in the interactive view. Neither import simulates the original corneal refraction. These differences are visible at portrait distance. Review the eyes first before approving this workflow. Leave R4 as the playable control and assess later art direction separately.

## Eyebrow revision after owner review

[Before and after crops](../../generated/VTR-008C/brows.png) compare the actual standalone viewer, four-sample Blender EEVEE under the forest studio light, and 32-sample Cycles. EEVEE is a controlled preview test. The lighting and sampling of the owner's viewport are unknown. The old files remain in generated/VTR-008C/pre-brow.

The original opaque 0.057 mm brow ribbons project to roughly 0.15 pixels across at portrait distance. The owner spotted dotted tails and bright flecks. The new export rasterizes the same 250 tapered paths and pigments to a filtered 2048 by 520 RGBA image. Its UVs use the neutral frontal projection. A separate 563-vertex, 986-triangle patch follows the forehead with 0.15 mm clearance, matching skin weights and 33 nonempty expression targets. The material uses alpha blending and high roughness. The master uses Blended in EEVEE. Both test scenes omit brow shadow casting. No renderer sample counts were increased.

The tails resolve into lines in both real-time tests. The Cycles difference is subtle. The layer is paintable and can be hidden. Individual brow hairs lose their separate geometry and parallax. Re-export from the studio to change the actual groom. If editing the forehead directly, move the patch with it. Check high arches and extreme profiles on other identities. Separate lashes still use ribbons. Comparing the two North exports, all head, eye and lash attribute, index, morph and texture payloads matched byte for byte. The usual sweatshirt drape variation was present.

To repeat the comparison, keep the original north.blend and offline.png in pre-brow. Run preview.py with Blender in background mode after master.py, capture the standalone viewer at 1200 by 930 as offline.png and run sheets.ps1. The EEVEE test reads both masters without saving changes.

## Blender viewport follow-up

The owner confirmed the browser result and spotted a black strip in Blender. [Workbench and EEVEE comparison](../../generated/VTR-008C/viewport.png) shows how the saved Solid view exposed the whole patch. The initial EEVEE and Cycles checks missed that view. The Blender 5.3.1 importer assigns CHANNEL_PACKED to the brow coverage PNG. Textured Solid treats its transparent pixels as opaque in this mode. The master now sets the coverage image to STRAIGHT and opens in Material Preview, which blends the fine hairs. Solid clips finer edges and can show some speckling. EEVEE with a studio light is a separate render test, not a capture of the live UI.

The reopen test checks the saved view and alpha mode. The solid.py regression renders the same master in Workbench with correct alpha, with channel packing restored in memory and with the layer hidden. In the 16 by 23 pixel bridge region the mean absolute RGB change relative to hidden fell from 0.1973 to zero. The test also requires visible hair contribution outside the bridge. The GLB and offline viewer were unchanged. On a separate raw GLB import set the brows coverage image to Straight in Blender if using textured Solid.

## Provenance and scope

- Photohuman main 2010c5aca7e7529a3d8607fdc2a8ec9dd63caca9 started clean. HeartsCTL research/vtr c9953880013d286c5eb352305296283e1669d373 had seven modified tracked paths and existing untracked research, including a lab and draft GLB and mesh helpers. Adapted those helpers here. No built-in GLB path was present. The app's still export produces a finished image.
- This session could read HeartsCTL. Direct writes to both its root and its evidence/VTR-008C directory were denied. This evidence directory and the ignored generated/VTR-008C folder are under the writable Photohuman fork. No board or review changes in HeartsCTL. No gameplay, hand sculpt, R4, public site, commit or push.
- Input was HeartsCTL/research/vtr/generated/north-reference/North-v1/meshy/single/front.png, 1254 square, SHA-256 c6ea22283be9137733d3eeb9b76778e34b59c9d839ed49700a73d665ebc6c7d2. No external inference or upload. The lab serves loopback only with same-origin resource restrictions. The test profile is separate from the user's browser profile.
- Baseline was captured before changing the app. The harness invokes the real Add a photo handler and selects Woman, figure -1. No other identity adjustments. Office, yaw 25°, exposure 1.2, front face camera at 0.95846 m, pitch 1.5°, horizontal field 18.489°, 800 × 1000, 96 samples. Live baseline uses two hair samples and at least 2048 shadow size. See [settings](../../generated/VTR-008C/settings.json) for pose, expressions, camera and sliders. The matched baseline reloaded the local person with original source served directly from git 2010c5a. Acting was disabled and pose, expression and root zeroed. This matters because pausing alone retains the previous sway. The first panel uses approximate eye spacing. Panels 02–04 use the same projection and scale.
- Blender 5.3.1 ran Cycles at 32 samples with the local office RGBE light, window and catchlight, a neutral camera background, modest skin scattering and a compositor approximation to the source film response. Babylon 6.7.0 used WebGL 2, the office environment, key, fill, catchlight, shadows and a display curve. Stills average 3 × 3 samples at each output pixel. The interactive file uses a lower resolution. These are presentation settings. Stock GLB import under another light can look different.

## Transfer contract

The People panel dynamically imports src/studio/export.js for a selected local photo person. It waits for garments and grooms, reads the entry in memory or from Shelf and works from a private neutral copy. No source photo, voice, thumbnail or temporary fit is stored in the GLB. The original derived JPEGs survive as buffer views referenced by extras.photohuman.albedo and relief alongside appearance controls. A third-party GLB re-export may drop this metadata. Keep the original file.

| Part | Export treatment | Limits |
| --- | --- | --- |
| Identity and body | ui/add → people.fromPhoto → photo/person runs detection, fit, masks, correction, 2048 skin bake, optional broad push, look and fitting. Use human.rest with sliders after push. Positions are metres, Y up, +Z face. Keep the visible body and clothing masks. | Skin underneath clothing is culled as in the source. There is no hidden full-body mesh to undress. The original fitting coefficients are discarded by the app. |
| Topology and acting | Scatter geometry through rGeo, flip rUV for glTF, copy four influences and sparse expression deltas at seam duplicates. Export the 16 rest joints and inverse binds, teeth, tongue and independent eyes. | GNM has upper-body controls. Finger and foot logic, speech, idle and nonlinear combinations do not travel. Morph normals are left to the importer. |
| Skin | Reuse the live skin shader before lighting in a UV pass. Its FS_DETAIL decodes .299/.587/.114 luminance about .5 for fine relief and (blue minus red) × 2.782 for folds. Use the processed slopes including the source gains. No second mesh push. Bake sRGB colour, tangent detail and packed occlusion, roughness and metallic maps. | Two specular lobes, subdermal light, dynamic wrinkles, fuzz and postprocessing have no exact core glTF equivalent. |
| Eyes | Use the source corneal profile, seated pivots and lid clearance at neutral and shape endpoints. Rebuild tear rims and inner corners. Use iris and sclera grain, palette, pupil and ring to bake a frontal approximation. | The projected iris, static wet rim material and mouth materials simplify the live shaders. Extreme gaze and combined poses can intersect. |
| Hair | Read the unposed groom textures, decode triangle roots, reconstruct tapered ribbons and project the brows onto a separate textured mesh. Brows follow the head surface and lashes follow their root triangles. North is bald with 250 brow hairs and 338 lashes. | Omit the 26,000 fine down strands. Scalp and beard attach rigidly to the head. Cap each layer at 180,000 centreline samples with compensated width. Long hair physics and fibre shading need separate work. |
| Outfit and accessories | Use the fitted rest drape, visible indices, cloth uniforms, fabric and fold maps. Bake yarns, seams, roughness and detail. Neutral frame and earring fits run separately on private instances. | No NeDO simulation, swing, glass optics, gem shader or individual trim material editing. Glass and metal use simplified PBR. |

Upstream integration is confined to the local-person UI, read-only access to the derived maps, exposing existing eye and hair helpers and fabric tiles, and compile-time STUDIO_BAKE branches in two materials. The normal render path keeps its lighting. On update, recheck material layouts, texture packing, eye helper signatures, hair triangle packing and accessory fitting internals. See [credits](../../../../docs/CREDITS.md) before any redistribution. Keep generated files private.

## Verification

- [Binary checks](../../generated/VTR-008C/validation.json) cover GLB headers, bounds, finite components, image embedding, triangle indices, normal lengths, joint indices, weights, inverse binds, UV seam copies and nonempty morphs. This is a focused local checker. No independent Khronos validation was run. North is 41,523,240 bytes, SHA-256 1f683826719d50c5ca226b2dae63dda21b1548b39a0d85044266c86926a18c19. Height including shoes is 1.72685 m. There are 13 meshes, 18 material images, 68 distinct expression names, 63 on the head. The head has 12,608 render vertices, 142 seam duplicates and 24,820 triangles.
- The harness clicked Export GLB and collected the download Blob locally instead of writing to Downloads. Fresh and IndexedDB reload used the same saved person. Before/after comparisons of the current identity, settings, stored card parameters, pose, expression and rest vertices passed with zero GL errors. The reload deliberately included a partial blink, eye turn and root shift. A strict whole-file hash comparison differed. Only sweatshirt position, normal, colour and detail views changed. Maximum coordinate change was 0.03360 mm, maximum normal component change 0.009047. All other views matched byte for byte, including skin maps. The checker reports the differences and rejects changes elsewhere. Preserve the chosen fitted garment rather than recomputing a common drape.
- A separate variant of the same identity with short hair, hoop earrings, glasses and lip tint passed the structural checks with 18 meshes. Its 324,000 scalp triangles demonstrate why dense hair needs optimisation before gameplay. Other faces, outfits and styles remain unverified.
- [Reopen check](../../generated/VTR-008C/reopen.json) verified all 19 packed images including the light, the rig, UVs and keys. A separate copy retained a 0.5 mm vertex change, .55 blink with driven lash and rim, .4 smile and .7 driven left outer brow raise. Reopened the unchanged neutral master. Select skinHead to edit the main expressions. Tongue-only keys live on tongue. Use F12 for the matched lighting. Material Preview uses different lighting and colour processing. Blender logged denied external thumbnail and extension-cache writes. The project files saved and reopened successfully.
- [Babylon checks](../../generated/VTR-008C/checks.json) and [rendered controls](../../generated/VTR-008C/controls.png) show a full blink with .55 smile, both eye joints turned .26 radians, neutral reset, three-quarter view and full length. [Offline viewer capture](../../generated/VTR-008C/offline.png) confirms the embedded file opened from disk. Early headless Edge sessions sometimes exited before completion. The completed runs used a persistent isolated profile and the same localhost port for reload.
- A first import revealed a faceted collar and a dark mirrored eyelid. Correcting the cloth offset and atlas scale and orienting the rim triangles resolved both. Supersampling reduced dotted lashes. Empty rim morphs were filtered after a structural test caught them.

## Reproduce locally

Use PowerShell 7 at the Photohuman root. Save any edits separately before regenerating. The scripts replace the named research outputs. The lab requires local Edge, the installed Babylon v6 distribution and the reference checkout. VTR_ROOT overrides the HeartsCTL research/vtr directory. VTR_BABYLON overrides the distribution folder and VTR_EDGE the browser executable.

~~~powershell
$r='research/vtr/evidence/VTR-008C'
$o='research/vtr/generated/VTR-008C'
$bl='D:/Steam/steamapps/common/Blender/blender.exe'
$env:VTR_CACHE='D:/workspace'
foreach ($mode in 'baseline','export','neutral','cached','variant') {
    node "$r/lab.mjs" $mode
    if ($LASTEXITCODE) { throw "Lab failed in $mode" }
}
node "$r/check.mjs" north reload variant
node "$r/light.mjs"
& $bl -b --factory-startup -t 8 --python-exit-code 1 -P "$r/master.py" -- --more
& $bl -b "$o/north.blend" -t 6 --python-exit-code 1 -P "$r/reopen.py"
& $bl -b "$o/north.blend" -t 6 --python-exit-code 1 -P "$r/solid.py"
node "$r/lab.mjs" viewer
node "$r/offline.mjs"
& "$r/sheets.ps1"
~~~

For normal character work, serve the fork on loopback and open the People tab. The research tools and reference checkout are unnecessary for the export button. The game and its viewer remain untouched.
