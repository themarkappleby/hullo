import { Suspense } from 'react';
import OfficeSplat from './OfficeSplat';

export const OFFICE_SPLAT_URL = '/models/office.splat';
export const OFFICE_SPLAT_VERTICES = 427138;
export const OFFICE_COLLIDER_URL = '/models/office-collider.glb';
export const SCENE_SCALE = 1.1314163;
export const SCENE_GROUND_OFFSET = 1.375;

// Verified placement of the wall-mounted TV on the SE wall of office.splat
// Offset +4cm further forward along the inward normal (0.135m from wall) so it clears >99.5% of TV splats
export const TV_CONFIG = {
  position: [0.9202, 1.565, 0.3699],
  rotation: [0, -2.24449, 0],
  normal: [-0.7815, 0, -0.6239],
  tangent: [-0.6239, 0, 0.7815],
  width: 2.17,
  height: 1.21,
  proximityPerpDistance: 2.6,
  proximityCloseDistance: 1.65,
  proximityLateralHalfWidth: 1.85,
};

export default function Stage({
  cullThreshold = 0.00001,
  blurFloor = 0.10,
  onSplatProgress = null,
  onSplatLoaded = null,
}) {
  return (
    <>
      <color attach="background" args={['#18181b']} />
      <ambientLight intensity={0.8} />
      <directionalLight
        intensity={0.8}
        position={[10, 15, 10]}
      />
      <Suspense fallback={null}>
        <OfficeSplat
          src={OFFICE_SPLAT_URL}
          expectedVertices={OFFICE_SPLAT_VERTICES}
          position={[0, SCENE_GROUND_OFFSET, 0]}
          scale={SCENE_SCALE}
          chunkSize={65536}
          blurFloor={blurFloor}
          cullThreshold={cullThreshold}
          onLoadProgress={onSplatProgress}
          onLoaded={onSplatLoaded}
        />
      </Suspense>
    </>
  );
}
