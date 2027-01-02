/**
 * 同构纯 JS 户型增量修补内核（供 CLI 与工作台 2D 画布拖拽/缩放/旋转共用，零外部依赖）。
 * 支持：
 *   - 按房间 ID 移动 dx/dy 或 x/y、改宽高 w/d（width/depth）
 *   - 更新单房家具 room_furniture / 单房灯光 room_lights
 *   - 新增 / 删除 / 移动 / 90° 旋转单件家具
 *   - 移动门窗 offset
 *   - 删房 remove_rooms / remove_ids 级联清理孤儿门窗、家具、灯具、窗帘
 */
import { FORBIDDEN_PROTO_KEYS } from './validate-runtime-guard.mjs';
import { precheckRawJsonInput, AGAINST_ROT_MAP, FACING_ROT_MAP } from './validate-core.mjs';
import { snap5cm, computeBounds2D } from './geometry-2d.mjs';

const ALLOWED_PATCH_KEYS = new Set([
  'title',
  'meta',
  'units',
  'north_deg',
  'wall',
  'ignore',
  'rooms',
  'openings',
  'furniture',
  'lights',
  'curtains',
  'room_furniture',
  'room_lights',
  'remove_ids',
  'remove_rooms',
  // 工作台 2D 拖拽动作便捷字段
  'op',
  'action',
  'id',
  'dx',
  'dy',
  'x',
  'y',
  'w',
  'd',
  'width',
  'depth',
  'offset',
  'rot_deg',
  'delta_deg',
  'rotate_90',
  'item',
  'move_room',
  'resize_room',
  'add_furniture',
  'move_furniture',
  'rotate_furniture',
  'remove_furniture',
  'move_opening',
  'remove_room'
]);

export function assertNoPrototypeKeys(value, currentPath = '$') {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertNoPrototypeKeys(value[i], `${currentPath}[${i}]`);
    }
    return;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new Error(`检测到非纯对象的原型结构 (${currentPath})`);
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_PROTO_KEYS.has(key)) {
      throw new Error(`禁止包含危险原型链键 "${key}" (${currentPath}.${key})`);
    }
    assertNoPrototypeKeys(value[key], `${currentPath}.${key}`);
  }
}

export function parseSafeJsonCore(rawInput, label = 'JSON') {
  const pre = precheckRawJsonInput(rawInput);
  if (!pre.ok) {
    throw new Error(`[${pre.code}] ${label}: ${pre.message}`);
  }
  let violationPath = null;
  let violationKey = null;
  let parsed;
  try {
    parsed = JSON.parse(pre.text, function reviver(key, val) {
      if (FORBIDDEN_PROTO_KEYS.has(key)) {
        violationKey = key;
        violationPath = key;
        return undefined;
      }
      return val;
    });
  } catch (err) {
    throw new Error(`${label} 语法解析失败: ${err.message}`);
  }
  if (violationKey) {
    throw new Error(`禁止在 ${label} 中包含危险原型链键 "${violationKey}" (${violationPath})`);
  }
  assertNoPrototypeKeys(parsed, '$');
  return parsed;
}

function normalizeRotDeg(deg) {
  let d = ((Number(deg) % 360) + 360) % 360;
  if (d > 180) d -= 360;
  return Object.is(d, -0) ? 0 : Number(d.toFixed(2));
}

function extractRoomRect(room) {
  if (Array.isArray(room.rect) && room.rect.length === 4) {
    return [...room.rect];
  }
  if (Array.isArray(room.polygon) && room.polygon.length === 4) {
    const b = computeBounds2D(room.polygon);
    const isAxis = room.polygon.every(
      ([px, py]) =>
        (Math.abs(px - b.minX) < 1e-3 || Math.abs(px - b.maxX) < 1e-3) &&
        (Math.abs(py - b.minY) < 1e-3 || Math.abs(py - b.maxY) < 1e-3)
    );
    if (isAxis) return [b.minX, b.minY, b.width, b.height];
  }
  return null;
}

function applyRoomGeometryPatch(doc, prevRoom, patchItem, changes) {
  const merged = { ...prevRoom };
  for (const [k, v] of Object.entries(patchItem)) {
    if (!['dx', 'dy', 'x', 'y', 'w', 'd', 'width', 'depth'].includes(k)) {
      merged[k] = v;
    }
  }

  if (patchItem.rect !== undefined && patchItem.polygon === undefined) {
    delete merged.polygon;
  } else if (patchItem.polygon !== undefined && patchItem.rect === undefined) {
    delete merged.rect;
  }

  const hasDelta = Number.isFinite(patchItem.dx) || Number.isFinite(patchItem.dy);
  const hasPos = Number.isFinite(patchItem.x) || Number.isFinite(patchItem.y);
  const nextW = Number.isFinite(patchItem.w)
    ? patchItem.w
    : Number.isFinite(patchItem.width)
      ? patchItem.width
      : null;
  const nextD = Number.isFinite(patchItem.d)
    ? patchItem.d
    : Number.isFinite(patchItem.depth)
      ? patchItem.depth
      : null;
  const hasResize = nextW !== null || nextD !== null;

  if (hasDelta || hasPos || hasResize) {
    const baseRect = extractRoomRect(merged);
    let appliedDx = 0;
    let appliedDy = 0;

    if (baseRect) {
      let [rx, ry, rw, rd] = baseRect;
      if (hasDelta) {
        appliedDx = snap5cm(patchItem.dx || 0);
        appliedDy = snap5cm(patchItem.dy || 0);
        rx = snap5cm(rx + appliedDx);
        ry = snap5cm(ry + appliedDy);
      }
      if (hasPos) {
        const targetX = Number.isFinite(patchItem.x) ? snap5cm(patchItem.x) : rx;
        const targetY = Number.isFinite(patchItem.y) ? snap5cm(patchItem.y) : ry;
        appliedDx += targetX - rx;
        appliedDy += targetY - ry;
        rx = targetX;
        ry = targetY;
      }
      if (nextW !== null) rw = snap5cm(Math.max(0.25, nextW));
      if (nextD !== null) rd = snap5cm(Math.max(0.25, nextD));

      merged.rect = [rx, ry, rw, rd];
      delete merged.polygon;
      changes.push(`更新房间 "${merged.id}" 矩形为 [${rx}, ${ry}, ${rw}, ${rd}]`);
    } else if (Array.isArray(merged.polygon) && (hasDelta || hasPos)) {
      const b = computeBounds2D(merged.polygon);
      appliedDx = hasDelta
        ? snap5cm(patchItem.dx || 0)
        : Number.isFinite(patchItem.x)
          ? snap5cm(patchItem.x - b.minX)
          : 0;
      appliedDy = hasDelta
        ? snap5cm(patchItem.dy || 0)
        : Number.isFinite(patchItem.y)
          ? snap5cm(patchItem.y - b.minY)
          : 0;
      merged.polygon = merged.polygon.map(([px, py]) => [snap5cm(px + appliedDx), snap5cm(py + appliedDy)]);
      changes.push(`平移多边形房间 "${merged.id}" (${appliedDx}, ${appliedDy})`);
    }

    // 同步平移该房间内显式声明了绝对 (x, y) 坐标的家具与灯具
    if (Math.abs(appliedDx) > 1e-5 || Math.abs(appliedDy) > 1e-5) {
      for (const f of doc.furniture) {
        if (f && f.room === merged.id && Number.isFinite(f.x) && Number.isFinite(f.y)) {
          f.x = snap5cm(f.x + appliedDx);
          f.y = snap5cm(f.y + appliedDy);
        }
      }
      for (const l of doc.lights) {
        if (l && l.room === merged.id && Array.isArray(l.position)) {
          if (l.position.length === 2) {
            l.position = [snap5cm(l.position[0] + appliedDx), snap5cm(l.position[1] + appliedDy)];
          } else if (l.position.length === 3) {
            l.position = [snap5cm(l.position[0] + appliedDx), l.position[1], snap5cm(l.position[2] + appliedDy)];
          }
        }
      }
    }
  } else {
    changes.push(`更新房间 "${merged.id}"`);
  }

  return merged;
}

function mergeOpeningItem(prevItem, patchItem, changes) {
  const merged = { ...prevItem, ...patchItem };
  if (patchItem.wall !== undefined && patchItem.edge === undefined) {
    delete merged.edge;
  } else if (patchItem.edge !== undefined && patchItem.wall === undefined) {
    delete merged.wall;
  }
  if (patchItem.align !== undefined && patchItem.offset === undefined) {
    delete merged.offset;
  } else if (patchItem.offset !== undefined && patchItem.align === undefined) {
    delete merged.align;
    delete merged.offset_m;
  }
  if (Number.isFinite(merged.offset)) {
    merged.offset = snap5cm(Math.max(0, merged.offset));
  }
  changes.push(`更新门窗 "${merged.id}"`);
  return merged;
}

function mergeFurnitureItem(prevItem, patchItem, changes) {
  const merged = { ...prevItem };
  for (const [k, v] of Object.entries(patchItem)) {
    if (!['dx', 'dy', 'rotate_90', 'delta_deg'].includes(k)) {
      merged[k] = v;
    }
  }

  if (Number.isFinite(patchItem.dx) || Number.isFinite(patchItem.dy)) {
    const baseX = Number.isFinite(prevItem.x) ? prevItem.x : 0;
    const baseY = Number.isFinite(prevItem.y) ? prevItem.y : 0;
    merged.x = snap5cm(baseX + (patchItem.dx || 0));
    merged.y = snap5cm(baseY + (patchItem.dy || 0));
    delete merged.against;
    delete merged.align;
    delete merged.offset_m;
  } else if (patchItem.x !== undefined && patchItem.y !== undefined) {
    merged.x = snap5cm(patchItem.x);
    merged.y = snap5cm(patchItem.y);
    if (patchItem.against === undefined) {
      delete merged.against;
      delete merged.align;
      delete merged.offset_m;
    }
  } else {
    const movedWall =
      (patchItem.against !== undefined && patchItem.against !== prevItem.against) ||
      (patchItem.align !== undefined && patchItem.align !== prevItem.align) ||
      patchItem.offset_m !== undefined;
    if (movedWall && patchItem.x === undefined && patchItem.y === undefined) {
      delete merged.x;
      delete merged.y;
    }
  }

  if (patchItem.rotate_90 || Number.isFinite(patchItem.delta_deg)) {
    const delta = Number.isFinite(patchItem.delta_deg) ? patchItem.delta_deg : 90;
    const baseRot = Number.isFinite(prevItem.rot_deg)
      ? prevItem.rot_deg
      : prevItem.facing && Object.hasOwn(FACING_ROT_MAP, prevItem.facing)
        ? FACING_ROT_MAP[prevItem.facing]
        : prevItem.against && Object.hasOwn(AGAINST_ROT_MAP, prevItem.against)
          ? AGAINST_ROT_MAP[prevItem.against]
          : 0;
    merged.rot_deg = normalizeRotDeg(baseRot + delta);
    delete merged.facing;
  }

  changes.push(`更新家具 "${merged.id}"`);
  return merged;
}

/**
 * 将工作台单步动作（如 `{ op: 'move_room', id, dx, dy }` 或 `{ rotate_furniture: { id } }`）
 * 归一为标准声明式补丁结构。
 */
function normalizeActionShorthands(rawPatch) {
  const norm = { ...rawPatch };
  const op = norm.op || norm.action;

  const pushToArr = (key, item) => {
    norm[key] = Array.isArray(norm[key]) ? [...norm[key], item] : [item];
  };

  if (op) {
    if (op === 'move_room' || op === 'resize_room') {
      pushToArr('rooms', {
        id: norm.id,
        ...(norm.dx !== undefined ? { dx: norm.dx } : {}),
        ...(norm.dy !== undefined ? { dy: norm.dy } : {}),
        ...(norm.x !== undefined ? { x: norm.x } : {}),
        ...(norm.y !== undefined ? { y: norm.y } : {}),
        ...(norm.w !== undefined ? { w: norm.w } : {}),
        ...(norm.d !== undefined ? { d: norm.d } : {}),
        ...(norm.width !== undefined ? { width: norm.width } : {}),
        ...(norm.depth !== undefined ? { depth: norm.depth } : {})
      });
    } else if (op === 'remove_room') {
      norm.remove_rooms = [...(norm.remove_rooms || []), norm.id];
    } else if (op === 'add_furniture') {
      pushToArr('furniture', norm.item || {
        ...(norm.id ? { id: norm.id } : {}),
        preset: norm.preset,
        room: norm.room,
        ...(norm.x !== undefined ? { x: norm.x } : {}),
        ...(norm.y !== undefined ? { y: norm.y } : {}),
        ...(norm.against ? { against: norm.against } : {})
      });
    } else if (op === 'move_furniture') {
      pushToArr('furniture', {
        id: norm.id,
        ...(norm.x !== undefined ? { x: norm.x } : {}),
        ...(norm.y !== undefined ? { y: norm.y } : {}),
        ...(norm.dx !== undefined ? { dx: norm.dx } : {}),
        ...(norm.dy !== undefined ? { dy: norm.dy } : {})
      });
    } else if (op === 'rotate_furniture') {
      pushToArr('furniture', {
        id: norm.id,
        rotate_90: true,
        ...(norm.delta_deg !== undefined ? { delta_deg: norm.delta_deg } : {})
      });
    } else if (op === 'remove_furniture') {
      norm.remove_ids = [...(norm.remove_ids || []), norm.id];
    } else if (op === 'move_opening') {
      pushToArr('openings', {
        id: norm.id,
        offset: norm.offset
      });
    }
  }

  if (norm.move_room && typeof norm.move_room === 'object') pushToArr('rooms', norm.move_room);
  if (norm.resize_room && typeof norm.resize_room === 'object') pushToArr('rooms', norm.resize_room);
  if (norm.add_furniture && typeof norm.add_furniture === 'object') pushToArr('furniture', norm.add_furniture);
  if (norm.move_furniture && typeof norm.move_furniture === 'object') pushToArr('furniture', norm.move_furniture);
  if (norm.rotate_furniture) {
    const rf = typeof norm.rotate_furniture === 'string'
      ? { id: norm.rotate_furniture, rotate_90: true }
      : { ...norm.rotate_furniture, rotate_90: true };
    pushToArr('furniture', rf);
  }
  if (norm.remove_furniture) {
    const rfId = typeof norm.remove_furniture === 'string' ? norm.remove_furniture : norm.remove_furniture.id;
    if (rfId) norm.remove_ids = [...(norm.remove_ids || []), rfId];
  }
  if (norm.move_opening && typeof norm.move_opening === 'object') pushToArr('openings', norm.move_opening);
  if (norm.remove_room) {
    const rrId = typeof norm.remove_room === 'string' ? norm.remove_room : norm.remove_room.id;
    if (rrId) norm.remove_rooms = [...(norm.remove_rooms || []), rrId];
  }

  return norm;
}

/**
 * 纯函数增量修改户型对象（不修改入参 `baseDoc`），抛异常版本与 v1.2 `applyFloorplanPatch` 100% 兼容。
 */
export function applyFloorplanPatch(baseDoc, rawPatch) {
  const res = patchFloorplanCore(baseDoc, rawPatch);
  if (!res.ok) {
    throw new Error(res.errors[0]?.message || '补丁应用失败');
  }
  return res.floorplan;
}

/**
 * v2.0 契约接口：`patchFloorplanCore(floorplan, patch) -> { ok, floorplan, changes, errors }`
 * @param {object} baseDoc
 * @param {object} rawPatch
 */
export function patchFloorplanCore(baseDoc, rawPatch) {
  try {
    if (!baseDoc || typeof baseDoc !== 'object' || Array.isArray(baseDoc)) {
      return {
        ok: false,
        floorplan: null,
        changes: [],
        errors: [{ code: 'E_INVALID_BASE', message: '原户型数据必须是 JSON 对象' }]
      };
    }
    if (!rawPatch || typeof rawPatch !== 'object' || Array.isArray(rawPatch)) {
      return {
        ok: false,
        floorplan: null,
        changes: [],
        errors: [{ code: 'E_INVALID_PATCH', message: '补丁数据必须是 JSON 对象' }]
      };
    }

    assertNoPrototypeKeys(baseDoc, '$.base');
    assertNoPrototypeKeys(rawPatch, '$.patch');

    for (const k of Object.keys(rawPatch)) {
      if (!ALLOWED_PATCH_KEYS.has(k)) {
        return {
          ok: false,
          floorplan: null,
          changes: [],
          errors: [
            {
              code: 'E_UNKNOWN_PATCH_KEY',
              message: `未知的补丁字段 "${k}"（支持: title, north_deg, wall, rooms, openings, furniture, lights, curtains, room_furniture, room_lights, remove_ids, remove_rooms）`
            }
          ]
        };
      }
    }

    const patch = normalizeActionShorthands(rawPatch);
    const changes = [];
    const doc = structuredClone(baseDoc);
    doc.rooms = Array.isArray(doc.rooms) ? doc.rooms : [];
    doc.openings = Array.isArray(doc.openings) ? doc.openings : [];
    doc.furniture = Array.isArray(doc.furniture) ? doc.furniture : [];
    doc.lights = Array.isArray(doc.lights) ? doc.lights : [];
    doc.curtains = Array.isArray(doc.curtains) ? doc.curtains : [];

    // 1. 删除房间或单元素并级联清理孤儿引用
    const removedRoomIds = new Set();
    if (Array.isArray(patch.remove_rooms)) {
      for (const rId of patch.remove_rooms) {
        if (typeof rId === 'string' && rId.trim()) {
          removedRoomIds.add(rId.trim());
        }
      }
    }

    const removedIds = new Set();
    if (Array.isArray(patch.remove_ids)) {
      for (const id of patch.remove_ids) {
        if (typeof id === 'string' && id.trim()) {
          removedIds.add(id.trim());
        }
      }
      for (const r of doc.rooms) {
        if (r && typeof r.id === 'string' && removedIds.has(r.id)) {
          removedRoomIds.add(r.id);
        }
      }
    }

    if (removedRoomIds.size > 0 || removedIds.size > 0) {
      const beforeRooms = doc.rooms.length;
      doc.rooms = doc.rooms.filter((r) => r && !removedRoomIds.has(r.id) && !removedIds.has(r.id));
      if (doc.rooms.length !== beforeRooms) {
        changes.push(`删除房间: ${[...removedRoomIds].join(', ')}`);
      }

      const removedOpeningIds = new Set();
      doc.openings = doc.openings.filter((op) => {
        if (!op) return false;
        const shouldRemove =
          Boolean(op.id && removedIds.has(op.id)) ||
          Boolean(op.room && removedRoomIds.has(op.room)) ||
          Boolean(
            Array.isArray(op.between) &&
              (removedRoomIds.has(op.between[0]) || removedRoomIds.has(op.between[1]))
          );
        if (shouldRemove) {
          if (typeof op.id === 'string' && op.id.trim()) {
            removedOpeningIds.add(op.id.trim());
          }
          return false;
        }
        return true;
      });
      doc.furniture = doc.furniture.filter(
        (f) => f && !(f.id && removedIds.has(f.id)) && !removedRoomIds.has(f.room)
      );
      doc.lights = doc.lights.filter(
        (l) => l && !(l.id && removedIds.has(l.id)) && !removedRoomIds.has(l.room)
      );
      doc.curtains = doc.curtains.filter(
        (c) =>
          c &&
          !(c.id && removedIds.has(c.id)) &&
          !removedRoomIds.has(c.room) &&
          !(c.window_id && (removedOpeningIds.has(c.window_id) || removedIds.has(c.window_id)))
      );
      if (doc.calibration && removedRoomIds.has(doc.calibration.room)) {
        delete doc.calibration;
      }
      if (removedIds.size > 0) {
        changes.push(`删除元素: ${[...removedIds].join(', ')}`);
      }
    }

    // 2. 顶层标量与对象合并
    if (patch.units !== undefined) {
      doc.units = patch.units;
    } else if (doc.units === undefined) {
      doc.units = 'm';
    }
    if (patch.north_deg !== undefined) {
      doc.north_deg = patch.north_deg;
      changes.push(`更新指北角为 ${patch.north_deg}`);
    }
    if (patch.meta && typeof patch.meta === 'object' && !Array.isArray(patch.meta)) {
      doc.meta = { ...(doc.meta || {}), ...structuredClone(patch.meta) };
      changes.push('更新元数据 meta');
    }
    if (patch.title !== undefined) {
      doc.meta = { ...(doc.meta || {}), title: String(patch.title) };
      changes.push(`更新标题为 "${patch.title}"`);
    }
    if (patch.wall !== undefined) {
      if (!patch.wall || typeof patch.wall !== 'object' || Array.isArray(patch.wall)) {
        throw new Error('补丁字段 wall 必须是对象');
      }
      doc.wall = { ...(doc.wall || {}), ...structuredClone(patch.wall) };
      changes.push('更新墙体参数 wall');
    }
    if (Array.isArray(patch.ignore)) {
      doc.ignore = [...patch.ignore];
    }

    const collectUsedIds = () => {
      const s = new Set();
      for (const col of ['rooms', 'openings', 'furniture', 'lights', 'curtains']) {
        for (const el of doc[col] || []) {
          if (el && typeof el.id === 'string' && el.id.trim()) s.add(el.id.trim());
        }
      }
      return s;
    };

    // 3. 按 id 更新或追加集合项
    for (const colName of ['rooms', 'openings', 'furniture', 'lights', 'curtains']) {
      if (patch[colName] === undefined) continue;
      if (!Array.isArray(patch[colName])) {
        throw new Error(`补丁字段 "${colName}" 必须是数组`);
      }
      const targetArr = doc[colName];
      for (const rawItem of patch[colName]) {
        if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
          throw new Error(`补丁 "${colName}" 中的元素必须是对象`);
        }
        const item = structuredClone(rawItem);
        const itemId = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : null;
        if (itemId) {
          item.id = itemId;
          const existingIdx = targetArr.findIndex((x) => x && x.id === itemId);
          if (existingIdx >= 0) {
            if (colName === 'rooms') {
              targetArr[existingIdx] = applyRoomGeometryPatch(doc, targetArr[existingIdx], item, changes);
            } else if (colName === 'openings') {
              targetArr[existingIdx] = mergeOpeningItem(targetArr[existingIdx], item, changes);
            } else if (colName === 'furniture') {
              targetArr[existingIdx] = mergeFurnitureItem(targetArr[existingIdx], item, changes);
            } else {
              targetArr[existingIdx] = { ...targetArr[existingIdx], ...item };
              changes.push(`更新 ${colName}["${itemId}"]`);
            }
            continue;
          }
        } else if (colName === 'furniture') {
          const used = collectUsedIds();
          const base = `furn_${item.room || 'room'}_${String(item.preset || 'item').replace(/[^a-zA-Z0-9_-]/g, '_')}`;
          let cand = base;
          let seq = 1;
          while (used.has(cand)) cand = `${base}_${++seq}`;
          item.id = cand;
        }
        targetArr.push(item);
        changes.push(`新增 ${colName} 元素 "${item.id || ''}"`);
      }
    }

    // 4. 单房全量替换家具 / 灯具（保留其余所有房间不变）
    if (patch.room_furniture !== undefined) {
      if (!patch.room_furniture || typeof patch.room_furniture !== 'object' || Array.isArray(patch.room_furniture)) {
        throw new Error('补丁字段 "room_furniture" 必须是 { "<roomId>": [ ... ] } 对象');
      }
      for (const [roomId, items] of Object.entries(patch.room_furniture)) {
        if (!Array.isArray(items)) {
          throw new Error(`room_furniture["${roomId}"] 必须是家具数组`);
        }
        doc.furniture = doc.furniture.filter((f) => f && f.room !== roomId);
        const used = collectUsedIds();
        items.forEach((rawItem, idx) => {
          if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
            throw new Error(`room_furniture["${roomId}"][${idx}] 必须是家具对象`);
          }
          const cloned = structuredClone(rawItem);
          cloned.room = cloned.room || roomId;
          if (!cloned.id || typeof cloned.id !== 'string' || !cloned.id.trim()) {
            const base = `furn_${roomId}_${String(cloned.preset || idx).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
            let cand = base;
            let seq = 1;
            while (used.has(cand)) {
              cand = `${base}_${++seq}`;
            }
            cloned.id = cand;
          }
          used.add(cloned.id);
          doc.furniture.push(cloned);
        });
        changes.push(`替换房间 "${roomId}" 的家具列表 (${items.length} 件)`);
      }
    }

    if (patch.room_lights !== undefined) {
      if (!patch.room_lights || typeof patch.room_lights !== 'object' || Array.isArray(patch.room_lights)) {
        throw new Error('补丁字段 "room_lights" 必须是 { "<roomId>": [ ... ] } 对象');
      }
      for (const [roomId, items] of Object.entries(patch.room_lights)) {
        if (!Array.isArray(items)) {
          throw new Error(`room_lights["${roomId}"] 必须是灯具数组`);
        }
        doc.lights = doc.lights.filter((l) => l && l.room !== roomId);
        const used = collectUsedIds();
        items.forEach((rawItem, idx) => {
          if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
            throw new Error(`room_lights["${roomId}"][${idx}] 必须是灯具对象`);
          }
          const cloned = structuredClone(rawItem);
          cloned.room = cloned.room || roomId;
          cloned.kind = cloned.kind || 'ceiling';
          if (!cloned.id || typeof cloned.id !== 'string' || !cloned.id.trim()) {
            const base = `light_${roomId}_${String(cloned.kind).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
            let cand = base;
            let seq = 1;
            while (used.has(cand)) {
              cand = `${base}_${++seq}`;
            }
            cloned.id = cand;
          }
          used.add(cloned.id);
          doc.lights.push(cloned);
        });
        changes.push(`替换房间 "${roomId}" 的灯具列表 (${items.length} 盏)`);
      }
    }

    if (doc.curtains.length === 0 && baseDoc.curtains === undefined && patch.curtains === undefined) {
      delete doc.curtains;
    }

    return {
      ok: true,
      floorplan: doc,
      changes,
      errors: []
    };
  } catch (err) {
    return {
      ok: false,
      floorplan: null,
      changes: [],
      errors: [{ code: 'E_PATCH_FAILED', message: err.message }]
    };
  }
}
