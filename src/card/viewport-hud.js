/**
 * 3D Viewport Top-Corner Dynamic Layer Filter Capsules & Bottom-Edge Single-Hand Mini Control Bar
 * (`src/card/viewport-hud.js`).
 *
 * UX Rules:
 *   - Layer filter pills (`房间 | 灯光 | 空调 | 窗帘`) ONLY render device domains actually bound by the user.
 *   - When a room or device layer is selected on the 3D stage, a compact single-hand mini control bar
 *     expands above the bottom toolbar: short-tap toggles device state directly, `详情 ›` opens full drawer.
 */
import { el } from './dom.js';
import { isDeviceRunning } from './tab-devices.js';

/**
 * Compute dynamic HUD filter layers strictly from bound catalog items.
 */
export function getAvailableHudLayers(items = [], hasRooms = true) {
  const safeItems = Array.isArray(items) ? items : [];
  const layers = [];
  if (hasRooms || safeItems.length > 0) {
    layers.push({ id: 'rooms', label: '房间' });
  }
  if (safeItems.some((it) => it.kind === 'light' || it.kind === 'switch')) {
    layers.push({ id: 'light', label: '灯光' });
  }
  if (safeItems.some((it) => it.kind === 'climate')) {
    layers.push({ id: 'climate', label: '空调' });
  }
  if (safeItems.some((it) => it.kind === 'cover')) {
    layers.push({ id: 'cover', label: '窗帘' });
  }
  return layers;
}

export function matchesHudLayer(item, activeLayer = 'rooms') {
  if (!item) return false;
  if (activeLayer === 'light') return item.kind === 'light' || item.kind === 'switch';
  if (activeLayer === 'climate') return item.kind === 'climate';
  if (activeLayer === 'cover') return item.kind === 'cover';
  return true;
}

/**
 * Render top-right layer capsules & bottom-edge single-hand mini control bar inside `.stage-wrap`.
 */
export function renderViewportHud({
  layerHudEl,
  miniBarEl,
  items = [],
  roomsMeta = [],
  activeLayer = 'rooms',
  selectedRoomId = 'all',
  formatStatusText,
  onSelectLayer,
  onQuickToggle,
  onOpenDetail,
  onClearSelection
}) {
  const hasRooms = Array.isArray(roomsMeta) && roomsMeta.some((r) => r.type !== 'bay');
  const layers = getAvailableHudLayers(items, hasRooms);

  // 1. Top-right dynamic layer filter capsules
  if (layerHudEl) {
    if (layers.length <= 1) {
      layerHudEl.hidden = true;
      layerHudEl.replaceChildren();
    } else {
      const effectiveLayer = layers.some((l) => l.id === activeLayer) ? activeLayer : 'rooms';
      const btns = layers.map((layer) => {
        const isActive = effectiveLayer === layer.id;
        const btn = el('button', `hud-layer-btn${isActive ? ' active' : ''}`, layer.label);
        btn.type = 'button';
        btn.setAttribute('data-hud-layer', layer.id);
        btn.setAttribute('aria-pressed', String(isActive));
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const nextLayer =
            isActive && layer.id !== 'rooms' ? 'rooms' : layer.id;
          onSelectLayer?.(nextLayer);
        });
        return btn;
      });
      layerHudEl.replaceChildren(...btns);
      layerHudEl.hidden = false;
    }
  }

  // 2. Bottom-edge single-hand mini control bar when a room or device layer is selected
  if (!miniBarEl) return;

  const effectiveLayer = layers.some((l) => l.id === activeLayer) ? activeLayer : 'rooms';
  const showMiniBar = selectedRoomId !== 'all' || effectiveLayer !== 'rooms';

  if (!showMiniBar || items.length === 0) {
    miniBarEl.hidden = true;
    miniBarEl.replaceChildren();
    return;
  }

  let matched = items.filter((it) => matchesHudLayer(it, effectiveLayer));
  if (selectedRoomId !== 'all') {
    matched = matched.filter((it) => it.roomId === selectedRoomId);
  }

  if (matched.length === 0) {
    miniBarEl.hidden = true;
    miniBarEl.replaceChildren();
    return;
  }

  const roomObj = (roomsMeta || []).find((r) => r.id === selectedRoomId);
  const layerObj = layers.find((l) => l.id === effectiveLayer);
  const barTitle = roomObj
    ? `${roomObj.name}${effectiveLayer !== 'rooms' && layerObj ? ` · ${layerObj.label}` : ''}`
    : `全屋${layerObj?.label || '设备'}`;

  const headRow = el('div', 'hud-mini-head');
  headRow.append(el('span', 'hud-mini-title', barTitle));
  const closeBtn = el('button', 'hud-mini-close', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('data-action', 'hud-mini-close');
  closeBtn.setAttribute('aria-label', '收起迷你控制条');
  closeBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    onClearSelection?.();
  });
  headRow.append(closeBtn);

  const chipsRow = el('div', 'hud-mini-chips');
  for (const item of matched.slice(0, 6)) {
    const running = isDeviceRunning(item);
    const chip = el(
      'div',
      `hud-mini-chip${running ? ' is-on' : ''}${item.isOffline ? ' is-offline' : ''}`
    );
    chip.setAttribute('data-hud-entity', item.entityId);

    const togglePart = el('button', 'hud-chip-toggle');
    togglePart.type = 'button';
    togglePart.disabled = item.isOffline;
    togglePart.setAttribute('data-action', 'hud-quick-toggle');
    const shortStatus = item.isOffline
      ? '离线'
      : formatStatusText
        ? formatStatusText(item, item.stateObj)
        : running
          ? '开启'
          : '关闭';
    togglePart.append(
      el('span', 'hud-chip-name', item.name),
      el('span', 'hud-chip-state', shortStatus)
    );
    togglePart.addEventListener('click', (ev) => {
      ev.stopPropagation();
      onQuickToggle?.(item);
    });

    const detailPart = el('button', 'hud-chip-detail', '详情 ›');
    detailPart.type = 'button';
    detailPart.setAttribute('data-action', 'hud-open-detail');
    detailPart.addEventListener('click', (ev) => {
      ev.stopPropagation();
      onOpenDetail?.(item);
    });

    chip.append(togglePart, detailPart);
    chipsRow.append(chip);
  }

  miniBarEl.replaceChildren(headRow, chipsRow);
  miniBarEl.hidden = false;
}
