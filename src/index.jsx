import { StrictMode, Suspense, useCallback, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './analytics'
import './styles.css'
import Landing from './views/Landing';
import Meeting from './views/Meeting';
import Spinner from './components/Spinner';
import HulloParticipant from './HulloParticipant';

const PERMISSIONS_MSG = 'To participate in a meeting, please allow camera and microphone access.'
const DEFAULT_POSITION = [-0.06727645665744926, 1.65, -0.06728071925570354]
const MAX_COORD_ABS = 50
const MAX_ROT_ABS = Math.PI * 2
const urlParams = new URLSearchParams(window.location.search)
const IS_LOCALHOST = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
const IS_PREVIEW = (import.meta.env.DEV || IS_LOCALHOST) && urlParams.has('preview')
const IS_DEMO_JOIN = (import.meta.env.DEV || IS_LOCALHOST) && urlParams.has('demo')

const clampCoord = (v, maxAbs) => Math.max(-maxAbs, Math.min(maxAbs, v))

function createLocalFallbackStream() {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 426
    const ctx = canvas.getContext('2d')
    if (ctx) {
      const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height)
      grad.addColorStop(0, '#111827')
      grad.addColorStop(1, '#1f2937')
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.7)'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = '600 22px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
      ctx.fillText('No Camera', canvas.width / 2, canvas.height / 2)
    }
    if (typeof canvas.captureStream === 'function') {
      return canvas.captureStream(1)
    }
  } catch (_) {}
  return typeof MediaStream !== 'undefined' ? new MediaStream() : null
}

const App = () => {
  // 'landing' -> 'transitioning' (camera swings into avatar eyes & card fades) -> 'meeting'
  const [phase, setPhase] = useState(IS_PREVIEW ? 'meeting' : 'landing');
  const [stream, setStream] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [screenShare, setScreenShare] = useState(null);
  const [connecting, setConnecting] = useState(false);
  const [sceneProgress, setSceneProgress] = useState(0);
  const [sceneLoaded, setSceneLoaded] = useState(false);

  const handleSceneProgress = useCallback((progress) => {
    setSceneProgress(progress);
  }, []);

  const handleSceneLoaded = useCallback(() => {
    setSceneProgress(1);
    setSceneLoaded(true);
  }, []);

  const addParticipant = (s) => {
    setParticipants((prevParticipants) => {
      const existingIndex = prevParticipants.findIndex((obj) => obj.id === s.id);
      if (existingIndex !== -1) {
        // Refresh the stream if a peer reconnected/re-called while preserving position & rotation
        return prevParticipants.map((obj, idx) =>
          idx === existingIndex ? { ...obj, ...s, position: obj.position, rotation: obj.rotation } : obj
        );
      }
      return [...prevParticipants, { ...s, position: DEFAULT_POSITION, rotation: [0, 0, 0] }];
    });
  };

  const removeParticipant = (id) => {
    setParticipants((prevParticipants) => {
      return prevParticipants.filter((participant) => participant.isLocal || participant.id !== id);
    });
  };

  const initLocalParticipant = (participant, mediaStream) => {
    participant.isLocal = true;
    participant.stream = mediaStream;
    participant.position = [0, 0, 0];
    participant.rotation = [0, 0, 0];
  };

  const handleIncomingLocationData = (message) => {
    const senderId = typeof message === 'object' ? message?.senderId : null;
    const payload = typeof message === 'object' ? message?.payload : message;
    if (!senderId || typeof payload !== 'string') return;
    const parts = payload.split(',');
    // Support both legacy "<id>,x,y,z,rx,ry,rz" and "x,y,z,rx,ry,rz" while always
    // binding updates to the authenticated connection.peer (senderId).
    const offset = parts.length === 7 ? 1 : parts.length === 6 ? 0 : -1;
    if (offset < 0) return;

    const rawPos = [Number(parts[offset]), Number(parts[offset + 1]), Number(parts[offset + 2])];
    const rawRot = [Number(parts[offset + 3]), Number(parts[offset + 4]), Number(parts[offset + 5])];
    if (rawPos.some((v) => !Number.isFinite(v)) || rawRot.some((v) => !Number.isFinite(v))) {
      return;
    }
    const position = rawPos.map((v) => clampCoord(v, MAX_COORD_ABS));
    const rotation = rawRot.map((v) => clampCoord(v, MAX_ROT_ABS));
    setParticipants((prevParticipants) => {
      return prevParticipants.map((participant) => {
        if (!participant.isLocal && participant.id === senderId) {
          participant.position = position;
          participant.rotation = rotation;
        }
        return participant;
      });
    });
  };

  const registerParticipantEvents = (participant) => {
    participant.on('stream', addParticipant);
    participant.on('stream_inactive', removeParticipant);
    participant.on('recieve_location_data', handleIncomingLocationData);
    participant.on('screen_stream', ({ stream: sharedStream, id, isLocal }) => {
      setScreenShare({ stream: sharedStream, sharerId: id, isLocal: !!isLocal });
    });
    participant.on('screen_stream_inactive', (sharerId) => {
      setScreenShare((prev) => {
        if (!prev) return null;
        if (!sharerId || prev.sharerId === sharerId) return null;
        return prev;
      });
    });
  };

  const enterMeetingWithStream = (activeStream, meetingCode = null) => {
    setConnecting(true);
    const participant = new HulloParticipant(activeStream, meetingCode);
    initLocalParticipant(participant, activeStream);
    setParticipants([participant]);
    registerParticipantEvents(participant);

    const readyPromise = IS_LOCALHOST
      ? Promise.race([
          participant.initPeer(),
          new Promise((resolve) => setTimeout(resolve, 3000)),
        ])
      : participant.initPeer();

    readyPromise
      .then(() => {
        setConnecting(false);
        setPhase('transitioning');
      })
      .catch((err) => {
        console.error('Failed to connect to meeting:', err);
        setConnecting(false);
        if (IS_LOCALHOST) {
          setPhase('transitioning');
        }
      });
  };

  const startMeeting = () => {
    if (stream) {
      enterMeetingWithStream(stream, null);
    } else if (IS_LOCALHOST || IS_DEMO_JOIN) {
      enterMeetingWithStream(createLocalFallbackStream(), null);
    } else {
      alert(PERMISSIONS_MSG);
    }
  };

  const joinMeeting = (meetingCode) => {
    if (stream) {
      enterMeetingWithStream(stream, meetingCode);
    } else if (IS_LOCALHOST || IS_DEMO_JOIN) {
      enterMeetingWithStream(createLocalFallbackStream(), meetingCode);
    } else {
      alert(PERMISSIONS_MSG);
    }
  };

  const handleTransitionComplete = useCallback(() => {
    setPhase('meeting');
  }, []);

  return (
    <>
      <Suspense fallback={null}>
        <Meeting
          phase={phase}
          localStream={stream}
          onTransitionComplete={handleTransitionComplete}
          onSceneProgress={handleSceneProgress}
          onSceneLoaded={handleSceneLoaded}
          participants={participants}
          setParticipants={setParticipants}
          screenShare={screenShare}
          setScreenShare={setScreenShare}
        />
      </Suspense>
      {phase !== 'meeting' && (
        <Landing
          onStart={startMeeting}
          onJoin={joinMeeting}
          onStream={(mediaStream) => setStream(mediaStream)}
          connecting={connecting}
          exiting={phase === 'transitioning'}
          sceneProgress={sceneProgress}
          sceneLoaded={sceneLoaded}
        />
      )}
    </>
  );
};

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Suspense fallback={<Spinner />}>
      <App />
    </Suspense>
  </StrictMode>
);
