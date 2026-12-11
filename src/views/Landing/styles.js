import { css } from '@emotion/react'

const styles = {
    overlay: css`
        position: fixed;
        inset: 0;
        z-index: 20;
        pointer-events: none;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: opacity 0.55s ease;
        &.exiting {
            opacity: 0;
        }
    `,
    landing: css`
        width: 100%;
        max-width: 1180px;
        padding: 0 48px;
        margin: 0 auto;
        display: flex;
        flex-direction: row;
        font-family: helvetica, sans-serif;
        align-items: center;
        justify-content: space-between;
        gap: 96px;
        box-sizing: border-box;
        @media screen and (max-width: 1024px) {
            gap: 56px;
            padding: 0 32px;
        }
        @media screen and (max-width: 900px) {
            flex-direction: column;
            justify-content: flex-end;
            height: 100%;
            gap: 24px;
            max-width: 560px;
            padding: 24px;
        }
    `,
    avatarSpacer: css`
        flex: 1;
        min-width: 300px;
        pointer-events: none;
        @media screen and (max-width: 900px) {
            flex: 1;
            min-width: 0;
        }
    `,
    card: css`
        flex: 1.1;
        max-width: 540px;
        width: 100%;
        box-sizing: border-box;
        background: rgba(255, 255, 255, 0.96);
        backdrop-filter: blur(12px);
        border-radius: 24px;
        padding: 44px 42px;
        box-shadow: 0 24px 64px rgba(0, 0, 0, 0.28), 0 0 0 1px rgba(255, 255, 255, 0.7);
        pointer-events: auto;
        transition: opacity 0.5s ease, transform 0.6s cubic-bezier(0.22, 1, 0.36, 1);
        &.exiting {
            opacity: 0;
            transform: translateX(28px) scale(0.98);
            pointer-events: none;
        }
        h1 {
            font-size: 3.25rem;
            line-height: 1.08;
            margin: 0;
            color: #111827;
            @media screen and (max-width: 1024px) {
                font-size: 2.6rem;
            }
            @media screen and (max-width: 500px) {
                font-size: 2.1rem;
            }
        }
        h2 {
            font-size: 1.35rem;
            font-weight: 300;
            line-height: 1.4;
            margin: 14px 0 34px;
            color: #5f6368;
            @media screen and (max-width: 500px) {
                font-size: 1.1rem;
                margin-bottom: 24px;
            }
        }
        @media screen and (max-width: 600px) {
            padding: 30px 24px;
            border-radius: 20px;
        }
    `,
    logo: css`
        margin-bottom: 18px;
        max-width: 112px;
        display: block;
    `,
    buttonGroup: css`
        display: flex;
        flex-direction: row;
        gap: 12px;
        flex-wrap: wrap;
        align-items: center;
        & > button {
            white-space: nowrap;
        }
        @media screen and (max-width: 400px) {
            justify-content: center;
        }
    `,
    inputGroup: css`
        position: relative;
        input[type="text"] {
            box-sizing: border-box;
            font-size: 1.15rem;
            font-weight: 400;
            letter-spacing: 0.02em;
            height: 100%;
            min-height: 55px;
            padding: 0 148px 0 18px;
            width: 340px;
            max-width: 100%;
            margin: 0;
            border-radius: 25px;
            appearance: none;
            border: 1px solid #c7c7c7;
            background: white;
        }
        input[type="submit"] {
            position: absolute;
            right: 3px;
            top: 3px;
            padding-top: 15px;
            padding-bottom: 15px;
        }
    `,
    loadingPill: css`
        position: fixed;
        left: 24px;
        bottom: 24px;
        display: inline-flex;
        align-items: center;
        gap: 10px;
        padding: 9px 16px 11px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(24, 24, 27, 0.82);
        color: rgba(244, 244, 245, 0.9);
        backdrop-filter: blur(8px);
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.32);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 13px;
        font-weight: 500;
        font-variant-numeric: tabular-nums;
        pointer-events: none;
        overflow: hidden;
        opacity: 0;
        transform: translateY(8px);
        transition: opacity 0.35s ease, transform 0.35s ease;
        &.show {
            opacity: 1;
            transform: translateY(0);
        }
    `,
    loadingDot: css`
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #38bdf8;
        box-shadow: 0 0 8px rgba(56, 189, 248, 0.8);
        animation: hulloPulse 1.2s ease-in-out infinite;
        @keyframes hulloPulse {
            0%, 100% { opacity: 0.45; transform: scale(0.85); }
            50% { opacity: 1; transform: scale(1.1); }
        }
    `,
    loadingTrack: css`
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 2px;
        background: rgba(255, 255, 255, 0.1);
    `,
    loadingFill: css`
        height: 100%;
        background: #38bdf8;
        transition: width 0.18s ease-out;
    `,
}

export default styles;
