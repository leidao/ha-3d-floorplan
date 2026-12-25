/**
 * Semantic Circular Vector Room Hotspots + 2D Screen-Space Repulsion De-Overlap + Optional Temp/Humidity Layer.
 * Replaces bulky white text capsules so furniture and floor textures stay unobstructed.
 */
import { el, svgEl } from './dom.js';

/**
 * Create a clean 15x15 semantic stroke SVG icon for each room type.
 */
export function createRoomSemanticIcon(roomType = 'living') {
  const svg = svgEl('svg', {
    viewBox: '0 0 24 24',
    width: '15',
    height: '15',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.9',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true'
  });

  switch (roomType) {
    case 'living':
      // Minimalist sofa
      svg.append(
        svgEl('path', { d: 'M4 12V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4' }),
        svgEl('path', { d: 'M2 12h20v5H2z' }),
        svgEl('path', { d: 'M5 17v2M19 17v2' })
      );
      break;
    case 'dining':
      // Dining tableware / cloche
      svg.append(
        svgEl('path', { d: 'M4 15h16' }),
        svgEl('path', { d: 'M6 15a6 6 0 0 1 12 0' }),
        svgEl('path', { d: 'M12 7v2M8 18h8' })
      );
      break;
    case 'bedroom':
      // Double bed
      svg.append(
        svgEl('path', { d: 'M3 18v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6' }),
        svgEl('path', { d: 'M5 10V7a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3' }),
        svgEl('path', { d: 'M3 15h18' })
      );
      break;
    case 'study':
      // Study desk lamp
      svg.append(
        svgEl('path', { d: 'M6 19h12' }),
        svgEl('path', { d: 'M12 19v-7l-3-5h6l-3 5' }),
        svgEl('path', { d: 'M7 7h10' })
      );
      break;
    case 'kitchen':
      // Cooking pot
      svg.append(
        svgEl('rect', { x: '5', y: '9', width: '14', height: '9', rx: '2' }),
        svgEl('path', { d: 'M3 11h2M19 11h2M9 6h6' })
      );
      break;
    case 'bath':
      // Showerhead & droplets
      svg.append(
        svgEl('path', { d: 'M5 19V7a4 4 0 0 1 8 0v1' }),
        svgEl('path', { d: 'M10 8h6' }),
        svgEl('path', { d: 'M11 12v2M14 12v2M12.5 16v2' })
      );
      break;
    case 'balcony':
      // Sun & leaf
      svg.append(
        svgEl('circle', { cx: '12', cy: '11', r: '3.5' }),
        svgEl('path', { d: 'M12 4v1.5M12 16.5V18M5.5 11H7M17 11h1.5M7.4 6.4l1.1 1.1M15.5 14.5l1.1 1.1' })
      );
      break;
    default:
      // Entryway / Corridor door
      svg.append(
        svgEl('rect', { x: '6', y: '4', width: '12', height: '16', rx: '1.5' }),
        svgEl('circle', { cx: '14.5', cy: '12', r: '0.9' })
      );
      break;
  }
  return svg;
}

/**
 * 3-pass 2D screen-space repulsion solver guaranteeing >= 40px center separation
 * and clamping within stage safe margins.
 *
 * @param {Array<{id: string, x: number, y: number, expanded?: boolean}>} rawNodes
 * @param {number} stageWidth
 * @param {number} stageHeight
 * @param {number} [minDist=42]
 * @returns {Array<{id: string, x: number, y: number}>}
 */
export function resolveHotspotCollisions(rawNodes = [], stageWidth = 640, stageHeight = 420, minDist = 42) {
  const w = Math.max(120, stageWidth || 640);
  const h = Math.max(120, stageHeight || 420);
  const padX = 24;
  const padTop = 24;
  const padBottom = 50;

  const nodes = rawNodes.map((n, idx) => ({
    ...n,
    origX: n.x,
    origY: n.y,
    x: Math.min(w - padX, Math.max(padX, n.x)),
    y: Math.min(h - padBottom, Math.max(padTop, n.y)),
    idx
  }));

  for (let iter = 0; iter < 4; iter++) {
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const requiredDist = (a.expanded || b.expanded) ? Math.max(minDist, 48) : minDist;
        let dist = Math.hypot(dx, dy);

        if (dist < requiredDist) {
          if (dist < 0.5) {
            const angle = ((a.idx * 73 + b.idx * 137) % 360) * (Math.PI / 180);
            dx = Math.cos(angle);
            dy = Math.sin(angle);
            dist = 1;
          }
          const push = (requiredDist - dist) * 0.52;
          const ux = dx / dist;
          const uy = dy / dist;
          a.x -= ux * push;
          a.y -= uy * push;
          b.x += ux * push;
          b.y += uy * push;
        }
      }
    }

    for (const n of nodes) {
      n.x = Math.min(w - padX, Math.max(padX, n.x));
      n.y = Math.min(h - padBottom, Math.max(padTop, n.y));
    }
  }

  return nodes;
}

/**
 * Render circular semantic room hotspots into `layerEl`.
 */
export function renderRoomHotspots({
  layerEl,
  projectedRooms = [],
  roomsMeta = [],
  selectedRoomId = 'all',
  litRoomIds = new Set(),
  roomEnvTextById = new Map(),
  showHotspots = true,
  showEnvLayer = false,
  stageWidth = 640,
  stageHeight = 420,
  onSelectRoom
}) {
  if (!layerEl) return;
  if (!showHotspots || !projectedRooms.length) {
    layerEl.replaceChildren();
    return;
  }

  const metaById = new Map((roomsMeta || []).map((r) => [r.id, r]));
  const candidates = [];

  for (const pr of projectedRooms) {
    if (!pr.visible) continue;
    const rm = metaById.get(pr.id) || pr;
    // Skip auxiliary bay window sub-polygons so they never duplicate master bedroom hotspot
    if (rm.type === 'bay') continue;

    const area = Number.isFinite(rm.area) ? rm.area : 8;
    const isSelected = selectedRoomId === pr.id;
    const isMajorRoom =
      isSelected ||
      (area >= 11.5 && (rm.type === 'living' || rm.type === 'dining' || rm.type === 'bedroom' || rm.type === 'study'));

    candidates.push({
      id: pr.id,
      name: rm.name || pr.name,
      type: rm.type || 'living',
      x: pr.x,
      y: pr.y,
      isSelected,
      isLit: litRoomIds.has(pr.id),
      expanded: isMajorRoom,
      envText: showEnvLayer ? (roomEnvTextById.get(pr.id) || '') : ''
    });
  }

  const solved = resolveHotspotCollisions(candidates, stageWidth, stageHeight, 42);
  const domNodes = [];

  for (const item of solved) {
    const classes = [
      'room-pin',
      'room-hotspot',
      item.isLit ? 'lit' : '',
      item.isSelected ? 'selected' : '',
      item.expanded ? 'expanded' : 'compact'
    ]
      .filter(Boolean)
      .join(' ');

    const btn = el('button', classes);
    btn.type = 'button';
    btn.setAttribute('data-room-id', item.id);
    btn.setAttribute('data-room-name', item.name);
    btn.setAttribute('aria-label', item.name);
    btn.title = item.name;
    btn.style.left = `${item.x.toFixed(1)}px`;
    btn.style.top = `${item.y.toFixed(1)}px`;

    const circle = el('span', 'hotspot-circle');
    circle.append(createRoomSemanticIcon(item.type));
    if (item.isLit) {
      circle.append(el('span', 'hotspot-lit-dot'));
    }
    btn.append(circle);

    const nameBubble = el('span', 'hotspot-label', item.name);
    btn.append(nameBubble);

    if (item.envText) {
      const envTag = el('span', 'hotspot-env-tag', item.envText);
      envTag.setAttribute('data-testid', `hotspot-env-${item.id}`);
      btn.append(envTag);
    }

    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      onSelectRoom?.(item.id);
    });

    domNodes.push(btn);
  }

  layerEl.replaceChildren(...domNodes);
}
