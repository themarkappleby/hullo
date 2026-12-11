import { useRef, useLayoutEffect } from 'react';
import * as THREE from 'three';
import { extend, useThree, useLoader, useFrame } from '@react-three/fiber';
import { shaderMaterial } from '@react-three/drei';

const SH_C0 = 0.28209479177387814;
const SQRT2 = Math.SQRT2;
const _mvMatrix = new THREE.Matrix4();
const _mvpMatrix = new THREE.Matrix4();

// Improved Gaussian Splat renderer supporting both .splat and PlayCanvas SOG v2 (.sog):
// 1. Computes exact vertex count from the decompressed ArrayBuffer / SOG meta.json.
// 2. Decodes SOG v2 WebP textures via WebGL2 FBO readPixels with premultiplyAlpha disabled.
// 3. Converts sRGB -> linear once per splat in the vertex shader and shrinks translucent
//    quad bounds to their visible (> 1/255) opacity radius to cut GPU overdraw.
// 4. Performs full 3D frustum culling in the 4-float sort worker and uploads only the active
//    instance range (updateRange) with camera-stationary sort skipping.
const SharpSplatMaterial = /* @__PURE__ */ shaderMaterial(
  {
    alphaTest: 0,
    viewport: /* @__PURE__ */ new THREE.Vector2(1920, 1080),
    focal: 1000.0,
    blurFloor: 0.10,
    centerAndScaleTexture: null,
    covAndColorTexture: null,
  },
  /* glsl */ `
    precision highp sampler2D;
    precision highp usampler2D;
    out vec4 vColor;
    out vec3 vPosition;
    uniform vec2 viewport;
    uniform float focal;
    uniform float blurFloor;
    attribute uint splatIndex;
    uniform sampler2D centerAndScaleTexture;
    uniform usampler2D covAndColorTexture;

    vec2 unpackInt16(in uint value) {
      int v = int(value);
      int v0 = v >> 16;
      int v1 = (v & 0xFFFF);
      if ((v & 0x8000) != 0)
        v1 |= 0xFFFF0000;
      return vec2(float(v1), float(v0));
    }

    vec3 srgbToLinear(vec3 c) {
      vec3 low = c / 12.92;
      vec3 high = pow((c + 0.055) / 1.055, vec3(2.4));
      return mix(low, high, step(vec3(0.04045), c));
    }

    void main() {
      ivec2 texSize = textureSize(centerAndScaleTexture, 0);
      ivec2 texPos = ivec2(splatIndex % uint(texSize.x), splatIndex / uint(texSize.x));
      vec4 centerAndScaleData = texelFetch(centerAndScaleTexture, texPos, 0);
      vec4 center = vec4(centerAndScaleData.xyz, 1.0);
      vec4 camspace = modelViewMatrix * center;
      vec4 pos2d = projectionMatrix * camspace;

      float bounds = 1.2 * pos2d.w;
      if (pos2d.z < -pos2d.w || pos2d.x < -bounds || pos2d.x > bounds
        || pos2d.y < -bounds || pos2d.y > bounds) {
        gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
        return;
      }

      uvec4 covAndColorData = texelFetch(covAndColorTexture, texPos, 0);
      uint colorUint = covAndColorData.w;
      float alpha = float(colorUint >> uint(24)) / 255.0;
      if (alpha < 0.004) {
        gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
        return;
      }

      vec2 cov3D_M11_M12 = unpackInt16(covAndColorData.x) * centerAndScaleData.w;
      vec2 cov3D_M13_M22 = unpackInt16(covAndColorData.y) * centerAndScaleData.w;
      vec2 cov3D_M23_M33 = unpackInt16(covAndColorData.z) * centerAndScaleData.w;
      mat3 Vrk = mat3(
        cov3D_M11_M12.x, cov3D_M11_M12.y, cov3D_M13_M22.x,
        cov3D_M11_M12.y, cov3D_M13_M22.y, cov3D_M23_M33.x,
        cov3D_M13_M22.x, cov3D_M23_M33.x, cov3D_M23_M33.y
      );

      mat3 J = mat3(
        focal / camspace.z, 0.0, -(focal * camspace.x) / (camspace.z * camspace.z),
        0.0, focal / camspace.z, -(focal * camspace.y) / (camspace.z * camspace.z),
        0.0, 0.0, 0.0
      );

      mat3 W = transpose(mat3(modelViewMatrix));
      mat3 T = W * J;
      mat3 cov = transpose(T) * Vrk * T;
      vec2 vCenter = vec2(pos2d) / pos2d.w;
      float diagonal1 = cov[0][0] + blurFloor;
      float offDiagonal = cov[0][1];
      float diagonal2 = cov[1][1] + blurFloor;
      float mid = 0.5 * (diagonal1 + diagonal2);
      float radius = length(vec2((diagonal1 - diagonal2) / 2.0, offDiagonal));
      float lambda1 = mid + radius;
      float lambda2 = max(mid - radius, 0.04);
      vec2 diagonalVector = normalize(vec2(offDiagonal, lambda1 - diagonal1));
      vec2 v1 = min(sqrt(2.0 * lambda1), 1024.0) * diagonalVector;
      vec2 v2 = min(sqrt(2.0 * lambda2), 1024.0) * vec2(diagonalVector.y, -diagonalVector.x);

      // Decode sRGB -> linear once per splat (not per overdrawn fragment)
      vec3 srgb = vec3(
        float(colorUint & uint(0xFF)) / 255.0,
        float((colorUint >> uint(8)) & uint(0xFF)) / 255.0,
        float((colorUint >> uint(16)) & uint(0xFF)) / 255.0
      );
      vColor = vec4(srgbToLinear(srgb), alpha);

      // Tighten quad extent to the visible (> 1/255) opacity radius to reduce alpha overdraw
      float maxR2 = min(4.0, log(255.0 * alpha));
      float quadScale = sqrt(max(0.0, maxR2)) * 0.5;
      vec2 scaledPos = position.xy * quadScale;
      vPosition = vec3(scaledPos, 0.0);

      gl_Position = vec4(
        vCenter
          + scaledPos.x * v2 / viewport * 2.0
          + scaledPos.y * v1 / viewport * 2.0,
        pos2d.z / pos2d.w,
        1.0
      );
    }
  `,
  /* glsl */ `
    #include <alphatest_pars_fragment>
    #include <alphahash_pars_fragment>
    in vec4 vColor;
    in vec3 vPosition;

    void main() {
      float A = -dot(vPosition.xy, vPosition.xy);
      if (A < -4.0) discard;
      float B = exp(A) * vColor.a;
      if (B < 0.0039) discard;
      vec4 diffuseColor = vec4(vColor.rgb, B);
      #include <alphatest_fragment>
      #include <alphahash_fragment>
      gl_FragColor = diffuseColor;
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `
);

extend({ SharpSplatMaterial });

function createSortWorker(self) {
  let centers = null; // 4 floats per splat: [cx, cy, cz, size]
  let offset = 0;
  let depthList = null;
  let sizeList = null;
  let validIndexList = null;
  const counts0 = new Uint32Array(256 * 256);
  const starts0 = new Uint32Array(256 * 256);

  function ensureScratch(vertexCount) {
    if (!depthList || depthList.length < vertexCount) {
      depthList = new Float32Array(vertexCount);
      sizeList = new Int32Array(depthList.buffer);
      validIndexList = new Int32Array(vertexCount);
    }
  }

  function sortSplats(view, mvp, hashed = false, cullThreshold = 0.00001) {
    const vertexCount = offset >> 2;
    if (vertexCount <= 0) return new Uint32Array(0);
    ensureScratch(vertexCount);

    const threshold = -cullThreshold;
    const v0 = view[0];
    const v1 = view[1];
    const v2 = view[2];
    const v3 = view[3];

    const m0 = mvp[0], m4 = mvp[4], m8 = mvp[8], m12 = mvp[12];
    const m1 = mvp[1], m5 = mvp[5], m9 = mvp[9], m13 = mvp[13];
    const m3 = mvp[3], m7 = mvp[7], m11 = mvp[11], m15 = mvp[15];

    let maxDepth = -Infinity;
    let minDepth = Infinity;
    let validCount = 0;

    for (let i = 0, j = 0; i < vertexCount; i++, j += 4) {
      const x = centers[j];
      const y = centers[j + 1];
      const z = centers[j + 2];
      const depth = v0 * x + v1 * y + v2 * z + v3;
      if (!hashed) {
        if (depth >= 0 || centers[j + 3] <= threshold * depth) continue;
        const clipW = m3 * x + m7 * y + m11 * z + m15;
        if (clipW <= 0) continue;
        const limit = 1.25 * clipW;
        const clipX = m0 * x + m4 * y + m8 * z + m12;
        if (clipX < -limit || clipX > limit) continue;
        const clipY = m1 * x + m5 * y + m9 * z + m13;
        if (clipY < -limit || clipY > limit) continue;
      }
      depthList[validCount] = depth;
      validIndexList[validCount] = i;
      validCount++;
      if (depth > maxDepth) maxDepth = depth;
      if (depth < minDepth) minDepth = depth;
    }

    if (validCount === 0) return new Uint32Array(0);

    const depthRange = maxDepth - minDepth || 1;
    const depthInv = (256 * 256 - 1) / depthRange;
    counts0.fill(0);
    for (let i = 0; i < validCount; i++) {
      const bucket = ((depthList[i] - minDepth) * depthInv) | 0;
      sizeList[i] = bucket;
      counts0[bucket]++;
    }
    starts0[0] = 0;
    for (let i = 1; i < 256 * 256; i++) {
      starts0[i] = starts0[i - 1] + counts0[i - 1];
    }
    const depthIndex = new Uint32Array(validCount);
    for (let i = 0; i < validCount; i++) {
      depthIndex[starts0[sizeList[i]]++] = validIndexList[i];
    }
    return depthIndex;
  }

  self.onmessage = (e) => {
    if (e.data.method === 'push') {
      const newCenters = new Float32Array(e.data.centers);
      const needed = offset + newCenters.length;
      if (centers === null) {
        centers = new Float32Array(Math.max(e.data.length || 0, needed));
      } else if (needed > centers.length) {
        const grown = new Float32Array(Math.max(centers.length * 2, needed));
        grown.set(centers.subarray(0, offset), 0);
        centers = grown;
      }
      centers.set(newCenters, offset);
      offset += newCenters.length;
    } else if (e.data.method === 'sort') {
      if (centers !== null && offset > 0) {
        const indices = sortSplats(
          new Float32Array(e.data.view),
          new Float32Array(e.data.mvp),
          e.data.hashed,
          e.data.cullThreshold
        );
        self.postMessage({ indices, key: e.data.key }, [indices.buffer]);
      }
    }
  };
}

// Lightweight zero-dependency ZIP archive reader (supports STORE and DEFLATE)
async function parseZipArchive(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);

  // Locate End of Central Directory record (0x06054b50)
  const minEocd = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minEocd; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid SOG archive: ZIP End of Central Directory not found');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');
  const files = new Map();

  for (let i = 0; i < totalEntries; i++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) {
      throw new Error('Invalid SOG archive: bad Central Directory header');
    }
    const compressionMethod = view.getUint16(cdOffset + 10, true);
    const compressedSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);

    const filename = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = bytes.subarray(dataStart, dataStart + compressedSize);

    if (compressionMethod === 0) {
      files.set(filename, rawSlice);
    } else if (compressionMethod === 8) {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      writer.write(rawSlice);
      writer.close();
      const outBuf = await new Response(ds.readable).arrayBuffer();
      files.set(filename, new Uint8Array(outBuf));
    } else {
      throw new Error(`Unsupported ZIP compression method (${compressionMethod}) for ${filename}`);
    }
  }

  return files;
}

// Decode a WebP byte slice to raw unpremultiplied RGBA8 bytes using WebGL2 FBO readPixels
async function decodeWebpUnpremultiplied(renderer, webpBytes) {
  const blob = new Blob([webpBytes], { type: 'image/webp' });
  const bitmap = await createImageBitmap(blob, {
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  });
  const width = bitmap.width;
  const height = bitmap.height;

  const gl = renderer.getContext();
  const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING);
  const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D);
  const prevFlipY = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
  const prevPremult = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
  const prevColorConv = gl.getParameter(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);

  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

  const pixels = new Uint8Array(width * height * 4);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

  gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
  gl.bindTexture(gl.TEXTURE_2D, prevTex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, prevFlipY);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, prevPremult);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, prevColorConv);
  gl.deleteFramebuffer(fbo);
  gl.deleteTexture(tex);
  bitmap.close();
  renderer.resetState();

  return pixels;
}

class SharpSplatLoader extends THREE.Loader {
  constructor(...args) {
    super(...args);
    this.gl = null;
    this.chunkSize = 65536;
    this.excludeBox = null;
    this.expectedVertices = 0;
  }

  load(url, onLoad, onProgress, onError) {
    const workerBlob = new Blob(['(', createSortWorker.toString(), ')(self)'], {
      type: 'application/javascript',
    });
    const workerUrl = URL.createObjectURL(workerBlob);
    const worker = new Worker(workerUrl);
    URL.revokeObjectURL(workerUrl);

    const shared = {
      gl: this.gl,
      url: this.manager.resolveURL(url),
      worker,
      manager: this.manager,
      update: (target, camera, hashed, cullThreshold) =>
        updateSplat(camera, shared, target, hashed, cullThreshold),
      connect: (target) => connectSplat(shared, target),
      loading: false,
      loaded: false,
      progress: 0,
      loadedListeners: new Set(),
      progressListeners: new Set(),
      targets: new Set(),
      loadedVertexCount: 0,
      chunkSize: this.chunkSize,
      excludeBox: this.excludeBox,
      expectedVertices: this.expectedVertices,
      estimatedVertices: 0,
      format: 'splat',
      rawBuffer: null,
      streamReader: null,
      sogData: null,
      numVertices: 0,
      rowLength: 32,
      maxVertexes: 0,
      maxTextureSize: 4096,
      bufferTextureWidth: 0,
      bufferTextureHeight: 0,
      centerAndScaleData: null,
      covAndColorData: null,
      covAndColorTexture: null,
      centerAndScaleTexture: null,
      onProgress,
    };

    initSharedSplat(shared)
      .then(onLoad)
      .catch((e) => {
        if (onError) onError(e);
        shared.manager.itemError(shared.url);
      });
  }
}

function allocateSplatTextures(shared, vertexCapacity) {
  const capacity = Math.max(1, Math.min(shared.maxVertexes, vertexCapacity));
  const preferredWidth = Math.min(shared.maxTextureSize, 4096);
  const width =
    capacity <= preferredWidth * shared.maxTextureSize ? preferredWidth : shared.maxTextureSize;
  const height = Math.floor((capacity - 1) / width) + 1;

  const centerAndScaleData = new Float32Array(width * height * 4);
  const covAndColorData = new Uint32Array(width * height * 4);

  if (shared.centerAndScaleData && shared.loadedVertexCount > 0) {
    centerAndScaleData.set(shared.centerAndScaleData.subarray(0, shared.loadedVertexCount * 4));
    covAndColorData.set(shared.covAndColorData.subarray(0, shared.loadedVertexCount * 4));
  }

  shared.centerAndScaleTexture?.dispose();
  shared.covAndColorTexture?.dispose();

  shared.bufferTextureWidth = width;
  shared.bufferTextureHeight = height;
  shared.centerAndScaleData = centerAndScaleData;
  shared.covAndColorData = covAndColorData;

  shared.centerAndScaleTexture = new THREE.DataTexture(
    shared.centerAndScaleData,
    width,
    height,
    THREE.RGBAFormat,
    THREE.FloatType
  );
  shared.centerAndScaleTexture.needsUpdate = true;

  shared.covAndColorTexture = new THREE.DataTexture(
    shared.covAndColorData,
    width,
    height,
    THREE.RGBAIntegerFormat,
    THREE.UnsignedIntType
  );
  shared.covAndColorTexture.internalFormat = 'RGBA32UI';
  shared.covAndColorTexture.needsUpdate = true;

  // Sync any already-connected meshes if textures grew dynamically
  shared.targets.forEach((target) => {
    if (target.material) {
      target.material.centerAndScaleTexture = shared.centerAndScaleTexture;
      target.material.covAndColorTexture = shared.covAndColorTexture;
      target.material.needsUpdate = true;
    }
    if (target.geometry) {
      const existing = target.geometry.attributes.splatIndex;
      const nextSize = width * height;
      if (!existing || existing.count < nextSize) {
        const nextArr = new Uint32Array(nextSize);
        if (existing) nextArr.set(existing.array.subarray(0, Math.min(existing.array.length, nextSize)));
        const nextAttr = new THREE.InstancedBufferAttribute(nextArr, 1, false);
        nextAttr.setUsage(THREE.DynamicDrawUsage);
        target.geometry.setAttribute('splatIndex', nextAttr);
      }
    }
  });
}

function ensureTextureCapacity(shared, neededVertices) {
  const currentCapacity = shared.bufferTextureWidth * shared.bufferTextureHeight;
  if (neededVertices <= currentCapacity) return;
  const grown = Math.min(shared.maxVertexes, Math.max(neededVertices, Math.ceil(currentCapacity * 1.5)));
  allocateSplatTextures(shared, grown);
}

function emitProgress(shared, progress) {
  const clamped = Math.max(0, Math.min(1, progress));
  shared.progress = clamped;
  shared.progressListeners.forEach((cb) => cb(clamped));
}

async function initSharedSplat(shared) {
  shared.manager.itemStart(shared.url);
  const response = await fetch(shared.url);
  if (!response.ok) throw new Error(`Failed to fetch splat file (${response.status})`);

  const context = shared.gl.getContext();
  const maxTextureSize = context.getParameter(context.MAX_TEXTURE_SIZE);
  shared.maxTextureSize = maxTextureSize;
  shared.maxVertexes = maxTextureSize * maxTextureSize;

  const isSogUrl = shared.url.toLowerCase().endsWith('.sog');

  // Stream .splat progressively via ReadableStream so coarse splats render on the very first packets
  if (!isSogUrl && response.body && typeof response.body.getReader === 'function') {
    shared.format = 'splat';
    shared.streamReader = response.body.getReader();
    const contentLength = Number(response.headers.get('content-length')) || 0;
    const headerEstimate = contentLength > 0 ? Math.ceil(contentLength / shared.rowLength) : 0;
    shared.estimatedVertices = shared.expectedVertices || headerEstimate || 427138;
    // Size initial texture safely for gzipped CDNs (decompressed size can exceed Content-Length)
    const initialCapacity = shared.expectedVertices
      ? shared.expectedVertices
      : Math.max(headerEstimate * 2, 524288);
    allocateSplatTextures(shared, initialCapacity);
    return shared;
  }

  // Fallback / SOG v2 archive path: read full ArrayBuffer
  const rawBuffer = await response.arrayBuffer();
  const headerBytes = new Uint8Array(rawBuffer, 0, Math.min(4, rawBuffer.byteLength));
  const isZip =
    headerBytes.length >= 4 &&
    headerBytes[0] === 0x50 &&
    headerBytes[1] === 0x4b &&
    headerBytes[2] === 0x03 &&
    headerBytes[3] === 0x04;

  if (isZip || isSogUrl) {
    shared.format = 'sog';
    const files = await parseZipArchive(rawBuffer);
    const metaBytes = files.get('meta.json');
    if (!metaBytes) throw new Error('Invalid SOG archive: missing meta.json');
    const meta = JSON.parse(new TextDecoder('utf-8').decode(metaBytes));
    shared.numVertices = meta.count;
    shared.estimatedVertices = meta.count;

    const [meansL, meansU, quats, scales, sh0] = await Promise.all([
      decodeWebpUnpremultiplied(shared.gl, files.get(meta.means.files[0])),
      decodeWebpUnpremultiplied(shared.gl, files.get(meta.means.files[1])),
      decodeWebpUnpremultiplied(shared.gl, files.get(meta.quats.files[0])),
      decodeWebpUnpremultiplied(shared.gl, files.get(meta.scales.files[0])),
      decodeWebpUnpremultiplied(shared.gl, files.get(meta.sh0.files[0])),
    ]);

    shared.sogData = {
      meta,
      meansL,
      meansU,
      quats,
      scales,
      sh0,
    };
  } else {
    shared.format = 'splat';
    shared.rawBuffer = rawBuffer;
    shared.numVertices = Math.floor(rawBuffer.byteLength / shared.rowLength);
    shared.estimatedVertices = shared.numVertices;
  }

  if (shared.numVertices > shared.maxVertexes) shared.numVertices = shared.maxVertexes;
  allocateSplatTextures(shared, shared.numVertices);
  return shared;
}

async function streamSplatChunks(shared) {
  const reader = shared.streamReader;
  shared.streamReader = null;
  const rowLength = shared.rowLength;
  // Flush the first coarse batch early (16k splats = 512 KB) for instant progressive appearance
  const FIRST_BATCH_VERTS = 16384;
  const NEXT_BATCH_VERTS = 32768;

  let staged = new Uint8Array(NEXT_BATCH_VERTS * rowLength * 2);
  let stagedLen = 0;
  let flushedFirst = false;

  const flushCompleteSplats = (force = false) => {
    const targetVerts = flushedFirst ? NEXT_BATCH_VERTS : FIRST_BATCH_VERTS;
    const availableVerts = Math.floor(stagedLen / rowLength);
    if (availableVerts <= 0) return;
    if (!force && availableVerts < targetVerts) return;

    const count = Math.min(availableVerts, shared.maxVertexes - shared.loadedVertexCount);
    if (count > 0) {
      ensureTextureCapacity(shared, shared.loadedVertexCount + count);
      const centers = pushSplatBuffer(shared, staged.buffer, staged.byteOffset, count);
      shared.worker.postMessage(
        {
          method: 'push',
          src: shared.url,
          length: Math.max(shared.estimatedVertices, shared.loadedVertexCount) * 4,
          centers: centers.buffer,
        },
        [centers.buffer]
      );
      flushedFirst = true;
      if (shared.estimatedVertices > 0) {
        emitProgress(shared, Math.min(0.99, shared.loadedVertexCount / shared.estimatedVertices));
      }
    }

    const consumedBytes = availableVerts * rowLength;
    const leftover = stagedLen - consumedBytes;
    if (leftover > 0) {
      staged.copyWithin(0, consumedBytes, stagedLen);
    }
    stagedLen = leftover;
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;

    if (stagedLen + value.byteLength > staged.length) {
      const grown = new Uint8Array(Math.max(staged.length * 2, stagedLen + value.byteLength));
      grown.set(staged.subarray(0, stagedLen), 0);
      staged = grown;
    }
    staged.set(value, stagedLen);
    stagedLen += value.byteLength;

    flushCompleteSplats(false);
  }

  flushCompleteSplats(true);
  shared.numVertices = shared.loadedVertexCount;
}

async function uploadAllSplats(shared) {
  shared.loading = true;

  if (shared.streamReader) {
    await streamSplatChunks(shared);
  } else {
    const totalVertices = shared.numVertices;
    const chunkSize = shared.chunkSize;
    let processed = 0;

    while (processed < totalVertices) {
      const count = Math.min(chunkSize, totalVertices - processed);
      let centers;
      if (shared.format === 'sog') {
        centers = pushSogChunk(shared, processed, count);
      } else {
        const byteStart = processed * shared.rowLength;
        centers = pushSplatBuffer(shared, shared.rawBuffer, byteStart, count);
      }

      shared.worker.postMessage(
        {
          method: 'push',
          src: shared.url,
          length: totalVertices * 4,
          centers: centers.buffer,
        },
        [centers.buffer]
      );

      processed += count;
      emitProgress(shared, Math.min(0.99, processed / Math.max(1, totalVertices)));
      if (processed < totalVertices) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
  }

  shared.rawBuffer = null;
  shared.sogData = null;
  shared.loaded = true;
  emitProgress(shared, 1);
  shared.loadedListeners.forEach((cb) => cb());
  shared.loadedListeners.clear();
  shared.manager.itemEnd(shared.url);
}

function updateSplat(camera, shared, target, hashed, cullThreshold) {
  if (!target) return;
  camera.updateMatrixWorld();
  target.updateMatrixWorld();
  shared.gl.getCurrentViewport(target.viewport);
  target.material.viewport.x = target.viewport.z;
  target.material.viewport.y = target.viewport.w;
  target.material.focal = (target.viewport.w / 2.0) * Math.abs(camera.projectionMatrix.elements[5]);

  if (target.ready) {
    if (hashed && target.sorted) return;

    _mvMatrix.multiplyMatrices(camera.matrixWorldInverse, target.matrixWorld);
    _mvpMatrix.multiplyMatrices(camera.projectionMatrix, _mvMatrix);
    const mv = _mvMatrix.elements;
    const mvp = _mvpMatrix.elements;

    // Skip redundant sorts when the camera frustum and detail budget are unchanged and all chunks are loaded
    if (
      shared.loaded &&
      target.lastMvp &&
      target.sortedVertexCount === shared.loadedVertexCount &&
      target.lastCullThreshold === cullThreshold
    ) {
      const lm = target.lastMvp;
      let unchanged = true;
      for (let i = 0; i < 16; i++) {
        if (Math.abs(mvp[i] - lm[i]) >= 1e-4) {
          unchanged = false;
          break;
        }
      }
      if (unchanged) return;
    }

    target.ready = false;
    if (!target.lastMvp) target.lastMvp = new Float32Array(16);
    target.lastMvp.set(mvp);
    target.sortedVertexCount = shared.loadedVertexCount;
    target.lastCullThreshold = cullThreshold;

    const view = new Float32Array([mv[2], mv[6], mv[10], mv[14]]);
    const mvpCopy = new Float32Array(mvp);
    shared.worker.postMessage(
      {
        method: 'sort',
        src: shared.url,
        key: target.uuid,
        view: view.buffer,
        mvp: mvpCopy.buffer,
        hashed,
        cullThreshold,
      },
      [view.buffer, mvpCopy.buffer]
    );
    if (hashed && shared.loaded) target.sorted = true;
  }
}

function connectSplat(shared, target) {
  if (!shared.loading) uploadAllSplats(shared);
  shared.targets.add(target);
  target.ready = false;
  target.lastMvp = null;
  target.sortedVertexCount = 0;
  target.lastCullThreshold = null;
  target.viewport = new THREE.Vector4();

  const splatIndexArray = new Uint32Array(shared.bufferTextureWidth * shared.bufferTextureHeight);
  const splatIndexes = new THREE.InstancedBufferAttribute(splatIndexArray, 1, false);
  splatIndexes.setUsage(THREE.DynamicDrawUsage);

  const geometry = (target.geometry = new THREE.InstancedBufferGeometry());
  const positionsArray = new Float32Array(6 * 3);
  const positions = new THREE.BufferAttribute(positionsArray, 3);
  geometry.setAttribute('position', positions);
  positions.setXYZ(2, -2.0, 2.0, 0.0);
  positions.setXYZ(1, 2.0, 2.0, 0.0);
  positions.setXYZ(0, -2.0, -2.0, 0.0);
  positions.setXYZ(5, -2.0, -2.0, 0.0);
  positions.setXYZ(4, 2.0, 2.0, 0.0);
  positions.setXYZ(3, 2.0, -2.0, 0.0);
  positions.needsUpdate = true;
  geometry.setAttribute('splatIndex', splatIndexes);
  geometry.instanceCount = 1;

  let cancelled = false;

  function listener(e) {
    if (!cancelled && target && e.data.key === target.uuid) {
      const indexes = new Uint32Array(e.data.indices);
      const attr = geometry.attributes.splatIndex;
      attr.set(indexes);
      // Upload only the visible frustum-culled slice instead of the full 1.7+ MB array
      attr.updateRange.offset = 0;
      attr.updateRange.count = indexes.length;
      attr.needsUpdate = true;
      geometry.instanceCount = indexes.length;
      target.ready = true;
    }
  }

  shared.worker.addEventListener('message', listener);

  async function waitForTextures() {
    while (!cancelled) {
      const centerProps = shared.gl.properties.get(shared.centerAndScaleTexture);
      const covProps = shared.gl.properties.get(shared.covAndColorTexture);
      if (
        centerProps?.__webglTexture &&
        covProps?.__webglTexture &&
        shared.loadedVertexCount > 0
      ) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    if (!cancelled) target.ready = true;
  }

  waitForTextures();

  return () => {
    cancelled = true;
    shared.targets.delete(target);
    shared.worker.removeEventListener('message', listener);
    geometry.dispose();
  };
}

function uploadTextureRows(shared, vertexCount) {
  const context = shared.gl.getContext();
  let remaining = vertexCount;
  while (remaining > 0) {
    let width = 0;
    let height = 0;
    const xoffset = shared.loadedVertexCount % shared.bufferTextureWidth;
    const yoffset = Math.floor(shared.loadedVertexCount / shared.bufferTextureWidth);

    if (shared.loadedVertexCount % shared.bufferTextureWidth !== 0) {
      width = Math.min(shared.bufferTextureWidth, xoffset + remaining) - xoffset;
      height = 1;
    } else if (Math.floor(remaining / shared.bufferTextureWidth) > 0) {
      width = shared.bufferTextureWidth;
      height = Math.floor(remaining / shared.bufferTextureWidth);
    } else {
      width = remaining % shared.bufferTextureWidth;
      height = 1;
    }

    const centerProps = shared.gl.properties.get(shared.centerAndScaleTexture);
    const covProps = shared.gl.properties.get(shared.covAndColorTexture);
    if (centerProps?.__webglTexture && covProps?.__webglTexture) {
      const prevFlipY = context.getParameter(context.UNPACK_FLIP_Y_WEBGL);
      const prevPremult = context.getParameter(context.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
      const prevColorConv = context.getParameter(context.UNPACK_COLORSPACE_CONVERSION_WEBGL);
      const prevAlignment = context.getParameter(context.UNPACK_ALIGNMENT);

      context.pixelStorei(context.UNPACK_FLIP_Y_WEBGL, false);
      context.pixelStorei(context.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      context.pixelStorei(context.UNPACK_COLORSPACE_CONVERSION_WEBGL, context.NONE);
      context.pixelStorei(context.UNPACK_ALIGNMENT, 4);

      context.bindTexture(context.TEXTURE_2D, centerProps.__webglTexture);
      context.texSubImage2D(
        context.TEXTURE_2D,
        0,
        xoffset,
        yoffset,
        width,
        height,
        context.RGBA,
        context.FLOAT,
        shared.centerAndScaleData,
        shared.loadedVertexCount * 4
      );

      context.bindTexture(context.TEXTURE_2D, covProps.__webglTexture);
      context.texSubImage2D(
        context.TEXTURE_2D,
        0,
        xoffset,
        yoffset,
        width,
        height,
        context.RGBA_INTEGER,
        context.UNSIGNED_INT,
        shared.covAndColorData,
        shared.loadedVertexCount * 4
      );

      context.pixelStorei(context.UNPACK_FLIP_Y_WEBGL, prevFlipY);
      context.pixelStorei(context.UNPACK_PREMULTIPLY_ALPHA_WEBGL, prevPremult);
      context.pixelStorei(context.UNPACK_COLORSPACE_CONVERSION_WEBGL, prevColorConv);
      context.pixelStorei(context.UNPACK_ALIGNMENT, prevAlignment);
      shared.gl.resetState();
    } else {
      shared.centerAndScaleTexture.needsUpdate = true;
      shared.covAndColorTexture.needsUpdate = true;
    }

    shared.loadedVertexCount += width * height;
    remaining -= width * height;
  }
}

function unlog(v) {
  return Math.sign(v) * (Math.exp(Math.abs(v)) - 1);
}

function pushSogChunk(shared, startIndex, vertexCount) {
  if (shared.loadedVertexCount + vertexCount > shared.maxVertexes) {
    vertexCount = shared.maxVertexes - shared.loadedVertexCount;
  }
  if (vertexCount <= 0) throw new Error('Failed to parse SOG chunk');

  const { meta, meansL, meansU, quats, scales, sh0 } = shared.sogData;
  const minX = meta.means.mins[0];
  const minY = meta.means.mins[1];
  const minZ = meta.means.mins[2];
  const rangeX = (meta.means.maxs[0] - minX) / 65535.0;
  const rangeY = (meta.means.maxs[1] - minY) / 65535.0;
  const rangeZ = (meta.means.maxs[2] - minZ) / 65535.0;

  // Pre-exponentiate the 256-entry scale codebook and convert SH0 codebook to 8-bit sRGB
  if (!meta._expScaleCb) {
    meta._expScaleCb = Float32Array.from(meta.scales.codebook, (v) => Math.exp(v));
    meta._srgbSh0Cb = Uint8Array.from(meta.sh0.codebook, (v) => {
      const c = Math.round((0.5 + SH_C0 * v) * 255);
      return c < 0 ? 0 : c > 255 ? 255 : c;
    });
  }
  const expScaleCb = meta._expScaleCb;
  const srgbSh0Cb = meta._srgbSh0Cb;

  const centers = new Float32Array(vertexCount * 4);
  const covAndColorData_uint8 = new Uint8Array(shared.covAndColorData.buffer);
  const covAndColorData_int16 = new Int16Array(shared.covAndColorData.buffer);
  const covIndexes = [0, 1, 2, 5, 6, 10];
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const mtx = new THREE.Matrix4();
  const mtxT = new THREE.Matrix4();

  for (let i = 0; i < vertexCount; i++) {
    const o = (startIndex + i) * 4;

    const qx = meansL[o] | (meansU[o] << 8);
    const qy = meansL[o + 1] | (meansU[o + 1] << 8);
    const qz = meansL[o + 2] | (meansU[o + 2] << 8);
    const cx = unlog(minX + qx * rangeX);
    const cy = unlog(minY + qy * rangeY);
    const cz = -unlog(minZ + qz * rangeZ);

    // Decode PlayCanvas SOG v2 smallest-three quaternion [rw, rx, ry, rz]
    const mode = quats[o + 3] - 252;
    const qa = (quats[o] / 255.0 - 0.5) * SQRT2;
    const qb = (quats[o + 1] / 255.0 - 0.5) * SQRT2;
    const qc = (quats[o + 2] / 255.0 - 0.5) * SQRT2;
    const qd = Math.sqrt(Math.max(0.0, 1.0 - (qa * qa + qb * qb + qc * qc)));

    let rw, rx, ry, rz;
    if (mode === 0) {
      rw = qd; rx = qa; ry = qb; rz = qc;
    } else if (mode === 1) {
      rw = qa; rx = qd; ry = qb; rz = qc;
    } else if (mode === 2) {
      rw = qa; rx = qb; ry = qd; rz = qc;
    } else {
      rw = qa; rx = qb; ry = qc; rz = qd;
    }

    // Match the exact quaternion axis mapping used by the .splat loader
    quat.set(-rx, ry, rz, -rw);
    quat.normalize();
    quat.invert();

    const sx = expScaleCb[scales[o]];
    const sy = expScaleCb[scales[o + 1]];
    const sz = expScaleCb[scales[o + 2]];
    scale.set(sx, sy, sz);

    mtx.makeRotationFromQuaternion(quat);
    mtx.transpose();
    mtx.scale(scale);
    mtxT.copy(mtx);
    mtx.transpose();
    mtx.premultiply(mtxT);

    let maxValue = 0.0;
    for (let j = 0; j < covIndexes.length; j++) {
      const absVal = Math.abs(mtx.elements[covIndexes[j]]);
      if (absVal > maxValue) maxValue = absVal;
    }
    const invMax = maxValue > 0 ? 32767.0 / maxValue : 0;

    let destOffset = shared.loadedVertexCount * 4 + i * 4;
    shared.centerAndScaleData[destOffset + 0] = cx;
    shared.centerAndScaleData[destOffset + 1] = -cy;
    shared.centerAndScaleData[destOffset + 2] = cz;
    shared.centerAndScaleData[destOffset + 3] = maxValue / 32767.0;

    destOffset = shared.loadedVertexCount * 8 + i * 8;
    for (let j = 0; j < covIndexes.length; j++) {
      covAndColorData_int16[destOffset + j] = mtx.elements[covIndexes[j]] * invMax;
    }

    let alphaByte = sh0[o + 3];
    const ex = shared.excludeBox;
    if (
      ex &&
      cx >= ex.min[0] && cx <= ex.max[0] &&
      -cy >= ex.min[1] && -cy <= ex.max[1] &&
      cz >= ex.min[2] && cz <= ex.max[2]
    ) {
      alphaByte = 0;
    }
    destOffset = shared.loadedVertexCount * 16 + (i * 4 + 3) * 4;
    covAndColorData_uint8[destOffset + 0] = srgbSh0Cb[sh0[o]];
    covAndColorData_uint8[destOffset + 1] = srgbSh0Cb[sh0[o + 1]];
    covAndColorData_uint8[destOffset + 2] = srgbSh0Cb[sh0[o + 2]];
    covAndColorData_uint8[destOffset + 3] = alphaByte;

    const cOff = i * 4;
    centers[cOff + 0] = cx;
    centers[cOff + 1] = -cy;
    centers[cOff + 2] = cz;
    centers[cOff + 3] = alphaByte < 2 ? 0 : (Math.max(sx, sy, sz) * alphaByte) / 255.0;
  }

  uploadTextureRows(shared, vertexCount);
  return centers;
}

function pushSplatBuffer(shared, buffer, byteOffset, vertexCount) {
  if (shared.loadedVertexCount + vertexCount > shared.maxVertexes) {
    vertexCount = shared.maxVertexes - shared.loadedVertexCount;
  }
  if (vertexCount <= 0) throw new Error('Failed to parse splat buffer');

  // Zero-copy views directly over the fetched ArrayBuffer
  const u_buffer = new Uint8Array(buffer, byteOffset, vertexCount * 32);
  const f_buffer = new Float32Array(buffer, byteOffset, vertexCount * 8);
  const centers = new Float32Array(vertexCount * 4);
  const covAndColorData_uint8 = new Uint8Array(shared.covAndColorData.buffer);
  const covAndColorData_int16 = new Int16Array(shared.covAndColorData.buffer);
  const covIndexes = [0, 1, 2, 5, 6, 10];
  const quat = new THREE.Quaternion();
  const center = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const mtx = new THREE.Matrix4();
  const mtxT = new THREE.Matrix4();

  for (let i = 0; i < vertexCount; i++) {
    quat.set(
      -(u_buffer[32 * i + 28 + 1] - 128) / 128.0,
      (u_buffer[32 * i + 28 + 2] - 128) / 128.0,
      (u_buffer[32 * i + 28 + 3] - 128) / 128.0,
      -(u_buffer[32 * i + 28 + 0] - 128) / 128.0
    );
    quat.normalize();
    quat.invert();

    center.set(f_buffer[8 * i + 0], f_buffer[8 * i + 1], -f_buffer[8 * i + 2]);
    scale.set(f_buffer[8 * i + 3 + 0], f_buffer[8 * i + 3 + 1], f_buffer[8 * i + 3 + 2]);

    mtx.makeRotationFromQuaternion(quat);
    mtx.transpose();
    mtx.scale(scale);
    mtxT.copy(mtx);
    mtx.transpose();
    mtx.premultiply(mtxT);

    let maxValue = 0.0;
    for (let j = 0; j < covIndexes.length; j++) {
      const absVal = Math.abs(mtx.elements[covIndexes[j]]);
      if (absVal > maxValue) maxValue = absVal;
    }
    const invMax = maxValue > 0 ? 32767.0 / maxValue : 0;

    let destOffset = shared.loadedVertexCount * 4 + i * 4;
    shared.centerAndScaleData[destOffset + 0] = center.x;
    shared.centerAndScaleData[destOffset + 1] = -center.y;
    shared.centerAndScaleData[destOffset + 2] = center.z;
    shared.centerAndScaleData[destOffset + 3] = maxValue / 32767.0;

    destOffset = shared.loadedVertexCount * 8 + i * 4 * 2;
    for (let j = 0; j < covIndexes.length; j++) {
      covAndColorData_int16[destOffset + j] = mtx.elements[covIndexes[j]] * invMax;
    }

    // Store raw sRGB bytes untouched; exact float sRGB->linear happens in the fragment shader.
    destOffset = shared.loadedVertexCount * 16 + (i * 4 + 3) * 4;
    covAndColorData_uint8[destOffset + 0] = u_buffer[32 * i + 24 + 0];
    covAndColorData_uint8[destOffset + 1] = u_buffer[32 * i + 24 + 1];
    covAndColorData_uint8[destOffset + 2] = u_buffer[32 * i + 24 + 2];
    covAndColorData_uint8[destOffset + 3] = u_buffer[32 * i + 24 + 3];

    const alphaByte = u_buffer[32 * i + 24 + 3];
    const cOff = i * 4;
    centers[cOff + 0] = center.x;
    centers[cOff + 1] = -center.y;
    centers[cOff + 2] = center.z;
    centers[cOff + 3] = alphaByte < 2 ? 0 : (Math.max(scale.x, scale.y, scale.z) * alphaByte) / 255.0;
  }

  uploadTextureRows(shared, vertexCount);
  return centers;
}

export default function OfficeSplat({
  src,
  toneMapped = false,
  alphaTest = 0,
  alphaHash = false,
  chunkSize = 131072,
  blurFloor = 0.10,
  cullThreshold = 0.00001,
  excludeBox = null,
  expectedVertices = 0,
  onLoadProgress = null,
  onLoaded = null,
  ...props
}) {
  const ref = useRef(null);
  const gl = useThree((state) => state.gl);
  const camera = useThree((state) => state.camera);

  const shared = useLoader(SharpSplatLoader, src, (loader) => {
    loader.gl = gl;
    loader.chunkSize = chunkSize;
    loader.excludeBox = excludeBox;
    loader.expectedVertices = expectedVertices;
  });

  useLayoutEffect(() => {
    const cleanup = shared.connect(ref.current);
    if (onLoadProgress) {
      onLoadProgress(shared.loaded ? 1 : shared.progress);
      if (!shared.loaded) {
        shared.progressListeners.add(onLoadProgress);
      }
    }
    if (onLoaded) {
      if (shared.loaded) {
        onLoaded();
      } else {
        shared.loadedListeners.add(onLoaded);
      }
    }
    return () => {
      if (onLoadProgress) shared.progressListeners.delete(onLoadProgress);
      if (onLoaded) shared.loadedListeners.delete(onLoaded);
      cleanup?.();
    };
  }, [shared, src, onLoadProgress, onLoaded]);

  useFrame(() => shared.update(ref.current, camera, alphaHash, cullThreshold));

  return (
    <mesh ref={ref} frustumCulled={false} renderOrder={0} {...props}>
      <sharpSplatMaterial
        key={`${src}/${alphaTest}/${alphaHash}`}
        transparent={!alphaHash}
        depthTest={true}
        alphaTest={alphaHash ? 0 : alphaTest}
        blurFloor={blurFloor}
        centerAndScaleTexture={shared.centerAndScaleTexture}
        covAndColorTexture={shared.covAndColorTexture}
        depthWrite={alphaHash ? true : alphaTest > 0}
        blending={alphaHash ? THREE.NormalBlending : THREE.CustomBlending}
        blendSrcAlpha={THREE.OneFactor}
        alphaHash={!!alphaHash}
        toneMapped={toneMapped}
      />
    </mesh>
  );
}
