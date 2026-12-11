import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

function buildCsp(isProd) {
  // 'wasm-unsafe-eval' allows @react-three/drei's Meshopt/Draco WebAssembly decoders
  // without permitting JS eval() or new Function().
  const scriptSrc = isProd
    ? "script-src 'self' 'wasm-unsafe-eval' https://www.googletagmanager.com"
    : "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://www.googletagmanager.com";
  const connectSrc = isProd
    ? "connect-src 'self' blob: data: https://0.peerjs.com wss://0.peerjs.com https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com"
    : "connect-src 'self' blob: data: ws://localhost:* ws://127.0.0.1:* https://0.peerjs.com wss://0.peerjs.com https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com";

  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://www.google-analytics.com https://www.googletagmanager.com",
    "font-src 'self' data:",
    connectSrc,
    "worker-src 'self' blob:",
    "media-src 'self' blob: mediastream:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

const cspPlugin = {
  name: 'hullo-csp',
  transformIndexHtml(html, ctx) {
    const isProd = Boolean(ctx?.bundle);
    return [
      {
        tag: 'meta',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content: buildCsp(isProd),
        },
        injectTo: 'head-prepend',
      },
    ];
  },
};

export default defineConfig({
  plugins: [
    react({
      jsxImportSource: '@emotion/react',
      babel: {
        plugins: ['@emotion/babel-plugin'],
      },
    }),
    cspPlugin,
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('/three/')) return 'vendor-three';
          if (id.includes('/@react-three/') || id.includes('/three-stdlib/')) return 'vendor-r3f';
          if (id.includes('/peerjs/') || id.includes('/webrtc-adapter/')) return 'vendor-rtc';
          if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) return 'vendor-react';
        },
      },
    },
  },
})
