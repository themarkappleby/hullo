/** @jsxImportSource @emotion/react */
import { useRef, useState, useEffect, useCallback, useMemo, Suspense } from 'react';
import { Vector3 } from 'three';
import { Canvas } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import useOctree from './useOctree';
import Stage, {
  OFFICE_COLLIDER_URL,
  SCENE_GROUND_OFFSET,
  SCENE_SCALE,
  TV_CONFIG,
} from './Stage';

// Only preload participant.glb immediately so it never competes with office.splat on initial load;
// office-collider.glb is preloaded right after office.splat finishes streaming.
useGLTF.preload('/models/participant.glb');

function ActiveLocalParticipant(props) {
  const gltf = useGLTF(OFFICE_COLLIDER_URL);
  const octree = useOctree(gltf.scene, {
    position: [0, SCENE_GROUND_OFFSET, 0],
    rotation: [Math.PI, 0, 0],
    scale: SCENE_SCALE,
    safetyFloor: { y: 0, width: 14, depth: 14, centerX: 0, centerZ: -3 },
  });
  return <LocalParticipant {...props} octree={octree} />;
}
import AdaptiveResolution, {
  QUALITY_STORAGE_KEY,
  getInitialAutoTierIndex,
  getStoredQualityMode,
  getTierIndexForMode,
  resolveQualitySettings,
} from './AdaptiveResolution';
import VirtualTV from './VirtualTV';
import LandingAvatarScene from './LandingAvatarScene';
import LocalParticipant from './LocalParticipant';
import RemoteParticipant from './RemoteParticipant';
import calculateDistances from '../../helpers/calculateDistances';
import HUD from './HUD';
import Videos from './Videos';

const VOLUME_DISTANCE_CUTOFF = 15;
const MIN_VOLUME = 0.05;
const NAV_MODE_STORAGE_KEY = 'hullo-nav-mode';

function getStoredNavMode() {
  try {
    const saved = window.localStorage.getItem(NAV_MODE_STORAGE_KEY);
    if (saved === 'click' || saved === 'wasd') return saved;
  } catch (_) {}
  return 'click';
}

const Meeting = ({
  phase = 'meeting',
  localStream = null,
  onTransitionComplete = null,
  onSceneProgress = null,
  onSceneLoaded = null,
  participants,
  setParticipants,
  screenShare,
  setScreenShare,
}) => {
    const isMeetingActive = phase === 'meeting';

    const videos = useRef(null);
    const controlsRef = useRef(null);
    const canvasElRef = useRef(null);
    const [navigationMode, setNavigationMode] = useState(getStoredNavMode);
    const [hasClickInteracted, setHasClickInteracted] = useState(false);
    const [cursorLocked, setCursorLocked] = useState(() => !!document.pointerLockElement);
    const [isRealPointerLocked, setIsRealPointerLocked] = useState(() => !!document.pointerLockElement);
    const [isNearTV, setIsNearTV] = useState(false);
    const [tvDistance, setTvDistance] = useState(Infinity);
    const [qualityMode, setQualityMode] = useState(getStoredQualityMode);
    const [autoTierIndex, setAutoTierIndex] = useState(getInitialAutoTierIndex);
    const [splatLoaded, setSplatLoaded] = useState(false);
    const [currentFps, setCurrentFps] = useState(null);
    const isNearTVRef = useRef(false);
    const lastTvDistRef = useRef(Infinity);
    const previewScreenStreamRef = useRef(null);
    const cameraForwardRef = useRef(new Vector3());

    const hasActiveScreenShare = Boolean(screenShare?.stream);
    const activeTierIndex = getTierIndexForMode(qualityMode, autoTierIndex);
    const qualitySettings = useMemo(
      () => resolveQualitySettings(activeTierIndex, { preserveFullDpr: hasActiveScreenShare }),
      [activeTierIndex, hasActiveScreenShare]
    );

    const handleSplatLoaded = useCallback(() => {
      setSplatLoaded(true);
      onSceneLoaded?.();
      // Quietly warm the collider mesh in the background once the splat finishes streaming
      useGLTF.preload(OFFICE_COLLIDER_URL);
    }, [onSceneLoaded]);

    const handleSelectQualityMode = useCallback((mode) => {
      setQualityMode(mode);
      try {
        window.localStorage.setItem(QUALITY_STORAGE_KEY, mode);
      } catch (_) {}
    }, []);

    // Keep cursorLocked synced with real browser pointer lock state,
    // while allowing unlocked cursor-look mode if pointer lock is unavailable (e.g. Steam Deck Gamescope)
    const fallbackActiveRef = useRef(false);

    const engageWasdLook = useCallback(() => {
      if (document.pointerLockElement) {
        fallbackActiveRef.current = false;
        setIsRealPointerLocked(true);
        setCursorLocked(true);
        return;
      }
      fallbackActiveRef.current = true;
      setCursorLocked(true);
      const canvasEl = canvasElRef.current;
      if (canvasEl && canvasEl.requestPointerLock) {
        try {
          const lockPromise = canvasEl.requestPointerLock();
          if (lockPromise && typeof lockPromise.catch === 'function') {
            lockPromise.catch(() => {});
          }
        } catch (_) {}
      }
    }, []);

    const handleSelectNavigationMode = useCallback((mode) => {
      if (mode !== 'click' && mode !== 'wasd') return;
      setNavigationMode(mode);
      try {
        window.localStorage.setItem(NAV_MODE_STORAGE_KEY, mode);
      } catch (_) {}
      if (mode === 'click') {
        fallbackActiveRef.current = false;
        setCursorLocked(false);
        if (document.pointerLockElement && document.exitPointerLock) {
          try {
            document.exitPointerLock();
          } catch (_) {}
        }
      } else {
        engageWasdLook();
      }
    }, [engageWasdLook]);

    const handleClickModeInteract = useCallback(() => {
      setHasClickInteracted(true);
    }, []);

    useEffect(() => {
      const onPointerLockChange = () => {
        const locked = !!document.pointerLockElement;
        setIsRealPointerLocked(locked);
        if (locked) {
          fallbackActiveRef.current = false;
          setCursorLocked(true);
        } else if (!fallbackActiveRef.current) {
          setCursorLocked(false);
        }
      };
      const onPointerLockError = () => {
        // If browser/OS refuses Pointer Lock, stay active in unlocked cursor-look + WASD mode
        fallbackActiveRef.current = true;
        setCursorLocked(true);
      };
      document.addEventListener('pointerlockchange', onPointerLockChange);
      document.addEventListener('pointerlockerror', onPointerLockError);
      return () => {
        document.removeEventListener('pointerlockchange', onPointerLockChange);
        document.removeEventListener('pointerlockerror', onPointerLockError);
      };
    }, []);

    const localParticipant = useMemo(
      () => participants.find((p) => p.isLocal) || null,
      [participants]
    );
    const remoteParticipants = useMemo(
      () => participants.filter((p) => !p.isLocal),
      [participants]
    );
    const lastAudioUpdateRef = useRef(0);

    const getParticipantVideo = useCallback((id) => {
      if (!id) return null;
      return videos?.current?.querySelector(`#${CSS.escape(id)} video`) ?? null;
    }, []);

    const updateAudioVolumes = useCallback(() => {
      if (!localParticipant || remoteParticipants.length === 0) return;
      const distances = calculateDistances(localParticipant, remoteParticipants);
      distances.forEach((d) => {
        const video = getParticipantVideo(d.id);
        if (video && Number.isFinite(d.distance)) {
          video.volume = Math.min(Math.max((VOLUME_DISTANCE_CUTOFF - d.distance) / 10, MIN_VOLUME), 1);
        }
      });
    }, [localParticipant, remoteParticipants, getParticipantVideo]);

    useEffect(() => {
      updateAudioVolumes();
    }, [updateAudioVolumes]);

    const handleMove = useCallback((coordinates) => {
      if (!localParticipant) return;
      // Mutate local coordinates in-place to avoid triggering 30 Hz full-tree React re-renders
      localParticipant.position = coordinates.position;
      localParticipant.rotation = coordinates.rotation;
      const message = `m${localParticipant.id},${coordinates.position.join(',')},${coordinates.rotation.join(',')}`;
      localParticipant.broadcast(message);

      if (remoteParticipants.length > 0) {
        const now = performance.now();
        if (now - lastAudioUpdateRef.current >= 150) {
          lastAudioUpdateRef.current = now;
          updateAudioVolumes();
        }
      }
    }, [localParticipant, remoteParticipants.length, updateAudioVolumes]);

    const handleCameraUpdate = useCallback((camera) => {
      const cameraPos = camera.position;
      const dx = cameraPos.x - TV_CONFIG.position[0];
      const dz = cameraPos.z - TV_CONFIG.position[2];
      const horizDist = Math.hypot(dx, dz);
      // Perpendicular distance in front of the TV wall and lateral offset along the TV
      const perpDist = dx * TV_CONFIG.normal[0] + dz * TV_CONFIG.normal[2];
      const lateralOffset = Math.abs(dx * TV_CONFIG.tangent[0] + dz * TV_CONFIG.tangent[2]);

      camera.getWorldDirection(cameraForwardRef.current);
      // Facing toward the TV means camera forward aligns with -TV_CONFIG.normal
      const facingDot =
        cameraForwardRef.current.x * -TV_CONFIG.normal[0] +
        cameraForwardRef.current.z * -TV_CONFIG.normal[2];

      const inFront = perpDist > 0.1 && lateralOffset <= TV_CONFIG.proximityLateralHalfWidth;
      const near =
        inFront &&
        (perpDist <= TV_CONFIG.proximityCloseDistance ||
          (perpDist <= TV_CONFIG.proximityPerpDistance && facingDot > 0.15));

      if (near !== isNearTVRef.current) {
        isNearTVRef.current = near;
        setIsNearTV(near);
      }
      if (Math.abs(horizDist - lastTvDistRef.current) > 0.15) {
        lastTvDistRef.current = horizDist;
        setTvDistance(horizDist);
      }
    }, []);

    const stopLocalScreenShare = useCallback(() => {
      if (localParticipant) {
        localParticipant.stopScreenShare();
      }
      if (previewScreenStreamRef.current) {
        previewScreenStreamRef.current.getTracks().forEach((t) => t.stop());
        previewScreenStreamRef.current = null;
      }
      setScreenShare?.((prev) => (prev?.isLocal ? null : prev));
    }, [localParticipant, setScreenShare]);

    const startLocalScreenShare = useCallback(async () => {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        alert('Screen sharing is not supported in this browser.');
        return;
      }

      // Release pointer lock so the user can interact with the browser's screen picker
      if (document.pointerLockElement && document.exitPointerLock) {
        try {
          document.exitPointerLock();
        } catch (_) {}
      }

      const highResVideoConstraints = {
        cursor: 'always',
        width: { ideal: 3840 },
        height: { ideal: 2160 },
        frameRate: { ideal: 30, max: 60 },
      };

      let displayStream = null;
      try {
        displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: highResVideoConstraints,
          audio: true,
        });
      } catch (err) {
        // Fallback if audio capture isn't supported; silently ignore user cancellation
        if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') {
          return;
        }
        try {
          displayStream = await navigator.mediaDevices.getDisplayMedia({
            video: highResVideoConstraints,
          });
        } catch (fallbackErr) {
          if (fallbackErr?.name === 'NotAllowedError' || fallbackErr?.name === 'AbortError') {
            return;
          }
          try {
            displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
          } catch (finalErr) {
            if (finalErr?.name !== 'NotAllowedError' && finalErr?.name !== 'AbortError') {
              console.error('Failed to capture screen:', finalErr);
            }
            return;
          }
        }
      }

      if (!displayStream) return;

      const videoTrack = displayStream.getVideoTracks()[0];
      if (videoTrack) {
        // Prioritize crisp text & full native resolution over motion smoothness in WebRTC
        if ('contentHint' in videoTrack) {
          try {
            videoTrack.contentHint = 'detail';
          } catch (_) {}
        }
        videoTrack.onended = () => {
          stopLocalScreenShare();
        };
      }

      if (localParticipant) {
        localParticipant.startScreenShare(displayStream);
      } else {
        // Support solo testing in ?preview mode without PeerJS
        if (previewScreenStreamRef.current) {
          previewScreenStreamRef.current.getTracks().forEach((t) => t.stop());
        }
        previewScreenStreamRef.current = displayStream;
        setScreenShare?.({
          stream: displayStream,
          sharerId: 'local-preview',
          isLocal: true,
        });
      }
    }, [localParticipant, setScreenShare, stopLocalScreenShare]);

    const handleToggleScreenShare = useCallback(() => {
      if (screenShare?.isLocal) {
        stopLocalScreenShare();
      } else {
        startLocalScreenShare();
      }
    }, [screenShare, startLocalScreenShare, stopLocalScreenShare]);

    // Hotkeys inside active meeting:
    // - [E]: start sharing when near the TV, or stop sharing from anywhere
    // - [W]: instantly switch from Point & Click into active WASD walking mode
    useEffect(() => {
      if (!isMeetingActive) return;
      const onKeyDown = (event) => {
        if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
        const tag = event.target?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || event.target?.isContentEditable) return;
        if (event.code === 'KeyE') {
          if (screenShare?.isLocal || isNearTVRef.current) {
            event.preventDefault();
            handleToggleScreenShare();
          }
        } else if (event.code === 'KeyW' && navigationMode === 'click') {
          setNavigationMode('wasd');
          try {
            window.localStorage.setItem(NAV_MODE_STORAGE_KEY, 'wasd');
          } catch (_) {}
          engageWasdLook();
        } else if (
          navigationMode === 'wasd' &&
          !cursorLocked &&
          (event.code === 'KeyW' || event.code === 'KeyA' || event.code === 'KeyS' || event.code === 'KeyD')
        ) {
          engageWasdLook();
        } else if (event.code === 'Escape' && navigationMode === 'wasd' && fallbackActiveRef.current) {
          fallbackActiveRef.current = false;
          setCursorLocked(false);
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [isMeetingActive, navigationMode, cursorLocked, screenShare, handleToggleScreenShare, engageWasdLook]);

    // Clean up local screen share on unmount
    useEffect(() => {
      return () => {
        if (previewScreenStreamRef.current) {
          previewScreenStreamRef.current.getTracks().forEach((t) => t.stop());
          previewScreenStreamRef.current = null;
        }
        localParticipant?.stopScreenShare();
      };
    }, [localParticipant]);

    return (
      <>
        <Canvas
          dpr={qualitySettings.dpr}
          gl={{ antialias: false, powerPreference: 'high-performance' }}
          onCreated={({ gl }) => {
            canvasElRef.current = gl.domElement;
          }}
        >
          <AdaptiveResolution
            enabled={qualityMode === 'auto'}
            active={isMeetingActive}
            splatLoaded={splatLoaded}
            tierIndex={autoTierIndex}
            onTierChange={setAutoTierIndex}
            onFpsUpdate={setCurrentFps}
          />
          <Stage
            cullThreshold={qualitySettings.cullThreshold}
            blurFloor={qualitySettings.blurFloor}
            onSplatProgress={onSceneProgress}
            onSplatLoaded={handleSplatLoaded}
          />
          <VirtualTV
            screenStream={screenShare?.stream ?? null}
            isLocalShare={!!screenShare?.isLocal}
            isNearTV={isMeetingActive && isNearTV}
            viewerDistance={tvDistance}
          />
          {!isMeetingActive ? (
            <Suspense fallback={null}>
              <LandingAvatarScene
                phase={phase}
                stream={localStream}
                onTransitionComplete={onTransitionComplete}
              />
            </Suspense>
          ) : (
            <>
              <Suspense fallback={null}>
                {remoteParticipants.map((p) => {
                  const video = getParticipantVideo(p.id);
                  return (
                    <RemoteParticipant
                      video={video}
                      key={p.id}
                      position={p.position}
                      rotation={p.rotation}
                    />
                  );
                })}
              </Suspense>
              <Suspense fallback={null}>
                <ActiveLocalParticipant
                  navigationMode={navigationMode}
                  cursorLocked={cursorLocked}
                  controlsRef={controlsRef}
                  onMove={handleMove}
                  onCameraUpdate={handleCameraUpdate}
                  onClickModeInteract={handleClickModeInteract}
                  onRequestLock={engageWasdLook}
                  onLock={() => {
                    fallbackActiveRef.current = false;
                    setIsRealPointerLocked(true);
                    setCursorLocked(true);
                  }}
                  onUnlock={() => {
                    setIsRealPointerLocked(false);
                    if (!fallbackActiveRef.current) setCursorLocked(false);
                  }}
                />
              </Suspense>
            </>
          )}
        </Canvas>
        {isMeetingActive && (
          <>
            <div ref={videos}>
              <Videos streams={remoteParticipants} onResumePlayback={updateAudioVolumes} />
            </div>
            <HUD
              participants={remoteParticipants.length + 1}
              navigationMode={navigationMode}
              hasClickInteracted={hasClickInteracted}
              isRealPointerLocked={isRealPointerLocked}
              isLocalScreenSharing={!!screenShare?.isLocal}
              qualityMode={qualityMode}
              qualityLabel={qualitySettings.label}
              fps={currentFps}
              onToggleScreenShare={handleToggleScreenShare}
              onSelectQualityMode={handleSelectQualityMode}
              onSelectNavigationMode={handleSelectNavigationMode}
            />
          </>
        )}
      </>
    );
};

export default Meeting;
