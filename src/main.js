// Main V10 — V9 + UV presence console check (True/False)
// Features carried over from V9 (TransformControls, textures, HUDs, etc.)
// NEW: After the GLB loads, log whether all meshes have UVs attached.

// ===== Imports =====
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { TrackballControls } from 'three/examples/jsm/controls/TrackballControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';

// ===== Safe add helper (lets TransformControls through by using _root) =====
function safeAdd(target, ...objs) {
  for (const o of objs) {
    const obj3d = (o && o.isObject3D === true) ? o
               : (o && o._root && o._root.isObject3D === true) ? o._root
               : null;
    if (!obj3d) { console.warn('⚠️ safeAdd blocked non-Object3D:', o, 'target =', target); continue; }
    target.add(obj3d);
  }
}

const DEBUG_FORCE_SIMPLE_MATERIALS = false;

// ===== HUD helpers =====
const setHUD = (msg) => console.log(msg);
function norm180(deg){ const x = ((deg + 180) % 360 + 360) % 360 - 180; return x; }
function fmt(d){ return (Math.round(d*10)/10).toFixed(1).padStart(6,' '); }

// ===== Renderer & canvas =====
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.5;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.physicallyCorrectLights = true;
RectAreaLightUniformsLib.init();

// ---- Rotation HUD (bottom-left) ----
const rotHUD = document.createElement('div');
Object.assign(rotHUD.style, {
  position: 'fixed', left:'8px', bottom:'8px', padding:'6px 10px',
  background:'rgba(0,0,0,0.55)', color:'#e6e6e6',
  fontFamily:'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
  fontSize:'12px', lineHeight:'1.25', borderRadius:'6px',
  letterSpacing:'0.2px', pointerEvents:'none', zIndex:'9999', whiteSpace:'pre'
});
rotHUD.textContent = '⟳ rot(deg)  X=0.0  Y=0.0  Z=0.0';
document.body.appendChild(rotHUD);

// ---- Delta HUD (top-right) ----
const deltaHUD = document.createElement('div');
Object.assign(deltaHUD.style, {
  position:'fixed', right:'8px', top:'8px', padding:'6px 10px',
  background:'rgba(0,0,0,0.55)', color:'#e6e6e6', borderRadius:'6px',
  fontFamily:'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
  fontSize:'12px', lineHeight:'1.25', letterSpacing:'0.2px', pointerEvents:'none', zIndex:'9999', whiteSpace:'pre'
});
deltaHUD.textContent = 'Δ translate: —\nΔ rotate: —';
document.body.appendChild(deltaHUD);

// ---- Toolbar (top-left) ----
const ui = document.createElement('div');
Object.assign(ui.style, {
  position:'fixed', left:'8px', top:'8px', zIndex:'10000',
  background:'rgba(0,0,0,0.6)', color:'#fff', padding:'8px 10px',
  borderRadius:'6px', font:'12px/1.2 ui-sans-serif, system-ui, -apple-system, Segoe UI'
});
ui.innerHTML = `
  <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center">
    <button id="mTranslate">T</button>
    <button id="mRotate">R</button>
    <button id="mScale">S</button>
    <label style="margin-left:6px"><input id="chkSnap" type="checkbox"> Snap</label>
    <input id="snapVal" type="number" step="0.1" value="0.5" style="width:56px" title="Translate: mm · Rotate: degrees · Scale: unit step">
    <label style="margin-left:6px"><input id="chkLocal" type="checkbox" checked> Local</label>
  </div>
  <div style="margin-top:6px; display:flex; gap:6px; align-items:center">
    <span>Group:</span>
    <select id="groupSelect"><option value="">(none)</option></select>
    <button id="btnAttachGroup">Attach</button>
    <button id="btnDetach">Detach</button>
  </div>
  <div id="selInfo" style="margin-top:6px; display:flex; gap:6px; align-items:center">
    <span>Selected:</span>
    <span id="selLabel">(none)</span>
  </div>
  <!-- Manual Transform Panel -->
  <div id="panelXform" style="margin-top:8px; padding:8px; background:rgba(255,255,255,0.06); border-radius:6px; display:none">
    <div style="font-weight:600; margin-bottom:4px">Manual Transform</div>
    <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap">
      <span style="opacity:.8">Abs (mm/deg):</span>
      X: <input id="absTx" type="number" step="0.1" style="width:64px">
      Y: <input id="absTy" type="number" step="0.1" style="width:64px">
      Z: <input id="absTz" type="number" step="0.1" style="width:64px">
      Rx: <input id="absRx" type="number" step="0.1" style="width:64px">
      Ry: <input id="absRy" type="number" step="0.1" style="width:64px">
      Rz: <input id="absRz" type="number" step="0.1" style="width:64px">
      <button id="btnReadAbs">Read</button>
      <button id="btnApplyAbs">Apply</button>
    </div>
    <div style="margin-top:6px; display:flex; gap:8px; align-items:center; flex-wrap:wrap">
      <span style="opacity:.8">Δ (mm/deg):</span>
      dX: <input id="dTx" type="number" step="0.1" style="width:64px" value="0">
      dY: <input id="dTy" type="number" step="0.1" style="width:64px" value="0">
      dZ: <input id="dTz" type="number" step="0.1" style="width:64px" value="0">
      dRx: <input id="dRx" type="number" step="0.1" style="width:64px" value="0">
      dRy: <input id="dRy" type="number" step="0.1" style="width:64px" value="0">
      dRz: <input id="dRz" type="number" step="0.1" style="width:64px" value="0">
      <button id="btnApplyDelta">Apply Δ</button>
      <button id="btnZeroDelta">Zero Δ</button>
    </div>
    <div style="margin-top:4px; opacity:.7">Inputs respect the <b>Local</b> toggle.</div>
  </div>
  <div style="margin-top:6px; opacity:0.85">Hint: click a tooth (FDI) to select · W/E/R switch modes</div>
`;
document.body.appendChild(ui);

const $ = (sel)=>ui.querySelector(sel);
const selLabel = ui.querySelector('#selLabel');
function setSelectedLabel(text){ if (selLabel) selLabel.textContent = text; }

// Manual Transform helpers
const panelX = ui.querySelector('#panelXform');
const absTx=$('#absTx'), absTy=$('#absTy'), absTz=$('#absTz');
const absRx=$('#absRx'), absRy=$('#absRy'), absRz=$('#absRz');
const dTx=$('#dTx'), dTy=$('#dTy'), dTz=$('#dTz');
const dRx=$('#dRx'), dRy=$('#dRy'), dRz=$('#dRz');
function showXformPanel(show){ if(panelX) panelX.style.display = show? 'block':'none'; }
function deg2rad(d){ return d * Math.PI / 180; }
function rad2deg(r){ return r * 180 / Math.PI; }
function readAbsFromObj(){ const obj = transformControls.object; if(!obj) return; const useLocal=$('#chkLocal').checked; const p=new THREE.Vector3(); const q=new THREE.Quaternion(); if(useLocal){ p.copy(obj.position); q.copy(obj.quaternion);} else { obj.getWorldPosition(p); obj.getWorldQuaternion(q);} const e=new THREE.Euler().setFromQuaternion(q,'XYZ'); absTx.value=p.x.toFixed(2); absTy.value=p.y.toFixed(2); absTz.value=p.z.toFixed(2); absRx.value=rad2deg(e.x).toFixed(2); absRy.value=rad2deg(e.y).toFixed(2); absRz.value=rad2deg(e.z).toFixed(2); }
function setWorldTRS(obj, pos, eul){ const parent=obj.parent; parent.updateWorldMatrix(true,true); const mWorld = new THREE.Matrix4().compose(pos, new THREE.Quaternion().setFromEuler(eul), obj.scale.clone()); const invParent = new THREE.Matrix4().copy(parent.matrixWorld).invert(); const mLocal = new THREE.Matrix4().multiplyMatrices(invParent, mWorld); obj.matrix.copy(mLocal); obj.matrix.decompose(obj.position, obj.quaternion, obj.scale); }
function applyAbsFromUI(){ const obj = transformControls.object; if(!obj) return; const useLocal=$('#chkLocal').checked; const px=parseFloat(absTx.value)||0, py=parseFloat(absTy.value)||0, pz=parseFloat(absTz.value)||0; const ex=deg2rad(parseFloat(absRx.value)||0), ey=deg2rad(parseFloat(absRy.value)||0), ez=deg2rad(parseFloat(absRz.value)||0); const eul=new THREE.Euler(ex,ey,ez,'XYZ'); if(useLocal){ obj.position.set(px,py,pz); obj.quaternion.setFromEuler(eul); } else { setWorldTRS(obj, new THREE.Vector3(px,py,pz), eul); } }
function zeroDeltaUI(){ dTx.value=dTy.value=dTz.value=dRx.value=dRy.value=dRz.value='0'; }
function applyDeltaFromUI(){ const obj=transformControls.object; if(!obj) return; const useLocal=$('#chkLocal').checked; const dx=parseFloat(dTx.value)||0, dy=parseFloat(dTy.value)||0, dz=parseFloat(dTz.value)||0; const rx=deg2rad(parseFloat(dRx.value)||0), ry=deg2rad(parseFloat(dRy.value)||0), rz=deg2rad(parseFloat(dRz.value)||0); if(useLocal){ obj.translateX(dx); obj.translateY(dy); obj.translateZ(dz); obj.rotateX(rx); obj.rotateY(ry); obj.rotateZ(rz); } else { const pNow=new THREE.Vector3(); obj.getWorldPosition(pNow); const qNow=obj.getWorldQuaternion(new THREE.Quaternion()); const pNext=pNow.add(new THREE.Vector3(dx,dy,dz)); const qDelta=new THREE.Quaternion().setFromEuler(new THREE.Euler(rx,ry,rz,'XYZ')); const qNext=qDelta.multiply(qNow); setWorldTRS(obj, pNext, new THREE.Euler().setFromQuaternion(qNext,'XYZ')); } }
$('#btnReadAbs').addEventListener('click', readAbsFromObj);
$('#btnApplyAbs').addEventListener('click', ()=>{ applyAbsFromUI(); readAbsFromObj(); });
$('#btnApplyDelta').addEventListener('click', ()=>{ applyDeltaFromUI(); readAbsFromObj(); });
$('#btnZeroDelta').addEventListener('click', ()=>{ zeroDeltaUI(); });

// ===== Scene / Camera / Controls =====
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0a0a);

const turntable = new THREE.Group();
scene.add(turntable);

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.01, 5000);
camera.position.set(0.2, 0.15, 0.6);

async function setupEnvironment() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  try {
    setHUD('Loading HDR environment…');
    const hdrTex = await new HDRLoader().loadAsync('/env/studio.hdr');
    hdrTex.mapping = THREE.EquirectangularReflectionMapping;
    const envMap = pmrem.fromEquirectangular(hdrTex).texture;
    scene.environment = envMap; scene.background = null; hdrTex.dispose();
    setHUD('✅ HDR environment loaded');
  } catch (e) {
    console.warn('HDR load failed, using RoomEnvironment fallback.', e);
    const env = pmrem.fromScene(new RoomEnvironment(renderer), 0.02).texture;
    scene.environment = env; scene.background = new THREE.Color(0xeeeeee);
    setHUD('ℹ️ Using fallback RoomEnvironment');
  }
}
await setupEnvironment();

// Lights
const hemi = new THREE.HemisphereLight(0xffffff, 0x303030, 0.25); scene.add(hemi);
const key = new THREE.DirectionalLight(0xffffff, 2.4); key.position.set(0.8, 1.4, 0.8); key.castShadow = true;
key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 4; key.shadow.bias = 0.00025; key.shadow.normalBias = 0.02; scene.add(key);
const fill = new THREE.DirectionalLight(0xffffff, 0.9); fill.position.set(-1.2, 0.8, -0.6); scene.add(fill);
const rim = new THREE.DirectionalLight(0xffffff, 0.7); rim.position.set(-0.2, 1.0, 1.4); scene.add(rim);
const panelSize = 2.0;
const rectLeft  = new THREE.RectAreaLight(0xffffff, 60, panelSize, panelSize); rectLeft.position.set(-1.2, 1.2, 0.6); rectLeft.lookAt(0,0.3,0); scene.add(rectLeft);
const rectRight = new THREE.RectAreaLight(0xffffff, 40, panelSize, panelSize); rectRight.position.set(1.2, 1.0, -0.4); rectRight.lookAt(0,0.3,0); scene.add(rectRight);

// TrackballControls + simple turntable drag fallback
const controls = new TrackballControls(camera, renderer.domElement);
controls.noRotate = false; controls.noZoom = false; controls.noPan = false;
controls.rotateSpeed = 4.0; controls.zoomSpeed = 1.2; controls.panSpeed = 0.8;
controls.staticMoving = true; controls.dynamicDampingFactor = 0.2;

let draggingTurntable = false; let lastX = 0, lastY = 0;
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return; if (transformControls.object) return;
  draggingTurntable = true; lastX = e.clientX; lastY = e.clientY;
  renderer.domElement.setPointerCapture(e.pointerId);
});
renderer.domElement.addEventListener('pointerup', (e) => {
  if (e.button !== 0) return; draggingTurntable = false; renderer.domElement.releasePointerCapture(e.pointerId);
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!draggingTurntable) return; if (transformControls.dragging) return;
  const dx = e.clientX - lastX; const dy = e.clientY - lastY; lastX = e.clientX; lastY = e.clientY;
  turntable.rotation.y += dx * 0.005; turntable.rotation.x += dy * 0.003;
  const maxPitch = Math.PI / 2.2; turntable.rotation.x = Math.max(-maxPitch, Math.min(maxPitch, turntable.rotation.x));
});

// ===== Loaders & textures =====
const loader = new GLTFLoader();
const texLoader = new THREE.TextureLoader();
let TEETH_TEX = null; let GUMS_TEX = null;
const TEX_STATUS = { teethLoaded:false, gumsLoaded:false, teethMeshes:0, gumsMeshes:0, teethApplied:0, gumsApplied:0, teethNoUV:0, gumsNoUV:0 };

// Console-only status output
function updateTextureStatusConsole() {
  console.log(`🦷 Teeth Texture: applied ${TEX_STATUS.teethApplied}/${TEX_STATUS.teethMeshes} | Missing UVs: ${TEX_STATUS.teethNoUV}`);
  console.log(`🩸 Gums Texture:  applied ${TEX_STATUS.gumsApplied}/${TEX_STATUS.gumsMeshes} | Missing UVs: ${TEX_STATUS.gumsNoUV}`);
}

// ===== Helpers =====
function addGround(y, size) {
  const planeGeo = new THREE.PlaneGeometry(size, size);
  const shadowMat = new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.18 });
  const ground = new THREE.Mesh(planeGeo, shadowMat);
  ground.rotation.x = -Math.PI / 2; ground.position.y = y; ground.receiveShadow = true; scene.add(ground);
}
function frameObject(object) {
  const box = new THREE.Box3().setFromObject(object);
  const center = box.getCenter(new THREE.Vector3());
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const radius = Math.max(sphere.radius, 1e-6);
  controls.target.copy(center);
  camera.near = Math.max(radius / 1000, 1e-6); camera.far  = radius * 1000; camera.updateProjectionMatrix();
  const fov = camera.fov * Math.PI / 180; let distance = radius / Math.sin(fov / 2) * 1.6;
  const dir = new THREE.Vector3(1, 0.6, 1).normalize(); camera.position.copy(center).addScaledVector(dir, distance);
  camera.lookAt(center); controls.minDistance = radius * 0.02; controls.maxDistance = radius * 300.0; controls.update();
  addGround(center.y - radius * 1.05, radius * 2.2);
}

function applyFinalMaterials(root) {
  TEX_STATUS.teethMeshes = 0; TEX_STATUS.gumsMeshes = 0; TEX_STATUS.teethApplied = 0; TEX_STATUS.gumsApplied = 0; TEX_STATUS.teethNoUV = 0; TEX_STATUS.gumsNoUV = 0;
  root.traverse((o)=>{
    if (o.isMesh) {
      const isGums = (o.name === 'Gums' || o.parent?.name === 'GumsGroup');
      const hasUV = !!o.geometry.attributes.uv;
      if (isGums) {
        TEX_STATUS.gumsMeshes++;
        const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(0xee7777), metalness: 0, roughness: 0.2, envMapIntensity: 0.7, side: THREE.FrontSide, map: (hasUV && GUMS_TEX) ? GUMS_TEX : null });
        if (hasUV && GUMS_TEX) TEX_STATUS.gumsApplied++; else if (!hasUV) TEX_STATUS.gumsNoUV++;
        o.material = m;
      } else {
        TEX_STATUS.teethMeshes++;
        const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0, roughness: 0.18, clearcoat: 1.0, clearcoatRoughness: 0.15, reflectivity: 0.9, transmission: 0, ior: 1.4, thickness: 0.1, envMapIntensity: 2.2, side: THREE.FrontSide });
        if (hasUV && TEETH_TEX) { m.map = TEETH_TEX; TEX_STATUS.teethApplied++; } else if (!hasUV) { TEX_STATUS.teethNoUV++; }
        m.polygonOffset = true; m.polygonOffsetFactor = 1; m.polygonOffsetUnits = 1; o.material = m;
      }
      o.castShadow = true; o.receiveShadow = true;
    }
  });
  updateTextureStatusConsole();
}

function applySimpleDebugMaterials(root){
  TEX_STATUS.teethMeshes = 0; TEX_STATUS.gumsMeshes = 0; TEX_STATUS.teethApplied = 0; TEX_STATUS.gumsApplied = 0; TEX_STATUS.teethNoUV = 0; TEX_STATUS.gumsNoUV = 0;
  root.traverse((o)=>{
    if (o.isMesh) {
      const isGums = (o.name==='Gums'||o.parent?.name==='Gums'); const hasUV = !!o.geometry.attributes.uv; if (isGums) TEX_STATUS.gumsMeshes++; else TEX_STATUS.teethMeshes++;
      if (hasUV && ((isGums && GUMS_TEX) || (!isGums && TEETH_TEX))) { if (isGums) TEX_STATUS.gumsApplied++; else TEX_STATUS.teethApplied++; } else if (!hasUV) { if (isGums) TEX_STATUS.gumsNoUV++; else TEX_STATUS.teethNoUV++; }
      o.material = new THREE.MeshStandardMaterial({ color: isGums?0xcc7a7a:0xffffff, roughness: isGums?0.6:0.35, metalness: 0.0, envMapIntensity: 1.4, side: THREE.DoubleSide, map: hasUV ? (isGums ? GUMS_TEX : TEETH_TEX) : null });
    }
  });
  updateTextureStatusConsole();
}

function liftCommonBlackCauses(root){
  scene.add(new THREE.AmbientLight(0xffffff, 0.35));
  root.traverse((o)=>{
    if (o.isMesh) {
      if (!o.geometry.attributes.normal || o.geometry.attributes.normal.count===0) o.geometry.computeVertexNormals();
      if (o.material && o.material.map && !o.geometry.attributes.uv) { o.material.map = null; o.material.needsUpdate = true; }
      o.castShadow = false; o.receiveShadow = false;
    }
  });
}
function restoreShadows(root){ root.traverse(o=>{ if(o.isMesh){ o.castShadow = true; o.receiveShadow = true; } }); }

// Labeled axes helper with sprites
function createLabeledAxes(size = 0.2) {
  const group = new THREE.Group(); group.add(new THREE.AxesHelper(size));
  function makeLabel(txt, color, dir){
    const canvas = document.createElement('canvas'); canvas.width = 128; canvas.height = 128;
    const ctx = canvas.getContext('2d'); ctx.clearRect(0,0,128,128); ctx.fillStyle = color; ctx.font = 'bold 24px system-ui, -apple-system, Segoe UI, Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(txt, 64, 64);
    const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
    const sprite = new THREE.Sprite(mat); sprite.scale.set(size * 0.4, size * 0.4, 1); sprite.position.copy(dir.clone().normalize().multiplyScalar(size * 1.1));
    return sprite;
  }
  group.add(makeLabel('X', '#ff0000', new THREE.Vector3(1, 0, 0)));
  group.add(makeLabel('Y', '#00ff00', new THREE.Vector3(0, 1, 0)));
  group.add(makeLabel('Z', '#0000ff', new THREE.Vector3(0, 0, 1)));
  return group;
}
const axesGroup = new THREE.Group(); turntable.add(axesGroup); safeAdd(axesGroup, createLabeledAxes(0.2));
function autoScaleAxes(object){ object.updateWorldMatrix(true, true); const box = new THREE.Box3().setFromObject(object); const size = box.getSize(new THREE.Vector3()); const centerWorld = box.getCenter(new THREE.Vector3()); const centerLocal = turntable.worldToLocal(centerWorld.clone()); const radius = size.length()*6.0; const s = Math.max(radius*0.3, 0.05); axesGroup.scale.setScalar(s); axesGroup.position.copy(centerLocal); }

// ===== Selection + TransformControls =====
const raycaster = new THREE.Raycaster(); const mouse = new THREE.Vector2();
const transformControls = new TransformControls(camera, renderer.domElement);
scene.add(transformControls._root || transformControls);
transformControls.setSize(0.9); transformControls.visible = true;

// Centered-gizmo attach/detach helpers
let _attachState = null; // { pivot, target, parent }
function attachCentered(target){
  if (!target) return;
  const box = new THREE.Box3().setFromObject(target); const centerWorld = box.getCenter(new THREE.Vector3());
  const parent = target.parent; parent.updateWorldMatrix(true, true);
  const parentInv = new THREE.Matrix4().copy(parent.matrixWorld).invert();
  const centerLocal = centerWorld.clone().applyMatrix4(parentInv);
  const pivot = new THREE.Group(); pivot.name = 'GizmoPivot'; pivot.position.copy(centerLocal); parent.add(pivot);
  target.updateWorldMatrix(true, true); const mWorld = target.matrixWorld.clone(); pivot.updateWorldMatrix(true, true);
  const invPivot = new THREE.Matrix4().copy(pivot.matrixWorld).invert(); const mLocal = new THREE.Matrix4().multiplyMatrices(invPivot, mWorld);
  target.matrix.copy(mLocal); target.matrix.decompose(target.position, target.quaternion, target.scale);
  pivot.add(target); _attachState = { pivot, target, parent }; transformControls.attach(pivot);
  showXformPanel(true); readAbsFromObj(); zeroDeltaUI();
}
function detachAndRestore(){
  transformControls.detach();
  if (_attachState){ const { pivot, target, parent } = _attachState; target.updateWorldMatrix(true, true); const world = target.matrixWorld.clone(); parent.add(target); parent.updateWorldMatrix(true, true); const invParent = new THREE.Matrix4().copy(parent.matrixWorld).invert(); const local = new THREE.Matrix4().multiplyMatrices(invParent, world); target.matrix.copy(local); target.matrix.decompose(target.position, target.quaternion, target.scale); parent.remove(pivot); _attachState = null; }
  showXformPanel(false);
}

// Disable Trackball while dragging gizmo & prepare delta base
let _deltaBase = null; // { worldPos, worldQuat, localPos, localQuat }
transformControls.addEventListener('dragging-changed', (e)=>{
  controls.enabled = !e.value; const obj = transformControls.object;
  if (e.value && obj) {
    const wp = new THREE.Vector3(); obj.getWorldPosition(wp);
    _deltaBase = { worldPos: wp.clone(), worldQuat: obj.getWorldQuaternion(new THREE.Quaternion()).clone(), localPos: obj.position.clone(), localQuat: obj.quaternion.clone() };
    deltaHUD.textContent = 'Δ translate:  x=0.0  y=0.0  z=0.0  |v|=0.0 mm\nΔ rotate:     x=0.0° y=0.0° z=0.0°';
  }
});

// Highlighting helpers
let highlightedList = [];
function clearHighlights(){ for (const m of highlightedList){ if (m && m.material?.emissive){ m.material.emissive.setHex(m.__origEmissive ?? 0x000000); } } highlightedList = []; }
function highlightOne(mesh){ if (mesh && mesh.material && 'emissive' in mesh.material){ if (mesh.__origEmissive === undefined){ mesh.__origEmissive = mesh.material.emissive.getHex(); } mesh.material.emissive.setHex(0xffff00); highlightedList.push(mesh); } }
function highlightSingle(mesh){ clearHighlights(); highlightOne(mesh); }
function highlightAllIn(root){ clearHighlights(); root.traverse(o=>{ if (o.isMesh) highlightOne(o); }); }

// Tooth node finder (FDI node under klass, under TeethGroup)
function findToothNode(obj, teethGroup){ let cur = obj; while (cur && cur !== teethGroup) { if (cur.parent && cur.parent.parent === teethGroup) return cur; cur = cur.parent; } return null; }

let ROOT = null; let TEETH_GROUP = null; let GUMS_GROUP = null;
const KLASS_GROUPS = new Map(); // name -> Object3D
const TOOTH_NODES  = new Map(); // FDI -> Object3D

function populateGroupsUI(){ const sel = $('#groupSelect'); sel.innerHTML = `<option value="">(none)</option>`; sel.append(new Option('TeethGroup', 'TeethGroup')); for (const [name] of KLASS_GROUPS) sel.append(new Option(name, name)); }

function attachToGroup(name){
  if (!name) return;
  if (name === 'TeethGroup' && TEETH_GROUP) { detachAndRestore(); attachCentered(TEETH_GROUP); transformControls.setMode('translate'); setSelectedLabel('Group: TeethGroup'); highlightAllIn(TEETH_GROUP); return; }
  const grp = KLASS_GROUPS.get(name);
  if (grp) { detachAndRestore(); attachCentered(grp); transformControls.setMode('translate'); setSelectedLabel('Group: ' + name); highlightAllIn(grp); }
}

$('#mTranslate').addEventListener('click', ()=> transformControls.setMode('translate'));
$('#mRotate').addEventListener('click',   ()=> transformControls.setMode('rotate'));
$('#mScale').addEventListener('click',    ()=> transformControls.setMode('scale'));
$('#chkSnap').addEventListener('change',  (e)=>{ const on = e.target.checked; const val = parseFloat($('#snapVal').value) || 0.5; transformControls.setTranslationSnap(on ? val : null); transformControls.setRotationSnap(on ? THREE.MathUtils.degToRad(val) : null); transformControls.setScaleSnap(on ? val : null); });
$('#snapVal').addEventListener('change', ()=> $('#chkSnap').dispatchEvent(new Event('change')));
$('#chkLocal').addEventListener('change', (e)=> transformControls.setSpace(e.target.checked ? 'local' : 'world'));
$('#btnAttachGroup').addEventListener('click', ()=> attachToGroup($('#groupSelect').value));
$('#btnDetach').addEventListener('click', ()=> { detachAndRestore(); clearHighlights(); setSelectedLabel('(none)'); deltaHUD.textContent = 'Δ translate: —\nΔ rotate: —'; _deltaBase = null; });

function updateDeltaHUD(){ const obj = transformControls.object; if (!obj || !_deltaBase) return; const useLocal = !!document.querySelector('#chkLocal')?.checked; let dv, qDelta; if (useLocal){ dv = obj.position.clone().sub(_deltaBase.localPos); qDelta = _deltaBase.localQuat.clone().invert().multiply(obj.quaternion); } else { const wpNow = new THREE.Vector3(); obj.getWorldPosition(wpNow); dv = wpNow.clone().sub(_deltaBase.worldPos); const wqNow = obj.getWorldQuaternion(new THREE.Quaternion()); qDelta = _deltaBase.worldQuat.clone().invert().multiply(wqNow); } const e = new THREE.Euler().setFromQuaternion(qDelta, 'XYZ'); const dx = fmt(dv.x), dy = fmt(dv.y), dz = fmt(dv.z), mag = fmt(dv.length()); const rx = fmt(THREE.MathUtils.radToDeg(e.x)), ry = fmt(THREE.MathUtils.radToDeg(e.y)), rz = fmt(THREE.MathUtils.radToDeg(e.z)); deltaHUD.textContent = `Δ translate:  x=${dx}  y=${dy}  z=${dz}  |v|=${mag} mm
Δ rotate:     x=${rx}° y=${ry}° z=${rz}°`; }

// Keyboard shortcuts
window.addEventListener('keydown', (ev)=>{ if (ev.target.tagName === 'INPUT' || ev.target.tagName === 'SELECT' || ev.target.isContentEditable) return; switch(ev.key.toLowerCase()){ case 'w': transformControls.setMode('translate'); break; case 'e': transformControls.setMode('rotate'); break; case 'r': transformControls.setMode('scale'); break; case 'q': detachAndRestore(); clearHighlights(); setSelectedLabel('(none)'); deltaHUD.textContent = 'Δ translate: —\nΔ rotate: —'; _deltaBase=null; break; case 'x': { const local = ($('#chkLocal').checked = !$('#chkLocal').checked); transformControls.setSpace(local ? 'local' : 'world'); break; } } });

// Click-to-select tooth (FDI)
const raycasterMeshes = [];
function refreshRayTargets(){ raycasterMeshes.length = 0; const rootForHits = TEETH_GROUP || ROOT; if (!rootForHits) return; rootForHits.traverse(o => { if (o.isMesh) raycasterMeshes.push(o); }); }
renderer.domElement.addEventListener('pointerdown', (e)=>{
  if (transformControls.dragging) return; if (e.button !== 0) return;
  const rect = renderer.domElement.getBoundingClientRect(); mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1; mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(mouse, camera); const hits = raycaster.intersectObjects(raycasterMeshes, true);
  if (hits.length) { const mesh = hits[0].object; highlightSingle(mesh); const toothNode = TEETH_GROUP ? (findToothNode(mesh, TEETH_GROUP) || mesh) : mesh; let target = toothNode; while (TEETH_GROUP && target.parent && target.parent.parent !== TEETH_GROUP) target = target.parent; detachAndRestore(); attachCentered(target); const fdi = target?.name || '(unknown)'; const klass = target?.parent?.name || '(unknown)'; if (TEETH_GROUP && target?.parent && target.parent.parent === TEETH_GROUP) setSelectedLabel(`Tooth ${fdi} (klass: ${klass})`); else setSelectedLabel(target?.name ? `FDI: ${target.name}` : '(none)'); }
});

// ===== Load textures first =====
TEETH_TEX = texLoader.load('/assets/teeth_texture.png', ()=>{ TEX_STATUS.teethLoaded = true; setHUD('✅ teeth_texture.png loaded'); }, undefined, (e)=>{ console.warn('teeth_texture.png failed', e); TEX_STATUS.teethLoaded = false; });
if (TEETH_TEX){ TEETH_TEX.colorSpace = THREE.SRGBColorSpace; TEETH_TEX.anisotropy = 8; }
GUMS_TEX  = texLoader.load('/assets/gums_texture.png',  ()=>{ TEX_STATUS.gumsLoaded = true;  setHUD('✅ gums_texture.png loaded');  }, undefined, (e)=>{ console.warn('gums_texture.png failed', e); TEX_STATUS.gumsLoaded = false; });
if (GUMS_TEX){ GUMS_TEX.colorSpace = THREE.SRGBColorSpace; GUMS_TEX.anisotropy = 8; }

// ===== UV presence check helper (NEW) =====
function reportUVStatus(root){
  let total = 0, withUV = 0, withoutUV = 0;
  root.traverse(o => {
    if (o.isMesh) {
      total++;
      if (o.geometry?.attributes?.uv) withUV++; else withoutUV++;
    }
  });
  const allHaveUV = total > 0 && withoutUV === 0;
  console.log(`🧩 UV check — meshes: ${total}, withUV: ${withUV}, withoutUV: ${withoutUV}`);
  console.log(`UVs attached to all meshes: ${allHaveUV ? 'True' : 'False'}`);
  return { total, withUV, withoutUV, allHaveUV };
}

// ===== Load GLB =====
setHUD('Loading teeth_gums.glb…');
loader.load(
  '/assets/teeth_gums.glb',
  (gltf)=>{
    setHUD('✅ GLB loaded');
    const ROOT_SCENE = gltf.scene; ROOT = ROOT_SCENE; safeAdd(turntable, ROOT);

    // NEW: Report UV status to console as True/False
    reportUVStatus(ROOT);

    liftCommonBlackCauses(ROOT);
    if (DEBUG_FORCE_SIMPLE_MATERIALS) applySimpleDebugMaterials(ROOT); else applyFinalMaterials(ROOT);

    TEETH_GROUP = ROOT.getObjectByName('TeethGroup') || ROOT.getObjectByName('teethgroup');
    GUMS_GROUP  = ROOT.getObjectByName('GumsGroup')  || ROOT.getObjectByName('gumsgroup');

    if (TEETH_GROUP) {
      TEETH_GROUP.children.forEach(k => { if (k.isObject3D) { KLASS_GROUPS.set(k.name, k); k.children.forEach(t => { if (t.isObject3D) TOOTH_NODES.set(t.name, t); }); } });
    }
    populateGroupsUI(); refreshRayTargets(); transformControls.setMode('translate'); frameObject(ROOT); restoreShadows(ROOT); autoScaleAxes(ROOT);
  },
  undefined,
  (err)=>{ console.error('❌ Failed to load GLB:', err); setHUD('❌ Failed to load GLB (see console)'); }
);

// ===== Resize =====
window.addEventListener('resize', ()=>{ camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix(); renderer.setSize(window.innerWidth, window.innerHeight); controls.handleResize?.(); });

// ===== Render loop =====
(function animate(){ requestAnimationFrame(animate); controls.update(); const euler = new THREE.Euler().setFromRotationMatrix(turntable.matrixWorld, 'XYZ'); const xDeg = norm180(THREE.MathUtils.radToDeg(euler.x)); const yDeg = norm180(THREE.MathUtils.radToDeg(euler.y)); const zDeg = norm180(THREE.MathUtils.radToDeg(euler.z)); rotHUD.textContent = `⟳ rot(deg)  X=${fmt(xDeg)}  Y=${fmt(yDeg)}  Z=${fmt(zDeg)}`; updateDeltaHUD(); renderer.render(scene, camera); })();
console.log('🚀 Main V10 ready (UV check + TransformControls + textures)');
