/** @jsxImportSource @emotion/react */
import { useRef, useState, useEffect } from 'react';
import styles from './styles';
import Button from '../../components/Button';
import { getMeetingCodeFromLocation, isValidMeetingCode } from '../../HulloMeeting';

const meetingCodeParam = getMeetingCodeFromLocation();

const Landing = ({
    onStart,
    onJoin,
    onStream,
    connecting = false,
    exiting = false,
    sceneProgress = 0,
    sceneLoaded = false,
}) => {
    const [enteringCode, setEnteringCode] = useState(!!meetingCodeParam);
    const [meetingCode, setMeetingCode] = useState(meetingCodeParam || '');
    const codeInputRef = useRef();

    useEffect(() => {
        let cancelled = false;
        if (!navigator.mediaDevices?.getUserMedia) return;
        navigator.mediaDevices
            .getUserMedia({
                audio: true,
                video: {
                    width: 480,
                    height: 640,
                    aspectRatio: 9 / 16,
                    frameRate: 30,
                },
            })
            .then((stream) => {
                if (cancelled) {
                    stream.getTracks().forEach((t) => t.stop());
                    return;
                }
                onStream(stream);
            })
            .catch((err) => {
                console.error(err);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const startMeeting = () => {
        if (connecting || exiting) return;
        onStart();
    };

    const canJoin = isValidMeetingCode(meetingCode);

    const joinMeeting = (e) => {
        e.preventDefault();
        if (connecting || exiting || !canJoin) return;
        onJoin(meetingCode);
    };

    return (
        <div css={styles.overlay} className={exiting ? 'exiting' : ''}>
            <div css={styles.landing}>
                {/* Left side left open & transparent to frame the live 3D webcam avatar in the office scene */}
                <div css={styles.avatarSpacer} aria-hidden="true" />

                <main css={styles.card} className={exiting ? 'exiting' : ''}>
                    <a href="/">
                        <img css={styles.logo} src="/images/logo.svg" alt="Hullo logo" />
                    </a>
                    <h1>Spacial video conferencing</h1>
                    <h2>In-office style collaboration for distributed teams</h2>
                    <div css={styles.buttonGroup}>
                        {enteringCode ? (
                            <>
                                <form css={styles.inputGroup} onSubmit={joinMeeting}>
                                    <input
                                        value={meetingCode}
                                        onChange={(e) => {
                                            const sanitized = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '');
                                            if (sanitized.length <= 20) {
                                                setMeetingCode(sanitized);
                                            }
                                        }}
                                        maxLength={20}
                                        ref={codeInputRef}
                                        type="text"
                                        autoComplete="off"
                                        spellCheck={false}
                                        placeholder="k7m2-p9xr-4vbn"
                                        disabled={connecting || exiting}
                                    />
                                    <Button type="submit" disabled={!canJoin || connecting || exiting}>
                                        {connecting ? 'Joining...' : 'Join Meeting'}
                                    </Button>
                                </form>
                                <Button
                                    plain
                                    disabled={connecting || exiting}
                                    onClick={() => {
                                        setEnteringCode(false);
                                    }}
                                >
                                    Cancel
                                </Button>
                            </>
                        ) : (
                            <>
                                <Button onClick={startMeeting} disabled={connecting || exiting}>
                                    {connecting ? 'Starting...' : 'Start meeting'}
                                </Button>
                                <Button
                                    plain
                                    disabled={connecting || exiting}
                                    onClick={() => {
                                        setEnteringCode(true);
                                        setTimeout(() => {
                                            codeInputRef.current?.focus();
                                        }, 0);
                                    }}
                                >
                                    Enter meeting code
                                </Button>
                            </>
                        )}
                    </div>
                </main>
            </div>

            <div
                css={styles.loadingPill}
                className={!sceneLoaded && !exiting ? 'show' : ''}
                aria-live="polite"
            >
                <span css={styles.loadingDot} />
                <span>
                    {sceneProgress > 0
                        ? `Loading office… ${Math.round(sceneProgress * 100)}%`
                        : 'Loading office…'}
                </span>
                <div css={styles.loadingTrack}>
                    <div
                        css={styles.loadingFill}
                        style={{ width: `${Math.max(8, Math.round(sceneProgress * 100))}%` }}
                    />
                </div>
            </div>
        </div>
    );
};

export default Landing;
