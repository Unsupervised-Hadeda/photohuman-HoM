# GLB writer defect observed during VTR-008D-A

`GLB.mesh()` serializes indices without checking that they are less than the
POSITION accessor count. A synthetic mesh with three positions and indices
`[0, 1, 3]` is accepted by `mesh()` and `finish()`, although index `3` is
out of range. This can produce an invalid primitive if malformed mesh data
reaches the writer.

The regression suite verifies that valid indices are preserved and in range.
It does not encode acceptance of invalid indices as expected behavior. No
production source or generated export was changed; the existing exporter
pipeline's inputs were not audited for this condition.
