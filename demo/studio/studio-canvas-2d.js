/**
 * 轻量纯 SVG 2D 户型拖拽微调画布（克制不臃肿，聚焦 4 个高频救命调整）：
 *   1. 拖动矩形房间整体平移（0.1m 吸附）或拖动四边手柄改宽高；
 *   2. 沿墙拖动门/窗改变 offset；
 *   3. 点选家具拖动位置、一键 90° 旋转、12 款核心家具一键贴墙添加 / 删除；
 *   4. 松手统一提交 patch 更新同一份户型数据，Escape / pointercancel / blur 无条件清理拖拽态。
 */
import { getRoomRectFromRaw } from './core-bridge.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const snap01 = (v) => Math.round(Number(v) * 10) / 10;
const snap005 = (v) => Math.round(Number(v) * 20) / 20;

const ALLOWED_SVG_TAGS = new Set([
  'svg', 'g', 'defs', 'clipPath', 'pattern', 'linearGradient', 'radialGradient', 'stop',
  'rect', 'polygon', 'polyline', 'path', 'line', 'circle', 'ellipse',
  'text', 'tspan', 'title', 'desc', 'image'
]);

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

function isSafeSvgHref(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#')) return true;
  if (SAFE_DATA_IMAGE_RE.test(trimmed)) return true;
  if (/^(?:\/\/|\\\\)/.test(trimmed)) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return false;
  return true;
}

function cloneSafeSvgNode(srcNode) {
  if (!srcNode) return null;
  if (srcNode.nodeType === 3) {
    return document.createTextNode(srcNode.nodeValue || '');
  }
  if (srcNode.nodeType !== 1) return null;

  const tag = srcNode.localName || srcNode.tagName;
  if (!ALLOWED_SVG_TAGS.has(tag)) return null;

  const dst = document.createElementNS(SVG_NS, tag);
  for (const attr of Array.from(srcNode.attributes || [])) {
    const name = attr.name;
    const lower = name.toLowerCase();
    const val = attr.value;
    if (lower.startsWith('on') || lower === 'srcdoc') continue;
    if (lower === 'href' || lower === 'xlink:href') {
      if (!isSafeSvgHref(val)) continue;
      dst.setAttribute('href', val);
      continue;
    }
    if (lower === 'style' && /(?:javascript:|expression\s*\(|url\s*\(\s*['"]?\s*(?:https?:|\/\/|javascript:))/i.test(val)) {
      continue;
    }
    dst.setAttribute(name, val);
  }

  for (const child of Array.from(srcNode.childNodes || [])) {
    const clonedChild = cloneSafeSvgNode(child);
    if (clonedChild) dst.appendChild(clonedChild);
  }
  return dst;
}

function parseSafeSvgElement(rawSvg) {
  const cleaned = String(rawSvg || '')
    .replace(/^\uFEFF?\s*<\?xml[^>]*\?>\s*/i, '')
    .trim();
  if (!cleaned || typeof DOMParser === 'undefined') return null;
  const doc = new DOMParser().parseFromString(cleaned, 'image/svg+xml');
  if (!doc || doc.querySelector('parsererror')) return null;
  const root = doc.documentElement;
  if (!root || (root.localName || root.tagName) !== 'svg') return null;
  return cloneSafeSvgNode(root);
}

function parseSvgElementBounds(el) {
  if (!el) return null;
  const pts = el.getAttribute('points');
  if (pts) {
    const nums = pts.trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
    if (nums.length >= 4) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let i = 0; i + 1 < nums.length; i += 2) {
        if (nums[i] < minX) minX = nums[i];
        if (nums[i] > maxX) maxX = nums[i];
        if (nums[i + 1] < minY) minY = nums[i + 1];
        if (nums[i + 1] > maxY) maxY = nums[i + 1];
      }
      if (maxX > minX && maxY > minY) return { minX, minY, width: maxX - minX, height: maxY - minY };
    }
  }
  if (el.hasAttribute('x') && el.hasAttribute('width')) {
    const x = Number(el.getAttribute('x'));
    const y = Number(el.getAttribute('y') || 0);
    const w = Number(el.getAttribute('width'));
    const h = Number(el.getAttribute('height') || 0);
    if (w > 0 && h > 0) return { minX: x, minY: y, width: w, height: h };
  }
  const childPoly = el.querySelector?.('polygon, rect');
  if (childPoly && childPoly !== el) return parseSvgElementBounds(childPoly);
  try {
    const bb = el.getBBox?.();
    if (bb && bb.width > 0 && bb.height > 0) return { minX: bb.x, minY: bb.y, width: bb.width, height: bb.height };
  } catch {}
  return null;
}

function svgNode(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  return node;
}

export function createStudioCanvas2D({ host, onCommitPatch, onSelectionChange }) {
  if (!host) throw new Error('createStudioCanvas2D requires a host element');

  let currentFloorplan = null;
  let currentNormalized = null;
  let svgEl = null;
  let overlayGroup = null;
  let ghostGroup = null;
  let transform = { scaleX: 60, scaleY: 60, refWorldX: 0, refWorldY: 0, refSvgX: 0, refSvgY: 0 };
  let selection = { kind: 'room', id: null };
  let dragState = null;

  const worldToSvgX = (wx) => transform.refSvgX + (wx - transform.refWorldX) * transform.scaleX;
  const worldToSvgY = (wy) => transform.refSvgY + (wy - transform.refWorldY) * transform.scaleY;
  const svgToWorldX = (sx) => transform.refWorldX + (sx - transform.refSvgX) / transform.scaleX;
  const svgToWorldY = (sy) => transform.refWorldY + (sy - transform.refSvgY) / transform.scaleY;

  function clientToWorld(clientX, clientY) {
    if (!svgEl) return { x: 0, y: 0 };
    try {
      const ctm = svgEl.getScreenCTM();
      if (ctm) {
        const pt = svgEl.createSVGPoint();
        pt.x = clientX;
        pt.y = clientY;
        const sp = pt.matrixTransform(ctm.inverse());
        return { x: svgToWorldX(sp.x), y: svgToWorldY(sp.y) };
      }
    } catch {}
    const rect = svgEl.getBoundingClientRect();
    const vb = svgEl.viewBox?.baseVal;
    const vbW = vb?.width || rect.width || 1;
    const vbH = vb?.height || rect.height || 1;
    const scale = Math.min(rect.width / vbW, rect.height / vbH) || 1;
    const padX = (rect.width - vbW * scale) * 0.5;
    const padY = (rect.height - vbH * scale) * 0.5;
    return {
      x: svgToWorldX((vb?.x || 0) + (clientX - rect.left - padX) / scale),
      y: svgToWorldY((vb?.y || 0) + (clientY - rect.top - padY) / scale)
    };
  }

  function calibrateTransform() {
    if (!svgEl || !currentNormalized?.rooms?.length) return;
    for (const r of currentNormalized.rooms) {
      const rect = getRoomRectFromRaw(r);
      if (!rect || rect[2] <= 0.05 || rect[3] <= 0.05) continue;
      const sb = parseSvgElementBounds(svgEl.querySelector(`[data-room-id="${CSS.escape(r.id)}"]`));
      if (sb && sb.width > 1 && sb.height > 1) {
        transform = {
          scaleX: sb.width / rect[2],
          scaleY: sb.height / rect[3],
          refWorldX: rect[0],
          refWorldY: rect[1],
          refSvgX: sb.minX,
          refSvgY: sb.minY
        };
        return;
      }
    }
    const ppm = Number(svgEl.getAttribute('data-px-per-m')) || 64;
    transform = {
      scaleX: ppm,
      scaleY: ppm,
      refWorldX: Number(svgEl.getAttribute('data-world-min-x')) || 0,
      refWorldY: Number(svgEl.getAttribute('data-world-min-y')) || 0,
      refSvgX: 0,
      refSvgY: 0
    };
  }

  function abortActiveDrag() {
    if (dragState) {
      const { captureEl, pointerId } = dragState;
      dragState = null;
      if (captureEl && pointerId !== undefined) {
        try {
          if (captureEl.hasPointerCapture?.(pointerId)) captureEl.releasePointerCapture(pointerId);
        } catch {}
      }
    }
    ghostGroup?.replaceChildren();
    host.style.cursor = '';
  }

  function getSelectionDetail() {
    if (!currentNormalized) return { kind: null, id: null, roomId: null, label: '' };
    if (selection.kind === 'furniture') {
      const f = (currentNormalized.furniture || []).find((x) => x.id === selection.id);
      if (f) return { kind: 'furniture', id: f.id, roomId: f.room, label: `${f.label || f.preset}`, item: f };
    }
    if (selection.kind === 'opening') {
      const op = (currentNormalized.openings || []).find((x) => x.id === selection.id);
      if (op) return { kind: 'opening', id: op.id, roomId: op.room, label: `门窗 (${op.width}m)`, item: op };
    }
    const r = (currentNormalized.rooms || []).find((x) => x.id === selection.id) || currentNormalized.rooms?.[0];
    return r ? { kind: 'room', id: r.id, roomId: r.id, label: r.name, item: r } : { kind: null, id: null, roomId: null, label: '' };
  }

  function setSelection(next) {
    selection = next;
    renderOverlay();
    onSelectionChange?.(getSelectionDetail());
  }

  function renderOverlay() {
    if (!overlayGroup || !currentNormalized) return;
    overlayGroup.replaceChildren();
    const rooms = currentNormalized.rooms || [];
    const segById = new Map((currentNormalized.wallSegments || []).map((s) => [s.id, s]));

    for (const op of currentNormalized.openings || []) {
      const seg = segById.get(op.segmentId);
      if (!seg) continue;
      const x0 = worldToSvgX(seg.p0[0] + seg.dir[0] * op.offset);
      const y0 = worldToSvgY(seg.p0[1] + seg.dir[1] * op.offset);
      const x1 = worldToSvgX(seg.p0[0] + seg.dir[0] * (op.offset + op.width));
      const y1 = worldToSvgY(seg.p0[1] + seg.dir[1] * (op.offset + op.width));
      const isSel = selection.kind === 'opening' && selection.id === op.id;
      const g = svgNode('g', { 'data-overlay-opening-id': op.id, style: 'cursor: grab;' });
      g.appendChild(svgNode('line', { x1: x0, y1: y0, x2: x1, y2: y1, stroke: 'transparent', 'stroke-width': 16 }));
      g.appendChild(svgNode('circle', { cx: (x0 + x1) * 0.5, cy: (y0 + y1) * 0.5, r: isSel ? 6.5 : 4.5, fill: isSel ? '#c27d38' : '#fffdf9', stroke: '#c27d38', 'stroke-width': 1.8 }));
      overlayGroup.appendChild(g);
    }

    const activeRoomId =
      selection.kind === 'room'
        ? selection.id
        : selection.kind === 'furniture'
          ? (currentNormalized.furniture || []).find((f) => f.id === selection.id)?.room
          : rooms[0]?.id;
    const selRoom = rooms.find((r) => r.id === activeRoomId);
    const rect = getRoomRectFromRaw(selRoom);
    if (selRoom && rect) {
      const [rx, ry, rw, rd] = rect;
      const sx = worldToSvgX(rx), sy = worldToSvgY(ry);
      const sw = rw * transform.scaleX, sh = rd * transform.scaleY;
      overlayGroup.appendChild(svgNode('rect', { x: sx, y: sy, width: sw, height: sh, fill: 'none', stroke: '#c27d38', 'stroke-width': selection.kind === 'room' ? 2.2 : 1.3, 'stroke-dasharray': selection.kind === 'room' ? '' : '5,3', 'pointer-events': 'none' }));
      if (selection.kind === 'room') {
        const handles = [
          { edge: 'N', cx: sx + sw * 0.5, cy: sy, w: 22, h: 7, cursor: 'ns-resize' },
          { edge: 'S', cx: sx + sw * 0.5, cy: sy + sh, w: 22, h: 7, cursor: 'ns-resize' },
          { edge: 'W', cx: sx, cy: sy + sh * 0.5, w: 7, h: 22, cursor: 'ew-resize' },
          { edge: 'E', cx: sx + sw, cy: sy + sh * 0.5, w: 7, h: 22, cursor: 'ew-resize' }
        ];
        for (const h of handles) {
          overlayGroup.appendChild(svgNode('rect', { 'data-resize-edge': h.edge, 'data-resize-room-id': selRoom.id, x: h.cx - h.w * 0.5, y: h.cy - h.h * 0.5, width: h.w, height: h.h, rx: 3.5, fill: '#c27d38', stroke: '#fffdf9', 'stroke-width': 1.4, style: `cursor: ${h.cursor};` }));
        }
      }
    }

    if (selection.kind === 'furniture') {
      const furn = (currentNormalized.furniture || []).find((f) => f.id === selection.id);
      if (furn?.obb) {
        const pts = furn.obb.map(([wx, wy]) => `${worldToSvgX(wx)},${worldToSvgY(wy)}`).join(' ');
        overlayGroup.appendChild(svgNode('polygon', { points: pts, fill: 'rgba(194, 125, 56, 0.14)', stroke: '#c27d38', 'stroke-width': 2.2, 'pointer-events': 'none' }));
      }
    }
  }

  function renderGhostRect(x, y, w, d, labelText) {
    if (!ghostGroup) return;
    ghostGroup.replaceChildren();
    const sx = worldToSvgX(x), sy = worldToSvgY(y), sw = w * transform.scaleX, sh = d * transform.scaleY;
    ghostGroup.appendChild(svgNode('rect', { x: sx, y: sy, width: sw, height: sh, fill: 'rgba(194, 125, 56, 0.16)', stroke: '#b8681e', 'stroke-width': 2, 'stroke-dasharray': '6,3' }));
    const txt = svgNode('text', { x: sx + sw * 0.5, y: sy + sh * 0.5 + 4, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 700, fill: '#7d430d', 'paint-order': 'stroke', stroke: '#fffdf9', 'stroke-width': 3 });
    txt.textContent = labelText;
    ghostGroup.appendChild(txt);
  }

  function startCapture(pointerId, state) {
    try { host.setPointerCapture(pointerId); } catch {}
    dragState = { pointerId, captureEl: host, ...state };
  }

  function handlePointerDown(e) {
    if ((e.button !== undefined && e.button !== 0) || !svgEl || !currentNormalized) return;
    const target = e.target;
    if (!target || typeof target.closest !== 'function') return;
    const startWorld = clientToWorld(e.clientX, e.clientY);

    const resizeEl = target.closest('[data-resize-edge]');
    if (resizeEl) {
      const roomId = resizeEl.getAttribute('data-resize-room-id');
      const rect = getRoomRectFromRaw((currentNormalized.rooms || []).find((r) => r.id === roomId));
      if (rect) {
        e.preventDefault();
        startCapture(e.pointerId, { mode: 'room-resize', roomId, edge: resizeEl.getAttribute('data-resize-edge'), startWorld, origRect: rect, nextRect: [...rect] });
      }
      return;
    }

    const furnEl = target.closest('[data-furniture-id]');
    if (furnEl) {
      const furnId = furnEl.getAttribute('data-furniture-id');
      const furn = (currentNormalized.furniture || []).find((f) => f.id === furnId);
      if (furn) {
        e.preventDefault();
        setSelection({ kind: 'furniture', id: furnId });
        startCapture(e.pointerId, { mode: 'furniture-move', furnId, roomId: furn.room, rotDeg: furn.rot_deg || 0, width: furn.width || 1, depth: furn.depth || 1, startWorld, origPos: [furn.x, furn.y], nextPos: [furn.x, furn.y] });
      }
      return;
    }

    const opEl = target.closest('[data-overlay-opening-id], [data-opening-id]');
    if (opEl) {
      const opId = opEl.getAttribute('data-overlay-opening-id') || opEl.getAttribute('data-opening-id');
      const op = (currentNormalized.openings || []).find((o) => o.id === opId);
      const seg = (currentNormalized.wallSegments || []).find((s) => s.id === op?.segmentId);
      if (op && seg) {
        e.preventDefault();
        setSelection({ kind: 'opening', id: opId });
        startCapture(e.pointerId, { mode: 'opening-slide', opId, seg, width: op.width, origOffset: op.offset, nextOffset: op.offset });
      }
      return;
    }

    const roomEl = target.closest('[data-room-id]');
    if (roomEl) {
      const roomId = roomEl.getAttribute('data-room-id');
      const rect = getRoomRectFromRaw((currentNormalized.rooms || []).find((r) => r.id === roomId));
      if (rect) {
        e.preventDefault();
        setSelection({ kind: 'room', id: roomId });
        startCapture(e.pointerId, { mode: 'room-move', roomId, startWorld, origRect: rect, nextRect: [...rect] });
      }
    }
  }

  function handlePointerMove(e) {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const curWorld = clientToWorld(e.clientX, e.clientY);
    const dx = curWorld.x - dragState.startWorld.x;
    const dy = curWorld.y - dragState.startWorld.y;

    if (dragState.mode === 'room-move') {
      const [ox, oy, ow, od] = dragState.origRect;
      const nx = snap01(ox + dx), ny = snap01(oy + dy);
      dragState.nextRect = [nx, ny, ow, od];
      renderGhostRect(nx, ny, ow, od, `位置 (${nx}, ${ny})`);
    } else if (dragState.mode === 'room-resize') {
      let [nx, ny, nw, nd] = dragState.origRect;
      const minS = 0.8;
      if (dragState.edge === 'E') nw = Math.max(minS, snap01(nw + dx));
      else if (dragState.edge === 'S') nd = Math.max(minS, snap01(nd + dy));
      else if (dragState.edge === 'W') { const r = nx + nw; nx = Math.min(r - minS, snap01(nx + dx)); nw = snap01(r - nx); }
      else if (dragState.edge === 'N') { const b = ny + nd; ny = Math.min(b - minS, snap01(ny + dy)); nd = snap01(b - ny); }
      dragState.nextRect = [nx, ny, nw, nd];
      renderGhostRect(nx, ny, nw, nd, `${nw}m × ${nd}m`);
    } else if (dragState.mode === 'opening-slide') {
      const { seg, width } = dragState;
      const proj = (curWorld.x - seg.p0[0]) * seg.dir[0] + (curWorld.y - seg.p0[1]) * seg.dir[1] - width * 0.5;
      const nextOff = Math.max(0.05, Math.min(Math.max(0.05, seg.length - width - 0.05), snap005(proj)));
      dragState.nextOffset = nextOff;
      ghostGroup?.replaceChildren(
        svgNode('line', {
          x1: worldToSvgX(seg.p0[0] + seg.dir[0] * nextOff),
          y1: worldToSvgY(seg.p0[1] + seg.dir[1] * nextOff),
          x2: worldToSvgX(seg.p0[0] + seg.dir[0] * (nextOff + width)),
          y2: worldToSvgY(seg.p0[1] + seg.dir[1] * (nextOff + width)),
          stroke: '#c27d38',
          'stroke-width': 6,
          'stroke-linecap': 'round'
        })
      );
    } else if (dragState.mode === 'furniture-move') {
      const rect = getRoomRectFromRaw((currentNormalized?.rooms || []).find((r) => r.id === dragState.roomId));
      let nx = snap01(dragState.origPos[0] + dx), ny = snap01(dragState.origPos[1] + dy);
      if (rect) {
        nx = Math.max(snap01(rect[0] + 0.25), Math.min(snap01(rect[0] + rect[2] - 0.25), nx));
        ny = Math.max(snap01(rect[1] + 0.25), Math.min(snap01(rect[1] + rect[3] - 0.25), ny));
      }
      dragState.nextPos = [nx, ny];
      renderGhostRect(nx - dragState.width * 0.5, ny - dragState.depth * 0.5, dragState.width, dragState.depth, `(${nx}, ${ny})`);
    }
  }

  function handlePointerUp(e) {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const fin = dragState;
    abortActiveDrag();
    if ((fin.mode === 'room-move' || fin.mode === 'room-resize') && fin.origRect.some((v, i) => Math.abs(v - fin.nextRect[i]) >= 0.04)) {
      onCommitPatch?.({ rooms: [{ id: fin.roomId, rect: fin.nextRect }] });
    } else if (fin.mode === 'opening-slide' && Math.abs(fin.nextOffset - fin.origOffset) >= 0.03) {
      onCommitPatch?.({ openings: [{ id: fin.opId, offset: fin.nextOffset }] });
    } else if (fin.mode === 'furniture-move' && Math.hypot(fin.nextPos[0] - fin.origPos[0], fin.nextPos[1] - fin.origPos[1]) >= 0.04) {
      onCommitPatch?.({ furniture: [{ id: fin.furnId, x: fin.nextPos[0], y: fin.nextPos[1], rot_deg: fin.rotDeg, against: null, facing: null }] });
    }
  }

  const handleKeyDown = (e) => { if (e.key === 'Escape' && dragState) abortActiveDrag(); };

  host.addEventListener('pointerdown', handlePointerDown);
  host.addEventListener('pointermove', handlePointerMove);
  host.addEventListener('pointerup', handlePointerUp);
  host.addEventListener('pointercancel', abortActiveDrag);
  window.addEventListener('blur', abortActiveDrag);
  window.addEventListener('keydown', handleKeyDown);

  return {
    render(svgMarkup, floorplan, normalized) {
      abortActiveDrag();
      currentFloorplan = floorplan;
      currentNormalized = normalized;
      const safeSvg = parseSafeSvgElement(svgMarkup);
      if (safeSvg) {
        host.replaceChildren(safeSvg);
        svgEl = safeSvg;
      } else {
        host.replaceChildren();
        svgEl = null;
        return;
      }
      svgEl.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      calibrateTransform();
      overlayGroup = svgNode('g', { 'data-studio-overlay': 'true' });
      ghostGroup = svgNode('g', { 'data-drag-ghost': 'true', 'pointer-events': 'none' });
      svgEl.append(overlayGroup, ghostGroup);
      if (!getSelectionDetail().id && normalized?.rooms?.[0]) {
        selection = { kind: 'room', id: normalized.rooms[0].id };
      } else if (selection.kind === 'room' && !normalized?.rooms?.some((r) => r.id === selection.id)) {
        selection = { kind: 'room', id: normalized?.rooms?.[0]?.id || null };
      }
      renderOverlay();
      onSelectionChange?.(getSelectionDetail());
    },
    getSelection: getSelectionDetail,
    rotateSelectedFurniture90() {
      const furn = selection.kind === 'furniture' && (currentNormalized?.furniture || []).find((f) => f.id === selection.id);
      if (!furn) return false;
      onCommitPatch?.({ furniture: [{ id: furn.id, x: furn.x, y: furn.y, rot_deg: (((furn.rot_deg || 0) + 90) % 360 + 360) % 360, against: null, facing: null }] });
      return true;
    },
    deleteSelectedFurniture() {
      if (selection.kind !== 'furniture' || !selection.id) return false;
      const targetId = selection.id;
      const furn = (currentNormalized?.furniture || []).find((f) => f.id === targetId);
      selection = { kind: 'room', id: furn?.room || currentNormalized?.rooms?.[0]?.id || null };
      onCommitPatch?.({ remove_ids: [targetId] });
      return true;
    },
    addFurnitureToSelectedRoom(presetSpec) {
      if (!currentNormalized?.rooms?.length || !presetSpec?.preset) return false;
      const targetRoomId = getSelectionDetail().roomId || currentNormalized.rooms[0].id;
      const occupied = new Set((currentFloorplan?.furniture || []).filter((f) => f?.room === targetRoomId).map((f) => f.against).filter(Boolean));
      const wall = Array.isArray(presetSpec.wallPref) ? presetSpec.wallPref.find((w) => !occupied.has(w)) || presetSpec.wallPref[0] : null;
      const newId = `furn_${targetRoomId}_${presetSpec.preset}_${(currentFloorplan?.furniture?.length || 0) + 1}`;
      selection = { kind: 'furniture', id: newId };
      onCommitPatch?.({ furniture: [{ id: newId, preset: presetSpec.preset, room: targetRoomId, ...(wall ? { against: wall } : {}) }] });
      return true;
    },
    abortActiveDrag,
    destroy() {
      abortActiveDrag();
      host.removeEventListener('pointerdown', handlePointerDown);
      host.removeEventListener('pointermove', handlePointerMove);
      host.removeEventListener('pointerup', handlePointerUp);
      host.removeEventListener('pointercancel', abortActiveDrag);
      window.removeEventListener('blur', abortActiveDrag);
      window.removeEventListener('keydown', handleKeyDown);
      host.replaceChildren();
    }
  };
}
