/**
 * `@floorplan-core` 统一调用桥接层（纯浏览器 ES Module，零 Node 依赖，零 GLTFExporter）。
 *
 * 设计原则：
 *   1. 优先调用 `@floorplan-core`（W1 合入后直接走 core 真实现）；
 *   2. 对返回字段做轻量兼容归一化；
 *   3. 当处于单分支独立预览期（Stage 0 定桩抛出 "Stage 0 stub"）时，自动启用内置纯 JS 离线编译实现，
 *      确保单分支独立运行与四分支合流联调均 100% 顺畅。
 */
import {
  fnv1aHex,
  parseForgivingFloorplan as coreParseForgiving,
  formatDoubaoFixPrompt as coreFormatFixPrompt,
  floorplanToCompactText as coreToCompactText,
  validateFloorplanCore as coreValidate,
  compileRawToGlb as coreCompileRaw,
  compileFloorplanToGlbBytes as coreCompileGlbBytes,
  patchFloorplanCore as corePatchFloorplan,
  renderSvgCore as coreRenderSvg,
  matchEntitiesCore as coreMatchEntities
} from '@floorplan-core';

function isStage0StubError(err) {
  return Boolean(err && /Stage 0 stub/i.test(String(err.message || err)));
}

function callCoreOrNull(fn, ...args) {
  if (typeof fn !== 'function') return null;
  try {
    return { value: fn(...args) };
  } catch (err) {
    if (isStage0StubError(err)) return null;
    throw err;
  }
}

const ROOM_NAME_TO_TYPE = [
  { re: /主卫|公卫|客卫|次卫|卫生间|洗手间|卫浴|浴室|厕/i, type: 'bath', prefix: 'bath' },
  { re: /厨房|西厨|中厨/i, type: 'kitchen', prefix: 'kitchen' },
  { re: /阳台|露台/i, type: 'balcony', prefix: 'balcony' },
  { re: /飘窗/i, type: 'bay', prefix: 'bay' },
  { re: /餐厅|饭厅/i, type: 'dining', prefix: 'dining' },
  { re: /客厅|客餐厅|横厅|起居/i, type: 'living', prefix: 'living' },
  { re: /书房|工作间|办公/i, type: 'study', prefix: 'study' },
  { re: /玄关|入户|过道|走廊|门厅/i, type: 'corridor', prefix: 'corridor' },
  { re: /衣帽|储藏|杂物/i, type: 'storage', prefix: 'storage' },
  { re: /主卧/i, type: 'bedroom', prefix: 'master' },
  { re: /次卧|儿童|老人|长辈|客卧|卧室|房间/i, type: 'bedroom', prefix: 'bedroom' }
];

const FURNITURE_CATALOG = Object.freeze({
  sofa_3seat: { width: 2.2, depth: 0.92, height: 0.82, label: '沙发', mat: 'furn_linen' },
  sofa_l_shape: { width: 2.75, depth: 1.65, height: 0.82, label: 'L沙发', mat: 'furn_linen' },
  coffee_table: { width: 1.15, depth: 0.62, height: 0.38, label: '茶几', mat: 'furn_oak' },
  tv_cabinet: { width: 2.0, depth: 0.42, height: 0.46, label: '电视柜', mat: 'furn_walnut' },
  tv_wall_cabinet: { width: 2.8, depth: 0.42, height: 2.45, label: '电视柜', mat: 'furn_cabinet_ivory' },
  dining_table_4: { width: 1.35, depth: 0.8, height: 0.75, label: '餐桌', mat: 'furn_oak' },
  dining_table_6: { width: 1.8, depth: 0.88, height: 0.75, label: '大餐桌', mat: 'furn_oak' },
  bed_double: { width: 1.85, depth: 2.1, height: 0.95, label: '双人床', mat: 'furn_oatmeal' },
  bed_single: { width: 1.25, depth: 2.05, height: 0.9, label: '单人床', mat: 'furn_oatmeal' },
  nightstand: { width: 0.48, depth: 0.42, height: 0.52, label: '床头柜', mat: 'furn_oak' },
  wardrobe: { width: 1.8, depth: 0.6, height: 2.4, label: '衣柜', mat: 'furn_cabinet_ivory' },
  wardrobe_full: { width: 2.0, depth: 0.6, height: 2.68, label: '通顶衣柜', mat: 'furn_cabinet_ivory' },
  wardrobe_sliding: { width: 1.9, depth: 0.62, height: 2.55, label: '移门衣柜', mat: 'furn_cabinet_ivory' },
  desk: { width: 1.3, depth: 0.62, height: 0.75, label: '书桌', mat: 'furn_oak' },
  chair: { width: 0.48, depth: 0.5, height: 0.82, label: '座椅', mat: 'furn_linen_light' },
  shoe_cabinet: { width: 1.35, depth: 0.38, height: 2.5, label: '鞋柜', mat: 'furn_cabinet_ivory' },
  entry_bench: { width: 1.0, depth: 0.38, height: 0.45, label: '换鞋凳', mat: 'furn_oak' },
  sideboard_cabinet: { width: 1.65, depth: 0.44, height: 2.4, label: '餐边柜', mat: 'furn_cabinet_ivory' },
  study_bookcase: { width: 2.0, depth: 0.36, height: 2.45, label: '书柜', mat: 'furn_oak' },
  kitchen_counter: { width: 2.2, depth: 0.62, height: 0.88, label: '橱柜', mat: 'furn_cabinet_ivory' },
  kitchen_l_counter: { width: 2.1, depth: 1.5, height: 0.88, label: 'L橱柜', mat: 'furn_cabinet_ivory' },
  kitchen_u_counter: { width: 2.2, depth: 1.8, height: 0.88, label: 'U橱柜', mat: 'furn_cabinet_ivory' },
  kitchen_wall_cabinet: { width: 1.8, depth: 0.35, height: 0.78, elev: 1.55, label: '吊柜', mat: 'furn_cabinet_ivory' },
  kitchen_island: { width: 1.6, depth: 0.82, height: 0.9, label: '岛台', mat: 'furn_stone' },
  fridge: { width: 0.78, depth: 0.68, height: 1.82, label: '冰箱', mat: 'furn_metal' },
  washer: { width: 0.62, depth: 0.62, height: 0.85, label: '洗衣机', mat: 'furn_ceramic' },
  washer_dryer_tower: { width: 0.64, depth: 0.65, height: 1.72, label: '洗烘塔', mat: 'furn_ceramic' },
  vanity: { width: 0.9, depth: 0.52, height: 0.84, label: '浴室柜', mat: 'furn_ceramic' },
  toilet: { width: 0.42, depth: 0.68, height: 0.76, label: '马桶', mat: 'furn_ceramic' },
  shower_glass: { width: 1.0, depth: 0.95, height: 2.0, label: '淋浴房', mat: 'window_glass' },
  rug_rect: { width: 2.0, depth: 1.5, height: 0.015, label: '', mat: 'furn_oatmeal' },
  plant_potted: { width: 0.4, depth: 0.4, height: 0.95, label: '绿植', mat: 'furn_foliage' },
  bay_window_cushion: { width: 2.0, depth: 0.65, height: 0.12, label: '飘窗垫', mat: 'furn_oatmeal' },
  curtain_pelmet: { width: 2.6, depth: 0.2, height: 0.16, elev: 2.58, label: '', mat: 'furn_cabinet_ivory' },
  ac_wall_unit: { width: 0.92, depth: 0.23, height: 0.3, elev: 2.25, label: '空调', mat: 'furn_ceramic' },
  ac_floor_unit: { width: 0.42, depth: 0.42, height: 1.78, label: '立柜空调', mat: 'furn_ceramic' },
  water_heater_wall: { width: 0.42, depth: 0.24, height: 0.66, elev: 1.35, label: '热水器', mat: 'furn_ceramic' }
});

const FURNITURE_CN_ALIASES = Object.freeze({
  三人沙发: 'sofa_3seat',
  沙发: 'sofa_3seat',
  l沙发: 'sofa_l_shape',
  l型沙发: 'sofa_l_shape',
  茶几: 'coffee_table',
  电视柜: 'tv_cabinet',
  四人餐桌: 'dining_table_4',
  餐桌: 'dining_table_4',
  六人餐桌: 'dining_table_6',
  双人床: 'bed_double',
  大床: 'bed_double',
  单人床: 'bed_single',
  床头柜: 'nightstand',
  衣柜: 'wardrobe',
  通顶衣柜: 'wardrobe_full',
  移门衣柜: 'wardrobe_sliding',
  书桌: 'desk',
  椅子: 'chair',
  鞋柜: 'shoe_cabinet',
  玄关鞋柜: 'shoe_cabinet',
  换鞋凳: 'entry_bench',
  餐边柜: 'sideboard_cabinet',
  书柜: 'study_bookcase',
  橱柜: 'kitchen_counter',
  厨房橱柜: 'kitchen_counter',
  冰箱: 'fridge',
  洗衣机: 'washer',
  洗烘塔: 'washer_dryer_tower',
  浴室柜: 'vanity',
  洗手台: 'vanity',
  马桶: 'toilet',
  淋浴房: 'shower_glass',
  地毯: 'rug_rect',
  绿植: 'plant_potted',
  空调: 'ac_wall_unit',
  挂机空调: 'ac_wall_unit',
  柜机空调: 'ac_floor_unit'
});

const AGAINST_TO_ROT = { N: 0, S: 180, W: -90, E: 90 };

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function snap10cm(n) {
  return Math.round(Number(n) * 10) / 10;
}

function inferRoomMeta(name, index) {
  const clean = String(name || `房间${index + 1}`).trim();
  for (const item of ROOM_NAME_TO_TYPE) {
    if (item.re.test(clean)) {
      return { type: item.type, baseId: item.prefix };
    }
  }
  return { type: 'bedroom', baseId: `room_${index + 1}` };
}

function parseWallDirToken(raw) {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'N' || /北/.test(s)) return 'N';
  if (s === 'S' || /南/.test(s)) return 'S';
  if (s === 'E' || /东/.test(s)) return 'E';
  if (s === 'W' || /西/.test(s)) return 'W';
  return null;
}

function normalizeErrorList(errors = []) {
  return (Array.isArray(errors) ? errors : [errors])
    .filter(Boolean)
    .map((e) => {
      if (typeof e === 'string') return { code: 'E_PARSE', path: '$', message: e };
      return {
        code: e.code || 'E_VALIDATE',
        path: e.path || '$',
        message: e.message || String(e),
        hint: e.hint || ''
      };
    });
}

export function formatFixPrompt(errors = [], rawText = '') {
  const coreRes = callCoreOrNull(coreFormatFixPrompt, errors, rawText);
  if (coreRes && typeof coreRes.value === 'string' && coreRes.value.trim()) {
    return coreRes.value.trim();
  }
  const normErrs = normalizeErrorList(errors).slice(0, 2);
  const summary = normErrs.map((e, i) => `${i + 1}) ${e.message}`).join('；') || '房间坐标或尺寸格式有误';
  return [
    `你刚才输出的户型有误：${summary}。`,
    `请检查相邻房间坐标（+X向东、+Y向南，公用墙严丝合缝不重叠），格式严格用：[客厅] 位置: 0, 0 | 尺寸: 4.2x5.0`,
    `请直接重新输出修正后的完整户型代码块，不要写任何多余解释。`
  ].join('\n');
}

function fallbackFloorplanToCompactText(floorplan) {
  if (!floorplan || typeof floorplan !== 'object') return '';
  const lines = [];
  const title = floorplan.meta?.title || floorplan.title || '我的三维家';
  lines.push(`[标题] ${title}`);

  const rooms = Array.isArray(floorplan.rooms) ? floorplan.rooms : [];
  const roomNameById = new Map();
  for (const r of rooms) {
    if (!r) continue;
    const rect = getRoomRectFromRaw(r);
    if (!rect) continue;
    const rName = r.name || r.id || '房间';
    roomNameById.set(r.id, rName);
    lines.push(`[${rName}] 位置: ${round2(rect[0])}, ${round2(rect[1])} | 尺寸: ${round2(rect[2])}x${round2(rect[3])}`);
  }

  const wallLabel = { N: '北墙', S: '南墙', E: '东墙', W: '西墙' };
  const opTypeLabel = {
    door: '门',
    sliding: '推拉门',
    open: '垭口',
    window: '窗',
    french_window: '落地窗',
    bay_window: '飘窗'
  };

  for (const op of floorplan.openings || []) {
    if (!op) continue;
    const kindCn = opTypeLabel[op.type] || '门';
    const wPart = Number.isFinite(op.width) ? ` | 宽: ${round2(op.width)}` : '';
    const offPart = Number.isFinite(op.offset) ? ` | 偏移: ${round2(op.offset)}` : '';
    if (Array.isArray(op.between) && op.between.length >= 2 && op.between[1] !== 'outside') {
      const a = roomNameById.get(op.between[0]) || op.between[0];
      const b = roomNameById.get(op.between[1]) || op.between[1];
      lines.push(`[门窗] ${kindCn} | ${a} - ${b}${wPart}${offPart}`);
    } else {
      const hostId = Array.isArray(op.between) ? op.between[0] : op.room;
      const hostName = roomNameById.get(hostId) || hostId || '';
      const dir = parseWallDirToken(op.wall) || (Number.isInteger(op.edge) ? ['N', 'E', 'S', 'W'][op.edge % 4] : 'S');
      lines.push(`[门窗] ${kindCn} | ${hostName} | ${wallLabel[dir] || '南墙'}${wPart}${offPart}`);
    }
  }

  for (const f of floorplan.furniture || []) {
    if (!f || !f.preset) continue;
    const rName = roomNameById.get(f.room) || f.room || '';
    const parts = [`[家具] ${rName} | ${f.preset}`];
    if (Number.isFinite(f.x) && Number.isFinite(f.y)) {
      parts.push(`位置: ${round2(f.x)}, ${round2(f.y)}`);
    } else if (f.against) {
      parts.push(`靠墙: ${f.against}`);
    }
    if (Number.isFinite(f.rot_deg)) {
      parts.push(`朝向: ${Math.round(f.rot_deg)}`);
    }
    if (Number.isFinite(f.width) && Number.isFinite(f.depth)) {
      parts.push(`尺寸: ${round2(f.width)}x${round2(f.depth)}`);
    }
    lines.push(parts.join(' | '));
  }

  return lines.join('\n');
}

export function getRoomRectFromRaw(r) {
  if (!r) return null;
  if (Array.isArray(r.rect) && r.rect.length >= 4 && r.rect.slice(0, 4).every((n) => Number.isFinite(Number(n)))) {
    return [Number(r.rect[0]), Number(r.rect[1]), Number(r.rect[2]), Number(r.rect[3])];
  }
  if (Array.isArray(r.polygon) && r.polygon.length >= 3) {
    const xs = r.polygon.map((p) => Number(p[0]));
    const ys = r.polygon.map((p) => Number(p[1]));
    if (xs.every(Number.isFinite) && ys.every(Number.isFinite)) {
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      const maxX = Math.max(...xs);
      const maxY = Math.max(...ys);
      return [minX, minY, round2(maxX - minX), round2(maxY - minY)];
    }
  }
  return null;
}

function normalizePunctuation(line) {
  return String(line || '')
    .replace(/【/g, '[')
    .replace(/】/g, ']')
    .replace(/：/g, ':')
    .replace(/，/g, ',')
    .replace(/｜/g, '|')
    .replace(/[×✕＊*]/g, 'x')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/[—–~～↔]/g, '-')
    .trim();
}

function tryExtractJsonFloorplan(rawText) {
  const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : rawText.trim();
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace < 0 || lastBrace <= firstBrace) return null;
  const slice = candidate.slice(firstBrace, lastBrace + 1);
  if (!/"rooms"\s*:/.test(slice)) return null;
  try {
    const cleaned = slice.replace(/,\s*([}\]])/g, '$1');
    const obj = JSON.parse(cleaned);
    if (obj && typeof obj === 'object' && Array.isArray(obj.rooms)) {
      return obj;
    }
  } catch {
    return null;
  }
  return null;
}

function fallbackParseForgiving(rawInput) {
  if (rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)) {
    return {
      ok: true,
      floorplan: structuredClone(rawInput),
      format: 'object',
      warnings: [],
      errors: [],
      fixPrompt: ''
    };
  }

  const text = String(rawInput ?? '');
  if (!text.trim()) {
    const errors = [{ code: 'E_EMPTY', path: '$', message: '尚未输入户型内容，请粘贴豆包输出的户型文本或点击上方示例。' }];
    return { ok: false, floorplan: null, format: 'empty', warnings: [], errors, fixPrompt: formatFixPrompt(errors, text) };
  }

  const jsonDoc = tryExtractJsonFloorplan(text);
  if (jsonDoc) {
    return {
      ok: true,
      floorplan: jsonDoc,
      format: 'json',
      warnings: [],
      errors: [],
      fixPrompt: ''
    };
  }

  let title = '我的三维家';
  const rooms = [];
  const openings = [];
  const furniture = [];
  const warnings = [];
  const errors = [];
  const usedRoomIds = new Set();
  const roomIdByName = new Map();

  const registerRoom = (name, x, y, w, d, explicitType = null) => {
    const cleanName = String(name || '').trim();
    const inferred = inferRoomMeta(cleanName, rooms.length);
    let id = inferred.baseId;
    let seq = 1;
    while (usedRoomIds.has(id)) {
      id = `${inferred.baseId}_${++seq}`;
    }
    usedRoomIds.add(id);
    roomIdByName.set(cleanName, id);
    roomIdByName.set(id, id);
    rooms.push({
      id,
      name: cleanName,
      type: explicitType || inferred.type,
      rect: [round2(x), round2(y), round2(w), round2(d)]
    });
    return id;
  };

  const pendingOpenings = [];
  const pendingFurniture = [];
  let lastRoomName = null;

  const rawLines = text.split(/\r?\n/);
  for (let idx = 0; idx < rawLines.length; idx++) {
    let line = normalizePunctuation(rawLines[idx]);
    if (!line || line.startsWith('```') || line.startsWith('#') || line.startsWith('//')) continue;
    line = line.replace(/^[-•·]\s*/, '').replace(/^\d+\.\s*/, '').trim();

    const bracketMatch = line.match(/^\[([^\]]+)\]\s*(.*)$/);
    if (!bracketMatch) {
      // Allow unbracketed Title / Door / Window / Furniture lines
      if (/^(?:标题|户型名称|名称)\s*:\s*(.+)$/.test(line)) {
        title = RegExp.$1.trim();
      }
      continue;
    }

    const tag = bracketMatch[1].trim();
    const rest = bracketMatch[2].trim();

    if (/^(?:标题|户型|名称|title)$/i.test(tag)) {
      if (rest) title = rest.replace(/^:\s*/, '').trim();
      continue;
    }

    if (/^(?:门窗|门|推拉门|垭口|窗|落地窗|飘窗|opening)$/i.test(tag)) {
      pendingOpenings.push({ tag, rest, lineNo: idx + 1 });
      continue;
    }

    if (/^(?:家具|软装|家电|furniture)$/i.test(tag)) {
      pendingFurniture.push({ rest, lineNo: idx + 1 });
      continue;
    }

    // Room line: [客厅] 位置: 0, 0 | 尺寸: 4.2x5.0
    const segs = rest.split('|').map((s) => s.trim()).filter(Boolean);
    let pos = null;
    let size = null;
    let explicitType = null;

    for (const seg of segs) {
      const posM = seg.match(/(?:位置|坐标|起点|pos)\s*:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i);
      if (posM) {
        pos = [Number(posM[1]), Number(posM[2])];
        continue;
      }
      const sizeM = seg.match(/(?:尺寸|大小|长宽|宽高|size)\s*:\s*(-?\d+(?:\.\d+)?)\s*[x,]\s*(-?\d+(?:\.\d+)?)/i);
      if (sizeM) {
        size = [Number(sizeM[1]), Number(sizeM[2])];
        continue;
      }
      const typeM = seg.match(/(?:类型|type)\s*:\s*([a-z_]+)/i);
      if (typeM) {
        explicitType = typeM[1].toLowerCase();
        continue;
      }
      if (/^(?:窗|落地窗|飘窗)\s*:/.test(seg)) {
        pendingOpenings.push({ tag: '窗', rest: `${tag} | ${seg.replace(/^[^:]+:\s*/, '')}`, lineNo: idx + 1 });
      } else if (/^(?:门|推拉门|入户门)\s*:/.test(seg)) {
        pendingOpenings.push({ tag: '门', rest: `${tag} | ${seg.replace(/^[^:]+:\s*/, '')}`, lineNo: idx + 1 });
      } else if (/^家具\s*:/.test(seg)) {
        const items = seg.replace(/^家具\s*:\s*/, '').split(',');
        for (const it of items) {
          if (it.trim()) pendingFurniture.push({ rest: `${tag} | ${it.trim()}`, lineNo: idx + 1 });
        }
      }
    }

    if (!pos || !size) {
      errors.push({
        code: 'E_ROOM_SYNTAX',
        path: `line:${idx + 1}`,
        message: `第 ${idx + 1} 行 [${tag}] 缺少有效的「位置: x, y」或「尺寸: 宽x深」`
      });
      continue;
    }

    if (size[0] <= 0 || size[1] <= 0) {
      errors.push({
        code: 'E_ROOM_SIZE',
        path: `line:${idx + 1}`,
        message: `房间「${tag}」的尺寸 (${size[0]}x${size[1]}) 必须大于 0 米`
      });
      continue;
    }

    // Auto-convert millimeter/centimeter accidents if someone wrote 4200x5000
    if (size[0] >= 100 && size[1] >= 100) {
      const scale = size[0] >= 1000 ? 0.001 : 0.01;
      pos = [pos[0] * scale, pos[1] * scale];
      size = [size[0] * scale, size[1] * scale];
      warnings.push(`检测到「${tag}」疑似毫米/厘米单位，已自动换算为米 (${round2(size[0])}m × ${round2(size[1])}m)`);
    }

    registerRoom(tag, pos[0], pos[1], size[0], size[1], explicitType);
    lastRoomName = tag;
  }

  if (rooms.length === 0) {
    if (errors.length === 0) {
      errors.push({
        code: 'E_NO_ROOMS',
        path: '$',
        message: '未识别到任何房间定义，请按 [客厅] 位置: 0, 0 | 尺寸: 4.2x5.0 格式粘贴户型内容'
      });
    }
    return {
      ok: false,
      floorplan: null,
      format: 'compact',
      warnings,
      errors,
      fixPrompt: formatFixPrompt(errors, text)
    };
  }

  if (errors.length > 0) {
    return {
      ok: false,
      floorplan: null,
      format: 'compact',
      warnings,
      errors,
      fixPrompt: formatFixPrompt(errors, text)
    };
  }

  const resolveRoomId = (rawName) => {
    const clean = String(rawName || '').trim();
    if (!clean) return null;
    if (roomIdByName.has(clean)) return roomIdByName.get(clean);
    for (const r of rooms) {
      if (r.name.includes(clean) || clean.includes(r.name)) return r.id;
    }
    return null;
  };

  pendingOpenings.forEach((entry, opIdx) => {
    const parts = entry.rest.split('|').map((s) => s.trim()).filter(Boolean);
    let kindToken = entry.tag === '门窗' ? (parts.shift() || '门') : entry.tag;
    let type = 'door';
    if (/推拉/.test(kindToken)) type = 'sliding';
    else if (/垭口|敞开|open/i.test(kindToken)) type = 'open';
    else if (/落地/.test(kindToken)) type = 'french_window';
    else if (/飘窗/.test(kindToken)) type = 'bay_window';
    else if (/窗|window/i.test(kindToken)) type = 'window';

    let width = type === 'french_window' ? 2.6 : type === 'window' ? 1.6 : type === 'sliding' ? 1.5 : 0.9;
    let offset = undefined;
    let targetSpec = parts[0] || lastRoomName || '';
    let wallDir = null;

    for (const p of parts.slice(1)) {
      const wM = p.match(/(?:宽|宽度|width)\s*:\s*(\d+(?:\.\d+)?)/i) || p.match(/^(\d+(?:\.\d+)?)m?$/i);
      if (wM) {
        width = Number(wM[1]);
        continue;
      }
      const oM = p.match(/(?:偏移|offset)\s*:\s*(\d+(?:\.\d+)?)/i);
      if (oM) {
        offset = Number(oM[1]);
        continue;
      }
      const d = parseWallDirToken(p);
      if (d) wallDir = d;
    }

    if (targetSpec.includes('-')) {
      const [rawA, rawB] = targetSpec.split('-').map((s) => s.trim());
      const idA = resolveRoomId(rawA);
      const idB = /室外|外|入户|outside/i.test(rawB) ? 'outside' : resolveRoomId(rawB);
      if (idA && idB && idB !== 'outside') {
        const opObj = { id: `op_${opIdx + 1}`, type, between: [idA, idB], width };
        if (offset !== undefined) opObj.offset = offset;
        openings.push(opObj);
        return;
      }
      if (idA) {
        const opObj = { id: `op_${opIdx + 1}`, type, room: idA, wall: wallDir || 'N', width };
        if (offset !== undefined) opObj.offset = offset;
        openings.push(opObj);
      }
    } else {
      // Single room + wall direction (possibly space-separated like "客厅 南 2.4")
      const subTokens = targetSpec.split(/\s+/);
      const rId = resolveRoomId(subTokens[0]);
      if (subTokens[1] && !wallDir) wallDir = parseWallDirToken(subTokens[1]);
      if (subTokens[2] && Number.isFinite(Number(subTokens[2]))) width = Number(subTokens[2]);
      if (rId) {
        const opObj = { id: `op_${opIdx + 1}`, type, room: rId, wall: wallDir || (type.includes('window') ? 'S' : 'N'), width };
        if (offset !== undefined) opObj.offset = offset;
        openings.push(opObj);
      }
    }
  });

  pendingFurniture.forEach((entry, fIdx) => {
    const parts = entry.rest.split('|').map((s) => s.trim()).filter(Boolean);
    if (parts.length < 2) return;
    const rId = resolveRoomId(parts[0]);
    if (!rId) return;

    let rawPreset = parts[1];
    let inlineWall = null;
    if (rawPreset.includes('@')) {
      const [pName, wName] = rawPreset.split('@');
      rawPreset = pName.trim();
      inlineWall = parseWallDirToken(wName);
    } else {
      const parenM = rawPreset.match(/^(.+?)\((.+)\)$/);
      if (parenM) {
        rawPreset = parenM[1].trim();
        inlineWall = parseWallDirToken(parenM[2]);
      }
    }

    const presetKey = Object.hasOwn(FURNITURE_CATALOG, rawPreset)
      ? rawPreset
      : FURNITURE_CN_ALIASES[rawPreset.toLowerCase()] || null;
    if (!presetKey) return;

    const item = { id: `furn_${fIdx + 1}`, preset: presetKey, room: rId };
    if (inlineWall) item.against = inlineWall;

    for (const seg of parts.slice(2)) {
      const agM = seg.match(/(?:靠墙|贴墙|against)\s*:\s*(\S+)/i);
      if (agM) {
        const d = parseWallDirToken(agM[1]);
        if (d) item.against = d;
        continue;
      }
      const posM = seg.match(/(?:位置|坐标|pos)\s*:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i);
      if (posM) {
        item.x = Number(posM[1]);
        item.y = Number(posM[2]);
        continue;
      }
      const rotM = seg.match(/(?:朝向|旋转|rot)\s*:\s*(-?\d+(?:\.\d+)?)/i);
      if (rotM) {
        item.rot_deg = Number(rotM[1]);
        continue;
      }
      const szM = seg.match(/(?:尺寸|大小)\s*:\s*(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)/i);
      if (szM) {
        item.width = Number(szM[1]);
        item.depth = Number(szM[2]);
      }
    }
    furniture.push(item);
  });

  // Auto-create default ceiling lights per room so 3D lighting preview works out of the box
  const lights = rooms
    .filter((r) => r.type !== 'bay')
    .map((r) => ({
      id: `light_${r.id}_main`,
      name: `${r.name}主灯`,
      room: r.id,
      kind: 'ceiling'
    }));

  return {
    ok: true,
    floorplan: {
      meta: { title },
      units: 'm',
      north_deg: 0,
      rooms,
      openings,
      furniture,
      lights
    },
    format: 'compact',
    warnings,
    errors: [],
    fixPrompt: ''
  };
}

function rectsOverlapArea(a, b) {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y);
  return ox > 0.02 && oy > 0.02 ? ox * oy : 0;
}

function buildFallbackWallSegments(normRooms, extThick, intThick) {
  // Split axis-aligned room edges at all room vertices so shared interior segments & exterior segments separate cleanly
  const xCuts = new Set();
  const yCuts = new Set();
  for (const r of normRooms) {
    xCuts.add(round2(r.x));
    xCuts.add(round2(r.x + r.w));
    yCuts.add(round2(r.y));
    yCuts.add(round2(r.y + r.d));
  }
  const xs = [...xCuts].sort((a, b) => a - b);
  const ys = [...yCuts].sort((a, b) => a - b);

  const edgeMap = new Map();
  const addSubEdge = (x0, y0, x1, y1, roomId, outwardDir) => {
    const horiz = Math.abs(y1 - y0) < 1e-4;
    const key = horiz
      ? `H:${round2(y0)}:${round2(Math.min(x0, x1))}:${round2(Math.max(x0, x1))}`
      : `V:${round2(x0)}:${round2(Math.min(y0, y1))}:${round2(Math.max(y0, y1))}`;
    let rec = edgeMap.get(key);
    if (!rec) {
      rec = {
        horiz,
        p0: horiz ? [Math.min(x0, x1), y0] : [x0, Math.min(y0, y1)],
        p1: horiz ? [Math.max(x0, x1), y0] : [x0, Math.max(y0, y1)],
        entries: []
      };
      edgeMap.set(key, rec);
    }
    rec.entries.push({ roomId, outwardDir });
  };

  for (const r of normRooms) {
    const rx0 = round2(r.x);
    const rx1 = round2(r.x + r.w);
    const ry0 = round2(r.y);
    const ry1 = round2(r.y + r.d);

    for (let i = 0; i < xs.length - 1; i++) {
      if (xs[i] >= rx0 - 1e-4 && xs[i + 1] <= rx1 + 1e-4 && xs[i + 1] - xs[i] > 0.02) {
        addSubEdge(xs[i], ry0, xs[i + 1], ry0, r.id, 'N');
        addSubEdge(xs[i], ry1, xs[i + 1], ry1, r.id, 'S');
      }
    }
    for (let j = 0; j < ys.length - 1; j++) {
      if (ys[j] >= ry0 - 1e-4 && ys[j + 1] <= ry1 + 1e-4 && ys[j + 1] - ys[j] > 0.02) {
        addSubEdge(rx0, ys[j], rx0, ys[j + 1], r.id, 'W');
        addSubEdge(rx1, ys[j], rx1, ys[j + 1], r.id, 'E');
      }
    }
  }

  const segments = [];
  let idx = 0;
  for (const rec of edgeMap.values()) {
    const len = Math.hypot(rec.p1[0] - rec.p0[0], rec.p1[1] - rec.p0[1]);
    if (len <= 0.03) continue;
    const dir = rec.horiz ? [1, 0] : [0, 1];
    const isInterior = rec.entries.length >= 2;
    let normal;
    if (isInterior) {
      normal = rec.horiz ? [0, 1] : [1, 0];
    } else {
      const out = rec.entries[0].outwardDir;
      normal = out === 'N' ? [0, -1] : out === 'S' ? [0, 1] : out === 'E' ? [1, 0] : [-1, 0];
    }
    segments.push({
      id: `seg_${++idx}`,
      p0: rec.p0,
      p1: rec.p1,
      dir,
      normal,
      length: round2(len),
      kind: isInterior ? 'interior' : 'exterior',
      thickness: isInterior ? intThick : extThick,
      roomA: rec.entries[0]?.roomId || null,
      roomB: rec.entries[1]?.roomId || null,
      outwardDir: isInterior ? null : rec.entries[0].outwardDir
    });
  }
  return segments;
}

function fallbackValidateFloorplan(inputDoc, opts = {}) {
  const autoFix = opts?.autoFix !== false;
  if (!inputDoc || typeof inputDoc !== 'object' || !Array.isArray(inputDoc.rooms) || inputDoc.rooms.length === 0) {
    return {
      ok: false,
      normalized: null,
      errors: [{ code: 'E_NO_ROOMS', path: '$.rooms', message: '户型必须至少包含 1 个有效房间' }],
      warnings: [],
      fixes: [],
      stats: { roomCount: 0, totalAreaM2: 0 }
    };
  }

  const doc = structuredClone(inputDoc);
  const errors = [];
  const warnings = [];
  const fixes = [];

  const normRooms = [];
  const roomById = new Map();
  for (let i = 0; i < doc.rooms.length; i++) {
    const raw = doc.rooms[i];
    if (!raw || typeof raw !== 'object') continue;
    const rect = getRoomRectFromRaw(raw);
    const name = String(raw.name || raw.id || `房间${i + 1}`).trim();
    const id = String(raw.id || `room_${i + 1}`).trim();
    if (!rect || rect[2] <= 0.3 || rect[3] <= 0.3) {
      errors.push({
        code: 'E_INVALID_DIMENSION',
        path: `$.rooms[${i}]`,
        message: `房间「${name}」尺寸无效（宽深均须大于 0.3 米）`
      });
      continue;
    }
    let [x, y, w, d] = rect;
    if (w > 40 || d > 40) {
      errors.push({
        code: 'E_UNIT_SUSPECT',
        path: `$.rooms[${i}]`,
        message: `房间「${name}」尺寸 (${w}m × ${d}m) 超出常规住宅范围，请确认单位为米`
      });
      continue;
    }

    // Auto micro-snap tiny gaps <= 0.08m to existing room edges
    if (autoFix) {
      for (const prev of normRooms) {
        for (const edgeX of [prev.x, prev.x + prev.w]) {
          if (Math.abs(x - edgeX) > 1e-4 && Math.abs(x - edgeX) <= 0.08) {
            fixes.push({ code: 'FIX_SNAP_WALL', message: `已自动将「${name}」西墙微吸附对齐至 ${round2(edgeX)}m` });
            x = round2(edgeX);
          }
          if (Math.abs(x + w - edgeX) > 1e-4 && Math.abs(x + w - edgeX) <= 0.08) {
            fixes.push({ code: 'FIX_SNAP_WALL', message: `已自动将「${name}」东墙微吸附对齐至 ${round2(edgeX)}m` });
            w = round2(edgeX - x);
          }
        }
        for (const edgeY of [prev.y, prev.y + prev.d]) {
          if (Math.abs(y - edgeY) > 1e-4 && Math.abs(y - edgeY) <= 0.08) {
            fixes.push({ code: 'FIX_SNAP_WALL', message: `已自动将「${name}」北墙微吸附对齐至 ${round2(edgeY)}m` });
            y = round2(edgeY);
          }
          if (Math.abs(y + d - edgeY) > 1e-4 && Math.abs(y + d - edgeY) <= 0.08) {
            fixes.push({ code: 'FIX_SNAP_WALL', message: `已自动将「${name}」南墙微吸附对齐至 ${round2(edgeY)}m` });
            d = round2(edgeY - y);
          }
        }
      }
      raw.rect = [x, y, w, d];
      delete raw.polygon;
    }

    const inferred = inferRoomMeta(name, i);
    const rObj = {
      id,
      name,
      type: raw.type || inferred.type,
      floor_finish: raw.floor_finish || (['kitchen', 'bath', 'balcony', 'corridor'].includes(raw.type || inferred.type) ? 'tile' : 'wood'),
      x,
      y,
      w,
      d,
      rect: [x, y, w, d],
      area: round2(w * d),
      sill_height: Number(raw.sill_height) || 0,
      polygon: [
        [x, y],
        [round2(x + w), y],
        [round2(x + w), round2(y + d)],
        [x, round2(y + d)]
      ]
    };
    normRooms.push(rObj);
    roomById.set(id, rObj);
  }

  for (let i = 0; i < normRooms.length; i++) {
    for (let j = i + 1; j < normRooms.length; j++) {
      const area = rectsOverlapArea(normRooms[i], normRooms[j]);
      if (area > 0.04) {
        errors.push({
          code: 'E_ROOM_OVERLAP',
          path: `$.rooms[${j}]`,
          message: `房间「${normRooms[i].name}」与「${normRooms[j].name}」坐标重叠了 ${round2(area)} m²，请调整位置坐标使相邻边刚好相接`
        });
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, normalized: null, floorplan: doc, errors, warnings, fixes, stats: { roomCount: normRooms.length, totalAreaM2: 0 } };
  }

  const wallCfg = {
    height: Number(doc.wall?.height) || 2.8,
    cut_height: Number(doc.wall?.cut_height) || 2.82,
    exterior_thickness: Number(doc.wall?.exterior_thickness) || 0.24,
    interior_thickness: Number(doc.wall?.interior_thickness) || 0.12,
    color: doc.wall?.color || '#f4eee3'
  };

  const bounds = {
    minX: Math.min(...normRooms.map((r) => r.x)),
    minY: Math.min(...normRooms.map((r) => r.y)),
    maxX: Math.max(...normRooms.map((r) => r.x + r.w)),
    maxY: Math.max(...normRooms.map((r) => r.y + r.d))
  };

  const wallSegments = buildFallbackWallSegments(normRooms, wallCfg.exterior_thickness, wallCfg.interior_thickness);

  // Resolve openings onto matching wall segments
  const normOpenings = [];
  (doc.openings || []).forEach((rawOp, idx) => {
    if (!rawOp || typeof rawOp !== 'object') return;
    const id = String(rawOp.id || `op_${idx + 1}`).trim();
    const type = rawOp.type || 'door';
    let seg = null;

    if (Array.isArray(rawOp.between) && rawOp.between.length >= 2 && rawOp.between[1] !== 'outside') {
      const [a, b] = rawOp.between;
      const shared = wallSegments.filter(
        (s) => s.kind === 'interior' && ((s.roomA === a && s.roomB === b) || (s.roomA === b && s.roomB === a))
      );
      seg = shared.sort((s1, s2) => s2.length - s1.length)[0] || null;
    } else {
      const hostId = Array.isArray(rawOp.between) ? rawOp.between[0] : rawOp.room;
      const dir =
        parseWallDirToken(rawOp.wall) ||
        (Number.isInteger(rawOp.edge) ? ['N', 'E', 'S', 'W'][rawOp.edge % 4] : 'S');
      const cands = wallSegments.filter((s) => s.kind === 'exterior' && s.roomA === hostId && s.outwardDir === dir);
      seg = cands.sort((s1, s2) => s2.length - s1.length)[0] || null;
    }

    if (!seg) return;
    let width = Number(rawOp.width);
    if (!Number.isFinite(width) || width <= 0) {
      width = type === 'open' ? Math.max(0.6, seg.length - 0.1) : Math.min(1.2, seg.length * 0.7);
    }
    if (width > seg.length - 0.08) {
      width = round2(Math.max(0.35, seg.length - 0.08));
      if (autoFix) {
        rawOp.width = width;
        fixes.push({ code: 'FIX_OPENING_WIDTH', message: `门窗「${id}」宽度超出墙段，已自动收窄为 ${width}m` });
      }
    }

    const maxOff = Math.max(0.04, round2(seg.length - width - 0.04));
    let offset = Number.isFinite(Number(rawOp.offset))
      ? Number(rawOp.offset)
      : round2((seg.length - width) * 0.5);
    if (offset < 0.04 || offset > maxOff) {
      offset = round2(Math.max(0.04, Math.min(maxOff, offset)));
      if (autoFix && rawOp.offset !== undefined) {
        rawOp.offset = offset;
        fixes.push({ code: 'FIX_OPENING_OFFSET', message: `门窗「${id}」位置靠近墙角，已自动微调至 ${offset}m` });
      }
    }

    const sill = Number.isFinite(Number(rawOp.sill))
      ? Number(rawOp.sill)
      : type === 'french_window'
        ? 0.05
        : type === 'window' || type === 'bay_window'
          ? 0.9
          : 0;
    const height = Number.isFinite(Number(rawOp.height))
      ? Number(rawOp.height)
      : type === 'french_window'
        ? 2.35
        : type === 'window' || type === 'bay_window'
          ? 1.35
          : 2.15;

    normOpenings.push({
      id,
      type,
      segmentId: seg.id,
      room: seg.roomA,
      between: Array.isArray(rawOp.between) ? rawOp.between : undefined,
      offset,
      width,
      sill,
      height
    });
  });

  // Resolve furniture positions & oriented bounding boxes
  const normFurniture = [];
  (doc.furniture || []).forEach((rawF, idx) => {
    if (!rawF || !rawF.preset) return;
    const def = FURNITURE_CATALOG[rawF.preset];
    const room = roomById.get(rawF.room);
    if (!def || !room) return;

    const id = String(rawF.id || `furn_${idx + 1}`).trim();
    const width = Number(rawF.width) > 0 ? Number(rawF.width) : def.width;
    const depth = Number(rawF.depth) > 0 ? Number(rawF.depth) : def.depth;
    const height = Number(rawF.height) > 0 ? Number(rawF.height) : def.height;
    const elevation = Number.isFinite(Number(rawF.elevation_m ?? rawF.elevation))
      ? Number(rawF.elevation_m ?? rawF.elevation)
      : def.elev || 0;

    const against = parseWallDirToken(rawF.against);
    const rotDeg = Number.isFinite(Number(rawF.rot_deg))
      ? Number(rawF.rot_deg)
      : against
        ? AGAINST_TO_ROT[against]
        : 0;

    const rad = (rotDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const halfSpanX = Math.abs(width * 0.5 * cos) + Math.abs(depth * 0.5 * sin);
    const halfSpanY = Math.abs(width * 0.5 * sin) + Math.abs(depth * 0.5 * cos);
    const wallPad = 0.14;

    let cx;
    let cy;
    if (Number.isFinite(Number(rawF.x)) && Number.isFinite(Number(rawF.y))) {
      cx = Number(rawF.x);
      cy = Number(rawF.y);
    } else if (against === 'N') {
      cx = room.x + room.w * 0.5;
      cy = room.y + wallPad + halfSpanY;
    } else if (against === 'S') {
      cx = room.x + room.w * 0.5;
      cy = room.y + room.d - wallPad - halfSpanY;
    } else if (against === 'W') {
      cx = room.x + wallPad + halfSpanX;
      cy = room.y + room.d * 0.5;
    } else if (against === 'E') {
      cx = room.x + room.w - wallPad - halfSpanX;
      cy = room.y + room.d * 0.5;
    } else {
      cx = room.x + room.w * 0.5;
      cy = room.y + room.d * 0.5;
    }

    // Clamp inside room bounds
    const minCx = room.x + Math.min(room.w * 0.5, halfSpanX + 0.08);
    const maxCx = room.x + room.w - Math.min(room.w * 0.5, halfSpanX + 0.08);
    const minCy = room.y + Math.min(room.d * 0.5, halfSpanY + 0.08);
    const maxCy = room.y + room.d - Math.min(room.d * 0.5, halfSpanY + 0.08);
    cx = round2(Math.max(minCx, Math.min(maxCx, cx)));
    cy = round2(Math.max(minCy, Math.min(maxCy, cy)));

    const localCorners = [
      [-width * 0.5, -depth * 0.5],
      [width * 0.5, -depth * 0.5],
      [width * 0.5, depth * 0.5],
      [-width * 0.5, depth * 0.5]
    ];
    const obb = localCorners.map(([lx, lz]) => [
      round2(cx + lx * cos - lz * sin),
      round2(cy + lx * sin + lz * cos)
    ]);

    normFurniture.push({
      id,
      preset: rawF.preset,
      room: room.id,
      x: cx,
      y: cy,
      width,
      depth,
      height,
      elevation,
      rot_deg: rotDeg,
      obb,
      label: def.label,
      mat: def.mat
    });
  });

  // Resolve lights (auto-supply room ceiling lights if empty)
  const rawLights = Array.isArray(doc.lights) && doc.lights.length > 0
    ? doc.lights
    : normRooms
        .filter((r) => r.type !== 'bay')
        .map((r) => ({ id: `light_${r.id}_main`, name: `${r.name}主灯`, room: r.id, kind: 'ceiling' }));

  const normLights = [];
  rawLights.forEach((lampItem, idx) => {
    if (!lampItem) return;
    const room = roomById.get(lampItem.room) || normRooms[0];
    if (!room) return;
    const id = String(lampItem.id || `light_${room.id}_${idx + 1}`).trim();
    const pos = Array.isArray(lampItem.position) && lampItem.position.length >= 3
      ? lampItem.position.map(Number)
      : [round2(room.x + room.w * 0.5), round2(wallCfg.height - 0.12), round2(room.y + room.d * 0.5)];
    normLights.push({
      id,
      name: String(lampItem.name || `${room.name}主灯`),
      room: room.id,
      kind: lampItem.kind || 'ceiling',
      position: pos,
      target: [pos[0], 0, pos[2]],
      kelvin: Number(lampItem.kelvin) || 3100,
      intensity: Number(lampItem.intensity) || 1.1,
      range: Number(lampItem.range) || Math.max(4.2, Math.hypot(room.w, room.d) * 0.9),
      angle: 1.15,
      bounce: 0.85
    });
  });

  const totalAreaM2 = round2(normRooms.reduce((acc, r) => acc + r.area, 0));
  const normalized = {
    meta: { title: doc.meta?.title || '我的三维家' },
    north_deg: Number(doc.north_deg) || 0,
    wall: wallCfg,
    bounds,
    rooms: normRooms,
    wallSegments,
    openings: normOpenings,
    furniture: normFurniture,
    lights: normLights,
    curtains: []
  };

  return {
    ok: true,
    normalized,
    floorplan: doc,
    errors: [],
    warnings,
    fixes,
    stats: {
      roomCount: normRooms.length,
      openingCount: normOpenings.length,
      furnitureCount: normFurniture.length,
      totalAreaM2
    }
  };
}

function escapeXml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function fallbackRenderSvg(norm) {
  if (!norm || !Array.isArray(norm.rooms) || norm.rooms.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 320"><rect width="480" height="320" fill="#fbf8f3"/></svg>`;
  }

  const pxPerM = 60;
  const padM = 1.1;
  const worldMinX = Math.floor((norm.bounds.minX - padM) * 2) / 2;
  const worldMinY = Math.floor((norm.bounds.minY - padM) * 2) / 2;
  const worldMaxX = Math.ceil((norm.bounds.maxX + padM) * 2) / 2;
  const worldMaxY = Math.ceil((norm.bounds.maxY + padM) * 2) / 2;

  const svgW = Math.max(460, Math.round((worldMaxX - worldMinX) * pxPerM));
  const svgH = Math.max(380, Math.round((worldMaxY - worldMinY) * pxPerM));
  const sx = (x) => round2((x - worldMinX) * pxPerM);
  const sy = (y) => round2((y - worldMinY) * pxPerM);

  const roomPalette = {
    living: '#f6efe4',
    dining: '#f4ece0',
    bedroom: '#f2e8dc',
    study: '#efe6da',
    kitchen: '#ebe6de',
    bath: '#e6e5e1',
    balcony: '#efeae0',
    corridor: '#f1eadf',
    storage: '#eae3d8'
  };

  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" data-world-min-x="${worldMinX}" data-world-min-y="${worldMinY}" data-px-per-m="${pxPerM}" font-family="-apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif">`,
    `<rect width="${svgW}" height="${svgH}" fill="#fbf8f3" />`
  ];

  // Grid
  parts.push(`<g id="grid">`);
  for (let gx = Math.ceil(worldMinX); gx <= Math.floor(worldMaxX); gx += 1) {
    const px = sx(gx);
    parts.push(`<line x1="${px}" y1="0" x2="${px}" y2="${svgH}" stroke="#ebe3d5" stroke-width="1" />`);
  }
  for (let gy = Math.ceil(worldMinY); gy <= Math.floor(worldMaxY); gy += 1) {
    const py = sy(gy);
    parts.push(`<line x1="0" y1="${py}" x2="${svgW}" y2="${py}" stroke="#ebe3d5" stroke-width="1" />`);
  }
  parts.push(`</g>`);

  // Rooms
  parts.push(`<g id="rooms">`);
  for (const r of norm.rooms) {
    const pts = r.polygon.map(([x, y]) => `${sx(x)},${sy(y)}`).join(' ');
    const fill = roomPalette[r.type] || '#f4ede2';
    parts.push(
      `<polygon data-room-id="${escapeXml(r.id)}" points="${pts}" fill="${fill}" stroke="#d3c5b2" stroke-width="1.2" />`
    );
  }
  parts.push(`</g>`);

  // Furniture
  parts.push(`<g id="furniture">`);
  for (const f of norm.furniture || []) {
    const pts = f.obb.map(([x, y]) => `${sx(x)},${sy(y)}`).join(' ');
    parts.push(
      `<g data-furniture-id="${escapeXml(f.id)}">`,
      `<polygon points="${pts}" fill="#dfceb7" stroke="#8e7358" stroke-width="1.2" />`
    );
    if (f.obb.length === 4) {
      parts.push(
        `<line x1="${sx(f.obb[3][0])}" y1="${sy(f.obb[3][1])}" x2="${sx(f.obb[2][0])}" y2="${sy(f.obb[2][1])}" stroke="#7b5634" stroke-width="2.4" />`
      );
    }
    if (f.label) {
      parts.push(
        `<text x="${sx(f.x)}" y="${sy(f.y) + 3}" font-size="9" fill="#5b4632" text-anchor="middle" pointer-events="none">${escapeXml(f.label)}</text>`
      );
    }
    parts.push(`</g>`);
  }
  parts.push(`</g>`);

  // Walls cut by openings
  const segById = new Map((norm.wallSegments || []).map((s) => [s.id, s]));
  const opsBySeg = new Map();
  for (const op of norm.openings || []) {
    const arr = opsBySeg.get(op.segmentId) || [];
    arr.push(op);
    opsBySeg.set(op.segmentId, arr);
  }

  parts.push(`<g id="walls" stroke-linecap="square" pointer-events="none">`);
  for (const seg of norm.wallSegments || []) {
    const sw = Math.max(3.5, round2(seg.thickness * pxPerM));
    const ops = (opsBySeg.get(seg.id) || []).slice().sort((a, b) => a.offset - b.offset);
    let cur = 0;
    for (const op of ops) {
      if (op.offset > cur + 0.01) {
        parts.push(
          `<line x1="${sx(seg.p0[0] + seg.dir[0] * cur)}" y1="${sy(seg.p0[1] + seg.dir[1] * cur)}" x2="${sx(seg.p0[0] + seg.dir[0] * op.offset)}" y2="${sy(seg.p0[1] + seg.dir[1] * op.offset)}" stroke="${seg.kind === 'exterior' ? '#4a433b' : '#6e6459'}" stroke-width="${sw}" />`
        );
      }
      cur = Math.max(cur, op.offset + op.width);
    }
    if (seg.length > cur + 0.01) {
      parts.push(
        `<line x1="${sx(seg.p0[0] + seg.dir[0] * cur)}" y1="${sy(seg.p0[1] + seg.dir[1] * cur)}" x2="${sx(seg.p1[0])}" y2="${sy(seg.p1[1])}" stroke="${seg.kind === 'exterior' ? '#4a433b' : '#6e6459'}" stroke-width="${sw}" />`
      );
    }
  }
  parts.push(`</g>`);

  // Openings with data-opening-id
  parts.push(`<g id="openings">`);
  for (const op of norm.openings || []) {
    const seg = segById.get(op.segmentId);
    if (!seg) continue;
    const x0 = sx(seg.p0[0] + seg.dir[0] * op.offset);
    const y0 = sy(seg.p0[1] + seg.dir[1] * op.offset);
    const x1 = sx(seg.p0[0] + seg.dir[0] * (op.offset + op.width));
    const y1 = sy(seg.p0[1] + seg.dir[1] * (op.offset + op.width));
    const isWin = op.type === 'window' || op.type === 'french_window' || op.type === 'bay_window';
    const color = isWin ? '#4c7c96' : '#9c6c3b';
    parts.push(
      `<g data-opening-id="${escapeXml(op.id)}">`,
      `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="transparent" stroke-width="14" />`,
      `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="#fffdf9" stroke-width="6" />`,
      `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="${color}" stroke-width="2.6" ${op.type === 'open' ? 'stroke-dasharray="4,3"' : ''} />`,
      `</g>`
    );
  }
  parts.push(`</g>`);

  // Room labels
  parts.push(`<g id="room-labels" pointer-events="none" text-anchor="middle">`);
  for (const r of norm.rooms) {
    const cx = sx(r.x + r.w * 0.5);
    const cy = sy(r.y + r.d * 0.5);
    parts.push(
      `<text x="${cx}" y="${cy - 2}" font-size="12" font-weight="600" fill="#2e3834" paint-order="stroke" stroke="#fbf8f3" stroke-width="3">${escapeXml(r.name)}</text>`,
      `<text x="${cx}" y="${cy + 12}" font-size="9.5" fill="#6f6558" paint-order="stroke" stroke="#fbf8f3" stroke-width="2.5">${round2(r.w)}×${round2(r.d)}m (${r.area}㎡)</text>`
    );
  }
  parts.push(`</g>`);

  // Compass
  parts.push(
    `<g transform="translate(${svgW - 32}, 32)" pointer-events="none">`,
    `<circle r="16" fill="#fffdf9" stroke="#d5cab8" />`,
    `<polygon points="0,-11 4,3 0,0 -4,3" fill="#b85c38" />`,
    `<text y="-12" font-size="8" font-weight="700" fill="#b85c38" text-anchor="middle">N</text>`,
    `</g>`,
    `</svg>`
  );
  return parts.join('\n');
}

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function hexToLinearRgba(hex, alpha = 1) {
  const n = Number.parseInt(String(hex).replace('#', ''), 16);
  return [
    Number(srgbToLinear(((n >> 16) & 255) / 255).toFixed(5)),
    Number(srgbToLinear(((n >> 8) & 255) / 255).toFixed(5)),
    Number(srgbToLinear((n & 255) / 255).toFixed(5)),
    alpha
  ];
}

function fallbackCompileGlbBytes(norm) {
  const matDefs = {
    floor_wood: { hex: '#c4a887', rough: 0.78, ohKind: 'floor_wood' },
    floor_tile: { hex: '#d8cfc1', rough: 0.68, ohKind: 'floor_tile' },
    wall_plaster: { hex: '#f4eee3', rough: 0.92, ohKind: 'wall' },
    wall_cut_cap: { hex: '#d3cec1', rough: 0.94, ohKind: 'wall_cap' },
    door_wood: { hex: '#cdb496', rough: 0.76, ohKind: 'door' },
    window_frame: { hex: '#766b60', rough: 0.58, ohKind: 'frame' },
    window_glass: { hex: '#edf5f7', alpha: 0.26, rough: 0.15, blend: true, doubleSided: true, ohKind: 'glass' },
    furn_linen: { hex: '#dfd1be', rough: 0.92, ohKind: 'linen' },
    furn_linen_light: { hex: '#eee4d5', rough: 0.92, ohKind: 'linen_light' },
    furn_oatmeal: { hex: '#e6d9c6', rough: 0.94, ohKind: 'oatmeal' },
    furn_oak: { hex: '#c69d72', rough: 0.76, ohKind: 'oak' },
    furn_walnut: { hex: '#785035', rough: 0.74, ohKind: 'walnut' },
    furn_cabinet_ivory: { hex: '#e8dfd1', rough: 0.82, ohKind: 'cabinet' },
    furn_ceramic: { hex: '#f8f3eb', rough: 0.52, ohKind: 'ceramic' },
    furn_stone: { hex: '#ddd5ca', rough: 0.7, ohKind: 'stone' },
    furn_metal: { hex: '#bbb4ab', rough: 0.42, metal: 0.35, ohKind: 'metal' },
    furn_foliage: { hex: '#638252', rough: 0.88, ohKind: 'foliage' },
    luminaire_diffuser: { hex: '#fff8ec', alpha: 0.45, rough: 0.42, blend: true, ohKind: 'luminaire' }
  };

  const makeGroup = (name) => ({ name, buckets: new Map() });
  const getBucket = (group, matKey) => {
    let b = group.buckets.get(matKey);
    if (!b) {
      b = { positions: [], normals: [], facades: [], indices: [] };
      group.buckets.set(matKey, b);
    }
    return b;
  };

  const addBox = (group, matKey, topMatKey, cx, cy, cz, sx, sy, sz, rotRad = 0, facadeId = -1) => {
    const hx = sx * 0.5;
    const hy = sy * 0.5;
    const hz = sz * 0.5;
    const cos = Math.cos(rotRad);
    const sin = Math.sin(rotRad);
    const faces = [
      { mat: matKey, n: [1, 0, 0], v: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },
      { mat: matKey, n: [-1, 0, 0], v: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },
      { mat: topMatKey || matKey, n: [0, 1, 0], v: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]] },
      { mat: matKey, n: [0, -1, 0], v: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] },
      { mat: matKey, n: [0, 0, 1], v: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
      { mat: matKey, n: [0, 0, -1], v: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] }
    ];
    for (const face of faces) {
      const b = getBucket(group, face.mat);
      const base = b.positions.length / 3;
      const nx = face.n[0] * cos - face.n[2] * sin;
      const ny = face.n[1];
      const nz = face.n[0] * sin + face.n[2] * cos;
      for (const [vx, vy, vz] of face.v) {
        b.positions.push(cx + vx * cos - vz * sin, cy + vy, cz + vx * sin + vz * cos);
        b.normals.push(nx, ny, nz);
        b.facades.push(facadeId);
      }
      b.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  };

  // Assign up to 4 exterior cardinal facades (N=0, E=1, S=2, W=3)
  const facadeDirList = [];
  const facadeByDir = new Map();
  for (const seg of norm.wallSegments) {
    if (seg.kind !== 'exterior') {
      seg.facadeId = -1;
      continue;
    }
    const key = `${seg.normal[0]},${seg.normal[1]}`;
    if (!facadeByDir.has(key)) {
      const id = facadeDirList.length;
      facadeByDir.set(key, id);
      facadeDirList.push({
        id,
        outward: [seg.normal[0], seg.normal[1]],
        center: [(seg.p0[0] + seg.p1[0]) * 0.5, (seg.p0[1] + seg.p1[1]) * 0.5]
      });
    }
    seg.facadeId = facadeByDir.get(key);
  }

  const gFloors = makeGroup('BuildingFloors');
  const gWalls = makeGroup('BuildingWalls');
  const gOpenings = makeGroup('BuildingOpenings');
  const gFurniture = makeGroup('BuildingFurniture');
  const gLuminaires = makeGroup('BuildingLuminaires');

  for (const r of norm.rooms) {
    const matKey = r.floor_finish === 'tile' ? 'floor_tile' : 'floor_wood';
    addBox(gFloors, matKey, matKey, r.x + r.w * 0.5, -0.04, r.y + r.d * 0.5, r.w, 0.08, r.d, 0, -1);
  }

  const wallH = norm.wall.height || 2.8;
  const opsBySeg = new Map();
  for (const op of norm.openings) {
    const list = opsBySeg.get(op.segmentId) || [];
    list.push(op);
    opsBySeg.set(op.segmentId, list);
  }

  for (const seg of norm.wallSegments) {
    const rot = Math.atan2(seg.dir[1], seg.dir[0]);
    const ops = (opsBySeg.get(seg.id) || []).slice().sort((a, b) => a.offset - b.offset);
    let cur = 0;

    const addWallSpan = (t0, t1, y0, y1) => {
      const len = t1 - t0;
      const h = y1 - y0;
      if (len <= 0.01 || h <= 0.01) return;
      const tm = (t0 + t1) * 0.5;
      const cx = seg.p0[0] + seg.dir[0] * tm;
      const cz = seg.p0[1] + seg.dir[1] * tm;
      addBox(gWalls, 'wall_plaster', 'wall_cut_cap', cx, y0 + h * 0.5, cz, len, h, seg.thickness, rot, seg.facadeId);
    };

    for (const op of ops) {
      if (op.offset > cur + 0.01) {
        addWallSpan(cur, op.offset, 0, wallH);
      }
      const opEnd = Math.min(seg.length, op.offset + op.width);
      if (op.sill > 0.02) {
        addWallSpan(op.offset, opEnd, 0, op.sill);
      }
      const topY = op.sill + op.height;
      if (wallH - topY > 0.02) {
        addWallSpan(op.offset, opEnd, topY, wallH);
      }

      const tm = (op.offset + opEnd) * 0.5;
      const cx = seg.p0[0] + seg.dir[0] * tm;
      const cz = seg.p0[1] + seg.dir[1] * tm;
      if (op.type === 'window' || op.type === 'french_window' || op.type === 'bay_window') {
        addBox(gOpenings, 'window_glass', 'window_glass', cx, op.sill + op.height * 0.5, cz, op.width, op.height, 0.03, rot, seg.facadeId);
        addBox(gOpenings, 'window_frame', 'window_frame', cx, op.sill + 0.02, cz, op.width, 0.04, seg.thickness * 0.6, rot, seg.facadeId);
      } else if (op.type === 'door' || op.type === 'sliding') {
        addBox(gOpenings, 'door_wood', 'door_wood', cx, op.height * 0.5, cz, op.width * 0.96, op.height, 0.045, rot, -1);
      }
      cur = Math.max(cur, opEnd);
    }
    if (seg.length > cur + 0.01) {
      addWallSpan(cur, seg.length, 0, wallH);
    }
  }

  for (const f of norm.furniture) {
    const rot = ((f.rot_deg || 0) * Math.PI) / 180;
    const baseH = f.height;
    addBox(gFurniture, f.mat || 'furn_linen', f.mat || 'furn_linen', f.x, f.elevation + baseH * 0.5, f.y, f.width, baseH, f.depth, rot, -1);
  }

  for (const lampItem of norm.lights) {
    const [lx, ly, lz] = lampItem.position;
    addBox(gLuminaires, 'luminaire_diffuser', 'luminaire_diffuser', lx, ly, lz, 0.36, 0.05, 0.36, 0, -1);
  }

  const groups = [gFloors, gWalls, gOpenings, gFurniture, gLuminaires];
  const usedMats = [];
  const matIdxMap = new Map();
  for (const g of groups) {
    for (const [mk, b] of g.buckets.entries()) {
      if (b.indices.length > 0 && !matIdxMap.has(mk)) {
        matIdxMap.set(mk, usedMats.length);
        usedMats.push(mk);
      }
    }
  }

  const gltfMaterials = usedMats.map((mk) => {
    const d = matDefs[mk] || matDefs.furn_linen;
    const m = {
      name: mk,
      pbrMetallicRoughness: {
        baseColorFactor: hexToLinearRgba(d.hex, d.alpha ?? 1),
        metallicFactor: d.metal ?? 0,
        roughnessFactor: d.rough ?? 0.85
      },
      extras: { ohKind: d.ohKind || mk }
    };
    if (d.blend) m.alphaMode = 'BLEND';
    if (d.doubleSided) m.doubleSided = true;
    return m;
  });

  const binParts = [];
  let byteOffset = 0;
  const bufferViews = [];
  const accessors = [];
  const meshes = [];
  const nodes = [];
  const rootNodes = [];

  const pushBytes = (typedArr, target) => {
    const u8 = new Uint8Array(typedArr.buffer, typedArr.byteOffset, typedArr.byteLength);
    const pad = (4 - (u8.byteLength % 4)) % 4;
    const idx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: u8.byteLength,
      ...(target ? { target } : {})
    });
    binParts.push(u8);
    if (pad > 0) binParts.push(new Uint8Array(pad));
    byteOffset += u8.byteLength + pad;
    return idx;
  };

  for (const g of groups) {
    const childNodes = [];
    for (const [mk, b] of g.buckets.entries()) {
      if (b.indices.length === 0) continue;
      const posF32 = new Float32Array(b.positions);
      const normF32 = new Float32Array(b.normals);
      const facF32 = new Float32Array(b.facades);
      const vCount = posF32.length / 3;
      const idxArr = vCount > 65535 ? new Uint32Array(b.indices) : new Uint16Array(b.indices);

      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      let minF = Infinity, maxF = -Infinity;
      for (let i = 0; i < vCount; i++) {
        const px = posF32[i * 3];
        const py = posF32[i * 3 + 1];
        const pz = posF32[i * 3 + 2];
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (pz < minZ) minZ = pz;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
        if (pz > maxZ) maxZ = pz;
        if (facF32[i] < minF) minF = facF32[i];
        if (facF32[i] > maxF) maxF = facF32[i];
      }

      const posView = pushBytes(posF32, 34962);
      const normView = pushBytes(normF32, 34962);
      const facView = pushBytes(facF32, 34962);
      const idxView = pushBytes(idxArr, 34963);

      const posAcc = accessors.length;
      accessors.push({ bufferView: posView, componentType: 5126, count: vCount, type: 'VEC3', min: [minX, minY, minZ], max: [maxX, maxY, maxZ] });
      const normAcc = accessors.length;
      accessors.push({ bufferView: normView, componentType: 5126, count: vCount, type: 'VEC3' });
      const facAcc = accessors.length;
      accessors.push({ bufferView: facView, componentType: 5126, count: vCount, type: 'SCALAR', min: [minF], max: [maxF] });
      const idxAcc = accessors.length;
      accessors.push({ bufferView: idxView, componentType: vCount > 65535 ? 5125 : 5123, count: idxArr.length, type: 'SCALAR' });

      const ohKind = matDefs[mk]?.ohKind || mk;
      const meshIdx = meshes.length;
      meshes.push({
        name: `${g.name}_${mk}`,
        primitives: [{ attributes: { POSITION: posAcc, NORMAL: normAcc, _FACADE: facAcc }, indices: idxAcc, material: matIdxMap.get(mk), mode: 4 }],
        extras: { ohKind }
      });
      const nodeIdx = nodes.length;
      nodes.push({ name: `${g.name}_${mk}`, mesh: meshIdx, extras: { ohKind } });
      childNodes.push(nodeIdx);
    }
    if (childNodes.length > 0) {
      const gIdx = nodes.length;
      nodes.push({ name: g.name, children: childNodes });
      rootNodes.push(gIdx);
    }
  }

  const roomIdxById = new Map(norm.rooms.map((r, i) => [r.id, i + 1]));
  const segById = new Map(norm.wallSegments.map((s) => [s.id, s]));
  const windowsMeta = [];
  for (const op of norm.openings) {
    if (op.type !== 'window' && op.type !== 'french_window' && op.type !== 'bay_window') continue;
    const seg = segById.get(op.segmentId);
    if (!seg) continue;
    const tm = op.offset + op.width * 0.5;
    const rIdx = roomIdxById.get(op.room) || 1;
    windowsMeta.push({
      id: op.id,
      roomId: op.room,
      roomIndex: rIdx,
      recipientRoomIndices: [rIdx],
      type: op.type,
      center: [round2(seg.p0[0] + seg.dir[0] * tm), round2(op.sill + op.height * 0.5), round2(seg.p0[1] + seg.dir[1] * tm)],
      outwardNormal: [seg.normal[0], 0, seg.normal[1]],
      tangent: [seg.dir[0], 0, seg.dir[1]],
      width: op.width,
      sill: op.sill,
      top: round2(op.sill + op.height),
      curtainId: null
    });
  }

  const extPad = (norm.wall.exterior_thickness || 0.24) * 0.5;
  const minX = round2(norm.bounds.minX - extPad);
  const minZ = round2(norm.bounds.minY - extPad);
  const maxX = round2(norm.bounds.maxX + extPad);
  const maxZ = round2(norm.bounds.maxY + extPad);

  const metadata = {
    schemaVersion: '1.0',
    title: norm.meta.title,
    bounds: {
      min: [minX, 0, minZ],
      max: [maxX, wallH, maxZ],
      paddedMin: [minX - 0.5, 0, minZ - 0.5],
      paddedMax: [maxX + 0.5, wallH, maxZ + 0.5]
    },
    maxHeight: wallH,
    cutHeight: norm.wall.cut_height || 2.82,
    northDeg: norm.north_deg || 0,
    transform: { units: 'm', axes: 'X=East,Y=Up,Z=South' },
    rooms: norm.rooms.map((r, i) => ({
      id: r.id,
      index: i + 1,
      name: r.name,
      type: r.type,
      polygon: r.polygon,
      center: [round2(r.x + r.w * 0.5), 0, round2(r.y + r.d * 0.5)],
      area: r.area,
      sillHeight: 0
    })),
    facades: facadeDirList,
    openPassages: [],
    windows: windowsMeta,
    curtains: [],
    lights: norm.lights.map((lampItem) => ({
      id: lampItem.id,
      name: lampItem.name,
      roomId: lampItem.room,
      roomIndex: roomIdxById.get(lampItem.room) || 1,
      kind: lampItem.kind,
      position: lampItem.position,
      target: lampItem.target,
      kelvin: lampItem.kelvin,
      intensity: lampItem.intensity,
      range: lampItem.range,
      angle: lampItem.angle,
      bounce: lampItem.bounce
    }))
  };

  const gltf = {
    asset: { version: '2.0', generator: 'ha-3d-floorplan-studio/2.0' },
    scene: 0,
    scenes: [{ name: 'HA3DHomeScene', nodes: rootNodes, extras: { ha3dHome: metadata } }],
    nodes,
    meshes,
    materials: gltfMaterials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: byteOffset }]
  };

  const jsonRaw = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
  const jsonLen = jsonRaw.byteLength + jsonPad;
  const totalLen = 12 + 8 + jsonLen + 8 + byteOffset;

  const out = new Uint8Array(totalLen);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, totalLen, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonRaw, 20);
  for (let i = 0; i < jsonPad; i++) out[20 + jsonRaw.byteLength + i] = 0x20;

  const binHeaderOffset = 20 + jsonLen;
  dv.setUint32(binHeaderOffset, byteOffset, true);
  dv.setUint32(binHeaderOffset + 4, 0x004e4942, true);
  let cursor = binHeaderOffset + 8;
  for (const chunk of binParts) {
    out.set(chunk, cursor);
    cursor += chunk.byteLength;
  }

  const hash = fnv1aHex(out).slice(0, 8);
  return {
    glbBytes: out,
    hash,
    metadata,
    stats: { byteLength: out.byteLength, rooms: norm.rooms.length }
  };
}

function fallbackPatchFloorplan(baseFloorplan, patch) {
  if (!baseFloorplan || typeof baseFloorplan !== 'object') {
    return { ok: false, floorplan: null, changes: [], errors: ['无效的原户型对象'] };
  }
  const doc = structuredClone(baseFloorplan);
  doc.rooms = Array.isArray(doc.rooms) ? doc.rooms : [];
  doc.openings = Array.isArray(doc.openings) ? doc.openings : [];
  doc.furniture = Array.isArray(doc.furniture) ? doc.furniture : [];
  doc.lights = Array.isArray(doc.lights) ? doc.lights : [];
  const changes = [];

  if (Array.isArray(patch?.remove_ids) && patch.remove_ids.length > 0) {
    const rm = new Set(patch.remove_ids);
    doc.rooms = doc.rooms.filter((x) => x && !rm.has(x.id));
    doc.openings = doc.openings.filter((x) => x && !rm.has(x.id));
    doc.furniture = doc.furniture.filter((x) => x && !rm.has(x.id));
    doc.lights = doc.lights.filter((x) => x && !rm.has(x.id));
    changes.push(`删除了 ${rm.size} 个元素`);
  }

  for (const col of ['rooms', 'openings', 'furniture', 'lights']) {
    if (!Array.isArray(patch?.[col])) continue;
    for (const item of patch[col]) {
      if (!item || typeof item !== 'object') continue;
      const idx = item.id ? doc[col].findIndex((x) => x && x.id === item.id) : -1;
      if (idx >= 0) {
        const merged = { ...doc[col][idx], ...structuredClone(item) };
        if (col === 'rooms' && item.rect !== undefined) delete merged.polygon;
        if (col === 'openings' && item.offset !== undefined) delete merged.align;
        if (col === 'furniture') {
          if (item.against === null) delete merged.against;
          if (item.facing === null) delete merged.facing;
        }
        doc[col][idx] = merged;
        changes.push(`更新了 ${col}:${item.id}`);
      } else {
        const copy = structuredClone(item);
        if (!copy.id) copy.id = `${col.slice(0, 4)}_${Date.now().toString(36)}_${doc[col].length + 1}`;
        doc[col].push(copy);
        changes.push(`新增了 ${col}:${copy.id}`);
      }
    }
  }

  if (patch?.title) {
    doc.meta = { ...(doc.meta || {}), title: String(patch.title) };
  }

  return { ok: true, floorplan: doc, changes, errors: [] };
}

function fallbackMatchEntities(rawPayload, floorplan) {
  const list = Array.isArray(rawPayload)
    ? rawPayload
    : Array.isArray(rawPayload?.entities)
      ? rawPayload.entities
      : [];
  const rooms = Array.isArray(floorplan?.rooms) ? floorplan.rooms : [];
  const lightsList = Array.isArray(floorplan?.lights) ? floorplan.lights : [];

  const bindings = {
    lights: {},
    switches: {},
    climates: {},
    curtains: {},
    sensors: {},
    room_sensors: {}
  };
  const unmatched = [];
  let matchedCount = 0;

  const findBestRoom = (entry) => {
    const text = `${entry.area || ''} ${entry.name || ''} ${entry.entity_id || ''}`.toLowerCase();
    // Prefer specific bathroom matches before master bedroom
    const sortedRooms = [...rooms].sort((a, b) => (b.name?.length || 0) - (a.name?.length || 0));
    for (const r of sortedRooms) {
      const rName = String(r.name || '').toLowerCase();
      const rId = String(r.id || '').toLowerCase();
      if ((rName && text.includes(rName)) || (rId && text.includes(rId))) return r;
    }
    for (const r of rooms) {
      if (r.type === 'living' && /客厅|客餐|横厅|living/.test(text)) return r;
      if (r.type === 'dining' && /餐厅|餐桌|dining/.test(text)) return r;
      if (r.type === 'kitchen' && /厨房|橱柜|kitchen/.test(text)) return r;
      if (r.type === 'balcony' && /阳台|balcony/.test(text)) return r;
      if (r.type === 'bath' && /卫|浴|厕|bath|toilet/.test(text)) return r;
      if (r.type === 'study' && /书房|study/.test(text)) return r;
      if (r.type === 'bedroom' && /主卧|master/.test(text) && /主卧|master/i.test(`${r.name} ${r.id}`)) return r;
      if (r.type === 'bedroom' && /次卧|second|卧|bedroom/.test(text)) return r;
    }
    return null;
  };

  const usedLightSlots = new Set();

  for (const raw of list) {
    if (!raw || typeof raw.entity_id !== 'string') continue;
    const entityId = raw.entity_id.trim();
    const dom = String(raw.domain || entityId.split('.')[0] || '').toLowerCase();
    if (!['light', 'switch', 'climate', 'cover', 'sensor', 'weather'].includes(dom)) continue;
    if (/indicator|backlight|child_lock|buzzer|指示灯|童锁|背光/i.test(`${entityId} ${raw.name || ''}`)) continue;

    if (dom === 'weather') {
      bindings.weather_entity = entityId;
      matchedCount++;
      continue;
    }

    const room = findBestRoom(raw);
    if (!room) {
      if (dom === 'sensor') {
        const dc = String(raw.device_class || '').toLowerCase();
        if (dc === 'temperature' && !bindings.sensors.temperature) {
          bindings.sensors.temperature = entityId;
          matchedCount++;
          continue;
        }
        if (dc === 'humidity' && !bindings.sensors.humidity) {
          bindings.sensors.humidity = entityId;
          matchedCount++;
          continue;
        }
      }
      unmatched.push(raw);
      continue;
    }

    if (dom === 'light' || dom === 'switch') {
      const roomSlot = lightsList.find((l) => l.room === room.id && !usedLightSlots.has(l.id));
      const slotKey = roomSlot ? roomSlot.id : `light_${room.id}_${Object.keys(bindings.lights).length + 1}`;
      usedLightSlots.add(slotKey);
      bindings.lights[slotKey] = {
        entity: entityId,
        name: String(raw.name || entityId)
      };
      matchedCount++;
    } else if (dom === 'climate') {
      if (!bindings.climates[room.id]) {
        bindings.climates[room.id] = { entity: entityId, name: String(raw.name || `${room.name}空调`) };
        matchedCount++;
      } else {
        unmatched.push(raw);
      }
    } else if (dom === 'cover') {
      const slotKey = `curtain_${room.id}`;
      bindings.curtains[slotKey] = { entity: entityId, name: String(raw.name || `${room.name}窗帘`) };
      matchedCount++;
    } else if (dom === 'sensor') {
      const dc = String(raw.device_class || '').toLowerCase();
      if (dc === 'temperature' || dc === 'humidity') {
        bindings.room_sensors[room.id] = bindings.room_sensors[room.id] || {};
        bindings.room_sensors[room.id][dc] = entityId;
        if (!bindings.sensors[dc]) bindings.sensors[dc] = entityId;
        matchedCount++;
      }
    }
  }

  return {
    bindings,
    summary: {
      total: list.length,
      matched: matchedCount,
      unmatched: unmatched.length
    },
    unmatched,
    yamlSnippet: ''
  };
}

/** 对外导出的统一工作台核心接口 */

export function parseForgiving(rawInput) {
  const coreRes = callCoreOrNull(coreParseForgiving, rawInput);
  if (coreRes) {
    const r = coreRes.value || {};
    const errors = normalizeErrorList(r.errors || []);
    return {
      ok: Boolean(r.ok && r.floorplan),
      floorplan: r.floorplan || null,
      format: r.format || 'compact',
      warnings: Array.isArray(r.warnings) ? r.warnings : [],
      errors,
      fixPrompt: r.fixPrompt || (!r.ok ? formatFixPrompt(errors, String(rawInput ?? '')) : '')
    };
  }
  return fallbackParseForgiving(rawInput);
}

export function toCompactText(floorplan) {
  const coreRes = callCoreOrNull(coreToCompactText, floorplan);
  if (coreRes && typeof coreRes.value === 'string') {
    return coreRes.value;
  }
  return fallbackFloorplanToCompactText(floorplan);
}

export function validateFloorplan(floorplan, opts = { autoFix: true }) {
  const coreRes = callCoreOrNull(coreValidate, floorplan, opts);
  if (coreRes) {
    const r = coreRes.value || {};
    return {
      ok: Boolean(r.ok && r.normalized),
      normalized: r.normalized || null,
      floorplan: r.fixedDoc || r.floorplan || floorplan,
      errors: normalizeErrorList(r.errors || r.diagnostics?.filter((d) => d.level === 'error') || []),
      warnings: Array.isArray(r.warnings) ? r.warnings : [],
      fixes: Array.isArray(r.fixes) ? r.fixes : Array.isArray(r.auto_fixes) ? r.auto_fixes : [],
      stats: r.stats || r.summary || {}
    };
  }
  return fallbackValidateFloorplan(floorplan, opts);
}

export function compileToGlbBytes(normalizedFloorplan, opts = {}) {
  const coreRes = callCoreOrNull(coreCompileGlbBytes, normalizedFloorplan, opts);
  if (coreRes && coreRes.value) {
    const r = coreRes.value;
    const rawBytes = r.glbBytes || r.buffer;
    const glbBytes =
      rawBytes instanceof Uint8Array
        ? rawBytes
        : rawBytes instanceof ArrayBuffer
          ? new Uint8Array(rawBytes)
          : new Uint8Array(rawBytes || []);
    return {
      glbBytes,
      hash: String(r.hash || r.hash8 || fnv1aHex(glbBytes).slice(0, 8)),
      metadata: r.metadata || null,
      stats: r.stats || {}
    };
  }
  return fallbackCompileGlbBytes(normalizedFloorplan);
}

export function compileRawFloorplan(rawInput, opts = { autoFix: true }) {
  const coreRes = callCoreOrNull(coreCompileRaw, rawInput, opts);
  if (coreRes && coreRes.value) {
    return coreRes.value;
  }
  const parsed = parseForgiving(rawInput);
  if (!parsed.ok) return parsed;
  const validated = validateFloorplan(parsed.floorplan, opts);
  if (!validated.ok) {
    return {
      ok: false,
      warnings: [...parsed.warnings, ...validated.warnings],
      errors: validated.errors,
      fixPrompt: formatFixPrompt(validated.errors, String(rawInput ?? ''))
    };
  }
  const compiled = compileToGlbBytes(validated.normalized, opts);
  return {
    ok: true,
    glbBytes: compiled.glbBytes,
    hash: compiled.hash,
    normalized: validated.normalized,
    floorplan: validated.floorplan,
    metadata: compiled.metadata,
    warnings: [...parsed.warnings, ...validated.warnings],
    fixes: validated.fixes,
    errors: [],
    fixPrompt: ''
  };
}

export function patchFloorplan(floorplan, patch) {
  const coreRes = callCoreOrNull(corePatchFloorplan, floorplan, patch);
  if (coreRes && coreRes.value) {
    const r = coreRes.value;
    return {
      ok: r.ok !== false && Boolean(r.floorplan),
      floorplan: r.floorplan || floorplan,
      changes: Array.isArray(r.changes) ? r.changes : [],
      errors: normalizeErrorList(r.errors || [])
    };
  }
  return fallbackPatchFloorplan(floorplan, patch);
}

export function renderSvg(normalizedFloorplan, opts = {}) {
  const coreRes = callCoreOrNull(coreRenderSvg, normalizedFloorplan, opts);
  if (coreRes && typeof coreRes.value === 'string' && coreRes.value.includes('<svg')) {
    return coreRes.value;
  }
  return fallbackRenderSvg(normalizedFloorplan);
}

export function matchEntities(rawEntities, floorplan) {
  const coreRes = callCoreOrNull(coreMatchEntities, rawEntities, floorplan);
  if (coreRes && coreRes.value) {
    return coreRes.value;
  }
  return fallbackMatchEntities(rawEntities, floorplan);
}
