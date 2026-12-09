import { useRef, useLayoutEffect, useEffect } from 'react';
import * as THREE from 'three';
import { extend, useThree, useLoader, useFrame } from '@react-three/fiber';
import { shaderMaterial } from '@react-three/drei';

// Improved Gaussian Splat material over drei's built-in <Splat>:
// 1. Preserves raw 8-bit sRGB in the texture and decodes sRGB -> linear in full
//    32-bit float in the fragment shader (avoiding 8-bit linear shadow crushing).
// 2. Uses a tighter 2D EWA anti-aliasing blur floor (0.12 vs 0.30) for crisper edges.
// 3. Relaxes small-splat culling in the sort worker to retain fine distant detail.
const SharpSplatMaterial = /* @__PURE__ */ shaderMaterial(
  {
    alphaTest: 0,
    viewport: /* @__PURE__ */ new THREE.Vector2(1920, 1080),
    focal: 1000.0,
    blurFloor: 0.12,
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
      float lambda2 = max(mid - radius, 0.05);
      vec2 diagonalVector = normalize(vec2(offDiagonal, lambda1 - diagonal1));
      vec2 v1 = min(sqrt(2.0 * lambda1), 1024.0) * diagonalVector;
      vec2 v2 = min(sqrt(2.0 * lambda2), 1024.0) * vec2(diagonalVector.y, -diagonalVector.x);
      uint colorUint = covAndColorData.w;
      vColor = vec4(
        float(colorUint & uint(0xFF)) / 255.0,
        float((colorUint >> uint(8)) & uint(0xFF)) / 255.0,
        float((colorUint >> uint(16)) & uint(0xFF)) / 255.0,
        float(colorUint >> uint(24)) / 255.0
      );
      vPosition = position;

      gl_Position = vec4(
        vCenter
          + position.x * v2 / viewport * 2.0
          + position.y * v1 / viewport * 2.0,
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

    vec3 srgbToLinear(vec3 c) {
      vec3 low = c / 12.92;
      vec3 high = pow((c + 0.055) / 1.055, vec3(2.4));
      return mix(low, high, step(vec3(0.04045), c));
    }

    void main() {
      float A = -dot(vPosition.xy, vPosition.xy);
      if (A < -4.0) discard;
      float B = exp(A) * vColor.a;
      vec4 diffuseColor = vec4(srgbToLinear(vColor.rgb), B);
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
  let matrices = null;
  let offset = 0;

  function sortSplats(view, hashed = false) {
    const vertexCount = matrices.length / 16;
    const threshold = -0.00001;
    let maxDepth = -Infinity;
    let minDepth = Infinity;
    const depthList = new Float32Array(vertexCount);
    const sizeList = new Int32Array(depthList.buffer);
    const validIndexList = new Int32Array(vertexCount);
    let validCount = 0;

    for (let i = 0; i < vertexCount; i++) {
      const depth =
        view[0] * matrices[i * 16 + 12] +
        view[1] * matrices[i * 16 + 13] +
        view[2] * matrices[i * 16 + 14] +
        view[3];
      if (hashed || (depth < 0 && matrices[i * 16 + 15] > threshold * depth)) {
        depthList[validCount] = depth;
        validIndexList[validCount] = i;
        validCount++;
        if (depth > maxDepth) maxDepth = depth;
        if (depth < minDepth) minDepth = depth;
      }
    }

    if (validCount === 0) return new Uint32Array(0);

    const depthRange = maxDepth - minDepth || 1;
    const depthInv = (256 * 256 - 1) / depthRange;
    const counts0 = new Uint32Array(256 * 256);
    for (let i = 0; i < validCount; i++) {
      sizeList[i] = ((depthList[i] - minDepth) * depthInv) | 0;
      counts0[sizeList[i]]++;
    }
    const starts0 = new Uint32Array(256 * 256);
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
      if (offset === 0) matrices = new Float32Array(e.data.length);
      const newMatrices = new Float32Array(e.data.matrices);
      matrices.set(newMatrices, offset);
      offset += newMatrices.length;
    } else if (e.data.method === 'sort') {
      if (matrices !== null) {
        const indices = sortSplats(new Float32Array(e.data.view), e.data.hashed);
        self.postMessage({ indices, key: e.data.key }, [indices.buffer]);
      }
    }
  };
}

class SharpSplatLoader extends THREE.Loader {
  constructor(...args) {
    super(...args);
    this.gl = null;
    this.chunkSize = 50000;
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
      update: (target, camera, hashed) => updateSplat(camera, shared, target, hashed),
      connect: (target) => connectSplat(shared, target),
      loading: false,
      loaded: false,
      loadedVertexCount: 0,
      chunkSize: this.chunkSize,
      totalDownloadBytes: 0,
      numVertices: 0,
      rowLength: 32,
      maxVertexes: 0,
      bufferTextureWidth: 0,
      bufferTextureHeight: 0,
      stream: null,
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

async function initSharedSplat(shared) {
  shared.manager.itemStart(shared.url);
  const response = await fetch(shared.url);
  if (response.body === null) throw new Error('Failed to fetch splat file');
  const contentLengthHeader = response.headers.get('Content-Length');
  const totalDownloadBytes = contentLengthHeader ? parseInt(contentLengthHeader, 10) : undefined;
  if (totalDownloadBytes === undefined) throw new Error('Failed to get splat Content-Length');

  shared.stream = response.body.getReader();
  shared.totalDownloadBytes = totalDownloadBytes;
  shared.numVertices = Math.floor(shared.totalDownloadBytes / shared.rowLength);

  const context = shared.gl.getContext();
  const maxTextureSize = context.getParameter(context.MAX_TEXTURE_SIZE);
  shared.maxVertexes = maxTextureSize * maxTextureSize;
  if (shared.numVertices > shared.maxVertexes) shared.numVertices = shared.maxVertexes;

  shared.bufferTextureWidth = maxTextureSize;
  shared.bufferTextureHeight = Math.floor((shared.numVertices - 1) / maxTextureSize) + 1;
  shared.centerAndScaleData = new Float32Array(shared.bufferTextureWidth * shared.bufferTextureHeight * 4);
  shared.covAndColorData = new Uint32Array(shared.bufferTextureWidth * shared.bufferTextureHeight * 4);

  shared.centerAndScaleTexture = new THREE.DataTexture(
    shared.centerAndScaleData,
    shared.bufferTextureWidth,
    shared.bufferTextureHeight,
    THREE.RGBAFormat,
    THREE.FloatType
  );
  shared.centerAndScaleTexture.needsUpdate = true;

  shared.covAndColorTexture = new THREE.DataTexture(
    shared.covAndColorData,
    shared.bufferTextureWidth,
    shared.bufferTextureHeight,
    THREE.RGBAIntegerFormat,
    THREE.UnsignedIntType
  );
  shared.covAndColorTexture.internalFormat = 'RGBA32UI';
  shared.covAndColorTexture.needsUpdate = true;

  return shared;
}

async function lazyLoadSplat(shared) {
  shared.loading = true;
  let bytesDownloaded = 0;
  let bytesProcessed = 0;
  const chunks = [];
  let lastReportedProgress = 0;
  const lengthComputable = shared.totalDownloadBytes !== 0;

  while (true) {
    try {
      const { value, done } = await shared.stream.read();
      if (done) break;
      bytesDownloaded += value.length;

      if (shared.totalDownloadBytes !== undefined) {
        const percent = (bytesDownloaded / shared.totalDownloadBytes) * 100;
        if (shared.onProgress && percent - lastReportedProgress > 1) {
          shared.onProgress(
            new ProgressEvent('progress', {
              lengthComputable,
              loaded: bytesDownloaded,
              total: shared.totalDownloadBytes,
            })
          );
          lastReportedProgress = percent;
        }
      }

      chunks.push(value);
      const bytesRemains = bytesDownloaded - bytesProcessed;
      if (shared.totalDownloadBytes !== undefined && bytesRemains > shared.rowLength * shared.chunkSize) {
        const vertexCount = Math.floor(bytesRemains / shared.rowLength);
        const concatenated = new Uint8Array(bytesRemains);
        let offset = 0;
        for (const chunk of chunks) {
          concatenated.set(chunk, offset);
          offset += chunk.length;
        }
        chunks.length = 0;
        if (bytesRemains > vertexCount * shared.rowLength) {
          const extra = new Uint8Array(bytesRemains - vertexCount * shared.rowLength);
          extra.set(concatenated.subarray(bytesRemains - extra.length, bytesRemains), 0);
          chunks.push(extra);
        }
        const buffer = new Uint8Array(vertexCount * shared.rowLength);
        buffer.set(concatenated.subarray(0, buffer.byteLength), 0);
        const matrices = pushSplatBuffer(shared, buffer.buffer, vertexCount);
        shared.worker.postMessage(
          {
            method: 'push',
            src: shared.url,
            length: shared.numVertices * 16,
            matrices: matrices.buffer,
          },
          [matrices.buffer]
        );
        bytesProcessed += vertexCount * shared.rowLength;
      }
    } catch (error) {
      console.error(error);
      break;
    }
  }

  if (bytesDownloaded - bytesProcessed > 0) {
    const concatenated = new Uint8Array(chunks.reduce((acc, c) => acc + c.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
      concatenated.set(chunk, offset);
      offset += chunk.length;
    }
    const numVertices = Math.floor(concatenated.byteLength / shared.rowLength);
    if (numVertices > 0) {
      const matrices = pushSplatBuffer(shared, concatenated.buffer, numVertices);
      shared.worker.postMessage(
        {
          method: 'push',
          src: shared.url,
          length: shared.numVertices * 16,
          matrices: matrices.buffer,
        },
        [matrices.buffer]
      );
    }
  }

  shared.loaded = true;
  shared.manager.itemEnd(shared.url);
}

function updateSplat(camera, shared, target, hashed) {
  if (!target) return;
  camera.updateMatrixWorld();
  shared.gl.getCurrentViewport(target.viewport);
  target.material.viewport.x = target.viewport.z;
  target.material.viewport.y = target.viewport.w;
  target.material.focal = (target.viewport.w / 2.0) * Math.abs(camera.projectionMatrix.elements[5]);

  if (target.ready) {
    if (hashed && target.sorted) return;
    target.ready = false;
    const view = new Float32Array([
      target.modelViewMatrix.elements[2],
      -target.modelViewMatrix.elements[6],
      target.modelViewMatrix.elements[10],
      target.modelViewMatrix.elements[14],
    ]);
    shared.worker.postMessage(
      {
        method: 'sort',
        src: shared.url,
        key: target.uuid,
        view: view.buffer,
        hashed,
      },
      [view.buffer]
    );
    if (hashed && shared.loaded) target.sorted = true;
  }
}

function connectSplat(shared, target) {
  if (!shared.loading) lazyLoadSplat(shared);
  target.ready = false;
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
      geometry.attributes.splatIndex.set(indexes);
      geometry.attributes.splatIndex.needsUpdate = true;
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
    shared.worker.removeEventListener('message', listener);
    geometry.dispose();
  };
}

function pushSplatBuffer(shared, buffer, vertexCount) {
  const context = shared.gl.getContext();
  if (shared.loadedVertexCount + vertexCount > shared.maxVertexes) {
    vertexCount = shared.maxVertexes - shared.loadedVertexCount;
  }
  if (vertexCount <= 0) throw new Error('Failed to parse splat buffer');

  const u_buffer = new Uint8Array(buffer);
  const f_buffer = new Float32Array(buffer);
  const matrices = new Float32Array(vertexCount * 16);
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
    quat.invert();

    center.set(f_buffer[8 * i + 0], f_buffer[8 * i + 1], -f_buffer[8 * i + 2]);
    scale.set(f_buffer[8 * i + 3 + 0], f_buffer[8 * i + 3 + 1], f_buffer[8 * i + 3 + 2]);

    mtx.makeRotationFromQuaternion(quat);
    mtx.transpose();
    mtx.scale(scale);
    mtxT.copy(mtx);
    mtx.transpose();
    mtx.premultiply(mtxT);
    mtx.setPosition(center);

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

    mtx.elements[15] = (Math.max(scale.x, scale.y, scale.z) * u_buffer[32 * i + 24 + 3]) / 255.0;
    for (let j = 0; j < 16; j++) matrices[i * 16 + j] = mtx.elements[j];
  }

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
      shared.gl.resetState();
    } else {
      shared.centerAndScaleTexture.needsUpdate = true;
      shared.covAndColorTexture.needsUpdate = true;
    }
    shared.loadedVertexCount += width * height;
    remaining -= width * height;
  }

  return matrices;
}

export default function OfficeSplat({
  src,
  toneMapped = false,
  alphaTest = 0,
  alphaHash = false,
  chunkSize = 50000,
  blurFloor = 0.12,
  ...props
}) {
  const ref = useRef(null);
  const gl = useThree((state) => state.gl);
  const camera = useThree((state) => state.camera);

  const shared = useLoader(SharpSplatLoader, src, (loader) => {
    loader.gl = gl;
    loader.chunkSize = chunkSize;
  });

  useLayoutEffect(() => shared.connect(ref.current), [shared, src]);
  useFrame(() => shared.update(ref.current, camera, alphaHash));

  useEffect(() => {
    return () => {
      // Textures/worker are cached by useLoader across re-mounts of the same src,
      // so geometry cleanup happens in connectSplat's disposer.
    };
  }, []);

  return (
    <mesh ref={ref} frustumCulled={false} {...props}>
      <sharpSplatMaterial
        key={`${src}/${alphaTest}/${alphaHash}/${blurFloor}`}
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
