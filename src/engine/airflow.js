/**
 * Optional dynamic 3D AC / fresh-air airflow ribbon controller for ha-3d-floorplan v2.0.
 *
 * Visual modes (strictly shown ONLY when `enabled === true` and bound `climate` / `fan` is active):
 *   - Cooling (`cool`): cool ice-blue gentle downward arc
 *   - Heating (`heat`): warm amber-orange stronger downward push
 *   - Dehumidify / Fan / Fresh-air (`dry`, `fan_only`, `fan` on): soft cyan horizontal breeze
 *
 * Guarantees `isActive() === false` when disabled or all bound units are off (0 idle rAF!).
 */
import {
  Group,
  Mesh,
  BufferGeometry,
  Float32BufferAttribute,
  MeshBasicMaterial,
  DoubleSide,
  Color
} from 'three';

const RIBBON_SEGMENTS = 16;
const STRANDS_PER_ROOM = 3;

const MODE_PROFILES = Object.freeze({
  cool: {
    hex: 0x6ec6ff,
    dropLinear: 0.14,
    dropQuad: 0.38,
    waveAmp: 0.032,
    speed: 0.0042,
    opacity: 0.38
  },
  heat: {
    hex: 0xff9b54,
    dropLinear: 0.26,
    dropQuad: 0.68,
    waveAmp: 0.028,
    speed: 0.0048,
    opacity: 0.42
  },
  breeze: {
    hex: 0x6fe3d6,
    dropLinear: 0.07,
    dropQuad: 0.06,
    waveAmp: 0.038,
    speed: 0.0038,
    opacity: 0.34
  }
});

const INACTIVE_STATES = new Set([
  'off',
  'unavailable',
  'unknown',
  'none',
  'standby',
  'idle_off'
]);

function normalizeRoomsList(roomsMetadata) {
  if (Array.isArray(roomsMetadata)) return roomsMetadata;
  if (Array.isArray(roomsMetadata?.rooms)) return roomsMetadata.rooms;
  return [];
}

function computeRoomFlowAnchor(room) {
  const poly = Array.isArray(room?.polygon) && room.polygon.length >= 3 ? room.polygon : null;
  let cx = Number.isFinite(room?.center?.[0]) ? room.center[0] : 0;
  let cz = Number.isFinite(room?.center?.[2])
    ? room.center[2]
    : (Number.isFinite(room?.center?.[1]) ? room.center[1] : 0);

  if (!poly) {
    return {
      originX: cx,
      originY: 2.18,
      originZ: cz - 1.2,
      dirX: 0,
      dirZ: 1,
      perpX: 1,
      perpZ: 0,
      reach: 1.8
    };
  }

  if (!Array.isArray(room?.center)) {
    let sx = 0;
    let sz = 0;
    for (const pt of poly) {
      sx += pt[0];
      sz += pt[1];
    }
    cx = sx / poly.length;
    cz = sz / poly.length;
  }

  // Pick longest wall edge of the room polygon and blow inward toward room centroid
  let bestMidX = cx;
  let bestMidZ = cz;
  let bestLen = 0;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;

  for (let i = 0; i < poly.length; i++) {
    const [x0, z0] = poly[i];
    const [x1, z1] = poly[(i + 1) % poly.length];
    if (x0 < minX) minX = x0;
    if (x0 > maxX) maxX = x0;
    if (z0 < minZ) minZ = z0;
    if (z0 > maxZ) maxZ = z0;
    const edgeLen = Math.hypot(x1 - x0, z1 - z0);
    if (edgeLen > bestLen) {
      bestLen = edgeLen;
      bestMidX = (x0 + x1) * 0.5;
      bestMidZ = (z0 + z1) * 0.5;
    }
  }

  let vx = cx - bestMidX;
  let vz = cz - bestMidZ;
  const vLen = Math.hypot(vx, vz) || 1;
  vx /= vLen;
  vz /= vLen;

  const span = Math.max(1.4, Math.min(maxX - minX, maxZ - minZ));
  const reach = Math.max(1.1, Math.min(2.25, span * 0.62));

  return {
    originX: bestMidX + vx * 0.22,
    originY: 2.18,
    originZ: bestMidZ + vz * 0.22,
    dirX: vx,
    dirZ: vz,
    perpX: -vz,
    perpZ: vx,
    reach
  };
}

function parseEntrySpec(key, raw) {
  if (!raw) return null;
  if (typeof raw === 'string') {
    return { entityId: raw, fallbackId: null, roomHint: key };
  }
  if (typeof raw === 'object' && typeof raw.entity === 'string') {
    return {
      entityId: raw.entity,
      fallbackId: typeof raw.fallback === 'string' ? raw.fallback : null,
      roomHint: raw.roomId || raw.room || key
    };
  }
  return null;
}

function classifyActiveAirflowMode(entityId, stateObj) {
  if (!stateObj || typeof stateObj !== 'object') return null;
  const rawState = String(stateObj.state ?? '').trim().toLowerCase();
  if (!rawState || INACTIVE_STATES.has(rawState)) return null;

  const domain = String(entityId || '').split('.')[0].toLowerCase();
  const attrs = stateObj.attributes || {};
  const action = String(attrs.hvac_action || '').toLowerCase();

  if (action === 'off') return null;

  if (domain === 'fan') {
    if (rawState === 'on' || rawState === 'purifying' || rawState === 'blowing') {
      if (Number.isFinite(attrs.percentage) && attrs.percentage <= 0) return null;
      return 'breeze';
    }
    return null;
  }

  if (rawState === 'cool' || action === 'cooling') return 'cool';
  if (rawState === 'heat' || action === 'heating') return 'heat';
  if (rawState === 'dry' || rawState === 'fan_only' || action === 'drying' || action === 'fan') {
    return 'breeze';
  }
  if (rawState === 'auto' || rawState === 'heat_cool') {
    if (
      Number.isFinite(attrs.temperature) &&
      Number.isFinite(attrs.current_temperature) &&
      attrs.temperature > attrs.current_temperature + 0.5
    ) {
      return 'heat';
    }
    return 'cool';
  }
  if (rawState === 'on') {
    return 'breeze';
  }
  return null;
}

function extractRoomBindings(bindings, roomsById, roomsByName) {
  const result = [];
  if (!bindings || typeof bindings !== 'object') return result;

  const candidateMaps = [];
  if (bindings.climates && typeof bindings.climates === 'object') {
    candidateMaps.push(bindings.climates);
  }
  if (bindings.fans && typeof bindings.fans === 'object') {
    candidateMaps.push(bindings.fans);
  }

  // Also support flat `{ living: 'climate.demo_living_ac' }` map directly
  if (candidateMaps.length === 0) {
    candidateMaps.push(bindings);
  }

  const resolveRoom = (hint) => {
    if (!hint) return null;
    const key = String(hint);
    if (roomsById.has(key)) return roomsById.get(key);
    if (roomsByName.has(key)) return roomsByName.get(key);
    for (const [id, rm] of roomsById.entries()) {
      if (key.includes(id) || id.includes(key)) return rm;
    }
    return null;
  };

  for (const mapObj of candidateMaps) {
    for (const [k, rawVal] of Object.entries(mapObj)) {
      const parsed = parseEntrySpec(k, rawVal);
      if (!parsed || !parsed.entityId) continue;
      const domain = parsed.entityId.split('.')[0].toLowerCase();
      if (domain !== 'climate' && domain !== 'fan') continue;
      const room = resolveRoom(parsed.roomHint);
      if (room) {
        result.push({
          room,
          entityId: parsed.entityId,
          fallbackId: parsed.fallbackId
        });
      }
    }
  }

  return result;
}

function createStrandMesh(material, geometriesSet) {
  const vertCount = (RIBBON_SEGMENTS + 1) * 2;
  const positions = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);
  const indices = [];

  for (let i = 0; i < RIBBON_SEGMENTS; i++) {
    const base = i * 2;
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }

  const geom = new BufferGeometry();
  geom.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geom.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geom.setIndex(indices);
  geometriesSet.add(geom);

  const mesh = new Mesh(geom, material);
  mesh.name = 'AirflowStrand';
  mesh.renderOrder = 4;
  mesh.frustumCulled = false;
  mesh.userData = { noBatch: true, role: 'airflow' };
  return mesh;
}

function updateStrandGeometry(mesh, anchor, strandIdx, modeKey, phaseRad, baseColor) {
  const profile = MODE_PROFILES[modeKey] || MODE_PROFILES.cool;
  const geom = mesh.geometry;
  const posAttr = geom.attributes.position;
  const colAttr = geom.attributes.color;
  const posArr = posAttr.array;
  const colArr = colAttr.array;

  const lateralOffset = (strandIdx - (STRANDS_PER_ROOM - 1) * 0.5) * 0.28;
  const strandPhase = phaseRad + strandIdx * 1.15;

  for (let i = 0; i <= RIBBON_SEGMENTS; i++) {
    const u = i / RIBBON_SEGMENTS;
    const forward = u * anchor.reach;
    const wave = Math.sin(u * 7.2 - strandPhase) * profile.waveAmp * (0.25 + 0.75 * u);
    const sway = Math.cos(u * 4.6 - strandPhase * 0.8) * 0.022 * u;

    const cx =
      anchor.originX +
      anchor.dirX * forward +
      anchor.perpX * (lateralOffset * (1 + 0.32 * u) + sway);
    const cz =
      anchor.originZ +
      anchor.dirZ * forward +
      anchor.perpZ * (lateralOffset * (1 + 0.32 * u) + sway);
    const cy =
      anchor.originY -
      profile.dropLinear * u -
      profile.dropQuad * u * u +
      wave;

    // Taper width softly at nozzle and tail
    const halfWidth = 0.046 * Math.sin(Math.PI * Math.min(0.96, Math.max(0.08, u)));
    const wx = anchor.perpX * halfWidth;
    const wz = anchor.perpZ * halfWidth;

    const v0 = i * 2 * 3;
    const v1 = v0 + 3;
    posArr[v0] = cx - wx;
    posArr[v0 + 1] = cy;
    posArr[v0 + 2] = cz - wz;

    posArr[v1] = cx + wx;
    posArr[v1 + 1] = cy;
    posArr[v1 + 2] = cz + wz;

    // Traveling flow pulse brightness along the ribbon
    const envelope = Math.sin(Math.PI * u);
    const pulse = 0.68 + 0.32 * Math.sin(u * 9.0 - strandPhase * 1.35);
    const fade = Math.max(0.06, envelope * pulse);

    const r = baseColor.r * fade;
    const g = baseColor.g * fade;
    const b = baseColor.b * fade;

    colArr[v0] = r;
    colArr[v0 + 1] = g;
    colArr[v0 + 2] = b;

    colArr[v1] = r;
    colArr[v1 + 1] = g;
    colArr[v1 + 2] = b;
  }

  posAttr.needsUpdate = true;
  colAttr.needsUpdate = true;
}

/**
 * Create dynamic 3D AC / fresh-air airflow ribbon controller.
 * @param {import('three').Scene | import('three').Object3D} scene
 * @param {Array<object> | { rooms?: Array<object> }} roomsMetadata
 */
export function createAirflowController(scene, roomsMetadata = []) {
  const rooms = normalizeRoomsList(roomsMetadata);
  const roomsById = new Map();
  const roomsByName = new Map();
  const anchorsByRoomId = new Map();

  for (const r of rooms) {
    if (!r || typeof r.id !== 'string') continue;
    roomsById.set(r.id, r);
    if (typeof r.name === 'string' && r.name) {
      roomsByName.set(r.name, r);
    }
    anchorsByRoomId.set(r.id, computeRoomFlowAnchor(r));
  }

  const rootGroup = new Group();
  rootGroup.name = 'AirflowRibbons';
  rootGroup.visible = false;
  rootGroup.userData = { noBatch: true, role: 'airflow' };
  if (scene && typeof scene.add === 'function') {
    scene.add(rootGroup);
  }

  const geometries = new Set();
  const materials = new Set();
  const roomVisuals = new Map(); // roomId -> { group, strands, material, color, mode, anchor }
  let activeRoomIds = [];
  let disposed = false;
  let lastNowMs = 0;

  function ensureRoomVisual(room) {
    let entry = roomVisuals.get(room.id);
    if (entry) return entry;

    const mat = new MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: MODE_PROFILES.cool.opacity,
      depthWrite: false,
      side: DoubleSide
    });
    mat.name = `airflow_ribbon_${room.id}`;
    materials.add(mat);

    const group = new Group();
    group.name = `AirflowRoom_${room.id}`;
    group.userData = { noBatch: true, role: 'airflow', roomId: room.id };

    const strands = [];
    for (let s = 0; s < STRANDS_PER_ROOM; s++) {
      const mesh = createStrandMesh(mat, geometries);
      group.add(mesh);
      strands.push(mesh);
    }

    rootGroup.add(group);
    entry = {
      roomId: room.id,
      group,
      strands,
      material: mat,
      color: new Color(MODE_PROFILES.cool.hex),
      mode: 'cool',
      anchor: anchorsByRoomId.get(room.id) || computeRoomFlowAnchor(room)
    };
    roomVisuals.set(room.id, entry);
    return entry;
  }

  function sync(states = {}, bindings = {}, enabled = false) {
    if (disposed) return false;

    const prevSig = activeRoomIds
      .map((id) => `${id}:${roomVisuals.get(id)?.mode || ''}`)
      .join(',');

    if (enabled !== true || !states || typeof states !== 'object') {
      const wasActive = activeRoomIds.length > 0 || rootGroup.visible;
      activeRoomIds = [];
      rootGroup.visible = false;
      for (const entry of roomVisuals.values()) {
        entry.group.visible = false;
      }
      return wasActive;
    }

    const mapped = extractRoomBindings(bindings, roomsById, roomsByName);
    const nextModesByRoom = new Map();

    for (const item of mapped) {
      let st = states[item.entityId];
      let activeId = item.entityId;
      if ((!st || st.state === 'unavailable' || st.state === 'unknown') && item.fallbackId) {
        st = states[item.fallbackId];
        activeId = item.fallbackId;
      }
      const mode = classifyActiveAirflowMode(activeId, st);
      if (mode && !nextModesByRoom.has(item.room.id)) {
        nextModesByRoom.set(item.room.id, { room: item.room, mode });
      }
    }

    for (const [rId, entry] of roomVisuals.entries()) {
      if (!nextModesByRoom.has(rId)) {
        entry.group.visible = false;
      }
    }

    const nextActiveIds = [];
    for (const [rId, info] of nextModesByRoom.entries()) {
      const entry = ensureRoomVisual(info.room);
      const profile = MODE_PROFILES[info.mode] || MODE_PROFILES.cool;
      entry.mode = info.mode;
      entry.color.setHex(profile.hex);
      entry.material.opacity = profile.opacity;
      entry.group.visible = true;
      nextActiveIds.push(rId);
    }

    activeRoomIds = nextActiveIds;
    rootGroup.visible = activeRoomIds.length > 0;

    if (activeRoomIds.length > 0) {
      tick(lastNowMs || 0);
    }

    const nextSig = activeRoomIds
      .map((id) => `${id}:${roomVisuals.get(id)?.mode || ''}`)
      .join(',');
    return prevSig !== nextSig;
  }

  function tick(nowMs = performance.now()) {
    if (disposed || activeRoomIds.length === 0) return false;
    lastNowMs = Number.isFinite(nowMs) ? nowMs : 0;

    for (const rId of activeRoomIds) {
      const entry = roomVisuals.get(rId);
      if (!entry || !entry.group.visible) continue;
      const profile = MODE_PROFILES[entry.mode] || MODE_PROFILES.cool;
      const phase = lastNowMs * profile.speed;
      entry.material.opacity = profile.opacity * (0.88 + 0.12 * Math.sin(phase * 0.7));
      for (let s = 0; s < entry.strands.length; s++) {
        updateStrandGeometry(entry.strands[s], entry.anchor, s, entry.mode, phase, entry.color);
      }
    }
    return true;
  }

  function isActive() {
    return !disposed && rootGroup.visible && activeRoomIds.length > 0;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    activeRoomIds = [];
    rootGroup.visible = false;

    for (const g of geometries) {
      g?.dispose?.();
    }
    geometries.clear();

    for (const m of materials) {
      m?.dispose?.();
    }
    materials.clear();

    roomVisuals.clear();
    rootGroup.clear();
    if (rootGroup.parent) {
      rootGroup.parent.remove(rootGroup);
    } else if (scene && typeof scene.remove === 'function') {
      scene.remove(rootGroup);
    }
  }

  return {
    root: rootGroup,
    sync,
    tick,
    isActive,
    dispose,
    getStats: () => ({
      active: isActive(),
      activeRooms: [...activeRoomIds],
      geometryCount: geometries.size,
      materialCount: materials.size
    })
  };
}
