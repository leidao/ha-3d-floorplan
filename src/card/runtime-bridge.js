/**
 * Dual-Mode Inline Floorplan Compiler Bridge, IndexedDB Cache Adapter,
 * <100ms Static Snapshot Overlay, and `pagehide` Safe OOM Crash Guard (`src/card/runtime-bridge.js`).
 *
 * Strictly aligns with `skills/ha-3d-floorplan/core/contracts.mjs`:
 *   - Cache keys: `fp_v2_<fnv1aHex>`
 *   - Stores: `'models' | 'fields' | 'snapshots' | 'energy_days'` (ZERO Blob objects stored!)
 *   - Gracefully bridges W1 `@floorplan-core` (`compileRawToGlb`, `formatDoubaoFixPrompt`, `fnv1aHex`)
 *     and W2 `src/engine` (`createIdbCache`) with safe fallbacks so unit tests run cleanly in Node.
 */
import * as EngineModule from '../engine/index.js';
import { IDB_STORES, fnv1aHex } from '../../skills/ha-3d-floorplan/core/contracts.mjs';

export { IDB_STORES, fnv1aHex };

function fallbackFormatDoubaoFixPrompt(errors = []) {
  const list = (Array.isArray(errors) ? errors : [errors])
    .filter(Boolean)
    .slice(0, 3)
    .map((e, i) => `${i + 1}. ${typeof e === 'string' ? e : e?.message || '户型格式错误'}`);
  if (list.length === 0) list.push('1. 请检查每个房间的坐标、尺寸与门窗格式');
  return `你生成的户型有 ${list.length} 处错误，请只输出修正后的完整极简户型代码块：\n${list.join('\n')}`;
}

export const CRASH_GUARD_STORAGE_KEY = 'ha3d:v2_crash_guard';
export const CRASH_GUARD_WINDOW_MS = 60_000;
export const CRASH_GUARD_THRESHOLD = 2;

let customCoreLoader = null;
let sharedCacheSingleton = null;

/**
 * Optional test hook allowing unit tests to inject a mock `@floorplan-core` compiler module.
 */
export function setFloorplanCoreLoaderForTest(loaderFn) {
  customCoreLoader = typeof loaderFn === 'function' ? loaderFn : null;
}

export async function loadFloorplanCore() {
  if (customCoreLoader) {
    return customCoreLoader();
  }
  return import('../../skills/ha-3d-floorplan/core/runtime.mjs');
}

/**
 * Fallback IndexedDB / In-Memory store matching W2's `createIdbCache(dbName?)` contract:
 * `{ get(store, key), set(store, key, val, meta?), del(store, key), prunePrefix(store, prefix, keepKey?) }`.
 * NEVER stores `Blob` instances.
 */
export function createFallbackIdbCache(dbName = IDB_STORES.DB_NAME) {
  const memStores = new Map();
  const getMemMap = (store) => {
    let m = memStores.get(store);
    if (!m) {
      m = new Map();
      memStores.set(store, m);
    }
    return m;
  };

  let dbPromise = null;
  function openBrowserDb() {
    if (typeof indexedDB === 'undefined' || !indexedDB) return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(dbName, IDB_STORES.DB_VERSION || 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          for (const storeName of [
            IDB_STORES.MODELS,
            IDB_STORES.FIELDS,
            IDB_STORES.SNAPSHOTS,
            IDB_STORES.ENERGY_DAYS
          ]) {
            if (!db.objectStoreNames.contains(storeName)) {
              db.createObjectStore(storeName);
            }
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return dbPromise;
  }

  function assertNoBlob(val) {
    if (typeof Blob !== 'undefined' && val instanceof Blob) {
      throw new TypeError('IDB cache contract forbids storing Blob objects; use ArrayBuffer or Uint8Array.');
    }
  }

  return {
    async get(store, key) {
      const db = await openBrowserDb();
      if (db) {
        try {
          const rec = await new Promise((resolve, reject) => {
            const tx = db.transaction(store, 'readonly');
            const req = tx.objectStore(store).get(key);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          if (rec !== undefined) {
            return rec && typeof rec === 'object' && Object.hasOwn(rec, '__ha3dVal')
              ? rec.__ha3dVal
              : rec;
          }
        } catch {
          // Fall back to in-memory map
        }
      }
      return getMemMap(store).get(key) ?? null;
    },

    async set(store, key, val, meta = null) {
      assertNoBlob(val);
      getMemMap(store).set(key, val);
      const db = await openBrowserDb();
      if (db) {
        try {
          await new Promise((resolve, reject) => {
            const tx = db.transaction(store, 'readwrite');
            tx.objectStore(store).put({ __ha3dVal: val, meta, updatedAt: Date.now() }, key);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
        } catch {
          // Ignore quota errors; in-memory entry remains valid
        }
      }
    },

    async del(store, key) {
      getMemMap(store).delete(key);
      const db = await openBrowserDb();
      if (db) {
        try {
          await new Promise((resolve, reject) => {
            const tx = db.transaction(store, 'readwrite');
            tx.objectStore(store).delete(key);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
        } catch {
          // Ignore
        }
      }
    },

    async prunePrefix(store, prefix, keepKey = null) {
      const mem = getMemMap(store);
      for (const k of [...mem.keys()]) {
        if (String(k).startsWith(prefix) && k !== keepKey) {
          mem.delete(k);
        }
      }
      const db = await openBrowserDb();
      if (db) {
        try {
          await new Promise((resolve, reject) => {
            const tx = db.transaction(store, 'readwrite');
            const os = tx.objectStore(store);
            const keysReq = os.getAllKeys();
            keysReq.onsuccess = () => {
              for (const k of keysReq.result || []) {
                if (String(k).startsWith(prefix) && k !== keepKey) {
                  os.delete(k);
                }
              }
            };
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
        } catch {
          // Ignore
        }
      }
    }
  };
}

/**
 * Return W2's `createIdbCache` instance when exported by `src/engine`, otherwise safe fallback.
 */
export function getSharedIdbCache(overrideCache = null) {
  if (overrideCache) return overrideCache;
  if (!sharedCacheSingleton) {
    const factoryKey = 'createIdbCache';
    const engineFactory = EngineModule[factoryKey];
    if (typeof engineFactory === 'function') {
      sharedCacheSingleton = engineFactory(IDB_STORES.DB_NAME);
    } else {
      sharedCacheSingleton = createFallbackIdbCache(IDB_STORES.DB_NAME);
    }
  }
  return sharedCacheSingleton;
}

/**
 * Resolve which of the 3 model configuration modes is active:
 *   1) `floorplan_text`: compact Doubao text / YAML string
 *   2) `floorplan`: structured floorplan JS object
 *   3) `model_url` (or `model_buffer`): v1.x external `.glb` compatibility
 */
export function resolveModelSource(rawConfig = {}) {
  if (!rawConfig || typeof rawConfig !== 'object') {
    return { mode: 'empty', cacheKey: '', signature: '' };
  }

  if (typeof rawConfig.floorplan_text === 'string' && rawConfig.floorplan_text.trim()) {
    const text = rawConfig.floorplan_text.trim();
    const hash = fnv1aHex(text);
    const cacheKey = `fp_v2_${hash}`;
    return {
      mode: 'floorplan_text',
      rawInput: text,
      hash,
      cacheKey,
      signature: `text:${cacheKey}`
    };
  }

  if (
    rawConfig.floorplan !== undefined &&
    rawConfig.floorplan !== null
  ) {
    if (typeof rawConfig.floorplan !== 'object' || Array.isArray(rawConfig.floorplan)) {
      return {
        mode: 'invalid_floorplan',
        rawInput: rawConfig.floorplan,
        cacheKey: '',
        signature: 'invalid_floorplan'
      };
    }
    let serialized = '';
    try {
      serialized = JSON.stringify(rawConfig.floorplan);
    } catch {
      return {
        mode: 'invalid_floorplan',
        rawInput: null,
        cacheKey: '',
        signature: 'unserializable_floorplan'
      };
    }
    const hash = fnv1aHex(serialized);
    const cacheKey = `fp_v2_${hash}`;
    return {
      mode: 'floorplan',
      rawInput: rawConfig.floorplan,
      serialized,
      hash,
      cacheKey,
      signature: `obj:${cacheKey}`
    };
  }

  if (rawConfig.model_buffer) {
    const len = rawConfig.model_buffer.byteLength || 0;
    const cacheKey = `fp_buf_${fnv1aHex(String(len))}`;
    return {
      mode: 'model_buffer',
      modelBuffer: rawConfig.model_buffer,
      cacheKey,
      signature: `buf:${len}:${Date.now()}`
    };
  }

  if (typeof rawConfig.model_url === 'string' && rawConfig.model_url.trim()) {
    const modelUrl = rawConfig.model_url.trim();
    const cacheKey = `fp_url_${fnv1aHex(modelUrl)}`;
    return {
      mode: 'model_url',
      modelUrl,
      cacheKey,
      signature: `url:${modelUrl}`
    };
  }

  return { mode: 'empty', cacheKey: '', signature: '' };
}

function normalizeToArrayBuffer(val) {
  if (!val) return null;
  const unwrapped =
    val && typeof val === 'object' && !ArrayBuffer.isView(val) && !(val instanceof ArrayBuffer)
      ? val.value ?? val.buffer ?? val.glbBytes ?? null
      : val;
  if (unwrapped instanceof ArrayBuffer && unwrapped.byteLength > 0) {
    return unwrapped;
  }
  if (ArrayBuffer.isView(unwrapped) && unwrapped.byteLength > 0) {
    return unwrapped.buffer.slice(
      unwrapped.byteOffset,
      unwrapped.byteOffset + unwrapped.byteLength
    );
  }
  return null;
}

/**
 * Resolve inline `floorplan_text` or `floorplan` to `.glb` bytes:
 *   1) Check IndexedDB `models` table for `fp_v2_<hash>` -> 0ms hit!
 *   2) On miss, dynamically call `@floorplan-core`'s `compileRawToGlb(rawInput)`, store `ArrayBuffer`
 *      into `models`, and prune outdated `fp_v2_*` entries.
 *   3) On parse/validation error, NEVER crash — return Chinese error details + 3-line Doubao fix prompt.
 */
export async function loadOrCompileInlineGlb({
  source,
  idbCache = null,
  coreLoader = null,
  previousCacheKey = null
} = {}) {
  if (!source || (source.mode !== 'floorplan_text' && source.mode !== 'floorplan')) {
    const errList = ['内联户型配置格式无效，请确认 floorplan 为对象或 floorplan_text 为文本。'];
    return {
      ok: false,
      errors: errList,
      fixPrompt: fallbackFormatDoubaoFixPrompt(errList)
    };
  }

  const cache = getSharedIdbCache(idbCache);

  // 1. Check IndexedDB `models` table for cached `.glb` ArrayBuffer
  try {
    const cached = await cache.get(IDB_STORES.MODELS, source.cacheKey);
    const hitBuffer = normalizeToArrayBuffer(cached);
    if (hitBuffer) {
      return {
        ok: true,
        fromCache: true,
        cacheKey: source.cacheKey,
        modelBuffer: hitBuffer,
        modelBytes: new Uint8Array(hitBuffer),
        warnings: []
      };
    }
  } catch {
    // Proceed to live compilation if IndexedDB read fails
  }

  // 2. Cache miss -> invoke `@floorplan-core`'s `compileRawToGlb`
  let core = null;
  try {
    core = coreLoader ? await coreLoader() : await loadFloorplanCore();
  } catch (loadErr) {
    const errList = [`加载户型编译器失败：${loadErr?.message || '未知错误'}`];
    return {
      ok: false,
      errors: errList,
      fixPrompt: fallbackFormatDoubaoFixPrompt(errList)
    };
  }

  const formatFix =
    typeof core?.formatDoubaoFixPrompt === 'function'
      ? core.formatDoubaoFixPrompt
      : fallbackFormatDoubaoFixPrompt;

  try {
    if (typeof core?.compileRawToGlb !== 'function') {
      const errList = ['当前运行环境未就绪内联户型编译器 (compileRawToGlb)'];
      return {
        ok: false,
        errors: errList,
        fixPrompt: formatFix(errList)
      };
    }

    const res = await core.compileRawToGlb(source.rawInput);
    if (!res || res.ok === false || !res.glbBytes) {
      const rawErrs =
        Array.isArray(res?.errors) && res.errors.length > 0
          ? res.errors
          : ['户型文本解析未通过，请检查房间尺寸与门窗坐标'];
      const errMessages = rawErrs.map((e) =>
        typeof e === 'string' ? e : e?.message || e?.code || '户型格式错误'
      );
      const fixPrompt =
        typeof res?.fixPrompt === 'string' && res.fixPrompt.trim()
          ? res.fixPrompt.trim()
          : formatFix(
              rawErrs,
              typeof source.rawInput === 'string' ? source.rawInput : source.serialized || ''
            );
      return {
        ok: false,
        errors: errMessages,
        fixPrompt
      };
    }

    const ab = normalizeToArrayBuffer(res.glbBytes);
    if (!ab) {
      const errList = ['编译生成的三维模型字节为空'];
      return {
        ok: false,
        errors: errList,
        fixPrompt: formatFix(errList)
      };
    }

    // Store ArrayBuffer (never Blob!) into IndexedDB `models` and clean only this card's previous key
    // (avoiding global `fp_v2_` prefix pruning that would wipe sibling cards on multi-card dashboards)
    try {
      await cache.set(IDB_STORES.MODELS, source.cacheKey, ab, {
        hash: source.hash,
        updatedAt: Date.now()
      });
      if (previousCacheKey && previousCacheKey !== source.cacheKey) {
        await cache.del?.(IDB_STORES.MODELS, previousCacheKey);
      }
    } catch {
      // Non-fatal if browser storage is restricted
    }

    return {
      ok: true,
      fromCache: false,
      cacheKey: source.cacheKey,
      modelBuffer: ab,
      modelBytes: new Uint8Array(ab),
      metadata: res.metadata || null,
      warnings: Array.isArray(res.warnings) ? res.warnings : []
    };
  } catch (compileErr) {
    const msg = compileErr?.message || '户型解析异常';
    const errList = [msg];
    return {
      ok: false,
      errors: errList,
      fixPrompt: formatFix(
        errList,
        typeof source.rawInput === 'string' ? source.rawInput : source.serialized || ''
      )
    };
  }
}

/**
 * Build day/night snapshot key for `<100ms` first-paint stage cover.
 */
export function buildSnapshotKey(cacheKey, isDarkOrNight = false) {
  if (!cacheKey) return '';
  return `snap_v2_${cacheKey}_${isDarkOrNight ? 'night' : 'day'}`;
}

export async function readStageSnapshot(idbCache, cacheKey, isDarkOrNight = false) {
  if (!cacheKey) return null;
  const cache = getSharedIdbCache(idbCache);
  try {
    const raw = await cache.get(IDB_STORES.SNAPSHOTS, buildSnapshotKey(cacheKey, isDarkOrNight));
    if (typeof raw === 'string' && raw.startsWith('data:image/')) return raw;
    if (raw && typeof raw.dataUrl === 'string' && raw.dataUrl.startsWith('data:image/')) {
      return raw.dataUrl;
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveStageSnapshot(idbCache, cacheKey, isDarkOrNight, dataUrl) {
  if (!cacheKey || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return;
  const cache = getSharedIdbCache(idbCache);
  try {
    await cache.set(IDB_STORES.SNAPSHOTS, buildSnapshotKey(cacheKey, isDarkOrNight), dataUrl);
  } catch {
    // Ignore storage errors
  }
}

/**
 * `pagehide` & `document.hidden` Safe OOM Crash Guard:
 *   - Clears active WebGL marker whenever `pagehide`, `visibilitychange -> hidden`, or clean unmount occurs,
 *     guaranteeing ZERO false positives on normal page refreshes or app backgrounding.
 *   - Only pauses automatic 3D startup when 2 consecutive un-cleared crashes happen within 60 seconds.
 */
export function createCrashGuard(customStorage = undefined) {
  function getStorage() {
    if (customStorage !== undefined) return customStorage;
    try {
      return typeof window !== 'undefined' ? window.localStorage : globalThis.localStorage;
    } catch {
      return null;
    }
  }

  function readState(nowMs) {
    const storage = getStorage();
    if (!storage) return { active: false, ts: 0, crashes: [] };
    try {
      const raw = storage.getItem(CRASH_GUARD_STORAGE_KEY);
      if (!raw) return { active: false, ts: 0, crashes: [] };
      const parsed = JSON.parse(raw);
      const crashes = Array.isArray(parsed?.crashes)
        ? parsed.crashes.filter((t) => Number.isFinite(t) && nowMs - t <= CRASH_GUARD_WINDOW_MS)
        : [];
      return {
        active: Boolean(parsed?.active),
        ts: Number.isFinite(parsed?.ts) ? parsed.ts : 0,
        crashes
      };
    } catch {
      return { active: false, ts: 0, crashes: [] };
    }
  }

  function writeState(nextState) {
    const storage = getStorage();
    if (!storage) return;
    try {
      storage.setItem(CRASH_GUARD_STORAGE_KEY, JSON.stringify(nextState));
    } catch {
      // Ignore quota / SecurityError
    }
  }

  return {
    enterWebglSession(nowMs = Date.now()) {
      const prev = readState(nowMs);
      const crashes = [...prev.crashes];

      if (prev.active && nowMs - prev.ts <= CRASH_GUARD_WINDOW_MS) {
        crashes.push(nowMs);
      }

      if (crashes.length >= CRASH_GUARD_THRESHOLD) {
        writeState({ active: false, ts: nowMs, crashes });
        return { paused: true, crashCount: crashes.length };
      }

      writeState({ active: true, ts: nowMs, crashes });
      return { paused: false, crashCount: crashes.length };
    },

    markCleanExit(nowMs = Date.now()) {
      writeState({ active: false, ts: nowMs, crashes: [] });
    },

    reset(nowMs = Date.now()) {
      writeState({ active: false, ts: nowMs, crashes: [] });
    }
  };
}
