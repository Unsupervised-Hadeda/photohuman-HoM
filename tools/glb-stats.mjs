#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const GLB_MAGIC = 0x46546c67
const JSON_CHUNK = 0x4e4f534a
const BIN_CHUNK = 0x004e4942
const COMPONENT_BYTES = new Map([
  [5120, 1], [5121, 1], [5122, 2], [5123, 2], [5125, 4], [5126, 4],
])
const TYPE_COMPONENTS = new Map([
  ['SCALAR', 1], ['VEC2', 2], ['VEC3', 3], ['VEC4', 4],
  ['MAT2', 4], ['MAT3', 9], ['MAT4', 16],
])
const MODES = ['POINTS', 'LINES', 'LINE_LOOP', 'LINE_STRIP', 'TRIANGLES', 'TRIANGLE_STRIP', 'TRIANGLE_FAN']
const JPEG_SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

function fail(message) {
  throw new Error(message)
}

function safeProduct(...values) {
  const result = values.reduce((total, value) => total * value, 1)
  return Number.isSafeInteger(result) ? result : null
}

function sum(values) {
  let total = 0
  for (const value of values) {
    if (value === null || !Number.isSafeInteger(total + value)) return null
    total += value
  }
  return total
}

function asArray(doc, key) {
  const value = doc[key]
  if (value === undefined) return []
  if (!Array.isArray(value)) fail(`Invalid GLB: "${key}" must be an array`)
  return value
}

function nonNegativeInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) fail(`Invalid GLB: ${label} must be a non-negative integer`)
  return value
}

function parseContainer(input) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input)
  if (bytes.length < 12) fail('Invalid GLB: truncated header')

  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (header.getUint32(0, true) !== GLB_MAGIC) fail('Invalid GLB: bad magic number')
  const version = header.getUint32(4, true)
  if (version !== 2) fail(`Unsupported GLB version ${version}; version 2 is required`)
  const declaredLength = header.getUint32(8, true)
  if (declaredLength !== bytes.length) {
    fail(`Invalid GLB: declared length ${declaredLength} does not match file size ${bytes.length}`)
  }

  let cursor = 12
  let jsonBytes = null
  let binary = null
  const warnings = []
  while (cursor < bytes.length) {
    if (bytes.length - cursor < 8) fail('Invalid GLB: truncated chunk header')
    const chunkLength = header.getUint32(cursor, true)
    const chunkType = header.getUint32(cursor + 4, true)
    cursor += 8
    if (chunkLength % 4 !== 0) fail('Invalid GLB: chunk length is not 4-byte aligned')
    if (chunkLength > bytes.length - cursor) fail('Invalid GLB: chunk extends beyond declared file length')

    const chunk = bytes.subarray(cursor, cursor + chunkLength)
    if (chunkType === JSON_CHUNK) {
      if (jsonBytes !== null) fail('Invalid GLB: multiple JSON chunks')
      if (cursor !== 20) fail('Invalid GLB: JSON chunk must be first')
      jsonBytes = chunk
    } else if (chunkType === BIN_CHUNK) {
      if (jsonBytes === null) fail('Invalid GLB: BIN chunk appears before JSON')
      if (binary !== null) fail('Invalid GLB: multiple BIN chunks')
      binary = chunk
    } else {
      warnings.push(`Unknown GLB chunk type 0x${chunkType.toString(16).padStart(8, '0')} was ignored.`)
    }
    cursor += chunkLength
  }
  if (jsonBytes === null) fail('Invalid GLB: missing JSON chunk')

  let document
  try {
    document = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(jsonBytes))
  } catch (error) {
    fail(`Invalid GLB: JSON chunk could not be parsed (${error.message})`)
  }
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    fail('Invalid GLB: JSON chunk must contain an object')
  }
  return { bytes, version, jsonBytes, binary, document, warnings }
}

function matrixElementBytes(type, componentBytes) {
  const dimension = { MAT2: 2, MAT3: 3, MAT4: 4 }[type]
  if (!dimension || componentBytes === 4) return TYPE_COMPONENTS.get(type) * componentBytes
  const columnBytes = dimension * componentBytes
  const alignedColumnBytes = Math.ceil(columnBytes / 4) * 4
  return dimension * alignedColumnBytes
}

function parsePngDimensions(bytes) {
  if (bytes.length < 33) return { error: 'PNG image data is shorter than its IHDR chunk.' }
  if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return { error: 'PNG MIME type does not match the embedded image header.' }
  }
  if (bytes.readUInt32BE(8) < 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') {
    return { error: 'PNG does not begin with a complete IHDR chunk.' }
  }
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  if (width === 0 || height === 0) return { error: 'PNG dimensions must be non-zero.' }
  return { width, height }
}

function parseJpegDimensions(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return { error: 'JPEG MIME type does not match the embedded image header.' }
  }
  let cursor = 2
  while (cursor < bytes.length) {
    if (bytes[cursor] !== 0xff) return { error: 'Malformed JPEG marker boundary.' }
    while (cursor < bytes.length && bytes[cursor] === 0xff) cursor++
    if (cursor >= bytes.length) break
    const marker = bytes[cursor++]
    if (marker === 0xd9 || marker === 0xda) break
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (cursor + 2 > bytes.length) return { error: 'Truncated JPEG segment length.' }
    const segmentLength = bytes.readUInt16BE(cursor)
    if (segmentLength < 2 || cursor + segmentLength > bytes.length) {
      return { error: 'JPEG segment extends beyond embedded image data.' }
    }
    if (JPEG_SOF_MARKERS.has(marker)) {
      if (segmentLength < 7) return { error: 'JPEG frame header is truncated.' }
      const height = bytes.readUInt16BE(cursor + 3)
      const width = bytes.readUInt16BE(cursor + 5)
      if (width === 0 || height === 0) return { error: 'JPEG dimensions must be non-zero.' }
      return { width, height }
    }
    cursor += segmentLength
  }
  return { error: 'JPEG dimensions could not be read from a supported frame header.' }
}

function imageMemory(width, height) {
  const decodedBytes = safeProduct(width, height, 4)
  if (decodedBytes === null) return { decodedBytes: null, mipBytes: null }
  let mipBytes = 0
  let w = width
  let h = height
  while (true) {
    const levelBytes = safeProduct(w, h, 4)
    if (levelBytes === null || !Number.isSafeInteger(mipBytes + levelBytes)) {
      return { decodedBytes, mipBytes: null }
    }
    mipBytes += levelBytes
    if (w === 1 && h === 1) break
    w = Math.max(1, Math.floor(w / 2))
    h = Math.max(1, Math.floor(h / 2))
  }
  return { decodedBytes, mipBytes }
}

function byteHuman(bytes) {
  if (bytes === null) return 'unavailable'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KiB', 'MiB', 'GiB', 'TiB']
  let value = bytes
  let unit = -1
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value.toFixed(2)} ${units[unit]}`
}

function analyzeDocument(parsed) {
  const { document: doc, binary } = parsed
  const warnings = parsed.warnings
  const warningSet = new Set(warnings)
  const warn = (message) => {
    if (!warningSet.has(message)) {
      warningSet.add(message)
      warnings.push(message)
    }
  }

  const scenes = asArray(doc, 'scenes')
  const nodes = asArray(doc, 'nodes')
  const meshes = asArray(doc, 'meshes')
  const accessors = asArray(doc, 'accessors')
  const bufferViews = asArray(doc, 'bufferViews')
  const materials = asArray(doc, 'materials')
  const textures = asArray(doc, 'textures')
  const images = asArray(doc, 'images')
  const skins = asArray(doc, 'skins')
  const animations = asArray(doc, 'animations')
  const buffers = asArray(doc, 'buffers')
  const bufferInfo = buffers.map((buffer, index) => {
    if (!buffer || typeof buffer !== 'object') fail(`Invalid GLB: buffers[${index}] must be an object`)
    const byteLength = buffer.byteLength === undefined
      ? null
      : nonNegativeInteger(buffer.byteLength, `buffers[${index}].byteLength`)
    if (buffer.uri) {
      warn(`buffers[${index}] has an external URI; external buffer data is not fetched and its data-dependent measurements are unavailable.`)
    }
    const embedded = index === 0 && !buffer.uri && binary !== null
    if (embedded && byteLength !== null && byteLength > binary.length) {
      fail(`Invalid GLB: declared buffer length ${byteLength} exceeds BIN chunk size ${binary.length}`)
    }
    return { byteLength, embedded }
  })

  const viewInfo = bufferViews.map((view, index) => {
    if (!view || typeof view !== 'object') fail(`Invalid GLB: bufferViews[${index}] must be an object`)
    const bufferIndex = view.buffer ?? 0
    if (!Number.isInteger(bufferIndex) || bufferIndex < 0 || bufferIndex >= buffers.length) {
      fail(`Invalid GLB: bufferViews[${index}].buffer references missing buffer ${bufferIndex}`)
    }
    const offset = nonNegativeInteger(view.byteOffset ?? 0, `bufferViews[${index}].byteOffset`)
    const length = nonNegativeInteger(view.byteLength, `bufferViews[${index}].byteLength`)
    if (!Number.isSafeInteger(offset + length)) fail(`Invalid GLB: bufferViews[${index}] byte range is too large`)
    const compressed = Boolean(view.extensions?.EXT_meshopt_compression)
    if (compressed) warn(`bufferViews[${index}] uses EXT_meshopt_compression; decoded storage measurements are unavailable.`)
    const sourceBuffer = bufferInfo[bufferIndex]
    if (sourceBuffer.byteLength === null) {
      fail(`Invalid GLB: buffers[${bufferIndex}].byteLength is required by bufferViews[${index}]`)
    }
    const isAvailable = sourceBuffer.embedded
    if (offset + length > sourceBuffer.byteLength) {
      fail(`Invalid GLB: bufferViews[${index}] exceeds buffers[${bufferIndex}].byteLength`)
    }
    if (isAvailable && offset + length > binary.length) {
      fail(`Invalid GLB: bufferViews[${index}] exceeds the BIN chunk`)
    }
    if (!isAvailable) {
      warn(`bufferViews[${index}] does not reference available embedded BIN data.`)
    }
    return { bufferIndex, offset, length, available: isAvailable, compressed }
  })

  const accessorInfo = accessors.map((accessor, index) => {
    if (!accessor || typeof accessor !== 'object') fail(`Invalid GLB: accessors[${index}] must be an object`)
    const componentBytes = COMPONENT_BYTES.get(accessor.componentType)
    if (!componentBytes) fail(`Invalid GLB: accessors[${index}] has unrecognised componentType ${accessor.componentType}`)
    const components = TYPE_COMPONENTS.get(accessor.type)
    if (!components) fail(`Invalid GLB: accessors[${index}] has unrecognised type ${accessor.type}`)
    const count = nonNegativeInteger(accessor.count, `accessors[${index}].count`)
    const logicalPayloadBytes = safeProduct(count, components, componentBytes)
    if (logicalPayloadBytes === null) warn(`accessors[${index}] logical payload exceeds safe integer precision.`)
    const byteOffset = nonNegativeInteger(accessor.byteOffset ?? 0, `accessors[${index}].byteOffset`)
    let available = false
    let bufferViewIndex = null
    const referencedBufferViewIndices = new Set()
    let physicalElementBytes = matrixElementBytes(accessor.type, componentBytes)
    if (accessor.bufferView !== undefined) {
      bufferViewIndex = accessor.bufferView
      if (!Number.isInteger(bufferViewIndex) || bufferViewIndex < 0 || bufferViewIndex >= viewInfo.length) {
        fail(`Invalid GLB: accessors[${index}].bufferView references missing bufferView ${bufferViewIndex}`)
      }
      referencedBufferViewIndices.add(bufferViewIndex)
      const view = viewInfo[bufferViewIndex]
      const stride = doc.bufferViews[bufferViewIndex].byteStride ?? physicalElementBytes
      if (!Number.isSafeInteger(stride) || stride < physicalElementBytes) {
        fail(`Invalid GLB: accessors[${index}] byteStride is smaller than its element size`)
      }
      const end = count === 0 ? byteOffset : byteOffset + (count - 1) * stride + physicalElementBytes
      if (!Number.isSafeInteger(end) || end > view.length) {
        fail(`Invalid GLB: accessors[${index}] exceeds bufferViews[${bufferViewIndex}]`)
      }
      available = view.available && !view.compressed
    } else {
      warn(`accessors[${index}] has no bufferView; its data values are unavailable.`)
    }
    if (accessor.sparse) {
      warn(`accessors[${index}] uses sparse data; sparse accessor decoding is unsupported.`)
      const sparse = accessor.sparse
      const sparseCount = nonNegativeInteger(sparse.count, `accessors[${index}].sparse.count`)
      if (sparseCount > count) fail(`Invalid GLB: accessors[${index}].sparse.count exceeds accessor count`)
      if (!sparse.indices || typeof sparse.indices !== 'object' || Array.isArray(sparse.indices)) {
        fail(`Invalid GLB: accessors[${index}].sparse.indices must be an object`)
      }
      if (!sparse.values || typeof sparse.values !== 'object' || Array.isArray(sparse.values)) {
        fail(`Invalid GLB: accessors[${index}].sparse.values must be an object`)
      }
      const sparseIndices = sparse.indices
      const sparseValues = sparse.values
      const indicesViewIndex = sparseIndices.bufferView
      const valuesViewIndex = sparseValues.bufferView
      for (const [label, viewIndex] of [
        ['indices', indicesViewIndex],
        ['values', valuesViewIndex],
      ]) {
        if (!Number.isInteger(viewIndex) || viewIndex < 0 || viewIndex >= viewInfo.length) {
          fail(`Invalid GLB: accessors[${index}].sparse.${label}.bufferView references missing bufferView ${viewIndex}`)
        }
        referencedBufferViewIndices.add(viewIndex)
      }
      const sparseIndexBytes = COMPONENT_BYTES.get(sparseIndices.componentType)
      if (![1, 2, 4].includes(sparseIndexBytes) || ![5121, 5123, 5125].includes(sparseIndices.componentType)) {
        fail(`Invalid GLB: accessors[${index}].sparse.indices has an unsupported componentType ${sparseIndices.componentType}`)
      }
      const indicesOffset = nonNegativeInteger(
        sparseIndices.byteOffset ?? 0, `accessors[${index}].sparse.indices.byteOffset`,
      )
      const valuesOffset = nonNegativeInteger(
        sparseValues.byteOffset ?? 0, `accessors[${index}].sparse.values.byteOffset`,
      )
      const sparseIndicesEnd = indicesOffset + sparseCount * sparseIndexBytes
      const sparseValuesEnd = valuesOffset + sparseCount * physicalElementBytes
      if (!Number.isSafeInteger(sparseIndicesEnd) || sparseIndicesEnd > viewInfo[indicesViewIndex].length) {
        fail(`Invalid GLB: accessors[${index}].sparse.indices exceeds bufferViews[${indicesViewIndex}]`)
      }
      if (!Number.isSafeInteger(sparseValuesEnd) || sparseValuesEnd > viewInfo[valuesViewIndex].length) {
        fail(`Invalid GLB: accessors[${index}].sparse.values exceeds bufferViews[${valuesViewIndex}]`)
      }
      available = false
    }
    if (accessor.extensions?.KHR_mesh_quantization) {
      warn(`accessors[${index}] uses KHR_mesh_quantization; values are measured from accessor metadata without decoding.`)
    }
    return {
      count, componentBytes, components, type: accessor.type, componentType: accessor.componentType,
      logicalPayloadBytes, bufferViewIndex, referencedBufferViewIndices: [...referencedBufferViewIndices],
      byteOffset, physicalElementBytes, available,
    }
  })

  function accessorAt(index, label) {
    if (!Number.isInteger(index) || index < 0 || index >= accessorInfo.length) {
      fail(`Invalid GLB: ${label} references missing accessor ${index}`)
    }
    return accessorInfo[index]
  }

  const baseUses = []
  const morphUses = []
  const meshStats = meshes.map((mesh, meshIndex) => {
    if (!mesh || typeof mesh !== 'object') fail(`Invalid GLB: meshes[${meshIndex}] must be an object`)
    const primitives = Array.isArray(mesh.primitives) ? mesh.primitives : []
    if (mesh.primitives !== undefined && !Array.isArray(mesh.primitives)) {
      fail(`Invalid GLB: meshes[${meshIndex}].primitives must be an array`)
    }
    const primitiveStats = primitives.map((primitive, primitiveIndex) => {
      if (!primitive || typeof primitive !== 'object') fail(`Invalid GLB: meshes[${meshIndex}].primitives[${primitiveIndex}] must be an object`)
      const label = `meshes[${meshIndex}].primitives[${primitiveIndex}]`
      const attributes = primitive.attributes
      if (!attributes || typeof attributes !== 'object' || Array.isArray(attributes)) {
        fail(`Invalid GLB: ${label}.attributes must be an object`)
      }
      const attributeStats = Object.entries(attributes).map(([semantic, accessorIndex]) => {
        const info = accessorAt(accessorIndex, `${label}.attributes.${semantic}`)
        const use = { semantic, accessorIndex, info }
        baseUses.push(use)
        return {
          semantic,
          accessorIndex,
          count: info.count,
          type: info.type,
          componentType: info.componentType,
          logicalPayloadBytes: info.logicalPayloadBytes,
          available: info.available,
        }
      })
      const position = attributes.POSITION === undefined ? null : accessorAt(attributes.POSITION, `${label}.attributes.POSITION`)
      let indices = null
      if (primitive.indices !== undefined) {
        indices = accessorAt(primitive.indices, `${label}.indices`)
        if (indices.type !== 'SCALAR' || ![5121, 5123, 5125].includes(indices.componentType)) {
          warn(`${label} has an index accessor with an unsupported type; index measurements are unavailable.`)
        }
        baseUses.push({ semantic: 'INDICES', accessorIndex: primitive.indices, info: indices })
      }
      const mode = primitive.mode ?? 4
      if (!Number.isInteger(mode) || mode < 0 || mode >= MODES.length) {
        warn(`${label} has an unrecognised primitive mode ${mode}.`)
      }
      const topology = MODES[mode] ?? `UNKNOWN(${mode})`
      const compressed = Boolean(primitive.extensions?.KHR_draco_mesh_compression)
      if (compressed) warn(`${label} uses KHR_draco_mesh_compression; decoded geometry measurements are unavailable.`)
      const readable = !compressed
      const dataAvailable = readable && attributeStats.every((item) => item.available)
        && (indices === null || indices.available)
      const submittedVertexCount = readable && position
        ? (indices ? indices.count : position.count)
        : null
      const indexCount = indices ? (readable ? indices.count : null) : 0
      const triangleSourceCount = indices ? indices.count : position?.count
      let triangleCount = null
      if (mode === 4 && readable && triangleSourceCount !== undefined && triangleSourceCount !== null) {
        triangleCount = Math.floor(triangleSourceCount / 3)
        if (triangleSourceCount % 3 !== 0) warn(`${label} has a TRIANGLES element count that is not divisible by three.`)
      }
      const usagePayloadBytes = sum(attributeStats.map((item) => item.logicalPayloadBytes)
        .concat(indices ? [indices.logicalPayloadBytes] : []))
      const uniqueIds = new Set(attributeStats.map((item) => item.accessorIndex))
      if (indices) uniqueIds.add(primitive.indices)
      const uniquePayloadBytes = sum([...uniqueIds].map((id) => accessorInfo[id].logicalPayloadBytes))
      return {
        primitiveIndex,
        topology,
        indexed: indices !== null,
        positionAccessorIndex: attributes.POSITION ?? null,
        positionAccessorVertexCount: position?.count ?? null,
        submittedVertexCount,
        indexCount,
        triangleCount,
        attributes: attributeStats,
        geometryAccessorPayloadBytes: usagePayloadBytes,
        uniqueAccessorPayloadBytes: uniquePayloadBytes,
        measurementStatus: dataAvailable ? 'available' : 'partially-unavailable',
      }
    })

    const meshUses = []
    const targetCounts = primitiveStats.map((_, primitiveIndex) => {
      const targets = primitives[primitiveIndex].targets ?? []
      if (!Array.isArray(targets)) fail(`Invalid GLB: meshes[${meshIndex}].primitives[${primitiveIndex}].targets must be an array`)
      return targets.length
    })
    if (new Set(targetCounts).size > 1) warn(`Mesh ${mesh.name ?? meshIndex} has inconsistent morph target counts across primitives.`)
    let morphTargetCount = Math.max(0, ...targetCounts)
    const names = Array.isArray(mesh.extras?.targetNames) ? mesh.extras.targetNames : []
    const targets = []
    for (let targetIndex = 0; targetIndex < morphTargetCount; targetIndex++) {
      const targetAttributes = []
      for (let primitiveIndex = 0; primitiveIndex < primitives.length; primitiveIndex++) {
        const target = primitives[primitiveIndex].targets?.[targetIndex]
        if (!target) continue
        if (!target || typeof target !== 'object' || Array.isArray(target)) {
          fail(`Invalid GLB: meshes[${meshIndex}].primitives[${primitiveIndex}].targets[${targetIndex}] must be an object`)
        }
        for (const [semantic, accessorIndex] of Object.entries(target)) {
          const info = accessorAt(accessorIndex, `meshes[${meshIndex}].primitives[${primitiveIndex}].targets[${targetIndex}].${semantic}`)
          const use = { meshIndex, targetIndex, semantic, accessorIndex, info }
          morphUses.push(use)
          meshUses.push(use)
          targetAttributes.push({ semantic, accessorIndex, count: info.count, logicalPayloadBytes: info.logicalPayloadBytes })
        }
      }
      targets.push({
        targetIndex,
        name: typeof names[targetIndex] === 'string' ? names[targetIndex] : null,
        attributes: targetAttributes,
        affectedAccessorCount: targetAttributes.length,
        uniqueAffectedAccessorCount: new Set(targetAttributes.map((item) => item.accessorIndex)).size,
        logicalPayloadBytes: sum(targetAttributes.map((item) => item.logicalPayloadBytes)),
      })
    }
    const uniqueMorphAccessors = new Set(meshUses.map((use) => use.accessorIndex))
    const morphPayloadBytes = sum(meshUses.map((use) => use.info.logicalPayloadBytes))
    const uniqueMorphPayloadBytes = sum([...uniqueMorphAccessors].map((id) => accessorInfo[id].logicalPayloadBytes))
    const geometryIds = new Set(primitiveStats.flatMap((primitive) => [
      ...primitive.attributes.map((attribute) => attribute.accessorIndex),
      ...(primitive.indexed ? [primitives[primitive.primitiveIndex].indices] : []),
    ]))
    const geometryPayloadBytes = sum([...geometryIds].map((id) => accessorInfo[id].logicalPayloadBytes))
    const submittedVertexCount = sum(primitiveStats.map((primitive) => primitive.submittedVertexCount))
    const triangleCount = primitiveStats.every((primitive) => primitive.triangleCount !== null)
      ? sum(primitiveStats.map((primitive) => primitive.triangleCount))
      : null
    const uniquePositionIds = new Set(primitiveStats.flatMap((primitive) =>
      primitive.positionAccessorIndex === null ? [] : [primitive.positionAccessorIndex]))
    return {
      index: meshIndex,
      name: mesh.name ?? `mesh-${meshIndex}`,
      primitiveCount: primitives.length,
      primitivePositionAccessorVertexCount: sum(primitiveStats.map((primitive) => primitive.positionAccessorVertexCount)),
      uniqueStoredPositionAccessorVertexCount: sum([...uniquePositionIds].map((id) => accessorInfo[id].count)),
      submittedVertexCount,
      indexCount: sum(primitiveStats.map((primitive) => primitive.indexCount)),
      triangleCount,
      topology: [...new Set(primitiveStats.map((primitive) => primitive.topology))],
      availableVertexAttributes: [...new Set(primitiveStats.flatMap((primitive) => primitive.attributes.map((item) => item.semantic)))],
      geometryAccessorPayloadBytes: geometryPayloadBytes,
      geometryUsagePayloadBytes: sum(primitiveStats.map((primitive) => primitive.geometryAccessorPayloadBytes)),
      morphTargetCount,
      morphTargets: targets,
      morphTargetNames: targets.map((target) => target.name).filter((name) => name !== null),
      morphTargetAttributeTypes: [...new Set(meshUses.map((use) => use.semantic))],
      affectedAccessorCount: meshUses.length,
      uniqueAffectedAccessorCount: uniqueMorphAccessors.size,
      morphTargetLogicalPayloadBytes: uniqueMorphPayloadBytes,
      morphTargetUsagePayloadBytes: morphPayloadBytes,
      morphTargetPayloadRelativeToBaseGeometry: geometryPayloadBytes > 0 && uniqueMorphPayloadBytes !== null
        ? uniqueMorphPayloadBytes / geometryPayloadBytes
        : null,
      primitives: primitiveStats,
    }
  })

  const nodeRefs = []
  for (const [nodeIndex, node] of nodes.entries()) {
    if (!node || typeof node !== 'object') fail(`Invalid GLB: nodes[${nodeIndex}] must be an object`)
    if (node.mesh !== undefined) {
      if (!Number.isInteger(node.mesh) || node.mesh < 0 || node.mesh >= meshes.length) {
        fail(`Invalid GLB: nodes[${nodeIndex}].mesh references missing mesh ${node.mesh}`)
      }
    }
    if (node.skin !== undefined) {
      if (!Number.isInteger(node.skin) || node.skin < 0 || node.skin >= skins.length) {
        fail(`Invalid GLB: nodes[${nodeIndex}].skin references missing skin ${node.skin}`)
      }
    }
    if (node.mesh !== undefined && node.skin !== undefined) {
      nodeRefs.push({ nodeIndex, nodeName: node.name ?? `node-${nodeIndex}`, meshIndex: node.mesh, skinIndex: node.skin })
    }
  }

  const uniqueJoints = new Set()
  const skinStats = skins.map((skin, skinIndex) => {
    if (!skin || typeof skin !== 'object') fail(`Invalid GLB: skins[${skinIndex}] must be an object`)
    if (!Array.isArray(skin.joints)) fail(`Invalid GLB: skins[${skinIndex}].joints must be an array`)
    for (const joint of skin.joints) {
      if (!Number.isInteger(joint) || joint < 0 || joint >= nodes.length) {
        fail(`Invalid GLB: skins[${skinIndex}].joints references missing node ${joint}`)
      }
      uniqueJoints.add(joint)
    }
    const inverseBindMatrixAccessorIndex = skin.inverseBindMatrices ?? null
    const inverseBindInfo = inverseBindMatrixAccessorIndex === null
      ? null
      : accessorAt(inverseBindMatrixAccessorIndex, `skins[${skinIndex}].inverseBindMatrices`)
    if (inverseBindInfo && (
      inverseBindInfo.type !== 'MAT4'
      || inverseBindInfo.componentType !== 5126
      || inverseBindInfo.count !== skin.joints.length
    )) {
      warn(`Skin ${skin.name ?? skinIndex} inverse bind accessor is not a matching FLOAT MAT4 array.`)
    }
    const inverseBindMatrixPayloadBytes = inverseBindInfo?.logicalPayloadBytes ?? null
    return {
      index: skinIndex,
      name: skin.name ?? `skin-${skinIndex}`,
      jointCount: skin.joints.length,
      jointNodes: [...skin.joints],
      hasInverseBindMatrices: inverseBindMatrixAccessorIndex !== null,
      inverseBindMatrixAccessorIndex,
      inverseBindMatrixPayloadBytes,
    }
  })

  const imageStats = images.map((image, imageIndex) => {
    if (!image || typeof image !== 'object') fail(`Invalid GLB: images[${imageIndex}] must be an object`)
    const name = image.name ?? `image-${imageIndex}`
    if (image.uri !== undefined) {
      warn(`Image ${name} uses an external URI; it was not fetched.`)
      return {
        index: imageIndex, name, mimeType: image.mimeType ?? null, embedded: false,
        encodedBytes: null, width: null, height: null, estimatedRgba8Bytes: null,
        estimatedRgba8MipBytes: null, status: 'external-unresolved', uniqueImageKey: null,
      }
    }
    if (image.bufferView === undefined) fail(`Invalid GLB: images[${imageIndex}] has neither bufferView nor URI`)
    if (!Number.isInteger(image.bufferView) || image.bufferView < 0 || image.bufferView >= viewInfo.length) {
      fail(`Invalid GLB: images[${imageIndex}].bufferView references missing bufferView ${image.bufferView}`)
    }
    const view = viewInfo[image.bufferView]
    const mimeType = image.mimeType ?? null
    let width = null
    let height = null
    let status = 'unsupported-format'
    let uniqueImageKey = null
    let imageBytes = null
    if (view.available) {
      imageBytes = binary.subarray(view.offset, view.offset + view.length)
      uniqueImageKey = createHash('sha256').update(imageBytes).digest('hex')
    }
    if (!['image/png', 'image/jpeg'].includes(mimeType)) {
      warn(`Image ${name} has unsupported MIME type ${mimeType ?? '(missing)'}; dimensions are unavailable.`)
    } else if (!view.available) {
      warn(`Image ${name} references unavailable embedded data; dimensions are unavailable.`)
      status = 'unavailable-data'
    } else {
      const dimensions = mimeType === 'image/png'
        ? parsePngDimensions(imageBytes)
        : parseJpegDimensions(imageBytes)
      if (dimensions.error) {
        warn(`Image ${name}: ${dimensions.error}`)
        status = 'invalid-header'
      } else {
        width = dimensions.width
        height = dimensions.height
        status = 'dimensions-read'
      }
    }
    const memory = width === null ? { decodedBytes: null, mipBytes: null } : imageMemory(width, height)
    if (width !== null && memory.decodedBytes === null) {
      warn(`Image ${name} dimensions exceed safe integer precision for memory estimates.`)
    }
    return {
      index: imageIndex,
      name,
      mimeType,
      embedded: view.available,
      bufferViewIndex: image.bufferView,
      encodedBytes: view.available ? view.length : null,
      width,
      height,
      estimatedRgba8Bytes: memory.decodedBytes,
      estimatedRgba8MipBytes: memory.mipBytes,
      status,
      uniqueImageKey,
    }
  })

  const uniqueEmbeddedImages = new Map()
  for (const image of imageStats) {
    if (image.embedded && image.uniqueImageKey !== null && !uniqueEmbeddedImages.has(image.uniqueImageKey)) {
      uniqueEmbeddedImages.set(image.uniqueImageKey, image)
    }
  }
  for (const texture of textures.entries()) {
    const [textureIndex, value] = texture
    if (!value || typeof value !== 'object') fail(`Invalid GLB: textures[${textureIndex}] must be an object`)
    if (value.source !== undefined && (!Number.isInteger(value.source) || value.source < 0 || value.source >= images.length)) {
      fail(`Invalid GLB: textures[${textureIndex}].source references missing image ${value.source}`)
    }
    if (value.extensions?.KHR_texture_basisu?.source !== undefined) {
      warn(`Texture ${textureIndex} uses KHR_texture_basisu; alternate texture sources are not decoded.`)
    }
  }

  const uniqueBaseIds = new Set(baseUses.map((use) => use.accessorIndex))
  const uniqueMorphIds = new Set(morphUses.map((use) => use.accessorIndex))
  const uniqueBaseViews = new Set([...uniqueBaseIds]
    .flatMap((id) => accessorInfo[id].referencedBufferViewIndices))
  const uniqueMorphViews = new Set([...uniqueMorphIds]
    .flatMap((id) => accessorInfo[id].referencedBufferViewIndices))
  const uniqueImageViews = new Set(imageStats
    .filter((image) => image.embedded && image.bufferViewIndex !== undefined)
    .map((image) => image.bufferViewIndex))
  const attributeBreakdown = new Map()
  for (const use of baseUses.filter((item) => item.semantic !== 'INDICES')) {
    if (!attributeBreakdown.has(use.semantic)) attributeBreakdown.set(use.semantic, new Set())
    attributeBreakdown.get(use.semantic).add(use.accessorIndex)
  }
  const attributeStatistics = [...attributeBreakdown.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([semantic, ids]) => ({
    semantic,
    accessorCount: ids.size,
    logicalPayloadBytes: sum([...ids].map((id) => accessorInfo[id].logicalPayloadBytes)),
  }))

  const uniquePositionAccessorIds = new Set(baseUses
    .filter((use) => use.semantic === 'POSITION').map((use) => use.accessorIndex))
  const geometryPrimitiveCount = meshStats.reduce((total, mesh) => total + mesh.primitiveCount, 0)
  const totalGeometryLogicalBytes = sum([...uniqueBaseIds].map((id) => accessorInfo[id].logicalPayloadBytes))
  const totalMorphLogicalBytes = sum([...uniqueMorphIds].map((id) => accessorInfo[id].logicalPayloadBytes))
  const inverseBindIds = new Set(skinStats
    .filter((skin) => skin.inverseBindMatrixAccessorIndex !== null)
    .map((skin) => skin.inverseBindMatrixAccessorIndex))
  const inverseBindPayloadBytes = sum([...inverseBindIds].map((id) => accessorInfo[id].logicalPayloadBytes))
  const physicalBytes = (ids) => {
    const selected = [...ids]
    if (selected.some((id) => !viewInfo[id].available)) return null
    return sum(selected.map((id) => viewInfo[id].length))
  }
  const uniqueImageArray = [...uniqueEmbeddedImages.values()]
  const uniqueImageDecodedBytes = sum(uniqueImageArray.map((image) => image.estimatedRgba8Bytes))
  const uniqueImageMipBytes = sum(uniqueImageArray.map((image) => image.estimatedRgba8MipBytes))
  const uniqueEncodedImageBytes = sum(uniqueImageArray.map((image) => image.encodedBytes))
  const embeddedImageStorageBytes = physicalBytes(uniqueImageViews)
  const meshPayloadRanks = [...meshStats].sort((a, b) =>
    (b.geometryAccessorPayloadBytes ?? -1) - (a.geometryAccessorPayloadBytes ?? -1)
    || a.index - b.index).slice(0, 5)
  const imagePayloadRanks = [...uniqueImageArray].sort((a, b) =>
    (b.estimatedRgba8Bytes ?? -1) - (a.estimatedRgba8Bytes ?? -1)
    || a.index - b.index).slice(0, 5)
  const expressionNames = [...new Set(meshStats.flatMap((mesh) => mesh.morphTargetNames))].sort()

  return {
    file: { sizeBytes: parsed.bytes.length, sizeHuman: byteHuman(parsed.bytes.length), glbVersion: parsed.version },
    structure: {
      jsonChunkBytes: parsed.jsonBytes.length,
      binaryChunkBytes: binary?.length ?? 0,
      sceneCount: scenes.length,
      nodeCount: nodes.length,
      meshCount: meshes.length,
      primitiveCount: geometryPrimitiveCount,
      accessorCount: accessors.length,
      bufferViewCount: bufferViews.length,
      materialCount: materials.length,
      textureCount: textures.length,
      imageCount: images.length,
      skinCount: skins.length,
      animationCount: animations.length,
    },
    geometry: {
      primitivePositionAccessorVertexCount: sum(meshStats.map((mesh) => mesh.primitivePositionAccessorVertexCount)),
      uniqueStoredPositionAccessorVertexCount: sum([...uniquePositionAccessorIds].map((id) => accessorInfo[id].count)),
      submittedVertexCount: sum(meshStats.map((mesh) => mesh.submittedVertexCount)),
      indexCount: sum(meshStats.map((mesh) => mesh.indexCount)),
      triangleCount: meshStats.every((mesh) => mesh.triangleCount !== null)
        ? sum(meshStats.map((mesh) => mesh.triangleCount))
        : null,
      logicalPayloadBytes: totalGeometryLogicalBytes,
      referencedLogicalPayloadBytes: sum(baseUses.map((use) => use.info.logicalPayloadBytes)),
      uniqueBufferViewStorageBytes: physicalBytes(uniqueBaseViews),
      attributes: attributeStatistics,
      meshes: meshStats,
    },
    morphTargets: {
      meshCount: meshStats.filter((mesh) => mesh.morphTargetCount > 0).length,
      meshSpecificTargetCount: meshStats.reduce((total, mesh) => total + mesh.morphTargetCount, 0),
      distinctExpressionNames: expressionNames,
      distinctExpressionNameCount: expressionNames.length,
      affectedAccessorCount: morphUses.length,
      uniqueAffectedAccessorCount: uniqueMorphIds.size,
      logicalPayloadBytes: totalMorphLogicalBytes,
      referencedLogicalPayloadBytes: sum(morphUses.map((use) => use.info.logicalPayloadBytes)),
      uniqueBufferViewStorageBytes: physicalBytes(uniqueMorphViews),
    },
    skinning: {
      skinCount: skins.length,
      skins: skinStats,
      uniqueReferencedJointNodeCount: uniqueJoints.size,
      uniqueReferencedJointNodes: [...uniqueJoints].sort((a, b) => a - b),
      skinnedMeshNodes: nodeRefs.map((entry) => ({
        ...entry,
        meshName: meshStats[entry.meshIndex].name,
        skinName: skinStats[entry.skinIndex].name,
      })),
      inverseBindMatrixLogicalPayloadBytes: inverseBindPayloadBytes,
      inverseBindMatrixAccessorCount: inverseBindIds.size,
    },
    images: {
      images: imageStats.map(({ uniqueImageKey, ...image }) => image),
      uniqueEmbeddedImageCount: uniqueEmbeddedImages.size,
      uniqueEncodedImageBytes,
      embeddedImageBufferViewStorageBytes: embeddedImageStorageBytes,
      uniqueEstimatedRgba8Bytes: uniqueImageDecodedBytes,
      uniqueEstimatedRgba8MipBytes: uniqueImageMipBytes,
      uniqueImageBufferViewStorageBytes: physicalBytes(uniqueImageViews),
      largestByEstimatedRgba8Bytes: imagePayloadRanks.map((image) => ({
        name: image.name,
        imageIndex: image.index,
        width: image.width,
        height: image.height,
        estimatedRgba8Bytes: image.estimatedRgba8Bytes,
      })),
    },
    resourceSummary: {
      totalGlbFileBytes: parsed.bytes.length,
      baseGeometryLogicalPayloadBytes: totalGeometryLogicalBytes,
      baseGeometryReferencedLogicalPayloadBytes: sum(baseUses.map((use) => use.info.logicalPayloadBytes)),
      morphTargetLogicalPayloadBytes: totalMorphLogicalBytes,
      morphTargetReferencedLogicalPayloadBytes: sum(morphUses.map((use) => use.info.logicalPayloadBytes)),
      inverseBindMatrixLogicalPayloadBytes: inverseBindPayloadBytes,
      encodedEmbeddedImageStorageBytes: embeddedImageStorageBytes,
      uniqueEmbeddedImageEncodedBytes: uniqueEncodedImageBytes,
      estimatedUniqueImageRgba8Bytes: uniqueImageDecodedBytes,
      estimatedUniqueImageRgba8MipBytes: uniqueImageMipBytes,
      largestMeshesByGeometryPayload: meshPayloadRanks.map((mesh) => ({
        name: mesh.name,
        meshIndex: mesh.index,
        geometryAccessorPayloadBytes: mesh.geometryAccessorPayloadBytes,
      })),
      largestImagesByEstimatedDecodedMemory: imagePayloadRanks.map((image) => ({
        name: image.name,
        imageIndex: image.index,
        width: image.width,
        height: image.height,
        estimatedRgba8Bytes: image.estimatedRgba8Bytes,
      })),
    },
    warnings,
  }
}

export function analyzeGlb(input) {
  return analyzeDocument(parseContainer(input))
}

function renderReport(report) {
  const lines = [
    'GLB asset statistics',
    `File: ${report.file.sizeBytes} bytes (${report.file.sizeHuman})`,
    `GLB version: ${report.file.glbVersion}`,
    `Chunks: JSON ${report.structure.jsonChunkBytes} bytes; BIN ${report.structure.binaryChunkBytes} bytes`,
    `Structure: ${report.structure.sceneCount} scenes, ${report.structure.nodeCount} nodes, ${report.structure.meshCount} meshes, ${report.structure.primitiveCount} primitives`,
    `           ${report.structure.accessorCount} accessors, ${report.structure.bufferViewCount} buffer views, ${report.structure.materialCount} materials, ${report.structure.textureCount} textures, ${report.structure.imageCount} images`,
    `           ${report.structure.skinCount} skins, ${report.structure.animationCount} animations`,
    '',
    'Geometry',
    `  Positions: ${report.geometry.primitivePositionAccessorVertexCount ?? 'unavailable'} primitive references; ${report.geometry.uniqueStoredPositionAccessorVertexCount ?? 'unavailable'} unique stored POSITION accessor vertices`,
    `  Submitted vertices: ${report.geometry.submittedVertexCount ?? 'unavailable'}; indices: ${report.geometry.indexCount ?? 'unavailable'}; TRIANGLES: ${report.geometry.triangleCount ?? 'unavailable for one or more topologies'}`,
    `  Logical accessor payload: ${byteHuman(report.geometry.logicalPayloadBytes)} unique accessors (${byteHuman(report.geometry.referencedLogicalPayloadBytes)} summed by primitive use)`,
    `  Physical buffer-view storage: ${byteHuman(report.geometry.uniqueBufferViewStorageBytes)} unique geometry-referenced views`,
  ]
  for (const mesh of report.geometry.meshes) {
    lines.push(`  ${mesh.name}: ${mesh.primitiveCount} primitives; ${mesh.submittedVertexCount ?? 'unavailable'} submitted vertices; ${mesh.indexCount ?? 'unavailable'} indices; ${mesh.triangleCount ?? 'non-triangle or unavailable'} triangles; ${byteHuman(mesh.geometryAccessorPayloadBytes)} logical geometry`)
    for (const primitive of mesh.primitives) {
      const attributes = primitive.attributes.map((attribute) => attribute.semantic).join(', ') || 'none'
      lines.push(`    ${primitive.topology} ${primitive.indexed ? 'indexed' : 'non-indexed'}; attributes: ${attributes}`)
    }
    if (mesh.morphTargetCount > 0) {
      const names = mesh.morphTargetNames.length ? `; names: ${mesh.morphTargetNames.join(', ')}` : ''
      const attributeTypes = mesh.morphTargetAttributeTypes.join(', ') || 'none'
      const relative = mesh.morphTargetPayloadRelativeToBaseGeometry === null
        ? 'unavailable'
        : `${(mesh.morphTargetPayloadRelativeToBaseGeometry * 100).toFixed(1)}%`
      lines.push(`    Morphs: ${mesh.morphTargetCount} targets${names}; attributes: ${attributeTypes}; ${mesh.affectedAccessorCount} affected accessor uses (${mesh.uniqueAffectedAccessorCount} unique); ${byteHuman(mesh.morphTargetLogicalPayloadBytes)} logical (${relative} of base geometry)`)
    }
  }
  if (report.geometry.attributes.length) {
    lines.push('  Attribute logical payload by semantic:')
    lines.push(...report.geometry.attributes.map((attribute) =>
      `    ${attribute.semantic}: ${byteHuman(attribute.logicalPayloadBytes)} (${attribute.accessorCount} unique accessors)`))
  }
  lines.push(
    '',
    'Morph targets',
    `  ${report.morphTargets.meshCount} meshes; ${report.morphTargets.meshSpecificTargetCount} mesh-specific targets; ${report.morphTargets.distinctExpressionNameCount} distinct names`,
    `  Logical payload: ${byteHuman(report.morphTargets.logicalPayloadBytes)} unique accessors (${byteHuman(report.morphTargets.referencedLogicalPayloadBytes)} summed by target use)`,
    '',
    'Skinning',
    `  ${report.skinning.skinCount} skins; ${report.skinning.uniqueReferencedJointNodeCount} unique joint nodes; inverse-bind payload ${byteHuman(report.skinning.inverseBindMatrixLogicalPayloadBytes)}`,
    `  Skinned mesh nodes: ${report.skinning.skinnedMeshNodes.length}`,
  )
  for (const skin of report.skinning.skins) {
    lines.push(`  ${skin.name}: ${skin.jointCount} joints; inverse bind matrices ${skin.hasInverseBindMatrices ? `present (${byteHuman(skin.inverseBindMatrixPayloadBytes)})` : 'absent'}`)
  }
  lines.push(
    '',
    'Images',
    `  Embedded encoded storage: ${byteHuman(report.images.embeddedImageBufferViewStorageBytes)} unique buffer views`,
    `  Unique embedded images: ${report.images.uniqueEmbeddedImageCount}; theoretical RGBA8 ${byteHuman(report.images.uniqueEstimatedRgba8Bytes)} base / ${byteHuman(report.images.uniqueEstimatedRgba8MipBytes)} full mip chain`,
  )
  for (const image of report.images.images) {
    const dimensions = image.width === null ? 'dimensions unavailable' : `${image.width}×${image.height}`
    lines.push(`  ${image.name}: ${image.mimeType ?? 'unknown MIME'}; ${image.encodedBytes ?? 'unavailable'} encoded bytes; ${dimensions}; ${byteHuman(image.estimatedRgba8Bytes)} theoretical RGBA8 base / ${byteHuman(image.estimatedRgba8MipBytes)} with mips; ${image.status}`)
  }
  lines.push(
    '',
    'Resource summary (overlapping categories; do not add as a total)',
    `  File ${byteHuman(report.resourceSummary.totalGlbFileBytes)}; geometry ${byteHuman(report.resourceSummary.baseGeometryLogicalPayloadBytes)} logical; morphs ${byteHuman(report.resourceSummary.morphTargetLogicalPayloadBytes)} logical; inverse binds ${byteHuman(report.resourceSummary.inverseBindMatrixLogicalPayloadBytes)} logical`,
    `  Embedded images ${byteHuman(report.resourceSummary.encodedEmbeddedImageStorageBytes)} encoded buffer-view storage / ${byteHuman(report.resourceSummary.uniqueEmbeddedImageEncodedBytes)} unique encoded bytes; unique-image estimates ${byteHuman(report.resourceSummary.estimatedUniqueImageRgba8Bytes)} RGBA8 base / ${byteHuman(report.resourceSummary.estimatedUniqueImageRgba8MipBytes)} with mips`,
    '',
    'Image memory values are theoretical RGBA8 estimates, not runtime or GPU measurements.',
  )
  if (report.resourceSummary.largestMeshesByGeometryPayload.length) {
    lines.push('', 'Largest meshes by logical geometry payload')
    lines.push(...report.resourceSummary.largestMeshesByGeometryPayload.map((mesh) =>
      `  ${mesh.name}: ${byteHuman(mesh.geometryAccessorPayloadBytes)}`))
  }
  if (report.resourceSummary.largestImagesByEstimatedDecodedMemory.length) {
    lines.push('', 'Largest images by theoretical decoded memory')
    lines.push(...report.resourceSummary.largestImagesByEstimatedDecodedMemory.map((image) =>
      `  ${image.name} (${image.width ?? '?'}×${image.height ?? '?'}): ${byteHuman(image.estimatedRgba8Bytes)}`))
  }
  if (report.warnings.length) {
    lines.push('', 'Warnings')
    lines.push(...report.warnings.map((warning) => `  - ${warning}`))
  }
  return `${lines.join('\n')}\n`
}

function usage() {
  return 'Usage: node tools/glb-stats.mjs <file.glb> [--json]'
}

async function main(args) {
  let json = false
  const paths = []
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--json') json = true
    else if (args[index] === '--') paths.push(...args.slice(index + 1))
    else if (args[index].startsWith('-')) {
      if (args[index] === '--help') {
        process.stdout.write(`${usage()}\n`)
        return 0
      }
      process.stderr.write(`Unknown option: ${args[index]}\n${usage()}\n`)
      return 2
    } else paths.push(args[index])
  }
  if (paths.length !== 1) {
    process.stderr.write(`${usage()}\n`)
    return 2
  }
  try {
    const report = analyzeGlb(await readFile(paths[0]))
    process.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : renderReport(report))
    return 0
  } catch (error) {
    process.stderr.write(`glb-stats: ${error.message}\n`)
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2))
}
