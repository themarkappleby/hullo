import { Suspense } from 'react';
import OfficeSplat from './OfficeSplat';

export const ROOM_SPLAT_URL = '/models/room.sog';
export const SCENE_SCALE = 1.0;
export const SCENE_GROUND_OFFSET = 1.793;

// Spawn in the open living room facing the wall-mounted TV on the central partition wall
export const ROOM_SPAWN = {
  x: -0.25,
  y: 0.45,
  z: -2.25,
  yaw: -2.42,
};

// World-space collision boxes measured directly from room.sog (floor at y = 0, ceiling at y = 2.80)
export const ROOM_COLLIDER_BOXES = [
  // Outer walls
  { min: [-4.70, 0, -4.75], max: [-4.38, 3.0, 2.40] },  // West wall
  { min: [-4.70, 0, -4.75], max: [-0.05, 3.0, -4.40] }, // North-west wall
  { min: [-0.30, 0, -4.75], max: [0.05, 3.0, -3.75] },  // North step-in wall
  { min: [-0.20, 0, -4.15], max: [4.65, 3.0, -3.82] },  // North-east wall
  { min: [4.32, 0, -4.15], max: [4.65, 3.0, -0.20] },   // East wall (upper)
  { min: [4.02, 0, -0.35], max: [4.65, 3.0, 3.45] },    // East wall (lower)
  { min: [-4.70, 0, 2.22], max: [-0.40, 3.0, 2.55] },   // South-west wall
  { min: [-0.65, 0, 2.22], max: [-0.38, 3.0, 4.70] },   // Stairwell west wall
  { min: [-0.50, 0, 3.05], max: [4.35, 3.0, 3.45] },    // South wall & stairwell block

  // Central TV / media partition wall
  { min: [-1.25, 0, -0.75], max: [2.65, 2.85, 1.25] },

  // Major interior furniture
  { min: [-3.95, 0, -1.75], max: [-2.05, 1.25, 1.20] }, // Dining table & chairs
  { min: [-4.40, 0, -4.42], max: [-1.20, 1.10, -3.72] }, // NW beige sofa & corner plant
  { min: [-4.40, 0, -4.10], max: [-3.55, 1.00, -3.35] }, // NW left armchair
  { min: [-1.20, 0, -4.15], max: [-0.28, 1.00, -2.85] }, // NW right armchair & accent chair
  { min: [-3.15, 0, -3.80], max: [-2.05, 0.70, -3.18] }, // NW coffee table
  { min: [0.55, 0, -3.85], max: [4.35, 1.05, -3.02] },  // NE white sectional (north)
  { min: [3.32, 0, -3.85], max: [4.35, 1.05, -1.35] },  // NE white sectional (east)
  { min: [1.22, 0, -2.75], max: [2.35, 0.70, -1.95] },  // NE coffee table
  { min: [3.50, 0, -1.15], max: [4.25, 1.50, -0.35] },  // East potted plant
  { min: [-4.40, 0, 1.55], max: [-2.35, 1.15, 2.25] },  // SW console table
  { min: [-0.42, 0, 2.55], max: [0.90, 1.50, 3.20] },   // Stairwell potted plants
];

// Placement of the wall-mounted TV recessed into the north face of the central partition wall
// Facing -Z toward the white sectional sofa, seated flush inside the cabinet recess
export const TV_CONFIG = {
  position: [1.065, 1.228, -0.768],
  rotation: [0, Math.PI, 0],
  normal: [0, 0, -1],
  tangent: [1, 0, 0],
  width: 1.63,
  height: 1.09,
  proximityPerpDistance: 2.5,
  proximityCloseDistance: 1.5,
  proximityLateralHalfWidth: 1.55,
};

// Local-space volume spanning the recessed TV glass and its baked glossy-reflection cavity
// (strictly inside the TV niche, well clear of the shelves, wall panels, and south wall at z=+1.21)
const TV_SCREEN_EXCLUDE_BOX = {
  min: [0.24, -1.12, -0.98],
  max: [1.89, -0.01, -0.25],
};

export default function Stage({
  cullThreshold = 0.0012,
  blurFloor = 0.11,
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
          src={ROOM_SPLAT_URL}
          position={[0, SCENE_GROUND_OFFSET, 0]}
          scale={SCENE_SCALE}
          chunkSize={131072}
          blurFloor={blurFloor}
          cullThreshold={cullThreshold}
          excludeBox={TV_SCREEN_EXCLUDE_BOX}
          onLoaded={onSplatLoaded}
        />
      </Suspense>
    </>
  );
}
