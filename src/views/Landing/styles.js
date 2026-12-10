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
        max-width: 1120px;
        padding: 0 48px;
        margin: 0 auto;
        display: flex;
        flex-direction: row;
        font-family: helvetica, sans-serif;
        align-items: center;
        justify-content: space-between;
        gap: 64px;
        box-sizing: border-box;
        @media screen and (max-width: 1024px) {
            gap: 40px;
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
        flex: 0.9;
        min-width: 260px;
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
            font-size: 1.75rem;
            font-weight: 400;
            height: 100%;
            min-height: 55px;
            padding: 0 160px 0 20px;
            width: 300px;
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
}

export default styles;
