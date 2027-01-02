/**
 * 2-Pass safe runtime static mesh batching for ha-3d-floorplan v2.0.
 *
 * Runs BEFORE the first `renderer.render()` to avoid double VRAM upload peaks:
 *   - Strictly preserves dynamic / cutaway / interactive / transparent / emissive objects:
 *       * exterior walls & smart cutaway (`userData.role === 'exterior_wall'`, `BuildingWalls`,
 *         `facade`, `facadeCutaway`, `exterior`, `curtain`, `airflow`, `lamp`, `light`, `strip`, `cove`, `noBatch`)
 *       * `SkinnedMesh`, `InstancedMesh`, hidden meshes (`visible === false`), `renderOrder !== 0`,
 *         multi-material arrays, transparent materials (`transparent || opacity < 1`), emissive meshes
 *   - Negative-scale mirrored meshes (`relMatrix.determinant() < 0`):
 *       * Indexed geometries flip triangle winding `(i0, i2, i1)` so front-face normals never turn black
 *       * Non-indexed negative-scale geometries are skipped safely
 *   - Pass A: merges meshes sharing `material.uuid` + vertex attribute layout + index state + shadow flags
 *             into `root` local space (`invRoot * mesh.matrixWorld`), `matrixAutoUpdate = false`.
 *   - Pass B: merges untextured opaque `MeshStandardMaterial` meshes grouped by
 *             `roughness / metalness / side / shaderKey`, baking `mat.color` into `vertexColors`
 *             while preserving `onBeforeCompile` and `customProgramCacheKey`.
 *   - Immediately disposes temporary cloned geometries and unreferenced original `BufferGeometry` instances.
 */
import { Matrix4, Mesh, Float32BufferAttribute, Color } from 'three';
import {
  mergeGeometries,
  deinterleaveGeometry
} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { resolveMicroMaterialProfile } from './shader.js';

const EXCLUDED_EXACT_GROUPS = new Set([
  'BuildingWalls',
  'BuildingLuminaires',
  'BuildingGlazing',
  'BuildingWindows',
  'CurtainPreviews',
  'AirflowRibbons'
]);

const EXCLUDED_SUBSTRING_RE =
  /buildingwalls|facade|facadecutaway|exterior|curtain|airflow|lamp|strip|cove|luminaire|nobatch/i;

const COLOR_TINT_ADJACENT_WORDS = new Set([
  'wood',
  'oak',
  'walnut',
  'linen',
  'fabric',
  'cotton',
  'grey',
  'gray',
  'beige',
  'stone',
  'tile',
  'marble',
  'plank'
]);

let customHookSeq = 1;
const customHookIds = new WeakMap();

function getHookId(fn) {
  if (typeof fn !== 'function') return 'none';
  let id = customHookIds.get(fn);
  if (!id) {
    id = `fn_${customHookSeq++}`;
    customHookIds.set(fn, id);
  }
  return id;
}

function hasStandaloneLightKeyword(rawName) {
  if (!rawName) return false;
  const tokens = String(rawName)
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .replace(/([a-zA-Z])(\d)/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === 'light' || tok === 'lights' || tok === 'lighting') {
      const prev = i > 0 ? tokens[i - 1] : '';
      const next = i + 1 < tokens.length ? tokens[i + 1] : '';
      if (!COLOR_TINT_ADJACENT_WORDS.has(prev) && !COLOR_TINT_ADJACENT_WORDS.has(next)) {
        return true;
      }
    }
  }
  return false;
}

function isExcludedByHierarchy(mesh, root) {
  let cur = mesh;
  while (cur) {
    if (cur.visible === false) return true;

    const ud = cur.userData;
    if (ud) {
      if (ud.noBatch === true || ud.dynamic === true || ud.facadeCutaway === true) {
        return true;
      }
      if (typeof ud.role === 'string') {
        const role = ud.role.toLowerCase();
        if (
          role === 'exterior_wall' ||
          role.includes('exterior') ||
          role.includes('facade') ||
          role.includes('curtain') ||
          role.includes('airflow') ||
          role.includes('light') ||
          role.includes('lamp') ||
          role.includes('strip') ||
          role.includes('cove')
        ) {
          return true;
        }
      }
    }

    const nm = String(cur.name || '');
    if (nm) {
      if (EXCLUDED_EXACT_GROUPS.has(nm)) return true;
      if (EXCLUDED_SUBSTRING_RE.test(nm)) return true;
      if (hasStandaloneLightKeyword(nm)) return true;
    }

    if (cur === root) break;
    cur = cur.parent;
  }
  return false;
}

function isEmissiveMaterial(mat) {
  const intensity = mat.emissiveIntensity;
  const hasEmissiveColor = Boolean(
    mat.emissive && (mat.emissive.r > 1e-5 || mat.emissive.g > 1e-5 || mat.emissive.b > 1e-5)
  );
  if ((intensity ?? 0) > 0 && (hasEmissiveColor || Boolean(mat.emissiveMap))) {
    return true;
  }
  // Catch synthetic materials that set a custom emissiveIntensity > 0 (different from Three's default 1)
  if (typeof intensity === 'number' && intensity > 0 && intensity !== 1) {
    return true;
  }
  return false;
}

function isBatchCandidateMesh(mesh, root) {
  if (!mesh || !mesh.isMesh || mesh.isSkinnedMesh || mesh.isInstancedMesh || mesh.isBatchedMesh) {
    return false;
  }
  if (mesh.userData?.__ha3dBatchedPassB) return false;
  if ((mesh.renderOrder ?? 0) !== 0) return false;
  if (isExcludedByHierarchy(mesh, root)) return false;

  const geom = mesh.geometry;
  if (!geom || !geom.isBufferGeometry) return false;
  const pos = geom.attributes?.position;
  if (!pos || pos.count <= 0) return false;
  if (geom.morphAttributes && Object.keys(geom.morphAttributes).length > 0) return false;
  if (Array.isArray(mesh.material) || !mesh.material) return false;

  const mat = mesh.material;
  if (mat.transparent === true) return false;
  if (Number.isFinite(mat.opacity) && mat.opacity < 1) return false;
  if ((mat.alphaTest ?? 0) > 0) return false;
  if (isEmissiveMaterial(mat)) return false;

  const matName = String(mat.name || '');
  if (/luminaire|diffuser|glass|glazing|emissive/i.test(matName)) return false;
  if (hasStandaloneLightKeyword(matName)) return false;

  return true;
}

function isUntexturedOpaqueStandardMaterial(mat) {
  if (!mat || !mat.isMeshStandardMaterial) return false;
  if (mat.isMeshPhysicalMaterial && ((mat.transmission ?? 0) > 0 || (mat.clearcoat ?? 0) > 0)) {
    return false;
  }
  return !(
    mat.map ||
    mat.normalMap ||
    mat.roughnessMap ||
    mat.metalnessMap ||
    mat.aoMap ||
    mat.alphaMap ||
    mat.bumpMap ||
    mat.emissiveMap ||
    mat.lightMap ||
    mat.displacementMap
  );
}

function buildAttributeSignature(geom, ignoreColor = false) {
  const keys = Object.keys(geom.attributes || {})
    .filter((k) => !(ignoreColor && k === 'color'))
    .sort();
  return keys
    .map((k) => {
      const attr = geom.attributes[k];
      const arrType = attr.isInterleavedBufferAttribute
        ? attr.data?.array?.constructor?.name || 'TypedArray'
        : attr.array?.constructor?.name || 'TypedArray';
      return `${k}:${attr.itemSize}:${attr.normalized ? 1 : 0}:${arrType}`;
    })
    .join(',');
}

function resolveMaterialShaderKey(mat) {
  const customKey =
    typeof mat.customProgramCacheKey === 'function' ? String(mat.customProgramCacheKey()) : '';
  const hookKey = customKey ? '' : getHookId(mat.onBeforeCompile);
  const micro = resolveMicroMaterialProfile(mat);
  return `${customKey}|${hookKey}|m:${micro.channel}:${micro.strength}:${micro.scale}`;
}

function prepareTransformedClone(mesh, relMatrix, det, bakeColor = null) {
  const clone = mesh.geometry.clone();

  let hasInterleaved = false;
  for (const attr of Object.values(clone.attributes)) {
    if (attr?.isInterleavedBufferAttribute) {
      hasInterleaved = true;
      break;
    }
  }
  if (hasInterleaved) {
    deinterleaveGeometry(clone);
  }

  // Flip triangle winding (i0, i2, i1) for negative-scale mirrored meshes so normals & front faces agree
  if (det < 0 && clone.index) {
    const arr = clone.index.array;
    for (let i = 0; i + 2 < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    clone.index.needsUpdate = true;
  }

  clone.applyMatrix4(relMatrix);
  clone.groups = [];

  if (bakeColor) {
    const count = clone.attributes.position.count;
    const existingColor = mesh.material?.vertexColors ? clone.attributes.color : null;
    const rgb = new Float32Array(count * 3);
    const cr = bakeColor.r;
    const cg = bakeColor.g;
    const cb = bakeColor.b;

    if (existingColor && existingColor.count === count) {
      for (let i = 0; i < count; i++) {
        rgb[i * 3] = existingColor.getX(i) * cr;
        rgb[i * 3 + 1] = existingColor.getY(i) * cg;
        rgb[i * 3 + 2] = existingColor.getZ(i) * cb;
      }
    } else {
      for (let i = 0; i < count; i++) {
        rgb[i * 3] = cr;
        rgb[i * 3 + 1] = cg;
        rgb[i * 3 + 2] = cb;
      }
    }
    clone.setAttribute('color', new Float32BufferAttribute(rgb, 3));
  }

  return clone;
}

function collectLiveGeometriesAndCountMeshes(root) {
  const liveGeoms = new Set();
  let meshCount = 0;
  root.traverse((obj) => {
    if (obj.isMesh) {
      meshCount++;
      if (obj.geometry) liveGeoms.add(obj.geometry);
    }
  });
  return { liveGeoms, meshCount };
}

function disposeUnreferencedGeometries(root, candidateGeoms) {
  if (!candidateGeoms.size) return;
  const { liveGeoms } = collectLiveGeometriesAndCountMeshes(root);
  for (const g of candidateGeoms) {
    if (g && !liveGeoms.has(g)) {
      g.dispose?.();
    }
  }
}

/**
 * Perform 2-Pass static mesh merging under `root`.
 * @param {import('three').Object3D} root
 * @param {{ passA?: boolean, passB?: boolean }} [opts]
 * @returns {{ before: number, after: number, mergedGroups: number, vcGroups: number, removed: number }}
 */
export function mergeStaticMeshes(root, opts = {}) {
  if (!root || typeof root.traverse !== 'function') {
    return { before: 0, after: 0, mergedGroups: 0, vcGroups: 0, removed: 0 };
  }

  const runPassA = opts.passA !== false;
  const runPassB = opts.passB !== false;

  root.updateMatrixWorld(true);
  const invRoot = new Matrix4().copy(root.matrixWorld).invert();

  const initial = collectLiveGeometriesAndCountMeshes(root);
  const before = initial.meshCount;
  if (before < 2) {
    return { before, after: before, mergedGroups: 0, vcGroups: 0, removed: 0 };
  }

  let mergedGroups = 0;
  let vcGroups = 0;

  // --- Pass A: Same material.uuid + attribute signature + index presence + shadow flags ---
  if (runPassA) {
    const bucketsA = new Map();
    root.traverse((obj) => {
      if (!isBatchCandidateMesh(obj, root)) return;
      const relMatrix = new Matrix4().multiplyMatrices(invRoot, obj.matrixWorld);
      const det = relMatrix.determinant();
      if (!Number.isFinite(det) || Math.abs(det) < 1e-10) return;
      if (det < 0 && !obj.geometry.index) return; // Skip non-indexed negative-scale mesh

      const key = [
        obj.material.uuid,
        obj.geometry.index ? 'idx1' : 'idx0',
        obj.castShadow ? 'cs1' : 'cs0',
        obj.receiveShadow ? 'rs1' : 'rs0',
        buildAttributeSignature(obj.geometry, false)
      ].join('|');

      let list = bucketsA.get(key);
      if (!list) {
        list = [];
        bucketsA.set(key, list);
      }
      list.push({ mesh: obj, relMatrix, det });
    });

    const disposalsA = new Set();

    for (const items of bucketsA.values()) {
      if (items.length < 2) continue;
      const tempClones = [];
      try {
        for (const item of items) {
          tempClones.push(prepareTransformedClone(item.mesh, item.relMatrix, item.det, null));
        }
        const mergedGeom = mergeGeometries(tempClones, false);
        if (!mergedGeom) continue;

        const firstMesh = items[0].mesh;
        const batched = new Mesh(mergedGeom, firstMesh.material);
        batched.name = `StaticBatchA_${mergedGroups}`;
        batched.castShadow = Boolean(firstMesh.castShadow);
        batched.receiveShadow = Boolean(firstMesh.receiveShadow);
        batched.matrixAutoUpdate = false;
        batched.updateMatrix();

        root.add(batched);
        for (const item of items) {
          if (item.mesh.geometry) disposalsA.add(item.mesh.geometry);
          item.mesh.parent?.remove(item.mesh);
        }
        mergedGroups++;
      } catch {
        // Leave original meshes intact on single-bucket failure
      } finally {
        for (const c of tempClones) {
          c?.dispose?.();
        }
      }
    }

    disposeUnreferencedGeometries(root, disposalsA);
  }

  // --- Pass B: Untextured opaque MeshStandardMaterial -> bake mat.color into vertexColors ---
  if (runPassB) {
    root.updateMatrixWorld(true);
    invRoot.copy(root.matrixWorld).invert();

    const bucketsB = new Map();
    root.traverse((obj) => {
      if (!isBatchCandidateMesh(obj, root)) return;
      const mat = obj.material;
      if (!isUntexturedOpaqueStandardMaterial(mat)) return;

      const relMatrix = new Matrix4().multiplyMatrices(invRoot, obj.matrixWorld);
      const det = relMatrix.determinant();
      if (!Number.isFinite(det) || Math.abs(det) < 1e-10) return;
      if (det < 0 && !obj.geometry.index) return;

      const key = [
        `r:${Number(mat.roughness ?? 1).toFixed(4)}`,
        `m:${Number(mat.metalness ?? 0).toFixed(4)}`,
        `s:${mat.side ?? 0}`,
        `fl:${mat.flatShading ? 1 : 0}`,
        `tm:${mat.toneMapped !== false ? 1 : 0}`,
        `sk:${resolveMaterialShaderKey(mat)}`,
        obj.geometry.index ? 'idx1' : 'idx0',
        obj.castShadow ? 'cs1' : 'cs0',
        obj.receiveShadow ? 'rs1' : 'rs0',
        buildAttributeSignature(obj.geometry, true)
      ].join('|');

      let list = bucketsB.get(key);
      if (!list) {
        list = [];
        bucketsB.set(key, list);
      }
      list.push({ mesh: obj, relMatrix, det });
    });

    const disposalsB = new Set();
    const fallbackWhite = new Color(1, 1, 1);

    for (const items of bucketsB.values()) {
      if (items.length < 2) continue;
      const tempClones = [];
      try {
        for (const item of items) {
          const tint = item.mesh.material?.color || fallbackWhite;
          tempClones.push(prepareTransformedClone(item.mesh, item.relMatrix, item.det, tint));
        }
        const mergedGeom = mergeGeometries(tempClones, false);
        if (!mergedGeom) continue;

        const firstMesh = items[0].mesh;
        const repMat = firstMesh.material;
        const vcMat = repMat.clone();
        vcMat.color.setRGB(1, 1, 1);
        vcMat.vertexColors = true;
        vcMat.userData = { ...(repMat.userData || {}), __ha3dVertexColorBatch: true };

        if (typeof repMat.onBeforeCompile === 'function') {
          vcMat.onBeforeCompile = repMat.onBeforeCompile;
        }
        if (typeof repMat.customProgramCacheKey === 'function') {
          const origKeyFn = repMat.customProgramCacheKey.bind(repMat);
          vcMat.customProgramCacheKey = () => `${origKeyFn()}:vc`;
        }
        vcMat.needsUpdate = true;

        const vcMesh = new Mesh(mergedGeom, vcMat);
        vcMesh.name = `StaticBatchVC_${vcGroups}`;
        vcMesh.userData = { __ha3dBatchedPassB: true };
        vcMesh.castShadow = Boolean(firstMesh.castShadow);
        vcMesh.receiveShadow = Boolean(firstMesh.receiveShadow);
        vcMesh.matrixAutoUpdate = false;
        vcMesh.updateMatrix();

        root.add(vcMesh);
        for (const item of items) {
          if (item.mesh.geometry) disposalsB.add(item.mesh.geometry);
          item.mesh.parent?.remove(item.mesh);
        }
        vcGroups++;
      } catch {
        // Keep original meshes on failure
      } finally {
        for (const c of tempClones) {
          c?.dispose?.();
        }
      }
    }

    disposeUnreferencedGeometries(root, disposalsB);
  }

  const finalState = collectLiveGeometriesAndCountMeshes(root);
  const after = finalState.meshCount;
  return {
    before,
    after,
    mergedGroups,
    vcGroups,
    removed: Math.max(0, before - after)
  };
}
