import { css } from '@emotion/react'

const styles = {
    videos: css`
        position: fixed;
        top: -9999px;
        left: -9999px;
        width: 1px;
        height: 1px;
        opacity: 0.001;
        overflow: hidden;
        pointer-events: none;
        & > div {
            position: relative;
            width: 1px;
            height: 1px;
            video {
                background: black;
                position: absolute;
                top: 0;
                left: 0;
                width: 1px;
                height: 1px;
            }
        }
    `,
    videoId: css`
        position: absolute;
        bottom: 0;
        left: 0;
        background: #3262d6;
        color: white;
        font-size: 10px;
        padding: 2px;
        z-index: 2;
    `
}

export default styles;
