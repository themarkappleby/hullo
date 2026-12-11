import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import playVideo from '../../helpers/playVideo';

// Matches LocalParticipant spawn eye position: (-0.75, RADIUS 0.35 + HEIGHT 1.30 = 1.65, -0.5)
const AVATAR_POS = new THREE.Vector3(-0.75, 1.65, -0.5);
const SHADOW_HEIGHT = 1.64;

// Landing camera sits on the open office carpet in front of the avatar (-Z),
// looking slightly to the right (-X in world space when facing +Z) so the 3D avatar
// is framed cleanly on the left side of the viewport while the white UI card sits on the right.
const LANDING_CAM_OFFSET = new THREE.Vector3(0.14, -0.02, -1.86);
const LANDING_CAM_POS = AVATAR_POS.clone().add(LANDING_CAM_OFFSET);
const LANDING_LOOK_TARGET = new THREE.Vector3(-1.56, 1.62, -0.50);
const MEETING_LOOK_TARGET = new THREE.Vector3(-0.75, 1.65, -5.0);

const START_RADIUS = Math.hypot(LANDING_CAM_OFFSET.x, LANDING_CAM_OFFSET.z);
const START_ANGLE = Math.atan2(LANDING_CAM_OFFSET.x, LANDING_CAM_OFFSET.z); // ~+3.06 rad (in front)
const TRANSITION_DURATION_SEC = 1.15;
const AVATAR_IDLE_YAW = -0.22; // Slight 3/4 turn toward the viewer/card so 3D form reads clearly

function createPlaceholderTexture(maxAnisotropy = 4) {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  grad.addColorStop(0, '#111827');
  grad.addColorStop(1, '#1f2937');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle camera icon circle
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(canvas.width / 2, canvas.height / 2 - 72, 64, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 36px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('Allow camera & mic', canvas.width / 2, canvas.height / 2 + 42);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.52)';
  ctx.font = '400 28px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('to preview your avatar', canvas.width / 2, canvas.height / 2 + 94);

  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = maxAnisotropy;
  return texture;
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export default function LandingAvatarScene({ phase, stream, onTransitionComplete }) {
  const { camera, gl } = useThree();
  const gltf = useGLTF('/models/participant.glb');

  const avatarMeshRef = useRef(null);
  const avatarMatRef = useRef(null);
  const shadowMatRef = useRef(null);

  const [videoTexture, setVideoTexture] = useState(null);
  const maxAnisotropy = useMemo(() => gl.capabilities.getMaxAnisotropy(), [gl]);
  const placeholderTexture = useMemo(() => createPlaceholderTexture(maxAnisotropy), [maxAnisotropy]);

  // Pre-allocated math objects for zero per-frame allocations
  const startQuat = useMemo(() => {
    const m = new THREE.Matrix4().lookAt(LANDING_CAM_POS, LANDING_LOOK_TARGET, new THREE.Vector3(0, 1, 0));
    return new THREE.Quaternion().setFromRotationMatrix(m);
  }, []);
  const endQuat = useMemo(() => {
    const m = new THREE.Matrix4().lookAt(AVATAR_POS, MEETING_LOOK_TARGET, new THREE.Vector3(0, 1, 0));
    return new THREE.Quaternion().setFromRotationMatrix(m);
  }, []);
  const midQuat = useMemo(() => {
    // At mid-swing (open +X side of avatar), look smoothly across toward the office ahead
    const midPos = new THREE.Vector3(
      AVATAR_POS.x + Math.sin(START_ANGLE * 0.5) * START_RADIUS * 0.45,
      AVATAR_POS.y,
      AVATAR_POS.z + Math.cos(START_ANGLE * 0.5) * START_RADIUS * 0.45
    );
    const midTarget = new THREE.Vector3(-1.1, 1.63, -2.6);
    const m = new THREE.Matrix4().lookAt(midPos, midTarget, new THREE.Vector3(0, 1, 0));
    return new THREE.Quaternion().setFromRotationMatrix(m);
  }, []);
  const tmpQuat = useMemo(() => new THREE.Quaternion(), []);
  const tmpQuatA = useMemo(() => new THREE.Quaternion(), []);
  const tmpQuatB = useMemo(() => new THREE.Quaternion(), []);

  const transitionRef = useRef({ active: false, elapsed: 0, finished: false });

  useEffect(() => {
    return () => {
      placeholderTexture?.dispose();
    };
  }, [placeholderTexture]);

  // Attach live webcam stream to an off-screen video element -> VideoTexture on participant.glb
  useEffect(() => {
    if (!stream) {
      setVideoTexture((prev) => {
        prev?.dispose();
        return null;
      });
      return;
    }

    const video = document.createElement('video');
    video.srcObject = stream;
    video.autoplay = true;
    video.playsInline = true;
    video.muted = true;
    video.style.position = 'fixed';
    video.style.top = '-9999px';
    video.style.left = '-9999px';
    video.style.width = '16px';
    video.style.height = '16px';
    video.style.opacity = '0.001';
    video.style.pointerEvents = 'none';
    document.body.appendChild(video);
    playVideo(video);

    const texture = new THREE.VideoTexture(video);
    texture.flipY = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    // Mirror horizontally so the self-preview feels natural like a mirror
    texture.wrapS = THREE.RepeatWrapping;
    texture.repeat.x = -1;
    texture.offset.x = 1;

    setVideoTexture((prev) => {
      prev?.dispose();
      return texture;
    });

    return () => {
      video.pause();
      video.srcObject = null;
      video.remove();
      texture.dispose();
    };
  }, [stream]);

  // Set initial landing camera pose immediately on mount
  useEffect(() => {
    if (phase === 'landing') {
      camera.position.copy(LANDING_CAM_POS);
      camera.quaternion.copy(startQuat);
      transitionRef.current = { active: false, elapsed: 0, finished: false };
    } else if (phase === 'transitioning') {
      transitionRef.current = { active: true, elapsed: 0, finished: false };
    }
  }, [phase, camera, startQuat]);

  useFrame((_, rawDelta) => {
    const delta = Math.min(0.05, rawDelta);

    if (phase === 'landing') {
      if (avatarMeshRef.current) {
        avatarMeshRef.current.position.copy(AVATAR_POS);
        avatarMeshRef.current.rotation.set(0, AVATAR_IDLE_YAW, 0);
      }
      camera.position.copy(LANDING_CAM_POS);
      camera.quaternion.copy(startQuat);
      return;
    }

    if (phase === 'transitioning') {
      const tr = transitionRef.current;
      if (tr.finished) return;

      tr.elapsed += delta;
      const linearP = Math.min(1, tr.elapsed / TRANSITION_DURATION_SEC);
      const e = easeInOutCubic(linearP);

      // Wide orbital swing around the avatar's open +X side from front (-Z) into the avatar's eyes
      const angle = START_ANGLE * (1 - e);
      const radius = START_RADIUS * Math.cos(e * Math.PI * 0.5);
      camera.position.set(
        AVATAR_POS.x + Math.sin(angle) * radius,
        THREE.MathUtils.lerp(LANDING_CAM_POS.y, AVATAR_POS.y, e),
        AVATAR_POS.z + Math.cos(angle) * radius
      );

      // Quadratic Bezier quaternion slerp: startQuat -> midQuat -> endQuat (smooth 180 deg turn)
      tmpQuatA.copy(startQuat).slerp(midQuat, e);
      tmpQuatB.copy(midQuat).slerp(endQuat, e);
      tmpQuat.copy(tmpQuatA).slerp(tmpQuatB, e);
      camera.quaternion.copy(tmpQuat);

      // Gently straighten the avatar toward -Z and dissolve it cleanly before entering its eyes
      if (avatarMeshRef.current) {
        avatarMeshRef.current.position.copy(AVATAR_POS);
        avatarMeshRef.current.rotation.set(0, AVATAR_IDLE_YAW * (1 - e), 0);
      }

      const fade = linearP < 0.36 ? 1 : Math.max(0, 1 - (linearP - 0.36) / 0.32);
      if (avatarMatRef.current) {
        avatarMatRef.current.opacity = fade;
        avatarMatRef.current.visible = fade > 0.01;
      }
      if (shadowMatRef.current) {
        shadowMatRef.current.opacity = 0.14 * fade;
      }

      if (linearP >= 1) {
        tr.finished = true;
        camera.position.copy(AVATAR_POS);
        camera.rotation.set(0, 0, 0);
        onTransitionComplete?.();
      }
    }
  });

  const activeMap = videoTexture || placeholderTexture;

  return (
    <group>
      <mesh
        ref={avatarMeshRef}
        geometry={gltf.nodes.Cube.geometry}
        scale={[0.5, 0.5, 0.5]}
        position={[AVATAR_POS.x, AVATAR_POS.y, AVATAR_POS.z]}
        rotation={[0, AVATAR_IDLE_YAW, 0]}
        renderOrder={8}
      >
        <meshBasicMaterial
          ref={avatarMatRef}
          map={activeMap}
          transparent
          opacity={1}
          depthTest={true}
          depthWrite={true}
          toneMapped={false}
        />
      </mesh>

      {/* Ground shadow beneath avatar */}
      <mesh
        rotation={[Math.PI * -0.5, 0, 0]}
        position={[AVATAR_POS.x, AVATAR_POS.y - SHADOW_HEIGHT, AVATAR_POS.z]}
        renderOrder={7}
      >
        <circleGeometry args={[0.32, 24]} />
        <meshBasicMaterial
          ref={shadowMatRef}
          color="#000000"
          opacity={0.14}
          transparent
          depthTest={true}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}
