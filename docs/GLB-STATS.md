# GLB asset statistics

`tools/glb-stats.mjs` is an offline, read-only Node.js utility for comparing binary glTF (`.glb`) exports. It inspects container structure and estimates logical geometry and texture costs; it does not edit or convert files.

## Usage

```sh
node tools/glb-stats.mjs character.glb
node tools/glb-stats.mjs "exports/character master.glb" --json
```

The default report is intended for a terminal. `--json` writes one deterministic JSON object to stdout; errors go to stderr. A missing argument or unknown option exits with code 2. File, container, and metadata errors exit with code 1. No prompts, dependencies, network access, or external URI resolution are used.

## Example terminal output

The following figures are synthetic and illustrate formatting only:

```text
GLB asset statistics
File: 1024 bytes (1.00 KiB)
GLB version: 2
Chunks: JSON 512 bytes; BIN 484 bytes
Structure: 1 scenes, 2 nodes, 1 meshes, 1 primitives
           2 accessors, 2 buffer views, 1 materials, 0 textures, 0 images
           0 skins, 0 animations

Geometry
  Positions: 3 primitive references; 3 unique stored POSITION accessor vertices
  Submitted vertices: 3; indices: 3; TRIANGLES: 1
  Logical accessor payload: 42 B unique accessors (42 B summed by primitive use)
  Physical buffer-view storage: 42 B unique geometry-referenced views
  sample: 1 primitives; 3 submitted vertices; 3 indices; 1 triangles; 42 B logical geometry
    TRIANGLES indexed; attributes: POSITION
...
```

## JSON report and measurement definitions

Top-level JSON fields are `file`, `structure`, `geometry`, `morphTargets`, `skinning`, `images`, `resourceSummary`, and `warnings`.

- `file` reports total bytes, a base-1024 human-readable size, and GLB version. `structure` counts chunks and glTF arrays; `jsonChunkBytes` and `binaryChunkBytes` include chunk padding.
- For each primitive, `positionAccessorVertexCount` is the accessor's declared count. `submittedVertexCount` uses the index count for indexed primitives and POSITION count otherwise. `primitivePositionAccessorVertexCount` sums POSITION counts by primitive reference. `uniqueStoredPositionAccessorVertexCount` sums distinct referenced POSITION accessors. Neither implies geometric vertex deduplication.
- `triangleCount` is populated only for `TRIANGLES` primitives, based on the submitted element count divided by three. Other topologies are named but have no triangle total.
- Accessor logical payload is `count × component count × component byte width`, including sparse accessors as their dense logical shape; sparse values are not expanded or decoded. Matrix storage padding does not increase this logical figure. `logicalPayloadBytes` counts each distinct accessor once; `referencedLogicalPayloadBytes` sums repeated primitive/target uses. Per-mesh geometry payload counts distinct accessor IDs in that mesh. `uniqueBufferViewStorageBytes` sums each buffer view referenced by those accessors once, including base, sparse index, and sparse value views, alignment, or unused bytes in the view. Shared buffer views are not counted twice within a physical-storage total. If any referenced view's data is unavailable, the physical total is `null` rather than a partial sum.
- The vertex attribute table groups distinct accessors by semantic, including standard and custom attributes. Primitive entries list all available attribute semantics and their logical payload. Morph target counts are per mesh; `distinctExpressionNames` is a separate deduplicated name list. Morph totals similarly distinguish unique accessors from repeated target uses.
- Skin counts include distinct joint node indices across skins. Inverse-bind payload counts distinct inverse-bind accessor IDs. JOINTS and WEIGHTS remain part of base geometry attributes and are not added a second time to that payload.
- Embedded PNG/JPEG encoded size is the buffer-view byte length. PNG IHDR and JPEG frame headers provide dimensions without decoding. Theoretical RGBA8 base memory is `width × height × 4`. The mip estimate sums the same estimate at each level, halving each dimension with a floor and a minimum of one until 1×1. Unique-image memory and encoded totals deduplicate identical embedded image bytes; physical embedded image storage separately counts distinct image buffer views. Repeated texture references do not duplicate image totals.
- Resource-summary categories overlap: file size includes all chunks, physical buffer-view storage can include padding, and logical geometry/morph data can share physical views. Do not add these categories as though they were disjoint. Texture estimates are theoretical and do not predict decoded runtime allocation, Babylon.js allocation, GPU usage, or VRAM.

## Supported features and limitations

The utility parses GLB version 2, JSON and BIN chunks, standard accessor component and value types, indexed and non-indexed triangles, named morph targets, skins, inverse bind accessors, and embedded PNG/JPEG dimension headers. It checks container lengths, chunk bounds, references, accessor ranges, sparse index/value buffer-view bounds, and basic image-header boundaries. Each buffer view is checked against its own buffer's declared length; only the embedded buffer is checked against the GLB BIN chunk. External buffer data and URIs are never fetched or resolved. Unsupported primitive topologies are identified without extrapolated triangle totals.

It does not perform full glTF conformance validation, sparse accessor expansion, Draco or meshopt decompression, image decoding, external URI fetching, geometric vertex deduplication, morph deformation, or animation evaluation. Unsupported or unavailable measurements are reported with `null`, a status, or a warning rather than fabricated zeroes. Unrecognised component/accessor types and invalid references are rejected. Unknown GLB chunks are ignored with a warning.

The tool measures static file metadata only. It does not modify character assets and cannot infer draw calls, rendering performance, FPS, or actual runtime/GPU memory.
