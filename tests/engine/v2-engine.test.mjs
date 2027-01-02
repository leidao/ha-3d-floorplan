import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Scene,
  Group,
  Mesh,
  InstancedMesh,
  BoxGeometry,
  MeshStandardMaterial,
  Vector3,
  Matrix4,
  SpotLight
} from 'three';
import { compileFloorplan } from '../../skills/ha-3d-floorplan/scripts/compile.mjs';
import {
  createIdbCache,
  isValidGlbBuffer,
  IDB_STORES,
  GLB_MAGIC_LE,
  mergeStaticMeshes,
  createAirflowController,
  bakeFieldDataTexture,
  sampleBakedHeightAt,
  createFloorplanViewer
} from '../../src/engine/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sunnyTemplate = path.resolve(
  __dirname,
  '../../skills/ha-3d-floorplan/assets/templates/3br-sunny-through.json'
);

/**
 * Lightweight in-memory IDBFactory shim for exercising real IndexedDB upgrade,
 * CRUD transactions, prefix pruning, LRU soft-cap eviction, and timeout handling in Node.js.
 */
function createMemoryIdbFactory({ hangReads = false, hangWrites = false } = {}) {
  const databases = new Map();

  function makeStoreNamesList(map) {
    return {
      contains: (name) => map.has(name),
      get length() {
        return map.size;
      }
    };
  }

  return {
    _databases: databases,
    open(dbName, version = 1) {
      const req = {
        result: null,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null
      };

      queueMicrotask(() => {
        let dbState = databases.get(dbName);
        const isUpgrade = !dbState || dbState.version < version;
        if (!dbState) {
          dbState = { version, stores: new Map() };
          databases.set(dbName, dbState);
        } else if (isUpgrade) {
          dbState.version = version;
        }

        const dbApi = {
          name: dbName,
          version: dbState.version,
          onversionchange: null,
          objectStoreNames: makeStoreNamesList(dbState.stores),
          createObjectStore(storeName, opts = { keyPath: 'k' }) {
            if (!dbState.stores.has(storeName)) {
              dbState.stores.set(storeName, {
                keyPath: opts.keyPath || 'k',
                records: new Map()
              });
            }
            return {};
          },
          close() {},
          transaction(storeName, mode = 'readonly') {
            const storeData = dbState.stores.get(storeName);
            if (!storeData) {
              throw new Error(`Missing ObjectStore: ${storeName}`);
            }
            const tx = {
              mode,
              error: null,
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore() {
                return {
                  get(key) {
                    const r = { result: undefined, onsuccess: null, onerror: null };
                    if (hangReads) return r;
                    queueMicrotask(() => {
                      r.result = storeData.records.get(key);
                      r.onsuccess?.();
                      tx.oncomplete?.();
                    });
                    return r;
                  },
                  getAll() {
                    const r = { result: [], onsuccess: null, onerror: null };
                    if (hangReads) return r;
                    queueMicrotask(() => {
                      r.result = [...storeData.records.values()];
                      r.onsuccess?.();
                      tx.oncomplete?.();
                    });
                    return r;
                  },
                  getAllKeys() {
                    const r = { result: [], onsuccess: null, onerror: null };
                    if (hangReads) return r;
                    queueMicrotask(() => {
                      r.result = [...storeData.records.keys()];
                      r.onsuccess?.();
                      tx.oncomplete?.();
                    });
                    return r;
                  },
                  put(rec) {
                    const r = { result: undefined, onsuccess: null, onerror: null };
                    if (hangWrites) return r;
                    const k = rec[storeData.keyPath];
                    storeData.records.set(k, rec);
                    queueMicrotask(() => {
                      r.result = k;
                      r.onsuccess?.();
                      tx.oncomplete?.();
                    });
                    return r;
                  },
                  delete(key) {
                    const r = { result: undefined, onsuccess: null, onerror: null };
                    if (hangWrites) return r;
                    storeData.records.delete(key);
                    queueMicrotask(() => {
                      r.onsuccess?.();
                      tx.oncomplete?.();
                    });
                    return r;
                  }
                };
              }
            };
            return tx;
          }
        };

        req.result = dbApi;
        if (isUpgrade && typeof req.onupgradeneeded === 'function') {
          req.onupgradeneeded({ target: req });
        }
        req.onsuccess?.({ target: req });
      });

      return req;
    }
  };
}

function makeSyntheticGlbBuffer(
  byteLength,
  {
    magic = GLB_MAGIC_LE,
    version = 2,
    declaredLength = byteLength,
    jsonChunkLen = Math.max(8, byteLength - 20),
    jsonChunkType = 0x4e4f534a
  } = {}
) {
  const buf = new ArrayBuffer(byteLength);
  const view = new DataView(buf);
  if (byteLength >= 4) view.setUint32(0, magic, true);
  if (byteLength >= 8) view.setUint32(4, version, true);
  if (byteLength >= 12) view.setUint32(8, declaredLength, true);
  if (byteLength >= 16) view.setUint32(12, jsonChunkLen, true);
  if (byteLength >= 20) view.setUint32(16, jsonChunkType, true);
  return buf;
}

test('idb-cache: safe no-IDB degradation, strict no-Blob guard, GLB magic & size validation with auto-delete, prunePrefix, LRU cap & timeouts', async () => {
  // 1. Node environment without indexedDB: strictly degrades to null/false without throwing
  const noIdbCache = createIdbCache('test_no_idb', { indexedDB: null });
  assert.equal(await noIdbCache.get(IDB_STORES.MODELS, 'k1'), null);
  assert.equal(await noIdbCache.set(IDB_STORES.MODELS, 'k1', new Uint8Array([1, 2, 3])), false);
  assert.equal(await noIdbCache.del(IDB_STORES.MODELS, 'k1'), false);
  assert.equal(await noIdbCache.prunePrefix(IDB_STORES.MODELS, 'k'), false);

  // 2. Active IDB environment: 4 ObjectStores created, record metadata { k, v, ver, ts, bytes } verified
  const memIdb = createMemoryIdbFactory();
  const cache = createIdbCache('ha_3d_floorplan_v2_test', {
    indexedDB: memIdb,
    maxBytes: 64000
  });

  // Trigger DB creation & verify all 4 stores exist
  const snapUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  assert.equal(await cache.set(IDB_STORES.SNAPSHOTS, 'snap_home', snapUrl, { ver: 2 }), true);
  const dbRecord = memIdb._databases.get('ha_3d_floorplan_v2_test');
  assert.ok(dbRecord);
  for (const storeName of ['models', 'fields', 'snapshots', 'energy_days']) {
    assert.equal(dbRecord.stores.has(storeName), true, `Missing store: ${storeName}`);
  }

  const rawSnapRec = await cache.getRecord(IDB_STORES.SNAPSHOTS, 'snap_home');
  assert.equal(rawSnapRec.k, 'snap_home');
  assert.equal(rawSnapRec.v, snapUrl);
  assert.equal(rawSnapRec.ver, 2);
  assert.ok(Number.isFinite(rawSnapRec.ts) && rawSnapRec.ts > 0);
  assert.ok(rawSnapRec.bytes >= snapUrl.length);
  assert.equal(await cache.get(IDB_STORES.SNAPSHOTS, 'snap_home'), snapUrl);

  // 3. iOS WKWebView anti-Blob iron rule: reject top-level Blob and nested Blob objects!
  const sampleBlob = new Blob(['illegal-blob-payload'], { type: 'application/octet-stream' });
  assert.equal(await cache.set(IDB_STORES.MODELS, 'blob_direct', sampleBlob), false);
  assert.equal(await cache.set(IDB_STORES.ENERGY_DAYS, 'blob_nested', { day: '2026-05-15', raw: sampleBlob }), false);
  assert.equal(await cache.get(IDB_STORES.MODELS, 'blob_direct'), null);

  // Verify Uint8Array subarray slicing & plain JSON objects succeed
  const backing = new Uint8Array(100);
  backing.fill(9);
  backing[10] = 42;
  const subView = backing.subarray(10, 14);
  assert.equal(await cache.set(IDB_STORES.FIELDS, 'field_sub', subView), true);
  const fieldRec = await cache.getRecord(IDB_STORES.FIELDS, 'field_sub');
  assert.equal(fieldRec.bytes, 4);
  assert.equal(fieldRec.v.buffer.byteLength, 4, 'Subarray view must be sliced to prevent retaining oversized backing buffer');
  assert.equal(fieldRec.v[0], 42);

  assert.equal(
    await cache.set(IDB_STORES.ENERGY_DAYS, 'day:2026-05-14', { kwh: 11.4, sealed: true }),
    true
  );
  assert.deepEqual(await cache.get(IDB_STORES.ENERGY_DAYS, 'day:2026-05-14'), {
    kwh: 11.4,
    sealed: true
  });

  // 4. GLB magic ('glTF' === 0x46546c67), version 2, declared length & JSON chunk validation + auto-delete
  const validGlb = makeSyntheticGlbBuffer(12048);
  const tinyGlb = makeSyntheticGlbBuffer(8192); // <= 10000 bytes -> invalid!
  const corruptMagicGlb = makeSyntheticGlbBuffer(14000, { magic: 0xdeadbeef }); // wrong magic -> invalid!
  const wrongVersionGlb = makeSyntheticGlbBuffer(12048, { version: 1 }); // wrong glTF version -> invalid!
  const truncatedGlb = makeSyntheticGlbBuffer(12048, { declaredLength: 24000 }); // truncated length -> invalid!
  const badChunkGlb = makeSyntheticGlbBuffer(12048, { jsonChunkType: 0x004e4942 }); // non-JSON leading chunk -> invalid!

  assert.equal(isValidGlbBuffer(validGlb), true);
  assert.equal(isValidGlbBuffer(tinyGlb), false);
  assert.equal(isValidGlbBuffer(corruptMagicGlb), false);
  assert.equal(isValidGlbBuffer(wrongVersionGlb), false);
  assert.equal(isValidGlbBuffer(truncatedGlb), false);
  assert.equal(isValidGlbBuffer(badChunkGlb), false);

  await cache.set(IDB_STORES.MODELS, 'valid.glb', validGlb);
  await cache.set(IDB_STORES.MODELS, 'tiny.glb', tinyGlb);
  await cache.set(IDB_STORES.MODELS, 'corrupt.glb', corruptMagicGlb);
  await cache.set(IDB_STORES.MODELS, 'truncated.glb', truncatedGlb);

  assert.equal((await cache.get(IDB_STORES.MODELS, 'valid.glb'))?.byteLength, 12048);
  assert.equal(await cache.get(IDB_STORES.MODELS, 'tiny.glb'), null);
  assert.equal(await cache.get(IDB_STORES.MODELS, 'corrupt.glb'), null);
  assert.equal(await cache.get(IDB_STORES.MODELS, 'truncated.glb'), null);
  // Verify corrupted keys were automatically deleted from underlying store
  const modelRecordsMap = dbRecord.stores.get(IDB_STORES.MODELS).records;
  assert.equal(modelRecordsMap.has('tiny.glb'), false);
  assert.equal(modelRecordsMap.has('corrupt.glb'), false);
  assert.equal(modelRecordsMap.has('truncated.glb'), false);
  assert.equal(modelRecordsMap.has('valid.glb'), true);

  // 5. prunePrefix(store, prefix, keepKey) keeps keepKey and deletes stale siblings
  await cache.set(IDB_STORES.SNAPSHOTS, 'cardA:v1', 'data:v1');
  await cache.set(IDB_STORES.SNAPSHOTS, 'cardA:v2', 'data:v2');
  await cache.set(IDB_STORES.SNAPSHOTS, 'cardB:v1', 'data:other');
  assert.equal(await cache.prunePrefix(IDB_STORES.SNAPSHOTS, 'cardA:', 'cardA:v2'), true);
  assert.equal(await cache.get(IDB_STORES.SNAPSHOTS, 'cardA:v1'), null);
  assert.equal(await cache.get(IDB_STORES.SNAPSHOTS, 'cardA:v2'), 'data:v2');
  assert.equal(await cache.get(IDB_STORES.SNAPSHOTS, 'cardB:v1'), 'data:other');

  // 6. LRU capacity soft-pruning (maxBytes = 40000): writing 3 x 15KB buffers evicts the oldest entry
  const lruCache = createIdbCache('ha_3d_lru_test', {
    indexedDB: memIdb,
    maxBytes: 35000
  });
  await lruCache.set(IDB_STORES.MODELS, 'm_old.glb', makeSyntheticGlbBuffer(15000), { ts: 1000 });
  await lruCache.set(IDB_STORES.MODELS, 'm_mid.glb', makeSyntheticGlbBuffer(15000), { ts: 2000 });
  await lruCache.set(IDB_STORES.MODELS, 'm_new.glb', makeSyntheticGlbBuffer(15000), { ts: 3000 });

  assert.equal(await lruCache.get(IDB_STORES.MODELS, 'm_old.glb'), null, 'Oldest LRU item must be evicted');
  assert.ok(await lruCache.get(IDB_STORES.MODELS, 'm_mid.glb'));
  assert.ok(await lruCache.get(IDB_STORES.MODELS, 'm_new.glb'));

  // 7. Read/write timeout protection (hung IDB never throws or deadlocks)
  const hungIdb = createMemoryIdbFactory({ hangReads: true, hangWrites: true });
  const timeoutCache = createIdbCache('ha_3d_hung_test', {
    indexedDB: hungIdb,
    readTimeoutMs: 25,
    writeTimeoutMs: 30
  });
  assert.equal(await timeoutCache.set(IDB_STORES.SNAPSHOTS, 'k', 'val'), false);
  assert.equal(await timeoutCache.get(IDB_STORES.SNAPSHOTS, 'k'), null);
});

test('mergeStaticMeshes: 2-Pass static batching reduces draw calls, preserves whitelist/transparent/emissive objects, flips negative-scale winding & disposes unreferenced geometries', () => {
  const root = new Group();
  root.name = 'FloorplanRoot';

  const disposedNames = [];
  function trackGeometry(geom, label) {
    const origDispose = geom.dispose.bind(geom);
    geom.dispose = () => {
      disposedNames.push(label);
      origDispose();
    };
    return geom;
  }

  // Shared shader hook to verify Pass B preserves onBeforeCompile & customProgramCacheKey
  const customCompileFn = () => {};
  const attachCustomHook = (mat) => {
    mat.onBeforeCompile = customCompileFn;
    mat.customProgramCacheKey = () => 'test-floorplan-shader-v2';
    return mat;
  };

  // --- Eligible Static Furniture (Pass A + Pass B) ---
  const oakMat = attachCustomHook(
    new MeshStandardMaterial({ color: 0xc8ad88, roughness: 0.82, metalness: 0.0 })
  );
  const walnutMat = attachCustomHook(
    new MeshStandardMaterial({ color: 0x6e5239, roughness: 0.82, metalness: 0.0 })
  );
  const slateMat = attachCustomHook(
    new MeshStandardMaterial({ color: 0x4b5158, roughness: 0.82, metalness: 0.0 })
  );

  const furnGroup = new Group();
  furnGroup.name = 'BuildingFurniture';
  root.add(furnGroup);

  // 3 oak chairs sharing oakMat (Pass A merges into 1 oak group)
  for (let i = 0; i < 3; i++) {
    const chair = new Mesh(
      trackGeometry(new BoxGeometry(0.5, 0.8, 0.5), `chair_${i}`),
      oakMat
    );
    chair.position.set(i * 0.8, 0.4, 1.0);
    furnGroup.add(chair);
  }

  // 2 walnut cabinets sharing walnutMat, INCLUDING 1 negative-scale mirrored mesh (scale.x = -1)!
  const cabNormal = new Mesh(
    trackGeometry(new BoxGeometry(1.0, 1.2, 0.6), 'cab_normal'),
    walnutMat
  );
  cabNormal.position.set(1.0, 0.6, 3.0);
  furnGroup.add(cabNormal);

  const mirrorBoxGeom = trackGeometry(new BoxGeometry(1.0, 1.2, 0.6), 'cab_mirrored');
  const cabMirrored = new Mesh(mirrorBoxGeom, walnutMat);
  cabMirrored.position.set(5.0, 0.6, 3.0);
  cabMirrored.scale.set(-1, 1, 1); // determinant < 0 -> must flip winding (i0, i2, i1)!
  furnGroup.add(cabMirrored);

  // 1 slate side-table (singleton in Pass A, merges with oak + walnut in Pass B via vertexColors!)
  const sideTable = new Mesh(
    trackGeometry(new BoxGeometry(0.6, 0.5, 0.6), 'side_table'),
    slateMat
  );
  sideTable.position.set(2.5, 0.25, 2.0);
  furnGroup.add(sideTable);

  // Shared geometry test: sharedGeom used by BOTH a static stool AND an excluded noBatch stool -> must NOT be disposed!
  const sharedGeom = trackGeometry(new BoxGeometry(0.4, 0.4, 0.4), 'shared_still_live');
  const staticStool = new Mesh(sharedGeom, oakMat);
  staticStool.position.set(0.5, 0.2, 2.0);
  furnGroup.add(staticStool);

  const excludedNoBatchStool = new Mesh(sharedGeom, oakMat);
  excludedNoBatchStool.name = 'interactive_stool';
  excludedNoBatchStool.userData = { noBatch: true };
  excludedNoBatchStool.position.set(0.9, 0.2, 2.0);
  furnGroup.add(excludedNoBatchStool);

  // --- Whitelist / Excluded Objects (MUST 100% survive untouched!) ---
  // 1. Exterior wall via userData.role === 'exterior_wall'
  const extWallRole = new Mesh(
    trackGeometry(new BoxGeometry(4, 2.8, 0.2), 'ext_wall_role'),
    oakMat
  );
  extWallRole.userData = { role: 'exterior_wall' };
  root.add(extWallRole);

  // 2. BuildingWalls group child
  const wallsGroup = new Group();
  wallsGroup.name = 'BuildingWalls';
  const wallChild = new Mesh(
    trackGeometry(new BoxGeometry(3, 2.8, 0.2), 'building_wall_child'),
    oakMat
  );
  wallsGroup.add(wallChild);
  root.add(wallsGroup);

  // 3. Transparent glass pane
  const glassMat = new MeshStandardMaterial({
    color: 0xdbeeff,
    transparent: true,
    opacity: 0.32
  });
  const glassMesh = new Mesh(
    trackGeometry(new BoxGeometry(1.6, 1.4, 0.04), 'window_glass'),
    glassMat
  );
  glassMesh.name = 'GlassPane';
  root.add(glassMesh);

  // 4. Emissive luminaire
  const lampMat = new MeshStandardMaterial({
    color: 0xfff5e4,
    emissive: 0xffd599,
    emissiveIntensity: 1.4
  });
  const lampMesh = new Mesh(
    trackGeometry(new BoxGeometry(0.4, 0.08, 0.4), 'ceiling_lamp'),
    lampMat
  );
  lampMesh.name = 'StudyLampDiffuser';
  root.add(lampMesh);

  // 5. Curtain & Airflow dynamic nodes
  const curtainMesh = new Mesh(
    trackGeometry(new BoxGeometry(1.2, 2.4, 0.05), 'curtain_panel'),
    walnutMat
  );
  curtainMesh.name = 'curtain_living_left';
  root.add(curtainMesh);

  // 6. Non-indexed negative-scale mesh -> must be skipped safely rather than rendered inside-out
  const nonIndexedGeom = trackGeometry(new BoxGeometry(0.5, 0.5, 0.5).toNonIndexed(), 'non_indexed_neg');
  const nonIndexedMirror = new Mesh(nonIndexedGeom, walnutMat);
  nonIndexedMirror.scale.set(-1, 1, 1);
  furnGroup.add(nonIndexedMirror);

  // 7. InstancedMesh -> must be skipped safely
  const instMesh = new InstancedMesh(
    trackGeometry(new BoxGeometry(0.2, 0.2, 0.2), 'instanced_knob'),
    oakMat,
    2
  );
  instMesh.setMatrixAt(0, new Matrix4());
  instMesh.setMatrixAt(1, new Matrix4().makeTranslation(0.4, 0, 0));
  root.add(instMesh);

  // Run 2-Pass static mesh batching
  const stats = mergeStaticMeshes(root);

  // 7 eligible static meshes (4 oak + 2 walnut + 1 slate) merged down into 1 vertex-color batch mesh!
  assert.equal(stats.before, 15);
  assert.equal(stats.mergedGroups, 2, 'Pass A should merge the oak bucket and walnut bucket');
  assert.equal(stats.vcGroups, 1, 'Pass B should merge Pass-A oak + Pass-A walnut + slate table into 1 vertexColors mesh');
  assert.equal(stats.after, 9, '7 static furniture meshes collapse into 1 batched mesh (15 - 7 + 1 = 9)');
  assert.equal(stats.removed, 6);

  // Verify the Pass B batched mesh properties
  const batchedMesh = root.children.find((c) => c.name.startsWith('StaticBatchVC_'));
  assert.ok(batchedMesh && batchedMesh.isMesh);
  assert.equal(batchedMesh.matrixAutoUpdate, false);
  assert.equal(batchedMesh.material.vertexColors, true);
  assert.equal(batchedMesh.material.onBeforeCompile, customCompileFn);
  assert.equal(typeof batchedMesh.material.customProgramCacheKey, 'function');
  assert.ok(batchedMesh.material.customProgramCacheKey().includes('test-floorplan-shader-v2'));
  assert.ok(batchedMesh.geometry.attributes.color, 'Pass B geometry must carry baked RGB vertex colors');

  // Verify everytriangle coming from the negative-scale mirrored mesh (around X in [4.5, 5.5])
  // has outward CCW winding matching its transformed vertex normals (dot > 0.99, never inverted black!)
  const posAttr = batchedMesh.geometry.attributes.position;
  const normAttr = batchedMesh.geometry.attributes.normal;
  const idxAttr = batchedMesh.geometry.index;
  assert.ok(idxAttr);

  const p0 = new Vector3();
  const p1 = new Vector3();
  const p2 = new Vector3();
  const e1 = new Vector3();
  const e2 = new Vector3();
  const faceNormal = new Vector3();
  const avgVertNormal = new Vector3();
  const vn = new Vector3();
  let mirroredTriCount = 0;

  for (let i = 0; i < idxAttr.count; i += 3) {
    const i0 = idxAttr.getX(i);
    const i1 = idxAttr.getX(i + 1);
    const i2 = idxAttr.getX(i + 2);
    p0.fromBufferAttribute(posAttr, i0);
    p1.fromBufferAttribute(posAttr, i1);
    p2.fromBufferAttribute(posAttr, i2);

    // Mirrored cabinet sits at x = 5.0 (x in [4.4, 5.6])
    if (p0.x > 4.3 && p1.x > 4.3 && p2.x > 4.3) {
      mirroredTriCount++;
      e1.subVectors(p1, p0);
      e2.subVectors(p2, p0);
      faceNormal.crossVectors(e1, e2).normalize();

      avgVertNormal.set(0, 0, 0);
      avgVertNormal.add(vn.fromBufferAttribute(normAttr, i0));
      avgVertNormal.add(vn.fromBufferAttribute(normAttr, i1));
      avgVertNormal.add(vn.fromBufferAttribute(normAttr, i2));
      avgVertNormal.normalize();

      const alignment = faceNormal.dot(avgVertNormal);
      assert.ok(
        alignment > 0.99,
        `Mirrored triangle winding must align with outward normal (expected dot > 0.99, got ${alignment})`
      );
    }
  }
  assert.equal(mirroredTriCount, 12, 'All 12 triangles of the mirrored cabinet must be present & properly wound');

  // Verify ALL excluded/whitelist meshes remained intact in the scene graph
  const survivingMeshes = new Set();
  root.traverse((obj) => {
    if (obj.isMesh) survivingMeshes.add(obj);
  });
  assert.equal(survivingMeshes.has(extWallRole), true, 'exterior_wall role mesh must be preserved');
  assert.equal(survivingMeshes.has(wallChild), true, 'BuildingWalls child must be preserved');
  assert.equal(survivingMeshes.has(glassMesh), true, 'Transparent glass mesh must be preserved');
  assert.equal(survivingMeshes.has(lampMesh), true, 'Emissive lamp mesh must be preserved');
  assert.equal(survivingMeshes.has(curtainMesh), true, 'Curtain mesh must be preserved');
  assert.equal(survivingMeshes.has(excludedNoBatchStool), true, 'noBatch mesh must be preserved');
  assert.equal(survivingMeshes.has(nonIndexedMirror), true, 'Non-indexed negative-scale mesh must be skipped safely');
  assert.equal(survivingMeshes.has(instMesh), true, 'InstancedMesh must be preserved');

  // Verify unreferenced source geometries were disposed, while still-referenced sharedGeom was NOT disposed!
  for (const expectedDisposed of ['chair_0', 'chair_1', 'chair_2', 'cab_normal', 'cab_mirrored', 'side_table']) {
    assert.ok(
      disposedNames.includes(expectedDisposed),
      `Expected unreferenced merged geometry "${expectedDisposed}" to be disposed`
    );
  }
  assert.equal(
    disposedNames.includes('shared_still_live'),
    false,
    'Geometry still referenced by an unmerged mesh must NOT be disposed'
  );
  assert.equal(disposedNames.includes('ext_wall_role'), false);
  assert.equal(disposedNames.includes('window_glass'), false);
  assert.equal(disposedNames.includes('ceiling_lamp'), false);
});

test('createAirflowController: cool / heat / breeze modes, zero idle rAF when off or disabled, tick animation & thorough dispose()', () => {
  const scene = new Scene();
  const rooms = [
    {
      id: 'living',
      name: '客餐厅',
      polygon: [
        [0, 0],
        [5.2, 0],
        [5.2, 4.4],
        [0, 4.4]
      ],
      center: [2.6, 0, 2.2]
    },
    {
      id: 'bedroom_master',
      name: '主卧',
      polygon: [
        [5.4, 0],
        [9.0, 0],
        [9.0, 3.8],
        [5.4, 3.8]
      ],
      center: [7.2, 0, 1.9]
    }
  ];

  const bindings = {
    climates: {
      living: 'climate.demo_living_ac'
    },
    fans: {
      bedroom_master: 'fan.demo_master_fresh_air'
    }
  };

  const ctrl = createAirflowController(scene, rooms);
  assert.equal(ctrl.isActive(), false);

  // 1. Even if AC state is 'cool', enabled === false MUST keep isActive() === false (0 idle rAF!)
  ctrl.sync(
    {
      'climate.demo_living_ac': { state: 'cool', attributes: { temperature: 24 } }
    },
    bindings,
    false
  );
  assert.equal(ctrl.isActive(), false);
  assert.equal(ctrl.tick(100), false);

  // 2. Enable with living AC in 'cool' -> active, cool-blue gentle arc
  ctrl.sync(
    {
      'climate.demo_living_ac': { state: 'cool', attributes: { temperature: 24 } },
      'fan.demo_master_fresh_air': { state: 'off', attributes: {} }
    },
    bindings,
    true
  );
  assert.equal(ctrl.isActive(), true);
  assert.deepEqual(ctrl.getStats().activeRooms, ['living']);

  const livingRibbonMesh = ctrl.root.children[0].children[0];
  const tailIdx = (livingRibbonMesh.geometry.attributes.position.count - 1) * 3;
  const coolTailYAt0 = livingRibbonMesh.geometry.attributes.position.array[tailIdx + 1];
  const coolColorB = livingRibbonMesh.geometry.attributes.color.array[6 + 2];
  const coolColorR = livingRibbonMesh.geometry.attributes.color.array[6];
  assert.ok(coolColorB > coolColorR, 'Cooling mode ribbon must have cool blue tint (B > R)');

  // Tick advances wave animation smoothly
  const sampleBeforeTick = livingRibbonMesh.geometry.attributes.position.array[19];
  assert.equal(ctrl.tick(450), true);
  const sampleAfterTick = livingRibbonMesh.geometry.attributes.position.array[19];
  assert.notEqual(sampleAfterTick, sampleBeforeTick);

  // 3. Switch living AC to 'heat' + master fan to 'on' -> both active, heat pushes further downward & warm orange tint (R > B)
  ctrl.sync(
    {
      'climate.demo_living_ac': { state: 'heat', attributes: { temperature: 27 } },
      'fan.demo_master_fresh_air': { state: 'on', attributes: { percentage: 60 } }
    },
    bindings,
    true
  );
  assert.equal(ctrl.isActive(), true);
  assert.equal(ctrl.getStats().activeRooms.length, 2);
  const heatTailY = livingRibbonMesh.geometry.attributes.position.array[tailIdx + 1];
  const heatColorR = livingRibbonMesh.geometry.attributes.color.array[6];
  const heatColorB = livingRibbonMesh.geometry.attributes.color.array[6 + 2];
  assert.ok(heatColorR > heatColorB, 'Heating mode ribbon must have warm orange tint (R > B)');
  assert.ok(heatTailY < coolTailYAt0 - 0.2, 'Heating mode ribbon must angle deeper downward than cooling arc');

  // 4. Turn all units 'off' while enabled === true -> strictly returns isActive() === false!
  ctrl.sync(
    {
      'climate.demo_living_ac': { state: 'off', attributes: {} },
      'fan.demo_master_fresh_air': { state: 'off', attributes: {} }
    },
    bindings,
    true
  );
  assert.equal(ctrl.isActive(), false);
  assert.equal(ctrl.tick(900), false);

  // 5. Re-enable and verify dispose() calls .dispose() on EVERY ribbon BufferGeometry and Material
  ctrl.sync(
    {
      'climate.demo_living_ac': { state: 'dry', attributes: {} },
      'fan.demo_master_fresh_air': { state: 'on', attributes: {} }
    },
    bindings,
    true
  );
  assert.equal(ctrl.isActive(), true);

  let disposedGeoms = 0;
  let disposedMats = 0;
  const seenMats = new Set();
  ctrl.root.traverse((obj) => {
    if (obj.isMesh) {
      const g = obj.geometry;
      const origG = g.dispose.bind(g);
      g.dispose = () => {
        disposedGeoms++;
        origG();
      };
      if (!seenMats.has(obj.material)) {
        seenMats.add(obj.material);
        const origM = obj.material.dispose.bind(obj.material);
        obj.material.dispose = () => {
          disposedMats++;
          origM();
        };
      }
    }
  });
  const expectedGeomCount = ctrl.getStats().geometryCount;
  const expectedMatCount = ctrl.getStats().materialCount;
  assert.ok(expectedGeomCount >= 6);
  assert.ok(expectedMatCount >= 2);

  ctrl.dispose();
  assert.equal(ctrl.isActive(), false);
  assert.equal(disposedGeoms, expectedGeomCount, 'dispose() must release every ribbon BufferGeometry');
  assert.equal(disposedMats, expectedMatCount, 'dispose() must release every ribbon Material');
  assert.equal(scene.getObjectByName('AirflowRibbons'), undefined);
});

test('field-baker: bakeFieldDataTexture reuses cachedUint8Array identically with zero scene re-rasterization', () => {
  const root = new Group();
  const wallsGroup = new Group();
  wallsGroup.name = 'BuildingWalls';
  const wallMesh = new Mesh(
    new BoxGeometry(0.4, 2.8, 4.0),
    new MeshStandardMaterial({ color: 0xeee8dc })
  );
  wallMesh.material.userData = { ohKind: 'wall' };
  wallMesh.position.set(2.0, 1.4, 2.0);
  wallsGroup.add(wallMesh);

  const furnGroup = new Group();
  furnGroup.name = 'BuildingFurniture';
  const tableMesh = new Mesh(
    new BoxGeometry(1.2, 0.78, 0.8),
    new MeshStandardMaterial({ color: 0x9b7c5a })
  );
  tableMesh.material.userData = { ohKind: 'oak' };
  tableMesh.position.set(3.5, 0.39, 2.0);
  furnGroup.add(tableMesh);

  root.add(wallsGroup, furnGroup);

  const metadata = {
    schemaVersion: '2.0',
    bounds: { min: [0, 0, 0], max: [6, 2.8, 4] },
    maxHeight: 2.8,
    rooms: [
      {
        id: 'living',
        name: '客厅',
        polygon: [
          [0, 0],
          [6, 0],
          [6, 4],
          [0, 4]
        ]
      }
    ]
  };

  const baked1 = bakeFieldDataTexture(root, metadata, 128);
  assert.equal(baked1.cached, false);
  assert.equal(baked1.resolution, 128);
  assert.ok(baked1.data instanceof Uint8Array);
  assert.equal(baked1.data.length, 128 * 128 * 4);

  const wallH1 = sampleBakedHeightAt(baked1, 2.0, 2.0);
  const tableH1 = sampleBakedHeightAt(baked1, 3.5, 2.0);
  const floorH1 = sampleBakedHeightAt(baked1, 5.2, 3.2);
  assert.ok(wallH1 > 2.6, `Expected baked wall height > 2.6m, got ${wallH1}`);
  assert.ok(tableH1 > 0.65 && tableH1 < 0.95, `Expected baked table height ~0.78m, got ${tableH1}`);
  assert.equal(floorH1, 0);

  // Pass cachedUint8Array with an EMPTY root (proving zero mesh traversal happens on cache hit!)
  const emptyRoot = new Group();
  const baked2 = bakeFieldDataTexture(emptyRoot, metadata, 128, baked1.data);
  assert.equal(baked2.cached, true);
  assert.equal(sampleBakedHeightAt(baked2, 2.0, 2.0), wallH1);
  assert.equal(sampleBakedHeightAt(baked2, 3.5, 2.0), tableH1);
  assert.equal(sampleBakedHeightAt(baked2, 5.2, 3.2), floorH1);
  assert.equal(Buffer.compare(Buffer.from(baked1.data), Buffer.from(baked2.texture.image.data)), 0);

  // Also verify options-object signature { resolution, cachedUint8Array }
  const baked3 = bakeFieldDataTexture(emptyRoot, metadata, {
    resolution: 128,
    cachedUint8Array: baked1.data
  });
  assert.equal(baked3.cached, true);
  assert.equal(sampleBakedHeightAt(baked3, 2.0, 2.0), wallH1);
});

test('viewer v2.0: direct modelBytes + IDB field reuse, abort before WebGL allocation, mobile slimming, sync 390px JPEG onSnap, debug() metrics, context-loss 2x rebuild cap & 1x1 safe destroy', async () => {
  const compiled = compileFloorplan({ inputPath: sunnyTemplate, writeFiles: false });
  assert.equal(compiled.report.ok, true);
  const glbBytes = new Uint8Array(compiled.glbBuffer);

  function createMockDomEnv() {
    const makeCanvas = () => {
      const listeners = new Map();
      return {
        width: 390,
        height: 280,
        style: {},
        tabIndex: 0,
        removed: false,
        setAttribute() {},
        addEventListener(type, fn, opts) {
          const list = listeners.get(type) || [];
          list.push(fn);
          listeners.set(type, list);
          opts?.signal?.addEventListener?.('abort', () => {
            const cur = listeners.get(type) || [];
            listeners.set(
              type,
              cur.filter((item) => item !== fn)
            );
          });
        },
        dispatchEvent(type, payload = {}) {
          for (const fn of [...(listeners.get(type) || [])]) {
            fn({ preventDefault() {}, ...payload });
          }
        },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 280 }),
        getContext(kind) {
          if (kind === '2d') {
            return {
              fillStyle: '',
              fillRect() {},
              drawImage() {}
            };
          }
          return null;
        },
        toDataURL(mime) {
          return `data:${mime};base64,FAKE390JPEG`;
        },
        remove() {
          this.removed = true;
        }
      };
    };

    const host = {
      clientWidth: 390,
      clientHeight: 280,
      children: [],
      replaceChildren(...nodes) {
        this.children = nodes;
      }
    };

    return { host, makeCanvas };
  }

  // 1. Abort mid-parse MUST allocate ZERO WebGLRenderer instances!
  let abortedRendererCount = 0;
  const abortCtrl = new AbortController();
  const { host: abortHost } = createMockDomEnv();

  const abortPromise = createFloorplanViewer({
    host: abortHost,
    modelBytes: glbBytes,
    mobile: true,
    signal: abortCtrl.signal,
    rendererFactory: () => {
      abortedRendererCount++;
      throw new Error('Should never create WebGLRenderer after abort');
    }
  });
  abortCtrl.abort();
  await assert.rejects(abortPromise, (err) => err?.name === 'AbortError');
  assert.equal(abortedRendererCount, 0, 'Aborted viewer load must create 0 WebGL contexts');

  // 2. Full mobile viewer boot with modelBytes (Uint8Array), cacheKey, idbCache, onSnap & context-loss self-healing
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevResizeObs = globalThis.ResizeObserver;
  const memIdb = createMemoryIdbFactory();
  const sharedCache = createIdbCache('viewer_v2_test_db', { indexedDB: memIdb });
  const createdRenderers = [];
  const snapHistory = [];
  const contextEvents = [];
  const createdSnapCanvases = [];
  let latestResizeCallback = null;

  try {
    globalThis.ResizeObserver = class MockResizeObserver {
      constructor(cb) {
        latestResizeCallback = cb;
      }
      observe() {}
      disconnect() {}
    };
    const docListeners = new Map();
    const { host, makeCanvas } = createMockDomEnv();
    globalThis.window = { innerWidth: 390, devicePixelRatio: 3.0 };
    globalThis.document = {
      visibilityState: 'visible',
      createElement(tag) {
        if (tag === 'canvas') {
          const c = makeCanvas();
          createdSnapCanvases.push(c);
          return c;
        }
        return {};
      },
      addEventListener(type, fn) {
        const list = docListeners.get(type) || [];
        list.push(fn);
        docListeners.set(type, list);
      },
      removeEventListener(type, fn) {
        const list = docListeners.get(type) || [];
        docListeners.set(
          type,
          list.filter((f) => f !== fn)
        );
      },
      dispatchVisibility() {
        for (const fn of [...(docListeners.get('visibilitychange') || [])]) fn();
      }
    };

    const makeMockRenderer = (glOpts) => {
      const domElement = makeCanvas();
      let dpr = 1;
      let inRenderStack = false;
      let forceContextLossCalled = false;
      let disposed = false;
      let lastRenderedScene = null;

      const r = {
        glOpts,
        domElement,
        outputColorSpace: null,
        toneMapping: null,
        toneMappingExposure: 1,
        shadowMap: { enabled: false },
        info: {
          render: { calls: 7, triangles: 2460 },
          memory: { geometries: 9, textures: 3 },
          programs: [{ id: 1 }, { id: 2 }]
        },
        renderLists: {
          disposed: false,
          dispose() {
            this.disposed = true;
          }
        },
        setClearColor() {},
        setPixelRatio(v) {
          dpr = v;
        },
        getPixelRatio() {
          return dpr;
        },
        setSize(w, h) {
          domElement.width = Math.round(w * dpr);
          domElement.height = Math.round(h * dpr);
        },
        render(scn) {
          inRenderStack = true;
          lastRenderedScene = scn;
          // Allow synchronous onSnap inspection on domElement
          domElement._renderedInCurrentStack = true;
          queueMicrotask(() => {
            inRenderStack = false;
            domElement._renderedInCurrentStack = false;
          });
        },
        isInRenderStack: () => inRenderStack,
        getLastScene: () => lastRenderedScene,
        forceContextLoss() {
          forceContextLossCalled = true;
        },
        wasForceContextLossCalled: () => forceContextLossCalled,
        dispose() {
          disposed = true;
        },
        isDisposed: () => disposed
      };
      createdRenderers.push(r);
      return r;
    };

    const viewer = await createFloorplanViewer({
      host,
      modelBytes: glbBytes,
      cacheKey: 'sunny_3br_hash',
      idbCache: sharedCache,
      snapshotCache: true,
      bindings: {
        lights: { light_living_main: 'light.demo_living_ceiling' },
        climates: { living: 'climate.demo_living_ac' }
      },
      initialStates: {
        'light.demo_living_ceiling': { state: 'on', attributes: { brightness: 220 } },
        'climate.demo_living_ac': { state: 'cool', attributes: { temperature: 24 } }
      },
      acAirflow: false,
      rendererFactory: makeMockRenderer,
      onSnap: (dataUrl) => {
        const activeRenderer = createdRenderers[createdRenderers.length - 1];
        snapHistory.push({
          dataUrl,
          capturedSynchronouslyInRender: Boolean(activeRenderer.domElement._renderedInCurrentStack)
        });
      },
      onContextLost: (evt) => {
        contextEvents.push(evt);
      },
      _snapDebounceMs: 25,
      _contextRebuildGraceMs: 15
    });

    // Verify mobile auto-slimming options (viewport 390 <= 849)
    assert.equal(createdRenderers.length, 1);
    const firstRenderer = createdRenderers[0];
    assert.equal(firstRenderer.glOpts.antialias, false, 'Mobile must disable MSAA');
    assert.equal(firstRenderer.glOpts.stencil, false, 'Mobile must disable stencil buffer');
    assert.equal(
      firstRenderer.glOpts.preserveDrawingBuffer,
      false,
      'Must NOT enable preserveDrawingBuffer: true'
    );

    const dbg = viewer.debug();
    assert.equal(dbg.mobile, true);
    assert.ok(dbg.view.dpr <= 1.25, `Mobile DPR must be capped <= 1.25, got ${dbg.view.dpr}`);
    assert.equal(dbg.fieldResolution, 128, 'Mobile heightfield must default to 128x128');
    assert.equal(dbg.fieldCached, false, 'First load bakes and populates IDB cache');
    assert.equal(dbg.drawCalls, 7);
    assert.equal(dbg.triangles, 2460);
    assert.equal(dbg.gpuGeometries, 9);
    assert.equal(dbg.gpuTextures, 3);
    assert.equal(dbg.gpuPrograms, 2);
    assert.ok(dbg.merged.before > dbg.merged.after, 'Static batching must reduce mesh count before first render');
    assert.equal(dbg.airflowActive, false);
    assert.equal(dbg.rafPending, false, 'Idle viewer must hold strictly 0 pending rAF');

    // Verify hardware SpotLight count in scene is capped <= 4 on mobile (Sunny 3BR has 8 non-strip lights!)
    let hardwareSpotsInScene = 0;
    firstRenderer.getLastScene().traverse((obj) => {
      if (obj instanceof SpotLight) hardwareSpotsInScene++;
    });
    assert.ok(
      hardwareSpotsInScene <= 4,
      `Mobile hardware SpotLights must be capped <= 4, got ${hardwareSpotsInScene}`
    );
    assert.ok(dbg.lights.length >= 8, 'All room lights remain controllable via pool lighting');

    // Verify 390px JPEG snapshot was captured synchronously inside renderFrame without preserveDrawingBuffer!
    assert.equal(snapHistory.length, 1);
    assert.equal(snapHistory[0].capturedSynchronouslyInRender, true);
    assert.ok(snapHistory[0].dataUrl.startsWith('data:image/jpeg'));
    assert.equal(createdSnapCanvases[0].width, 390);

    // Toggle AC airflow ON -> airflowActive === true; turn AC OFF -> airflowActive === false
    viewer.setAcAirflow(true);
    assert.equal(viewer.debug().airflowActive, true);
    viewer.updateStates({
      'light.demo_living_ceiling': { state: 'off', attributes: { brightness: 0 } },
      'climate.demo_living_ac': { state: 'off', attributes: {} }
    });
    assert.equal(viewer.debug().airflowActive, false);

    // Wait for debounced state-change snapshot -> must fire synchronously inside render stack too!
    await new Promise((r) => setTimeout(r, 45));
    assert.ok(snapHistory.length >= 2, 'Major state change must trigger debounced follow-up snapshot');
    assert.equal(snapHistory[snapHistory.length - 1].capturedSynchronouslyInRender, true);

    // Verify ResizeObserver 180ms debounce coalesces rapid host resizes
    assert.equal(typeof latestResizeCallback, 'function');
    host.clientWidth = 360;
    host.clientHeight = 250;
    latestResizeCallback();
    host.clientWidth = 412;
    host.clientHeight = 300;
    latestResizeCallback();
    // Immediately after ResizeObserver fire (< 180ms), view dimensions have not updated yet
    assert.equal(viewer.debug().view.width, 390);
    await new Promise((r) => setTimeout(r, 210));
    assert.equal(viewer.debug().view.width, 412);
    assert.equal(viewer.debug().view.height, 300);

    // Verify visibility-gated context-loss self-healing (capped at max 2 rebuilds!)
    globalThis.document.visibilityState = 'hidden';
    viewer.canvas.dispatchEvent('webglcontextlost');
    assert.equal(viewer.debug().contextLost, true);
    assert.equal(contextEvents[0].lost, true);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(createdRenderers.length, 1, 'Must NOT rebuild WebGL while page is hidden');

    // Restore page visibility -> rebuild #1 triggers automatically
    globalThis.document.visibilityState = 'visible';
    globalThis.document.dispatchVisibility();
    await new Promise((r) => setTimeout(r, 35));
    assert.equal(createdRenderers.length, 2, 'Should rebuild #1 once page becomes visible');
    assert.equal(viewer.debug().contextLost, false);
    assert.equal(viewer.debug().contextRebuilds, 1);

    // Trigger loss #2 -> rebuild #2 succeeds
    viewer.canvas.dispatchEvent('webglcontextlost');
    await new Promise((r) => setTimeout(r, 35));
    assert.equal(createdRenderers.length, 3);
    assert.equal(viewer.debug().contextRebuilds, 2);

    // Trigger loss #3 -> strictly capped at 2 rebuilds (no infinite crash loop!)
    viewer.canvas.dispatchEvent('webglcontextlost');
    await new Promise((r) => setTimeout(r, 35));
    assert.equal(createdRenderers.length, 3, 'Context rebuilds must stop after 2 attempts');

    // Verify destroy() shrinks canvas to 1x1, removes it, disposes renderLists & renderer, and NEVER calls forceContextLoss()
    const finalCanvas = viewer.canvas;
    const finalRenderer = createdRenderers[createdRenderers.length - 1];
    viewer.destroy();
    assert.equal(finalCanvas.width, 1);
    assert.equal(finalCanvas.height, 1);
    assert.equal(finalCanvas.removed, true);
    assert.equal(finalRenderer.renderLists.disposed, true);
    assert.equal(finalRenderer.isDisposed(), true);
    assert.equal(
      createdRenderers.some((r) => r.wasForceContextLossCalled()),
      false,
      'Must NEVER call synchronous forceContextLoss()'
    );

    // 3. Second viewer open with same cacheKey reuses 128x128 baked heightfield Uint8Array from IDB!
    const { host: host2 } = createMockDomEnv();
    const viewer2 = await createFloorplanViewer({
      host: host2,
      modelBytes: glbBytes,
      cacheKey: 'sunny_3br_hash',
      idbCache: sharedCache,
      mobile: true,
      rendererFactory: makeMockRenderer
    });
    assert.equal(viewer2.debug().fieldCached, true, 'Second load must hydrate baked heightfield from IDB');
    viewer2.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.ResizeObserver = prevResizeObs;
  }
});
