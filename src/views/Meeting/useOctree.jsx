import { useMemo } from 'react'
import * as THREE from 'three'
import { Octree } from 'three/examples/jsm/math/Octree'

export default function useOctree(
  scene,
  {
    position = [0, 0, 0],
    rotation = [0, 0, 0],
    scale = 1,
    boxes = null,
    safetyFloor = null,
  } = {}
) {
  const [px, py, pz] = position;
  const [rx, ry, rz] = rotation;
  const floorY = safetyFloor?.y ?? null;
  const floorWidth = safetyFloor?.width ?? 14;
  const floorDepth = safetyFloor?.depth ?? 14;
  const floorCenterX = safetyFloor?.centerX ?? 0;
  const floorCenterZ = safetyFloor?.centerZ ?? 0;

  const octree = useMemo(() => {
    const root = new THREE.Group();

    if (scene) {
      const collider = scene.clone(true);
      collider.position.set(px, py, pz);
      collider.rotation.set(rx, ry, rz);
      collider.scale.setScalar(scale);
      root.add(collider);
    }

    if (Array.isArray(boxes) && boxes.length > 0) {
      for (const box of boxes) {
        const [minX, minY, minZ] = box.min;
        const [maxX, maxY, maxZ] = box.max;
        const sx = maxX - minX;
        const sy = maxY - minY;
        const sz = maxZ - minZ;
        if (sx <= 0 || sy <= 0 || sz <= 0) continue;
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz));
        mesh.position.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
        root.add(mesh);
      }
    }

    // Continuous world-space floor plane at the room's ground elevation.
    if (floorY !== null) {
      const floorGeometry = new THREE.PlaneGeometry(floorWidth, floorDepth, 14, 14);
      const floorMesh = new THREE.Mesh(floorGeometry);
      floorMesh.rotation.x = -Math.PI / 2;
      floorMesh.position.set(floorCenterX, floorY, floorCenterZ);
      root.add(floorMesh);
    }

    root.updateMatrixWorld(true);
    return new Octree().fromGraphNode(root);
  }, [scene, px, py, pz, rx, ry, rz, scale, boxes, floorY, floorWidth, floorDepth, floorCenterX, floorCenterZ]);

  return octree;
}
