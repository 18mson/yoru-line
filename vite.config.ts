import { defineConfig } from 'vite';

export default defineConfig({
  resolve: {
    alias: [
      // Paksa semua impor 'three' (termasuk addons seperti GLTFLoader) memakai satu instance three/webgpu
      { find: /^three$/, replacement: 'three/webgpu' },
    ],
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        main: 'index.html',
        preview: 'preview.html',
      },
    },
  },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
} as never);
