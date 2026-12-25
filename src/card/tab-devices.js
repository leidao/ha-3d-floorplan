/**
 * Tab 2: Whole-Home Devices Control View (`src/card/tab-devices.js`).
 * Strictly implements the owner-approved UX contract:
 *   - ZERO text search input box!
 *   - Sticky Top Room Quick-Switch Bar ("全部" + rooms with dynamic matching count, warm-gold running dot / coral-red offline dot;
 *     remembers active room, clicking the ALREADY selected room clears room filter back to "全部"!).
 *   - Single-row lightweight status filter capsules: `全部` / `运行中` / `亮灯` / `离线` / `收藏`.
 *   - Collapsible room-grouped device cards with instant toggle + click-to-open right full-height detail drawer.
 */
import { el } from './dom.js';

export const DEVICE_STATUS_FILTERS = Object.freeze([
  { id: 'all', label: '全部' },
  { id: 'running', label: '运行中' },
  { id: 'lit', label: '亮灯' },
  { id: 'offline', label: '离线' },
  { id: 'favorite', label: '收藏' }
]);

export function isDeviceRunning(item) {
  if (item.isOffline || !item.stateObj) return false;
  if (item.kind === 'cover') {
    const pos = Number.isFinite(item.stateObj.attributes?.current_position)
      ? item.stateObj.attributes.current_position
      : item.stateObj.state === 'open'
        ? 100
        : 0;
    return pos > 0;
  }
  return item.stateObj.state !== 'off';
}

export function isDeviceOfflineOrDegraded(item) {
  return Boolean(item.isOffline || item.usingFallback);
}

export function matchesStatusFilter(item, statusFilter, favoriteSet) {
  switch (statusFilter) {
    case 'running':
      return isDeviceRunning(item);
    case 'lit':
      return (item.kind === 'light' || item.kind === 'switch') && isDeviceRunning(item);
    case 'offline':
      return isDeviceOfflineOrDegraded(item);
    case 'favorite':
      return favoriteSet.has(item.entityId);
    default:
      return true;
  }
}

export function renderDevicesTab({
  containerEl,
  roomsWithDevices = [],
  items = [],
  roomFilter = 'all',
  statusFilter = 'all',
  collapsedRooms = new Set(),
  favoriteSet = new Set(),
  formatStatusText,
  onChangeRoomFilter,
  onChangeStatusFilter,
  onToggleRoomCollapse,
  onQuickToggleItem,
  onOpenItemDetail
}) {
  if (!containerEl) return;

  // Preserve list scroll position across state updates & drawer open/close!
  const prevListEl = containerEl.querySelector('.devices-scroll-list');
  const savedScrollTop = prevListEl ? prevListEl.scrollTop : 0;

  // Filter items by status first so room pills display dynamic matching counts
  const statusMatchedItems = items.filter((it) => matchesStatusFilter(it, statusFilter, favoriteSet));

  // 1. Sticky header (Room Quick-Switch Bar + 1-Row Status Pills — NO search input!)
  const stickyEl = el('div', 'devices-sticky-header');
  stickyEl.setAttribute('data-testid', 'devices-sticky-header');

  const roomBarEl = el('div', 'devices-room-bar');
  roomBarEl.setAttribute('data-testid', 'devices-room-bar');

  const allRoomBtn = el(
    'button',
    `room-filter-chip${roomFilter === 'all' ? ' active' : ''}`,
    `全部 (${statusMatchedItems.length})`
  );
  allRoomBtn.type = 'button';
  allRoomBtn.setAttribute('data-dev-room', 'all');
  allRoomBtn.setAttribute('aria-pressed', String(roomFilter === 'all'));
  allRoomBtn.addEventListener('click', () => onChangeRoomFilter?.('all'));
  roomBarEl.append(allRoomBtn);

  for (const r of roomsWithDevices) {
    const allInRoom = items.filter((it) => it.roomId === r.id);
    const matchedInRoom = statusMatchedItems.filter((it) => it.roomId === r.id);
    const hasRunning = allInRoom.some((it) => isDeviceRunning(it));
    const hasOffline = allInRoom.some((it) => isDeviceOfflineOrDegraded(it));
    const isSelected = roomFilter === r.id;

    const chip = el('button', `room-filter-chip${isSelected ? ' active' : ''}`);
    chip.type = 'button';
    chip.setAttribute('data-dev-room', r.id);
    chip.setAttribute('aria-pressed', String(isSelected));

    if (hasOffline) {
      chip.append(el('span', 'status-dot dot-offline'));
    } else if (hasRunning) {
      chip.append(el('span', 'status-dot dot-running'));
    }
    chip.append(el('span', '', `${r.name} (${matchedInRoom.length})`));

    chip.addEventListener('click', () => {
      // Clicking the already selected room chip clears the room filter back to 'all'!
      onChangeRoomFilter?.(isSelected ? 'all' : r.id);
    });
    roomBarEl.append(chip);
  }

  const statusBarEl = el('div', 'devices-status-bar');
  statusBarEl.setAttribute('data-testid', 'devices-status-bar');
  for (const sf of DEVICE_STATUS_FILTERS) {
    const count = items.filter((it) => matchesStatusFilter(it, sf.id, favoriteSet)).length;
    const sBtn = el(
      'button',
      `status-filter-pill${statusFilter === sf.id ? ' active' : ''}`,
      `${sf.label} ${count}`
    );
    sBtn.type = 'button';
    sBtn.setAttribute('data-status-filter', sf.id);
    sBtn.setAttribute('aria-pressed', String(statusFilter === sf.id));
    sBtn.addEventListener('click', () => onChangeStatusFilter?.(sf.id));
    statusBarEl.append(sBtn);
  }

  stickyEl.append(roomBarEl, statusBarEl);

  // 2. Room-grouped collapsible device list
  const listEl = el('div', 'devices-scroll-list');
  listEl.setAttribute('data-testid', 'devices-group-list');

  const finalItems =
    roomFilter === 'all'
      ? statusMatchedItems
      : statusMatchedItems.filter((it) => it.roomId === roomFilter);

  if (finalItems.length === 0) {
    const emptyBox = el('div', 'empty-state-card');
    emptyBox.append(
      el('div', 'empty-state-title', '暂无符合筛选条件的设备'),
      el('div', 'empty-state-sub', '可点击上方已选房间或切换「全部」查看全屋设备')
    );
    listEl.append(emptyBox);
  } else {
    const visibleRooms =
      roomFilter === 'all'
        ? roomsWithDevices.filter((r) => finalItems.some((it) => it.roomId === r.id))
        : roomsWithDevices.filter((r) => r.id === roomFilter);

    for (const r of visibleRooms) {
      const roomItems = finalItems.filter((it) => it.roomId === r.id);
      if (!roomItems.length) continue;

      const isCollapsed = collapsedRooms.has(r.id);
      const runningCount = roomItems.filter((it) => isDeviceRunning(it)).length;
      const offlineCount = roomItems.filter((it) => isDeviceOfflineOrDegraded(it)).length;

      const groupCard = el('section', `room-collapse-group${isCollapsed ? ' collapsed' : ''}`);
      groupCard.setAttribute('data-room-group', r.id);

      const groupHead = el('button', 'room-group-header');
      groupHead.type = 'button';
      groupHead.setAttribute('aria-expanded', String(!isCollapsed));
      groupHead.addEventListener('click', () => onToggleRoomCollapse?.(r.id));

      const leftInfo = el('div', 'room-group-title-wrap');
      if (offlineCount > 0) {
        leftInfo.append(el('span', 'status-dot dot-offline'));
      } else if (runningCount > 0) {
        leftInfo.append(el('span', 'status-dot dot-running'));
      }
      leftInfo.append(el('span', 'room-group-title', r.name));
      leftInfo.append(
        el(
          'span',
          'room-group-meta',
          runningCount > 0 ? `${runningCount}/${roomItems.length} 开启` : `${roomItems.length} 台设备`
        )
      );

      const chevron = el('span', 'room-group-chevron', isCollapsed ? '▸' : '▾');
      groupHead.append(leftInfo, chevron);
      groupCard.append(groupHead);

      if (!isCollapsed) {
        const rowsGrid = el('div', 'room-devices-grid');
        for (const item of roomItems) {
          const running = isDeviceRunning(item);
          const rowCard = el(
            'div',
            `dev-row-card${running ? ' is-on' : ''}${item.isOffline ? ' is-offline' : ''}`
          );
          rowCard.setAttribute('data-dev-entity', item.entityId);

          const mainBtn = el('button', 'dev-row-main');
          mainBtn.type = 'button';
          mainBtn.setAttribute('data-action', 'open-detail');
          const nameLine = el('div', 'dev-row-name-line');
          if (favoriteSet.has(item.entityId)) {
            nameLine.append(el('span', 'fav-star-badge', '★'));
          }
          nameLine.append(el('span', 'tile-name', item.name));
          if (item.usingFallback && !item.isOffline) {
            nameLine.append(el('span', 'fallback-mini-tag', '仅墙控'));
          } else if (item.isOffline) {
            nameLine.append(el('span', 'offline-badge', '离线'));
          }

          const statusText = item.isOffline
            ? '设备当前离线，点此查看详情'
            : formatStatusText(item, item.stateObj);
          const subLine = el('span', 'tile-sub', `${statusText} · 详情 ›`);
          mainBtn.append(nameLine, subLine);
          mainBtn.addEventListener('click', () => onOpenItemDetail?.(item));

          const quickAct = el('button', 'toggle-btn');
          quickAct.type = 'button';
          quickAct.setAttribute('data-action', 'quick-toggle');
          quickAct.disabled = item.isOffline;
          if (item.isOffline) {
            quickAct.textContent = '离线';
          } else if (item.usingFallback) {
            quickAct.textContent = running ? '供电中' : '已断电';
          } else if (item.kind === 'cover') {
            quickAct.textContent = running ? '合上' : '拉开';
          } else {
            quickAct.textContent = running ? '已开启' : '已关闭';
          }
          quickAct.addEventListener('click', (ev) => {
            ev.stopPropagation();
            onQuickToggleItem?.(item);
          });

          rowCard.append(mainBtn, quickAct);
          rowsGrid.append(rowCard);
        }
        groupCard.append(rowsGrid);
      }

      listEl.append(groupCard);
    }
  }

  containerEl.replaceChildren(stickyEl, listEl);
  if (savedScrollTop > 0) {
    listEl.scrollTop = savedScrollTop;
  }
}
