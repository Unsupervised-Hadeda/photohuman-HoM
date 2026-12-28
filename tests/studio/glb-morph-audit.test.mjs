import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  analyzeGlbMorphs,
  compareGlbMorphs,
} from '../../tools/glb-morph-audit.mjs'

const toolPath = fileURLToPath(new URL('../../tools/glb-morph-audit.mjs', import.meta.url))
const POSITION = [
  0, 0, 0,
  1, 0, 0,
  0, 1, 0,
  0, 0, 1,
]
const DELTAS = [
  [0, 0, 0, 0.2, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0.3, 0, 0, 0, 0, 0, 0.4],
]

function floatBytes(values) {
  const bytes = Buffer.alloc(values.length * 4)
  values.forEach((value, index) => bytes.writeFloatLE(value, index * 4))
  return bytes
}

function fixtureDocument() {
  return {
    asset: { version: '2.0' },
    buffers: [{ byteLength: 0 }],
    bufferViews: [],
    accessors: [],
    meshes: [],
    nodes: [],
  }
}

function binaryBuilder(document) {
  const chunks = []
  let length = 0
  return {
    addView(bytes, { byteStride } = {}) {
      const padding = (4 - length % 4) % 4
      if (padding) {
        chunks.push(Buffer.alloc(padding))
        length += padding
      }
      const view = { buffer: 0, byteOffset: length, byteLength: bytes.length }
      if (byteStride !== undefined) view.byteStride = byteStride
      const viewIndex = document.bufferViews.push(view) - 1
      chunks.push(Buffer.from(bytes))
      length += bytes.length
      document.buffers[0].byteLength = length
      return viewIndex
    },
    bytes() {
      return Buffer.concat(chunks)
    },
  }
}

function addAccessor(document, builder, values, {
  type = 'VEC3',
  componentType = 5126,
  count = values.length / 3,
  byteStride,
  byteOffset = 0,
} = {}) {
  const bufferView = builder.addView(floatBytes(values), { byteStride })
  return document.accessors.push({ bufferView, byteOffset, componentType, type, count }) - 1
}

function encodeIndices(indices, componentType, leadingBytes = 0) {
  const bytesPerIndex = { 5121: 1, 5123: 2, 5125: 4 }[componentType]
  const bytes = Buffer.alloc(leadingBytes + indices.length * bytesPerIndex)
  indices.forEach((value, index) => {
    const offset = leadingBytes + index * bytesPerIndex
    if (componentType === 5121) bytes.writeUInt8(value, offset)
    else if (componentType === 5123) bytes.writeUInt16LE(value, offset)
    else bytes.writeUInt32LE(value, offset)
  })
  return bytes
}

function addSparseAccessor(document, builder, values, {
  count = 4,
  indices = [1],
  indexComponentType = 5121,
  indexOffset = 1,
  valuesOffset = 4,
  baseView,
} = {}) {
  const indicesView = builder.addView(encodeIndices(indices, indexComponentType, indexOffset))
  const encodedValues = Buffer.alloc(valuesOffset + values.length * 4)
  floatBytes(values).copy(encodedValues, valuesOffset)
  const valuesView = builder.addView(encodedValues)
  const accessor = {
    componentType: 5126,
    type: 'VEC3',
    count,
    sparse: {
      count: indices.length,
      indices: { bufferView: indicesView, componentType: indexComponentType, byteOffset: indexOffset },
      values: { bufferView: valuesView, byteOffset: valuesOffset },
    },
  }
  if (baseView !== undefined) accessor.bufferView = baseView
  return document.accessors.push(accessor) - 1
}

function glbBuffer(document, binary = Buffer.alloc(0)) {
  const json = Buffer.from(JSON.stringify(document))
  const jsonChunk = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 0x20)])
  const binaryChunk = Buffer.concat([binary, Buffer.alloc((4 - binary.length % 4) % 4)])
  const hasBinary = document.buffers.length > 0
  const totalLength = 12 + 8 + jsonChunk.length + (hasBinary ? 8 + binaryChunk.length : 0)
  const bytes = Buffer.alloc(totalLength)
  bytes.writeUInt32LE(0x46546c67, 0)
  bytes.writeUInt32LE(2, 4)
  bytes.writeUInt32LE(totalLength, 8)
  bytes.writeUInt32LE(jsonChunk.length, 12)
  bytes.writeUInt32LE(0x4e4f534a, 16)
  jsonChunk.copy(bytes, 20)
  if (hasBinary) {
    const offset = 20 + jsonChunk.length
    bytes.writeUInt32LE(binaryChunk.length, offset)
    bytes.writeUInt32LE(0x004e4942, offset + 4)
    binaryChunk.copy(bytes, offset + 8)
  }
  return bytes
}

function characterGlb(representation, options = {}) {
  const document = fixtureDocument()
  const builder = binaryBuilder(document)
  const positionAccessor = addAccessor(document, builder, POSITION)
  const targets = []

  if (representation === 'B' || representation === 'explicit-nonzero') {
    const base = representation === 'B' ? Array(12).fill(0) : [
      0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]
    const sharedBaseView = builder.addView(floatBytes(base))
    for (let targetIndex = 0; targetIndex < DELTAS.length; targetIndex++) {
      const indices = options.indices?.[targetIndex] ?? (targetIndex === 0 ? [1] : [1, 3])
      const values = options.values?.[targetIndex]
        ?? indices.flatMap((vertexIndex) => DELTAS[targetIndex].slice(vertexIndex * 3, vertexIndex * 3 + 3))
      const sparseAccessor = addSparseAccessor(document, builder, values, {
        count: options.count ?? 4,
        indices,
        indexComponentType: options.indexComponentType ?? 5121,
        indexOffset: options.indexOffset ?? 1,
        valuesOffset: options.valuesOffset ?? 4,
        baseView: sharedBaseView,
      })
      targets.push({ POSITION: sparseAccessor })
    }
  } else if (representation === 'U') {
    for (let targetIndex = 0; targetIndex < DELTAS.length; targetIndex++) {
      const indices = options.indices?.[targetIndex] ?? (targetIndex === 0 ? [1] : [1, 3])
      const values = options.values?.[targetIndex]
        ?? indices.flatMap((vertexIndex) => DELTAS[targetIndex].slice(vertexIndex * 3, vertexIndex * 3 + 3))
      targets.push({
        POSITION: addSparseAccessor(document, builder, values, {
          count: options.count ?? 4,
          indices,
          indexComponentType: options.indexComponentType ?? 5121,
          indexOffset: options.indexOffset ?? 1,
          valuesOffset: options.valuesOffset ?? 4,
        }),
      })
    }
  } else if (representation === 'P') {
    for (const delta of options.deltas ?? DELTAS) {
      targets.push({ POSITION: addAccessor(document, builder, delta) })
    }
  }

  document.meshes.push({
    name: 'synthetic head',
    primitives: [{ attributes: { POSITION: positionAccessor }, targets }],
    extras: { targetNames: ['smile', 'blink'] },
  })
  document.nodes.push({ mesh: 0 })
  return { document, binary: builder.bytes(), bytes: null }
}

function encodedFixture(representation, options) {
  const fixture = characterGlb(representation, options)
  fixture.bytes = glbBuffer(fixture.document, fixture.binary)
  return fixture
}

function addDenseTargetsSharingView(fixture, count) {
  const mesh = fixture.document.meshes[0]
  const primitive = mesh.primitives[0]
  const bufferView = fixture.document.accessors[primitive.targets[0].POSITION].bufferView
  for (let index = 0; index < count; index++) {
    const accessorIndex = fixture.document.accessors.push({
      bufferView,
      componentType: 5126,
      type: 'VEC3',
      count: 4,
    }) - 1
    primitive.targets.push({ POSITION: accessorIndex })
    mesh.extras.targetNames.push(`dense-${index}`)
  }
  fixture.bytes = glbBuffer(fixture.document, fixture.binary)
  return fixture
}

function appendToBufferView(fixture, bufferViewIndex, bytes) {
  const view = fixture.document.bufferViews[bufferViewIndex]
  const insertionPoint = view.byteOffset + view.byteLength
  fixture.binary = Buffer.concat([
    fixture.binary.subarray(0, insertionPoint),
    bytes,
    fixture.binary.subarray(insertionPoint),
  ])
  for (const [index, otherView] of fixture.document.bufferViews.entries()) {
    if (index !== bufferViewIndex && otherView.byteOffset >= insertionPoint) {
      otherView.byteOffset += bytes.length
    }
  }
  view.byteLength += bytes.length
  fixture.document.buffers[0].byteLength = fixture.binary.length
  fixture.bytes = glbBuffer(fixture.document, fixture.binary)
  return fixture
}

function highFanoutFixture(accessorCount) {
  const document = fixtureDocument()
  const builder = binaryBuilder(document)
  const position = addAccessor(document, builder, POSITION)
  const sharedView = builder.addView(floatBytes(DELTAS[0]))
  const targets = []
  for (let index = 0; index < accessorCount; index++) {
    const accessorIndex = document.accessors.push({
      bufferView: sharedView,
      componentType: 5126,
      type: 'VEC3',
      count: 4,
    }) - 1
    targets.push({ POSITION: accessorIndex })
  }
  document.meshes.push({
    primitives: [{ attributes: { POSITION: position }, targets }],
    extras: { targetNames: targets.map((_, index) => `target-${index}`) },
  })
  return glbBuffer(document, builder.bytes())
}

function diagnosticCodes(report, severity) {
  return report.diagnostics.filter((item) => item.severity === severity).map((item) => item.code)
}

function setBasePositions(fixture, values) {
  const accessor = fixture.document.accessors[0]
  const view = fixture.document.bufferViews[accessor.bufferView]
  floatBytes(values).copy(fixture.binary, view.byteOffset)
  fixture.bytes = glbBuffer(fixture.document, fixture.binary)
}

function outputBySemantic(report, semantic = 'POSITION') {
  return report.meshes[0].primitives[0].targets
    .map((target) => target.attributes.find((attribute) => attribute.semantic === semantic))
}

test('B/U/P encodings share logical hashes and deformation results without contaminating shared bases', () => {
  const b = encodedFixture('B')
  const u = encodedFixture('U')
  const p = encodedFixture('P')
  const originals = [b, u, p].map(({ bytes }) => Buffer.from(bytes))
  const reports = [b, u, p].map(({ bytes }) => analyzeGlbMorphs(bytes))

  for (const report of reports) assert.equal(report.result, 'PASS')
  const [bTargets, uTargets, pTargets] = reports.map((report) => outputBySemantic(report))
  assert.deepEqual(bTargets.map(({ payloadFingerprint }) => payloadFingerprint), [
    uTargets[0].payloadFingerprint,
    uTargets[1].payloadFingerprint,
  ])
  assert.deepEqual(bTargets.map(({ payloadFingerprint }) => payloadFingerprint), [
    pTargets[0].payloadFingerprint,
    pTargets[1].payloadFingerprint,
  ])
  assert.deepEqual(bTargets.map(({ metrics, deformation }) => ({ metrics, deformation })), [
    { metrics: uTargets[0].metrics, deformation: uTargets[0].deformation },
    { metrics: uTargets[1].metrics, deformation: uTargets[1].deformation },
  ])
  assert.deepEqual(bTargets.map(({ metrics, deformation }) => ({ metrics, deformation })), [
    { metrics: pTargets[0].metrics, deformation: pTargets[0].deformation },
    { metrics: pTargets[1].metrics, deformation: pTargets[1].deformation },
  ])
  assert.equal(bTargets[0].storage, 'sparse-explicit')
  assert.equal(uTargets[0].storage, 'sparse-implicit')
  assert.equal(pTargets[0].storage, 'dense')
  assert.deepEqual(reports[0].storage.sharedBaseBufferViews[0].accessorIndices, [1, 2])
  assert.equal(reports[0].storage.sharedBaseBufferViews[0].baseClassification, 'verified-zero')
  assert.ok(diagnosticCodes(reports[0], 'INFO').includes('shared-zero-base'))
  assert.equal(reports[0].storage.representationCounts.sparseExplicitBase, 2)
  assert.equal(reports[1].storage.representationCounts.sparseImplicitBase, 2)
  assert.equal(reports[2].storage.representationCounts.dense, 2)
  assert.deepEqual([b, u, p].map(({ bytes }) => bytes), originals)

  for (const other of [u.bytes, p.bytes]) {
    const compared = compareGlbMorphs(b.bytes, other)
    assert.equal(compared.comparison.equivalent, true)
    assert.equal(compared.comparison.differences.length, 0)
    assert.equal(compared.comparison.storageDifferences.length, 2)
  }
  const sharedBaseStorageDifference = compareGlbMorphs(b.bytes, u.bytes).comparison.storageDifferences[0]
  assert.ok(sharedBaseStorageDifference.sharedViewDifferences.base)
})

test('recognizes shared explicit sparse zero bases among mixed accessor references', () => {
  const mixed = addDenseTargetsSharingView(encodedFixture('B'), 2)
  const mixedReport = analyzeGlbMorphs(mixed.bytes)
  const mixedGroup = mixedReport.storage.sharedBaseBufferViews[0]
  assert.equal(mixedGroup.baseClassification, 'verified-zero')
  assert.equal(mixedGroup.bufferViewFullyZero, true)
  assert.deepEqual(mixedGroup.sparseExplicitAccessorIndices, [1, 2])
  assert.deepEqual(mixedGroup.verifiedZeroSparseAccessorIndices, [1, 2])
  assert.deepEqual(mixedGroup.denseAccessorIndices, [3, 4])
  assert.equal(mixedGroup.accessorIndices.length, 4)
  assert.ok(diagnosticCodes(mixedReport, 'INFO').includes('shared-zero-base'))

  const partiallyZeroView = addDenseTargetsSharingView(
    encodedFixture('B'),
    1,
  )
  const baseViewIndex = partiallyZeroView.document.accessors[1].bufferView
  appendToBufferView(partiallyZeroView, baseViewIndex, Buffer.from([1, 0, 0, 0]))
  const partialReport = analyzeGlbMorphs(partiallyZeroView.bytes)
  const partialGroup = partialReport.storage.sharedBaseBufferViews[0]
  assert.equal(partialGroup.baseClassification, 'verified-zero')
  assert.equal(partialGroup.bufferViewFullyZero, false)
  assert.ok(diagnosticCodes(partialReport, 'INFO').includes('shared-zero-base'))

  const nonZeroMixed = addDenseTargetsSharingView(encodedFixture('explicit-nonzero'), 1)
  const nonZeroReport = analyzeGlbMorphs(nonZeroMixed.bytes)
  assert.equal(nonZeroReport.storage.sharedBaseBufferViews[0].baseClassification, 'non-zero-or-unverified')
  assert.equal(nonZeroReport.storage.sharedBaseBufferViews[0].bufferViewFullyZero, false)
  assert.ok(diagnosticCodes(nonZeroReport, 'INFO').includes('shared-base'))
  assert.ok(!diagnosticCodes(nonZeroReport, 'INFO').includes('shared-zero-base'))
})

test('does not count repeated references to one sparse accessor as independent shared bases', () => {
  const fixture = encodedFixture('B')
  const primitive = fixture.document.meshes[0].primitives[0]
  primitive.targets[1] = { POSITION: primitive.targets[0].POSITION }
  fixture.bytes = glbBuffer(fixture.document, fixture.binary)
  const report = analyzeGlbMorphs(fixture.bytes)
  const group = report.storage.sharedBaseBufferViews[0]
  assert.deepEqual(group.accessorIndices, [1])
  assert.deepEqual(group.sparseExplicitAccessorIndices, [1])
  assert.equal(group.baseClassification, 'non-zero-or-unverified')
  assert.ok(diagnosticCodes(report, 'INFO').includes('reused-morph-accessor'))
  assert.ok(!diagnosticCodes(report, 'INFO').includes('shared-zero-base'))
})

test('dense POSITION, NORMAL, and VEC3 TANGENT deltas audit across meshes and primitives', () => {
  const document = fixtureDocument()
  const builder = binaryBuilder(document)
  const position = addAccessor(document, builder, POSITION)
  const normal = addAccessor(document, builder, Array(12).fill(0).map((_, index) => index % 3 === 2 ? 1 : 0))
  const tangent = addAccessor(document, builder, Array(16).fill(0).map((_, index) => index % 4 === 3 ? 1 : 0), {
    type: 'VEC4',
    count: 4,
  })
  const posDelta = addAccessor(document, builder, DELTAS[0])
  const normalDelta = addAccessor(document, builder, Array(12).fill(0))
  const tangentDelta = addAccessor(document, builder, DELTAS[1])
  const primitive = {
    attributes: { POSITION: position, NORMAL: normal, TANGENT: tangent },
    targets: [{ POSITION: posDelta, NORMAL: normalDelta, TANGENT: tangentDelta }],
  }
  document.meshes.push({ name: 'main', primitives: [primitive, { ...primitive }] })
  document.meshes.push({ name: 'detail', primitives: [{ ...primitive, targets: [{ POSITION: posDelta }] }] })
  document.nodes.push({ mesh: 0 }, { mesh: 1 })

  const report = analyzeGlbMorphs(glbBuffer(document, builder.bytes()))
  assert.equal(report.result, 'PASS')
  assert.equal(report.summary.meshCount, 2)
  assert.equal(report.summary.primitiveCount, 3)
  assert.equal(report.summary.morphTargetAttributeCount, 7)
  assert.deepEqual(report.meshes[0].primitives[0].targets[0].attributes.map(({ semantic, count }) => [semantic, count]), [
    ['POSITION', 4],
    ['NORMAL', 4],
    ['TANGENT', 4],
  ])
  assert.equal(outputBySemantic(report, 'NORMAL')[0].metrics.affectedVertexCount, 0)
  assert.equal(outputBySemantic(report, 'TANGENT')[0].accessorType, 'VEC3')
  assert.equal(outputBySemantic(report, 'POSITION')[0].metrics.zeroDeltaVertexCount, 3)
})

test('decodes accessor byte offsets and valid interleaved strides', () => {
  const document = fixtureDocument()
  const builder = binaryBuilder(document)
  const positionInterleaved = Buffer.alloc(POSITION.length / 3 * 16)
  const targetInterleaved = Buffer.alloc(POSITION.length / 3 * 16)
  const interleavedDelta = DELTAS[0]
  for (let vertex = 0; vertex < POSITION.length / 3; vertex++) {
    positionInterleaved.writeFloatLE(99, vertex * 16)
    targetInterleaved.writeFloatLE(99, vertex * 16)
    for (let component = 0; component < 3; component++) {
      positionInterleaved.writeFloatLE(POSITION[vertex * 3 + component], vertex * 16 + 4 + component * 4)
      targetInterleaved.writeFloatLE(interleavedDelta[vertex * 3 + component], vertex * 16 + 4 + component * 4)
    }
  }
  const positionView = builder.addView(positionInterleaved, { byteStride: 16 })
  const position = document.accessors.push({
    bufferView: positionView,
    byteOffset: 4,
    componentType: 5126,
    type: 'VEC3',
    count: 4,
  }) - 1
  const targetView = builder.addView(targetInterleaved, { byteStride: 16 })
  const target = document.accessors.push({
    bufferView: targetView,
    byteOffset: 4,
    componentType: 5126,
    type: 'VEC3',
    count: 4,
  }) - 1
  document.meshes.push({ primitives: [{ attributes: { POSITION: position }, targets: [{ POSITION: target }] }] })

  const report = analyzeGlbMorphs(glbBuffer(document, builder.bytes()))
  const morph = outputBySemantic(report)[0]
  assert.equal(report.result, 'PASS')
  assert.equal(morph.metrics.maxDisplacement, Math.fround(0.2))
  assert.equal(morph.storage, 'dense')
  assert.equal(report.storage.interleavedRangesNotChecked.length, 1)
})

test('handles sparse indices of all supported widths and sparse data offsets', () => {
  for (const componentType of [5121, 5123, 5125]) {
    const report = analyzeGlbMorphs(encodedFixture('U', {
      indexComponentType: componentType,
      indexOffset: componentType === 5121 ? 1 : componentType === 5123 ? 2 : 4,
      valuesOffset: 8,
    }).bytes)
    assert.equal(report.result, 'PASS')
    assert.deepEqual(outputBySemantic(report).map(({ metrics }) => metrics.affectedVertexCount), [1, 2])
  }
})

test('preserves explicit non-zero sparse base values before applying overrides', () => {
  const report = analyzeGlbMorphs(encodedFixture('explicit-nonzero').bytes)
  const first = outputBySemantic(report)[0]
  assert.equal(first.storage, 'sparse-explicit')
  assert.equal(first.metrics.componentMin[0], 0)
  assert.ok(Math.abs(first.metrics.componentMax[0] - 0.2) < 1e-7)
  assert.notEqual(report.storage.sharedBaseBufferViews[0].baseClassification, 'verified-zero')
  assert.ok(diagnosticCodes(report, 'INFO').includes('shared-base'))
})

test('reports unnamed and duplicate names separately from structural failures', () => {
  const unnamed = encodedFixture('P')
  unnamed.document.meshes[0].extras = { targetNames: ['one'] }
  const unnamedReport = analyzeGlbMorphs(glbBuffer(unnamed.document, unnamed.binary))
  assert.equal(unnamedReport.result, 'PASS')
  assert.ok(diagnosticCodes(unnamedReport, 'INFO').includes('unnamed-target'))

  const duplicate = encodedFixture('P')
  duplicate.document.meshes[0].extras.targetNames = ['same', 'same']
  const duplicateReport = analyzeGlbMorphs(glbBuffer(duplicate.document, duplicate.binary))
  assert.equal(duplicateReport.result, 'PASS WITH WARNINGS')
  assert.ok(diagnosticCodes(duplicateReport, 'WARNING').includes('duplicate-target-name'))
})

test('reports zero-size bounds safely and treats large artistic displacement as a warning', () => {
  const zero = encodedFixture('P')
  setBasePositions(zero, Array(12).fill(0))
  const zeroReport = analyzeGlbMorphs(zero.bytes)
  assert.equal(zeroReport.result, 'PASS')
  assert.equal(outputBySemantic(zeroReport)[0].metrics.displacementRatio, null)
  assert.equal(outputBySemantic(zeroReport)[0].deformation.weights[2].expansionRatio, null)

  const large = encodedFixture('P', {
    deltas: [[0, 0, 0, 100, 0, 0, 0, 0, 0, 0, 0, 0], DELTAS[1]],
  })
  const largeReport = analyzeGlbMorphs(large.bytes)
  assert.ok(diagnosticCodes(largeReport, 'WARNING').includes('large-displacement-heuristic'))
  assert.equal(largeReport.result, 'PASS WITH WARNINGS')
})

test('rejects out-of-range, duplicate, and non-increasing sparse indices', () => {
  const outOfRange = analyzeGlbMorphs(encodedFixture('U', {
    indices: [[4], [2, 3]],
    values: [[0.2, 0, 0], [0, 0.3, 0, 0, 0, 0.4]],
  }).bytes)
  assert.ok(diagnosticCodes(outOfRange, 'ERROR').includes('sparse-index-out-of-range'))

  const duplicate = analyzeGlbMorphs(encodedFixture('U', {
    indices: [[1, 1], [2, 3]],
    values: [[0.1, 0, 0, 0.2, 0, 0], [0, 0.3, 0, 0, 0, 0.4]],
  }).bytes)
  assert.ok(diagnosticCodes(duplicate, 'ERROR').includes('sparse-index-order'))

  const unsorted = analyzeGlbMorphs(encodedFixture('U', {
    indices: [[2, 1], [2, 3]],
    values: [[0, 0, 0, 0.2, 0, 0], [0, 0.3, 0, 0, 0, 0.4]],
  }).bytes)
  assert.ok(diagnosticCodes(unsorted, 'ERROR').includes('sparse-index-order'))
})

test('rejects invalid sparse counts, sparse value ranges, and buffer-view references', () => {
  const invalidCount = encodedFixture('U')
  invalidCount.document.accessors[1].sparse.count = 5
  const countReport = analyzeGlbMorphs(glbBuffer(invalidCount.document, invalidCount.binary))
  assert.ok(diagnosticCodes(countReport, 'ERROR').includes('invalid-sparse-count'))

  const truncated = encodedFixture('U')
  const valuesView = truncated.document.accessors[1].sparse.values.bufferView
  truncated.document.bufferViews[valuesView].byteLength = 8
  const truncatedReport = analyzeGlbMorphs(glbBuffer(truncated.document, truncated.binary))
  assert.ok(diagnosticCodes(truncatedReport, 'ERROR').includes('sparse-values-out-of-bounds'))

  const invalidView = encodedFixture('U')
  invalidView.document.accessors[1].sparse.indices.bufferView = 99
  const invalidViewReport = analyzeGlbMorphs(glbBuffer(invalidView.document, invalidView.binary))
  assert.ok(diagnosticCodes(invalidViewReport, 'ERROR').includes('invalid-buffer-view'))
})

test('rejects target vertex-count mismatches, non-finite bases, and non-finite deltas', () => {
  const mismatch = encodedFixture('P')
  mismatch.document.accessors[1].count = 3
  const mismatchReport = analyzeGlbMorphs(glbBuffer(mismatch.document, mismatch.binary))
  assert.ok(diagnosticCodes(mismatchReport, 'ERROR').includes('target-count-mismatch'))

  const nonFiniteBase = encodedFixture('P')
  setBasePositions(nonFiniteBase, [0, 0, 0, Infinity, 0, 0, 0, 1, 0, 0, 0, 1])
  const baseReport = analyzeGlbMorphs(nonFiniteBase.bytes)
  assert.ok(diagnosticCodes(baseReport, 'ERROR').includes('non-finite-base-position'))

  const nanDelta = encodedFixture('P')
  const morphView = nanDelta.document.bufferViews[nanDelta.document.accessors[1].bufferView]
  nanDelta.binary.writeFloatLE(Number.NaN, morphView.byteOffset)
  nanDelta.bytes = glbBuffer(nanDelta.document, nanDelta.binary)
  const deltaReport = analyzeGlbMorphs(nanDelta.bytes)
  assert.ok(diagnosticCodes(deltaReport, 'ERROR').includes('non-finite-morph-delta'))
  assert.equal(outputBySemantic(deltaReport)[0].payloadFingerprint, null)
})

test('rejects unsafe and over-limit allocations before decoding', () => {
  const huge = fixtureDocument()
  huge.accessors.push({ componentType: 5126, type: 'VEC3', count: 6_000_000 })
  huge.meshes.push({ primitives: [{ attributes: { POSITION: 0 }, targets: [{ POSITION: 0 }] }] })
  const hugeReport = analyzeGlbMorphs(glbBuffer(huge))
  assert.ok(diagnosticCodes(hugeReport, 'UNSUPPORTED').includes('memory-limit'))
  assert.equal(hugeReport.result, 'INCOMPLETE')

  const unsafe = fixtureDocument()
  unsafe.accessors.push({ componentType: 5126, type: 'VEC3', count: Number.MAX_SAFE_INTEGER + 1 })
  unsafe.meshes.push({ primitives: [{ attributes: { POSITION: 0 }, targets: [{ POSITION: 0 }] }] })
  const unsafeReport = analyzeGlbMorphs(glbBuffer(unsafe))
  assert.ok(diagnosticCodes(unsafeReport, 'ERROR').includes('invalid-metadata'))
  assert.equal(unsafeReport.result, 'FAIL')
})

test('identifies changed values, names, missing targets, semantics, and vertex-order incompatibility', () => {
  const original = encodedFixture('P')
  const changed = encodedFixture('P', {
    deltas: [[0, 0, 0, 0.25, 0, 0, 0, 0, 0, 0, 0, 0], DELTAS[1]],
  })
  const changedComparison = compareGlbMorphs(original.bytes, changed.bytes).comparison
  assert.equal(changedComparison.result, 'DIFFERENT')
  assert.equal(changedComparison.differences.find(({ code }) => code === 'morph-values-changed').maxAbsoluteComponentDifference, 0.04999999701976776)

  const renamed = encodedFixture('P')
  renamed.document.meshes[0].extras.targetNames[0] = 'grin'
  const renamedComparison = compareGlbMorphs(original.bytes, glbBuffer(renamed.document, renamed.binary)).comparison
  assert.ok(renamedComparison.differences.some(({ code }) => code === 'target-name-changed'))

  const missing = encodedFixture('P')
  missing.document.meshes[0].primitives[0].targets.pop()
  const missingComparison = compareGlbMorphs(original.bytes, glbBuffer(missing.document, missing.binary)).comparison
  assert.ok(missingComparison.differences.some(({ code }) => code === 'target-count-changed'))
  assert.ok(missingComparison.differences.some(({ code }) => code === 'missing-target'))

  const changedSemantic = encodedFixture('P')
  changedSemantic.document.meshes[0].primitives[0].targets[0] = { NORMAL: changedSemantic.document.meshes[0].primitives[0].targets[0].POSITION }
  const semanticComparison = compareGlbMorphs(original.bytes, glbBuffer(changedSemantic.document, changedSemantic.binary)).comparison
  assert.ok(semanticComparison.incompatibilities.some(({ code }) => code === 'attribute-semantic-mismatch'))

  const reordered = encodedFixture('P')
  setBasePositions(reordered, [
    1, 0, 0,
    0, 0, 0,
    0, 1, 0,
    0, 0, 1,
  ])
  const orderComparison = compareGlbMorphs(original.bytes, reordered.bytes).comparison
  assert.ok(orderComparison.incompatibilities.some(({ code }) => code === 'base-position-order-mismatch'))
})

test('reports missing and additional targets and different vertex counts structurally', () => {
  const original = encodedFixture('P')
  const withAdditional = encodedFixture('P', { deltas: [...DELTAS, Array(12).fill(0)] })
  const addedComparison = compareGlbMorphs(original.bytes, withAdditional.bytes).comparison
  assert.ok(addedComparison.incompatibilities.some(({ code }) => code === 'target-count-changed'))
  assert.ok(addedComparison.differences.some(({ code }) => code === 'additional-target'))
  const removedComparison = compareGlbMorphs(withAdditional.bytes, original.bytes).comparison
  assert.ok(removedComparison.differences.some(({ code }) => code === 'missing-target'))

  const changedCount = encodedFixture('P')
  const countDocument = fixtureDocument()
  const countBuilder = binaryBuilder(countDocument)
  const countPosition = addAccessor(countDocument, countBuilder, POSITION.slice(0, 9), { count: 3 })
  const countTargets = DELTAS.map((delta) => ({ POSITION: addAccessor(countDocument, countBuilder, delta.slice(0, 9), { count: 3 }) }))
  countDocument.meshes.push({
    primitives: [{ attributes: { POSITION: countPosition }, targets: countTargets }],
    extras: { targetNames: ['smile', 'blink'] },
  })
  const countComparison = compareGlbMorphs(
    original.bytes,
    glbBuffer(countDocument, countBuilder.bytes()),
  ).comparison
  assert.ok(countComparison.incompatibilities.some(({ code }) => code === 'vertex-count-mismatch'))
})

test('reports mesh, primitive, and target additions on the candidate side', () => {
  const baseline = encodedFixture('P')

  const extraMesh = encodedFixture('P')
  const originalMesh = extraMesh.document.meshes[0]
  extraMesh.document.meshes.push({
    name: 'additional mesh',
    extras: originalMesh.extras,
    primitives: originalMesh.primitives.map((primitive) => ({
      attributes: { ...primitive.attributes },
      targets: primitive.targets.map((target) => ({ ...target })),
    })),
  })
  extraMesh.bytes = glbBuffer(extraMesh.document, extraMesh.binary)
  const addedMesh = compareGlbMorphs(baseline.bytes, extraMesh.bytes).comparison
  const removedMesh = compareGlbMorphs(extraMesh.bytes, baseline.bytes).comparison
  assert.ok(addedMesh.incompatibilities.some(({ code }) => code === 'additional-mesh'))
  assert.ok(removedMesh.incompatibilities.some(({ code }) => code === 'missing-mesh'))

  const extraPrimitive = encodedFixture('P')
  const sourcePrimitive = extraPrimitive.document.meshes[0].primitives[0]
  extraPrimitive.document.meshes[0].primitives.push({
    attributes: { ...sourcePrimitive.attributes },
    targets: sourcePrimitive.targets.map((target) => ({ ...target })),
  })
  extraPrimitive.bytes = glbBuffer(extraPrimitive.document, extraPrimitive.binary)
  const addedPrimitive = compareGlbMorphs(baseline.bytes, extraPrimitive.bytes).comparison
  const removedPrimitive = compareGlbMorphs(extraPrimitive.bytes, baseline.bytes).comparison
  assert.ok(addedPrimitive.incompatibilities.some(({ code }) => code === 'additional-primitive'))
  assert.ok(removedPrimitive.incompatibilities.some(({ code }) => code === 'missing-primitive'))
})

test('bounds overlap examples while retaining accurate high-fan-out counts', () => {
  const bytes = highFanoutFixture(227)
  const first = analyzeGlbMorphs(bytes)
  const second = analyzeGlbMorphs(bytes)
  const summary = first.storage.overlappingAccessorRangeSummary

  assert.equal(summary.totalOverlappingRangePairCount, 25_651)
  assert.equal(summary.overlappingBufferGroupCount, 1)
  assert.equal(summary.groups[0].overlapCount, 25_651)
  assert.equal(summary.retainedPairCount, 32)
  assert.equal(summary.groups[0].examples.length, 32)
  assert.equal(summary.truncated, true)
  assert.equal(first.storage.overlappingAccessorRanges.length, 32)
  assert.equal(diagnosticCodes(first, 'INFO').filter((code) => code === 'overlapping-accessor-ranges-summary').length, 1)
  assert.deepEqual(second.storage.overlappingAccessorRangeSummary, summary)
})

test('reports shared views, reused accessors, and shared sparse views without implying overlap', () => {
  const shared = encodedFixture('B')
  const reusedAccessor = shared.document.meshes[0].primitives[0].targets[0].POSITION
  shared.document.meshes.push({
    name: 'reused',
    primitives: [{
      attributes: shared.document.meshes[0].primitives[0].attributes,
      targets: [{ POSITION: reusedAccessor }],
    }],
  })
  const sharedReport = analyzeGlbMorphs(glbBuffer(shared.document, shared.binary))
  assert.ok(sharedReport.storage.reusedAccessors.some(({ accessorIndex }) => accessorIndex === reusedAccessor))
  assert.ok(sharedReport.storage.sharedBaseBufferViews.length > 0)
  assert.ok(sharedReport.storage.overlappingAccessorRanges.length > 0)
})

test('identifies separate accessors sharing sparse index and value buffer views', () => {
  const shared = encodedFixture('U', {
    indices: [[1], [1]],
    values: [[0.2, 0, 0], [0.2, 0, 0]],
  })
  const first = shared.document.accessors[1].sparse
  const second = shared.document.accessors[2].sparse
  second.indices.bufferView = first.indices.bufferView
  second.values.bufferView = first.values.bufferView
  const report = analyzeGlbMorphs(glbBuffer(shared.document, shared.binary))
  assert.equal(report.result, 'PASS')
  assert.equal(report.storage.sharedSparseIndexBufferViews.length, 1)
  assert.equal(report.storage.sharedSparseValueBufferViews.length, 1)
  assert.ok(diagnosticCodes(report, 'INFO').includes('shared-sparse-index-view'))
  assert.ok(diagnosticCodes(report, 'INFO').includes('shared-sparse-value-view'))
  const independent = encodedFixture('U', {
    indices: [[1], [1]],
    values: [[0.2, 0, 0], [0.2, 0, 0]],
  })
  const storageOnly = compareGlbMorphs(
    glbBuffer(shared.document, shared.binary),
    independent.bytes,
  ).comparison
  assert.equal(storageOnly.equivalent, true)
  assert.ok(storageOnly.storageDifferences[0].sharedViewDifferences.sparseIndices)
  assert.ok(storageOnly.storageDifferences[0].sharedViewDifferences.sparseValues)
})

test('validates primitive target counts and mesh/node default weights', () => {
  const fixture = encodedFixture('P')
  const mesh = fixture.document.meshes[0]
  mesh.weights = [0]
  mesh.primitives.push({
    attributes: mesh.primitives[0].attributes,
    targets: [],
  })
  fixture.document.nodes[0].weights = [0]
  const report = analyzeGlbMorphs(glbBuffer(fixture.document, fixture.binary))
  assert.equal(report.result, 'FAIL')
  assert.ok(diagnosticCodes(report, 'ERROR').includes('inconsistent-target-counts'))
  assert.ok(diagnosticCodes(report, 'ERROR').includes('mesh-weight-count-mismatch'))
  assert.ok(diagnosticCodes(report, 'ERROR').includes('invalid-node-weights'))
})

test('uses decoded base positions for bounds and detects FLOAT overflow at deformation weights', () => {
  const fixture = encodedFixture('P')
  fixture.document.accessors[0].min = [0, 0, 0]
  fixture.document.accessors[0].max = [1000, 1000, 1000]
  const report = analyzeGlbMorphs(glbBuffer(fixture.document, fixture.binary))
  assert.deepEqual(outputBySemantic(report)[0].deformation.baseBounds.max, [1, 1, 1])

  const overflow = encodedFixture('P', {
    deltas: [Array(12).fill(3e38), DELTAS[1]],
  })
  setBasePositions(overflow, Array(12).fill(3e38))
  const overflowReport = analyzeGlbMorphs(overflow.bytes)
  assert.ok(diagnosticCodes(overflowReport, 'ERROR').includes('deformation-overflow'))
})

test('makes unsupported compression and external buffer data incomplete, not successful', () => {
  const external = encodedFixture('P')
  external.document.buffers[0].uri = 'never-fetch.bin'
  const externalReport = analyzeGlbMorphs(glbBuffer(external.document, external.binary))
  assert.equal(externalReport.result, 'INCOMPLETE')
  assert.ok(diagnosticCodes(externalReport, 'UNSUPPORTED').includes('unavailable-buffer'))

  const compressed = encodedFixture('P')
  compressed.document.meshes[0].primitives[0].extensions = {
    KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0 } },
  }
  const compressedReport = analyzeGlbMorphs(glbBuffer(compressed.document, compressed.binary))
  assert.equal(compressedReport.result, 'INCOMPLETE')
  assert.ok(diagnosticCodes(compressedReport, 'UNSUPPORTED').includes('draco-compression'))

  const unsupportedSemantic = encodedFixture('P')
  unsupportedSemantic.document.meshes[0].primitives[0].targets[0].TEXCOORD_0 = 1
  const semanticReport = analyzeGlbMorphs(glbBuffer(unsupportedSemantic.document, unsupportedSemantic.binary))
  assert.equal(semanticReport.result, 'INCOMPLETE')
  assert.ok(diagnosticCodes(semanticReport, 'UNSUPPORTED').includes('unsupported-morph-semantic'))
})

test('reports an asset with no morph targets without treating it as corrupt', () => {
  const document = fixtureDocument()
  const builder = binaryBuilder(document)
  const position = addAccessor(document, builder, POSITION)
  document.meshes.push({ primitives: [{ attributes: { POSITION: position } }] })
  const report = analyzeGlbMorphs(glbBuffer(document, builder.bytes()))
  assert.equal(report.result, 'PASS')
  assert.equal(report.summary.morphTargetAttributeCount, 0)
  assert.ok(diagnosticCodes(report, 'INFO').includes('no-morph-targets'))

  document.meshes[0].primitives[0].attributes.POSITION = 999
  const noMorphInspection = analyzeGlbMorphs(glbBuffer(document, builder.bytes()))
  assert.equal(noMorphInspection.result, 'PASS')

  const emptyTarget = encodedFixture('P')
  emptyTarget.document.meshes[0].primitives[0].targets[0] = {}
  const emptyTargetReport = analyzeGlbMorphs(glbBuffer(emptyTarget.document, emptyTarget.binary))
  assert.ok(diagnosticCodes(emptyTargetReport, 'ERROR').includes('empty-morph-target'))
})

test('CLI JSON is deterministic, compares spaced paths, preserves files, and uses documented exit codes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'glb morph audit '))
  const leftPath = join(directory, 'character base.glb')
  const rightPath = join(directory, 'character sparse.glb')
  const changedPath = join(directory, 'character changed.glb')
  const unsupportedPath = join(directory, 'external input.glb')
  const unsupportedVersionPath = join(directory, 'future glb.glb')
  const leftBytes = encodedFixture('P').bytes
  const rightBytes = encodedFixture('U').bytes
  const changedBytes = encodedFixture('P', {
    deltas: [[0, 0, 0, 0.25, 0, 0, 0, 0, 0, 0, 0, 0], DELTAS[1]],
  }).bytes
  const unsupported = encodedFixture('P')
  unsupported.document.buffers[0].uri = 'never-fetch.bin'
  const unsupportedBytes = glbBuffer(unsupported.document, unsupported.binary)
  const unsupportedVersionBytes = Buffer.from(leftBytes)
  unsupportedVersionBytes.writeUInt32LE(3, 4)
  try {
    await Promise.all([
      writeFile(leftPath, leftBytes),
      writeFile(rightPath, rightBytes),
      writeFile(changedPath, changedBytes),
      writeFile(unsupportedPath, unsupportedBytes),
      writeFile(unsupportedVersionPath, unsupportedVersionBytes),
    ])
    const run = (args) => spawnSync(process.execPath, [toolPath, ...args], { encoding: 'utf8' })
    const jsonFirst = run([leftPath, '--json'])
    const jsonSecond = run([leftPath, '--json'])
    assert.equal(jsonFirst.status, 0, jsonFirst.stderr)
    assert.deepEqual(JSON.parse(jsonFirst.stdout), JSON.parse(jsonSecond.stdout))
    assert.equal(JSON.parse(jsonFirst.stdout).result, 'PASS')

    const compared = run([leftPath, '--compare', rightPath, '--json'])
    assert.equal(compared.status, 0, compared.stderr)
    assert.equal(JSON.parse(compared.stdout).comparison.equivalent, true)
    assert.equal(JSON.parse(compared.stdout).comparison.storageDifferences.length, 2)

    const difference = run([leftPath, '--compare', changedPath, '--json'])
    assert.equal(difference.status, 1)
    assert.ok(JSON.parse(difference.stdout).comparison.differences.some(({ code }) => code === 'morph-values-changed'))

    const human = run([leftPath])
    assert.equal(human.status, 0, human.stderr)
    assert.match(human.stdout, /GLB morph target integrity audit/)
    assert.match(human.stdout, /Result: PASS/)
    assert.equal(run([]).status, 2)
    assert.equal(run(['--compare']).status, 2)

    const absent = run([join(directory, 'missing file.glb'), '--json'])
    assert.equal(absent.status, 2)
    assert.equal(JSON.parse(absent.stdout).result, 'INCOMPLETE')
    const unsupportedRun = run([unsupportedPath, '--json'])
    assert.equal(unsupportedRun.status, 2)
    assert.equal(JSON.parse(unsupportedRun.stdout).result, 'INCOMPLETE')
    const futureVersionRun = run([unsupportedVersionPath, '--json'])
    assert.equal(futureVersionRun.status, 2)
    assert.equal(JSON.parse(futureVersionRun.stdout).result, 'INCOMPLETE')
    assert.deepEqual(await Promise.all([leftPath, rightPath, changedPath, unsupportedPath, unsupportedVersionPath].map((path) => readFile(path))), [
      leftBytes,
      rightBytes,
      changedBytes,
      unsupportedBytes,
      unsupportedVersionBytes,
    ])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
