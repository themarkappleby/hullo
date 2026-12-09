import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { TV_CONFIG } from './Stage';
import playVideo from '../../helpers/playVideo';

const BORDER_THICKNESS = 0.025;

export default function VirtualTV({ screenStream, isLocalShare, isNearTV, viewerDistance }) {
  const [videoDimensions, setVideoDimensions] = useState(null);
  const [videoTexture, setVideoTexture] = useState(null);
  const videoElRef = useRef(null);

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
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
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
  }, [screenStream, isLocalShare]);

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

  const showHighlight = isNearTV;

  return (
    <group position={TV_CONFIG.position} rotation={TV_CONFIG.rotation}>
      {videoTexture && (
        <>
          {/* Matte black backing inside bezel for letterbox/pillarbox */}
          <mesh position={[0, 0, 0]}>
            <planeGeometry args={[TV_CONFIG.width, TV_CONFIG.height]} />
            <meshBasicMaterial color="#09090b" toneMapped={false} />
          </mesh>
          {/* Active shared screen */}
          <mesh position={[0, 0, 0.003]}>
            <planeGeometry args={fittedSize} />
            <meshBasicMaterial map={videoTexture} toneMapped={false} />
          </mesh>
        </>
      )}

      {/* Subtle interactive bezel highlight when standing near the TV */}
      {showHighlight && (
        <group position={[0, 0, 0.006]}>
          <mesh position={[0, TV_CONFIG.height / 2 + BORDER_THICKNESS / 2, 0]}>
            <planeGeometry args={[TV_CONFIG.width + BORDER_THICKNESS * 2, BORDER_THICKNESS]} />
            <meshBasicMaterial color={screenStream ? '#22c55e' : '#38bdf8'} transparent opacity={0.85} toneMapped={false} />
          </mesh>
          <mesh position={[0, -(TV_CONFIG.height / 2 + BORDER_THICKNESS / 2), 0]}>
            <planeGeometry args={[TV_CONFIG.width + BORDER_THICKNESS * 2, BORDER_THICKNESS]} />
            <meshBasicMaterial color={screenStream ? '#22c55e' : '#38bdf8'} transparent opacity={0.85} toneMapped={false} />
          </mesh>
          <mesh position={[-(TV_CONFIG.width / 2 + BORDER_THICKNESS / 2), 0, 0]}>
            <planeGeometry args={[BORDER_THICKNESS, TV_CONFIG.height]} />
            <meshBasicMaterial color={screenStream ? '#22c55e' : '#38bdf8'} transparent opacity={0.85} toneMapped={false} />
          </mesh>
          <mesh position={[TV_CONFIG.width / 2 + BORDER_THICKNESS / 2, 0, 0]}>
            <planeGeometry args={[BORDER_THICKNESS, TV_CONFIG.height]} />
            <meshBasicMaterial color={screenStream ? '#22c55e' : '#38bdf8'} transparent opacity={0.85} toneMapped={false} />
          </mesh>
        </group>
      )}
    </group>
  );
}
