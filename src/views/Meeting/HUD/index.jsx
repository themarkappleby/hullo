/** @jsxImportSource @emotion/react */
import { memo, useState, useEffect, useRef } from 'react';
import styles from './styles';
import { QUALITY_TIERS } from '../AdaptiveResolution';

const QUALITY_OPTIONS = [
    { id: 'auto', label: 'Auto' },
    ...QUALITY_TIERS.slice().reverse().map((t) => ({ id: t.id, label: t.label })),
];

const HUD = memo(function HUD({
    participants,
    cursorLocked,
    isNearTV = false,
    isLocalScreenSharing = false,
    isRemoteScreenSharing = false,
    qualityMode = 'auto',
    qualityLabel = 'High',
    fps = null,
    onRequestLock,
    onToggleScreenShare,
    onSelectQualityMode,
}) {
    // Allow immediate clicking when page first loads unlocked (e.g. ?preview mode),
    // and only wait through Chrome's Esc re-lock cooldown after a real lock -> unlock.
    const hadLockedRef = useRef(cursorLocked);
    const [showCursorLockTarget, setShowCursorLockTarget] = useState(!cursorLocked);
    const [showWToast, setShowWToast] = useState(false);
    const [showEscToast, setShowEscToast] = useState(false);
    const [showShareToast, setShowShareToast] = useState(false);
    const [qualityMenuOpen, setQualityMenuOpen] = useState(false);

    useEffect(() => {
        let wPressed = false;
        const onKeyDown = (ev) => {
            if (ev.key === 'w' || ev.key === 'W') {
                if (!wPressed) {
                    setTimeout(() => {
                        setShowEscToast(true);
                    }, 1000);
                    setTimeout(() => {
                        setShowEscToast(false);
                    }, 5000);
                }
                setShowWToast(false);
                wPressed = true;
            }
        };
        window.addEventListener('keydown', onKeyDown);
        const wTimer = setTimeout(() => {
            if (!wPressed) {
                setShowWToast(true);
            }
        }, 1500);
        return () => {
            window.removeEventListener('keydown', onKeyDown);
            clearTimeout(wTimer);
        };
    }, []);

    useEffect(() => {
        if (cursorLocked) {
            hadLockedRef.current = true;
            setShowCursorLockTarget(false);
            setShowShareToast(false);
            setQualityMenuOpen(false);
        } else {
            if (showEscToast) {
                setShowEscToast(false);
                setTimeout(() => {
                    setShowShareToast(true);
                }, 500);
            } else {
                setShowShareToast(true);
            }
            if (!hadLockedRef.current) {
                setShowCursorLockTarget(true);
                return;
            }
            const lockTimer = setTimeout(() => {
                setShowCursorLockTarget(true);
            }, 1200);
            return () => clearTimeout(lockTimer);
        }
    }, [cursorLocked]);

    const showTVPrompt = isNearTV || isLocalScreenSharing;

    const handleButtonClick = (e) => {
        e.stopPropagation();
        onToggleScreenShare?.();
    };

    const handleLockTargetClick = () => {
        onRequestLock?.();
    };

    return (
        <div css={styles.hud} className={!cursorLocked ? 'paused' : ''}>
            <div
                className="cursorLockTarget"
                style={{display: showCursorLockTarget ? 'block' : 'none'}}
                onClick={handleLockTargetClick}
            />

            <div css={styles.tvPrompt} className={showTVPrompt ? 'show' : ''}>
                {isLocalScreenSharing ? (
                    <>
                        <span css={styles.liveDot} />
                        <span>Sharing your screen on the TV</span>
                        <span css={styles.tvKey}>E</span>
                        {!cursorLocked && (
                            <button
                                type="button"
                                css={styles.tvActionButton}
                                className="stop"
                                onClick={handleButtonClick}
                            >
                                Stop Sharing
                            </button>
                        )}
                    </>
                ) : (
                    <>
                        <span>{isRemoteScreenSharing ? 'TV is live · Press' : 'Press'}</span>
                        <span css={styles.tvKey}>E</span>
                        <span>{isRemoteScreenSharing ? 'to share your screen instead' : 'to share your screen on the TV'}</span>
                        {!cursorLocked && (
                            <button
                                type="button"
                                css={styles.tvActionButton}
                                onClick={handleButtonClick}
                            >
                                Share Screen
                            </button>
                        )}
                    </>
                )}
            </div>

            <div css={styles.toast} className={showWToast ? 'show' : 'hide'}>
                <div>Press</div>
                <div css={styles.key}>w</div>
                <div>to walk forward</div>
            </div>
            <div css={styles.toast} className={showEscToast ? 'show' : 'hide'}>
                <div>Press</div>
                <div css={styles.key}>esc</div>
                <div>to show your cursor</div>
            </div>
            <div css={styles.toast} className={showShareToast ? 'show' : 'hide'}>
                <div>Share URL to invite participants</div>
            </div>

            <div
                css={styles.qualityDock}
                className={cursorLocked ? 'subtle' : ''}
                onClick={(e) => e.stopPropagation()}
            >
                {qualityMenuOpen && !cursorLocked && (
                    <div css={styles.qualityMenu}>
                        {QUALITY_OPTIONS.map((opt) => (
                            <button
                                key={opt.id}
                                type="button"
                                css={styles.qualityOption}
                                className={qualityMode === opt.id ? 'active' : ''}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectQualityMode?.(opt.id);
                                    setQualityMenuOpen(false);
                                }}
                            >
                                {opt.label}
                            </button>
                        ))}
                    </div>
                )}
                <button
                    type="button"
                    css={styles.qualityPill}
                    onClick={(e) => {
                        e.stopPropagation();
                        if (!cursorLocked) setQualityMenuOpen((v) => !v);
                    }}
                    title="Scene quality & automatic resolution"
                >
                    <span>{qualityMode === 'auto' ? `Auto · ${qualityLabel}` : qualityLabel}</span>
                    {Number.isFinite(fps) && <span css={styles.fpsBadge}>{fps} fps</span>}
                </button>
            </div>
        </div>
    );
});

export default HUD;
