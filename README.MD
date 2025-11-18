# VLM-driven Clear Aligner Treatment App
**Goal:** Build a POC that augments orthodontal treatment planning for clear aligner cases through high-resolution predictive 3D renderings and AI-chat functionality - enabling accurate predictions of results with minimal refinements.

## ⚙️ Setup

Prerequisites
- Install Node.js and add to your PATH
- Refer to requirements.txt

## Environment

```powershell
git clone https://github.com/jwick-rgb/aligners-llm-poc.git
cd C:\Users\<you>\aligners-llm-poc
python -m venv .venv
.\.venv\Scripts\activate
pip install --upgrade pip
pip install -r requirements.txt
```

1) From your project root, install Vite + Three. Will create node_modules library directory and package.json.
cd C:\Users\<you>\aligners-llm-poc
npm init -y
npm install three
npm install -D vite

2) Add Vite scripts to package.json
npm pkg set scripts.dev="vite" scripts.build="vite build" scripts.preview="vite preview"

3) Create the Vite entry points
- mkdir src in your project root
- Move main.js to src sub-folder
- Update index.html (in project root)
- Create vite.config.js in your project root to direct correct three.js import paths (see below)  

## 📁 Directory Layout

```
teeth-viewer/
│
├── src/
│   ├── main.js
├── public/
│   ├── assets/
│      ├── teeth_gums.glb
│      ├── teeth_texture.png
│      ├── gums_texture.png
├── env/
│   ├── studio.hdr
├── node_modules/
│   ├── <three.js libraries>
├── transform/
│   ├── prep_teeth_gums_from_indices.py
├── data/
│   ├── scans/
│   	 ├── curated_mesh.ply
│   ├── teeth_vectors/
│   	 ├── teeth_simple.json
├── index.html
├── package.json
├── vite.config.js
├── requirements.txt
└── README.md
```

## 🚀 Vite configuration
```js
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
```

## 🚀 Create teeth and gums mesh from scan

```powershell
python .\transform\prep_teeth_gums_from_indices.py --ply .\data\scans\curated_mesh.ply --json .\data\teeth_vectors\teeth_simple.json --out .\public\assets\teeth_gums.glb --uv_axis z --dilate_rings 1 --split_mode_teeth majority --split_mode_gums all --bridge_rings 1 --map_csv .\public\assets\tooth_map.csv
```

**Features:**
- Split an uncolored PLY into Teeth/Gums meshes using JSON vertex indices for teeth, with controls to:
- Dilate the teeth vertex mask by N topological rings (to kill seams).
- Choose face-keeping strictness per part (all | majority | any).
- Add a small "bridge" overlap for face selection only.
- Optionally shrink the gums inward along vertex normals.
- UV the gums cylindrically in order to apply teeth and gums textures in 3D viewer
- Export a GLB with individual tooth nodes along with parent 'Teeth' and 'Gums' nodes.

Terminal Arguments:
  python prep_teeth_gums_from_indices.py \
      --ply input.ply \
      --json teeth_simple.json \
      --out teeth_gums.glb \
      --uv_axis z \
      --dilate_rings 1 \
      --split_mode_teeth majority \
      --split_mode_gums all \
      --bridge_rings 1 \
      --shrink_gums 0.0 \
      --fill_holes

- Inputs: 
	- '/data/scans/curated_mesh.ply'
	- '/data/scans/teeth_vertices/teeth_simple.json'
- Outputs:
	'/public/assets/teeth_gums.glb'
	
## 🚀 Render 3D object using Three.js

```powershell
npm run dev
```

**Features:**
- Calls HTML file (index.html) and JS file (/src/main.js) containing three.js libraries to render 3D object of teeth_gums glb
- Inputs: 
	- '/public/assets/teeth_gums.glb'
	- '/public/assets/teeth_texture.png'
  - '/public/assets/gums_texture.png'
	- '/public/env/studio.hdr'
- Outputs:
	opens local network portal -> 'http://localhost:5173/' to view object

### License
MIT (for internal PoC use)

### Contact:
Maintainer - Cesar Romero
