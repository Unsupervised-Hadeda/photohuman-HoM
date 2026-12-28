import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GLB } from '../../src/studio/glb.js'

const decoder = new TextDecoder()

async function readGlb(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  assert.equal(header.getUint32(0, true), 0x46546c67)
  assert.equal(header.getUint32(4, true), 2)
  assert.equal(header.getUint32(8, true), bytes.length)

  const jsonLength = header.getUint32(12, true)
  assert.equal(header.getUint32(16, true), 0x4e4f534a)
  assert.equal(jsonLength % 4, 0)
  const doc = JSON.parse(decoder.decode(bytes.subarray(20, 20 + jsonLength)))
  const binHeader = 20 + jsonLength
  const binLength = header.getUint32(binHeader, true)
  assert.equal(header.getUint32(binHeader + 4, true), 0x004e4942)
  assert.equal(binLength % 4, 0)
  assert.equal(binHeader + 8 + binLength, bytes.length)

  return {
    doc,
    binary: bytes.subarray(binHeader + 8),
  }
}

function accessorData(doc, binary, index) {
  const accessor = doc.accessors[index]
  const view = doc.bufferViews[accessor.bufferView]
  const bytesPerComponent = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 }[accessor.componentType]
  const components = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[accessor.type]
  const offset = view.byteOffset || 0
  const length = accessor.count * components
  const data = new DataView(binary.buffer, binary.byteOffset + offset, view.byteLength)
  const get = {
    5121: (at) => data.getUint8(at),
    5123: (at) => data.getUint16(at, true),
    5125: (at) => data.getUint32(at, true),
    5126: (at) => data.getFloat32(at, true),
  }[accessor.componentType]

  assert.ok(bytesPerComponent)
  return Array.from({ length }, (_, i) => get(i * bytesPerComponent))
}

function triangleMesh(idx) {
  return {
    pos: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    norm: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    joints: new Uint8Array(12),
    weights: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
    idx,
  }
}

test('writes aligned GLB chunks and buffer views', async () => {
  const glb = new GLB()
  glb.view(Uint8Array.of(7, 8, 9))
  glb.view(Uint8Array.of(10))

  const { doc, binary } = await readGlb(glb.finish())
  assert.equal(doc.buffers[0].byteLength, 8)
  assert.deepEqual(doc.bufferViews.map(({ byteOffset, byteLength }) => [byteOffset, byteLength]), [
    [0, 3],
    [4, 1],
  ])
  assert.deepEqual([...binary], [7, 8, 9, 0, 10, 0, 0, 0])
})

test('writes mesh accessors, position bounds, indices, and morph targets', async () => {
  const glb = new GLB()
  glb.mesh('triangle', {
    pos: new Float32Array([-1, 0, 2, 3, 0, -2, 0, 4, 1]),
    norm: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    joints: new Uint8Array(12),
    weights: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
    uv: new Float32Array([0, 0, 1, 0, 0, 1]),
    idx: new Uint16Array([0, 1, 2]),
    shapes: {
      smile: new Float32Array([0, 0, 0, 0.25, 0, 0, 0, 0.5, 0]),
    },
  }, {})

  const { doc, binary } = await readGlb(glb.finish())
  const primitive = doc.meshes[0].primitives[0]
  const position = doc.accessors[primitive.attributes.POSITION]
  const joint = doc.accessors[primitive.attributes.JOINTS_0]
  const weight = doc.accessors[primitive.attributes.WEIGHTS_0]
  const indices = doc.accessors[primitive.indices]
  const morph = doc.accessors[primitive.targets[0].POSITION]

  assert.deepEqual([position.count, position.componentType, position.type], [3, 5126, 'VEC3'])
  assert.deepEqual(position.min, [-1, 0, -2])
  assert.deepEqual(position.max, [3, 4, 2])
  assert.deepEqual([joint.count, joint.componentType, joint.type], [3, 5121, 'VEC4'])
  assert.deepEqual([weight.count, weight.componentType, weight.type], [3, 5126, 'VEC4'])
  assert.deepEqual([indices.count, indices.componentType, indices.type], [3, 5123, 'SCALAR'])
  const indexValues = accessorData(doc, binary, primitive.indices)
  assert.deepEqual(indexValues, [0, 1, 2])
  assert.ok(indexValues.every((value) => value < position.count))

  assert.deepEqual(doc.meshes[0].extras.targetNames, ['smile'])
  assert.deepEqual([morph.count, morph.componentType, morph.type], [3, 5126, 'VEC3'])
  assert.deepEqual(accessorData(doc, binary, primitive.targets[0].POSITION), [
    0, 0, 0, 0.25, 0, 0, 0, 0.5, 0,
  ])
  assert.deepEqual(morph.min, [0, 0, 0])
  assert.deepEqual(morph.max, [0.25, 0.5, 0])
})

test('rejects non-finite floating-point vertex data', () => {
  const glb = new GLB()
  assert.throws(() => glb.attr(new Float32Array([0, Infinity, 1]), 'VEC3'), /Invalid vertex data/)
  assert.throws(() => glb.attr(new Float32Array([0, NaN, 1]), 'VEC3'), /Invalid vertex data/)
})

test('writes unsigned 32-bit scalar accessors', async () => {
  const glb = new GLB()
  const index = glb.attr(new Uint32Array([0, 1, 2]), 'SCALAR')
  const { doc, binary } = await readGlb(glb.finish())

  assert.deepEqual([doc.accessors[index].count, doc.accessors[index].componentType, doc.accessors[index].type], [
    3, 5125, 'SCALAR',
  ])
  assert.deepEqual(accessorData(doc, binary, index), [0, 1, 2])
})

test('accepts in-range triangle indices for unsigned index types', async () => {
  for (const IndexArray of [Uint8Array, Uint16Array, Uint32Array]) {
    const glb = new GLB()
    glb.mesh('triangle', triangleMesh(new IndexArray([0, 1, 2])), {})

    const { doc, binary } = await readGlb(glb.finish())
    const indices = doc.meshes[0].primitives[0].indices
    assert.deepEqual(accessorData(doc, binary, indices), [0, 1, 2])
    assert.equal(doc.accessors[indices].componentType, {
      Uint8Array: 5121,
      Uint16Array: 5123,
      Uint32Array: 5125,
    }[IndexArray.name])
  }
})

test('preserves noncanonical triangle index order for unsigned index types', async () => {
  for (const IndexArray of [Uint8Array, Uint16Array, Uint32Array]) {
    const glb = new GLB()
    glb.mesh('triangle', triangleMesh(new IndexArray([2, 0, 1])), {})

    const { doc, binary } = await readGlb(glb.finish())
    const indices = doc.meshes[0].primitives[0].indices
    assert.deepEqual(accessorData(doc, binary, indices), [2, 0, 1], IndexArray.name)
  }
})

test('rejects out-of-range mesh indices without mutating the writer', async () => {
  for (const [invalidIndex, IndexArray] of [
    [3, Uint16Array],
    [4, Uint32Array],
  ]) {
    const glb = new GLB()
    const before = JSON.stringify(glb.doc)
    assert.throws(
      () => glb.mesh('triangle', triangleMesh(new IndexArray([0, 1, invalidIndex])), {}),
      (error) => error.message.includes(`index ${invalidIndex}`) && error.message.includes('mesh triangle'),
    )
    assert.equal(JSON.stringify(glb.doc), before)
    assert.equal(glb.parts.length, 0)

    glb.mesh('triangle', triangleMesh(new IndexArray([0, 1, 2])), {})
    assert.equal(glb.doc.meshes.length, 1)
    assert.equal((await readGlb(glb.finish())).doc.meshes[0].name, 'triangle')
  }
})

test('writes skeleton hierarchy and inverse bind matrices', async () => {
  const glb = new GLB()
  glb.rig({
    meta: {
      joints: ['root', 'child'],
      parents: [-1, 0],
    },
    joints: new Float32Array([2, 3, 4, 2, 5, 4]),
  })

  const { doc, binary } = await readGlb(glb.finish())
  assert.deepEqual(doc.scenes[0].nodes, [0])
  assert.deepEqual(doc.nodes[0], { name: 'root', translation: [2, 3, 4], children: [1] })
  assert.deepEqual(doc.nodes[1], { name: 'child', translation: [0, 2, 0] })
  assert.deepEqual(doc.skins[0].joints, [0, 1])
  assert.equal(doc.skins[0].skeleton, 0)

  const inverse = doc.skins[0].inverseBindMatrices
  assert.deepEqual([doc.accessors[inverse].count, doc.accessors[inverse].componentType, doc.accessors[inverse].type], [
    2, 5126, 'MAT4',
  ])
  const matrices = accessorData(doc, binary, inverse)
  assert.deepEqual(matrices.slice(0, 16), [
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -2, -3, -4, 1,
  ])
  assert.deepEqual(matrices.slice(16), [
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -2, -5, -4, 1,
  ])
})
