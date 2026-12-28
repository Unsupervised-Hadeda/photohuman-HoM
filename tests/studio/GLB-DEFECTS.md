# GLB writer defect observed during VTR-008D-A — resolved

`GLB.mesh()` now checks every index against the POSITION vertex count before
writing any mesh data. A synthetic mesh with three positions and indices
`[0, 1, 3]` is rejected with an error naming the mesh and invalid index.
Rejected mesh data leaves the writer unchanged and usable.

Regression coverage verifies valid triangle indices using Uint8Array,
Uint16Array, and Uint32Array inputs, rejects indices equal to or greater than
the vertex count, and verifies writer usability after rejection. This resolves
the writer validation defect; it does not audit the existing exporter
pipeline's inputs or expand validation to other glTF constraints.
