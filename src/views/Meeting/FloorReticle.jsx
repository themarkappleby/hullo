import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';

const FLOOR_Y_OFFSET = 0.018;

// 3D floor hover reticle & click-destination ring for Point & Click navigation.
// Driven by refs in useFrame for zero React re-renders during mouse movement.
// Uses renderOrder=9 + depthWrite=false so it sits crisply over floor Gaussian splats.
export default function FloorReticle({ hoverRef, destinationRef, visible }) {
  const hoverGroupRef = useRef(null);
  const hoverOuterMatRef = useRef(null);
  const hoverFillMatRef = useRef(null);
  const destGroupRef = useRef(null);
  const destRingMatRef = useRef(null);
  const destPulseRef = useRef(null);
  const destPulseMatRef = useRef(null);
  const smoothPosRef = useRef({ x: 0, y: 0, z: 0, initialized: false });
  const hoverOpacityRef = useRef(0);

  useFrame((state, rawDelta) => {
    const delta = Math.min(0.05, rawDelta);
    const t = state.clock.elapsedTime;

    // 1. Hover reticle smoothly tracks valid floor point under cursor
    const hover = hoverRef?.current;
    const showHover = Boolean(visible && hover?.active);
    const targetOpacity = showHover ? 1 : 0;
    hoverOpacityRef.current += (targetOpacity - hoverOpacityRef.current) * (1 - Math.exp(-18 * delta));

    if (hoverGroupRef.current) {
      if (showHover) {
        const sp = smoothPosRef.current;
        if (!sp.initialized) {
          sp.x = hover.x;
          sp.y = hover.y;
          sp.z = hover.z;
          sp.initialized = true;
        } else {
          const k = 1 - Math.exp(-26 * delta);
          sp.x += (hover.x - sp.x) * k;
          sp.y += (hover.y - sp.y) * k;
          sp.z += (hover.z - sp.z) * k;
        }
        hoverGroupRef.current.position.set(sp.x, sp.y + FLOOR_Y_OFFSET, sp.z);
        // Subtle scale compensation with camera distance so the ring stays easy to read across the room
        const camDist = state.camera.position.distanceTo(hoverGroupRef.current.position);
        const distScale = Math.min(1.45, Math.max(0.75, 0.72 + camDist * 0.11));
        const breathe = 1 + Math.sin(t * 3.5) * 0.025;
        hoverGroupRef.current.scale.setScalar(distScale * breathe);
      } else if (hoverOpacityRef.current < 0.02) {
        smoothPosRef.current.initialized = false;
      }

      hoverGroupRef.current.visible = hoverOpacityRef.current > 0.015;
      if (hoverOuterMatRef.current) hoverOuterMatRef.current.opacity = hoverOpacityRef.current * 0.92;
      if (hoverFillMatRef.current) hoverFillMatRef.current.opacity = hoverOpacityRef.current * 0.16;
    }

    // 2. Clicked destination marker + expanding ripple pulse
    const dest = destinationRef?.current;
    if (destGroupRef.current) {
      const showDest = Boolean(visible && dest?.active);
      destGroupRef.current.visible = showDest;
      if (showDest) {
        destGroupRef.current.position.set(dest.x, dest.y + FLOOR_Y_OFFSET + 0.002, dest.z);
        const pulseAge = (t - dest.startedAt) % 0.9;
        const p = Math.min(1, Math.max(0, pulseAge / 0.9));
        if (destPulseRef.current) {
          const s = 0.85 + p * 0.9;
          destPulseRef.current.scale.setScalar(s);
        }
        if (destPulseMatRef.current) {
          destPulseMatRef.current.opacity = (1 - p) * 0.75;
        }
        if (destRingMatRef.current) {
          destRingMatRef.current.opacity = 0.92;
        }
      }
    }
  });

  return (
    <>
      {/* Hover ring showing where clicking will move you */}
      <group ref={hoverGroupRef} visible={false} rotation={[-Math.PI / 2, 0, 0]}>
        <mesh renderOrder={9}>
          <circleGeometry args={[0.175, 48]} />
          <meshBasicMaterial
            ref={hoverFillMatRef}
            color="#ffffff"
            transparent
            opacity={0}
            depthTest={true}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
        <mesh renderOrder={9}>
          <ringGeometry args={[0.175, 0.22, 48]} />
          <meshBasicMaterial
            ref={hoverOuterMatRef}
            color="#ffffff"
            transparent
            opacity={0}
            depthTest={true}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* Active click destination ring + ripple pulse */}
      <group ref={destGroupRef} visible={false} rotation={[-Math.PI / 2, 0, 0]}>
        <mesh renderOrder={9}>
          <ringGeometry args={[0.15, 0.20, 48]} />
          <meshBasicMaterial
            ref={destRingMatRef}
            color="#38bdf8"
            transparent
            opacity={0.92}
            depthTest={true}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
        <mesh ref={destPulseRef} renderOrder={9}>
          <ringGeometry args={[0.18, 0.215, 48]} />
          <meshBasicMaterial
            ref={destPulseMatRef}
            color="#38bdf8"
            transparent
            opacity={0.6}
            depthTest={true}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      </group>
    </>
  );
}
