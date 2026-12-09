/** @jsxImportSource @emotion/react */
import { useRef, useState, useEffect } from 'react';
import { Canvas } from '@react-three/fiber'
import { useGLTF } from '@react-three/drei'
import useOctree from './useOctree'
import Stage, { OFFICE_COLLIDER_URL, SCENE_GROUND_OFFSET, SCENE_SCALE } from './Stage'
import LocalParticipant from './LocalParticipant'
import RemoteParticipant from './RemoteParticipant';
import calculateDistances from '../../helpers/calculateDistances';
import HUD from './HUD';
import Videos from './Videos';

const VOLUME_DISTANCE_CUTOFF = 15;
const MIN_VOLUME = 0.05;

const Meeting = ({ participants, setParticipants  }) => {
    const gltf = useGLTF(OFFICE_COLLIDER_URL)
    const octree = useOctree(gltf.scene, {
      position: [0, SCENE_GROUND_OFFSET, 0],
      rotation: [Math.PI, 0, 0],
      scale: SCENE_SCALE,
    })
    const videos = useRef(null);
    const [cursorLocked, setCursorLocked] = useState(true);
    const localParticipant = participants.filter(p => p.isLocal)[0]
    const remoteParticipants = participants.filter(p => !p.isLocal)

    const getParticipantVideo = id => {
      if (!id) return null;
      return videos?.current?.querySelector(`#${CSS.escape(id)} video`) ?? null;
    }

    useEffect(() => {
      if (!localParticipant) return;
      const distances = calculateDistances(localParticipant, remoteParticipants)
      distances.forEach(d => {
        const video = getParticipantVideo(d.id);
        if (video) {
          video.volume = Math.min(Math.max((VOLUME_DISTANCE_CUTOFF - d.distance) / 10, MIN_VOLUME), 1);
        }
      })
    }, [localParticipant, remoteParticipants])

    const handleMove = (coordinates) => {
      if (!localParticipant) return;
      const message = `m${localParticipant.id},${coordinates.position.join(',')},${coordinates.rotation.join(',')}`
      setParticipants(prevParticipants => {
        return prevParticipants?.map(p => {
          if (p.id ===localParticipant.id) {
            p.position = coordinates.position;
            p.rotation = coordinates.rotation;
          }
          return p;
        })
      })
      localParticipant.broadcast(message);
    }

    return (
      <>
        <Canvas shadows dpr={[1, 2]}>
          <Stage />
          {remoteParticipants.map(p => {
            const video = getParticipantVideo(p.id);
            return <RemoteParticipant video={video} key={p.id} position={p.position} rotation={p.rotation} />
          })}
          <LocalParticipant cursorLocked={cursorLocked} onMove={handleMove} onLock={() => setCursorLocked(true)} onUnlock={() => setCursorLocked(false)} octree={octree} />
        </Canvas>
        <div ref={videos}>
          <Videos streams={remoteParticipants} />
        </div>
        <HUD participants={remoteParticipants.length + 1} cursorLocked={cursorLocked} />
      </>
    )
}

export default Meeting;