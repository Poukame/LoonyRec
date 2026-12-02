import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';

export default defineConfig({
  main: {
    build: {
      rollupOptions: { input: { index: resolve(__dirname, 'src/main/index.ts') } },
    },
  },
  preload: {
    build: {
      rollupOptions: { input: { index: resolve(__dirname, 'src/preload/index.ts') } },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    build: {
      rollupOptions: {
        input: {
          home: resolve(__dirname, 'src/renderer/home/index.html'),
          bubble: resolve(__dirname, 'src/renderer/bubble/index.html'),
          overlay: resolve(__dirname, 'src/renderer/overlay/index.html'),
          controlbar: resolve(__dirname, 'src/renderer/controlbar/index.html'),
        },
      },
    },
  },
});
