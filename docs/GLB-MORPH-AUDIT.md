# GLB morph target integrity audit

`tools/glb-morph-audit.mjs` is a dependency-free, offline, read-only inspector for GLB 2.0 morph data. It decodes supported logical morph vectors, checks structure and numeric values, measures individual position deformations, fingerprints decoded values, and compares two files without rewriting either one.

It verifies data properties only. A successful audit does not prove that Blender, Babylon.js, or another reader will display the file correctly, and it does not judge likeness or artistic quality.

## Usage

Run with Node.js 24:

```sh
node tools/glb-morph-audit.mjs character.glb
node tools/glb-morph-audit.mjs "exports/character master.glb" --json
node tools/glb-morph-audit.mjs A.glb --compare B.glb
node tools/glb-morph-audit.mjs A.glb --compare B.glb --json
```

Paths are ordinary command-line arguments, so spaces are supported. The utility reads only the named files. It does not prompt, write, fetch URIs, load external buffers, or invoke Blender or a renderer.

Exit codes:

| Code | Meaning |
|---|---|
| `0` | Audit completed without integrity errors or comparison differences. Warnings alone do not fail. |
| `1` | Confirmed integrity error, invalid GLB structure, or comparison difference/incompatibility. |
| `2` | Invalid CLI usage, unreadable input, or unsupported/unavailable data prevents a reliable audit. |

With `--json`, one deterministic JSON object is written to stdout. It has `version`, `result`, and `exitCode`; `audit` contains the first asset report. Comparison adds `compare` and `comparison`. Parse and I/O failures use a compact `diagnostics` array when JSON was requested. Human-readable reports go to stdout; non-JSON input errors go to stderr.

An audit report contains:

- `summary`: mesh, primitive and morph-attribute counts, plus diagnostic counts by severity.
- `meshes`: mesh and primitive indices/names, target names and counts, decoded base POSITION fingerprints, mesh default weights, and target-attribute reports. `nodeWeights` records node-specific weights when a node references a mesh.
- Each supported target attribute: accessor identity/type/count and storage form; min/max component delta; displacement statistics; a logical payload fingerprint; and POSITION-only base bounds and deformation results at weights 0, 0.5 and 1.
- `storage`: representation counts, shared base/index/value buffer views, reused morph accessors, overlapping logical accessor byte ranges, and associated informational diagnostics.
- `diagnostics`: `ERROR`, `WARNING`, `INFO`, and `UNSUPPORTED` findings with stable codes and mesh/primitive/target/accessor context when applicable.

A POSITION delta whose own values decode but whose base positions cannot be verified is marked `partially-audited`; its payload hash does not imply that bounds or deformation were measured.

The final result is `PASS`, `PASS WITH WARNINGS`, `FAIL`, or `INCOMPLETE`. Assets without morph targets receive an informational diagnostic and can pass. An unsupported or unavailable feature is never represented as a successful zero deformation.

## Supported decoding and validation

Supported logical data is FLOAT (`componentType: 5126`) VEC3 for POSITION, NORMAL and TANGENT morph deltas, with corresponding base attributes of FLOAT VEC3 for POSITION/NORMAL and FLOAT VEC4 for TANGENT. Dense accessors honor accessor and buffer-view offsets, valid interleaved byte strides, and little-endian float32 values. Referenced embedded data must be present in the GLB BIN chunk.

Sparse accessors support explicit dense base data and implicit all-zero bases. Sparse indices support UNSIGNED_BYTE, UNSIGNED_SHORT and UNSIGNED_INT. Sparse index and value offsets are honored. Sparse entries must be in range and strictly increasing; count, type, alignment and byte ranges are checked before decoding. Each accessor is expanded into a new private array, so shared source views remain unchanged and overrides from one target cannot affect another.

Each expanded accessor is limited to 64 MiB. This bound is checked with safe-integer arithmetic before allocating decoded arrays. The utility decodes one accessor at a time; it does not apply sparse values to source buffers. Invalid references, mismatched vertex counts, malformed target layouts, non-finite base positions or deltas, and FLOAT overflow during deformation are errors. Optional target names can be absent; unnamed targets are informational, while duplicate names warn and remain index-matched.

Draco and meshopt compression, unsupported morph semantics or accessor representations, external buffers, and missing embedded data cannot be decoded. They are reported as `UNSUPPORTED`; the result is `INCOMPLETE` unless a confirmed integrity error also exists. No decompression or external resource access is attempted.

## Measurements and deformation

For each decoded attribute, component extrema and each vector's Euclidean magnitude are calculated from the decoded float32 values. The report includes maximum, mean and root-mean-square vector magnitude, affected and zero-delta vertex counts, affected percentage, largest-displacement vertex index, and non-finite component count. A vertex is classified as affected when any component's absolute value is greater than `1e-8`; values at or below that threshold are classified as zero for the affected-vertex count. The original decoded data and its fingerprint are not rounded by this threshold.

POSITION displacement ratio is maximum POSITION delta magnitude divided by the diagonal of the bounding box computed from the actual decoded base positions. The ratio is `null` when the base bounds have zero size. Declared accessor `min`/`max` values are not used in place of decoded positions.

For each POSITION target, the audit mathematically evaluates:

```text
deformedPosition = basePosition + weight × delta
```

at weights 0.0, 0.5 and 1.0. It reports resulting bounds, bounds diagonal, maximum displacement and ratios relative to the base diagonal. Non-finite or out-of-float32-range coordinates are errors. A maximum displacement over 0.25× the base diagonal or resulting bounds over 1.5× the base diagonal is a clearly labelled heuristic warning, not a corruption verdict. These scale-independent thresholds can flag unusual but valid art for review. A zero-size base has no meaningful ratio.

NORMAL and TANGENT deltas receive the same component and vector statistics but no POSITION bounds or displacement ratios. Morph weights are reported and count-validated; they are not applied to the three fixed mathematical probes.

These calculations do not include skinning, animation, combined targets, renderer-specific behavior, collision, facial clearance, or visual review.

## Fingerprints and representation diagnostics

`payloadFingerprint` is SHA-256 over the decoded logical vector values serialized as little-endian float32, vertex order then component order (x, y, z). Signed zero is canonicalized to positive zero. No accessor index, byte offset, buffer-view identity, sparse layout, or padding enters this payload hash. Non-finite values do not receive a successful payload fingerprint.

`identityFingerprint` is a separate SHA-256 over canonical JSON identity metadata (mesh, primitive, target indices, optional name, semantic, vertex count, three-component layout, and payload hash). Compare mode uses the payload values for numerical equivalence and reports identity/layout changes separately.

Storage diagnostics distinguish dense, implicit-zero, sparse-with-implicit-base and sparse-with-explicit-base data. Shared views and overlapping logical accessor ranges are reported separately: sharing a buffer view alone does not establish that the referenced byte ranges overlap. Shared-base entries retain `accessorIndices` for all distinct references, plus `sparseExplicitAccessorIndices`, `verifiedZeroSparseAccessorIndices`, and `denseAccessorIndices`. `bufferViewFullyZero` is determined by examining every byte in the complete view; verified zero sparse accessor ranges alone do not imply that the rest of the view is zero. A shared explicit zero-base diagnostic requires at least two distinct sparse accessors whose decoded explicit bases are zero. Additional dense references do not suppress it. The diagnostic remains an `INFO` reader-compatibility observation, not invalid glTF or a prediction of renderer failure.

Overlap reports are bounded for large assets. `overlappingAccessorRanges` retains at most 32 deterministic example pairs, rather than every overlapping pair. The additive `overlappingAccessorRangeSummary` field provides the exact `totalOverlappingRangePairCount`, retained-example and buffer-group counts, truncation status, and up to 32 per-buffer groups with exact pair counts and representative examples. A single `overlapping-accessor-ranges-summary` informational diagnostic replaces one diagnostic per pair. This bounds pair details and diagnostic volume while preserving the complete count; consumers that previously treated `overlappingAccessorRanges` as exhaustive should use the summary count and treat that array as samples. Interleaved element ranges are not expanded into per-vertex intervals; they are marked as not checked for overlap rather than treated as overlapping.

## Comparison strategy

Comparison is conservative and exact:

1. The left file is the baseline and the right file is the candidate. Pair meshes, primitives and target slots by their array indices; items only on the candidate are `additional-*`, and items only on the baseline are `missing-*`. Names are compared and reported, not used to pair targets; duplicate names therefore do not create an implicit name-based match.
2. Require the paired primitive vertex counts to match and verify the exact canonical decoded base POSITION sequence by its payload fingerprint. If base positions differ, the tool reports an ordering/layout incompatibility and does not claim that corresponding deltas describe the same vertices. No vertex remapping or approximate matching is attempted.
3. Compare target attribute semantics, accessor counts, and decoded payload fingerprints. A different payload reports the maximum absolute component difference and maximum per-vertex vector difference. Missing/additional targets, renamed targets, base semantic changes, mesh/primitive layout changes, and storage-only changes are kept distinct.

Equivalent dense, implicit sparse and explicit sparse representations produce the same payload fingerprints when their decoded values are equal. A storage-only change—including a changed pattern of shared base, sparse-index or sparse-value views—is reported under `storageDifferences` and can still yield `EQUIVALENT WITH STORAGE DIFFERENCES` with exit code 0. Numerical, identity-name or structural differences are listed separately; incompatibilities are also collected in `incompatibilities`.

Exact base POSITION equality is a conservative correspondence check, not a general topology proof. In particular, this tool does not infer a vertex remap from similar geometry, indices, names, skinning, or images.

## Synthetic example

The regression suite creates three in-memory variants with the same base positions and two independent morph targets:

- **B:** separate sparse accessors share one explicit zero-filled base view.
- **U:** the same sparse values use implicit zero bases.
- **P:** the values are expanded into dense accessors.

The tests assert identical decoded payload hashes, metrics and deformation probes, independent target overrides, unchanged input bytes, and exact comparison equivalence. The shared base is reported as informational reader-compatibility evidence only. These fixtures are synthetic and are not character assets.

Run the Studio exporter, statistics and morph audit tests with:

```sh
node --test tests/studio/glb.test.mjs tests/studio/glb-stats.test.mjs tests/studio/glb-morph-audit.test.mjs
```
