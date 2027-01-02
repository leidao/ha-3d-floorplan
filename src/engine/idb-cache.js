/**
 * Unified IndexedDB persistent cache for ha-3d-floorplan v2.0.
 *
 * iOS WKWebView safety rules:
 *   - NEVER store `Blob` or `File` objects (prevents structured-clone corruption & Jetsam crashes).
 *   - Only store `ArrayBuffer`, `Uint8Array`, short DataURL / plain strings, and plain JSON objects.
 *   - Every record carries `{ k, v, ver, ts, bytes }`.
 *   - Timeouts: 600ms read, 1200ms write; gracefully degrades to `null` / `false` when `indexedDB`
 *     is unavailable (Node.js unit tests, private browsing, or blocked storage) without throwing.
 *   - `.glb` reads automatically verify byteLength > 10000 and magic `0x46546c67` ('glTF'),
 *     auto-deleting corrupted entries.
 *   - Soft capacity cap <= 25 MB with LRU eviction by `ts`.
 */

export const IDB_STORES = Object.freeze({
  DB_NAME: 'ha_3d_floorplan_v2',
  DB_VERSION: 1,
  MODELS: 'models',
  FIELDS: 'fields',
  SNAPSHOTS: 'snapshots',
  ENERGY_DAYS: 'energy_days'
});

const ALL_STORES = Object.freeze([
  IDB_STORES.MODELS,
  IDB_STORES.FIELDS,
  IDB_STORES.SNAPSHOTS,
  IDB_STORES.ENERGY_DAYS
]);

const VALID_STORE_SET = new Set(ALL_STORES);

export const MAX_IDB_CACHE_BYTES = 25 * 1024 * 1024;
export const GLB_MAGIC_LE = 0x46546c67; // 'glTF' in little-endian uint32
export const GLB_VERSION_2 = 2;
export const GLB_CHUNK_TYPE_JSON_LE = 0x4e4f534a; // 'JSON' in little-endian uint32
export const GLB_MIN_VALID_BYTES = 10000;
const MAX_STRING_BYTES = 4 * 1024 * 1024;
const DEFAULT_READ_TIMEOUT_MS = 600;
const DEFAULT_WRITE_TIMEOUT_MS = 1200;

const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

function measureUtf8Bytes(str) {
  if (utf8Encoder) return utf8Encoder.encode(str).byteLength;
  return str.length * 2;
}

/**
 * Detect `Blob` / `File` instances across Browser, iOS WKWebView, and Node 20+.
 */
function isBlobLike(val) {
  if (!val || typeof val !== 'object') return false;
  if (typeof Blob !== 'undefined' && val instanceof Blob) return true;
  if (typeof File !== 'undefined' && val instanceof File) return true;
  const tag = Object.prototype.toString.call(val);
  if (tag === '[object Blob]' || tag === '[object File]') return true;
  if (
    !(val instanceof ArrayBuffer) &&
    !ArrayBuffer.isView(val) &&
    typeof val.arrayBuffer === 'function' &&
    typeof val.slice === 'function' &&
    typeof val.size === 'number' &&
    typeof val.type === 'string'
  ) {
    return true;
  }
  return false;
}

function containsForbiddenType(val, seen = new Set()) {
  if (val === null || val === undefined) return false;
  const t = typeof val;
  if (t === 'string' || t === 'boolean') return false;
  if (t === 'number') return !Number.isFinite(val);
  if (t === 'function' || t === 'symbol' || t === 'bigint') return true;
  if (isBlobLike(val)) return true;
  if (val instanceof ArrayBuffer || val instanceof Uint8Array) return false;
  if (ArrayBuffer.isView(val)) return true; // Only Uint8Array view is permitted

  if (seen.has(val)) return true; // Reject circular references
  seen.add(val);

  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) {
      if (containsForbiddenType(val[i], seen)) return true;
    }
    return false;
  }

  const proto = Object.getPrototypeOf(val);
  if (proto !== Object.prototype && proto !== null) {
    return true;
  }

  for (const key of Object.keys(val)) {
    if (containsForbiddenType(val[key], seen)) return true;
  }
  return false;
}

function cloneSanitizedValue(val) {
  if (val instanceof ArrayBuffer) {
    return { value: val, bytes: val.byteLength };
  }
  if (val instanceof Uint8Array) {
    const clean =
      val.byteOffset === 0 && val.byteLength === val.buffer.byteLength ? val : val.slice();
    return { value: clean, bytes: clean.byteLength };
  }
  if (typeof val === 'string') {
    const bytes = measureUtf8Bytes(val);
    if (bytes > MAX_STRING_BYTES) return null;
    return { value: val, bytes };
  }
  if (typeof val === 'number') {
    return Number.isFinite(val) ? { value: val, bytes: 8 } : null;
  }
  if (typeof val === 'boolean') {
    return { value: val, bytes: 4 };
  }
  if (!val || typeof val !== 'object') {
    return null;
  }

  // Deep measure plain JSON object (allowing nested Uint8Array / ArrayBuffer safely)
  let totalBytes = 0;
  function normalizeNode(node) {
    if (node === null) {
      totalBytes += 4;
      return null;
    }
    if (typeof node === 'string') {
      totalBytes += measureUtf8Bytes(node);
      return node;
    }
    if (typeof node === 'number') {
      totalBytes += 8;
      return node;
    }
    if (typeof node === 'boolean') {
      totalBytes += 4;
      return node;
    }
    if (node instanceof ArrayBuffer) {
      totalBytes += node.byteLength;
      return node;
    }
    if (node instanceof Uint8Array) {
      const copy =
        node.byteOffset === 0 && node.byteLength === node.buffer.byteLength ? node : node.slice();
      totalBytes += copy.byteLength;
      return copy;
    }
    if (Array.isArray(node)) {
      return node.map((item) => normalizeNode(item));
    }
    const out = {};
    for (const k of Object.keys(node)) {
      if (node[k] === undefined) continue;
      totalBytes += measureUtf8Bytes(k);
      out[k] = normalizeNode(node[k]);
    }
    return out;
  }

  const normalized = normalizeNode(val);
  return { value: normalized, bytes: Math.max(8, totalBytes) };
}

/**
 * Verify that a binary glTF 2.0 buffer has > minBytes, magic 'glTF', version 2,
 * declared total length matching actual byteLength, and a valid leading JSON chunk.
 */
export function isValidGlbBuffer(buf, minBytes = GLB_MIN_VALID_BYTES) {
  if (!buf) return false;
  let view;
  let byteLength = 0;
  if (buf instanceof ArrayBuffer) {
    byteLength = buf.byteLength;
    if (byteLength <= minBytes || byteLength < 20) return false;
    view = new DataView(buf);
  } else if (buf instanceof Uint8Array) {
    byteLength = buf.byteLength;
    if (byteLength <= minBytes || byteLength < 20) return false;
    view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  } else {
    return false;
  }
  if (view.getUint32(0, true) !== GLB_MAGIC_LE) return false;
  if (view.getUint32(4, true) !== GLB_VERSION_2) return false;
  const declaredLength = view.getUint32(8, true);
  if (declaredLength !== byteLength) return false;
  const jsonChunkLen = view.getUint32(12, true);
  const jsonChunkType = view.getUint32(16, true);
  if (jsonChunkType !== GLB_CHUNK_TYPE_JSON_LE || jsonChunkLen === 0 || 20 + jsonChunkLen > byteLength) {
    return false;
  }
  return true;
}

function withTimeout(promiseFactory, timeoutMs, fallbackValue) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };

    const timer = setTimeout(() => {
      finish(fallbackValue);
    }, timeoutMs);
    timer.unref?.();

    try {
      Promise.resolve(promiseFactory()).then(finish, () => finish(fallbackValue));
    } catch {
      finish(fallbackValue);
    }
  });
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IDBRequest failed'));
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error('IDBTransaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IDBTransaction aborted'));
  });
}

/**
 * Create a unified IndexedDB persistent cache controller.
 * @param {string} [dbName='ha_3d_floorplan_v2']
 * @param {{
 *   indexedDB?: IDBFactory | null,
 *   maxBytes?: number,
 *   readTimeoutMs?: number,
 *   writeTimeoutMs?: number
 * }} [options]
 */
export function createIdbCache(dbName = IDB_STORES.DB_NAME, options = {}) {
  const idbFactory =
    options && Object.prototype.hasOwnProperty.call(options, 'indexedDB')
      ? options.indexedDB
      : (typeof globalThis !== 'undefined' ? globalThis.indexedDB : null);

  const maxBytes =
    Number.isFinite(options?.maxBytes) && options.maxBytes > 0
      ? options.maxBytes
      : MAX_IDB_CACHE_BYTES;
  const readTimeoutMs =
    Number.isFinite(options?.readTimeoutMs) && options.readTimeoutMs > 0
      ? options.readTimeoutMs
      : DEFAULT_READ_TIMEOUT_MS;
  const writeTimeoutMs =
    Number.isFinite(options?.writeTimeoutMs) && options.writeTimeoutMs > 0
      ? options.writeTimeoutMs
      : DEFAULT_WRITE_TIMEOUT_MS;

  let dbPromise = null;

  function openDb() {
    if (!idbFactory || typeof idbFactory.open !== 'function') {
      return Promise.resolve(null);
    }
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve) => {
      let req;
      try {
        req = idbFactory.open(dbName, IDB_STORES.DB_VERSION);
      } catch {
        dbPromise = null;
        resolve(null);
        return;
      }

      req.onupgradeneeded = () => {
        const db = req.result;
        for (const sName of ALL_STORES) {
          if (!db.objectStoreNames.contains(sName)) {
            db.createObjectStore(sName, { keyPath: 'k' });
          }
        }
      };

      req.onsuccess = () => {
        const db = req.result;
        if (db) {
          db.onversionchange = () => {
            try {
              db.close();
            } catch {
              // Ignore close errors
            }
            dbPromise = null;
          };
        }
        resolve(db || null);
      };

      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };

      req.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    });

    return dbPromise;
  }

  async function rawDelete(db, store, key) {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    await txDone(tx);
    return true;
  }

  async function collectStoreEntriesMeta(db, sName) {
    if (!db.objectStoreNames.contains(sName)) return [];
    const tx = db.transaction(sName, 'readonly');
    const os = tx.objectStore(sName);

    if (typeof os.getAll === 'function') {
      const records = (await reqToPromise(os.getAll())) || [];
      return records
        .filter((r) => r && typeof r.k === 'string')
        .map((r) => ({
          store: sName,
          k: r.k,
          ts: Number.isFinite(r.ts) ? r.ts : 0,
          bytes: Number.isFinite(r.bytes) && r.bytes >= 0 ? r.bytes : 0
        }));
    }

    return new Promise((resolve, reject) => {
      const list = [];
      const curReq = os.openCursor();
      curReq.onsuccess = () => {
        const cursor = curReq.result;
        if (!cursor) {
          resolve(list);
          return;
        }
        const r = cursor.value;
        if (r && typeof r.k === 'string') {
          list.push({
            store: sName,
            k: r.k,
            ts: Number.isFinite(r.ts) ? r.ts : 0,
            bytes: Number.isFinite(r.bytes) && r.bytes >= 0 ? r.bytes : 0
          });
        }
        cursor.continue();
      };
      curReq.onerror = () => reject(curReq.error);
    });
  }

  async function enforceLruCap(db, protectedStore, protectedKey) {
    const allItems = [];
    for (const sName of ALL_STORES) {
      const items = await collectStoreEntriesMeta(db, sName);
      allItems.push(...items);
    }

    let totalBytes = 0;
    for (const item of allItems) {
      totalBytes += item.bytes;
    }
    if (totalBytes <= maxBytes) return;

    // Sort ascending by timestamp (oldest first)
    allItems.sort((a, b) => a.ts - b.ts);

    const toDeleteByStore = new Map();
    for (const item of allItems) {
      if (totalBytes <= maxBytes) break;
      if (item.store === protectedStore && item.k === protectedKey) continue;
      const list = toDeleteByStore.get(item.store) || [];
      list.push(item.k);
      toDeleteByStore.set(item.store, list);
      totalBytes -= item.bytes;
    }

    for (const [sName, keys] of toDeleteByStore.entries()) {
      if (!keys.length) continue;
      const tx = db.transaction(sName, 'readwrite');
      const os = tx.objectStore(sName);
      for (const k of keys) {
        os.delete(k);
      }
      await txDone(tx);
    }
  }

  function touchTimestampAsync(db, store, record) {
    try {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put({ ...record, ts: Date.now() });
    } catch {
      // Best-effort LRU touch; ignore errors
    }
  }

  async function get(store, key, opts = undefined) {
    if (!VALID_STORE_SET.has(store) || typeof key !== 'string' || !key) {
      return null;
    }

    return withTimeout(
      async () => {
        const db = await openDb();
        if (!db || !db.objectStoreNames.contains(store)) return null;

        const tx = db.transaction(store, 'readonly');
        const rec = await reqToPromise(tx.objectStore(store).get(key));
        if (!rec || typeof rec !== 'object' || !Object.prototype.hasOwnProperty.call(rec, 'v')) {
          return null;
        }

        if (opts?.ver !== undefined && rec.ver !== opts.ver) {
          return null;
        }

        if (isBlobLike(rec.v)) {
          await rawDelete(db, store, key).catch(() => {});
          return null;
        }

        const isGlbCandidate =
          store === IDB_STORES.MODELS &&
          (rec.v instanceof ArrayBuffer || rec.v instanceof Uint8Array || key.endsWith('.glb'));
        if (isGlbCandidate && !isValidGlbBuffer(rec.v)) {
          await rawDelete(db, store, key).catch(() => {});
          return null;
        }

        if (opts?.touch !== false) {
          touchTimestampAsync(db, store, rec);
        }

        return opts?.raw === true ? rec : rec.v;
      },
      readTimeoutMs,
      null
    );
  }

  async function getRecord(store, key) {
    return get(store, key, { raw: true, touch: false });
  }

  async function set(store, key, val, meta = undefined) {
    if (!VALID_STORE_SET.has(store) || typeof key !== 'string' || !key) {
      return false;
    }
    if (val === undefined || val === null) {
      return false;
    }
    if (containsForbiddenType(val) || (meta !== undefined && containsForbiddenType(meta))) {
      return false;
    }

    const prepared = cloneSanitizedValue(val);
    if (!prepared || prepared.bytes > maxBytes) {
      return false;
    }

    const ver =
      meta && (typeof meta.ver === 'number' || typeof meta.ver === 'string') ? meta.ver : 1;
    const ts = meta && Number.isFinite(meta.ts) ? meta.ts : Date.now();

    const record = {
      k: key,
      v: prepared.value,
      ver,
      ts,
      bytes: prepared.bytes
    };

    return withTimeout(
      async () => {
        const db = await openDb();
        if (!db || !db.objectStoreNames.contains(store)) return false;

        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(record);
        await txDone(tx);

        await enforceLruCap(db, store, key);
        return true;
      },
      writeTimeoutMs,
      false
    );
  }

  async function del(store, key) {
    if (!VALID_STORE_SET.has(store) || typeof key !== 'string' || !key) {
      return false;
    }

    return withTimeout(
      async () => {
        const db = await openDb();
        if (!db || !db.objectStoreNames.contains(store)) return false;
        return rawDelete(db, store, key);
      },
      writeTimeoutMs,
      false
    );
  }

  async function prunePrefix(store, prefix, keepKey = undefined) {
    if (!VALID_STORE_SET.has(store) || typeof prefix !== 'string') {
      return false;
    }

    return withTimeout(
      async () => {
        const db = await openDb();
        if (!db || !db.objectStoreNames.contains(store)) return false;

        const readTx = db.transaction(store, 'readonly');
        const readOs = readTx.objectStore(store);
        let keys = [];

        if (typeof readOs.getAllKeys === 'function') {
          keys = (await reqToPromise(readOs.getAllKeys())) || [];
        } else {
          const items = await collectStoreEntriesMeta(db, store);
          keys = items.map((i) => i.k);
        }

        const matched = keys.filter(
          (k) => typeof k === 'string' && k.startsWith(prefix) && k !== keepKey
        );
        if (matched.length === 0) return true;

        const delTx = db.transaction(store, 'readwrite');
        const delOs = delTx.objectStore(store);
        for (const k of matched) {
          delOs.delete(k);
        }
        await txDone(delTx);
        return true;
      },
      writeTimeoutMs,
      false
    );
  }

  return {
    get,
    getRecord,
    set,
    del,
    prunePrefix
  };
}
