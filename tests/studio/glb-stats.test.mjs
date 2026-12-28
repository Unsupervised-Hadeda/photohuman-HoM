import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { GLB } from '../../src/studio/glb.js'
import { analyzeGlb } from '../../tools/glb-stats.mjs'

const toolPath = fileURLToPath(new URL('../../tools/glb-stats.mjs', import.meta.url))

function glbBuffer(document, binary = Buffer.alloc(0)) {
  const json = Buffer.from(JSON.stringify(document))
  const jsonPadding = (4 - json.length % 4) % 4
  const binaryPadding = (4 - binary.length % 4) % 4
  const jsonChunk = Buffer.concat([json, Buffer.alloc(jsonPadding, 0x20)])
  const binaryChunk = Buffer.concat([binary, Buffer.alloc(binaryPadding)])
  const hasBinary = document.buffers?.length > 0
  const totalLength = 12 + 8 + jsonChunk.length + (hasBinary ? 8 + binaryChunk.length : 0)
  const output = Buffer.alloc(totalLength)
  output.writeUInt32LE(0x46546c67, 0)
  output.writeUInt32LE(2, 4)
  output.writeUInt32LE(totalLength, 8)
  output.writeUInt32LE(jsonChunk.length, 12)
  output.writeUInt32LE(0x4e4f534a, 16)
  jsonChunk.copy(output, 20)
  if (hasBinary) {
    const headerOffset = 20 + jsonChunk.length
    output.writeUInt32LE(binaryChunk.length, headerOffset)
    output.writeUInt32LE(0x004e4942, headerOffset + 4)
    binaryChunk.copy(output, headerOffset + 8)
  }
  return output
}

function makeDocument() {
  return {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [],
    meshes: [],
    accessors: [],
    bufferViews: [],
    buffers: [{ byteLength: 0 }],
    materials: [],
    textures: [],
    images: [],
    skins: [],
    animations: [],
  }
}

function binaryBuilder(doc) {
  const chunks = []
  let length = 0
  return {
    addView(bytes) {
      const padding = (4 - length % 4) % 4
      if (padding) {
        chunks.push(Buffer.alloc(padding))
        length += padding
      }
      const viewIndex = doc.bufferViews.push({
        buffer: 0,
        byteOffset: length,
        byteLength: bytes.byteLength,
      }) - 1
      const chunk = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      chunks.push(chunk, Buffer.alloc((4 - bytes.byteLength % 4) % 4))
      length += bytes.byteLength + (4 - bytes.byteLength % 4) % 4
      doc.buffers[0].byteLength = length
      return viewIndex
    },
    bytes() {
      return Buffer.concat(chunks)
    },
  }
}

function addAccessor(doc, builder, values, type, componentType, count) {
  const bytes = Buffer.from(values.buffer, values.byteOffset, values.byteLength)
  const bufferView = builder.addView(bytes)
  return doc.accessors.push({ bufferView, componentType, type, count }) - 1
}

function triangleDocument({ shared = false, images = false, morph = false, skin = false } = {}) {
  const doc = makeDocument()
  const builder = binaryBuilder(doc)
  const position = addAccessor(doc, builder, new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 'VEC3', 5126, 3)
  const indices = addAccessor(doc, builder, new Uint16Array([0, 1, 2]), 'SCALAR', 5123, 3)
  const attributes = { POSITION: position }
  if (skin) {
    attributes.JOINTS_0 = addAccessor(doc, builder, new Uint8Array(12), 'VEC4', 5121, 3)
    attributes.WEIGHTS_0 = addAccessor(doc, builder, new Float32Array([
      1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0,
    ]), 'VEC4', 5126, 3)
  }
  let targets
  if (morph) {
    const target = addAccessor(doc, builder, new Float32Array([
      0, 0, 0, 0.1, 0, 0, 0, 0.2, 0,
    ]), 'VEC3', 5126, 3)
    targets = [{ POSITION: target }, { POSITION: target }]
  }
  const primitive = { attributes, indices }
  if (targets) primitive.targets = targets
  doc.meshes.push({ name: 'triangle', primitives: [primitive], ...(morph ? { extras: { targetNames: ['smile', 'blink'] } } : {}) })
  if (shared) doc.meshes.push({ name: 'shared', primitives: [{ attributes, indices }] })
  doc.nodes.push({ name: 'character', mesh: 0, ...(skin ? { skin: 0 } : {}) })
  if (skin) {
    doc.nodes.push({ name: 'joint root' }, { name: 'joint child' })
    const inverseBindMatrices = addAccessor(
      doc, builder, new Float32Array(32), 'MAT4', 5126, 2,
    )
    doc.skins.push({ name: 'rig', joints: [1, 2], inverseBindMatrices })
  }
  if (images) {
    const png = Buffer.alloc(33)
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png)
    png.writeUInt32BE(13, 8)
    png.write('IHDR', 12, 'ascii')
    png.writeUInt32BE(2, 16)
    png.writeUInt32BE(1, 20)
    const pngView = builder.addView(png)
    const jpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01,
      0x00, 0x02, 0x01, 0x01, 0x11, 0x00, 0xff, 0xd9,
    ])
    const jpegView = builder.addView(jpeg)
    doc.images.push(
      { name: 'tiny png', mimeType: 'image/png', bufferView: pngView },
      { name: 'same png', mimeType: 'image/png', bufferView: pngView },
      { name: 'tiny jpeg', mimeType: 'image/jpeg', bufferView: jpegView },
    )
    doc.textures.push({ source: 0 }, { source: 0 }, { source: 2 })
  }
  return { doc, binary: builder.bytes() }
}

function sparsePositionGlb({
  withBase = false,
  sharedSparseView = false,
  invalidIndicesView = false,
  invalidValuesView = false,
  invalidIndicesBounds = false,
  invalidValuesBounds = false,
  repeatedMorphUse = false,
} = {}) {
  const doc = makeDocument()
  const builder = binaryBuilder(doc)
  let baseView
  if (withBase) baseView = builder.addView(Buffer.alloc(36))
  const indicesView = builder.addView(Buffer.alloc(sharedSparseView ? 16 : 4))
  const valuesView = sharedSparseView ? indicesView : builder.addView(Buffer.alloc(12))
  const sparse = {
    count: 1,
    indices: {
      bufferView: invalidIndicesView ? 99 : indicesView,
      componentType: 5121,
      ...(invalidIndicesBounds ? { byteOffset: 4 } : {}),
    },
    values: {
      bufferView: invalidValuesView ? 99 : valuesView,
      ...(invalidValuesBounds ? { byteOffset: 1 } : {}),
    },
  }
  doc.accessors.push({
    ...(withBase ? { bufferView: baseView } : {}),
    componentType: 5126,
    type: 'VEC3',
    count: 3,
    sparse,
  })
  const primitive = {
    attributes: { POSITION: 0 },
    ...(repeatedMorphUse ? { targets: [{ POSITION: 0 }, { POSITION: 0 }] } : {}),
  }
  doc.meshes.push({ primitives: [primitive] })
  doc.nodes.push({ mesh: 0 })
  return glbBuffer(doc, builder.bytes())
}

function externalBufferGlb({ outOfBounds = false } = {}) {
  const doc = makeDocument()
  const builder = binaryBuilder(doc)
  builder.addView(Buffer.alloc(4))
  doc.buffers.push({ uri: 'not-fetched.bin', byteLength: 64 })
  const bufferView = doc.bufferViews.push({
    buffer: 1,
    byteOffset: outOfBounds ? 60 : 48,
    byteLength: outOfBounds ? 8 : 16,
  }) - 1
  doc.accessors.push({ bufferView, componentType: 5126, type: 'VEC3', count: 1 })
  doc.meshes.push({ primitives: [{ attributes: { POSITION: 0 } }] })
  doc.nodes.push({ mesh: 0 })
  return glbBuffer(doc, builder.bytes())
}

function minimalPositionGlb({ indexed = false, shared = false } = {}) {
  const { doc, binary } = triangleDocument({ shared })
  if (!indexed) {
    const primitive = doc.meshes[0].primitives[0]
    delete primitive.indices
    doc.accessors.splice(1, 1)
    for (const mesh of doc.meshes) delete mesh.primitives[0].indices
    for (const view of doc.bufferViews) {
      if (view.byteOffset > 36) view.byteOffset -= 6
    }
    doc.bufferViews = doc.bufferViews.filter((_, index) => index !== 1)
    const shortened = Buffer.concat([binary.subarray(0, 36), binary.subarray(40)])
    for (const view of doc.bufferViews) {
      if (view.byteOffset >= 36) view.byteOffset -= 4
    }
    doc.buffers[0].byteLength = shortened.length
    return glbBuffer(doc, shortened)
  }
  return glbBuffer(doc, binary)
}

test('measures a writer-produced indexed triangle and its logical vertex attributes', async () => {
  const writer = new GLB()
  writer.rig({
    meta: { joints: ['root'], parents: [-1] },
    joints: new Float32Array([0, 0, 0]),
  })
  writer.mesh('writer triangle', {
    pos: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    norm: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    joints: new Uint8Array(12),
    weights: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
    idx: new Uint16Array([0, 1, 2]),
  }, {})
  const input = Buffer.from(await writer.finish().arrayBuffer())
  const stats = analyzeGlb(input)

  assert.equal(stats.file.sizeBytes, input.length)
  assert.equal(stats.file.glbVersion, 2)
  assert.equal(stats.geometry.meshes[0].submittedVertexCount, 3)
  assert.equal(stats.geometry.meshes[0].indexCount, 3)
  assert.equal(stats.geometry.meshes[0].triangleCount, 1)
  assert.equal(stats.geometry.meshes[0].geometryAccessorPayloadBytes, 138)
  assert.deepEqual(stats.geometry.attributes.map(({ semantic, logicalPayloadBytes }) => [semantic, logicalPayloadBytes]), [
    ['JOINTS_0', 12], ['NORMAL', 36], ['POSITION', 36], ['WEIGHTS_0', 48],
  ])
})

test('counts non-indexed triangles without inventing an index count', () => {
  const input = minimalPositionGlb()
  const stats = analyzeGlb(input)
  assert.equal(stats.geometry.meshes[0].submittedVertexCount, 3)
  assert.equal(stats.geometry.meshes[0].indexCount, 0)
  assert.equal(stats.geometry.meshes[0].triangleCount, 1)
})

test('distinguishes shared accessors from primitive references and physical views', () => {
  const input = minimalPositionGlb({ indexed: true, shared: true })
  const stats = analyzeGlb(input)
  assert.equal(stats.structure.meshCount, 2)
  assert.equal(stats.geometry.primitivePositionAccessorVertexCount, 6)
  assert.equal(stats.geometry.uniqueStoredPositionAccessorVertexCount, 3)
  assert.equal(stats.geometry.logicalPayloadBytes, 42)
  assert.equal(stats.geometry.referencedLogicalPayloadBytes, 84)
  assert.equal(stats.geometry.uniqueBufferViewStorageBytes, 42)
  assert.equal(stats.geometry.triangleCount, 2)
})

test('reports multiple named morph targets, skins, and embedded texture memory', () => {
  const { doc, binary } = triangleDocument({ images: true, morph: true, skin: true })
  const stats = analyzeGlb(glbBuffer(doc, binary))

  assert.equal(stats.morphTargets.meshSpecificTargetCount, 2)
  assert.equal(stats.morphTargets.distinctExpressionNameCount, 2)
  assert.deepEqual(stats.geometry.meshes[0].morphTargetNames, ['smile', 'blink'])
  assert.equal(stats.geometry.meshes[0].affectedAccessorCount, 2)
  assert.equal(stats.geometry.meshes[0].uniqueAffectedAccessorCount, 1)
  assert.equal(stats.morphTargets.logicalPayloadBytes, 36)
  assert.equal(stats.morphTargets.referencedLogicalPayloadBytes, 72)
  assert.equal(stats.skinning.skins[0].jointCount, 2)
  assert.equal(stats.skinning.uniqueReferencedJointNodeCount, 2)
  assert.equal(stats.skinning.skins[0].hasInverseBindMatrices, true)
  assert.equal(stats.skinning.inverseBindMatrixLogicalPayloadBytes, 128)
  assert.equal(stats.skinning.skinnedMeshNodes.length, 1)
  assert.equal(stats.images.images[0].width, 2)
  assert.equal(stats.images.images[0].height, 1)
  assert.equal(stats.images.images[2].width, 2)
  assert.equal(stats.images.images[2].height, 1)
  assert.equal(stats.images.images[0].estimatedRgba8Bytes, 8)
  assert.equal(stats.images.images[0].estimatedRgba8MipBytes, 12)
  assert.equal(stats.images.uniqueEmbeddedImageCount, 2)
  assert.equal(stats.images.uniqueEncodedImageBytes, 50)
  assert.equal(stats.images.uniqueEstimatedRgba8Bytes, 16)
  assert.equal(stats.images.uniqueEstimatedRgba8MipBytes, 24)
})

test('identifies non-triangle topology without reporting a triangle total', () => {
  const { doc, binary } = triangleDocument()
  doc.meshes[0].primitives[0].mode = 5
  const stats = analyzeGlb(glbBuffer(doc, binary))
  assert.equal(stats.geometry.meshes[0].topology[0], 'TRIANGLE_STRIP')
  assert.equal(stats.geometry.meshes[0].triangleCount, null)
  assert.equal(stats.geometry.triangleCount, null)
})

test('reports unsupported compressed, sparse, external, and image data explicitly', () => {
  const doc = makeDocument()
  const builder = binaryBuilder(doc)
  const indices = builder.addView(Buffer.alloc(4))
  const values = builder.addView(Buffer.alloc(12))
  doc.accessors.push({
    componentType: 5126,
    type: 'VEC3',
    count: 3,
    sparse: {
      count: 1,
      indices: { bufferView: indices, componentType: 5121 },
      values: { bufferView: values },
    },
  })
  doc.meshes.push({
    primitives: [{
      attributes: { POSITION: 0 },
      extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0 } } },
    }],
  })
  doc.images.push({ name: 'remote', uri: 'not-fetched.png', mimeType: 'image/png' })
  doc.textures.push({ source: 0 })
  const stats = analyzeGlb(glbBuffer(doc, builder.bytes()))
  assert.equal(stats.geometry.meshes[0].primitives[0].measurementStatus, 'partially-unavailable')
  assert.equal(stats.geometry.meshes[0].submittedVertexCount, null)
  assert.equal(stats.images.images[0].status, 'external-unresolved')
  assert.ok(stats.warnings.some((warning) => warning.includes('sparse data')))
  assert.ok(stats.warnings.some((warning) => warning.includes('KHR_draco_mesh_compression')))
  assert.ok(stats.warnings.some((warning) => warning.includes('not fetched')))
})

test('counts sparse accessor index and value storage without expanding logical payload', () => {
  const stats = analyzeGlb(sparsePositionGlb())
  assert.equal(stats.geometry.logicalPayloadBytes, 36)
  assert.equal(stats.geometry.referencedLogicalPayloadBytes, 36)
  assert.equal(stats.geometry.uniqueBufferViewStorageBytes, 16)
  assert.ok(stats.warnings.some((warning) => warning.includes('sparse accessor decoding is unsupported')))
})

test('includes sparse storage alongside base storage and deduplicates shared views', () => {
  const withBase = analyzeGlb(sparsePositionGlb({ withBase: true }))
  assert.equal(withBase.geometry.uniqueBufferViewStorageBytes, 52)
  assert.equal(withBase.geometry.logicalPayloadBytes, 36)

  const shared = analyzeGlb(sparsePositionGlb({ sharedSparseView: true, repeatedMorphUse: true }))
  assert.equal(shared.geometry.uniqueBufferViewStorageBytes, 16)
  assert.equal(shared.morphTargets.logicalPayloadBytes, 36)
  assert.equal(shared.morphTargets.referencedLogicalPayloadBytes, 72)
  assert.equal(shared.morphTargets.uniqueBufferViewStorageBytes, 16)
})

test('rejects invalid sparse buffer-view references and out-of-bounds sparse data', () => {
  assert.throws(() => analyzeGlb(sparsePositionGlb({ invalidIndicesView: true })), /sparse\.indices\.bufferView references missing bufferView 99/)
  assert.throws(() => analyzeGlb(sparsePositionGlb({ invalidValuesView: true })), /sparse\.values\.bufferView references missing bufferView 99/)
  assert.throws(() => analyzeGlb(sparsePositionGlb({ invalidIndicesBounds: true })), /sparse\.indices exceeds bufferViews/)
  assert.throws(() => analyzeGlb(sparsePositionGlb({ invalidValuesBounds: true })), /sparse\.values exceeds bufferViews/)
})

test('validates views against their own external buffer without fetching external data', () => {
  const stats = analyzeGlb(externalBufferGlb())
  assert.equal(stats.geometry.logicalPayloadBytes, 12)
  assert.equal(stats.geometry.uniqueBufferViewStorageBytes, null)
  assert.equal(stats.geometry.meshes[0].primitives[0].measurementStatus, 'partially-unavailable')
  assert.ok(stats.warnings.some((warning) => warning.includes('external buffer data is not fetched')))
  assert.throws(() => analyzeGlb(externalBufferGlb({ outOfBounds: true })), /exceeds buffers\[1\]\.byteLength/)
})

test('rejects invalid headers, truncated files, and invalid buffer view references', () => {
  const valid = minimalPositionGlb()
  const badMagic = Buffer.from(valid)
  badMagic[0] = 0
  assert.throws(() => analyzeGlb(badMagic), /bad magic number/)
  assert.throws(() => analyzeGlb(valid.subarray(0, valid.length - 4)), /declared length/)
  const truncatedChunk = Buffer.from(valid.subarray(0, valid.length - 4))
  truncatedChunk.writeUInt32LE(truncatedChunk.length, 8)
  assert.throws(() => analyzeGlb(truncatedChunk), /chunk extends beyond/)
  const { doc, binary } = triangleDocument()
  doc.accessors[0].bufferView = 99
  assert.throws(() => analyzeGlb(glbBuffer(doc, binary)), /references missing bufferView 99/)
})

test('marks unsupported embedded image formats and unavailable dimensions', () => {
  const { doc, binary } = triangleDocument({ images: true })
  doc.images.push({ name: 'unsupported', mimeType: 'image/webp', bufferView: doc.images[0].bufferView })
  doc.textures.push({ source: 3 })
  const stats = analyzeGlb(glbBuffer(doc, binary))
  assert.equal(stats.images.images[3].status, 'unsupported-format')
  assert.equal(stats.images.images[3].width, null)
  assert.ok(stats.warnings.some((warning) => warning.includes('unsupported MIME type image/webp')))
})

test('CLI output is deterministic, accepts paths with spaces, and returns useful exit codes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'glb stats '))
  const path = join(directory, 'synthetic character.glb')
  try {
    await writeFile(path, minimalPositionGlb())
    const run = () => spawnSync(process.execPath, [toolPath, path, '--json'], { encoding: 'utf8' })
    const first = run()
    const second = run()
    assert.equal(first.status, 0, first.stderr)
    assert.equal(second.status, 0, second.stderr)
    assert.deepEqual(JSON.parse(first.stdout), JSON.parse(second.stdout))
    assert.equal(JSON.parse(first.stdout).geometry.triangleCount, 1)
    const human = spawnSync(process.execPath, [toolPath, path], { encoding: 'utf8' })
    assert.equal(human.status, 0, human.stderr)
    assert.match(human.stdout, /GLB asset statistics/)
    assert.match(human.stdout, /theoretical/)
    assert.equal(spawnSync(process.execPath, [toolPath], { encoding: 'utf8' }).status, 2)
    await writeFile(path, Buffer.from('broken'))
    const invalid = spawnSync(process.execPath, [toolPath, path], { encoding: 'utf8' })
    assert.equal(invalid.status, 1)
    assert.match(invalid.stderr, /glb-stats: Invalid GLB/)
    assert.equal((await readFile(path)).toString(), 'broken')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
