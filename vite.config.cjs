import { defineConfig } from 'vite';

export default defineConfig({
  resolve: {
    dedupe: ['three'],         // ensure a single runtime instance
  },
  optimizeDeps: {
    include: [
      'three',
      'three/examples/jsm/loaders/GLTFLoader',
      'three/examples/jsm/controls/TrackballControls',
      'three/examples/jsm/controls/TransformControls',
      'three/examples/jsm/environments/RoomEnvironment',
	  'three/examples/jsm/lights/RectAreaLightUniformsLib.js',
      'three/examples/jsm/loaders/HDRLoader'
    ],
  },
});
