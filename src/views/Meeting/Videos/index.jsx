/** @jsxImportSource @emotion/react */
import { useEffect, useRef, memo } from 'react';
import styles from './styles';
import playVideo from '../../../helpers/playVideo';

const hasLiveTrack = (stream) => {
  if (!stream || typeof stream.getTracks !== 'function') return false;
  return stream.getTracks().some((track) => track.readyState === 'live');
};

const Videos = memo(function Videos({ streams = [], onResumePlayback }) {
    const videosRef = useRef();
    const streamsRef = useRef(streams);
    streamsRef.current = streams;

    useEffect(() => {
        const container = videosRef.current;
        if (!container) return;

        streams.forEach((s) => {
            if (!s.id || !s.stream) return;
            const video = container.querySelector(`#${CSS.escape(s.id)} video`);
            if (video) {
                if (video.srcObject !== s.stream) {
                    video.srcObject = s.stream;
                }
                playVideo(video);
            }
        });
    }, [streams]);

    useEffect(() => {
        const resumeAll = () => {
            if (document.hidden) return;
            const container = videosRef.current;
            if (!container) return;
            let resumedAny = false;

            streamsRef.current.forEach((s) => {
                if (!s.id || !s.stream || !hasLiveTrack(s.stream)) return;
                const video = container.querySelector(`#${CSS.escape(s.id)} video`);
                if (!video) return;
                if (video.srcObject !== s.stream) {
                    video.srcObject = s.stream;
                }
                if (video.paused || video.readyState <= video.HAVE_CURRENT_DATA) {
                    playVideo(video);
                    resumedAny = true;
                }
            });

            if (resumedAny) {
                onResumePlayback?.();
            }
        };

        const onVisibilityChange = () => {
            if (!document.hidden) {
                resumeAll();
            }
        };

        const container = videosRef.current;
        const onMediaInterrupted = (event) => {
            const video = event.target;
            if (!video || video.tagName !== 'VIDEO') return;
            const stream = video.srcObject;
            if (hasLiveTrack(stream) && !document.hidden) {
                playVideo(video);
                onResumePlayback?.();
            }
        };

        document.addEventListener('visibilitychange', onVisibilityChange);
        window.addEventListener('focus', resumeAll);
        window.addEventListener('pointerdown', resumeAll);
        window.addEventListener('keydown', resumeAll);
        container?.addEventListener('pause', onMediaInterrupted, true);
        container?.addEventListener('stalled', onMediaInterrupted, true);
        container?.addEventListener('suspend', onMediaInterrupted, true);

        return () => {
            document.removeEventListener('visibilitychange', onVisibilityChange);
            window.removeEventListener('focus', resumeAll);
            window.removeEventListener('pointerdown', resumeAll);
            window.removeEventListener('keydown', resumeAll);
            container?.removeEventListener('pause', onMediaInterrupted, true);
            container?.removeEventListener('stalled', onMediaInterrupted, true);
            container?.removeEventListener('suspend', onMediaInterrupted, true);
        };
    }, [onResumePlayback]);

    return (
        <div css={styles.videos} ref={videosRef}>
          {streams.map((s) => {
            return (
              <div id={s.id} key={s.id}>
                <video autoPlay playsInline />
                <div css={styles.videoId}>{s.id}</div>
              </div>
            );
          })}
        </div>
    );
}, function arePropsEqual(prevProps, nextProps) {
  const prevStreams = prevProps?.streams || [];
  const nextStreams = nextProps?.streams || [];
  if (prevStreams.length !== nextStreams.length) return false;
  for (let i = 0; i < prevStreams.length; i++) {
    if (
      prevStreams[i]?.id !== nextStreams[i]?.id ||
      prevStreams[i]?.stream !== nextStreams[i]?.stream
    ) {
      return false;
    }
  }
  return prevProps?.onResumePlayback === nextProps?.onResumePlayback;
});

export default Videos;
