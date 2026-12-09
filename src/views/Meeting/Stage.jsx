import { Suspense } from 'react';
import { Splat } from '@react-three/drei';

export const OFFICE_SPLAT_URL = '/models/office.splat';
export const OFFICE_COLLIDER_URL = '/models/office-collider.glb';
export const SCENE_SCALE = 1.1314163;
export const SCENE_GROUND_OFFSET = 1.375;

export default function Stage() {
  return (
    <>
      <color attach="background" args={['#18181b']} />
      <ambientLight intensity={0.8} />
      <directionalLight
        intensity={0.8}
        position={[10, 15, 10]}
      />
      <Suspense fallback={null}>
        <Splat
          src={OFFICE_SPLAT_URL}
          position={[0, SCENE_GROUND_OFFSET, 0]}
          scale={SCENE_SCALE}
          chunkSize={25000}
        />
      </Suspense>
    </>
  );
}
