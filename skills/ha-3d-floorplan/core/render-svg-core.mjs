/**
 * 同构纯 JS 二维建筑蓝图 SVG 渲染器（防 XSS 转义，注入 data-room-id / data-opening-id / data-furniture-id 拖拽拾取锚点）。
 * 既支持直接传入 `normalizedFloorplan`，也兼容传入 `validateFloorplanCore` 结果对象或原始户型对象。
 */
import { polygonLabelPoint } from './geometry-2d.mjs';
import { validateFloorplanCore } from './validate-core.mjs';

const ROOM_FILL_PALETTE = {
  living: '#f6efe4',
  dining: '#f4ece0',
  bedroom: '#f2e8dc',
  study: '#efe6da',
  kitchen: '#ebe6de',
  bath: '#e6e5e1',
  balcony: '#efeae0',
  bay: '#f7f1e6',
  corridor: '#f1eadf',
  storage: '#eae3d8'
};

const FURNITURE_SHORT_LABELS = Object.freeze({
  sofa_3seat: '沙发',
  sofa_l_shape: 'L沙发',
  coffee_table: '茶几',
  tv_cabinet: '电视柜',
  tv_wall_cabinet: '电视柜',
  dining_table_4: '餐桌',
  dining_table_6: '大餐桌',
  bed_double: '双人床',
  bed_single: '单人床',
  nightstand: '床头柜',
  wardrobe: '衣柜',
  wardrobe_full: '通顶衣柜',
  wardrobe_sliding: '移门衣柜',
  desk: '书桌',
  chair: '',
  kitchen_counter: '橱柜',
  kitchen_l_counter: 'L橱柜',
  kitchen_u_counter: 'U橱柜',
  kitchen_wall_cabinet: '吊柜',
  kitchen_island: '岛台',
  fridge: '冰箱',
  washer: '洗衣机',
  washer_dryer_tower: '洗烘塔',
  water_heater_wall: '热水器',
  vanity: '浴室柜',
  toilet: '马桶',
  shower_glass: '淋浴房',
  rug_rect: '',
  plant_potted: '绿植',
  shoe_cabinet: '鞋柜',
  entry_bench: '换鞋凳',
  sideboard_cabinet: '餐边柜',
  study_bookcase: '书柜',
  bay_window_cushion: '飘窗垫',
  curtain_pelmet: '',
  ac_wall_unit: '挂机空调',
  ac_floor_unit: '柜机空调'
});

function resolveReferenceUnderlayCalib(calib) {
  if (!calib || typeof calib !== 'object') return null;
  if (Number.isFinite(calib.width) && Number.isFinite(calib.height) && calib.width > 0 && calib.height > 0) {
    return {
      x: Number.isFinite(calib.x) ? calib.x : 0,
      y: Number.isFinite(calib.y) ? calib.y : 0,
      width: calib.width,
      height: calib.height,
      opacity: Number.isFinite(calib.opacity) ? Math.max(0.05, Math.min(0.95, calib.opacity)) : 0.38
    };
  }
  if (
    Array.isArray(calib.image_px) &&
    calib.image_px.length >= 2 &&
    Number.isFinite(calib.image_px[0]) &&
    Number.isFinite(calib.image_px[1]) &&
    Array.isArray(calib.origin_px) &&
    calib.origin_px.length >= 2 &&
    Number.isFinite(calib.origin_px[0]) &&
    Number.isFinite(calib.origin_px[1]) &&
    Number.isFinite(calib.px_per_m) &&
    calib.px_per_m > 0
  ) {
    const ppm = calib.px_per_m;
    return {
      x: -calib.origin_px[0] / ppm,
      y: -calib.origin_px[1] / ppm,
      width: calib.image_px[0] / ppm,
      height: calib.image_px[1] / ppm,
      opacity: Number.isFinite(calib.opacity) ? Math.max(0.05, Math.min(0.95, calib.opacity)) : 0.38
    };
  }
  return null;
}

export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeImageHref(rawHref) {
  if (typeof rawHref !== 'string') return null;
  const trimmed = rawHref.trim();
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return null;
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  if (/^[\/\\]{2}/.test(trimmed)) {
    return null;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

/**
 * 渲染二维户型 SVG 字符串（带完整拖拽拾取属性）。
 * @param {object} input - `normalizedFloorplan`、`validationResult` 或原始 `floorplan` 对象
 * @param {{ rawDoc?: object }} [opts]
 */
export function renderSvgCore(input, opts = {}) {
  const rawDoc = opts && typeof opts === 'object' && 'rawDoc' in opts ? opts.rawDoc : null;

  let norm = null;
  let diagnostics = [];
  let totalArea = 0;

  if (input && typeof input === 'object') {
    if ('normalized' in input || 'diagnostics' in input) {
      norm = input.normalized || null;
      diagnostics = input.diagnostics || [];
      totalArea = input.summary?.total_area_m2 ?? 0;
    } else if (Array.isArray(input.wallSegments) && Array.isArray(input.rooms) && input.bounds) {
      norm = input;
      totalArea = Number(input.rooms.reduce((acc, r) => acc + (r.area || 0), 0).toFixed(2));
    } else if (Array.isArray(input.rooms)) {
      const val = validateFloorplanCore(input, { autoFix: true });
      norm = val.normalized;
      diagnostics = val.diagnostics || [];
      totalArea = val.summary?.total_area_m2 ?? 0;
    }
  }

  if (!norm) {
    return renderErrorFallbackSvg(diagnostics, rawDoc);
  }

  if (!totalArea && Array.isArray(norm.rooms)) {
    totalArea = Number(norm.rooms.reduce((acc, r) => acc + (r.area || 0), 0).toFixed(2));
  }

  const {
    bounds,
    rooms = [],
    wallSegments = [],
    openings = [],
    furniture = [],
    lights = [],
    curtains = [],
    north_deg = 0,
    meta,
    source
  } = norm;

  const padM = 1.4;
  const pxPerM = 64;
  const headerH = 66;
  const footerH = 44;

  const worldMinX = Math.floor((bounds.minX - padM) * 2) / 2;
  const worldMinY = Math.floor((bounds.minY - padM) * 2) / 2;
  const worldMaxX = Math.ceil((bounds.maxX + padM) * 2) / 2;
  const worldMaxY = Math.ceil((bounds.maxY + padM) * 2) / 2;

  const planW = Math.max(320, Math.round((worldMaxX - worldMinX) * pxPerM));
  const planH = Math.max(260, Math.round((worldMaxY - worldMinY) * pxPerM));
  const rawContentW = Math.max(680, planW + 56);
  const rawContentH = planH + headerH + footerH + 16;
  const canvasSize = Math.max(rawContentW, rawContentH);
  const svgW = canvasSize;
  const svgH = canvasSize;
  const offsetX = Math.round((svgW - planW) * 0.5);
  const offsetY = Math.round(headerH + (svgH - headerH - footerH - planH) * 0.5);

  const sx = (x) => Number((offsetX + (x - worldMinX) * pxPerM).toFixed(2));
  const sy = (y) => Number((offsetY + (y - worldMinY) * pxPerM).toFixed(2));

  const parts = [];
  parts.push(
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}" data-px-per-m="${pxPerM}" data-world-min-x="${worldMinX}" data-world-min-y="${worldMinY}" data-offset-x="${offsetX}" data-offset-y="${offsetY}" font-family="-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif">`,
    `  <rect width="${svgW}" height="${svgH}" fill="#fbf8f3" />`
  );

  const safeTitle = escapeXml(meta?.title || 'HA 3D Floorplan');
  parts.push(
    `  <g id="header">`,
    `    <text x="24" y="32" font-size="18" font-weight="600" fill="#2f3a36">${safeTitle}</text>`,
    `    <text x="24" y="52" font-size="12" fill="#6e685f">2D 拓扑校验蓝图 · ${rooms.length} 个空间 · 总计 ${totalArea.toFixed(2)} m² · 网格 1.0m / 0.5m</text>`,
    `  </g>`
  );

  parts.push(
    `  <rect x="${offsetX}" y="${offsetY}" width="${planW}" height="${planH}" fill="#fffdf9" stroke="#dfd6c7" stroke-width="1" rx="6" />`
  );

  const safeHref = sanitizeImageHref(source?.image);
  const resolvedCalib = safeHref ? resolveReferenceUnderlayCalib(source?.calib) : null;
  if (safeHref && resolvedCalib) {
    const imgX = sx(resolvedCalib.x);
    const imgY = sy(resolvedCalib.y);
    const imgW = Number((resolvedCalib.width * pxPerM).toFixed(2));
    const imgH = Number((resolvedCalib.height * pxPerM).toFixed(2));
    parts.push(
      `  <image id="reference-underlay" href="${escapeXml(safeHref)}" x="${imgX}" y="${imgY}" width="${imgW}" height="${imgH}" opacity="${resolvedCalib.opacity}" preserveAspectRatio="none" />`
    );
  }

  parts.push(`  <g id="grid">`);
  for (let gx = worldMinX; gx <= worldMaxX + 1e-6; gx += 0.5) {
    const px = sx(gx);
    const isMajor = Math.abs(gx - Math.round(gx)) < 1e-4;
    parts.push(
      `    <line x1="${px}" y1="${offsetY}" x2="${px}" y2="${offsetY + planH}" stroke="${isMajor ? '#e6ded0' : '#f1ece2'}" stroke-width="${isMajor ? '1' : '0.7'}" ${isMajor ? '' : 'stroke-dasharray="3,3"'} />`
    );
    if (isMajor && gx > worldMinX && gx < worldMaxX) {
      parts.push(
        `    <text x="${px}" y="${offsetY + 12}" font-size="9" fill="#a2998c" text-anchor="middle">${Math.round(gx)}m</text>`
      );
    }
  }
  for (let gy = worldMinY; gy <= worldMaxY + 1e-6; gy += 0.5) {
    const py = sy(gy);
    const isMajor = Math.abs(gy - Math.round(gy)) < 1e-4;
    parts.push(
      `    <line x1="${offsetX}" y1="${py}" x2="${offsetX + planW}" y2="${py}" stroke="${isMajor ? '#e6ded0' : '#f1ece2'}" stroke-width="${isMajor ? '1' : '0.7'}" ${isMajor ? '' : 'stroke-dasharray="3,3"'} />`
    );
    if (isMajor && gy > worldMinY && gy < worldMaxY) {
      parts.push(
        `    <text x="${offsetX + 6}" y="${py - 3}" font-size="9" fill="#a2998c">${Math.round(gy)}m</text>`
      );
    }
  }
  parts.push(`  </g>`);

  // 房间填充层（注入 data-room-id）
  parts.push(`  <g id="rooms">`);
  for (const room of rooms) {
    const ptsAttr = room.polygon.map(([x, y]) => `${sx(x)},${sy(y)}`).join(' ');
    const fill = Object.hasOwn(ROOM_FILL_PALETTE, room.type) ? ROOM_FILL_PALETTE[room.type] : '#f4ede2';
    parts.push(
      `    <polygon data-room-id="${escapeXml(room.id)}" points="${ptsAttr}" fill="${fill}" fill-opacity="${safeHref ? '0.66' : '0.92'}" stroke="#d5c8b6" stroke-width="1" />`
    );
  }
  parts.push(`  </g>`);

  // 家具层（注入 data-furniture-id 与所属 data-room-id）
  if (furniture.length > 0) {
    parts.push(`  <g id="furniture" opacity="0.88">`);
    for (const item of furniture) {
      const pts = item.obb.map(([x, y]) => `${sx(x)},${sy(y)}`).join(' ');
      const isRug = item.preset === 'rug_rect';
      const safeFurnId = escapeXml(item.id);
      parts.push(
        `    <g data-furniture-id="${safeFurnId}" data-room-id="${escapeXml(item.room)}" data-x="${item.x}" data-y="${item.y}" data-rot-deg="${item.rot_deg || 0}">`,
        `      <polygon data-furniture-id="${safeFurnId}" data-facing="${escapeXml(item.facing || '')}" points="${pts}" fill="${isRug ? '#eadfce' : '#dfceb7'}" stroke="${isRug ? '#cbbba3' : '#9c866d'}" stroke-width="${isRug ? '0.8' : '1.05'}" ${isRug ? 'stroke-dasharray="4,2"' : ''} />`
      );
      if (!isRug && item.obb.length === 4) {
        const fx0 = sx(item.obb[3][0]);
        const fy0 = sy(item.obb[3][1]);
        const fx1 = sx(item.obb[2][0]);
        const fy1 = sy(item.obb[2][1]);
        parts.push(
          `      <line x1="${fx0}" y1="${fy0}" x2="${fx1}" y2="${fy1}" stroke="#7b5634" stroke-width="2.3" stroke-linecap="round" />`
        );

        const rad = ((item.rot_deg || 0) * Math.PI) / 180;
        const fdx = -Math.sin(rad);
        const fdy = Math.cos(rad);
        const pdx = -fdy;
        const pdy = fdx;
        const mx = (fx0 + fx1) * 0.5;
        const my = (fy0 + fy1) * 0.5;
        const arrowLen = Math.min(6.5, Math.max(4.2, item.depth * pxPerM * 0.24));
        const arrowHalfW = Math.min(4.6, Math.max(2.8, item.width * pxPerM * 0.16));
        const tipX = (mx + fdx * (arrowLen * 0.55)).toFixed(2);
        const tipY = (my + fdy * (arrowLen * 0.55)).toFixed(2);
        const b1X = (mx - fdx * (arrowLen * 0.45) + pdx * arrowHalfW).toFixed(2);
        const b1Y = (my - fdy * (arrowLen * 0.45) + pdy * arrowHalfW).toFixed(2);
        const b2X = (mx - fdx * (arrowLen * 0.45) - pdx * arrowHalfW).toFixed(2);
        const b2Y = (my - fdy * (arrowLen * 0.45) - pdy * arrowHalfW).toFixed(2);
        parts.push(
          `      <polygon data-furniture-arrow="${safeFurnId}" points="${tipX},${tipY} ${b1X},${b1Y} ${b2X},${b2Y}" fill="#7b5634" />`
        );

        const shortLabel = Object.hasOwn(FURNITURE_SHORT_LABELS, item.preset)
          ? FURNITURE_SHORT_LABELS[item.preset]
          : '';
        const minSidePx = Math.min(item.width, item.depth) * pxPerM;
        const maxSidePx = Math.max(item.width, item.depth) * pxPerM;
        if (shortLabel && minSidePx >= 19 && maxSidePx >= 26) {
          const backShift = Math.min(16, item.depth * pxPerM * 0.16);
          const cx = (sx(item.x) - fdx * backShift).toFixed(2);
          const cy = (sy(item.y) - fdy * backShift + 2.8).toFixed(2);
          const fontSize = minSidePx < 28 ? '7.5' : '8.2';
          parts.push(
            `      <text x="${cx}" y="${cy}" font-size="${fontSize}" font-weight="500" fill="#5b4632" text-anchor="middle" paint-order="stroke" stroke="#dfceb7" stroke-width="2.2" stroke-linejoin="round">${escapeXml(shortLabel)}</text>`
          );
        }
      }
      parts.push(`    </g>`);
    }
    parts.push(`  </g>`);
  }

  const segById = new Map(wallSegments.map((s) => [s.id, s]));
  const openingsBySeg = new Map();
  for (const op of openings) {
    const list = openingsBySeg.get(op.segmentId) || [];
    list.push(op);
    openingsBySeg.set(op.segmentId, list);
  }

  parts.push(`  <g id="walls" stroke-linecap="square">`);
  for (const seg of wallSegments) {
    const strokeW = Math.max(3, Number((seg.thickness * pxPerM).toFixed(1)));
    const ops = (openingsBySeg.get(seg.id) || []).slice().sort((a, b) => a.offset - b.offset);
    let cursor = 0;
    const solidSpans = [];
    for (const op of ops) {
      if (op.offset > cursor + 0.01) {
        solidSpans.push([cursor, op.offset]);
      }
      cursor = Math.max(cursor, op.offset + op.width);
    }
    if (seg.length > cursor + 0.01) {
      solidSpans.push([cursor, seg.length]);
    }

    for (const [t0, t1] of solidSpans) {
      const x0 = sx(seg.p0[0] + seg.dir[0] * t0);
      const y0 = sy(seg.p0[1] + seg.dir[1] * t0);
      const x1 = sx(seg.p0[0] + seg.dir[0] * t1);
      const y1 = sy(seg.p0[1] + seg.dir[1] * t1);
      parts.push(
        `    <line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="${seg.kind === 'exterior' ? '#4a433b' : '#6e6459'}" stroke-width="${strokeW}" />`
      );
    }
  }
  parts.push(`  </g>`);

  // 门窗开口层（注入 data-opening-id 供 2D 画布沿墙拖拽）
  parts.push(`  <g id="openings">`);
  for (const op of openings) {
    const seg = segById.get(op.segmentId);
    if (!seg) continue;
    const pStart = [
      seg.p0[0] + seg.dir[0] * op.offset,
      seg.p0[1] + seg.dir[1] * op.offset
    ];
    const pEnd = [
      seg.p0[0] + seg.dir[0] * (op.offset + op.width),
      seg.p0[1] + seg.dir[1] * (op.offset + op.width)
    ];
    const x0 = sx(pStart[0]);
    const y0 = sy(pStart[1]);
    const x1 = sx(pEnd[0]);
    const y1 = sy(pEnd[1]);
    const safeOpId = escapeXml(op.id);

    parts.push(
      `    <g data-opening-id="${safeOpId}" data-opening-type="${escapeXml(op.type)}" data-segment-id="${escapeXml(seg.id)}" data-offset="${op.offset}" data-width="${op.width}">`,
      `      <line data-opening-id="${safeOpId}" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="transparent" stroke-width="14" />`
    );

    if (op.type === 'window' || op.type === 'bay_window' || op.type === 'french_window') {
      const nx = seg.normal[0] * 3.2;
      const ny = seg.normal[1] * 3.2;
      parts.push(
        `      <line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="#f9fdff" stroke-width="6" />`,
        `      <line x1="${(x0 + nx).toFixed(2)}" y1="${(y0 + ny).toFixed(2)}" x2="${(x1 + nx).toFixed(2)}" y2="${(y1 + ny).toFixed(2)}" stroke="#4c7c96" stroke-width="1.5" />`,
        `      <line x1="${(x0 - nx).toFixed(2)}" y1="${(y0 - ny).toFixed(2)}" x2="${(x1 - nx).toFixed(2)}" y2="${(y1 - ny).toFixed(2)}" stroke="#4c7c96" stroke-width="1.5" />`
      );
    } else if (op.type === 'sliding') {
      const mx = (x0 + x1) * 0.5;
      const my = (y0 + y1) * 0.5;
      const nx = seg.normal[0] * 2.2;
      const ny = seg.normal[1] * 2.2;
      parts.push(
        `      <line x1="${(x0 + nx).toFixed(2)}" y1="${(y0 + ny).toFixed(2)}" x2="${(mx + nx + seg.dir[0] * 6).toFixed(2)}" y2="${(my + ny + seg.dir[1] * 6).toFixed(2)}" stroke="#8a6d4b" stroke-width="2" />`,
        `      <line x1="${(mx - nx - seg.dir[0] * 6).toFixed(2)}" y1="${(my - ny - seg.dir[1] * 6).toFixed(2)}" x2="${(x1 - nx).toFixed(2)}" y2="${(y1 - ny).toFixed(2)}" stroke="#8a6d4b" stroke-width="2" />`
      );
    } else if (op.type === 'open') {
      parts.push(
        `      <line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="#b8ab99" stroke-width="1.3" stroke-dasharray="4,4" />`
      );
    } else {
      const rightSwing =
        typeof op.hingeAtEnd === 'boolean' ? op.hingeAtEnd : String(op.swing || '').includes('right');
      const hinge = rightSwing ? pEnd : pStart;
      const latch = rightSwing ? pStart : pEnd;
      const swingSign =
        typeof op.swingNormalSign === 'number'
          ? op.swingNormalSign
          : String(op.swing || '').startsWith('out')
            ? 1
            : -1;
      const tip = [
        hinge[0] + seg.normal[0] * swingSign * op.width,
        hinge[1] + seg.normal[1] * swingSign * op.width
      ];
      const hx = sx(hinge[0]);
      const hy = sy(hinge[1]);
      const lx = sx(latch[0]);
      const ly = sy(latch[1]);
      const tx = sx(tip[0]);
      const ty = sy(tip[1]);
      const rPx = Number((op.width * pxPerM).toFixed(2));
      const cross = (tx - hx) * (ly - hy) - (ty - hy) * (lx - hx);
      const sweep = cross >= 0 ? 1 : 0;
      parts.push(
        `      <line x1="${hx}" y1="${hy}" x2="${tx}" y2="${ty}" stroke="#8c6843" stroke-width="2.2" />`,
        `      <path d="M ${tx} ${ty} A ${rPx} ${rPx} 0 0 ${sweep} ${lx} ${ly}" fill="none" stroke="#b59876" stroke-width="1.2" stroke-dasharray="3,2" />`
      );
    }
    parts.push(`    </g>`);
  }
  parts.push(`  </g>`);

  if (curtains.length > 0 || lights.length > 0) {
    parts.push(`  <g id="fixtures">`);
    for (const c of curtains) {
      parts.push(
        `    <line x1="${sx(c.start[0])}" y1="${sy(c.start[1])}" x2="${sx(c.end[0])}" y2="${sy(c.end[1])}" stroke="#9b8977" stroke-width="2.4" stroke-dasharray="5,2" />`
      );
    }
    for (const l of lights) {
      const lx = sx(l.position[0]);
      const lz = sy(l.position[2]);
      parts.push(
        `    <circle cx="${lx}" cy="${lz}" r="4.5" fill="#ffcf7d" fill-opacity="0.85" stroke="#c88d32" stroke-width="1.1" />`
      );
    }
    parts.push(`  </g>`);
  }

  parts.push(`  <g id="dimensions" font-size="9.5" fill="#6f6558" text-anchor="middle" paint-order="stroke" stroke="#fffdf9" stroke-width="2.8" stroke-linejoin="round">`);
  const placedDimLabels = [];
  for (const seg of wallSegments) {
    if (seg.length < 0.45) continue;
    const isShort = seg.length < 0.85;
    const mx = (seg.p0[0] + seg.p1[0]) * 0.5;
    const my = (seg.p0[1] + seg.p1[1]) * 0.5;
    const offsetSign = seg.kind === 'exterior' ? 1 : -1;
    const baseNormalDist = isShort ? 0.31 : 0.23;
    let lx = sx(mx + seg.normal[0] * baseNormalDist * offsetSign);
    let ly = sy(my + seg.normal[1] * baseNormalDist * offsetSign);

    for (let attempt = 0; attempt < 3; attempt++) {
      const hit = placedDimLabels.find(
        (prev) => Math.abs(prev.x - lx) < 28 && Math.abs(prev.y - ly) < 11
      );
      if (!hit) break;
      lx = Number((lx + seg.normal[0] * offsetSign * 11 + seg.dir[0] * 6).toFixed(2));
      ly = Number((ly + seg.normal[1] * offsetSign * 11 + seg.dir[1] * 6).toFixed(2));
    }
    placedDimLabels.push({ x: lx, y: ly });
    const fontAttr = isShort ? ' font-size="8"' : '';
    parts.push(
      `    <text x="${lx}" y="${(ly + 3).toFixed(2)}"${fontAttr}>${seg.length.toFixed(2)}m</text>`
    );
  }
  parts.push(`  </g>`);

  parts.push(`  <g id="room-labels" text-anchor="middle" paint-order="stroke" stroke="#fbf8f3" stroke-width="3.6" stroke-linejoin="round">`);
  for (const room of rooms) {
    const [cx, cy] = polygonLabelPoint(room.polygon);
    const px = sx(cx);
    const py = sy(cy);
    const safeName = escapeXml(room.name);
    const areaLine = room.declared_area
      ? `${room.area.toFixed(1)} m² (声明 ${Number(room.declared_area).toFixed(1)} m²)`
      : `${room.area.toFixed(1)} m²`;
    parts.push(
      `    <text data-room-label="${escapeXml(room.id)}" x="${px}" y="${(py - 3).toFixed(2)}" font-size="12.5" font-weight="600" fill="#2e3834">${safeName}</text>`,
      `    <text data-room-label="${escapeXml(room.id)}" x="${px}" y="${(py + 12).toFixed(2)}" font-size="10" fill="#70685d">${escapeXml(areaLine)}</text>`
    );
  }
  parts.push(`  </g>`);

  const compX = svgW - 52;
  const compY = 36;
  const rot = Number.isFinite(north_deg) ? north_deg : 0;
  parts.push(
    `  <g id="compass" transform="translate(${compX}, ${compY})">`,
    `    <circle cx="0" cy="0" r="20" fill="#fffdf9" stroke="#d5cab8" stroke-width="1.2" />`,
    `    <g transform="rotate(${rot})">`,
    `      <polygon points="0,-15 5,3 0,-1 -5,3" fill="#b85c38" />`,
    `      <polygon points="0,14 4,-1 0,2 -4,-1" fill="#bfb5a6" />`,
    `      <text x="0" y="-16.5" font-size="8.5" font-weight="700" fill="#b85c38" text-anchor="middle">N</text>`,
    `    </g>`,
    `  </g>`
  );

  const warnCount = diagnostics.filter((d) => d.level === 'warn').length;
  const barX = 24;
  const barY = svgH - 18;
  parts.push(
    `  <g id="footer">`,
    `    <line x1="${barX}" y1="${barY}" x2="${barX + pxPerM * 2}" y2="${barY}" stroke="#4a433b" stroke-width="2" />`,
    `    <line x1="${barX}" y1="${barY - 4}" x2="${barX}" y2="${barY + 4}" stroke="#4a433b" stroke-width="1.5" />`,
    `    <line x1="${barX + pxPerM}" y1="${barY - 3}" x2="${barX + pxPerM}" y2="${barY + 3}" stroke="#4a433b" stroke-width="1.2" />`,
    `    <line x1="${barX + pxPerM * 2}" y1="${barY - 4}" x2="${barX + pxPerM * 2}" y2="${barY + 4}" stroke="#4a433b" stroke-width="1.5" />`,
    `    <text x="${barX + pxPerM * 2 + 10}" y="${barY + 3}" font-size="11" fill="#5e574e">比例尺 2.0m · 朝向偏移 ${rot}° · ${warnCount ? `${warnCount} 条提示待确认` : '拓扑校验通过'}</text>`,
    `  </g>`
  );

  parts.push(`</svg>`);
  return parts.join('\n');
}

function renderErrorFallbackSvg(diagnostics, rawDoc) {
  const title = escapeXml(rawDoc?.meta?.title || '户型拓扑校验未通过');
  const diags = (diagnostics || []).slice(0, 8);
  const svgW = 720;
  const svgH = 140 + diags.length * 36;
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}" font-family="-apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif">`,
    `  <rect width="${svgW}" height="${svgH}" fill="#fbf7f2" />`,
    `  <text x="24" y="36" font-size="17" font-weight="600" fill="#8b3a2b">${title} — 需修正后生成 3D</text>`,
    `  <text x="24" y="58" font-size="12" fill="#6f6558">共检测到 ${(diagnostics || []).length} 条诊断信息:</text>`
  ];
  diags.forEach((d, i) => {
    const y = 92 + i * 36;
    lines.push(
      `  <text x="28" y="${y}" font-size="12" font-weight="600" fill="#3a332c">[${escapeXml(d.code)}] ${escapeXml(d.path)} — ${escapeXml(d.message)}</text>`,
      `  <text x="40" y="${y + 16}" font-size="11" fill="#7a6f63">${escapeXml(d.hint || '')}</text>`
    );
  });
  lines.push(`</svg>`);
  return lines.join('\n');
}
