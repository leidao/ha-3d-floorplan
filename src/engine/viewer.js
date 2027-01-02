/**
 * Core Warm-Minimalist 3D Home Floorplan Viewer Engine (v2.0).
 *
 * Highlights:
 *   - Direct `modelBytes` (`ArrayBuffer` / `Uint8Array`) + `modelUrl` loading with `idb-cache` reuse
 *   - Delayed `WebGLRenderer` creation (0 WebGL contexts allocated if aborted during fetch/parse)
 *   - 2-Pass static mesh batching (`mergeStaticMeshes`) executed before first `renderer.render()`
 *   - Mobile portrait auto-slimming (`<= 849px` or `mobile: true`): DPR <= 1.25, `antialias: false`,
 *     `stencil: false`, `128x128` heightfield, `12-tap` contact shadow, capped hardware `SpotLight`s
 *   - Optional dynamic 3D AC / fresh-air airflow ribbons (`createAirflowController`) with 0 idle rAF when off
 *   - Synchronous 390px JPEG snapshot (`onSnap`) inside render stack WITHOUT `preserveDrawingBuffer: true`
 *   - Safe teardown (1x1 canvas shrink, zero `forceContextLoss()`) & visibility-gated context-loss self-healing (max 2 rebuilds)
 */
import {
  Vector3,
  Vector2,
  Color,
  SRGBColorSpace,
  WebGLRenderer,
  ACESFilmicToneMapping,
  Scene,
  OrthographicCamera,
  HemisphereLight,
  DirectionalLight,
  Spherical,
  LoadingManager,
  Box3,
  Group,
  Mesh,
  BoxGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  MeshStandardMaterial,
  DoubleSide,
  SpotLight,
  Raycaster,
  Plane
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createSkyController } from './sky.js';
import { bakeFieldDataTexture, createRoomLightingField, pointInPolyXZ } from './field-baker.js';
import { createCurtainsController } from './curtains.js';
import { createAirflowController } from './airflow.js';
import { mergeStaticMeshes } from './batch-static.js';
import { createIdbCache, isValidGlbBuffer, IDB_STORES } from './idb-cache.js';
import {
  MAX_SHADER_FACADES,
  createWindowUniforms,
  createStripUniforms,
  attachFloorplanShader
} from './shader.js';
import { createMicroTexture } from './micro-texture.js';
import { extractHa3dMetadata, validateRuntimeMetadata } from './metadata.js';

const TOP_DIRECTION = new Vector3(0, 1, 0.115).normalize();
const DEFAULT_AXON_THETA = -0.56;
const DEFAULT_AXON_PHI = 0.88;
const PHI_LIMITS = [0.16, 1.32];
const MAX_ZOOM = 3.2;
const FADE_DURATION_MS = 190;
const CAMERA_TWEEN_MS = 220;
const FACADE_TWEEN_MS = 180;
const RESIZE_DEBOUNCE_MS = 180;
const SNAP_DEBOUNCE_MS = 5000;
const SNAP_TARGET_WIDTH = 390;
const SNAP_JPEG_QUALITY = 0.74;
const MOBILE_VIEWPORT_MAX_PX = 849;
const MAX_MOBILE_HARDWARE_SPOTLIGHTS = 4;
const MAX_CONTEXT_REBUILDS = 2;
const DEFAULT_CONTEXT_REBUILD_GRACE_MS = 380;
const SMART_CUTAWAY_LOW_Y = 0.42;
const SMART_CUTAWAY_DOT_THRESHOLD = 0.15;

const WARM_2600K = new Color(0xffbb78);
const COOL_6500K = new Color(0xd0e3ff);
const PURE_WHITE = new Color(0xffffff);

let sharedDefaultIdbCache = null;
function getSharedIdbCache() {
  if (!sharedDefaultIdbCache) {
    sharedDefaultIdbCache = createIdbCache(IDB_STORES.DB_NAME);
  }
  return sharedDefaultIdbCache;
}

function toArrayBuffer(input) {
  if (!input) return null;
  if (input instanceof ArrayBuffer) return input;
  if (ArrayBuffer.isView(input)) {
    if (input.byteOffset === 0 && input.byteLength === input.buffer.byteLength) {
      return input.buffer;
    }
    return input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
  }
  return null;
}

function detectMobileViewport(explicitMobile, host) {
  if (explicitMobile !== undefined && explicitMobile !== null) {
    return Boolean(explicitMobile);
  }
  if (typeof window !== 'undefined' && Number.isFinite(window.innerWidth) && window.innerWidth > 0) {
    return window.innerWidth <= MOBILE_VIEWPORT_MAX_PX;
  }
  const hostW = host?.clientWidth || 0;
  return hostW > 0 && hostW <= MOBILE_VIEWPORT_MAX_PX;
}

function countSceneMeshes(root) {
  if (!root || typeof root.traverse !== 'function') return 0;
  let count = 0;
  root.traverse((obj) => {
    if (obj.isMesh) count++;
  });
  return count;
}

export function kelvinOrAttrToColor(attrs = {}, defaultKelvin = 3000, outColor = new Color()) {
  if (
    Array.isArray(attrs.rgb_color) &&
    attrs.rgb_color.length === 3 &&
    attrs.rgb_color.every((v) => Number.isFinite(v) && v >= 0 && v <= 255) &&
    ['rgb', 'rgbw', 'rgbww', 'hs', 'xy'].includes(attrs.color_mode)
  ) {
    outColor.setRGB(
      attrs.rgb_color[0] / 255,
      attrs.rgb_color[1] / 255,
      attrs.rgb_color[2] / 255,
      SRGBColorSpace
    );
    return outColor;
  }
  const k = Number.isFinite(attrs.color_temp_kelvin) ? attrs.color_temp_kelvin : (defaultKelvin || 3000);
  const t = Math.min(1, Math.max(0, (k - 2600) / 3900));
  return outColor.copy(WARM_2600K).lerp(COOL_6500K, t).lerp(PURE_WHITE, 0.21);
}

/**
 * Create and mount a 3D floorplan viewer inside `host`.
 */
export async function createFloorplanViewer({
  host,
  modelUrl = null,
  modelBytes = null,
  modelBuffer = null,
  cacheKey = null,
  idbCache = null,
  snapshotCache = null,
  sidecarMetadata = null,
  hass = null,
  bindings = {},
  initialStates = null,
  theme = null,
  camera: cameraOpt = null,
  initialCamera = 'top',
  mobile = undefined,
  lowPower = false,
  acAirflow = false,
  enableBatching = true,
  motionEnabled = true,
  crossRoomFactor = 0.11,
  wallStyle = { color: '#f4eee3', opacity: 0.56, capColor: '#b7b0a1' },
  hassConfig = null,
  materialEnhancer = null,
  onSnap = null,
  onFrame = null,
  onRoomTap = null,
  onLightTap = null,
  onNotice = null,
  onContextLost = null,
  onContextChange = null,
  onError = null,
  signal = null,
  rendererFactory = null,
  _snapDebounceMs = SNAP_DEBOUNCE_MS,
  _contextRebuildGraceMs = DEFAULT_CONTEXT_REBUILD_GRACE_MS
}) {
  if (!host) throw new Error('createFloorplanViewer requires a DOM host element.');

  let destroyed = false;
  let active = true;
  let paused = false;
  let pendingResize = false;
  let contextLost = false;
  let contextRebuildCount = 0;
  let rafId = 0;
  let resizeDebounceTimer = 0;
  let snapDebounceTimer = 0;
  let contextHealTimer = 0;
  let visibilityHealHandler = null;
  let totalFramesRendered = 0;

  let renderer = null;
  let canvas = null;
  let canvasAbortCtrl = null;
  let resizeObs = null;
  let snapCanvas = null;
  let firstSnapCaptured = false;
  let pendingSnap = false;
  let lastSnapDataUrl = null;

  const pointers = new Map();
  let pointerDownOrigin = null;
  let draggedDuringGesture = false;
  const raycaster = new Raycaster();
  const ndc = new Vector2();

  const abortCtrl = new AbortController();
  const localSignal = abortCtrl.signal;
  let handleExternalAbort = null;
  if (signal) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    handleExternalAbort = () => {
      abortCtrl.abort();
      destroy();
    };
    signal.addEventListener('abort', handleExternalAbort, { once: true });
  }

  const isMobile = detectMobileViewport(mobile, host);
  const effectiveLowPower = Boolean(lowPower || isMobile);
  const cache =
    idbCache ||
    (snapshotCache && typeof snapshotCache.get === 'function' ? snapshotCache : null) ||
    (cacheKey || snapshotCache ? getSharedIdbCache() : null);

  const isDarkThemeHint =
    (typeof theme === 'string' && /midnight|obsidian|dusk|dark/i.test(theme)) ||
    (theme && typeof theme === 'object' && Number.isFinite(theme.exposure) && theme.exposure < 0.96);
  let currentExposure =
    theme && typeof theme === 'object' && Number.isFinite(theme.exposure) ? theme.exposure : 1.04;
  let snapBgColor =
    (theme && typeof theme === 'object' && theme.bgHex) || (isDarkThemeHint ? '#141821' : '#efe7db');

  let modelRoot = null;
  let modelBox = null;
  const modelCenter = new Vector3(0, 1.2, 0);
  const modelSize = new Vector3(10, 2.8, 10);
  let metadata = null;
  let degradedMode = false;
  let mergeStats = { before: 0, after: 0, mergedGroups: 0, vcGroups: 0, removed: 0 };

  let fieldInfo = null;
  let roomField = null;
  let microTexture = null;
  let curtainsCtrl = null;
  let airflowCtrl = null;
  let airflowEnabled = Boolean(acAirflow);
  let skyCtrl = null;
  let windowUniforms = null;
  let stripUniforms = null;
  const uCutY = { value: 2.85 };
  const uFacadeTop = { value: new Float32Array(MAX_SHADER_FACADES).fill(2.85) };
  const uHasFacadeAttr = { value: false };
  const initialCapColor =
    (theme && typeof theme === 'object' && theme.wallCapHex) || wallStyle?.capColor || '#b7b0a1';
  const uWallCapColor = { value: new Color(initialCapColor) };
  const facadeTargetTops = new Float32Array(MAX_SHADER_FACADES).fill(2.85);
  let facadeTween = null;

  const spotEntries = [];
  const hardwareSpotEntries = [];
  const stripEntries = [];
  const wallMaterials = new Set();
  let wallMode = 'smart'; // 'smart' | 'full' | 'transparent'

  const resolvedInitialCam = (cameraOpt || initialCamera) === 'axon' ? 'axon' : 'top';
  let cameraMode = resolvedInitialCam;
  const spherical = new Spherical(1, DEFAULT_AXON_PHI, DEFAULT_AXON_THETA);
  if (cameraMode === 'top') {
    spherical.setFromVector3(TOP_DIRECTION);
  }
  let cameraTween = null;
  let zoomScale = 1;
  let panX = 0;
  let panY = 0;
  let viewWidth = Math.max(1, host.clientWidth || 640);
  let viewHeight = Math.max(1, host.clientHeight || 480);

  const effectiveInitialStates = initialStates || hass?.states || {};
  const effectiveHassConfig = hassConfig || hass?.config || null;
  let currentBindings = normalizeBindings(bindings);
  let latestStates = { ...effectiveInitialStates };
  let latestCoverOverrides = {};
  let latestWeatherId = currentBindings.weather || null;
  let prevLightLevels = new Map();
  let activeLightFade = null;
  let customTimeMs = Date.now();

  function throwIfAborted() {
    if (destroyed || localSignal.aborted) {
      if (modelRoot) {
        disposeObject3D(modelRoot);
        modelRoot = null;
      }
      throw new DOMException('Aborted', 'AbortError');
    }
  }

  // --- Phase 1: Model Fetch / Bytes Parse & Metadata Extraction (ZERO WebGL context allocated yet!) ---
  const inlineBytes = modelBytes ?? modelBuffer ?? null;
  let rawGlbBytes = null;
  let loadedFromCache = false;
  const modelStoreKey = cacheKey || modelUrl || null;

  async function fetchFreshModelBytes() {
    const resp = await fetch(modelUrl, { signal: localSignal });
    throwIfAborted();
    if (!resp.ok) {
      throw new Error(`模型加载失败 (HTTP ${resp.status})`);
    }
    const bytes = await resp.arrayBuffer();
    throwIfAborted();
    return bytes;
  }

  try {
    throwIfAborted();

    if (inlineBytes) {
      rawGlbBytes = toArrayBuffer(inlineBytes);
      if (!rawGlbBytes || rawGlbBytes.byteLength < 12) {
        throw new Error('内联 3D 模型字节 (modelBytes) 无效或为空');
      }
    } else if (modelUrl) {
      if (cache && cacheKey && modelStoreKey) {
        const cachedModel = await cache.get(IDB_STORES.MODELS, modelStoreKey);
        throwIfAborted();
        if (cachedModel instanceof ArrayBuffer || ArrayBuffer.isView(cachedModel)) {
          rawGlbBytes = toArrayBuffer(cachedModel);
          loadedFromCache = Boolean(rawGlbBytes);
        }
      }
      if (!rawGlbBytes) {
        rawGlbBytes = await fetchFreshModelBytes();
        if (cache && cacheKey && modelStoreKey && isValidGlbBuffer(rawGlbBytes)) {
          cache.set(IDB_STORES.MODELS, modelStoreKey, rawGlbBytes).catch(() => {});
        }
      }
    } else {
      throw new Error('未配置 3D 模型地址 (model_url) 或模型字节 (modelBytes)');
    }

    const manager = new LoadingManager();
    manager.setURLModifier((url) => {
      if (/^(blob:|data:)/.test(url)) return url;
      throw new Error('安全拦截：三维模型的贴图须内嵌在 GLB 文件中');
    });

    const loader = new GLTFLoader(manager);
    let gltf;
    try {
      gltf = await loader.parseAsync(rawGlbBytes, '');
    } catch (parseErr) {
      if (loadedFromCache && modelUrl) {
        // Evict corrupted cached model and retry once from network before falling back
        if (cache && modelStoreKey) {
          await cache.del(IDB_STORES.MODELS, modelStoreKey).catch(() => {});
        }
        rawGlbBytes = await fetchFreshModelBytes();
        gltf = await loader.parseAsync(rawGlbBytes, '');
        if (cache && cacheKey && modelStoreKey && isValidGlbBuffer(rawGlbBytes)) {
          cache.set(IDB_STORES.MODELS, modelStoreKey, rawGlbBytes).catch(() => {});
        }
      } else {
        throw parseErr;
      }
    }
    if (destroyed || localSignal.aborted) {
      disposeObject3D(gltf.scene);
      throw new DOMException('Aborted', 'AbortError');
    }

    modelRoot = gltf.scene;
    modelBox = new Box3().setFromObject(modelRoot);
    if (modelBox.isEmpty()) {
      throw new Error('三维模型不包含可显示的几何网格');
    }
    modelBox.getCenter(modelCenter);
    modelBox.getSize(modelSize);

    const extracted = extractHa3dMetadata(gltf, sidecarMetadata);
    const check = validateRuntimeMetadata(extracted);
    if (check.valid) {
      metadata = extracted;
      degradedMode = false;
    } else {
      degradedMode = true;
      metadata = buildFallbackMetadata(modelBox);
      onNotice?.({
        level: 'info',
        code: 'FALLBACK_STANDARD_PBR',
        message: check.reason
      });
    }
  } catch (err) {
    if (err?.name === 'AbortError' || destroyed || localSignal.aborted) {
      throw err?.name === 'AbortError' ? err : new DOMException('Aborted', 'AbortError');
    }
    degradedMode = true;
    onError?.(err);
    onNotice?.({
      level: 'warn',
      code: 'MODEL_LOAD_FAILED',
      message: `三维模型加载异常，已进入安全降级视图：${err?.message || '未知错误'}`
    });
    const fallbackGroup = new Group();
    const slab = new Mesh(
      new BoxGeometry(6, 0.12, 4.5),
      new MeshStandardMaterial({ color: 0xe9dfd1, roughness: 0.88 })
    );
    fallbackGroup.add(slab);
    modelRoot = fallbackGroup;
    modelBox = new Box3().setFromObject(modelRoot);
    modelBox.getCenter(modelCenter);
    modelBox.getSize(modelSize);
    metadata = buildFallbackMetadata(modelBox);
  }

  throwIfAborted();

  const fieldResolution = isMobile ? 128 : 512;
  const fieldStoreKey = cacheKey ? `${cacheKey}:field:${fieldResolution}` : null;
  let cachedFieldBytes = null;
  if (!degradedMode && metadata && cache && fieldStoreKey) {
    const cachedVal = await cache.get(IDB_STORES.FIELDS, fieldStoreKey);
    throwIfAborted();
    if (cachedVal instanceof Uint8Array) {
      cachedFieldBytes = cachedVal;
    } else if (cachedVal instanceof ArrayBuffer) {
      cachedFieldBytes = new Uint8Array(cachedVal);
    }
  }

  // --- Phase 2: Scene Setup, Heightfield Bake/Reuse, Shader Attachment & 2-Pass Static Batching ---
  const scene = new Scene();
  const orthoCam = new OrthographicCamera(-1, 1, 1, -1, 0.05, 180);

  const ambientLight = new HemisphereLight(0xfff8f0, 0xe7d4c4, 1.42);
  const sunLight = new DirectionalLight(0xb0c8ff, 0.95);
  sunLight.position.set(-5, 13, -7);
  const fillLight = new DirectionalLight(0x819be9, 0.32);
  fillLight.position.set(8, 4, 10);
  scene.add(ambientLight, sunLight, sunLight.target, fillLight, fillLight.target);

  uCutY.value = Number.isFinite(metadata?.cutHeight)
    ? metadata.cutHeight
    : Math.max(2.6, modelBox.max.y + 0.05);
  uFacadeTop.value.fill(uCutY.value);
  facadeTargetTops.fill(uCutY.value);

  skyCtrl = createSkyController({
    ambient: ambientLight,
    sun: sunLight,
    fill: fillLight,
    center: modelCenter,
    northDeg: metadata?.northDeg || 0,
    config: effectiveHassConfig
  });

  const wallsGroup = modelRoot.getObjectByName('BuildingWalls');
  if (wallsGroup) {
    wallsGroup.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        wallMaterials.add(m);
        m.side = DoubleSide;
      }
    });
  }

  if (!degradedMode && metadata) {
    const roomIndexById = new Map((metadata.rooms || []).map((r, i) => [r.id, i + 1]));
    const allLightsMeta = metadata.lights || [];

    // On mobile, cap hardware SpotLights added to scene so fragment shaders compile fast & stay within mobile uniform limits;
    // remaining lights still illuminate their rooms via the 128x128 roomGlow light-pool & roomColor bounce!
    const nonStripCandidates = [];
    for (let idx = 0; idx < allLightsMeta.length; idx++) {
      const lCfg = allLightsMeta[idx];
      const isStrip = lCfg.kind === 'strip' && (Array.isArray(lCfg.span) || Array.isArray(lCfg.bounds));
      if (!isStrip) {
        const isMain = lCfg.kind === 'ceiling' || String(lCfg.profile || '').endsWith('-main');
        nonStripCandidates.push({ idx, isMain });
      }
    }

    const hardwareAllowedIdx = new Set();
    if (!isMobile || nonStripCandidates.length <= MAX_MOBILE_HARDWARE_SPOTLIGHTS) {
      for (const c of nonStripCandidates) hardwareAllowedIdx.add(c.idx);
    } else {
      const prioritized = [...nonStripCandidates].sort(
        (a, b) => Number(b.isMain) - Number(a.isMain) || a.idx - b.idx
      );
      for (let i = 0; i < MAX_MOBILE_HARDWARE_SPOTLIGHTS; i++) {
        hardwareAllowedIdx.add(prioritized[i].idx);
      }
    }

    for (let idx = 0; idx < allLightsMeta.length; idx++) {
      const lCfg = allLightsMeta[idx];
      const rIdx =
        lCfg.roomIndex ||
        roomIndexById.get(lCfg.roomId) ||
        resolvePointRoomIndex(lCfg.target || lCfg.position, metadata.rooms) ||
        resolvePointRoomIndex(lCfg.position, metadata.rooms);
      if (lCfg.kind === 'strip' && (Array.isArray(lCfg.span) || Array.isArray(lCfg.bounds))) {
        stripEntries.push({
          id: lCfg.id,
          config: lCfg,
          roomIndex: rIdx,
          level: 0,
          color: kelvinOrAttrToColor({}, lCfg.kelvin, new Color())
        });
      } else if (hardwareAllowedIdx.has(idx)) {
        const spot = new SpotLight(
          0xffffff,
          0,
          lCfg.range ?? 4.5,
          Math.min(1.23, (lCfg.angle ?? 0.72) * 1.13),
          Math.max(0.82, lCfg.penumbra ?? 0.75),
          2
        );
        spot.position.fromArray(lCfg.position);
        const tgt = lCfg.target || [lCfg.position[0], 0, lCfg.position[2]];
        spot.target.position.fromArray(tgt);
        scene.add(spot, spot.target);
        const entry = {
          id: lCfg.id,
          config: lCfg,
          roomIndex: rIdx,
          light: spot,
          isHardware: true,
          strength: 0
        };
        spotEntries.push(entry);
        hardwareSpotEntries.push(entry);
      } else {
        // Mobile pool-driven virtual spotlight (zero extra WebGL SpotLight uniforms)
        spotEntries.push({
          id: lCfg.id,
          config: lCfg,
          roomIndex: rIdx,
          light: { intensity: 0, color: new Color(0xffffff) },
          isHardware: false,
          strength: 0
        });
      }
    }

    // Build pleated curtains
    curtainsCtrl = createCurtainsController(metadata.curtains || []);
    modelRoot.add(curtainsCtrl.root);

    // Build optional dynamic 3D AC / fresh-air airflow ribbons
    airflowCtrl = createAirflowController(scene, metadata.rooms || []);

    if (typeof materialEnhancer === 'function') {
      materialEnhancer({
        root: modelRoot,
        scene,
        Color,
        Group,
        Mesh,
        BufferGeometry,
        MeshStandardMaterial
      });
    }

    // Detect exterior `_facade` vertex attribute & guard meshes without `_facade`
    let detectedFacadeAttr = false;
    modelRoot.traverse((obj) => {
      if (obj.isMesh && obj.geometry?.attributes?._facade) {
        detectedFacadeAttr = true;
      }
    });
    if (detectedFacadeAttr && Array.isArray(metadata.facades) && metadata.facades.length > 0) {
      uHasFacadeAttr.value = true;
      modelRoot.traverse((obj) => {
        if (!obj.isMesh || !obj.geometry || obj.geometry.attributes._facade) return;
        const count = obj.geometry.attributes.position?.count || 0;
        if (count > 0) {
          const fillNeg1 = new Float32Array(count).fill(-1);
          obj.geometry.setAttribute('_facade', new Float32BufferAttribute(fillNeg1, 1));
        }
      });
    } else {
      uHasFacadeAttr.value = false;
    }

    // Bake (or hydrate cached Uint8Array) RGBA heightfield (R) + room ID (G) DataTexture
    fieldInfo = bakeFieldDataTexture(modelRoot, metadata, fieldResolution, cachedFieldBytes);
    if (!fieldInfo.cached && cache && fieldStoreKey && fieldInfo.data) {
      cache.set(IDB_STORES.FIELDS, fieldStoreKey, fieldInfo.data, { ver: 2 }).catch(() => {});
    }

    roomField = createRoomLightingField(fieldInfo, metadata, spotEntries, stripEntries);
    windowUniforms = createWindowUniforms(metadata.windows || []);
    stripUniforms = createStripUniforms(stripEntries);
    const spotRooms = Int32Array.from(hardwareSpotEntries.map((s) => s.roomIndex || 0));
    microTexture = createMicroTexture();

    const shaderCtx = {
      lowPower: effectiveLowPower,
      mobile: isMobile,
      fieldInfo,
      roomField,
      skyUniforms: skyCtrl.uniforms,
      windowUniforms,
      stripUniforms,
      spotRooms,
      uCutY,
      uFacadeTop,
      uHasFacadeAttr,
      uWallCapColor,
      microTexture,
      crossRoomFactor
    };

    const patchedMats = new Set();
    modelRoot.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (patchedMats.has(mat)) continue;
        patchedMats.add(mat);
        if (mat.name === 'light' || mat.name === 'luminaire_diffuser') {
          mat.emissive = new Color(0xfff2dc);
          mat.emissiveIntensity = 0.08;
        }
        attachFloorplanShader(mat, shaderCtx);
      }
    });
  }

  // Execute 2-Pass static mesh batching BEFORE first renderer.render() to prevent double VRAM upload peak
  if (enableBatching && modelRoot) {
    mergeStats = mergeStaticMeshes(modelRoot);
  } else {
    const count = countSceneMeshes(modelRoot);
    mergeStats = { before: count, after: count, mergedGroups: 0, vcGroups: 0, removed: 0 };
  }

  scene.add(modelRoot);

  function createWebGlRendererInstance() {
    const glOpts = {
      alpha: true,
      antialias: !effectiveLowPower,
      stencil: false,
      depth: true,
      powerPreference: 'low-power',
      preserveDrawingBuffer: !isMobile
    };
    return typeof rendererFactory === 'function'
      ? rendererFactory(glOpts)
      : new WebGLRenderer(glOpts);
  }

  function releaseCurrentRenderer() {
    if (canvasAbortCtrl) {
      canvasAbortCtrl.abort();
      canvasAbortCtrl = null;
    }
    if (canvas) {
      try {
        canvas.width = 1;
        canvas.height = 1;
        canvas.remove?.();
      } catch {
        // Ignore DOM teardown errors
      }
      canvas = null;
    }
    if (renderer) {
      // Strictly avoid synchronous forceContextLoss() which can poison iOS WKWebView GPU process
      renderer.renderLists?.dispose?.();
      renderer.dispose?.();
      renderer = null;
    }
  }

  function mountRendererAndBindEvents() {
    releaseCurrentRenderer();
    renderer = createWebGlRendererInstance();
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = currentExposure;
    if (renderer.shadowMap) {
      renderer.shadowMap.enabled = false;
    }
    renderer.setClearColor(0xefe7db, 0);

    canvas = renderer.domElement;
    if (canvas.style) {
      canvas.style.cssText =
        'display:block;width:100%;height:100%;touch-action:none;user-select:none;';
      canvas.style.cursor = cameraMode === 'axon' ? 'grab' : 'pointer';
    }
    canvas.setAttribute?.('aria-label', '实时暖米白三维户型视图');
    canvas.tabIndex = 0;
    host.replaceChildren(canvas);

    canvasAbortCtrl = new AbortController();
    const evtOpts = { signal: canvasAbortCtrl.signal };
    canvas.addEventListener?.('pointerdown', onPointerDown, evtOpts);
    canvas.addEventListener?.('pointermove', onPointerMove, evtOpts);
    canvas.addEventListener?.('pointerup', onPointerUp, evtOpts);
    canvas.addEventListener?.('pointercancel', onPointerUp, evtOpts);
    canvas.addEventListener?.('wheel', onWheel, { ...evtOpts, passive: false });
    canvas.addEventListener?.('keydown', onKeyDown, evtOpts);
    canvas.addEventListener?.('webglcontextlost', handleContextLost, evtOpts);
    canvas.addEventListener?.('webglcontextrestored', handleContextRestored, evtOpts);
  }

  // --- Phase 3: Create WebGLRenderer only now that model & scene are 100% ready ---
  throwIfAborted();
  mountRendererAndBindEvents();

  function syncWindowApertures() {
    if (!windowUniforms || !curtainsCtrl || !metadata?.windows) return;
    const arr = windowUniforms.uWindowOpen.value;
    const count = Math.min(arr.length, metadata.windows.length);
    for (let i = 0; i < count; i++) {
      arr[i] = curtainsCtrl.getWindowOpenFraction(metadata.windows[i]);
    }
  }

  function resolveLightEntityEntry(lightId, cfg, statesObj) {
    const spec = parseBindingSpec(currentBindings.lights?.[lightId]);
    const primaryId = spec.entity || cfg?.entity || null;
    const fallbackId = spec.fallback || cfg?.fallback || null;

    if (primaryId && statesObj?.[primaryId]) {
      const st = statesObj[primaryId];
      if (st.state !== 'unavailable' && st.state !== 'unknown') {
        return { stateObj: st, activeEntityId: primaryId, usedFallback: false };
      }
    }
    if (fallbackId && statesObj?.[fallbackId]) {
      const fb = statesObj[fallbackId];
      if (fb.state !== 'unavailable' && fb.state !== 'unknown') {
        return { stateObj: fb, activeEntityId: fallbackId, usedFallback: true };
      }
    }
    return {
      stateObj: primaryId ? statesObj?.[primaryId] : null,
      activeEntityId: primaryId,
      usedFallback: false
    };
  }

  function resolveLightEntityState(lightId, cfg, statesObj) {
    return resolveLightEntityEntry(lightId, cfg, statesObj).stateObj;
  }

  function applyInstantLightStates(statesObj) {
    let changed = false;
    const tmpCol = new Color();

    for (const s of spotEntries) {
      const st = resolveLightEntityState(s.id, s.config, statesObj);
      const attrs = st?.attributes || {};
      const br = Number.isFinite(attrs.brightness)
        ? Math.min(1, Math.max(0, attrs.brightness / 255))
        : 1;
      const strength = st?.state === 'on' ? Math.sqrt(br) : 0;
      const baseCfgIntensity = s.config.intensity ?? 1.0;
      const physicalBase = baseCfgIntensity <= 5.5 ? baseCfgIntensity * 28 : baseCfgIntensity;
      const nextIntensity = physicalBase * strength;

      if (Math.abs(s.light.intensity - nextIntensity) > 1e-4) {
        s.light.intensity = nextIntensity;
        s.strength = strength;
        changed = true;
      } else {
        s.strength = strength;
      }

      if (nextIntensity > 0) {
        kelvinOrAttrToColor(attrs, s.config.kelvin, tmpCol);
        if (!s.light.color.equals(tmpCol)) {
          s.light.color.copy(tmpCol);
          changed = true;
        }
      }
    }

    for (let i = 0; i < stripEntries.length; i++) {
      const stEntry = stripEntries[i];
      const st = resolveLightEntityState(stEntry.id, stEntry.config, statesObj);
      const attrs = st?.attributes || {};
      const br = Number.isFinite(attrs.brightness)
        ? Math.min(1, Math.max(0, attrs.brightness / 255))
        : 1;
      const baseInt = stEntry.config.intensity ?? 0.9;
      const nextLevel = st?.state === 'on' ? baseInt * Math.pow(br, 0.65) : 0;
      if (Math.abs(stEntry.level - nextLevel) > 1e-4) {
        stEntry.level = nextLevel;
        if (stripUniforms && i < stripUniforms.uStripHeightLevel.value.length) {
          stripUniforms.uStripHeightLevel.value[i].y = nextLevel;
        }
        changed = true;
      }
      if (nextLevel > 0) {
        kelvinOrAttrToColor(attrs, stEntry.config.kelvin, tmpCol);
        if (!stEntry.color.equals(tmpCol)) {
          stEntry.color.copy(tmpCol);
          if (stripUniforms && i < stripUniforms.uStripTint.value.length) {
            stripUniforms.uStripTint.value[i].copy(tmpCol);
          }
          changed = true;
        }
      }
    }

    if (changed && roomField) {
      roomField.update();
    }
    return changed;
  }

  function extractCoverPositions(statesObj, explicitCoverMap = null) {
    const out = {};
    for (const c of metadata?.curtains || []) {
      if (explicitCoverMap && Number.isFinite(explicitCoverMap[c.id])) {
        out[c.id] = explicitCoverMap[c.id];
        continue;
      }
      const spec = parseBindingSpec(currentBindings.curtains?.[c.id]);
      const entityId = spec.entity;
      const st = entityId ? statesObj?.[entityId] : null;
      if (st && st.state !== 'unavailable' && st.state !== 'unknown') {
        if (Number.isFinite(st.attributes?.current_position)) {
          out[c.id] = st.attributes.current_position;
        } else if (st.state === 'open') {
          out[c.id] = 100;
        } else if (st.state === 'closed') {
          out[c.id] = 0;
        }
      }
    }
    return out;
  }

  function hasSnapConsumer() {
    return typeof onSnap === 'function' || Boolean(snapshotCache && cacheKey);
  }

  function scheduleDebouncedSnap() {
    if (!firstSnapCaptured || !hasSnapConsumer() || destroyed) return;
    if (snapDebounceTimer) clearTimeout(snapDebounceTimer);
    snapDebounceTimer = setTimeout(() => {
      snapDebounceTimer = 0;
      if (destroyed || !active || paused || contextLost) return;
      pendingSnap = true;
      requestRender();
    }, _snapDebounceMs);
    snapDebounceTimer.unref?.();
  }

  function captureSnapshotInRenderStack() {
    if (destroyed || contextLost || !canvas || typeof document === 'undefined') return null;
    const srcW = Number(canvas.width) || viewWidth;
    const srcH = Number(canvas.height) || viewHeight;
    if (!(srcW >= 8 && srcH >= 8)) return null;

    const targetW = SNAP_TARGET_WIDTH;
    const targetH = Math.max(1, Math.round((srcH / srcW) * targetW));
    try {
      if (!snapCanvas) {
        snapCanvas = document.createElement('canvas');
      }
      if (!snapCanvas) return null;
      if (snapCanvas.width !== targetW) snapCanvas.width = targetW;
      if (snapCanvas.height !== targetH) snapCanvas.height = targetH;

      const ctx2d = snapCanvas.getContext?.('2d');
      if (!ctx2d) return null;

      ctx2d.fillStyle = snapBgColor || '#efe7db';
      ctx2d.fillRect(0, 0, targetW, targetH);
      ctx2d.drawImage(canvas, 0, 0, targetW, targetH);

      const dataUrl = snapCanvas.toDataURL?.('image/jpeg', SNAP_JPEG_QUALITY);
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
        return null;
      }

      lastSnapDataUrl = dataUrl;
      if (cacheKey) {
        if (snapshotCache && typeof snapshotCache.set === 'function') {
          Promise.resolve(snapshotCache.set(IDB_STORES.SNAPSHOTS, cacheKey, dataUrl)).catch(() => {});
        } else if (snapshotCache && cache) {
          cache.set(IDB_STORES.SNAPSHOTS, cacheKey, dataUrl).catch(() => {});
        }
      }
      if (typeof onSnap === 'function') {
        onSnap(dataUrl);
      }
      return dataUrl;
    } catch {
      return null;
    }
  }

  function updateStates(nextStates = {}, coverOverrides = null, weatherOverride = undefined, nowMs = undefined) {
    if (destroyed) return;
    latestStates = nextStates || {};
    if (coverOverrides !== null && coverOverrides !== undefined) {
      latestCoverOverrides = coverOverrides;
    }
    if (weatherOverride !== undefined) {
      latestWeatherId = weatherOverride;
    }
    if (Number.isFinite(nowMs)) {
      customTimeMs = nowMs;
    }

    let needRender = false;

    // 1. Curtains & Window apertures
    if (curtainsCtrl) {
      const posMap = extractCoverPositions(latestStates, latestCoverOverrides);
      if (curtainsCtrl.sync(posMap)) {
        needRender = true;
      }
      syncWindowApertures();
    }

    // 2. Solar & Weather sky
    const openSig = curtainsCtrl ? curtainsCtrl.getOpenSignature() : '';
    if (skyCtrl.sync(latestStates, latestWeatherId, openSig, customTimeMs)) {
      needRender = true;
    }

    // 3. Optional dynamic 3D AC / fresh-air airflow ribbons
    if (airflowCtrl) {
      if (airflowCtrl.sync(latestStates, currentBindings, airflowEnabled)) {
        needRender = true;
      }
      if (airflowCtrl.isActive()) {
        needRender = true;
      }
    }

    // 4. Luminaires with 190ms breathing transition
    if (!degradedMode) {
      const allLightItems = [...spotEntries, ...stripEntries];
      const fades = [];
      const nextLevels = new Map();

      for (const item of allLightItems) {
        const resolved = resolveLightEntityEntry(item.id, item.config, latestStates);
        const st = resolved.stateObj;
        const targetBri = st?.state === 'on'
          ? (Number.isFinite(st.attributes?.brightness) ? st.attributes.brightness : 255)
          : 0;
        nextLevels.set(item.id, targetBri);

        if (motionEnabled && !paused && prevLightLevels.has(item.id)) {
          const fromBri = prevLightLevels.get(item.id);
          if (Math.abs(fromBri - targetBri) > 1) {
            const boundEntity = resolved.activeEntityId;
            if (boundEntity) {
              fades.push({
                entityId: boundEntity,
                baseEntry: st || { state: 'on', attributes: {} },
                from: fromBri,
                to: targetBri
              });
            }
          }
        }
      }

      prevLightLevels = nextLevels;

      if (fades.length > 0) {
        activeLightFade = {
          startedAt: performance.now(),
          finalStates: latestStates,
          fades
        };
        needRender = true;
      } else {
        activeLightFade = null;
        if (applyInstantLightStates(latestStates)) {
          needRender = true;
        }
      }
    }

    if (needRender) {
      scheduleDebouncedSnap();
      requestRender();
    }
  }

  function updateProjection() {
    if (!modelBox || viewWidth < 2 || viewHeight < 2) return;
    const aspect = viewWidth / viewHeight;
    const topFit =
      1.15 *
      Math.max(
        modelSize.x / aspect,
        modelSize.y * TOP_DIRECTION.z + modelSize.z * TOP_DIRECTION.y
      );
    const c = Math.abs(Math.cos(spherical.theta));
    const s = Math.abs(Math.sin(spherical.theta));
    const projW = c * modelSize.x + s * modelSize.z;
    const projH =
      (s * modelSize.x + c * modelSize.z) * Math.cos(spherical.phi) +
      modelSize.y * Math.sin(spherical.phi);
    const span = 0.5 * Math.max(topFit, 1.06 * Math.max(projW / aspect, projH));
    if (!(span > 0) || !Number.isFinite(span)) return;

    const half = 1 / zoomScale;
    orthoCam.left = (panX - half) * span * aspect;
    orthoCam.right = (panX + half) * span * aspect;
    orthoCam.top = (panY + half) * span;
    orthoCam.bottom = (panY - half) * span;
    orthoCam.updateProjectionMatrix();
  }

  function updateFacadeTargets(animate = true) {
    if (!uHasFacadeAttr.value || !Array.isArray(metadata?.facades) || metadata.facades.length === 0) {
      return false;
    }
    const baseTop = uCutY.value;
    const facades = metadata.facades;
    const useCutaway = cameraMode === 'axon' && wallMode === 'smart';

    let camNx = 0;
    let camNz = 1;
    if (useCutaway) {
      const dx = orthoCam.position.x - modelCenter.x;
      const dz = orthoCam.position.z - modelCenter.z;
      const len = Math.hypot(dx, dz);
      if (len > 1e-4) {
        camNx = dx / len;
        camNz = dz / len;
      }
    }

    let anyDiff = false;
    for (let i = 0; i < MAX_SHADER_FACADES; i++) {
      let target = baseTop;
      if (useCutaway && i < facades.length) {
        const out = facades[i].outward;
        const dot = out[0] * camNx + out[1] * camNz;
        if (dot > SMART_CUTAWAY_DOT_THRESHOLD) {
          target = SMART_CUTAWAY_LOW_Y;
        }
      }
      facadeTargetTops[i] = target;
      if (Math.abs(uFacadeTop.value[i] - target) > 1e-3) {
        anyDiff = true;
      }
    }

    if (!anyDiff) {
      facadeTween = null;
      return false;
    }

    if (animate && motionEnabled && active && !paused) {
      facadeTween = {
        startedAt: performance.now(),
        from: Float32Array.from(uFacadeTop.value),
        to: Float32Array.from(facadeTargetTops)
      };
    } else {
      facadeTween = null;
      uFacadeTop.value.set(facadeTargetTops);
      curtainsCtrl?.syncFacadeCutaway(uFacadeTop.value);
    }
    return true;
  }

  const camDir = new Vector3();
  function syncCameraTransform(animateFacades = true) {
    if (cameraMode === 'top' && !cameraTween) {
      camDir.copy(TOP_DIRECTION);
    } else {
      camDir.setFromSpherical(spherical);
    }
    const dist = Math.max(14, modelSize.length() * 1.48);
    orthoCam.position.copy(modelCenter).addScaledVector(camDir, dist);
    orthoCam.lookAt(modelCenter);
    orthoCam.updateMatrixWorld();
    updateProjection();
    updateFacadeTargets(animateFacades);
  }

  function handleResize(renderAsync = true) {
    if (destroyed || contextLost || !renderer) return false;
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!active || paused || w < 2 || h < 2) {
      pendingResize = true;
      return false;
    }
    pendingResize = false;
    viewWidth = w;
    viewHeight = h;
    const maxPixels = effectiveLowPower ? 1400000 : 2800000;
    const rawDpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    const dprCap = effectiveLowPower ? 1.25 : w <= 540 ? 2.4 : 2.0;
    const dpr = Math.min(rawDpr, dprCap, Math.sqrt(maxPixels / (w * h)));
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    syncCameraTransform(false);
    if (renderAsync) {
      requestRender();
    }
    return true;
  }

  function tickAnimations(now) {
    let keepAnimating = false;

    if (cameraTween) {
      const t = Math.min(1, Math.max(0, (now - cameraTween.startedAt) / CAMERA_TWEEN_MS));
      const ease = t * t * (3 - 2 * t);
      spherical.theta =
        cameraTween.fromTheta + (cameraTween.toTheta - cameraTween.fromTheta) * ease;
      spherical.phi = cameraTween.fromPhi + (cameraTween.toPhi - cameraTween.fromPhi) * ease;
      if (t >= 1) {
        cameraTween = null;
      } else {
        keepAnimating = true;
      }
      syncCameraTransform(true);
    }

    if (facadeTween) {
      const t = Math.min(1, Math.max(0, (now - facadeTween.startedAt) / FACADE_TWEEN_MS));
      const ease = t * t * (3 - 2 * t);
      for (let i = 0; i < MAX_SHADER_FACADES; i++) {
        uFacadeTop.value[i] =
          facadeTween.from[i] + (facadeTween.to[i] - facadeTween.from[i]) * ease;
      }
      curtainsCtrl?.syncFacadeCutaway(uFacadeTop.value);
      if (t >= 1) {
        facadeTween = null;
      } else {
        keepAnimating = true;
      }
    }

    if (activeLightFade) {
      const ratio = Math.min(1, Math.max(0, (now - activeLightFade.startedAt) / FADE_DURATION_MS));
      if (!motionEnabled || ratio >= 1) {
        const finalStates = activeLightFade.finalStates;
        activeLightFade = null;
        applyInstantLightStates(finalStates);
      } else {
        const f = ratio * ratio * (3 - 2 * ratio);
        const interp = { ...activeLightFade.finalStates };
        for (const item of activeLightFade.fades) {
          interp[item.entityId] = {
            state: 'on',
            attributes: {
              ...(item.baseEntry?.attributes || {}),
              brightness: item.from + (item.to - item.from) * f
            }
          };
        }
        applyInstantLightStates(interp);
        keepAnimating = true;
      }
    }

    if (airflowCtrl && airflowCtrl.isActive()) {
      airflowCtrl.tick(now);
      keepAnimating = true;
    }

    return keepAnimating;
  }

  const projTmp = new Vector3();
  function renderFrame(now = performance.now()) {
    rafId = 0;
    if (destroyed || !active || paused || contextLost || !renderer) return;

    const more = tickAnimations(now);
    renderer.render(scene, orthoCam);
    totalFramesRendered++;

    // Capture 390px JPEG snapshot synchronously inside the render stack (without preserveDrawingBuffer: true!)
    if ((!firstSnapCaptured || pendingSnap) && (!more || pendingSnap)) {
      if (viewWidth >= 16 && viewHeight >= 16) {
        firstSnapCaptured = true;
        pendingSnap = false;
        if (hasSnapConsumer()) {
          captureSnapshotInRenderStack();
        }
      }
    }

    if (typeof onFrame === 'function') {
      const projectedRooms = (metadata?.rooms || []).map((r) => {
        projTmp
          .set(r.center?.[0] ?? 0, (r.center?.[1] ?? 0) + 0.3, r.center?.[2] ?? 0)
          .project(orthoCam);
        return {
          id: r.id,
          name: r.name,
          type: r.type,
          area: r.area,
          x: ((projTmp.x + 1) * viewWidth) / 2,
          y: ((1 - projTmp.y) * viewHeight) / 2,
          visible: Math.abs(projTmp.x) <= 1 && Math.abs(projTmp.y) <= 1
        };
      });
      onFrame({ canvas, projectedRooms, stats: debug() });
    }

    if (more) {
      requestRender();
    }
  }

  function requestRender() {
    if (rafId || destroyed || !active || paused || contextLost) return;
    const scheduleRaf =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : (cb) => setTimeout(() => cb(performance.now()), 16);
    rafId = scheduleRaf(renderFrame);
  }

  function cancelPendingRaf() {
    if (!rafId) return;
    if (typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    } else {
      clearTimeout(rafId);
    }
    rafId = 0;
  }

  function onPointerDown(e) {
    if (destroyed || contextLost || !canvas || (e.button !== 0 && e.pointerType === 'mouse')) return;
    if (pointers.size >= 2) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      pointerDownOrigin = { x: e.clientX, y: e.clientY, id: e.pointerId };
      draggedDuringGesture = false;
    } else {
      draggedDuringGesture = true;
    }
    try {
      canvas.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore synthetic events without valid pointerId
    }
    if (cameraMode === 'axon' && canvas.style) canvas.style.cursor = 'grabbing';
  }

  function onPointerMove(e) {
    const pt = pointers.get(e.pointerId);
    if (!pt) return;

    if (
      pointerDownOrigin &&
      Math.hypot(e.clientX - pointerDownOrigin.x, e.clientY - pointerDownOrigin.y) > 6
    ) {
      draggedDuringGesture = true;
    }

    if (cameraMode === 'axon') {
      if (pointers.size === 2) {
        const other = [...pointers.entries()].find(([k]) => k !== e.pointerId)?.[1];
        if (other) {
          const prevDist = Math.hypot(pt.x - other.x, pt.y - other.y);
          const nextDist = Math.hypot(e.clientX - other.x, e.clientY - other.y);
          if (prevDist > 8 && nextDist > 8) {
            zoomAtClientPoint(
              nextDist / prevDist,
              (e.clientX + other.x) * 0.5,
              (e.clientY + other.y) * 0.5
            );
          }
        }
      } else if (draggedDuringGesture) {
        const dTheta = (pt.x - e.clientX) * 0.0068;
        const dPhi = (pt.y - e.clientY) * 0.0058;
        spherical.theta = (spherical.theta + dTheta) % (Math.PI * 2);
        spherical.phi = Math.max(PHI_LIMITS[0], Math.min(PHI_LIMITS[1], spherical.phi + dPhi));
        cameraTween = null;
        syncCameraTransform();
        scheduleDebouncedSnap();
        requestRender();
      }
    }

    pt.x = e.clientX;
    pt.y = e.clientY;
  }

  function onPointerUp(e) {
    const hadPointer = pointers.delete(e.pointerId);
    if (hadPointer && canvas) {
      try {
        if (canvas.hasPointerCapture?.(e.pointerId)) canvas.releasePointerCapture?.(e.pointerId);
      } catch {
        // Ignore
      }
    }
    if (pointers.size === 0) {
      if (canvas?.style) {
        canvas.style.cursor = cameraMode === 'axon' ? 'grab' : 'pointer';
      }
      if (pointerDownOrigin && pointerDownOrigin.id === e.pointerId && !draggedDuringGesture) {
        handleCanvasTap(e.clientX, e.clientY);
      }
      pointerDownOrigin = null;
    }
  }

  function handleCanvasTap(clientX, clientY) {
    if (!metadata || destroyed || !canvas) return;
    const rect = canvas.getBoundingClientRect?.();
    if (!rect || !rect.width || !rect.height) return;
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;

    // 1. Check 2D projected luminaire hotspots first (within 24px radius)
    let closestLight = null;
    let bestDist = 24;
    for (const l of metadata.lights || []) {
      projTmp.fromArray(l.position).project(orthoCam);
      const sx = ((projTmp.x + 1) * rect.width) / 2;
      const sy = ((1 - projTmp.y) * rect.height) / 2;
      const d = Math.hypot(localX - sx, localY - sy);
      if (d < bestDist) {
        bestDist = d;
        closestLight = l;
      }
    }
    if (closestLight && typeof onLightTap === 'function') {
      onLightTap(closestLight);
      return;
    }

    // 2. Raycast into 3D floor/merged meshes (or ground Y=0 plane fallback) to identify tapped room
    ndc.x = (localX / rect.width) * 2 - 1;
    ndc.y = -(localY / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, orthoCam);

    let hitPoint = null;
    const floorsGroup = modelRoot?.getObjectByName('BuildingFloors');
    const pickTarget =
      floorsGroup && floorsGroup.children && floorsGroup.children.length > 0
        ? floorsGroup
        : modelRoot;
    if (pickTarget) {
      const hits = raycaster.intersectObject(pickTarget, true);
      if (hits.length > 0) {
        hitPoint = hits[0].point;
      }
    }
    if (!hitPoint) {
      const groundPlane = new Plane(new Vector3(0, 1, 0), 0);
      const targetPt = new Vector3();
      if (raycaster.ray.intersectPlane(groundPlane, targetPt)) {
        hitPoint = targetPt;
      }
    }

    if (hitPoint && Array.isArray(metadata.rooms)) {
      const hitRoom = metadata.rooms.find((r) => pointInPolyXZ(hitPoint.x, hitPoint.z, r.polygon));
      if (hitRoom && typeof onRoomTap === 'function') {
        onRoomTap(hitRoom);
      }
    }
  }

  function zoomBy(factor, normX = 0, normY = 0) {
    if (!Number.isFinite(factor) || factor <= 0) return false;
    const next = Math.max(1, Math.min(MAX_ZOOM, zoomScale * factor));
    if (Math.abs(next - zoomScale) < 1e-5) return false;
    const delta = 1 / zoomScale - 1 / next;
    const limit = 1 - 1 / next;
    panX = Math.max(-limit, Math.min(limit, panX + normX * delta));
    panY = Math.max(-limit, Math.min(limit, panY + normY * delta));
    zoomScale = next;
    updateProjection();
    scheduleDebouncedSnap();
    requestRender();
    return true;
  }

  function zoomAtClientPoint(factor, clientX, clientY) {
    if (!canvas) return false;
    const rect = canvas.getBoundingClientRect?.();
    if (!rect || !rect.width || !rect.height) return false;
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - ((clientY - rect.top) / rect.height) * 2;
    return zoomBy(factor, nx, ny);
  }

  function onWheel(e) {
    if (cameraMode !== 'axon' || e.metaKey || !e.deltaY) return;
    e.preventDefault();
    const mult = e.deltaMode === 1 ? 16 : 1;
    const step = Math.max(-0.45, Math.min(0.45, -e.deltaY * mult * 0.0022));
    zoomAtClientPoint(Math.exp(step), e.clientX, e.clientY);
  }

  function onKeyDown(e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === '0') {
      e.preventDefault();
      resetZoom();
      return;
    }
    if (cameraMode !== 'axon') return;
    const rotStep = 0.085;
    const keyDelta = {
      ArrowLeft: [-rotStep, 0],
      ArrowRight: [rotStep, 0],
      ArrowUp: [0, -rotStep],
      ArrowDown: [0, rotStep]
    }[e.key];
    if (keyDelta) {
      e.preventDefault();
      spherical.theta = (spherical.theta + keyDelta[0]) % (Math.PI * 2);
      spherical.phi = Math.max(PHI_LIMITS[0], Math.min(PHI_LIMITS[1], spherical.phi + keyDelta[1]));
      syncCameraTransform();
      scheduleDebouncedSnap();
      requestRender();
    }
  }

  function clearContextHealPending() {
    if (contextHealTimer) {
      clearTimeout(contextHealTimer);
      contextHealTimer = 0;
    }
    if (visibilityHealHandler && typeof document !== 'undefined') {
      document.removeEventListener?.('visibilitychange', visibilityHealHandler);
      visibilityHealHandler = null;
    }
  }

  function markGpuResourcesNeedsUpdate() {
    if (fieldInfo?.texture) fieldInfo.texture.needsUpdate = true;
    if (roomField?.glowTexture) roomField.glowTexture.needsUpdate = true;
    if (microTexture) microTexture.needsUpdate = true;
    scene.traverse((obj) => {
      if (obj.isMesh && obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m) m.needsUpdate = true;
        }
      }
    });
  }

  function attemptContextRebuild() {
    contextHealTimer = 0;
    if (destroyed || !contextLost || contextRebuildCount >= MAX_CONTEXT_REBUILDS) return;

    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      scheduleContextSelfHeal();
      return;
    }

    contextRebuildCount++;
    try {
      mountRendererAndBindEvents();
      contextLost = false;
      markGpuResourcesNeedsUpdate();
      handleResize(false);
      applyInstantLightStates(latestStates);
      onContextLost?.({
        lost: false,
        rebuilt: true,
        rebuildAttempts: contextRebuildCount,
        maxRebuilds: MAX_CONTEXT_REBUILDS
      });
      onContextChange?.({ lost: false, rebuilt: true });
      onNotice?.({
        level: 'info',
        code: 'WEBGL_CONTEXT_RESTORED',
        message: ''
      });
      if (active && !paused) {
        renderFrame(performance.now());
      }
    } catch (err) {
      onError?.(err);
    }
  }

  function scheduleContextSelfHeal() {
    clearContextHealPending();
    if (destroyed || !contextLost || contextRebuildCount >= MAX_CONTEXT_REBUILDS) return;

    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      visibilityHealHandler = () => {
        if (document.visibilityState === 'hidden') return;
        if (visibilityHealHandler) {
          document.removeEventListener?.('visibilitychange', visibilityHealHandler);
          visibilityHealHandler = null;
        }
        contextHealTimer = setTimeout(attemptContextRebuild, _contextRebuildGraceMs);
        contextHealTimer.unref?.();
      };
      document.addEventListener?.('visibilitychange', visibilityHealHandler);
      return;
    }

    contextHealTimer = setTimeout(attemptContextRebuild, _contextRebuildGraceMs);
    contextHealTimer.unref?.();
  }

  // WebGL Context Loss & Visibility-Gated Self-Healing (max 2 rebuilds)
  function handleContextLost(e) {
    e?.preventDefault?.();
    contextLost = true;
    pointers.clear();
    cancelPendingRaf();
    if (snapDebounceTimer) {
      clearTimeout(snapDebounceTimer);
      snapDebounceTimer = 0;
    }

    onContextLost?.({
      lost: true,
      canRebuild: contextRebuildCount < MAX_CONTEXT_REBUILDS,
      rebuildAttempts: contextRebuildCount,
      maxRebuilds: MAX_CONTEXT_REBUILDS,
      snapshot: lastSnapDataUrl
    });
    onContextChange?.({ lost: true });
    onNotice?.({
      level: 'warn',
      code: 'WEBGL_CONTEXT_LOST',
      message: '图形加速上下文暂时挂起，正在自动恢复三维视图…'
    });

    scheduleContextSelfHeal();
  }

  function handleContextRestored() {
    clearContextHealPending();
    contextLost = false;
    markGpuResourcesNeedsUpdate();
    handleResize(false);
    applyInstantLightStates(latestStates);
    onContextLost?.({
      lost: false,
      rebuilt: false,
      rebuildAttempts: contextRebuildCount,
      maxRebuilds: MAX_CONTEXT_REBUILDS
    });
    onContextChange?.({ lost: false, rebuilt: false });
    onNotice?.({
      level: 'info',
      code: 'WEBGL_CONTEXT_RESTORED',
      message: ''
    });
    requestRender();
  }

  if (typeof ResizeObserver !== 'undefined') {
    resizeObs = new ResizeObserver(() => {
      if (destroyed) return;
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w === viewWidth && h === viewHeight && !pendingResize) return;
      if (resizeDebounceTimer) clearTimeout(resizeDebounceTimer);
      resizeDebounceTimer = setTimeout(() => {
        resizeDebounceTimer = 0;
        handleResize(true);
      }, RESIZE_DEBOUNCE_MS);
      resizeDebounceTimer.unref?.();
    });
    resizeObs.observe(host);
  }

  function setCamera(mode, animate = false) {
    if (!['top', 'axon'].includes(mode) || destroyed) return;
    const prevMode = cameraMode;
    cameraMode = mode;
    if (canvas?.style) {
      canvas.style.cursor = mode === 'axon' ? 'grab' : 'pointer';
    }

    const targetSpherical = new Spherical();
    if (mode === 'top') {
      targetSpherical.setFromVector3(TOP_DIRECTION);
      panX = 0;
      panY = 0;
    } else {
      targetSpherical.set(1, DEFAULT_AXON_PHI, DEFAULT_AXON_THETA);
    }

    if (animate && motionEnabled && active && !paused && prevMode !== mode) {
      cameraTween = {
        startedAt: performance.now(),
        fromTheta: spherical.theta,
        fromPhi: spherical.phi,
        toTheta: targetSpherical.theta,
        toPhi: targetSpherical.phi
      };
    } else {
      cameraTween = null;
      spherical.copy(targetSpherical);
    }
    syncCameraTransform(animate && motionEnabled && active && !paused);
    if (prevMode !== mode) {
      scheduleDebouncedSnap();
    }
    requestRender();
  }

  function setWalls(mode) {
    if (destroyed) return;
    const normalized = mode === 'solid' ? 'full' : mode;
    if (!['smart', 'full', 'transparent'].includes(normalized)) return;
    const prevWallMode = wallMode;
    wallMode = normalized;
    const transparent = normalized === 'transparent';
    const targetOpacity = Math.max(0.2, Math.min(0.9, wallStyle?.opacity ?? 0.52));
    for (const mat of wallMaterials) {
      mat.transparent = transparent;
      mat.opacity = transparent ? targetOpacity : 1.0;
      mat.depthWrite = !transparent;
      mat.needsUpdate = true;
    }
    updateFacadeTargets(true);
    if (prevWallMode !== wallMode) {
      scheduleDebouncedSnap();
    }
    requestRender();
  }

  function setThemeVisuals(themeSpec = {}) {
    if (destroyed) return;
    if (themeSpec.wallCapHex) {
      uWallCapColor.value.set(themeSpec.wallCapHex);
    }
    if (Number.isFinite(themeSpec.exposure)) {
      currentExposure = themeSpec.exposure;
      if (renderer) {
        renderer.toneMappingExposure = currentExposure;
      }
      if (!themeSpec.bgHex) {
        snapBgColor = currentExposure < 0.96 ? '#141821' : '#efe7db';
      }
    }
    if (themeSpec.bgHex) {
      snapBgColor = themeSpec.bgHex;
    }
    scheduleDebouncedSnap();
    requestRender();
  }

  function setAcAirflow(nextEnabled) {
    if (destroyed) return;
    const target = Boolean(nextEnabled);
    if (airflowEnabled === target) return;
    airflowEnabled = target;
    if (airflowCtrl) {
      airflowCtrl.sync(latestStates, currentBindings, airflowEnabled);
    }
    requestRender();
  }

  function resetZoom() {
    zoomScale = 1;
    panX = 0;
    panY = 0;
    updateProjection();
    requestRender();
  }

  function setBindings(nextBindings) {
    currentBindings = normalizeBindings(nextBindings);
    latestWeatherId = currentBindings.weather || latestWeatherId;
    prevLightLevels.clear();
    updateStates(latestStates, latestCoverOverrides, latestWeatherId, customTimeMs);
  }

  function setActive(nextActive) {
    const target = Boolean(nextActive);
    if (active === target) {
      if (target && pendingResize) {
        handleResize(false);
        renderFrame(performance.now());
      }
      return;
    }
    active = target;
    if (!active) {
      cancelPendingRaf();
      if (resizeDebounceTimer) {
        clearTimeout(resizeDebounceTimer);
        resizeDebounceTimer = 0;
      }
      if (cameraTween) {
        spherical.theta = cameraTween.toTheta;
        spherical.phi = cameraTween.toPhi;
        cameraTween = null;
      }
      if (facadeTween) {
        uFacadeTop.value.set(facadeTargetTops);
        curtainsCtrl?.syncFacadeCutaway(uFacadeTop.value);
        facadeTween = null;
      }
      if (activeLightFade) {
        const finalStates = activeLightFade.finalStates;
        activeLightFade = null;
        applyInstantLightStates(finalStates);
      }
    } else if (!destroyed && !paused && !contextLost) {
      cancelPendingRaf();
      handleResize(false);
      renderFrame(performance.now());
    }
  }

  function setPaused(nextPaused) {
    const target = Boolean(nextPaused);
    if (paused === target) return;
    paused = target;
    if (paused) {
      cancelPendingRaf();
    } else if (active && !contextLost) {
      handleResize(false);
      renderFrame(performance.now());
    }
  }

  function simulateContextLoss() {
    if (!renderer) return null;
    const gl = renderer.getContext?.();
    const ext = gl?.getExtension?.('WEBGL_lose_context');
    if (!ext) return null;
    ext.loseContext();
    return {
      restore: () => ext.restoreContext()
    };
  }

  function debug() {
    const renderInfo = renderer?.info?.render;
    const memInfo = renderer?.info?.memory;
    const programs = renderer?.info?.programs;
    return {
      // v2.0 performance & diagnostic contract fields
      drawCalls: renderInfo?.calls ?? 0,
      triangles: renderInfo?.triangles ?? 0,
      gpuGeometries: memInfo?.geometries ?? 0,
      gpuTextures: memInfo?.textures ?? 0,
      gpuPrograms: Array.isArray(programs) ? programs.length : 0,
      mobile: isMobile,
      merged: mergeStats,
      airflowActive: Boolean(airflowCtrl?.isActive()),
      fieldResolution: fieldInfo?.resolution ?? 0,
      fieldCached: Boolean(fieldInfo?.cached),
      contextRebuilds: contextRebuildCount,
      // v1.x backward-compatible diagnostic fields
      degraded: degradedMode,
      active,
      paused,
      contextLost,
      rafPending: rafId !== 0,
      totalFramesRendered,
      cameraMode,
      wallMode,
      hasFacadeAttr: uHasFacadeAttr.value,
      facades: (metadata?.facades || []).map((f, i) => ({
        id: f.id,
        outward: f.outward,
        top: Number(uFacadeTop.value[i].toFixed(3)),
        targetTop: Number(facadeTargetTops[i].toFixed(3))
      })),
      camera: orthoCam.position.toArray(),
      target: modelCenter.toArray(),
      zoom: zoomScale,
      view: {
        width: viewWidth,
        height: viewHeight,
        dpr: renderer?.getPixelRatio?.() ?? 1
      },
      sun: skyCtrl?.report(),
      rooms: metadata?.rooms?.length || 0,
      windows: metadata?.windows?.length || 0,
      lights: spotEntries.map((s) => ({
        id: s.id,
        power: Number(s.light.intensity.toFixed(3)),
        roomIndex: s.roomIndex
      })),
      strips: stripEntries.map((s) => ({
        id: s.id,
        level: Number(s.level.toFixed(3)),
        roomIndex: s.roomIndex
      }))
    };
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    pointers.clear();
    if (signal && handleExternalAbort) {
      signal.removeEventListener?.('abort', handleExternalAbort);
      handleExternalAbort = null;
    }
    abortCtrl.abort();
    resizeObs?.disconnect?.();
    resizeObs = null;

    if (resizeDebounceTimer) {
      clearTimeout(resizeDebounceTimer);
      resizeDebounceTimer = 0;
    }
    if (snapDebounceTimer) {
      clearTimeout(snapDebounceTimer);
      snapDebounceTimer = 0;
    }
    clearContextHealPending();
    cancelPendingRaf();

    airflowCtrl?.dispose();
    airflowCtrl = null;
    curtainsCtrl?.dispose();
    curtainsCtrl = null;
    fieldInfo?.texture?.dispose();
    roomField?.dispose();
    microTexture?.dispose();
    microTexture = null;

    if (modelRoot) {
      disposeObject3D(modelRoot);
      modelRoot = null;
    }

    if (snapCanvas) {
      try {
        snapCanvas.width = 1;
        snapCanvas.height = 1;
      } catch {
        // Ignore
      }
      snapCanvas = null;
    }

    releaseCurrentRenderer();
  }

  // Initial sizing, state sync, and synchronous first frame render (plus synchronous 390px onSnap!)
  handleResize(false);
  setCamera(cameraMode, false);
  setWalls('smart');
  updateStates(effectiveInitialStates, latestCoverOverrides, latestWeatherId, customTimeMs);
  cancelPendingRaf();
  renderFrame(performance.now());

  return {
    get canvas() {
      return canvas;
    },
    metadata,
    isDegraded: () => degradedMode,
    updateStates,
    setBindings,
    setCamera,
    getCameraMode: () => cameraMode,
    setWalls,
    getWallMode: () => wallMode,
    setThemeVisuals,
    setAcAirflow,
    getAcAirflow: () => airflowEnabled,
    zoomBy,
    resetZoom,
    setActive,
    isActive: () => active,
    setPaused,
    simulateContextLoss,
    requestRender,
    debug,
    destroy,
    dispose: destroy
  };
}

function parseBindingSpec(raw) {
  if (!raw) return { entity: null, fallback: null, name: null };
  if (typeof raw === 'string') return { entity: raw, fallback: null, name: null };
  if (typeof raw === 'object') {
    return {
      entity: typeof raw.entity === 'string' ? raw.entity : null,
      fallback: typeof raw.fallback === 'string' ? raw.fallback : null,
      name: typeof raw.name === 'string' ? raw.name : null
    };
  }
  return { entity: null, fallback: null, name: null };
}

function normalizeBindings(raw = {}) {
  return {
    lights: { ...(raw?.lights || {}) },
    switches: { ...(raw?.switches || {}) },
    curtains: { ...(raw?.curtains || {}) },
    climates: { ...(raw?.climates || {}) },
    fans: { ...(raw?.fans || {}) },
    sensors: { ...(raw?.sensors || {}) },
    weather: raw?.weather || raw?.weather_entity || null
  };
}

function buildFallbackMetadata(box) {
  return {
    schemaVersion: '1.0',
    title: '外部 3D 模型',
    bounds: {
      min: [box.min.x, box.min.y, box.min.z],
      max: [box.max.x, box.max.y, box.max.z]
    },
    maxHeight: Math.max(2.6, box.max.y),
    cutHeight: Math.max(2.8, box.max.y + 0.1),
    northDeg: 0,
    rooms: [],
    windows: [],
    curtains: [],
    lights: []
  };
}

function resolvePointRoomIndex(pos, rooms = []) {
  if (!Array.isArray(pos) || pos.length < 3) return 0;
  const idx = rooms.findIndex((r) => pointInPolyXZ(pos[0], pos[2], r.polygon || []));
  return idx >= 0 ? idx + 1 : 0;
}

const MATERIAL_TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'emissiveMap',
  'alphaMap',
  'bumpMap',
  'lightMap',
  'displacementMap',
  'envMap'
];

function disposeObject3D(root) {
  if (!root || typeof root.traverse !== 'function') return;
  root.traverse((obj) => {
    if (obj.isMesh) {
      obj.geometry?.dispose?.();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        for (const slot of MATERIAL_TEXTURE_SLOTS) {
          m[slot]?.dispose?.();
        }
        m.dispose?.();
      }
    }
  });
}
