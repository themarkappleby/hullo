import { useMemo } from 'react'
import { Octree } from 'three/examples/jsm/math/Octree'

export default function useOctree(scene, { position = [0, 0, 0], rotation = [0, 0, 0], scale = 1 } = {}) {
  const [px, py, pz] = position;
  const [rx, ry, rz] = rotation;
  const octree = useMemo(() => {
    const collider = scene.clone(true);
    collider.position.set(px, py, pz);
    collider.rotation.set(rx, ry, rz);
    collider.scale.setScalar(scale);
    collider.updateMatrixWorld(true);
    return new Octree().fromGraphNode(collider);
  }, [scene, px, py, pz, rx, ry, rz, scale]);

  return octree;
}
