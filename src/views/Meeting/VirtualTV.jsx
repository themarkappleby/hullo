import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { TV_CONFIG } from './Stage';
import playVideo from '../../helpers/playVideo';

const BORDER_THICKNESS = 0.024;

function createStandbyTexture(isNearTV, maxAnisotropy) {
  const canvas = document.createElement('canvas');
  canvas.width = 1920;
  canvas.height = 1080;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Sleek dark-glass TV display background
  const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  grad.addColorStop(0, '#0b1019');
  grad.addColorStop(1, '#111827');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle inner hairline frame
  ctx.strokeStyle = isNearTV ? 'rgba(56, 189, 248, 0.55)' : 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 6;
  ctx.strokeRect(36, 36, canvas.width - 72, canvas.height - 72);

  // Center icon & title
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = isNearTV ? '#38bdf8' : 'rgba(226, 232, 240, 0.72)';
  ctx.font = '600 80px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('Hullo TV', canvas.width / 2, canvas.height / 2 - 64);

  ctx.fillStyle = isNearTV ? '#f8fafc' : 'rgba(148, 163, 184, 0.78)';
  ctx.font = '500 48px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(
    isNearTV ? 'Press [E] to share your screen' : 'Walk up & press [E] to share your screen',
    canvas.width / 2,
    canvas.height / 2 + 50
  );

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = maxAnisotropy;
  return texture;
}

export default function VirtualTV({ screenStream, isLocalShare, isNearTV, viewerDistance }) {
  const gl = useThree((state) => state.gl);
  const maxAnisotropy = useMemo(() => gl.capabilities.getMaxAnisotropy(), [gl]);
  const [videoDimensions, setVideoDimensions] = useState(null);
  const [videoTexture, setVideoTexture] = useState(null);
  const videoElRef = useRef(null);

  const standbyTexture = useMemo(
    () => createStandbyTexture(isNearTV, maxAnisotropy),
    [isNearTV, maxAnisotropy]
  );
  useEffect(() => {
    return () => {
      standbyTexture?.dispose();
    };
  }, [standbyTexture]);

  useEffect(() => {
    if (!screenStream) {
      if (videoElRef.current) {
        videoElRef.current.pause();
        videoElRef.current.srcObject = null;
        videoElRef.current.remove();
        videoElRef.current = null;
      }
      setVideoTexture((prev) => {
        prev?.dispose();
        return null;
      });
      setVideoDimensions(null);
      return;
    }

    const video = document.createElement('video');
    video.srcObject = screenStream;
    video.autoplay = true;
    video.playsInline = true;
    video.muted = !!isLocalShare;
    // Keep rendered off-screen (not display:none) so browsers don't pause playback
    video.style.position = 'fixed';
    video.style.top = '-9999px';
    video.style.left = '-9999px';
    video.style.width = '1px';
    video.style.height = '1px';
    video.style.opacity = '0.001';
    video.style.pointerEvents = 'none';
    document.body.appendChild(video);
    videoElRef.current = video;

    const updateDimensions = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setVideoDimensions({ width: video.videoWidth, height: video.videoHeight });
      }
    };

    const resumePlayback = () => {
      const hasLiveTrack = screenStream.getTracks().some((t) => t.readyState === 'live');
      if (hasLiveTrack && video.paused) {
        playVideo(video);
      }
    };

    const onVisibilityChange = () => {
      if (!document.hidden) resumePlayback();
    };

    video.addEventListener('loadedmetadata', updateDimensions);
    video.addEventListener('resize', updateDimensions);
    video.addEventListener('pause', resumePlayback);
    video.addEventListener('stalled', resumePlayback);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', resumePlayback);

    playVideo(video);
    updateDimensions();

    const texture = new THREE.VideoTexture(video);
    texture.colorSpace = THREE.SRGBColorSpace;
    // Enable mipmaps + max anisotropic filtering so angled text on the shared screen stays razor-sharp
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.anisotropy = maxAnisotropy;
    setVideoTexture((prev) => {
      prev?.dispose();
      return texture;
    });

    return () => {
      video.removeEventListener('loadedmetadata', updateDimensions);
      video.removeEventListener('resize', updateDimensions);
      video.removeEventListener('pause', resumePlayback);
      video.removeEventListener('stalled', resumePlayback);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', resumePlayback);
      video.pause();
      video.srcObject = null;
      video.remove();
      videoElRef.current = null;
      texture.dispose();
    };
  }, [screenStream, isLocalShare, maxAnisotropy]);

  // Adjust remote screen-share audio volume spatially based on distance from the TV
  useEffect(() => {
    const video = videoElRef.current;
    if (!video) return;
    if (isLocalShare) {
      video.muted = true;
      return;
    }
    video.muted = false;
    if (Number.isFinite(viewerDistance)) {
      video.volume = Math.min(Math.max((15 - viewerDistance) / 10, 0.05), 1);
    }
  }, [isLocalShare, viewerDistance, screenStream]);

  // Fit incoming screen video cleanly inside TV_CONFIG dimensions without stretching
  const fittedSize = useMemo(() => {
    const tvW = TV_CONFIG.width;
    const tvH = TV_CONFIG.height;
    if (!videoDimensions || !videoDimensions.width || !videoDimensions.height) {
      return [tvW, tvH];
    }
    const tvAspect = tvW / tvH;
    const vidAspect = videoDimensions.width / videoDimensions.height;
    if (vidAspect > tvAspect) {
      return [tvW, tvW / vidAspect];
    }
    return [tvH * vidAspect, tvH];
  }, [videoDimensions]);

  return (
    <group position={TV_CONFIG.position} rotation={TV_CONFIG.rotation}>
      {videoTexture ? (
        <>
          {/* Matte black backing inside bezel for letterbox/pillarbox; render after splats so no splat ever intersects */}
          <mesh position={[0, 0, 0]} renderOrder={10}>
            <planeGeometry args={[TV_CONFIG.width, TV_CONFIG.height]} />
            <meshBasicMaterial
              color="#09090b"
              transparent
              opacity={1}
              depthTest={true}
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>
          {/* Active shared screen */}
          <mesh position={[0, 0, 0.003]} renderOrder={11}>
            <planeGeometry args={fittedSize} />
            <meshBasicMaterial
              map={videoTexture}
              transparent
              opacity={1}
              depthTest={true}
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>
        </>
      ) : (
        /* Solid dark-glass standby display rendered cleanly after Gaussian splats so no splats bleed through */
        <mesh position={[0, 0, 0.002]} renderOrder={10}>
          <planeGeometry args={[TV_CONFIG.width, TV_CONFIG.height]} />
          <meshBasicMaterial
            map={standbyTexture}
            transparent
            opacity={1}
            depthTest={true}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      )}

      {/* Glowing bezel highlight when standing near the TV */}
      {isNearTV && (
        <group position={[0, 0, 0.006]}>
          <mesh position={[0, TV_CONFIG.height / 2 + BORDER_THICKNESS / 2, 0]} renderOrder={12}>
            <planeGeometry args={[TV_CONFIG.width + BORDER_THICKNESS * 2, BORDER_THICKNESS]} />
            <meshBasicMaterial
              color={screenStream ? '#22c55e' : '#38bdf8'}
              transparent
              opacity={0.95}
              depthTest={true}
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>
          <mesh position={[0, -(TV_CONFIG.height / 2 + BORDER_THICKNESS / 2), 0]} renderOrder={12}>
            <planeGeometry args={[TV_CONFIG.width + BORDER_THICKNESS * 2, BORDER_THICKNESS]} />
            <meshBasicMaterial
              color={screenStream ? '#22c55e' : '#38bdf8'}
              transparent
              opacity={0.95}
              depthTest={true}
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>
          <mesh position={[-(TV_CONFIG.width / 2 + BORDER_THICKNESS / 2), 0, 0]} renderOrder={12}>
            <planeGeometry args={[BORDER_THICKNESS, TV_CONFIG.height]} />
            <meshBasicMaterial
              color={screenStream ? '#22c55e' : '#38bdf8'}
              transparent
              opacity={0.95}
              depthTest={true}
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>
          <mesh position={[TV_CONFIG.width / 2 + BORDER_THICKNESS / 2, 0, 0]} renderOrder={12}>
            <planeGeometry args={[BORDER_THICKNESS, TV_CONFIG.height]} />
            <meshBasicMaterial
              color={screenStream ? '#22c55e' : '#38bdf8'}
              transparent
              opacity={0.95}
              depthTest={true}
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>
        </group>
      )}
    </group>
  );
}
