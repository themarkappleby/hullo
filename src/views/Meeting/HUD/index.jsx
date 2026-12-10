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
    navigationMode = 'click',
    hasClickInteracted = false,
    cursorLocked,
    isLocalScreenSharing = false,
    qualityMode = 'auto',
    qualityLabel = 'High',
    fps = null,
    onRequestLock,
    onToggleScreenShare,
    onSelectQualityMode,
    onSelectNavigationMode,
}) {
    const isWasd = navigationMode === 'wasd';
    const isPausedOverlay = isWasd && !cursorLocked;
    const isHudInteractive = !isWasd || !cursorLocked;

    // Allow immediate clicking when WASD mode first loads unlocked,
    // and only wait through Chrome's Esc re-lock cooldown after a real lock -> unlock.
    const hadLockedRef = useRef(cursorLocked);
    const [showCursorLockTarget, setShowCursorLockTarget] = useState(isPausedOverlay);
    const [showClickHint, setShowClickHint] = useState(false);
    const [showWToast, setShowWToast] = useState(false);
    const [showEscToast, setShowEscToast] = useState(false);
    const [showShareToast, setShowShareToast] = useState(false);
    const [qualityMenuOpen, setQualityMenuOpen] = useState(false);

    // Brief non-blocking hint on first load in Point & Click mode
    useEffect(() => {
        if (isWasd || hasClickInteracted) {
            setShowClickHint(false);
            return;
        }
        const showTimer = setTimeout(() => setShowClickHint(true), 500);
        const hideTimer = setTimeout(() => setShowClickHint(false), 6500);
        return () => {
            clearTimeout(showTimer);
            clearTimeout(hideTimer);
        };
    }, [isWasd, hasClickInteracted]);

    // WASD mode walking & ESC toasts
    useEffect(() => {
        if (!isWasd) {
            setShowWToast(false);
            setShowEscToast(false);
            return;
        }
        let wPressed = false;
        let escShowTimer = null;
        let escHideTimer = null;
        const onKeyDown = (ev) => {
            if (ev.key === 'w' || ev.key === 'W') {
                if (!wPressed) {
                    escShowTimer = setTimeout(() => setShowEscToast(true), 1000);
                    escHideTimer = setTimeout(() => setShowEscToast(false), 5000);
                }
                setShowWToast(false);
                wPressed = true;
            }
        };
        window.addEventListener('keydown', onKeyDown);
        const wTimer = setTimeout(() => {
            if (!wPressed) setShowWToast(true);
        }, 1500);
        return () => {
            window.removeEventListener('keydown', onKeyDown);
            clearTimeout(wTimer);
            clearTimeout(escShowTimer);
            clearTimeout(escHideTimer);
        };
    }, [isWasd]);

    // Pointer lock overlay & paused toast only apply in WASD mode
    useEffect(() => {
        if (!isWasd) {
            hadLockedRef.current = false;
            setShowCursorLockTarget(false);
            setShowShareToast(false);
            return;
        }
        if (cursorLocked) {
            hadLockedRef.current = true;
            setShowCursorLockTarget(false);
            setShowShareToast(false);
            setQualityMenuOpen(false);
        } else {
            if (showEscToast) {
                setShowEscToast(false);
                const shareTimer = setTimeout(() => setShowShareToast(true), 500);
                return () => clearTimeout(shareTimer);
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
    }, [isWasd, cursorLocked]);

    const handleButtonClick = (e) => {
        e.stopPropagation();
        onToggleScreenShare?.();
    };

    const handleLockTargetClick = () => {
        onRequestLock?.();
    };

    return (
        <div css={styles.hud} className={isPausedOverlay ? 'paused' : ''}>
            {isWasd && (
                <div
                    className="cursorLockTarget"
                    style={{ display: showCursorLockTarget ? 'block' : 'none' }}
                    onClick={handleLockTargetClick}
                />
            )}

            <div css={styles.tvPrompt} className={isLocalScreenSharing ? 'show' : ''}>
                <span css={styles.liveDot} />
                <span>Sharing your screen on the TV</span>
                <span css={styles.tvKey}>E</span>
                {isHudInteractive && (
                    <button
                        type="button"
                        css={styles.tvActionButton}
                        className="stop"
                        onClick={handleButtonClick}
                    >
                        Stop Sharing
                    </button>
                )}
            </div>

            <div css={styles.clickHint} className={showClickHint ? 'show' : ''}>
                <span>Click floor to move</span>
                <span css={styles.hintDot}>·</span>
                <span>Drag to look around</span>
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

            {/* Bottom-left: Adaptive quality control */}
            <div
                css={styles.qualityDock}
                className={!isHudInteractive ? 'subtle' : ''}
                onClick={(e) => e.stopPropagation()}
            >
                {qualityMenuOpen && isHudInteractive && (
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
                        if (isHudInteractive) setQualityMenuOpen((v) => !v);
                    }}
                    title="Scene quality & automatic resolution"
                >
                    <span>{qualityMode === 'auto' ? `Auto · ${qualityLabel}` : qualityLabel}</span>
                    {Number.isFinite(fps) && <span css={styles.fpsBadge}>{fps} fps</span>}
                </button>
            </div>

            {/* Bottom-right: Navigation mode switcher (Point & Click / WASD) */}
            <div
                css={styles.navDock}
                className={!isHudInteractive ? 'subtle' : ''}
                onClick={(e) => e.stopPropagation()}
            >
                <div css={styles.navSwitch} role="group" aria-label="Navigation mode">
                    <button
                        type="button"
                        css={styles.navOption}
                        className={navigationMode === 'click' ? 'active' : ''}
                        onClick={(e) => {
                            e.stopPropagation();
                            onSelectNavigationMode?.('click');
                        }}
                        title="Click floor to move, drag to look around"
                    >
                        Point &amp; Click
                    </button>
                    <button
                        type="button"
                        css={styles.navOption}
                        className={navigationMode === 'wasd' ? 'active' : ''}
                        onClick={(e) => {
                            e.stopPropagation();
                            onSelectNavigationMode?.('wasd');
                        }}
                        title="Walk with WASD keys and mouse look"
                    >
                        WASD
                    </button>
                </div>
            </div>
        </div>
    );
});

export default HUD;
