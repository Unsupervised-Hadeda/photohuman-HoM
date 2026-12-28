#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const GLB_MAGIC = 0x46546c67
const JSON_CHUNK = 0x4e4f534a
const BIN_CHUNK = 0x004e4942
const FLOAT32_BYTES = 4
const VEC3_COMPONENTS = 3
const FLOAT32_MAX = 3.4028234663852886e38
const MAX_DECODE_BYTES = 64 * 1024 * 1024
const MAX_OVERLAP_EXAMPLES = 32
const MAX_OVERLAP_BUFFER_GROUPS = 32
const NON_ZERO_EPSILON = 1e-8
const SUSPICIOUS_DISPLACEMENT_RATIO = 0.25
const SUSPICIOUS_BOUNDS_EXPANSION_RATIO = 1.5
const SPARSE_INDEX_TYPES = new Map([[5121, 1], [5123, 2], [5125, 4]])

class AuditFault extends Error {
  constructor(severity, code, message) {
    super(message)
    this.severity = severity
    this.code = code
  }
}

function fault(severity, code, message) {
  throw new AuditFault(severity, code, message)
}

function arrayField(document, key) {
  const value = document[key]
  if (value === undefined) return []
  if (!Array.isArray(value)) fault('ERROR', 'invalid-metadata', `"${key}" must be an array`)
  return value
}

function safeInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    fault('ERROR', 'invalid-metadata', `${label} must be a non-negative safe integer`)
  }
  return value
}

function parseGlb(input) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input)
  if (bytes.length < 12) fault('ERROR', 'invalid-container', 'GLB header is truncated')
  if (bytes.readUInt32LE(0) !== GLB_MAGIC) fault('ERROR', 'invalid-container', 'GLB magic number is invalid')
  const version = bytes.readUInt32LE(4)
  if (version !== 2) fault('UNSUPPORTED', 'unsupported-version', `GLB version ${version} is not supported; version 2 is required`)
  if (bytes.readUInt32LE(8) !== bytes.length) {
    fault('ERROR', 'invalid-container', `GLB declared length ${bytes.readUInt32LE(8)} does not match ${bytes.length} input bytes`)
  }

  let cursor = 12
  let jsonBytes = null
  let binary = null
  while (cursor < bytes.length) {
    if (bytes.length - cursor < 8) fault('ERROR', 'invalid-container', 'GLB chunk header is truncated')
    const chunkLength = bytes.readUInt32LE(cursor)
    const chunkType = bytes.readUInt32LE(cursor + 4)
    cursor += 8
    if (chunkLength % 4 !== 0 || chunkLength > bytes.length - cursor) {
      fault('ERROR', 'invalid-container', 'GLB chunk length is unaligned or exceeds the file')
    }
    if (chunkType === JSON_CHUNK) {
      if (jsonBytes !== null || cursor !== 20) {
        fault('ERROR', 'invalid-container', 'GLB must contain one JSON chunk, first')
      }
      jsonBytes = bytes.subarray(cursor, cursor + chunkLength)
    } else if (chunkType === BIN_CHUNK) {
      if (jsonBytes === null || binary !== null) {
        fault('ERROR', 'invalid-container', 'GLB BIN chunk is duplicated or appears before JSON')
      }
      binary = bytes.subarray(cursor, cursor + chunkLength)
    }
    cursor += chunkLength
  }
  if (jsonBytes === null) fault('ERROR', 'invalid-container', 'GLB JSON chunk is missing')

  let document
  try {
    document = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(jsonBytes))
  } catch (error) {
    fault('ERROR', 'invalid-json', `GLB JSON chunk could not be parsed (${error.message})`)
  }
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    fault('ERROR', 'invalid-json', 'GLB JSON chunk must contain an object')
  }
  if (document.asset?.version !== '2.0') {
    fault('ERROR', 'invalid-metadata', 'glTF asset.version must be "2.0"')
  }
  return { bytes, binary, document }
}

function hashFloat32(values) {
  const hash = createHash('sha256')
  const chunk = Buffer.allocUnsafe(64 * 1024)
  let used = 0
  for (const rawValue of values) {
    const value = rawValue === 0 ? 0 : rawValue
    chunk.writeFloatLE(value, used)
    used += FLOAT32_BYTES
    if (used === chunk.length) {
      hash.update(chunk)
      used = 0
    }
  }
  if (used) hash.update(chunk.subarray(0, used))
  return hash.digest('hex')
}

function hashIdentity(target, payloadFingerprint) {
  const identity = {
    meshIndex: target.meshIndex,
    primitiveIndex: target.primitiveIndex,
    targetIndex: target.targetIndex,
    targetName: target.name,
    semantic: target.semantic,
    vertexCount: target.vertexCount,
    components: VEC3_COMPONENTS,
    payloadFingerprint,
  }
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex')
}

function getBufferView(document, binary, bufferInfo, viewIndex, label) {
  const views = arrayField(document, 'bufferViews')
  if (!Number.isInteger(viewIndex) || viewIndex < 0 || viewIndex >= views.length) {
    fault('ERROR', 'invalid-buffer-view', `${label} references missing bufferView ${viewIndex}`)
  }
  const view = views[viewIndex]
  if (!view || typeof view !== 'object' || Array.isArray(view)) {
    fault('ERROR', 'invalid-buffer-view', `bufferViews[${viewIndex}] must be an object`)
  }
  if (view.extensions?.EXT_meshopt_compression) {
    fault('UNSUPPORTED', 'meshopt-compression', `${label} uses bufferView ${viewIndex} with EXT_meshopt_compression; decoding is unsupported`)
  }
  const bufferIndex = view.buffer ?? 0
  if (!Number.isInteger(bufferIndex) || bufferIndex < 0 || bufferIndex >= bufferInfo.length) {
    fault('ERROR', 'invalid-buffer-reference', `bufferViews[${viewIndex}] references missing buffer ${bufferIndex}`)
  }
  const byteOffset = safeInteger(view.byteOffset ?? 0, `bufferViews[${viewIndex}].byteOffset`)
  const byteLength = safeInteger(view.byteLength, `bufferViews[${viewIndex}].byteLength`)
  if (!Number.isSafeInteger(byteOffset + byteLength)) {
    fault('ERROR', 'invalid-buffer-view', `bufferViews[${viewIndex}] byte range exceeds safe integer precision`)
  }
  const info = bufferInfo[bufferIndex]
  if (info.byteLength === null || byteOffset + byteLength > info.byteLength) {
    fault('ERROR', 'invalid-buffer-view', `bufferViews[${viewIndex}] exceeds buffers[${bufferIndex}].byteLength`)
  }
  if (!info.embedded || !binary || bufferIndex !== 0) {
    fault('UNSUPPORTED', 'unavailable-buffer', `${label} references buffer ${bufferIndex}, which is not embedded GLB BIN data; external data is not fetched`)
  }
  if (byteOffset + byteLength > binary.length) {
    fault('ERROR', 'invalid-buffer-view', `bufferViews[${viewIndex}] exceeds the GLB BIN chunk`)
  }
  const result = {
    index: viewIndex,
    bufferIndex,
    byteOffset,
    byteLength,
    byteStride: view.byteStride ?? null,
    bytes: binary.subarray(byteOffset, byteOffset + byteLength),
  }
  return result
}

function setupBufferInfo(document, binary) {
  const buffers = arrayField(document, 'buffers')
  return buffers.map((buffer, index) => {
    if (!buffer || typeof buffer !== 'object' || Array.isArray(buffer)) {
      fault('ERROR', 'invalid-metadata', `buffers[${index}] must be an object`)
    }
    const byteLength = buffer.byteLength === undefined
      ? null
      : safeInteger(buffer.byteLength, `buffers[${index}].byteLength`)
    if (index === 0 && binary && byteLength !== null && byteLength > binary.length) {
      fault('ERROR', 'invalid-buffer', `buffers[0].byteLength ${byteLength} exceeds GLB BIN length ${binary.length}`)
    }
    return {
      byteLength,
      embedded: index === 0 && buffer.uri === undefined && binary !== null,
      external: buffer.uri !== undefined,
    }
  })
}

function validateAccessorMetadata(document, binary, bufferInfo, accessorIndex, label) {
  const accessors = arrayField(document, 'accessors')
  if (!Number.isInteger(accessorIndex) || accessorIndex < 0 || accessorIndex >= accessors.length) {
    fault('ERROR', 'invalid-accessor-reference', `${label} references missing accessor ${accessorIndex}`)
  }
  const accessor = accessors[accessorIndex]
  if (!accessor || typeof accessor !== 'object' || Array.isArray(accessor)) {
    fault('ERROR', 'invalid-accessor', `accessors[${accessorIndex}] must be an object`)
  }
  if (accessor.componentType !== 5126 || accessor.type !== 'VEC3') {
    fault('ERROR', 'invalid-morph-accessor', `${label} accessor ${accessorIndex} must be FLOAT VEC3 (componentType 5126, type VEC3); found ${accessor.componentType} ${accessor.type}`)
  }
  if (accessor.normalized === true) {
    fault('ERROR', 'invalid-morph-accessor', `${label} accessor ${accessorIndex} is FLOAT but declares normalized:true`)
  }
  const count = safeInteger(accessor.count, `accessors[${accessorIndex}].count`)
  if (count === 0) fault('ERROR', 'invalid-accessor', `accessors[${accessorIndex}].count must be greater than zero`)
  const valueCount = count * VEC3_COMPONENTS
  const byteLength = valueCount * FLOAT32_BYTES
  if (!Number.isSafeInteger(valueCount) || !Number.isSafeInteger(byteLength)) {
    fault('ERROR', 'unsafe-allocation', `accessors[${accessorIndex}] element count exceeds safe integer precision`)
  }
  if (byteLength > MAX_DECODE_BYTES) {
    fault('UNSUPPORTED', 'memory-limit', `accessors[${accessorIndex}] needs ${byteLength} decoded bytes, above the ${MAX_DECODE_BYTES}-byte per-accessor audit limit`)
  }

  const byteOffset = safeInteger(accessor.byteOffset ?? 0, `accessors[${accessorIndex}].byteOffset`)
  const ranges = []
  let baseView = null
  let stride = VEC3_COMPONENTS * FLOAT32_BYTES
  if (accessor.bufferView !== undefined) {
    baseView = getBufferView(document, binary, bufferInfo, accessor.bufferView, `accessors[${accessorIndex}]`, ranges)
    stride = baseView.byteStride ?? stride
    if (baseView.byteStride !== null
      && (!Number.isInteger(stride) || stride < 4 || stride > 252 || stride % 4 !== 0 || stride < 12)) {
      fault('ERROR', 'invalid-byte-stride', `bufferViews[${baseView.index}].byteStride ${stride} is not a valid FLOAT VEC3 stride`)
    }
    if (byteOffset % FLOAT32_BYTES !== 0 || baseView.byteOffset % FLOAT32_BYTES !== 0) {
      fault('ERROR', 'misaligned-accessor', `accessors[${accessorIndex}] FLOAT data is not 4-byte aligned`)
    }
    const end = count === 0 ? byteOffset : byteOffset + (count - 1) * stride + 12
    if (!Number.isSafeInteger(end) || end > baseView.byteLength) {
      fault('ERROR', 'accessor-out-of-bounds', `accessors[${accessorIndex}] byte range exceeds bufferViews[${baseView.index}]`)
    }
    ranges.push({
      accessorIndex,
      role: 'base',
      bufferIndex: baseView.bufferIndex,
      bufferViewIndex: baseView.index,
      start: byteOffset,
      end,
      absoluteStart: baseView.byteOffset + byteOffset,
      absoluteEnd: baseView.byteOffset + end,
      exact: stride === 12,
    })
  }

  let sparse = null
  if (accessor.sparse !== undefined) {
    if (!accessor.sparse || typeof accessor.sparse !== 'object' || Array.isArray(accessor.sparse)) {
      fault('ERROR', 'invalid-sparse-metadata', `accessors[${accessorIndex}].sparse must be an object`)
    }
    const sparseCount = safeInteger(accessor.sparse.count, `accessors[${accessorIndex}].sparse.count`)
    if (sparseCount === 0 || sparseCount > count) {
      fault('ERROR', 'invalid-sparse-count', `accessors[${accessorIndex}].sparse.count must be in the range 1..${count}`)
    }
    const indices = accessor.sparse.indices
    const values = accessor.sparse.values
    if (!indices || typeof indices !== 'object' || Array.isArray(indices)
      || !values || typeof values !== 'object' || Array.isArray(values)) {
      fault('ERROR', 'invalid-sparse-metadata', `accessors[${accessorIndex}] sparse indices and values must be objects`)
    }
    const indexBytes = SPARSE_INDEX_TYPES.get(indices.componentType)
    if (!indexBytes) {
      fault('ERROR', 'invalid-sparse-index-type', `accessors[${accessorIndex}] sparse indices componentType must be UNSIGNED_BYTE, UNSIGNED_SHORT or UNSIGNED_INT`)
    }
    const indicesView = getBufferView(
      document, binary, bufferInfo, indices.bufferView, `accessors[${accessorIndex}].sparse.indices`, ranges,
    )
    const valuesView = getBufferView(
      document, binary, bufferInfo, values.bufferView, `accessors[${accessorIndex}].sparse.values`, ranges,
    )
    if (indicesView.byteStride !== null || valuesView.byteStride !== null) {
      fault('ERROR', 'invalid-sparse-stride', `accessors[${accessorIndex}] sparse index and value bufferViews must not declare byteStride`)
    }
    const indicesOffset = safeInteger(indices.byteOffset ?? 0, `accessors[${accessorIndex}].sparse.indices.byteOffset`)
    const valuesOffset = safeInteger(values.byteOffset ?? 0, `accessors[${accessorIndex}].sparse.values.byteOffset`)
    if (
      (indicesView.byteOffset + indicesOffset) % indexBytes !== 0
      || (valuesView.byteOffset + valuesOffset) % FLOAT32_BYTES !== 0
    ) {
      fault('ERROR', 'misaligned-sparse-data', `accessors[${accessorIndex}] sparse data offsets are misaligned`)
    }
    const indicesEnd = indicesOffset + sparseCount * indexBytes
    const valuesEnd = valuesOffset + sparseCount * 12
    if (!Number.isSafeInteger(indicesEnd) || indicesEnd > indicesView.byteLength) {
      fault('ERROR', 'sparse-indices-out-of-bounds', `accessors[${accessorIndex}] sparse indices exceed bufferViews[${indicesView.index}]`)
    }
    if (!Number.isSafeInteger(valuesEnd) || valuesEnd > valuesView.byteLength) {
      fault('ERROR', 'sparse-values-out-of-bounds', `accessors[${accessorIndex}] sparse values exceed bufferViews[${valuesView.index}]`)
    }
    ranges.push(
      {
        accessorIndex,
        role: 'sparse-indices',
        bufferIndex: indicesView.bufferIndex,
        bufferViewIndex: indicesView.index,
        start: indicesOffset,
        end: indicesEnd,
        absoluteStart: indicesView.byteOffset + indicesOffset,
        absoluteEnd: indicesView.byteOffset + indicesEnd,
        exact: true,
      },
      {
        accessorIndex,
        role: 'sparse-values',
        bufferIndex: valuesView.bufferIndex,
        bufferViewIndex: valuesView.index,
        start: valuesOffset,
        end: valuesEnd,
        absoluteStart: valuesView.byteOffset + valuesOffset,
        absoluteEnd: valuesView.byteOffset + valuesEnd,
        exact: true,
      },
    )
    sparse = {
      count: sparseCount,
      indexComponentType: indices.componentType,
      indexBytes,
      indicesView,
      valuesView,
      indicesOffset,
      valuesOffset,
    }
  }
  if (baseView === null && byteOffset !== 0) {
    fault('ERROR', 'invalid-accessor-offset', `accessors[${accessorIndex}] has a byteOffset but no bufferView`)
  }
  return {
    accessorIndex,
    accessor,
    count,
    valueCount,
    byteLength,
    byteOffset,
    stride,
    baseView,
    sparse,
    ranges,
    storage: sparse
      ? (baseView ? 'sparse-explicit' : 'sparse-implicit')
      : (baseView ? 'dense' : 'implicit-zero'),
  }
}

function decodeAccessor(layout) {
  const values = new Float32Array(layout.valueCount)
  if (layout.baseView) {
    const view = new DataView(
      layout.baseView.bytes.buffer,
      layout.baseView.bytes.byteOffset,
      layout.baseView.bytes.byteLength,
    )
    for (let vertex = 0; vertex < layout.count; vertex++) {
      const elementOffset = layout.byteOffset + vertex * layout.stride
      for (let component = 0; component < VEC3_COMPONENTS; component++) {
        values[vertex * VEC3_COMPONENTS + component] = view.getFloat32(elementOffset + component * 4, true)
      }
    }
  }
  layout.explicitBaseIsZero = layout.baseView !== null && values.every((value) => value === 0)
  if (layout.sparse) {
    const sparse = layout.sparse
    const indices = new DataView(sparse.indicesView.bytes.buffer, sparse.indicesView.bytes.byteOffset, sparse.indicesView.bytes.byteLength)
    const sparseValues = new DataView(sparse.valuesView.bytes.buffer, sparse.valuesView.bytes.byteOffset, sparse.valuesView.bytes.byteLength)
    let previous = -1
    for (let item = 0; item < sparse.count; item++) {
      const indexOffset = sparse.indicesOffset + item * sparse.indexBytes
      const vertex = sparse.indexComponentType === 5121
        ? indices.getUint8(indexOffset)
        : sparse.indexComponentType === 5123
          ? indices.getUint16(indexOffset, true)
          : indices.getUint32(indexOffset, true)
      if (vertex >= layout.count) {
        fault('ERROR', 'sparse-index-out-of-range', `accessors[${layout.accessorIndex}] sparse index ${vertex} is outside vertex range 0..${layout.count - 1}`)
      }
      if (vertex <= previous) {
        fault('ERROR', 'sparse-index-order', `accessors[${layout.accessorIndex}] sparse indices must be strictly increasing; found ${vertex} after ${previous}`)
      }
      previous = vertex
      for (let component = 0; component < VEC3_COMPONENTS; component++) {
        const sourceOffset = sparse.valuesOffset + (item * VEC3_COMPONENTS + component) * 4
        values[vertex * VEC3_COMPONENTS + component] = sparseValues.getFloat32(sourceOffset, true)
      }
    }
  }
  return values
}

function vectorBounds(values) {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (let index = 0; index < values.length; index += 3) {
    for (let component = 0; component < 3; component++) {
      const value = values[index + component]
      min[component] = Math.min(min[component], value)
      max[component] = Math.max(max[component], value)
    }
  }
  if (values.length === 0) return { min: null, max: null, diagonal: null }
  const diagonal = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2])
  return { min, max, diagonal }
}

function analyzeDelta(values) {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  let nonFiniteComponents = 0
  let affectedVertices = 0
  let maxDisplacement = 0
  let largestDisplacementVertexIndex = null
  let displacementSum = 0
  let squaredDisplacementSum = 0
  let maxAbsComponentDelta = 0
  const vertexCount = values.length / 3
  let finiteVertexCount = 0
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    let affected = false
    let finite = true
    let x = 0
    let y = 0
    let z = 0
    for (let component = 0; component < 3; component++) {
      const value = values[vertex * 3 + component]
      if (!Number.isFinite(value)) {
        nonFiniteComponents++
        finite = false
        continue
      }
      min[component] = Math.min(min[component], value)
      max[component] = Math.max(max[component], value)
      maxAbsComponentDelta = Math.max(maxAbsComponentDelta, Math.abs(value))
      if (Math.abs(value) > NON_ZERO_EPSILON) affected = true
      if (component === 0) x = value
      else if (component === 1) y = value
      else z = value
    }
    if (affected) affectedVertices++
    if (finite) {
      finiteVertexCount++
      const magnitude = Math.hypot(x, y, z)
      displacementSum += magnitude
      squaredDisplacementSum += magnitude * magnitude
      if (magnitude > maxDisplacement) {
        maxDisplacement = magnitude
        largestDisplacementVertexIndex = vertex
      }
    }
  }
  const validMetrics = nonFiniteComponents === 0
  return {
    componentMin: validMetrics ? min : min.map((value) => Number.isFinite(value) ? value : null),
    componentMax: validMetrics ? max : max.map((value) => Number.isFinite(value) ? value : null),
    maxDisplacement: finiteVertexCount === vertexCount ? maxDisplacement : null,
    meanDisplacement: finiteVertexCount > 0 ? displacementSum / finiteVertexCount : null,
    rmsDisplacement: finiteVertexCount > 0 ? Math.sqrt(squaredDisplacementSum / finiteVertexCount) : null,
    affectedVertexCount: affectedVertices,
    affectedVertexPercentage: vertexCount === 0 ? 0 : affectedVertices * 100 / vertexCount,
    zeroDeltaVertexCount: vertexCount - affectedVertices,
    largestDisplacementVertexIndex,
    maxAbsComponentDelta,
    nonFiniteComponentCount: nonFiniteComponents,
  }
}

function evaluateDeformation(base, delta, baseBox, meshIndex, primitiveIndex, targetIndex, name, warnings) {
  if (!base || baseBox.diagonal === null || base.some((value) => !Number.isFinite(value))) return null
  const results = []
  for (const weight of [0, 0.5, 1]) {
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]
    let maxDisplacement = 0
    let nonFiniteCoordinates = 0
    for (let index = 0; index < base.length; index += 3) {
      let displacementSquared = 0
      for (let component = 0; component < 3; component++) {
        const original = base[index + component]
        const change = delta[index + component]
        const coordinate = original + weight * change
        if (!Number.isFinite(change) || !Number.isFinite(coordinate) || Math.abs(coordinate) > FLOAT32_MAX) {
          nonFiniteCoordinates++
          continue
        }
        min[component] = Math.min(min[component], coordinate)
        max[component] = Math.max(max[component], coordinate)
        displacementSquared += (weight * change) ** 2
      }
      maxDisplacement = Math.max(maxDisplacement, Math.sqrt(displacementSquared))
    }
    const bounds = nonFiniteCoordinates === 0
      ? vectorBoundsFromMinMax(min, max)
      : { min: null, max: null, diagonal: null }
    const expansionRatio = baseBox.diagonal > 0 && bounds.diagonal !== null
      ? bounds.diagonal / baseBox.diagonal
      : null
    const displacementRatio = baseBox.diagonal > 0
      ? maxDisplacement / baseBox.diagonal
      : null
    results.push({
      weight,
      bounds,
      maxDisplacement,
      displacementRatio,
      expansionRatio,
      nonFiniteCoordinateCount: nonFiniteCoordinates,
    })
    if (nonFiniteCoordinates > 0) {
      warnings.push({
        severity: 'ERROR',
        code: 'deformation-overflow',
        meshIndex,
        primitiveIndex,
        targetIndex,
        message: `Mesh ${meshIndex}, primitive ${primitiveIndex}, target ${targetIndex} (${name ?? 'unnamed'}) produces ${nonFiniteCoordinates} non-finite or FLOAT-overflow coordinates at weight ${weight}`,
      })
    } else if (
      (displacementRatio !== null && displacementRatio > SUSPICIOUS_DISPLACEMENT_RATIO)
      || (expansionRatio !== null && expansionRatio > SUSPICIOUS_BOUNDS_EXPANSION_RATIO)
    ) {
      warnings.push({
        severity: 'WARNING',
        code: 'large-deformation-heuristic',
        meshIndex,
        primitiveIndex,
        targetIndex,
        message: `Mesh ${meshIndex}, primitive ${primitiveIndex}, target ${targetIndex} (${name ?? 'unnamed'}) has suspicious expansion at weight ${weight} (maximum displacement ${formatNumber(displacementRatio)}× base diagonal; bounds ${formatNumber(expansionRatio)}×); this is a review heuristic, not evidence of corruption`,
      })
    }
  }
  return { baseBounds: baseBox, weights: results }
}

function vectorBoundsFromMinMax(min, max) {
  if (min.some((value) => !Number.isFinite(value)) || max.some((value) => !Number.isFinite(value))) {
    return { min: null, max: null, diagonal: null }
  }
  return {
    min,
    max,
    diagonal: Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]),
  }
}

function formatNumber(value) {
  return value === null || !Number.isFinite(value) ? 'unavailable' : value.toPrecision(4)
}

function diagnostic(severity, code, message, context = {}) {
  return { severity, code, ...context, message }
}

function auditParsed(parsed, filePath = null) {
  const { document, binary } = parsed
  const diagnostics = []
  const meshes = arrayField(document, 'meshes')
  const nodes = arrayField(document, 'nodes')
  const accessors = arrayField(document, 'accessors')
  const bufferInfo = setupBufferInfo(document, binary)
  const targetUses = []
  const meshReports = []
  let morphTargetAttributeCount = 0

  for (const [meshIndex, mesh] of meshes.entries()) {
    if (!mesh || typeof mesh !== 'object' || Array.isArray(mesh)) {
      diagnostics.push(diagnostic('ERROR', 'invalid-mesh', `meshes[${meshIndex}] must be an object`, { meshIndex }))
      meshReports.push({ meshIndex, name: null, primitiveCount: 0, targetCount: 0, primitives: [] })
      continue
    }
    const name = typeof mesh.name === 'string' ? mesh.name : null
    if (!Array.isArray(mesh.primitives)) {
      diagnostics.push(diagnostic('ERROR', 'invalid-primitives', `Mesh ${meshIndex} primitives must be an array`, { meshIndex }))
      meshReports.push({ meshIndex, name, primitiveCount: 0, targetCount: 0, primitives: [] })
      continue
    }
    const targetNames = Array.isArray(mesh.extras?.targetNames) ? mesh.extras.targetNames : []
    const primitiveTargetCounts = []
    const primitiveReports = []

    for (const [primitiveIndex, primitive] of mesh.primitives.entries()) {
      const context = { meshIndex, primitiveIndex }
      if (!primitive || typeof primitive !== 'object' || Array.isArray(primitive)) {
        diagnostics.push(diagnostic('ERROR', 'invalid-primitive', `Mesh ${meshIndex}, primitive ${primitiveIndex} must be an object`, context))
        primitiveReports.push({
          primitiveIndex,
          vertexCount: null,
          basePositionFingerprint: null,
          baseAttributeSemantics: [],
          indexed: false,
          mode: 4,
          targets: [],
        })
        primitiveTargetCounts.push(0)
        continue
      }
      const targets = primitive.targets ?? []
      if (!Array.isArray(targets)) {
        diagnostics.push(diagnostic('ERROR', 'invalid-targets', `Mesh ${meshIndex}, primitive ${primitiveIndex} targets must be an array`, context))
        primitiveReports.push({
          primitiveIndex,
          vertexCount: null,
          basePositionFingerprint: null,
          baseAttributeSemantics: [],
          indexed: false,
          mode: 4,
          targets: [],
        })
        primitiveTargetCounts.push(0)
        continue
      }
      primitiveTargetCounts.push(targets.length)
      const attrs = primitive.attributes
      let baseValues = null
      let vertexCount = null
      let basePositionFingerprint = null
      let baseBounds = null
      const basePositionAccessor = attrs && Number.isInteger(attrs.POSITION) ? attrs.POSITION : null

      if (targets.length && primitive.extensions?.KHR_draco_mesh_compression) {
        diagnostics.push(diagnostic(
          'UNSUPPORTED',
          'draco-compression',
          `Mesh ${meshIndex}, primitive ${primitiveIndex} uses KHR_draco_mesh_compression; morph measurements cannot be completed`,
          context,
        ))
      }
      if (targets.length && (!attrs || typeof attrs !== 'object' || Array.isArray(attrs))) {
        diagnostics.push(diagnostic('ERROR', 'missing-attributes', `Mesh ${meshIndex}, primitive ${primitiveIndex} with morph targets has no attributes object`, context))
      } else if (targets.length && basePositionAccessor === null) {
        diagnostics.push(diagnostic('ERROR', 'missing-base-position', `Mesh ${meshIndex}, primitive ${primitiveIndex} has morph targets but no valid base POSITION accessor reference`, context))
      } else if (targets.length) {
        try {
          const layout = validateAccessorMetadata(
            document, binary, bufferInfo, basePositionAccessor, `mesh ${meshIndex} primitive ${primitiveIndex} base POSITION`,
          )
          vertexCount = layout.count
          baseValues = decodeAccessor(layout)
          const nonFinite = baseValues.filter((value) => !Number.isFinite(value)).length
          if (nonFinite) {
            diagnostics.push(diagnostic(
              'ERROR',
              'non-finite-base-position',
              `Mesh ${meshIndex}, primitive ${primitiveIndex}, accessor ${basePositionAccessor} has ${nonFinite} non-finite base POSITION components`,
              { ...context, accessorIndex: basePositionAccessor },
            ))
          } else {
            basePositionFingerprint = hashFloat32(baseValues)
            baseBounds = vectorBounds(baseValues)
          }
        } catch (error) {
          diagnostics.push(diagnostic(
            error.severity ?? 'ERROR',
            error.code ?? 'base-position-decode',
            `Mesh ${meshIndex}, primitive ${primitiveIndex}, base POSITION accessor ${basePositionAccessor}: ${error.message}`,
            { ...context, accessorIndex: basePositionAccessor },
          ))
        }
      }

      const targetReports = []
      for (const [targetIndex, target] of targets.entries()) {
        const targetName = typeof targetNames[targetIndex] === 'string' && targetNames[targetIndex].length > 0
          ? targetNames[targetIndex]
          : null
        const targetContext = { ...context, targetIndex }
        if (!target || typeof target !== 'object' || Array.isArray(target)) {
          diagnostics.push(diagnostic('ERROR', 'invalid-target', `Mesh ${meshIndex}, primitive ${primitiveIndex}, target ${targetIndex} must be an object`, targetContext))
          targetReports.push({ targetIndex, name: targetName, attributes: [], status: 'invalid' })
          continue
        }
        if (Object.keys(target).length === 0) {
          diagnostics.push(diagnostic('ERROR', 'empty-morph-target', `Mesh ${meshIndex}, primitive ${primitiveIndex}, target ${targetIndex} has no morph attributes`, targetContext))
        }
        const attributes = []
        for (const [semantic, accessorIndex] of Object.entries(target)) {
          morphTargetAttributeCount++
          if (!['POSITION', 'NORMAL', 'TANGENT'].includes(semantic)) {
            diagnostics.push(diagnostic(
              'UNSUPPORTED',
              'unsupported-morph-semantic',
              `Mesh ${meshIndex}, primitive ${primitiveIndex}, target ${targetIndex} uses unsupported morph semantic ${semantic}`,
              targetContext,
            ))
            attributes.push({ semantic, accessorIndex, status: 'unsupported' })
            continue
          }
          const baseAccessorIndex = attrs?.[semantic]
          if (!Number.isInteger(baseAccessorIndex)) {
            diagnostics.push(diagnostic(
              'ERROR',
              'missing-base-attribute',
              `Mesh ${meshIndex}, primitive ${primitiveIndex}, target ${targetIndex} has ${semantic} deltas but no corresponding base ${semantic} attribute`,
              { ...targetContext, accessorIndex },
            ))
            attributes.push({ semantic, accessorIndex, status: 'invalid' })
            continue
          }
          try {
            if (!Number.isInteger(accessorIndex) || accessorIndex < 0 || accessorIndex >= accessors.length) {
              fault('ERROR', 'invalid-accessor-reference', `references missing accessor ${accessorIndex}`)
            }
            const base = accessors[baseAccessorIndex]
            const expectedType = semantic === 'TANGENT' ? 'VEC4' : 'VEC3'
            if (!base || base.type !== expectedType || base.componentType !== 5126) {
              fault('ERROR', 'invalid-base-attribute', `base ${semantic} accessor ${baseAccessorIndex} must be FLOAT ${expectedType}`)
            }
            const baseCount = safeInteger(base.count, `accessors[${baseAccessorIndex}].count`)
            if (vertexCount !== null && baseCount !== vertexCount) {
              fault('ERROR', 'base-attribute-count-mismatch', `base ${semantic} accessor ${baseAccessorIndex} count does not match base POSITION vertex count ${vertexCount}`)
            }
            const layout = validateAccessorMetadata(
              document, binary, bufferInfo, accessorIndex,
              `mesh ${meshIndex} primitive ${primitiveIndex} target ${targetIndex} ${semantic}`,
            )
            if (layout.count !== baseCount) {
              fault('ERROR', 'target-count-mismatch', `target ${targetIndex} ${semantic} accessor ${accessorIndex} count ${layout.count} does not match base ${semantic} accessor ${baseAccessorIndex} count ${baseCount}`)
            }
            if (vertexCount !== null && layout.count !== vertexCount) {
              fault('ERROR', 'target-count-mismatch', `target ${targetIndex} ${semantic} accessor ${accessorIndex} count ${layout.count} does not match base vertex count ${vertexCount}`)
            }
            const values = decodeAccessor(layout)
            const metrics = analyzeDelta(values)
            const finite = metrics.nonFiniteComponentCount === 0
            const identityBase = {
              meshIndex,
              primitiveIndex,
              targetIndex,
              name: targetName,
              semantic,
              vertexCount: layout.count,
            }
            const payloadFingerprint = finite ? hashFloat32(values) : null
            const deformation = semantic === 'POSITION' && baseValues && baseBounds
              ? evaluateDeformation(baseValues, values, baseBounds, meshIndex, primitiveIndex, targetIndex, targetName, diagnostics)
              : null
            if (!finite) {
              diagnostics.push(diagnostic(
                'ERROR',
                'non-finite-morph-delta',
                `Mesh ${meshIndex}, primitive ${primitiveIndex}, target ${targetIndex} (${targetName ?? 'unnamed'}) ${semantic} accessor ${accessorIndex} has ${metrics.nonFiniteComponentCount} non-finite delta components; no fingerprint was generated`,
                { ...targetContext, semantic, accessorIndex },
              ))
            }
            if (semantic === 'POSITION' && finite && baseBounds?.diagonal > 0) {
              metrics.displacementRatio = metrics.maxDisplacement / baseBounds.diagonal
              if (metrics.displacementRatio > SUSPICIOUS_DISPLACEMENT_RATIO) {
                diagnostics.push(diagnostic(
                  'WARNING',
                  'large-displacement-heuristic',
                  `Mesh ${meshIndex}, primitive ${primitiveIndex}, target ${targetIndex} (${targetName ?? 'unnamed'}) maximum POSITION displacement is ${formatNumber(metrics.displacementRatio)}× the base bounds diagonal; review only, not a corruption verdict`,
                  targetContext,
                ))
              }
            } else if (semantic === 'POSITION') {
              metrics.displacementRatio = null
            }
            const report = {
              ...identityBase,
              accessorIndex,
              accessorType: 'VEC3',
              componentType: 5126,
              count: layout.count,
              storage: layout.storage,
              sparseOverrideCount: layout.sparse?.count ?? 0,
              baseBufferViewIndex: layout.baseView?.index ?? null,
              sparseIndicesBufferViewIndex: layout.sparse?.indicesView.index ?? null,
              sparseValuesBufferViewIndex: layout.sparse?.valuesView.index ?? null,
              explicitBaseIsZero: layout.storage === 'sparse-explicit' && layout.explicitBaseIsZero,
              metrics,
              deformation,
              payloadFingerprint,
              identityFingerprint: payloadFingerprint === null ? null : hashIdentity(identityBase, payloadFingerprint),
              status: !finite
                ? 'invalid'
                : semantic === 'POSITION' && basePositionFingerprint === null
                  ? 'partially-audited'
                  : 'audited',
            }
            attributes.push(report)
            targetUses.push({
              ...report,
              ranges: layout.ranges,
              baseBufferViewBytes: layout.baseView?.bytes ?? null,
            })
          } catch (error) {
            diagnostics.push(diagnostic(
              error.severity ?? 'ERROR',
              error.code ?? 'target-decode',
              `Mesh ${meshIndex}, primitive ${primitiveIndex}, target ${targetIndex} ${semantic} accessor ${accessorIndex}: ${error.message}`,
              { ...targetContext, semantic, accessorIndex },
            ))
            attributes.push({
              meshIndex,
              primitiveIndex,
              targetIndex,
              name: targetName,
              semantic,
              accessorIndex,
              status: error.severity === 'UNSUPPORTED' ? 'unsupported' : 'invalid',
              fingerprint: null,
            })
          }
        }
        targetReports.push({ targetIndex, name: targetName, attributes })
      }
      primitiveReports.push({
        primitiveIndex,
        vertexCount,
        basePositionAccessorIndex: basePositionAccessor,
        basePositionFingerprint,
        baseAttributeSemantics: attrs && typeof attrs === 'object' && !Array.isArray(attrs)
          ? Object.keys(attrs).sort()
          : [],
        indexed: primitive.indices !== undefined,
        mode: primitive.mode ?? 4,
        targetCount: targets.length,
        targets: targetReports,
      })
    }

    if (new Set(primitiveTargetCounts).size > 1) {
      diagnostics.push(diagnostic(
        'ERROR',
        'inconsistent-target-counts',
        `Mesh ${meshIndex} has different morph target counts across primitives: ${primitiveTargetCounts.join(', ')}`,
        { meshIndex },
      ))
    }
    const targetCount = primitiveTargetCounts.length ? Math.max(...primitiveTargetCounts) : 0
    if (targetNames.length > targetCount) {
      diagnostics.push(diagnostic(
        'WARNING',
        'extra-target-names',
        `Mesh ${meshIndex} has ${targetNames.length} target names for ${targetCount} target slots`,
        { meshIndex },
      ))
    }
    const nameIndexes = new Map()
    for (let targetIndex = 0; targetIndex < targetCount; targetIndex++) {
      const targetName = targetNames[targetIndex]
      if (typeof targetName !== 'string' || targetName.length === 0) {
        diagnostics.push(diagnostic(
          'INFO',
          'unnamed-target',
          `Mesh ${meshIndex}, target ${targetIndex} has no non-empty target name`,
          { meshIndex, targetIndex },
        ))
      } else {
        if (nameIndexes.has(targetName)) {
          diagnostics.push(diagnostic(
            'WARNING',
            'duplicate-target-name',
            `Mesh ${meshIndex} targets ${nameIndexes.get(targetName)} and ${targetIndex} share the name "${targetName}"; comparison remains index-based`,
            { meshIndex, targetIndex },
          ))
        } else {
          nameIndexes.set(targetName, targetIndex)
        }
      }
    }
    if (Array.isArray(mesh.weights) && mesh.weights.length !== targetCount) {
      diagnostics.push(diagnostic(
        'ERROR',
        'mesh-weight-count-mismatch',
        `Mesh ${meshIndex} has ${mesh.weights.length} default weights for ${targetCount} targets`,
        { meshIndex },
      ))
    }
    if (mesh.weights !== undefined && (!Array.isArray(mesh.weights) || mesh.weights.some((weight) => !Number.isFinite(weight)))) {
      diagnostics.push(diagnostic('ERROR', 'invalid-mesh-weights', `Mesh ${meshIndex} default weights must be finite numbers`, { meshIndex }))
    }
    meshReports.push({
      meshIndex,
      name,
      primitiveCount: mesh.primitives.length,
      targetCount,
      defaultWeights: Array.isArray(mesh.weights) ? [...mesh.weights] : null,
      targetNames: Array.from({ length: targetCount }, (_, index) =>
        typeof targetNames[index] === 'string' && targetNames[index].length > 0 ? targetNames[index] : null),
      primitives: primitiveReports,
    })
  }

  const meshTargetCounts = meshReports.map(({ targetCount }) => targetCount)
  const nodeWeights = []
  for (const [nodeIndex, node] of nodes.entries()) {
    if (!node || typeof node !== 'object' || node.mesh === undefined) continue
    if (!Number.isInteger(node.mesh) || node.mesh < 0 || node.mesh >= meshes.length) {
      diagnostics.push(diagnostic('ERROR', 'invalid-node-mesh', `Node ${nodeIndex} references missing mesh ${node.mesh}`, { nodeIndex }))
      continue
    }
    nodeWeights.push({
      nodeIndex,
      meshIndex: node.mesh,
      meshName: meshReports[node.mesh]?.name ?? null,
      weights: Array.isArray(node.weights) ? [...node.weights] : null,
    })
    if (node.weights !== undefined) {
      const expected = meshTargetCounts[node.mesh]
      if (!Array.isArray(node.weights) || node.weights.length !== expected || node.weights.some((weight) => !Number.isFinite(weight))) {
        diagnostics.push(diagnostic(
          'ERROR',
          'invalid-node-weights',
          `Node ${nodeIndex} weights must contain ${expected} finite values for mesh ${node.mesh}`,
          { nodeIndex, meshIndex: node.mesh },
        ))
      }
    }
  }

  const storage = analyzeStorage(targetUses)
  diagnostics.push(...storage.diagnostics)
  if (!targetUses.length && !diagnostics.some(({ severity }) => severity === 'ERROR' || severity === 'UNSUPPORTED')) {
    diagnostics.push(diagnostic('INFO', 'no-morph-targets', 'The asset contains no decodable morph target attributes'))
  }
  const counts = Object.fromEntries(['ERROR', 'WARNING', 'INFO', 'UNSUPPORTED'].map((severity) => [
    severity,
    diagnostics.filter((item) => item.severity === severity).length,
  ]))
  const incomplete = counts.UNSUPPORTED > 0
  const result = counts.ERROR > 0
    ? 'FAIL'
    : incomplete
      ? 'INCOMPLETE'
      : counts.WARNING > 0
        ? 'PASS WITH WARNINGS'
        : 'PASS'
  return {
    report: {
      file: filePath,
      result,
      summary: {
        meshCount: meshReports.length,
        primitiveCount: meshReports.reduce((sum, mesh) => sum + mesh.primitiveCount, 0),
        morphTargetAttributeCount,
        counts,
      },
      memoryLimitBytesPerAccessor: MAX_DECODE_BYTES,
      zeroDeformationThreshold: NON_ZERO_EPSILON,
      meshes: meshReports,
      nodeWeights,
      storage,
      diagnostics,
    },
    parsed,
  }
}

function compareRangeEnds(left, right) {
  return left.absoluteEnd - right.absoluteEnd
    || left.accessorIndex - right.accessorIndex
    || left.role.localeCompare(right.role)
}

function heapPush(heap, range) {
  let index = heap.length
  heap.push(range)
  while (index > 0) {
    const parentIndex = Math.floor((index - 1) / 2)
    if (compareRangeEnds(heap[parentIndex], range) <= 0) break
    heap[index] = heap[parentIndex]
    index = parentIndex
  }
  heap[index] = range
}

function heapPop(heap) {
  const first = heap[0]
  const last = heap.pop()
  if (heap.length > 0) {
    let index = 0
    while (true) {
      const leftIndex = index * 2 + 1
      const rightIndex = leftIndex + 1
      if (leftIndex >= heap.length) break
      const childIndex = rightIndex < heap.length
        && compareRangeEnds(heap[rightIndex], heap[leftIndex]) < 0
        ? rightIndex
        : leftIndex
      if (compareRangeEnds(last, heap[childIndex]) <= 0) break
      heap[index] = heap[childIndex]
      index = childIndex
    }
    heap[index] = last
  }
  return first
}

function analyzeStorage(targetUses) {
  const diagnostics = []
  const baseGroups = new Map()
  const sparseIndexGroups = new Map()
  const sparseValueGroups = new Map()
  const accessorUses = new Map()
  const intervals = new Map()
  const interleavedRangesNotChecked = new Map()
  const baseBufferViewZeroCache = new Map()
  const keyOfTarget = (target) => `${target.meshIndex}/${target.primitiveIndex}/${target.targetIndex}/${target.semantic}`

  for (const target of targetUses) {
    if (!accessorUses.has(target.accessorIndex)) accessorUses.set(target.accessorIndex, [])
    accessorUses.get(target.accessorIndex).push(target)
    for (const range of target.ranges) {
      if (!range.exact) {
        const key = `${range.accessorIndex}/${range.role}/${range.bufferViewIndex}`
        interleavedRangesNotChecked.set(key, {
          accessorIndex: range.accessorIndex,
          role: range.role,
          bufferViewIndex: range.bufferViewIndex,
          target: keyOfTarget(target),
        })
        continue
      }
      if (!intervals.has(range.bufferIndex)) intervals.set(range.bufferIndex, [])
      intervals.get(range.bufferIndex).push({
        ...range,
        use: keyOfTarget(target),
        storage: target.storage,
      })
    }
    if (target.baseBufferViewIndex !== null) {
      if (!baseGroups.has(target.baseBufferViewIndex)) baseGroups.set(target.baseBufferViewIndex, [])
      baseGroups.get(target.baseBufferViewIndex).push(target)
    }
    if (target.sparseIndicesBufferViewIndex !== null) {
      if (!sparseIndexGroups.has(target.sparseIndicesBufferViewIndex)) sparseIndexGroups.set(target.sparseIndicesBufferViewIndex, [])
      sparseIndexGroups.get(target.sparseIndicesBufferViewIndex).push(target)
    }
    if (target.sparseValuesBufferViewIndex !== null) {
      if (!sparseValueGroups.has(target.sparseValuesBufferViewIndex)) sparseValueGroups.set(target.sparseValuesBufferViewIndex, [])
      sparseValueGroups.get(target.sparseValuesBufferViewIndex).push(target)
    }
  }

  const sharedBaseBufferViews = []
  for (const [bufferViewIndex, targets] of baseGroups) {
    const distinctAccessors = [...new Set(targets.map(({ accessorIndex }) => accessorIndex))]
    if (targets.length < 2) continue
    const sparseTargets = targets.filter(({ storage }) => storage === 'sparse-explicit')
    const sparseExplicitAccessorIndices = [...new Set(sparseTargets.map(({ accessorIndex }) => accessorIndex))]
    const verifiedZeroSparseAccessorIndices = [...new Set(sparseTargets
      .filter(({ explicitBaseIsZero }) => explicitBaseIsZero === true)
      .map(({ accessorIndex }) => accessorIndex))]
    const verifiedZero = sparseExplicitAccessorIndices.length > 1
      && verifiedZeroSparseAccessorIndices.length === sparseExplicitAccessorIndices.length
    const viewBytes = targets.find(({ baseBufferViewBytes }) => baseBufferViewBytes)?.baseBufferViewBytes
    if (!baseBufferViewZeroCache.has(bufferViewIndex)) {
      baseBufferViewZeroCache.set(bufferViewIndex, viewBytes?.every((byte) => byte === 0) === true)
    }
    const bufferViewFullyZero = baseBufferViewZeroCache.get(bufferViewIndex)
    const denseAccessorIndices = [...new Set(targets
      .filter(({ storage }) => storage === 'dense')
      .map(({ accessorIndex }) => accessorIndex))]
    sharedBaseBufferViews.push({
      bufferViewIndex,
      accessorIndices: distinctAccessors,
      sparseExplicitAccessorIndices,
      verifiedZeroSparseAccessorIndices,
      denseAccessorIndices,
      targets: [...new Set(targets.map(keyOfTarget))],
      baseClassification: verifiedZero ? 'verified-zero' : 'non-zero-or-unverified',
      bufferViewFullyZero,
    })
    diagnostics.push(diagnostic(
      'INFO',
      verifiedZero ? 'shared-zero-base' : 'shared-base',
      verifiedZero
        ? `Distinct sparse morph accessors share verified explicit zero base ranges in bufferView ${bufferViewIndex}; entire bufferView zero-filled: ${bufferViewFullyZero}; this is a reader-compatibility observation, not invalid glTF`
        : `Morph targets share base bufferView ${bufferViewIndex}; shared storage alone does not establish overlapping accessor data`,
      { bufferViewIndex },
    ))
  }

  const sharedSparseIndexBufferViews = sharedSparseViews(sparseIndexGroups, 'sparse-indices')
  const sharedSparseValueBufferViews = sharedSparseViews(sparseValueGroups, 'sparse-values')
  for (const entry of sharedSparseIndexBufferViews) {
    diagnostics.push(diagnostic('INFO', 'shared-sparse-index-view', `Morph accessors share sparse index bufferView ${entry.bufferViewIndex}`, { bufferViewIndex: entry.bufferViewIndex }))
  }
  for (const entry of sharedSparseValueBufferViews) {
    diagnostics.push(diagnostic('INFO', 'shared-sparse-value-view', `Morph accessors share sparse value bufferView ${entry.bufferViewIndex}`, { bufferViewIndex: entry.bufferViewIndex }))
  }
  const reusedAccessors = [...accessorUses.entries()]
    .filter(([, uses]) => uses.length > 1)
    .map(([accessorIndex, uses]) => ({
      accessorIndex,
      targets: [...new Set(uses.map(keyOfTarget))],
      referenceCount: uses.length,
    }))
  for (const accessor of reusedAccessors) {
    diagnostics.push(diagnostic(
      'INFO',
      'reused-morph-accessor',
      `Morph accessor ${accessor.accessorIndex} is referenced ${accessor.referenceCount} times`,
      { accessorIndex: accessor.accessorIndex },
    ))
  }

  const overlappingAccessorRanges = []
  const overlapGroups = []
  let totalOverlappingRangePairCount = 0
  let overlappingBufferGroupCount = 0
  for (const [bufferIndex, ranges] of intervals) {
    const uniqueRanges = new Map()
    for (const range of ranges) {
      uniqueRanges.set(
        `${range.accessorIndex}/${range.role}/${range.bufferViewIndex}/${range.start}/${range.end}`,
        range,
      )
    }
    const ordered = [...uniqueRanges.values()].sort((a, b) =>
      a.absoluteStart - b.absoluteStart
      || a.absoluteEnd - b.absoluteEnd
      || a.accessorIndex - b.accessorIndex
      || a.role.localeCompare(b.role))
    const active = new Set()
    const endHeap = []
    let overlapCount = 0
    const examples = []

    for (const range of ordered) {
      while (endHeap.length > 0 && endHeap[0].absoluteEnd <= range.absoluteStart) {
        active.delete(heapPop(endHeap))
      }
      overlapCount += active.size
      if (overlappingAccessorRanges.length < MAX_OVERLAP_EXAMPLES) {
        for (const first of active) {
          if (overlappingAccessorRanges.length >= MAX_OVERLAP_EXAMPLES) break
          const example = {
            bufferIndex,
            firstBufferViewIndex: first.bufferViewIndex,
            firstAccessorIndex: first.accessorIndex,
            firstRole: first.role,
            secondBufferViewIndex: range.bufferViewIndex,
            secondAccessorIndex: range.accessorIndex,
            secondRole: range.role,
          }
          overlappingAccessorRanges.push(example)
          examples.push(example)
        }
      }
      heapPush(endHeap, range)
      active.add(range)
    }

    if (overlapCount > 0) {
      totalOverlappingRangePairCount += overlapCount
      overlappingBufferGroupCount++
      if (overlapGroups.length < MAX_OVERLAP_BUFFER_GROUPS) {
        overlapGroups.push({
          bufferIndex,
          overlapCount,
          examples,
          examplesTruncated: overlapCount > examples.length,
        })
      }
    }
  }

  if (totalOverlappingRangePairCount > 0) {
    diagnostics.push(diagnostic(
      'INFO',
      'overlapping-accessor-ranges-summary',
      `Found ${totalOverlappingRangePairCount} overlapping accessor range pairs across ${overlappingBufferGroupCount} buffers; retained ${overlappingAccessorRanges.length} deterministic examples (maximum ${MAX_OVERLAP_EXAMPLES}); examples truncated: ${totalOverlappingRangePairCount > overlappingAccessorRanges.length}; buffer groups omitted: ${Math.max(0, overlappingBufferGroupCount - overlapGroups.length)}`,
    ))
  }
  const overlappingAccessorRangeSummary = {
    totalOverlappingRangePairCount,
    overlappingBufferGroupCount,
    groups: overlapGroups,
    retainedPairCount: overlappingAccessorRanges.length,
    maxRetainedPairCount: MAX_OVERLAP_EXAMPLES,
    retainedBufferGroupCount: overlapGroups.length,
    maxRetainedBufferGroupCount: MAX_OVERLAP_BUFFER_GROUPS,
    truncated: totalOverlappingRangePairCount > overlappingAccessorRanges.length
      || overlappingBufferGroupCount > overlapGroups.length,
  }
  for (const range of interleavedRangesNotChecked.values()) {
    diagnostics.push(diagnostic(
      'INFO',
      'interleaved-overlap-not-checked',
      `Morph accessor ${range.accessorIndex} uses interleaved data in bufferView ${range.bufferViewIndex}; its element ranges are not expanded for overlap analysis`,
      { accessorIndex: range.accessorIndex, bufferViewIndex: range.bufferViewIndex },
    ))
  }

  return {
    representationCounts: {
      dense: targetUses.filter(({ storage }) => storage === 'dense').length,
      sparseImplicitBase: targetUses.filter(({ storage }) => storage === 'sparse-implicit').length,
      sparseExplicitBase: targetUses.filter(({ storage }) => storage === 'sparse-explicit').length,
      implicitZero: targetUses.filter(({ storage }) => storage === 'implicit-zero').length,
    },
    sharedBaseBufferViews,
    sharedSparseIndexBufferViews,
    sharedSparseValueBufferViews,
    reusedAccessors,
    overlappingAccessorRanges,
    overlappingAccessorRangeSummary,
    interleavedRangesNotChecked: [...interleavedRangesNotChecked.values()],
    diagnostics,
  }
}

function sharedSparseViews(groups, kind) {
  return [...groups.entries()]
    .map(([bufferViewIndex, targets]) => ({
      bufferViewIndex,
      accessorIndices: [...new Set(targets.map(({ accessorIndex }) => accessorIndex))],
      targets: [...new Set(targets.map((target) =>
        `${target.meshIndex}/${target.primitiveIndex}/${target.targetIndex}/${target.semantic}`))],
      kind,
    }))
    .filter(({ targets }) => targets.length > 1)
}

function publicAnalyze(input, filePath = null) {
  return auditParsed(parseGlb(input), filePath).report
}

export function analyzeGlbMorphs(input) {
  return publicAnalyze(input)
}

function targetMap(primitive) {
  const result = new Map()
  for (const target of primitive.targets) {
    for (const attribute of target.attributes) {
      if (attribute.semantic && attribute.accessorIndex !== undefined) {
        result.set(`${target.targetIndex}/${attribute.semantic}`, attribute)
      }
    }
  }
  return result
}

function reportMesh(report, meshIndex) {
  return report.meshes[meshIndex] ?? null
}

function reportPrimitive(mesh, primitiveIndex) {
  return mesh?.primitives[primitiveIndex] ?? null
}

function sharingTargets(report, collection, targetKey) {
  const group = report.storage[collection].find((item) => item.targets.includes(targetKey))
  return group?.targets ?? []
}

function compareDecodedAccessor(parsed, accessorIndex, expectedVertexCount, bufferInfo) {
  const layout = validateAccessorMetadata(
    parsed.document,
    parsed.binary,
    bufferInfo,
    accessorIndex,
    `comparison accessor ${accessorIndex}`,
  )
  if (layout.count !== expectedVertexCount) {
    fault('ERROR', 'comparison-count-mismatch', `accessor ${accessorIndex} vertex count changed during comparison`)
  }
  const values = decodeAccessor(layout)
  if (values.some((value) => !Number.isFinite(value))) {
    fault('ERROR', 'comparison-non-finite', `accessor ${accessorIndex} contains non-finite values`)
  }
  return values
}

function compareAudits(left, right) {
  const differences = []
  const incompatibilities = []
  const storageDifferences = []
  let comparedTargetCount = 0
  const maxMeshCount = Math.max(left.report.meshes.length, right.report.meshes.length)

  for (let meshIndex = 0; meshIndex < maxMeshCount; meshIndex++) {
    const aMesh = reportMesh(left.report, meshIndex)
    const bMesh = reportMesh(right.report, meshIndex)
    if (!aMesh || !bMesh) {
      const item = {
        code: aMesh ? 'missing-mesh' : 'additional-mesh',
        meshIndex,
        leftName: aMesh?.name ?? null,
        rightName: bMesh?.name ?? null,
      }
      differences.push(item)
      incompatibilities.push(item)
      continue
    }
    if (aMesh.name !== bMesh.name) {
      differences.push({ code: 'mesh-name-changed', meshIndex, leftName: aMesh.name, rightName: bMesh.name })
    }
    if (aMesh.primitiveCount !== bMesh.primitiveCount) {
      const item = {
        code: 'primitive-layout-changed',
        meshIndex,
        leftPrimitiveCount: aMesh.primitiveCount,
        rightPrimitiveCount: bMesh.primitiveCount,
      }
      differences.push(item)
      incompatibilities.push(item)
    }
    if (aMesh.targetCount !== bMesh.targetCount) {
      const item = {
        code: 'target-count-changed',
        meshIndex,
        leftTargetCount: aMesh.targetCount,
        rightTargetCount: bMesh.targetCount,
      }
      differences.push(item)
      incompatibilities.push(item)
    }
    const maxPrimitiveCount = Math.max(aMesh.primitives.length, bMesh.primitives.length)
    for (let primitiveIndex = 0; primitiveIndex < maxPrimitiveCount; primitiveIndex++) {
      const aPrimitive = reportPrimitive(aMesh, primitiveIndex)
      const bPrimitive = reportPrimitive(bMesh, primitiveIndex)
      const context = { meshIndex, primitiveIndex }
      if (!aPrimitive || !bPrimitive) {
        const item = { code: aPrimitive ? 'missing-primitive' : 'additional-primitive', ...context }
        differences.push(item)
        incompatibilities.push(item)
        continue
      }
      if (aPrimitive.baseAttributeSemantics.join(',') !== bPrimitive.baseAttributeSemantics.join(',')) {
        const item = {
          code: 'base-attribute-semantic-mismatch',
          ...context,
          leftSemantics: aPrimitive.baseAttributeSemantics,
          rightSemantics: bPrimitive.baseAttributeSemantics,
        }
        differences.push(item)
        incompatibilities.push(item)
      }
      if (aPrimitive.indexed !== bPrimitive.indexed || aPrimitive.mode !== bPrimitive.mode) {
        const item = {
          code: 'primitive-layout-changed',
          ...context,
          leftIndexed: aPrimitive.indexed,
          rightIndexed: bPrimitive.indexed,
          leftMode: aPrimitive.mode,
          rightMode: bPrimitive.mode,
        }
        differences.push(item)
        incompatibilities.push(item)
      }
      if (aPrimitive.targetCount === 0 && bPrimitive.targetCount === 0) continue
      if (aPrimitive.vertexCount !== bPrimitive.vertexCount) {
        const item = {
          code: 'vertex-count-mismatch',
          ...context,
          leftVertexCount: aPrimitive.vertexCount,
          rightVertexCount: bPrimitive.vertexCount,
        }
        differences.push(item)
        incompatibilities.push(item)
        continue
      }
      if (!aPrimitive.basePositionFingerprint || !bPrimitive.basePositionFingerprint) {
        const item = { code: 'base-position-order-unverified', ...context }
        incompatibilities.push(item)
        differences.push(item)
        continue
      }
      if (aPrimitive.basePositionFingerprint !== bPrimitive.basePositionFingerprint) {
        const item = { code: 'base-position-order-mismatch', ...context }
        incompatibilities.push(item)
        differences.push(item)
        continue
      }
      const leftTargets = targetMap(aPrimitive)
      const rightTargets = targetMap(bPrimitive)
      const targetIndices = Math.max(aPrimitive.targetCount ?? aPrimitive.targets.length, bPrimitive.targetCount ?? bPrimitive.targets.length)
      const leftNames = left.report.meshes[meshIndex].targetNames
      const rightNames = right.report.meshes[meshIndex].targetNames
      for (let targetIndex = 0; targetIndex < targetIndices; targetIndex++) {
        if (leftNames[targetIndex] !== rightNames[targetIndex]) {
          differences.push({
            code: 'target-name-changed',
            ...context,
            targetIndex,
            leftName: leftNames[targetIndex] ?? null,
            rightName: rightNames[targetIndex] ?? null,
          })
        }
        const leftSemantics = [...leftTargets.keys()]
          .filter((key) => key.startsWith(`${targetIndex}/`))
          .map((key) => key.slice(key.indexOf('/') + 1))
          .sort()
        const rightSemantics = [...rightTargets.keys()]
          .filter((key) => key.startsWith(`${targetIndex}/`))
          .map((key) => key.slice(key.indexOf('/') + 1))
          .sort()
        if (leftSemantics.join(',') !== rightSemantics.join(',')) {
          const item = {
            code: 'attribute-semantic-mismatch',
            ...context,
            targetIndex,
            leftSemantics,
            rightSemantics,
          }
          differences.push(item)
          incompatibilities.push(item)
        }
        for (const semantic of leftSemantics) {
          const key = `${targetIndex}/${semantic}`
          const a = leftTargets.get(key)
          const b = rightTargets.get(key)
          if (!a || !b) continue
          if (a.status !== 'audited' || b.status !== 'audited' || a.count !== b.count) {
            const item = {
              code: 'target-structure-incompatible',
              ...context,
              targetIndex,
              semantic,
            }
            differences.push(item)
            incompatibilities.push(item)
            continue
          }
          comparedTargetCount++
          const targetKey = `${meshIndex}/${primitiveIndex}/${targetIndex}/${semantic}`
          const sharedViewDifferences = {}
          for (const [label, collection] of [
            ['base', 'sharedBaseBufferViews'],
            ['sparseIndices', 'sharedSparseIndexBufferViews'],
            ['sparseValues', 'sharedSparseValueBufferViews'],
          ]) {
            const leftTargets = sharingTargets(left.report, collection, targetKey)
            const rightTargets = sharingTargets(right.report, collection, targetKey)
            if (leftTargets.join('|') !== rightTargets.join('|')) {
              sharedViewDifferences[label] = { leftTargets, rightTargets }
            }
          }
          if (a.storage !== b.storage || Object.keys(sharedViewDifferences).length > 0) {
            storageDifferences.push({
              ...context,
              targetIndex,
              semantic,
              leftStorage: a.storage,
              rightStorage: b.storage,
              sharedViewDifferences,
            })
          }
          if (a.payloadFingerprint !== b.payloadFingerprint) {
            let maxAbsoluteComponentDifference = 0
            let maxVectorDifference = 0
            try {
              const leftValues = compareDecodedAccessor(left.parsed, a.accessorIndex, a.count, left.bufferInfo)
              const rightValues = compareDecodedAccessor(right.parsed, b.accessorIndex, b.count, right.bufferInfo)
              for (let index = 0; index < leftValues.length; index += 3) {
                const dx = leftValues[index] - rightValues[index]
                const dy = leftValues[index + 1] - rightValues[index + 1]
                const dz = leftValues[index + 2] - rightValues[index + 2]
                maxAbsoluteComponentDifference = Math.max(maxAbsoluteComponentDifference, Math.abs(dx), Math.abs(dy), Math.abs(dz))
                maxVectorDifference = Math.max(maxVectorDifference, Math.hypot(dx, dy, dz))
              }
            } catch (error) {
              incompatibilities.push({
                code: 'target-comparison-unavailable',
                ...context,
                targetIndex,
                semantic,
                reason: error.message,
              })
              continue
            }
            differences.push({
              code: 'morph-values-changed',
              ...context,
              targetIndex,
              semantic,
              maxAbsoluteComponentDifference,
              maxVectorDifference,
            })
          }
        }
        if (targetIndex >= (aPrimitive.targetCount ?? aPrimitive.targets.length)) {
          differences.push({ code: 'additional-target', ...context, targetIndex })
          incompatibilities.push({ code: 'additional-target', ...context, targetIndex })
        } else if (targetIndex >= (bPrimitive.targetCount ?? bPrimitive.targets.length)) {
          differences.push({ code: 'missing-target', ...context, targetIndex })
          incompatibilities.push({ code: 'missing-target', ...context, targetIndex })
        }
      }
    }
  }
  const equivalent = differences.length === 0 && incompatibilities.length === 0
  const result = !equivalent
    ? 'DIFFERENT'
    : storageDifferences.length
      ? 'EQUIVALENT WITH STORAGE DIFFERENCES'
      : 'EQUIVALENT'
  return {
    result,
    equivalent,
    matchingStrategy: 'mesh, primitive, and target indices; matching vertex counts; exact canonical base POSITION fingerprint to verify vertex ordering; morph attributes matched by semantic',
    comparedTargetCount,
    differences,
    incompatibilities,
    storageDifferences,
  }
}

function auditForCompare(input, filePath) {
  const parsed = parseGlb(input)
  const audit = auditParsed(parsed, filePath)
  audit.bufferInfo = setupBufferInfo(parsed.document, parsed.binary)
  return audit
}

export function compareGlbMorphs(leftInput, rightInput) {
  const left = auditForCompare(leftInput, null)
  const right = auditForCompare(rightInput, null)
  return {
    left: left.report,
    right: right.report,
    comparison: compareAudits(left, right),
  }
}

function humanReport(left, right, comparison, overallResult) {
  const lines = [
    'GLB morph target integrity audit',
    `File: ${left.file}`,
    `Result: ${overallResult}`,
    `Audit result: ${left.result}`,
    `Meshes: ${left.summary.meshCount}; primitives: ${left.summary.primitiveCount}; morph attributes: ${left.summary.morphTargetAttributeCount}`,
    `Diagnostics: ${left.summary.counts.ERROR} errors, ${left.summary.counts.WARNING} warnings, ${left.summary.counts.INFO} info, ${left.summary.counts.UNSUPPORTED} unsupported`,
  ]
  if (right) {
    lines.push(
      `Compare: ${right.file}`,
      `Compare audit result: ${right.result}`,
      `Comparison: ${comparison.result}`,
      `Differences: ${comparison.differences.length}; structural incompatibilities: ${comparison.incompatibilities.length}; storage-only differences: ${comparison.storageDifferences.length}`,
    )
  }
  for (const mesh of left.meshes) {
    lines.push('', `Mesh ${mesh.meshIndex}${mesh.name === null ? '' : ` (${mesh.name})`}: ${mesh.primitiveCount} primitives, ${mesh.targetCount} targets`)
    for (const primitive of mesh.primitives) {
      lines.push(`  Primitive ${primitive.primitiveIndex}: ${primitive.vertexCount ?? 'unavailable'} vertices`)
      for (const target of primitive.targets) {
        for (const attribute of target.attributes) {
          if (attribute.status !== 'audited') {
            lines.push(`    Target ${target.targetIndex} ${attribute.semantic ?? '(unknown)'}: ${attribute.status}`)
            continue
          }
          const metrics = attribute.metrics
          lines.push(`    Target ${target.targetIndex} ${attribute.name ?? '(unnamed)'} ${attribute.semantic}: ${attribute.storage}, ${metrics.affectedVertexCount}/${attribute.count} affected, max displacement ${formatNumber(metrics.maxDisplacement)}`)
          if (attribute.payloadFingerprint) lines.push(`      SHA-256 ${attribute.payloadFingerprint}`)
        }
      }
    }
  }
  if (left.diagnostics.length) {
    lines.push('', 'Diagnostics')
    for (const item of left.diagnostics) lines.push(`  ${item.severity} ${item.code}: ${item.message}`)
  }
  if (right?.diagnostics.length) {
    lines.push('', `Comparison input diagnostics (${right.file})`)
    for (const item of right.diagnostics) lines.push(`  ${item.severity} ${item.code}: ${item.message}`)
  }
  if (comparison?.differences.length) {
    lines.push('', 'Comparison differences')
    for (const item of comparison.differences) {
      let detail = ''
      if (item.code === 'morph-values-changed') {
        detail = `; max component difference ${formatNumber(item.maxAbsoluteComponentDifference)}, max vector difference ${formatNumber(item.maxVectorDifference)}`
      } else if (item.code === 'target-name-changed') {
        detail = `; ${item.leftName ?? '(unnamed)'} → ${item.rightName ?? '(unnamed)'}`
      } else if (item.code === 'attribute-semantic-mismatch') {
        detail = `; ${item.leftSemantics.join(', ') || '(none)'} vs ${item.rightSemantics.join(', ') || '(none)'}`
      }
      lines.push(`  ${item.code}: mesh ${item.meshIndex}${item.primitiveIndex === undefined ? '' : `, primitive ${item.primitiveIndex}`}${item.targetIndex === undefined ? '' : `, target ${item.targetIndex}`}${detail}`)
    }
  }
  if (comparison?.storageDifferences.length) {
    lines.push('', 'Storage-only differences')
    for (const item of comparison.storageDifferences) {
      const representation = item.leftStorage === item.rightStorage
        ? item.leftStorage
        : `${item.leftStorage} vs ${item.rightStorage}`
      const sharedViews = Object.entries(item.sharedViewDifferences)
        .map(([kind, groups]) => `${kind} sharing ${groups.leftTargets.join(',') || '(none)'} vs ${groups.rightTargets.join(',') || '(none)'}`)
        .join('; ')
      lines.push(`  Mesh ${item.meshIndex}, primitive ${item.primitiveIndex}, target ${item.targetIndex} ${item.semantic}: ${representation}${sharedViews ? `; ${sharedViews}` : ''}`)
    }
  }
  return `${lines.join('\n')}\n`
}

function usage() {
  return [
    'Usage: node tools/glb-morph-audit.mjs <file.glb> [--json]',
    '       node tools/glb-morph-audit.mjs <file.glb> --compare <other.glb> [--json]',
  ].join('\n')
}

async function main(args) {
  let json = false
  let comparePath = null
  const paths = []
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--json') {
      json = true
    } else if (arg === '--compare') {
      if (comparePath !== null || !args[index + 1] || args[index + 1].startsWith('--')) {
        process.stderr.write(`${usage()}\n`)
        return 2
      }
      comparePath = args[++index]
    } else if (arg === '--help') {
      process.stdout.write(`${usage()}\n`)
      return 0
    } else if (arg.startsWith('-')) {
      process.stderr.write(`Unknown option: ${arg}\n${usage()}\n`)
      return 2
    } else {
      paths.push(arg)
    }
  }
  if (paths.length !== 1) {
    process.stderr.write(`${usage()}\n`)
    return 2
  }
  const readInput = async (path) => {
    try {
      return await readFile(path)
    } catch (error) {
      fault('INPUT', 'unreadable-input', `cannot read "${path}" (${error.message})`)
    }
  }
  try {
    const leftBytes = await readInput(paths[0])
    const left = auditParsed(parseGlb(leftBytes), paths[0])
    let right = null
    let comparison = null
    if (comparePath !== null) {
      const rightBytes = await readInput(comparePath)
      right = auditParsed(parseGlb(rightBytes), comparePath)
      left.bufferInfo = setupBufferInfo(left.parsed.document, left.parsed.binary)
      right.bufferInfo = setupBufferInfo(right.parsed.document, right.parsed.binary)
      comparison = compareAudits(left, right)
    }
    const allReports = right ? [left.report, right.report] : [left.report]
    const hasErrors = allReports.some((report) => report.summary.counts.ERROR > 0)
    const hasUnsupported = allReports.some((report) => report.summary.counts.UNSUPPORTED > 0)
    const finalCode = hasErrors ? 1 : hasUnsupported ? 2 : comparison?.differences.length > 0 ? 1 : 0
    const overallResult = finalCode === 1
      ? 'FAIL'
      : finalCode === 2
        ? 'INCOMPLETE'
        : allReports.some((report) => report.result === 'PASS WITH WARNINGS')
          ? 'PASS WITH WARNINGS'
          : 'PASS'
    const output = {
      version: 1,
      result: overallResult,
      exitCode: finalCode,
      audit: left.report,
      ...(right ? { compare: right.report, comparison } : {}),
    }
    process.stdout.write(json
      ? `${JSON.stringify(output, null, 2)}\n`
      : humanReport(left.report, right?.report, comparison, overallResult))
    return finalCode
  } catch (error) {
    const code = error.severity === 'INPUT' || error.severity === 'UNSUPPORTED' ? 2 : 1
    if (json) {
      process.stdout.write(`${JSON.stringify({
        version: 1,
        result: code === 2 ? 'INCOMPLETE' : 'FAIL',
        exitCode: code,
        diagnostics: [diagnostic(error.severity === 'UNSUPPORTED' ? 'UNSUPPORTED' : 'ERROR', error.code ?? 'audit-failed', error.message)],
      }, null, 2)}\n`)
    } else {
      process.stderr.write(`glb-morph-audit: ${error.message}\n`)
    }
    return code
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2))
}
