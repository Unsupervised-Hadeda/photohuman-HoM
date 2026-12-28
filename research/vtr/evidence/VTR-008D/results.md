# VTR-008D | North and the official Photohuman exporter

28 December 2026 · Decision pending owner review · Evaluation only

**Recommend option C. Keep the HoM authoring master and selectively adopt upstream improvements.** Use M as the visual candidate for review, keep A as the approved control and leave the production pipeline unchanged. The new skin and lip treatment carries through our editable mesh layout. The standard upstream file is compact, but loading it in our Babylon.js build and activating a single blink destroys the face. A separate gameplay derivative is still needed whichever exporter supplies the master.

[Start with A, B and M](../../generated/VTR-008D/decision.png) · [Source through both renderers](../../generated/VTR-008D/portraits.png) · [Detail crops](../../generated/VTR-008D/details.png) · [Babylon failure and controls](../../generated/VTR-008D/failure.png) · [Half-blink diagnosis](../../generated/VTR-008D/lids.png)

## Decision and priorities

1. **Identity.** The original square frontal modelling reference has a harder jaw, heavier lowered lids, pronounced forehead furrows, stronger brows and a darker lip boundary. Both reconstructions soften those features and narrow the jaw. The mole, high brow arch and lip proportions survive. After compensating for the exported floor position, A and B agree to within 0.00061 mm over all 12,608 head positions in index order. The upstream look comes mostly from materials, shading and grooming. It does not solve the underlying likeness gap.
2. **Art control.** A keeps brows, lashes, eye rims, tongue and teeth independently accessible with coordinated controls. B and D put six material primitives into one Face object. That makes synchronisation simple but complicates hand editing and replacing brows. M preserves A's structure, ribbed collar, brow coverage and editable keys with visibly stronger pore and lip detail. Its cheek shine is more pronounced. Review that texture strength at table distance before choosing it.
3. **Animation.** All 68 native controls have live individual equivalents in the 74 upstream face targets. The official default encoding fails in Babylon 6.7.0. Both methods also have an intermediate lid collision. Resolve this before approving animation.
4. **Runtime and maintenance.** Three unique B characters would require roughly 651 MiB of RGBA8 material images before mipmaps and 134 MiB of expanded morph deltas. Keep one canonical editing rig, derive runtime assets from it and test the actual game budget. Maintaining two complete export paths for each character would duplicate QA.

| Option | Decision |
|---|---|
| A · Keep unchanged | Safe immediate baseline. Leaves the new surface, attribution and rig improvements unused. |
| B · Replace | Decline. No measured head-shape gain. More involved edits, unstable brows and a blocking loader interaction. |
| C · Selective integration | Preferred. The M experiment worked with the HoM rig, drivers and filtered brows. |
| D · Two exporters | Keep the enhanced importer as an optional scene and groom reference. Revisit a second maintained export path only if it earns its cost on another character. |

## Provenance and isolation

- Local fork and origin/main were clean at 3cd45b484bb521a6530d6474a87a1131798de74b. Its parent and the [upstream comparison](https://github.com/super3/photohuman/compare/2010c5aca7e7529a3d8607fdc2a8ec9dd63caca9...eca6e16ab9fbe84e42b9c6103acd2c0aa267e91a) merge base are 2010c5aca7e7529a3d8607fdc2a8ec9dd63caca9. GitHub reported [upstream main](https://github.com/super3/photohuman/tree/eca6e16ab9fbe84e42b9c6103acd2c0aa267e91a) at eca6e16ab9fbe84e42b9c6103acd2c0aa267e91a, 173 ahead, zero behind, 123 paths changed. No advance from the brief.
- Primary .git was read-only. Direct Git DNS failed. The isolated bare metadata in generated/VTR-008D/refs.git reads existing objects through alternates. Its sparse evaluation worktree has branch research/vtr-008d at the fork and its own upstream remote. No production checkout switch, full Git fetch, merge, commit or push. Evidence lives as new untracked files in the requested primary evidence directory. The lab serves an isolated read-only source overlay, with all output under the ignored generated ticket directory.
- The GitHub connector supplied the changed runtime sources and relevant data at the exact SHA. [pin.json](pin.json) records 73 Git blob hashes, all verified. Unchanged runtime files come from the clean fork. Every source path touched by the fork outside src/studio also changed upstream and is covered by the overlay. Only the mix test combines the shared sources. Exclusions include nonselected garment binaries, likeness networks, media, tooling and deleted skin_micro.png. Built-in profile thumbnails may use local copies. No model or photo left the computer. The reported tests did not require skipped assets.
- Input was HeartsCTL/research/vtr/generated/north-reference/North-v1/meshy/single/front.png, 1254 square, SHA-256 c6ea22283be9137733d3eeb9b76778e34b59c9d839ed49700a73d665ebc6c7d2. A GLB SHA-256 1f683826719d50c5ca226b2dae63dda21b1548b39a0d85044266c86926a18c19 and master bf1883a3e8539315c0a57764f7ad841bf262b57efb993bc54fba7018456b7ff4 matched before and after. HeartsCTL was read only. No VTR-008C outputs were regenerated.

## Controlled variants

| ID | Construction and purpose |
|---|---|
| A | Existing VTR-008C north.glb, corrected north.blend and neutral.png. Reopened and rendered again into 008D. |
| B | [Standard GLB](../../generated/VTR-008D/B.glb) and [stock Blender import](../../generated/VTR-008D/B.blend) with the HoM portrait rig. |
| C | [Every hair, light and camera GLB](../../generated/VTR-008D/C.glb). Also opened via stock glTF and saved as C.blend. |
| D | [Official enhanced import of C](../../generated/VTR-008D/D.blend). Native scene saved before the matched-light test. |
| H | Same local identity with temporary short hair. [Enhanced curves master](../../generated/VTR-008D/H.blend). |
| U / P | B with implicit zeros for nonempty sparse accessors / those same deltas expanded. Diagnostic files only. |
| X / Y | HoM modules on the new engine with a figure-map adapter / same stored upstream person reopened in the original studio. |
| M | Temporary combined sources with a minimal shader declaration adjustment. [Study GLB](../../generated/VTR-008D/M.glb) and [study master](../../generated/VTR-008D/M.blend). |

The lab used the original Add a photo UI, Woman, figure −1. No retouching. Saved person reloaded through the same isolated IndexedDB origin. Bald scalp, no accessories or beard, sweatshirt, jeans and sneakers. Office, yaw 25°, exposure 1.2, intensity 1, room backdrop, no extra key or rim lamp in the source. Front camera target (0, 1.563124, 0.05), distance 0.958456 m, pitch 1.5°, horizontal FOV 18.489°, 800 × 1000, 96 source samples, two hair samples. Acting off, root, pose and expressions zero. The live VTR-008C settings file includes motion. Its neutral portrait is the comparison control.

[Upstream settings](../../generated/VTR-008D/export.json) include all sliders and expression names. [Hair](../../generated/VTR-008D/hair.json), [legacy](../../generated/VTR-008D/legacy.json) and [mix](../../generated/VTR-008D/mix.json) capture the additional runs. Shared appearance settings match. New hair controls are zero and tattoo fields empty. Fit quality field 0.450827 on both, unrelated to a measured identity score. Stored relief JPEG is identical to A, albedo differs. X, Y and M have identical derived JPEG pairs and identical head positions to A. A and Y also have identical decoded morph data. Y isolates the updated stored person from changes in the studio renderer. X shows why blindly carrying old shaders forward produces a diagonal stripe and bad collar. [Transfer comparison](../../generated/VTR-008D/transfer.png).

## Source review and compatibility

- **Fitting.** The upstream photo path retains local GNM detection, fitting, segmentation, mending, skin baking, broad geometry push and appearance matching. It adds a closer reread for small faces, changes to tone, lighting and groom matching, and an optional likeness tool. The SFace, dlib and YuNet comparison is geared toward photographs. It was left off for this illustration. Do not use its percentage to approve an art direction.
- **Geometry.** HoM uses rest positions, rGeo, flipped rUV and explicit seam copies. Upstream surface.js intercepts draw calls, replays vertex shaders, compacts referenced vertices, moves overlapping islands and unwraps missing UVs. Both retain 24,820 head triangles and 142 repeated head positions. The official mouth alone has 19,444 vertices and 27,456 triangles versus HoM teeth plus tongue at 4,239 and 7,480. Upstream moves the soles to Y=0. We subtract 19.54354 mm from the Babylon root or raise Blender camera and lights by that amount, verified against hips and C camera. Raw files are unchanged.
- **Materials.** HoM uses dedicated STUDIO_BAKE shader branches, PNG maps and source albedo/relief in extras. Upstream reuses live shade outputs under even light, places roots on the skin and writes JPEG maps, often reducing roughness map size. It adds pore layers, fine lines and lips. Separate packed ORM and tangent detail survive, live multiple scattering and dynamic folds are approximated. The official export lacks HoM's derived JPEG editing payload. Keep source files private.
- **Eyes and brows.** Both approximate refracting corneas with front-projected iris textures and independent joint pivots. Upstream also bakes the tear rims with the eyes, fixes mirrored winding and exports a wetter coated eye in D. The slightly heavier upper edge and dark corners read clearly. The catchlight does not reproduce the full live refraction. Upstream uses solid strips on a masked atlas for eyebrows and lashes plus painted brow roots. A and M use a separate 2048 × 520 blended patch, 563 vertices, 986 triangles, 33 driven targets. A has 338 lash paths versus upstream 306. Both omit fine facial down.
- **Rig.** HoM preserves 16 native joints, float weights, position morphs and translation-only inverse binds. Upstream renames joints, estimates eight leg and toe joints from cross sections, redistributes pelvis weights, merges influences and quantises the strongest four to a sum of 255. [Hip and knee test](../../generated/VTR-008D/legs.png) shows trouser and shoe movement with a rising hem. This single pose cannot certify seated drape. Hand closure uses two additional body shapes, with no articulated finger rig.
- **Facial controls.** rig.js provides 52 ARKit names plus 22 native individual controls. The six grouped shapes combine inner brows, cheek puff, funnel, pucker and two rolls. Select either the group or its parts. Preserve the mapping as a controller layer over HoM's 68 originals. Eye-look shapes drive lids only. Rotate LeftEye and RightEye separately. Upstream records full lid looks at 25° up, 30° down and 34° sideways. Nonlinear live corrections are lost between sampled endpoints.
- **Clothing.** HoM uses the fitted cloth and mask, upstream forces static cover, removes isolated scraps and smooths some garment weights. Neither provides an intact concealed body. Stock imports keep garment objects separate. Replacing a garment that reveals new skin requires rebuilding covered anatomy from the source stage. New dresses, lining, shoes and heel logic merit separate tests. Official accessories partition trim, lenses and stones by material ID. HoM fits private neutral instances. North supplies no accessory validation here.
- **Reliability and credits.** Official export serialises through engine.alone, waits on assets, checks interruption and context loss, reports progress and restores state. B and C left checked state unchanged and returned GL error 0. One initial Edge exit required a cached retry, and one later launch stalled. Cause unknown. C requires CompressionStream for optional compressed content. The importer checks the generator string Photohuman, so it cannot open unmodified HoM files through its custom path. Upstream requires docs/licenses/GNM.txt and embeds three licence strings, including Apache and tongue MIT text, attribution and expression metadata. HoM carries a short notice. Preserve the fuller notices through any downstream conversion, including an accompanying credits file when metadata is stripped. See [credits](../../generated/VTR-008D/pin/docs/CREDITS.md). No external inference dependency added.
- **Textual conflicts.** git merge-file on exact fork/base/upstream blobs found eight overlaps. Only src/clothes.js conflicts, in the returned API. HoM needs tiles and upstream needs cover and still. README, hair/hair, materials/cloth, materials/eyes, materials/skin, people and ui/people combine textually. This is a file-level trial, not a merge into a Git branch.
- **Semantic conflicts.** Keeping all three cloth fields still fails the HoM UV shader. [Compiler log](../../generated/VTR-008D/mix.log) shows missing Out.rough and Out.open. Declaring those floats in memory allows M to export with the combined shader sources. The old modules alone use incompatible skin samplers and cloth inputs, as X demonstrates. Recheck private hair textures, eyes, mask rules, storage, UI and uniforms at every upstream refresh. No production adapter has been installed.


## Blender and Babylon evidence

**Blender 5.3.1.** Reviewed the importer before invoking load in background factory sessions with auto-execution disabled. No preference changes saved or add-on installed. Standard imports use the existing office world, camera, lights and film response. A retains its authored skin settings. B has stock PBR. D uses upstream scattering, eye coat and cloth specular changes. D first renders the native 512 × 256 environment, camera, room image and grade from C, then renders under the A rig. C has zero extra lamps because both source switches were off. Portrait tests use Cycles 32 samples with denoising. [Matched material and blink sheet](../../generated/VTR-008D/blender.png). B and C have matching decoded morph hashes. Of 22 material images only Eyes color differs by file hash. D versus B therefore includes that small export variation.

All A/B/C/D/H files reopened with unchanged mesh inventories and no unpacked file images. Separate edit copies retained a 0.5 mm basis edit and 0.55 blink. A has 85 dependent drivers across six meshes. B/D have 74 Face and two Skin shapes with zero drivers. M reopens with its 33 brow drivers and linked lashes verified. Stock import can add an Icosphere rig display helper, excluded from GLB geometry counts. Blender logged denied external thumbnail writes. Masters saved and reopened. The old black band was reproduced by changing A's brow texture to Channel Packed only in memory. The saved Straight alpha master and both upstream versions show no band. [Workbench comparison](../../generated/VTR-008D/workbench.png). These are controlled renders, not a capture of the owner's viewport.

**Hair.** Bald C correctly contains no scalp curves. [H comparison](../../generated/VTR-008D/hair.png) and [hairline crops](../../generated/VTR-008D/hairline.png) use a short temporary groom. H adds 95,726 scalp triangles. Blender hides the strips and restores 73,357 curves, ten points each, attached to Head. A 1 mm point edit survived reopening. The browser edges look coarse around the temples and crown. No obvious major sorting failure in these two views. The curves read softer and darker under the native scene. Use them for density and root placement reference. Individually manipulating 733,570 points in one head-bound groom is a poor starting point for graphic Marcel ridges and a separate ivory forelock. Neither a shoulder-length collision test nor final styling was attempted.

**Babylon.js 6.7.0.** Same right-handed camera, office HDR, key, fill, glint, shadows and display curve as 008C, with explicit camera selection for C. Stills average 3 × 3 samples down to 800 × 1000. [Angles and full body](../../generated/VTR-008D/angles.png) show the preserved silhouette and intact neck turn. B and C look intact at rest. B's blink, smile, brow and combined expressions produce massive outlying triangles. C reproduces the combined failure. Independent eye yaw and reset work. Every tested reset matched its neutral PNG byte for byte. No GL error exposed the distortion.

**Encoding experiment.** Upstream glb.js points sparse accessors at one zero-filled view. U removes the explicit base view on the 221 nonempty sparse accessors, using implicit zeros. P expands those deltas into separate buffers. B, C, U and P have identical hashes of decoded morph vectors. U and P produced byte-identical images in all 13 tested views. This isolates a loader interaction with the shared base. No conclusion about other Babylon versions or glTF nonconformance. U is 14,540,340 bytes and P 39,012,096. Validate U with other readers before considering adoption.

**Animation risk.** [Pose sheet](../../generated/VTR-008D/expressions.png) compares A and U. Blink 1 and 0.5, smile 0.8, left outer brow 1, individual eye yaw +0.26 / −0.26 radians, combined blink 0.35, smile 0.65, left brow 0.85, both eyes +0.19, then reset. Full closure works. Partial closure and combined gaze reveal dark corneal spots above the lash line. They disappear when only the eyeballs are hidden. [M shows this in both renderers](../../generated/VTR-008D/mixed-blink.png). This affects the current baseline too. [Four direct frames](../../generated/VTR-008D/sampling.png) without portrait downsampling show upstream brow stippling at 0.002 rad steps and changing lash speckles on both. No clear face seam in A, B or M. Neutral and extreme poses alone miss these defects.

## Measurements

[Binary audit, per-primitive counts, image dimensions and mapping](../../generated/VTR-008D/audit.json). Decimal file sizes below, MiB for memory. D uses the C binary.

| Measure | A | B | C | M | H |
|---|---:|---:|---:|---:|---:|
| GLB bytes | 41,523,240 | 14,544,096 | 16,523,728 | 45,543,416 | 22,762,460 |
| Blender MB | 31.89 | 20.84 | 20.84 stock / 22.62 D | 36.04 | 33.38 |
| Meshes / primitives | 13 / 13 | 6 / 12 | 6 / 12 | 13 / 13 | 7 / 14 |
| Vertices | 65,972 | 78,281 | 78,281 | 65,396 | 142,276 |
| Triangles | 110,247 | 128,739 | 128,739 | 109,735 | 224,465 |
| Hair including brows and lashes | 6,394 | 6,784 | 6,784 | 5,882 | 102,510 |
| Materials / textures | 13 / 18 | 8 / 22 | 8 / 22 | 13 / 18 | 8 / 22 |
| RGBA8 MiB, no mips | 138.06 | 217 | 217 | 138.06 | 217 |
| Joints / distinct morphs | 16 / 68 | 24 / 76 | 24 / 76 | 16 / 68 | 24 / 76 |
| Morph MiB stored / expanded | 11.48 / 11.48 | 4.83 / 44.51 | 4.83 / 44.51 | 11.31 / 11.31 | 4.83 / 44.51 |

A/M use six 2048², nine 1024², two 512² and one 2048 × 520 images. B/C/H use eleven 2048², ten 1024² and one 512². These estimates exclude authoring extras, environment, framebuffer, mipmaps, CPU copies and driver overhead. Expanded morph memory sums float vectors per primitive and target including normal channels and empty slots. Stored memory counts referenced buffer views once. Neither estimate is a measured VRAM allocation.

| Single run | Import ms | First ready ms | Neutral draw calls | Median / p95 frame ms |
|---|---:|---:|---:|---:|
| A | 716 | 1,055 | 23 | 1.3 / 2.3 |
| B | 616 | 905 | 22 | 1.1 / 1.7 |
| C | 999 | 1,497 | 22 | 1.4 / 2.1 |
| U | 714 | 1,024 | 22 | 1.0 / 1.8 |
| M | 639 | 956 | 23 | 1.1 / 1.7 |
| H | 824 | 1,151 | 26 | 1.4 / 2.1 |

Edge headless, WebGL2 ANGLE AMD Radeon RX 9060 XT D3D11. Import from loopback starts at ImportMeshAsync. Ready includes scene setup after import, initial render and gl.finish at 2400 × 3000. Then 24 warm neutral render calls, each with gl.finish, at 800 × 1000. SceneInstrumentation counts include scene passes. Single runs, some concurrent processes, caching and no animation or frame pacing. These figures are diagnostic only. They cannot predict game FPS. B/C export calls took 10.88 / 3.19 s in sequence with logging and shader warmup. Blender import/setup and reopen seconds were B 1.56 / 0.12, C 0.95 / 0.11, D 1.05 / 0.13, H 1.43 / 0.20. A reopened in 0.17 s. M setup including save 1.00 s and reopen 0.11 s. The timings cover different work.

The focused checker verifies headers, chunks, embedded images, finite values, bounds when declared, sparse indices, morph counts and nonempty controls, index ranges, normal lengths, UVs, joint indices, normalised weights and translation-only bind inverses. Maximum upstream inverse residual 0.00000135 m. HoM has 1,842 out-of-unit UV components on sneakers only (−0.0574 to 1.1733), compatible with repeat sampling. Upstream repacks into range. No local Khronos validator was found in PATH, project dependencies or npm cache. Independent conformance certification remains open.

Three bald A characters imply 330,741 triangles and 414 MiB RGBA8 base levels. B implies 386,217 and 651 MiB. Three H characters imply 673,395 triangles. Allow about a third more for complete mip chains. Shared clothes, texture downsizing, pruning unseen parts, fewer facial targets and distance-based hair geometry should precede tests alongside cards, environment and background characters. No three-opponent benchmark was performed.

## Proposed work after owner approval

- **VTR-008E · Blink clearance.** Keep A as the regression reference. Test intermediate corrective shapes across blink and gaze, including both renderers, and filter lash coverage. Require no corneal breakthrough across the transition.
- **VTR-008F · Selective studio update.** Review M versus A first. Bring across the required skin, lip and eye inputs with corresponding shader contracts, keep filtered brows, separate editable parts, raw maps and driver setup. Add embedded notices, source mapping and export-state tests. Repeat on another identity and an accessory case.
- **VTR-008G · Rig and clothing.** Add a non-destructive ARKit mapping, then evaluate leg and hand controls and a source-stage full-body option for changing garments. Check a seated pose and avoid duplicate painted brows.
- **VTR-008H · Gameplay derivative.** Test sparse reader compatibility, hair cards, atlas sizes and morph pruning on the game's actual loader. Measure three opponents with the accepted camera and representative scene load. Defer a full upstream importer dependency.

## Reproduce locally

Run from this fork at the pinned revision in PowerShell 7. The generated directory is local and private. These commands replace same-named 008D files. Archive it first if retaining multiple runs. The lab checks the source illustration hash and the pinned overlay. When the overlay is absent, pass prepare.mjs a local Git repo containing the exact upstream commit. On a connected machine Git can fetch the upstream commit into a separate bare object store. No changes to the production remote are necessary.

~~~powershell
$r='research/vtr/evidence/VTR-008D'
$o='research/vtr/generated/VTR-008D'
$bl='D:/Steam/steamapps/common/Blender/blender.exe'
node "$r/prepare.mjs"
node "$r/overlap.mjs"
node "$r/lab.mjs" export
node "$r/lab.mjs" legacy
node "$r/lab.mjs" mix  # expected missing shader fields, see mix.log
$env:PROBE_FIELDS='1'
node "$r/lab.mjs" mix
Remove-Item Env:PROBE_FIELDS
node "$r/lab.mjs" hair
node "$r/probe.mjs"
foreach($id in 'A','B','C','U','P','X','Y','M','H'){node "$r/lab.mjs" $id}
$env:DETAIL='1'
foreach($id in 'A','U'){node "$r/lab.mjs" $id}
Remove-Item Env:DETAIL
foreach($id in 'A','B','C','D','H'){
  & $bl -b --factory-startup --disable-autoexec -t 8 --python-exit-code 1 -P "$r/blender.py" -- $id
}
foreach($script in 'mixed','workbench'){
  & $bl -b --factory-startup --disable-autoexec -t 8 --python-exit-code 1 -P "$r/$script.py"
}
node "$r/audit.mjs"
& "$r/sheets.ps1"
node "$r/verify.mjs"
~~~

Requires Node 24, Git, Edge, the existing local Babylon v6 scripts, Blender and the original 008C input and evidence. See lab.mjs for VTR_ROOT, VTR_BABYLON and VTR_EDGE. Use the same profile and port 64010 for reconstruction modes. Run export on a fresh profile for a new fit. A retry can reuse the local person. Keep the hair study last because it changes the experimental groom. The original run used hair before legacy, which restored bald hair. Export calls use the official module directly with a controlled 800 × 1000 scene instead of the UI's automatic 1920 long edge. The harness is coupled to the pinned 008C viewer and scripts. Allow small run-to-run cloth, eye texture and timing changes. A future change of footwear requires remeasuring the sole offset.
