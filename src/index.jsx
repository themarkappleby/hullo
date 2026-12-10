import { StrictMode, Suspense, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import Landing from './views/Landing';
import Meeting from './views/Meeting';
import Spinner from './components/Spinner';
import HulloParticipant from './HulloParticipant';
import { ROOM_SPAWN } from './views/Meeting/Stage';

const PERMISSIONS_MSG = 'To participate in a meeting, please allow camera and microphone access.'
const DEFAULT_POSITION = [ROOM_SPAWN.x, ROOM_SPAWN.y + 0.75, ROOM_SPAWN.z]
const IS_PREVIEW = new URLSearchParams(window.location.search).has('preview')

const App = () => {
  const [inMeeting, setInMeeting] = useState(IS_PREVIEW);
  const [stream, setStream] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [screenShare, setScreenShare] = useState(null);
  const [loading, setLoading] = useState(false);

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

  const handleIncomingLocationData = (data) => {
    const parts = data.split(',');
    const remoteId = parts[0];
    const position = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
    const rotation = [Number(parts[4]), Number(parts[5]), Number(parts[6])];
    if (position.some((v) => !Number.isFinite(v)) || rotation.some((v) => !Number.isFinite(v))) {
      return;
    }
    setParticipants((prevParticipants) => {
      return prevParticipants.map((participant) => {
        if (participant.id === remoteId) {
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

  const startMeeting = () => {
    if (stream) {
      setLoading(true);
      const participant = new HulloParticipant(stream);
      initLocalParticipant(participant, stream);
      setParticipants([participant]);
      registerParticipantEvents(participant);
      participant.initPeer().then(() => {
        setInMeeting(true);
        setLoading(false);
      });
    } else {
      alert(PERMISSIONS_MSG);
    }
  };

  const joinMeeting = (meetingCode) => {
    if (stream) {
      setLoading(true);
      const participant = new HulloParticipant(stream, meetingCode);
      initLocalParticipant(participant, stream);
      setParticipants([participant]);
      registerParticipantEvents(participant);
      participant.initPeer().then(() => {
        setInMeeting(true);
        setLoading(false);
      });
    } else {
      alert(PERMISSIONS_MSG);
    }
  };

  if (loading) {
    return <Spinner />;
  } else if (inMeeting) {
    return (
      <Meeting
        participants={participants}
        setParticipants={setParticipants}
        screenShare={screenShare}
        setScreenShare={setScreenShare}
      />
    );
  } else {
    return (
      <Landing
        onStart={startMeeting}
        onJoin={joinMeeting}
        onStream={(mediaStream) => setStream(mediaStream)}
      />
    );
  }
};

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Suspense fallback={<Spinner />}>
      <App />
    </Suspense>
  </StrictMode>
);
