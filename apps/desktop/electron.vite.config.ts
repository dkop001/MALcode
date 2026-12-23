import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { join } from 'path';

export default defineConfig({
  main: {
    build: {
      outDir: 'dist/main',
      emptyOutDir: true,
      // Native addon (.node) is required at runtime, not bundled
      rollupOptions: {
        external: [
          '@copilot/shared',
          '@copilot/model',
          '@copilot/agent',
          '@copilot/native',
          'better-sqlite3',
          'keytar',
          'electron-log',
          'electron-updater',
          'ai',
          '@ai-sdk/openai',
          '@ai-sdk/anthropic',
          '@ai-sdk/google',
        ],
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: ['@copilot/shared'] })],
    resolve: {
      alias: {
        '@copilot/shared': join(__dirname, '../../packages/shared/src'),
      },
    },
    build: {
      outDir: 'dist/preload',
      emptyOutDir: true,
    },
  },
  renderer: {
    plugins: [react()],
    build: {
      outDir: 'dist/renderer',
      emptyOutDir: true,
    },
    resolve: {
      alias: {
        '@': join(__dirname, './src/renderer'),
        '@renderer': join(__dirname, './src/renderer'),
        '@shared': join(__dirname, '../../packages/shared/src'),
        '@realtime': join(__dirname, './src/renderer/realtime-voice.ts'),
      },
    },
  },
});
