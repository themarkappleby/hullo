import { useMemo } from 'react'
import * as THREE from 'three'
import { Octree } from 'three/examples/jsm/math/Octree'

export default function useOctree(
  scene,
  {
    position = [0, 0, 0],
    rotation = [0, 0, 0],
    scale = 1,
    safetyFloor = null,
  } = {}
) {
  const [px, py, pz] = position;
  const [rx, ry, rz] = rotation;
  const floorY = safetyFloor?.y ?? null;
  const floorWidth = safetyFloor?.width ?? 14;
  const floorDepth = safetyFloor?.depth ?? 14;
  const floorCenterX = safetyFloor?.centerX ?? 0;
  const floorCenterZ = safetyFloor?.centerZ ?? -3;

  const octree = useMemo(() => {
    const root = new THREE.Group();

    const collider = scene.clone(true);
    collider.position.set(px, py, pz);
    collider.rotation.set(rx, ry, rz);
    collider.scale.setScalar(scale);
    root.add(collider);

    // Seal any reconstructed-mesh floor holes (such as occluded gaps behind the desk)
    // with a continuous world-space floor plane at the room's ground elevation.
    if (floorY !== null) {
      const floorGeometry = new THREE.PlaneGeometry(floorWidth, floorDepth, 14, 14);
      const floorMesh = new THREE.Mesh(floorGeometry);
      floorMesh.rotation.x = -Math.PI / 2;
      floorMesh.position.set(floorCenterX, floorY, floorCenterZ);
      root.add(floorMesh);
    }

    root.updateMatrixWorld(true);
    return new Octree().fromGraphNode(root);
  }, [scene, px, py, pz, rx, ry, rz, scale, floorY, floorWidth, floorDepth, floorCenterX, floorCenterZ]);

  return octree;
}
