import { css } from '@emotion/react'

const styles = {
    hud: css`
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        z-index: 999;
        overflow: hidden;
        pointer-events: none;
        &.paused {
            background: rgba(0,0,0,0.4);
            pointer-events: auto;
            &:before {
                display: block;
                content: "Click to look around";
                position: absolute;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                font-size: 22px;
                color: white;
                text-shadow: 1px 1px 3px rgba(0,0,0,0.4);
                pointer-events: none;
            }
        }
        .cursorLockTarget {
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            pointer-events: auto;
            cursor: pointer;
        }
    `,
    toast: css`
        position: absolute;
        left: 50%;
        transform: translateX(-50%);
        font-size: 22px;
        background: white;
        box-shadow: 5px 5px 20px rgba(0,0,0,0.5);
        height: 64px;
        padding: 0 25px;
        border-radius: 25px;
        display: flex;
        align-items: center;
        gap: 12px;
        transition: all 0.2s ease-in-out;
        bottom: -100px;
        pointer-events: none;
        white-space: nowrap;
        &.show {
            bottom: 50px;
        }
    `,
    tvPrompt: css`
        position: absolute;
        left: 50%;
        transform: translateX(-50%);
        font-size: 18px;
        background: rgba(24, 24, 27, 0.92);
        color: #fafafa;
        border: 1px solid rgba(255, 255, 255, 0.16);
        backdrop-filter: blur(8px);
        box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
        min-height: 54px;
        padding: 10px 22px;
        border-radius: 999px;
        display: flex;
        align-items: center;
        gap: 12px;
        transition: all 0.2s ease-in-out;
        top: -90px;
        z-index: 5;
        pointer-events: auto;
        white-space: nowrap;
        &.show {
            top: 28px;
        }
    `,
    tvActionButton: css`
        background: #38bdf8;
        color: #09090b;
        border: none;
        border-radius: 999px;
        padding: 7px 14px;
        font-size: 15px;
        font-weight: 600;
        cursor: pointer;
        transition: opacity 0.15s ease;
        &:hover {
            opacity: 0.9;
        }
        &.stop {
            background: #ef4444;
            color: white;
        }
    `,
    tvKey: css`
        padding: 4px 10px;
        border: 1px solid rgba(255, 255, 255, 0.4);
        border-radius: 7px;
        font-family: monospace;
        font-weight: 700;
        background: rgba(255, 255, 255, 0.12);
        color: white;
    `,
    liveDot: css`
        width: 10px;
        height: 10px;
        border-radius: 50%;
        background: #22c55e;
        box-shadow: 0 0 8px #22c55e;
        flex-shrink: 0;
    `,
    key: css`
        padding: 10px;
        border: 1px solid black;
        border-radius: 8px;
        font-family: monospace;
    `,
    qualityDock: css`
        position: absolute;
        left: 20px;
        bottom: 20px;
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 8px;
        z-index: 6;
        pointer-events: auto;
        transition: opacity 0.2s ease;
        &.subtle {
            opacity: 0.62;
            pointer-events: none;
        }
    `,
    qualityPill: css`
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 7px 14px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(24, 24, 27, 0.86);
        color: #f4f4f5;
        backdrop-filter: blur(8px);
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
        font-size: 13px;
        font-weight: 500;
        cursor: pointer;
        white-space: nowrap;
        &:hover {
            background: rgba(39, 39, 42, 0.94);
        }
    `,
    fpsBadge: css`
        color: #a1a1aa;
        font-variant-numeric: tabular-nums;
    `,
    qualityMenu: css`
        display: flex;
        align-items: center;
        gap: 4px;
        padding: 5px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(24, 24, 27, 0.94);
        backdrop-filter: blur(10px);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
    `,
    qualityOption: css`
        padding: 5px 11px;
        border: none;
        border-radius: 999px;
        background: transparent;
        color: #d4d4d8;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        &:hover {
            background: rgba(255, 255, 255, 0.1);
            color: #ffffff;
        }
        &.active {
            background: #38bdf8;
            color: #09090b;
            font-weight: 600;
        }
    `,
    clickHint: css`
        position: absolute;
        left: 50%;
        transform: translateX(-50%);
        bottom: -70px;
        display: inline-flex;
        align-items: center;
        gap: 10px;
        padding: 10px 20px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(24, 24, 27, 0.86);
        color: #f4f4f5;
        backdrop-filter: blur(8px);
        box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35);
        font-size: 14px;
        font-weight: 500;
        white-space: nowrap;
        pointer-events: none;
        opacity: 0;
        transition: all 0.25s ease;
        &.show {
            bottom: 24px;
            opacity: 1;
        }
    `,
    hintDot: css`
        color: rgba(255, 255, 255, 0.45);
    `,
    navDock: css`
        position: absolute;
        right: 20px;
        bottom: 20px;
        z-index: 6;
        pointer-events: auto;
        transition: opacity 0.2s ease;
        &.subtle {
            opacity: 0.62;
            pointer-events: none;
        }
    `,
    navSwitch: css`
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 4px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(24, 24, 27, 0.88);
        backdrop-filter: blur(8px);
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
    `,
    navOption: css`
        padding: 6px 13px;
        border: none;
        border-radius: 999px;
        background: transparent;
        color: #d4d4d8;
        font-size: 13px;
        font-weight: 500;
        cursor: pointer;
        white-space: nowrap;
        transition: background 0.15s ease, color 0.15s ease;
        &:hover {
            background: rgba(255, 255, 255, 0.1);
            color: #ffffff;
        }
        &.active {
            background: #38bdf8;
            color: #09090b;
            font-weight: 600;
        }
    `,
}

export default styles;
