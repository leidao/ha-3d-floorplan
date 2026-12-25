/**
 * <ha-3d-home-card> Flagship v1.1 Custom Lovelace Card for Home Assistant (2025.1+ / 2026 Marketplace).
 *
 * Modular Architecture:
 *   - `themes.js`: 6 data-driven original MIT themes (`warm-ivory`, `midnight-gold`, `dusk-aurora`, `mint-fresh`, `obsidian-pro`, `glass-minimal` + `auto`)
 *   - `hotspots.js`: Semantic circular room vector hotspots + 2D screen-space repulsion + optional temp/humidity layer
 *   - `tab-devices.js`: Sticky room quick-switch bar + 1-row lightweight status pills (zero search input) + collapsible groups
 *   - `device-drawer.js`: Right full-height slide-over drawer (`控制 | 历史 | 设置` + 5 pragmatic scenes secondary confirmation)
 *   - `tab-energy.js`: Strictly on-demand whole-home energy view (auto-hides when `bindings.energy` is unconfigured)
 */
import { createFloorplanViewer } from '../engine/index.js';
import { CARD_STYLES } from './styles.js';
import {
  el,
  parseDeviceBinding,
  loadFavoriteEntities,
  saveFavoriteEntities
} from './dom.js';
import { THEME_IDS, THEMES, resolveTheme, applyThemeVars } from './themes.js';
import { renderRoomHotspots } from './hotspots.js';
import { renderDevicesTab } from './tab-devices.js';
import {
  PRAGMATIC_SCENES,
  resolveMappedSceneEntity,
  filterPragmaticScenes,
  createDeviceDrawerController
} from './device-drawer.js';
import { hasValidEnergyBindings, renderEnergyTab } from './tab-energy.js';

export { parseDeviceBinding };

const COLOR_BRIGHTNESS_MODES = new Set([
  'brightness',
  'color_temp',
  'hs',
  'xy',
  'rgb',
  'rgbw',
  'rgbww'
]);

const HVAC_MODE_LABELS = {
  off: '关闭',
  cool: '制冷',
  heat: '制热',
  dry: '除湿',
  fan_only: '送风',
  auto: '自动',
  heat_cool: '冷暖'
};

export const COVER_FEATURE_OPEN = 1;
export const COVER_FEATURE_CLOSE = 2;
export const COVER_FEATURE_SET_POSITION = 4;
export const COVER_FEATURE_STOP = 8;

const BaseHtmlElement = typeof HTMLElement !== 'undefined' ? HTMLElement : class {};

export class Ha3dHomeCard extends BaseHtmlElement {
  static getStubConfig() {
    return {
      title: '三维家居概览',
      model_url: '/local/ha-3d-home/floorplan.demo.glb',
      default_camera: 'top',
      theme: 'warm-ivory',
      bindings: {
        lights: {},
        switches: {},
        curtains: {},
        climates: {},
        sensors: {}
      }
    };
  }

  static getConfigForm() {
    return {
      schema: [
        { name: 'title', selector: { text: {} } },
        { name: 'model_url', required: true, selector: { text: {} } },
        {
          name: 'theme',
          selector: {
            select: {
              mode: 'dropdown',
              options: [
                { value: 'warm-ivory', label: '暖米白居家 (Warm Ivory)' },
                { value: 'midnight-gold', label: '深邃夜景流金 (Midnight Gold)' },
                { value: 'dusk-aurora', label: '暮紫星光玻璃 (Dusk Aurora)' },
                { value: 'mint-fresh', label: '清新薄荷奶绿 (Mint Fresh)' },
                { value: 'obsidian-pro', label: '暗黑高密度控制台 (Obsidian Pro)' },
                { value: 'glass-minimal', label: '极简清透白 (Glass Minimal)' },
                { value: 'auto', label: '跟随系统明暗 (Auto)' }
              ]
            }
          }
        },
        {
          name: 'default_camera',
          selector: {
            select: {
              mode: 'dropdown',
              options: [
                { value: 'top', label: '清爽高角俯视 (Top)' },
                { value: 'axon', label: '三维自由旋转 (Axon)' }
              ]
            }
          }
        },
        {
          name: 'weather_entity',
          selector: { entity: { domain: 'weather' } }
        },
        {
          name: 'low_power',
          selector: { boolean: {} }
        }
      ]
    };
  }

  constructor() {
    super();
    this._shadow = this.attachShadow({ mode: 'open' });
    this._config = null;
    this._hass = null;
    this._viewer = null;
    this._viewerLoadToken = 0;

    // Navigation & View States
    this._activeTab = 'overview'; // 'overview' | 'devices' | 'energy'
    this._selectedRoomId = 'all';
    this._devicesRoomFilter = 'all';
    this._devicesStatusFilter = 'all';
    this._collapsedRooms = new Set();
    this._favorites = loadFavoriteEntities();
    this._selectedEnergyDayIdx = 13;
    this._envBreakdownExpanded = false;
    this._showHotspots = true;
    this._showEnvLayer = false;
    this._isFullscreen = false;
    this._themeOverride = null;

    this._latestProjectedRooms = [];
    this._configErrorMsg = '';
    this._engineNoticeMsg = '';
    this._wsDisconnected = false;
    this._customNowMs = null;

    // Optimistic UI overrides & coalesced service call timers
    this._optimistic = new Map();
    this._pendingCovers = new Map();
    this._debounceTimers = new Map();
    this._lastOverviewSig = '';
    this._lastScenesSig = '';

    this._onKeyDownEsc = (ev) => {
      if (ev.key === 'Escape') {
        if (this._drawerCtrl?.isOpen()) {
          this._drawerCtrl.close();
        } else if (this._isFullscreen) {
          this._toggleFullscreen(false);
        }
      }
    };

    this._buildStaticDom();
  }

  connectedCallback() {
    window.addEventListener('keydown', this._onKeyDownEsc);
    if (this._config && !this._viewer && !this._configErrorMsg) {
      this._mountViewer();
    }
  }

  disconnectedCallback() {
    window.removeEventListener('keydown', this._onKeyDownEsc);
    for (const timer of this._debounceTimers.values()) {
      clearTimeout(timer);
    }
    this._debounceTimers.clear();
    this._destroyViewer();
  }

  getCardSize() {
    return 8;
  }

  getGridOptions() {
    return {
      columns: 12,
      min_columns: 6,
      rows: 8,
      min_rows: 6
    };
  }

  setConfig(rawConfig) {
    if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
      this._config = { title: '三维家居概览', theme: 'warm-ivory', bindings: {} };
      this._sidecarSignature = '';
      this._configErrorMsg = '卡片配置格式无效，请检查 YAML 或可视化配置项。';
      this._destroyViewer();
      this._renderAllUi(true);
      return;
    }

    const prevModelUrl = this._config?.model_url;
    const prevLowPower = Boolean(this._config?.low_power);
    const prevSidecarSig = this._sidecarSignature ?? '';

    let nextSidecarSig = '';
    if (rawConfig.sidecar_metadata !== undefined && rawConfig.sidecar_metadata !== null) {
      try {
        nextSidecarSig = JSON.stringify(rawConfig.sidecar_metadata);
      } catch {
        nextSidecarSig = String(Date.now());
      }
    }
    this._sidecarSignature = nextSidecarSig;

    const configuredTheme = rawConfig.theme || rawConfig.bindings?.theme || 'warm-ivory';
    this._showHotspots = rawConfig.show_room_pins !== false;

    this._config = {
      title: typeof rawConfig.title === 'string' && rawConfig.title.trim() ? rawConfig.title.trim() : '三维家居概览',
      model_url: typeof rawConfig.model_url === 'string' ? rawConfig.model_url.trim() : '',
      model_buffer: rawConfig.model_buffer || null,
      sidecar_metadata: rawConfig.sidecar_metadata || null,
      // Default camera upgraded to clean high-angle 'top' plan view!
      default_camera: rawConfig.default_camera === 'axon' ? 'axon' : 'top',
      theme: configuredTheme,
      low_power: Boolean(rawConfig.low_power),
      motion_enabled: rawConfig.motion_enabled !== false,
      weather_entity: rawConfig.weather_entity || rawConfig.bindings?.weather_entity || rawConfig.bindings?.weather || null,
      show_room_pins: this._showHotspots,
      bindings: this._normalizeBindings(rawConfig.bindings, rawConfig.weather_entity)
    };

    // If current tab is 'energy' but new config has no energy entities, gracefully return to 'overview'
    if (this._activeTab === 'energy' && !hasValidEnergyBindings(this._config.bindings)) {
      this._activeTab = 'overview';
    }

    if (!this._config.model_url && !this._config.model_buffer) {
      this._configErrorMsg = '尚未配置有效的 3D 户型模型地址 (model_url)，请在卡片设置中填写 /local/... 路径。';
      this._sidecarSignature = '';
      this._destroyViewer();
      this._renderAllUi(true);
      return;
    }

    this._configErrorMsg = '';
    this._engineNoticeMsg = '';
    this._selectedRoomId = 'all';
    this._devicesRoomFilter = 'all';
    this._devicesStatusFilter = 'all';
    this._drawerCtrl?.close();

    this._applyActiveTheme();

    if (
      !this._viewer ||
      prevModelUrl !== this._config.model_url ||
      prevLowPower !== this._config.low_power ||
      prevSidecarSig !== this._sidecarSignature ||
      this._config.model_buffer
    ) {
      if (this.isConnected) {
        this._mountViewer();
      } else {
        this._renderAllUi(true);
      }
    } else {
      this._viewer.setBindings(this._config.bindings);
      this._viewer.setActive(this._activeTab === 'overview');
      this._renderAllUi(true);
    }
  }

  set hass(nextHass) {
    this._hass = nextHass;
    const disconnected = nextHass ? nextHass.connected === false : false;
    if (this._wsDisconnected !== disconnected) {
      this._wsDisconnected = disconnected;
    }

    this._applyActiveTheme();
    this._reconcileOptimisticWithHass();
    this._reconcilePendingCoversWithHass();
    const mergedStates = this._getEffectiveStates();

    if (this._viewer) {
      this._viewer.updateStates(
        mergedStates,
        null,
        this._config?.bindings?.weather || null,
        this._customNowMs ?? Date.now()
      );
    }

    this._renderAllUi(false);
  }

  get hass() {
    return this._hass;
  }

  setTheme(themeId) {
    this._themeOverride = themeId || null;
    this._applyActiveTheme();
    this._renderAllUi(true);
  }

  getTheme() {
    return this._resolveEffectiveTheme().id;
  }

  setActiveTab(tabId) {
    const hasEnergy = hasValidEnergyBindings(this._config?.bindings);
    const allowed = hasEnergy ? ['overview', 'devices', 'energy'] : ['overview', 'devices'];
    if (!allowed.includes(tabId)) return;
    if (this._activeTab === tabId) return;

    this._activeTab = tabId;
    this._syncTabVisibilityAndLifecycle();
    this._renderAllUi(true);
  }

  getActiveTab() {
    return this._activeTab;
  }

  setSimulatedTime(nowMs) {
    this._customNowMs = Number.isFinite(nowMs) ? nowMs : null;
    if (this._viewer) {
      this._viewer.updateStates(
        this._getEffectiveStates(),
        null,
        this._config?.bindings?.weather || null,
        this._customNowMs ?? Date.now()
      );
    }
    this._renderBriefing();
  }

  getViewer() {
    return this._viewer;
  }

  _resolveEffectiveTheme() {
    const rawId = this._themeOverride || this._config?.theme || 'warm-ivory';
    return resolveTheme(rawId, this._hass);
  }

  _applyActiveTheme() {
    const themeDef = this._resolveEffectiveTheme();
    applyThemeVars(this, themeDef);
    if (this._shellEl) {
      this._shellEl.setAttribute('data-theme', themeDef.id);
    }
    if (this._viewer) {
      this._viewer.setThemeVisuals({
        wallCapHex: themeDef.wallCapHex,
        exposure: themeDef.exposure
      });
    }
  }

  _normalizeBindings(raw = {}, topWeather = null) {
    const b = raw && typeof raw === 'object' ? raw : {};
    return {
      lights: b.lights && typeof b.lights === 'object' ? { ...b.lights } : {},
      switches: b.switches && typeof b.switches === 'object' ? { ...b.switches } : {},
      curtains: b.curtains && typeof b.curtains === 'object' ? { ...b.curtains } : {},
      climates: b.climates && typeof b.climates === 'object' ? { ...b.climates } : {},
      sensors: b.sensors && typeof b.sensors === 'object' ? { ...b.sensors } : {},
      room_sensors: b.room_sensors && typeof b.room_sensors === 'object' ? { ...b.room_sensors } : {},
      scenes: b.scenes || null,
      energy: b.energy && typeof b.energy === 'object' ? { ...b.energy } : null,
      weather: topWeather || b.weather_entity || b.weather || null
    };
  }

  _resolveLightBindingState(rawSpec, states) {
    const spec = parseDeviceBinding(rawSpec);
    const primarySt = spec.entity ? states[spec.entity] : null;
    const primaryOnline =
      Boolean(primarySt) && primarySt.state !== 'unavailable' && primarySt.state !== 'unknown';

    if (primaryOnline) {
      return {
        spec,
        activeEntityId: spec.entity,
        stateObj: primarySt,
        primaryStateObj: primarySt,
        usingFallback: false,
        isOffline: false
      };
    }

    if (spec.fallback) {
      const fbSt = states[spec.fallback];
      const fbOnline = Boolean(fbSt) && fbSt.state !== 'unavailable' && fbSt.state !== 'unknown';
      if (fbOnline) {
        return {
          spec,
          activeEntityId: spec.fallback,
          stateObj: fbSt,
          primaryStateObj: primarySt,
          usingFallback: true,
          isOffline: false
        };
      }
    }

    return {
      spec,
      activeEntityId: spec.entity,
      stateObj: primarySt,
      primaryStateObj: primarySt,
      usingFallback: false,
      isOffline: true
    };
  }

  _buildStaticDom() {
    const styleEl = document.createElement('style');
    styleEl.textContent = CARD_STYLES;

    this._shellEl = el('div', 'card-shell');
    this._shellEl.setAttribute('data-testid', 'card-shell');

    // WebSocket disconnect light banner
    this._wsBannerEl = el('div', 'banner-bar');
    this._wsBannerEl.hidden = true;
    this._wsBannerEl.setAttribute('data-testid', 'ws-reconnect-banner');
    this._wsBannerEl.append(
      el('span', 'banner-dot'),
      el('span', '', '连接已断开，正在自动重连 Home Assistant…')
    );

    // Responsive Non-Clipping Top Bar
    const headerEl = el('header', 'top-header');
    headerEl.setAttribute('data-testid', 'top-header');

    const leftWrap = el('div', 'header-left');
    this._titleEl = el('h2', 'card-title', '三维家居概览');
    this._skyPillEl = el('span', 'pill', '柔和自然光');
    this._skyPillEl.setAttribute('data-testid', 'pill-sky');
    leftWrap.append(this._titleEl, this._skyPillEl);

    this._desktopNavEl = el('nav', 'header-center-nav');
    this._desktopNavEl.setAttribute('role', 'tablist');
    this._desktopNavEl.setAttribute('data-testid', 'desktop-tab-nav');

    this._briefRowEl = el('div', 'header-right-pills');
    this._briefRowEl.setAttribute('data-testid', 'briefing-bar');

    headerEl.append(leftWrap, this._desktopNavEl, this._briefRowEl);

    // --- Tab 1: 3D Overview (Keep-Alive DOM) ---
    this._tabOverviewEl = el('div', 'tab-panel-overview');
    this._tabOverviewEl.setAttribute('data-tab-panel', 'overview');

    const overviewGrid = el('div', 'overview-layout');

    // Left 64%: Locked-Height 3D Stage
    this._stageWrapEl = el('div', 'stage-wrap');
    this._stageWrapEl.setAttribute('data-testid', 'stage-wrap');
    this._canvasHostEl = el('div', 'canvas-host');
    this._pinLayerEl = el('div', 'room-pin-layer');
    this._pinLayerEl.setAttribute('data-testid', 'room-hotspot-layer');

    this._noticeToastEl = el('div', 'notice-toast');
    this._noticeToastEl.setAttribute('data-testid', 'degraded-notice');
    this._noticeToastEl.hidden = true;

    const controlsWrap = el('div', 'stage-controls');

    const leftCluster = el('div', 'ctrl-cluster');
    const camGroup = el('div', 'ctrl-group');
    this._btnTop = el('button', 'ctrl-btn', '俯视');
    this._btnTop.type = 'button';
    this._btnTop.setAttribute('data-camera', 'top');
    this._btnTop.addEventListener('click', () => this._switchCamera('top'));

    this._btnAxon = el('button', 'ctrl-btn', '三维');
    this._btnAxon.type = 'button';
    this._btnAxon.setAttribute('data-camera', 'axon');
    this._btnAxon.addEventListener('click', () => this._switchCamera('axon'));
    camGroup.append(this._btnTop, this._btnAxon);
    leftCluster.append(camGroup);

    const rightCluster = el('div', 'ctrl-cluster');
    const layerGroup = el('div', 'ctrl-group');

    this._btnWallCutaway = el('button', 'ctrl-btn');
    this._btnWallCutaway.type = 'button';
    this._btnWallCutaway.setAttribute('data-testid', 'toggle-smart-cutaway');
    this._btnWallCutaway.title = '三维旋转视角下自动降矮遮挡视线的前景外墙';
    this._wallTxtFull = el('span', 'ctrl-txt-full', '墙体:智能剖切');
    this._wallTxtShort = el('span', 'ctrl-txt-short', '剖切');
    this._btnWallCutaway.append(this._wallTxtFull, this._wallTxtShort);
    this._btnWallCutaway.addEventListener('click', () => {
      if (!this._viewer) return;
      const next = this._viewer.getWallMode() === 'smart' ? 'full' : 'smart';
      this._viewer.setWalls(next);
      this._syncStageButtons();
    });

    this._btnPinsToggle = el('button', 'ctrl-btn', '标记');
    this._btnPinsToggle.type = 'button';
    this._btnPinsToggle.setAttribute('data-testid', 'toggle-room-hotspots');
    this._btnPinsToggle.addEventListener('click', () => {
      this._showHotspots = !this._showHotspots;
      this._syncStageButtons();
      this._updateRoomPins(this._latestProjectedRooms);
    });

    this._btnEnvLayer = el('button', 'ctrl-btn');
    this._btnEnvLayer.type = 'button';
    this._btnEnvLayer.setAttribute('data-testid', 'toggle-env-layer');
    this._btnEnvLayer.append(el('span', 'ctrl-txt-full', '温湿层'), el('span', 'ctrl-txt-short', '温湿'));
    this._btnEnvLayer.addEventListener('click', () => {
      this._showEnvLayer = !this._showEnvLayer;
      this._syncStageButtons();
      this._updateRoomPins(this._latestProjectedRooms);
    });

    this._btnFullscreen = el('button', 'ctrl-btn');
    this._btnFullscreen.type = 'button';
    this._btnFullscreen.setAttribute('data-testid', 'toggle-fullscreen-3d');
    this._fsTxtFull = el('span', 'ctrl-txt-full', '全屏 3D');
    this._fsTxtShort = el('span', 'ctrl-txt-short', '全屏');
    this._btnFullscreen.append(this._fsTxtFull, this._fsTxtShort);
    this._btnFullscreen.addEventListener('click', () => this._toggleFullscreen(!this._isFullscreen));

    layerGroup.append(this._btnWallCutaway, this._btnPinsToggle, this._btnEnvLayer, this._btnFullscreen);
    rightCluster.append(layerGroup);

    controlsWrap.append(leftCluster, rightCluster);
    this._stageWrapEl.append(this._canvasHostEl, this._pinLayerEl, this._noticeToastEl, controlsWrap);

    // Right 36%: Home Overview Sidebar
    const sidebarEl = el('div', 'overview-sidebar');
    sidebarEl.setAttribute('data-testid', 'overview-sidebar');

    this._healthBarEl = el('button', 'health-alert-bar');
    this._healthBarEl.type = 'button';
    this._healthBarEl.hidden = true;
    this._healthBarEl.setAttribute('data-testid', 'health-alert-bar');
    this._healthBarEl.addEventListener('click', () => {
      this._devicesRoomFilter = 'all';
      this._devicesStatusFilter = 'offline';
      this.setActiveTab('devices');
    });

    this._envCardEl = el('div', 'env-split-card');
    this._envCardEl.hidden = true;
    this._envCardEl.setAttribute('data-testid', 'env-split-card');
    this._envCardEl.addEventListener('click', () => {
      this._envBreakdownExpanded = !this._envBreakdownExpanded;
      this._renderEnvCard();
    });

    // Pragmatic Quick Scenes (dynamically pruned by bound device domains)
    this._scenesBlockEl = el('div', 'scenes-block');
    this._scenesBlockEl.setAttribute('data-testid', 'pragmatic-scenes-block');
    const scenesHead = el('div', 'sidebar-sec-head');
    scenesHead.append(el('span', 'sidebar-sec-title', '快捷场景'));
    this._scenesRowEl = el('div', 'scenes-row');
    this._scenesRowEl.setAttribute('data-testid', 'pragmatic-scenes-row');
    this._scenesBlockEl.append(scenesHead, this._scenesRowEl);

    // Quick Room/Favorite Device Section
    const quickSecHead = el('div', 'sidebar-sec-head');
    this._quickSecTitleEl = el('span', 'sidebar-sec-title', '快捷设备控制');
    this._jumpToDevicesBtn = el('button', 'jump-link-btn', '全部设备 ›');
    this._jumpToDevicesBtn.type = 'button';
    this._jumpToDevicesBtn.setAttribute('data-testid', 'jump-to-devices-tab');
    this._jumpToDevicesBtn.addEventListener('click', () => {
      this._devicesRoomFilter = this._selectedRoomId || 'all';
      this._devicesStatusFilter = 'all';
      this.setActiveTab('devices');
    });
    quickSecHead.append(this._quickSecTitleEl, this._jumpToDevicesBtn);

    this._roomTabsEl = el('div', 'room-tabs');
    this._roomTabsEl.setAttribute('role', 'tablist');
    this._deviceGridEl = el('div', 'device-grid');
    this._deviceGridEl.setAttribute('data-testid', 'device-drawer');

    sidebarEl.append(
      this._healthBarEl,
      this._envCardEl,
      this._scenesBlockEl,
      quickSecHead,
      this._roomTabsEl,
      this._deviceGridEl
    );

    overviewGrid.append(this._stageWrapEl, sidebarEl);
    this._tabOverviewEl.append(overviewGrid);

    // --- Tab 2: Devices Control (Keep-Alive DOM) ---
    this._tabDevicesEl = el('div', 'tab-panel-devices');
    this._tabDevicesEl.hidden = true;
    this._tabDevicesEl.setAttribute('data-tab-panel', 'devices');

    // --- Tab 3: Whole-Home Energy (Keep-Alive DOM, On-Demand) ---
    this._tabEnergyEl = el('div', 'tab-panel-energy');
    this._tabEnergyEl.hidden = true;
    this._tabEnergyEl.setAttribute('data-tab-panel', 'energy');

    // Mobile Floating Bottom Tab Bar (<768px)
    this._mobileNavEl = el('nav', 'mobile-bottom-nav');
    this._mobileNavEl.setAttribute('role', 'tablist');
    this._mobileNavEl.setAttribute('data-testid', 'mobile-bottom-nav');

    // Right Slide-Over Detail & Scene Confirmation Drawer
    this._drawerCtrl = createDeviceDrawerController({
      hostShellEl: this._shellEl,
      onClose: () => {
        // Keep room/status filters and scroll positions 100% intact
      },
      renderDeviceControlBody: (item) => this._buildDeviceTile(item, { insideDrawer: true }),
      isFavorite: (entityId) => this._favorites.has(entityId),
      onToggleFavorite: (entityId) => {
        if (this._favorites.has(entityId)) {
          this._favorites.delete(entityId);
        } else {
          this._favorites.add(entityId);
        }
        saveFavoriteEntities(this._favorites);
        this._renderAllUi(true);
      },
      getHass: () => this._hass,
      getNowMs: () => this._customNowMs ?? Date.now(),
      onConfirmScene: (sceneId) => this._executePragmaticScene(sceneId)
    });

    this._shellEl.append(
      this._wsBannerEl,
      headerEl,
      this._tabOverviewEl,
      this._tabDevicesEl,
      this._tabEnergyEl,
      this._mobileNavEl,
      this._drawerCtrl.backdropEl,
      this._drawerCtrl.panelEl
    );

    this._shadow.append(styleEl, this._shellEl);
  }

  _toggleFullscreen(enable) {
    this._isFullscreen = Boolean(enable);
    this._shellEl.classList.toggle('is-fullscreen', this._isFullscreen);
    if (this._fsTxtFull) this._fsTxtFull.textContent = this._isFullscreen ? '退出全屏' : '全屏 3D';
    if (this._fsTxtShort) this._fsTxtShort.textContent = this._isFullscreen ? '退出' : '全屏';
    this._syncStageButtons();
    if (this._viewer && this._activeTab === 'overview') {
      requestAnimationFrame(() => {
        this._viewer?.setActive(true);
      });
    }
  }

  _syncTabVisibilityAndLifecycle() {
    this._tabOverviewEl.hidden = this._activeTab !== 'overview';
    this._tabDevicesEl.hidden = this._activeTab !== 'devices';
    this._tabEnergyEl.hidden = this._activeTab !== 'energy';

    if (this._viewer) {
      this._viewer.setActive(this._activeTab === 'overview');
    }
  }

  async _mountViewer() {
    const token = ++this._viewerLoadToken;
    this._destroyViewer();
    if (!this._config) return;

    this._renderAllUi(true);
    const themeDef = this._resolveEffectiveTheme();

    try {
      const viewer = await createFloorplanViewer({
        host: this._canvasHostEl,
        modelUrl: this._config.model_url,
        modelBuffer: this._config.model_buffer,
        sidecarMetadata: this._config.sidecar_metadata,
        bindings: this._config.bindings,
        initialStates: this._getEffectiveStates(),
        initialCamera: this._config.default_camera,
        lowPower: this._config.low_power,
        motionEnabled: this._config.motion_enabled,
        wallStyle: { capColor: themeDef.wallCapHex, opacity: 0.56 },
        hassConfig: this._hass?.config || null,
        onFrame: ({ projectedRooms }) => {
          this._latestProjectedRooms = projectedRooms || [];
          this._updateRoomPins(this._latestProjectedRooms);
          this._renderBriefing();
        },
        onRoomTap: (room) => {
          this._selectedRoomId = this._selectedRoomId === room.id ? 'all' : room.id;
          this._devicesRoomFilter = this._selectedRoomId;
          this._renderAllUi(true);
        },
        onLightTap: (lightMeta) => {
          const rawSpec = this._config?.bindings?.lights?.[lightMeta.id];
          if (rawSpec) {
            const resolved = this._resolveLightBindingState(rawSpec, this._getEffectiveStates());
            if (!resolved.isOffline && resolved.activeEntityId) {
              this._toggleBinaryDevice(resolved.activeEntityId);
              return;
            }
          }
          if (lightMeta.roomId) {
            this._selectedRoomId = lightMeta.roomId;
            this._renderAllUi(true);
          }
        },
        onNotice: (notice) => {
          if (token !== this._viewerLoadToken) return;
          this._engineNoticeMsg = notice?.message || '';
          this._renderNoticeState();
        }
      });

      if (token !== this._viewerLoadToken) {
        viewer.destroy();
        return;
      }

      this._viewer = viewer;
      this._viewer.setThemeVisuals({
        wallCapHex: themeDef.wallCapHex,
        exposure: themeDef.exposure
      });

      if (this._customNowMs !== null) {
        this._viewer.updateStates(
          this._getEffectiveStates(),
          null,
          this._config.bindings.weather,
          this._customNowMs
        );
      }

      this._viewer.setActive(this._activeTab === 'overview');
      this._syncStageButtons();
      this._renderAllUi(true);
    } catch (err) {
      if (token !== this._viewerLoadToken) return;
      this._engineNoticeMsg = `三维视图初始化异常：${err?.message || '请检查模型文件格式'}`;
      this._renderAllUi(true);
    }
  }

  _destroyViewer() {
    if (this._viewer) {
      this._viewer.destroy();
      this._viewer = null;
    }
    this._latestProjectedRooms = [];
    if (this._pinLayerEl) {
      this._pinLayerEl.replaceChildren();
    }
  }

  _switchCamera(mode) {
    if (!this._viewer) return;
    this._viewer.setCamera(mode, true);
    this._syncStageButtons();
  }

  _syncStageButtons() {
    const mode = this._viewer ? this._viewer.getCameraMode() : (this._config?.default_camera || 'top');
    this._btnTop.setAttribute('aria-pressed', String(mode === 'top'));
    this._btnAxon.setAttribute('aria-pressed', String(mode === 'axon'));

    const smartWall = this._viewer ? this._viewer.getWallMode() === 'smart' : true;
    this._btnWallCutaway.setAttribute('aria-pressed', String(smartWall));
    if (this._wallTxtFull) this._wallTxtFull.textContent = smartWall ? '墙体:智能剖切' : '墙体:完整';
    if (this._wallTxtShort) this._wallTxtShort.textContent = smartWall ? '剖切' : '完整';

    this._btnPinsToggle.setAttribute('aria-pressed', String(this._showHotspots));
    this._btnEnvLayer.setAttribute('aria-pressed', String(this._showEnvLayer));
    this._btnFullscreen.setAttribute('aria-pressed', String(this._isFullscreen));
  }

  _getEffectiveStates() {
    const base = this._hass?.states || {};
    if (this._optimistic.size === 0) return base;
    const now = Date.now();
    const merged = { ...base };
    for (const [entityId, opt] of this._optimistic.entries()) {
      if (now > opt.expiresAt) {
        this._optimistic.delete(entityId);
        continue;
      }
      const prev = base[entityId] || { state: 'off', attributes: {} };
      if (prev.state === 'unavailable' || prev.state === 'unknown') {
        this._optimistic.delete(entityId);
        continue;
      }
      merged[entityId] = {
        ...prev,
        state: opt.state ?? prev.state,
        attributes: {
          ...(prev.attributes || {}),
          ...(opt.attributes || {})
        }
      };
    }
    return merged;
  }

  _reconcileOptimisticWithHass() {
    if (!this._hass?.states || this._optimistic.size === 0) return;
    const now = Date.now();
    for (const [entityId, opt] of this._optimistic.entries()) {
      if (now > opt.expiresAt) {
        this._optimistic.delete(entityId);
        continue;
      }
      const real = this._hass.states[entityId];
      if (!real) continue;
      if (real.state === 'unavailable' || real.state === 'unknown') {
        this._optimistic.delete(entityId);
        continue;
      }
      const stateMatch = opt.state === undefined || real.state === opt.state;
      let attrMatch = true;
      if (opt.attributes) {
        for (const [k, v] of Object.entries(opt.attributes)) {
          if (typeof v === 'number' && Number.isFinite(real.attributes?.[k])) {
            if (Math.abs(real.attributes[k] - v) > 2) attrMatch = false;
          } else if (real.attributes?.[k] !== v) {
            attrMatch = false;
          }
        }
      }
      if (stateMatch && attrMatch && !this._debounceTimers.has(entityId)) {
        this._optimistic.delete(entityId);
      }
    }
  }

  _reconcilePendingCoversWithHass() {
    if (!this._hass?.states || this._pendingCovers.size === 0) return;
    const now = Date.now();
    for (const [entityId, pending] of this._pendingCovers.entries()) {
      if (now > pending.expiresAt) {
        this._pendingCovers.delete(entityId);
        continue;
      }
      const real = this._hass.states[entityId];
      if (!real || real.state === 'unavailable') {
        this._pendingCovers.delete(entityId);
        continue;
      }
      const curPos = real.attributes?.current_position;
      if (
        Number.isFinite(pending.targetPos) &&
        Number.isFinite(curPos) &&
        Math.abs(curPos - pending.targetPos) <= 1
      ) {
        this._pendingCovers.delete(entityId);
      } else if (
        pending.targetPos === null &&
        real.state !== 'opening' &&
        real.state !== 'closing' &&
        curPos !== pending.initialPos
      ) {
        this._pendingCovers.delete(entityId);
      }
    }
  }

  _applyOptimisticAndCall(entityId, nextPatch, domain, service, serviceData) {
    const current = this._getEffectiveStates()[entityId] || { state: 'off', attributes: {} };
    this._optimistic.set(entityId, {
      state: nextPatch.state ?? current.state,
      attributes: {
        ...(current.attributes || {}),
        ...(nextPatch.attributes || {})
      },
      expiresAt: Date.now() + 2200
    });

    const merged = this._getEffectiveStates();
    if (this._viewer) {
      this._viewer.updateStates(
        merged,
        null,
        this._config?.bindings?.weather || null,
        this._customNowMs ?? Date.now()
      );
    }
    this._renderAllUi(true);

    const existingTimer = this._debounceTimers.get(entityId);
    if (existingTimer) clearTimeout(existingTimer);

    const timer = setTimeout(() => {
      this._debounceTimers.delete(entityId);
      if (typeof this._hass?.callService === 'function') {
        Promise.resolve(
          this._hass.callService(domain, service, { entity_id: entityId, ...serviceData })
        ).catch(() => {
          this._optimistic.delete(entityId);
          this._renderAllUi(true);
        });
      }
    }, 85);

    this._debounceTimers.set(entityId, timer);
  }

  _callCoverService(entityId, service, serviceData = {}, pendingMeta = null) {
    if (service === 'stop_cover') {
      const existingTimer = this._debounceTimers.get(entityId);
      if (existingTimer) {
        clearTimeout(existingTimer);
        this._debounceTimers.delete(entityId);
      }
      this._pendingCovers.delete(entityId);
      this._renderAllUi(true);
      if (typeof this._hass?.callService === 'function') {
        Promise.resolve(this._hass.callService('cover', 'stop_cover', { entity_id: entityId })).catch(() => {});
      }
      return;
    }

    const curSt = this._hass?.states?.[entityId];
    const curPos = Number.isFinite(curSt?.attributes?.current_position)
      ? Math.round(curSt.attributes.current_position)
      : null;

    if (pendingMeta) {
      this._pendingCovers.set(entityId, {
        ...pendingMeta,
        initialPos: curPos,
        expiresAt: Date.now() + 8000
      });
      for (const root of [this._deviceGridEl, this._drawerCtrl?.panelEl]) {
        const subNode = root?.querySelector(`[data-entity-id="${entityId}"] .tile-sub`);
        if (subNode && curPos !== null) {
          const roomLabel = subNode.textContent.split(' · ')[0] || '';
          const baseText = curPos === 0 ? '已闭合' : `开启 ${curPos}%`;
          subNode.textContent = `${roomLabel} · ${pendingMeta.label}（当前 ${baseText}）`;
        }
      }
    }

    const existingTimer = this._debounceTimers.get(entityId);
    if (existingTimer) clearTimeout(existingTimer);

    const timer = setTimeout(() => {
      this._debounceTimers.delete(entityId);
      if (typeof this._hass?.callService === 'function') {
        Promise.resolve(
          this._hass.callService('cover', service, { entity_id: entityId, ...serviceData })
        ).catch(() => {
          this._pendingCovers.delete(entityId);
          this._renderAllUi(true);
        });
      }
    }, 60);

    this._debounceTimers.set(entityId, timer);
  }

  _toggleBinaryDevice(entityId) {
    const states = this._getEffectiveStates();
    const st = states[entityId];
    if (!st || st.state === 'unavailable' || st.state === 'unknown') return;
    const domain = entityId.split('.')[0] || 'light';
    const nextOn = st.state !== 'on';
    this._applyOptimisticAndCall(
      entityId,
      {
        state: nextOn ? 'on' : 'off',
        attributes:
          nextOn && domain === 'light' && !Number.isFinite(st.attributes?.brightness)
            ? { brightness: 255 }
            : {}
      },
      domain,
      nextOn ? 'turn_on' : 'turn_off',
      {}
    );
  }

  _quickToggleAnyItem(item) {
    if (item.isOffline) return;
    if (item.kind === 'light' || item.kind === 'switch') {
      this._toggleBinaryDevice(item.activeEntityId || item.entityId);
    } else if (item.kind === 'climate') {
      const nextMode = item.stateObj?.state === 'off' ? 'cool' : 'off';
      this._applyOptimisticAndCall(
        item.entityId,
        { state: nextMode },
        'climate',
        'set_hvac_mode',
        { hvac_mode: nextMode }
      );
    } else if (item.kind === 'cover') {
      const curPos = Number.isFinite(item.stateObj?.attributes?.current_position)
        ? item.stateObj.attributes.current_position
        : (item.stateObj?.state === 'open' ? 100 : 0);
      if (curPos > 0) {
        this._callCoverService(item.entityId, 'close_cover', {}, { targetPos: 0, label: '正在合上 → 0%' });
      } else {
        this._callCoverService(item.entityId, 'open_cover', {}, { targetPos: 100, label: '正在拉开 → 100%' });
      }
    }
  }

  _resolveMappedSceneEntity(sceneId) {
    return resolveMappedSceneEntity(this._config?.bindings?.scenes, sceneId);
  }

  _renderPragmaticScenes(items = [], force = false) {
    if (!this._scenesBlockEl || !this._scenesRowEl) return;
    const visibleScenes = filterPragmaticScenes(items, this._config?.bindings?.scenes);
    const sig = visibleScenes.map((sc) => sc.id).join(',');
    if (!force && sig === this._lastScenesSig) {
      return;
    }
    this._lastScenesSig = sig;

    if (visibleScenes.length === 0) {
      this._scenesRowEl.replaceChildren();
      this._scenesBlockEl.hidden = true;
      return;
    }

    const btns = visibleScenes.map((sc) => {
      const sb = el('button', 'scene-pill-btn', sc.label);
      sb.type = 'button';
      sb.setAttribute('data-scene-id', sc.id);
      sb.addEventListener('click', () => this._openSceneConfirm(sc.id));
      return sb;
    });
    this._scenesRowEl.replaceChildren(...btns);
    this._scenesBlockEl.hidden = false;
  }

  _previewSceneTargets(sceneId) {
    const mappedSceneId = this._resolveMappedSceneEntity(sceneId);
    const { items } = this._collectGroupedDevices();
    let candidates = [];
    if (sceneId === 'lights_on' || sceneId === 'lights_off' || sceneId === 'home') {
      candidates = items.filter((it) => it.kind === 'light' || it.kind === 'switch');
      if (sceneId === 'home') {
        const livingLights = candidates.filter((it) => /living|dining|entry/.test(it.roomId));
        if (livingLights.length > 0) candidates = livingLights;
      }
    } else if (sceneId === 'ac_off') {
      candidates = items.filter((it) => it.kind === 'climate');
    } else if (sceneId === 'away') {
      candidates = items.filter((it) => it.kind === 'light' || it.kind === 'switch' || it.kind === 'climate');
    }
    const online = candidates.filter((it) => !it.isOffline);
    const offlineSkipped = candidates.length - online.length;
    return { online, onlineCount: online.length, offlineSkipped, mappedSceneId };
  }

  _openSceneConfirm(sceneId) {
    const preview = this._previewSceneTargets(sceneId);
    this._drawerCtrl.openSceneConfirmation(sceneId, preview);
  }

  _executePragmaticScene(sceneId) {
    const sceneDef = PRAGMATIC_SCENES.find((s) => s.id === sceneId);
    const preview = this._previewSceneTargets(sceneId);

    // Mutually exclusive: when user explicitly binds a HA `scene.*` or `script.*` entity,
    // ONLY invoke that custom HA scene/script without stacking built-in per-device turn_on/turn_off!
    if (preview.mappedSceneId) {
      const dom = preview.mappedSceneId.split('.')[0];
      if (typeof this._hass?.callService === 'function') {
        Promise.resolve(
          this._hass.callService(dom, 'turn_on', { entity_id: preview.mappedSceneId })
        ).catch(() => {});
      }
      return `已触发自定义场景「${sceneDef?.label || sceneId}」（${preview.mappedSceneId}）。`;
    }

    let changedCount = 0;
    for (const item of preview.online) {
      const targetId = item.activeEntityId || item.entityId;
      const domain = targetId.split('.')[0];
      if (sceneId === 'lights_on' || sceneId === 'home') {
        this._applyOptimisticAndCall(
          targetId,
          { state: 'on', attributes: domain === 'light' ? { brightness: 230 } : {} },
          domain,
          'turn_on',
          {}
        );
        changedCount++;
      } else if (sceneId === 'lights_off') {
        this._applyOptimisticAndCall(targetId, { state: 'off' }, domain, 'turn_off', {});
        changedCount++;
      } else if (sceneId === 'ac_off') {
        this._applyOptimisticAndCall(item.entityId, { state: 'off' }, 'climate', 'set_hvac_mode', { hvac_mode: 'off' });
        changedCount++;
      } else if (sceneId === 'away') {
        if (item.kind === 'climate') {
          this._applyOptimisticAndCall(item.entityId, { state: 'off' }, 'climate', 'set_hvac_mode', { hvac_mode: 'off' });
        } else {
          this._applyOptimisticAndCall(targetId, { state: 'off' }, domain, 'turn_off', {});
        }
        changedCount++;
      }
    }

    const skipNote = preview.offlineSkipped > 0 ? `，自动跳过 ${preview.offlineSkipped} 台离线设备` : '';
    return `已执行「${sceneDef?.label || sceneId}」：同步回读 ${changedCount} 台设备状态${skipNote}。`;
  }

  _renderNavTabs() {
    const hasEnergy = hasValidEnergyBindings(this._config?.bindings);
    const tabs = [
      { id: 'overview', label: '3D 户型' },
      { id: 'devices', label: '设备' },
      ...(hasEnergy ? [{ id: 'energy', label: '能源' }] : [])
    ];

    const buildBtn = (t, cls) => {
      const btn = el('button', cls, t.label);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('data-main-tab', t.id);
      btn.setAttribute('aria-selected', String(this._activeTab === t.id));
      btn.addEventListener('click', () => this.setActiveTab(t.id));
      return btn;
    };

    this._desktopNavEl.replaceChildren(...tabs.map((t) => buildBtn(t, 'nav-tab-btn')));
    this._mobileNavEl.replaceChildren(...tabs.map((t) => buildBtn(t, 'mobile-nav-btn')));
  }

  _renderAllUi(forceRebuild = false) {
    this._titleEl.textContent = this._config?.title || '三维家居概览';
    this._wsBannerEl.hidden = !this._wsDisconnected;
    this._renderNavTabs();
    this._syncTabVisibilityAndLifecycle();
    this._syncStageButtons();
    this._renderNoticeState();
    this._renderBriefing();
    this._renderEnvCard();
    this._updateRoomPins(this._latestProjectedRooms);

    const { roomsWithDevices, items } = this._collectGroupedDevices();
    this._renderHealthAlertBar(items);
    this._renderPragmaticScenes(items, forceRebuild);
    this._renderOverviewDevices(roomsWithDevices, items, forceRebuild);

    // Update Tab 2 (Devices)
    renderDevicesTab({
      containerEl: this._tabDevicesEl,
      roomsWithDevices,
      items,
      roomFilter: this._devicesRoomFilter,
      statusFilter: this._devicesStatusFilter,
      collapsedRooms: this._collapsedRooms,
      favoriteSet: this._favorites,
      formatStatusText: (it, st) => this._formatDeviceStatusText(it, st),
      onChangeRoomFilter: (nextRoom) => {
        this._devicesRoomFilter = nextRoom;
        this._renderAllUi(true);
      },
      onChangeStatusFilter: (nextStatus) => {
        this._devicesStatusFilter = nextStatus;
        this._renderAllUi(true);
      },
      onToggleRoomCollapse: (roomId) => {
        if (this._collapsedRooms.has(roomId)) {
          this._collapsedRooms.delete(roomId);
        } else {
          this._collapsedRooms.add(roomId);
        }
        this._renderAllUi(true);
      },
      onQuickToggleItem: (it) => this._quickToggleAnyItem(it),
      onOpenItemDetail: (it) => this._drawerCtrl.openDevice(it, items, 'control')
    });

    // Update Tab 3 (Energy) strictly when configured
    if (hasValidEnergyBindings(this._config?.bindings)) {
      renderEnergyTab({
        containerEl: this._tabEnergyEl,
        bindings: this._config.bindings,
        states: this._getEffectiveStates(),
        hass: this._hass,
        selectedDayIdx: this._selectedEnergyDayIdx,
        onSelectDay: (idx) => {
          this._selectedEnergyDayIdx = idx;
          renderEnergyTab({
            containerEl: this._tabEnergyEl,
            bindings: this._config.bindings,
            states: this._getEffectiveStates(),
            hass: this._hass,
            selectedDayIdx: this._selectedEnergyDayIdx,
            onSelectDay: (nextIdx) => {
              this._selectedEnergyDayIdx = nextIdx;
              this._renderAllUi(false);
            },
            nowMs: this._customNowMs ?? Date.now()
          });
        },
        nowMs: this._customNowMs ?? Date.now()
      });
    } else {
      this._tabEnergyEl.replaceChildren();
    }

    this._drawerCtrl.updateItems(items);
  }

  _renderNoticeState() {
    const msg = this._configErrorMsg || this._engineNoticeMsg;
    if (msg) {
      this._noticeToastEl.textContent = msg;
      this._noticeToastEl.hidden = false;
    } else {
      this._noticeToastEl.textContent = '';
      this._noticeToastEl.hidden = true;
    }
  }

  _renderHealthAlertBar(items = []) {
    if (!this._healthBarEl) return;
    const fallbackCount = items.filter((it) => it.usingFallback && !it.isOffline).length;
    const offlineCount = items.filter((it) => it.isOffline).length;

    if (fallbackCount === 0 && offlineCount === 0) {
      this._healthBarEl.hidden = true;
      this._healthBarEl.replaceChildren();
      return;
    }

    const parts = [];
    if (fallbackCount > 0) parts.push(`🟠 ${fallbackCount} 路仅墙控`);
    if (offlineCount > 0) parts.push(`🔴 ${offlineCount} 台离线`);

    const left = el('span', 'health-badges-wrap', parts.join(' · '));
    const right = el('span', '', '排查 ›');
    this._healthBarEl.replaceChildren(left, right);
    this._healthBarEl.hidden = false;
  }

  _collectEnvSensorData() {
    const states = this._getEffectiveStates();
    const b = this._config?.bindings || {};
    const metaRooms = (this._viewer?.metadata?.rooms || []).filter((r) => r.type !== 'bay');

    const readNum = (rawSpec) => {
      const eid = parseDeviceBinding(rawSpec).entity;
      if (!eid || !states[eid]) return null;
      const st = states[eid];
      if (st.state === 'unavailable' || st.state === 'unknown') return null;
      const v = Number.parseFloat(st.state);
      return Number.isFinite(v) ? v : null;
    };

    const mainTemp = readNum(b.sensors?.temperature);
    const mainHumi = readNum(b.sensors?.humidity);

    // Collect per-room temperature/humidity readings (from explicit room_sensors or climate current_temperature)
    const roomReadings = [];
    const roomEnvTextById = new Map();

    for (const r of metaRooms) {
      const rs = b.room_sensors?.[r.id];
      let rTemp = rs ? readNum(rs.temperature) : null;
      let rHumi = rs ? readNum(rs.humidity) : null;

      if (rTemp === null && b.climates?.[r.id]) {
        const acId = parseDeviceBinding(b.climates[r.id]).entity;
        const acSt = acId ? states[acId] : null;
        if (
          acSt &&
          acSt.state !== 'unavailable' &&
          Number.isFinite(acSt.attributes?.current_temperature)
        ) {
          rTemp = Number(acSt.attributes.current_temperature);
        }
      }

      if (rTemp !== null || rHumi !== null) {
        const parts = [];
        if (rTemp !== null) parts.push(`${rTemp.toFixed(1)}°C`);
        if (rHumi !== null) parts.push(`${Math.round(rHumi)}%`);
        roomReadings.push({ roomId: r.id, roomName: r.name, temp: rTemp, humi: rHumi, text: parts.join(' · ') });
        roomEnvTextById.set(r.id, parts.join(' '));
      }
    }

    // If main indoor sensor is configured but living room wasn't in room_sensors, expose it on primary living room for 3D env layer
    if ((mainTemp !== null || mainHumi !== null) && roomEnvTextById.size === 0 && metaRooms[0]) {
      const p = [];
      if (mainTemp !== null) p.push(`${mainTemp.toFixed(1)}°C`);
      if (mainHumi !== null) p.push(`${Math.round(mainHumi)}%`);
      roomEnvTextById.set(metaRooms[0].id, p.join(' '));
    }

    const hasConfiguredIndoor = Boolean(
      b.sensors?.temperature ||
      b.sensors?.humidity ||
      Object.keys(b.room_sensors || {}).length > 0
    );

    const indoorTemp =
      mainTemp !== null
        ? mainTemp
        : hasConfiguredIndoor && roomReadings.some((x) => x.temp !== null)
          ? roomReadings.filter((x) => x.temp !== null).reduce((a, c) => a + c.temp, 0) /
            roomReadings.filter((x) => x.temp !== null).length
          : null;
    const indoorHumi =
      mainHumi !== null
        ? mainHumi
        : hasConfiguredIndoor && roomReadings.some((x) => x.humi !== null)
          ? roomReadings.filter((x) => x.humi !== null).reduce((a, c) => a + c.humi, 0) /
            roomReadings.filter((x) => x.humi !== null).length
          : null;

    // Outdoor weather.* attributes (only rendered when indoor sensors are configured OR weather has explicit outdoor temp)
    const wxId = b.weather;
    const wxSt = wxId ? states[wxId] : null;
    const outTemp =
      hasConfiguredIndoor &&
      wxSt &&
      wxSt.state !== 'unavailable' &&
      Number.isFinite(wxSt.attributes?.temperature)
        ? Number(wxSt.attributes.temperature)
        : null;
    const outHumi =
      hasConfiguredIndoor &&
      wxSt &&
      wxSt.state !== 'unavailable' &&
      Number.isFinite(wxSt.attributes?.humidity)
        ? Number(wxSt.attributes.humidity)
        : null;

    return {
      hasConfiguredIndoor,
      indoorTemp,
      indoorHumi,
      outTemp,
      outHumi,
      roomReadings,
      roomEnvTextById
    };
  }

  _renderEnvCard() {
    if (!this._envCardEl) return;
    const env = this._collectEnvSensorData();

    if (!env.hasConfiguredIndoor || (env.indoorTemp === null && env.indoorHumi === null)) {
      this._envCardEl.hidden = true;
      this._envCardEl.replaceChildren();
      return;
    }

    const hasOutdoor = env.outTemp !== null;
    const splitMain = el('div', `env-split-main${hasOutdoor ? '' : ' single-col'}`);

    const indoorBox = el('div', 'env-half indoor');
    indoorBox.setAttribute('data-testid', 'env-indoor-pane');
    const inHead = el('div', 'env-tag-row');
    inHead.append(
      el('span', '', '室内环境'),
      env.roomReadings.length > 0
        ? el('span', '', this._envBreakdownExpanded ? '收起 ▴' : `${env.roomReadings.length} 间 ▾`)
        : el('span', '', '')
    );
    const inVals = el('div', 'env-primary-row');
    if (env.indoorTemp !== null) {
      inVals.append(el('span', 'env-big-temp', `${env.indoorTemp.toFixed(1)}°C`));
    }
    if (env.indoorHumi !== null) {
      inVals.append(el('span', 'env-inline-humi', `湿度 ${Math.round(env.indoorHumi)}%`));
    }
    indoorBox.append(inHead, inVals);
    splitMain.append(indoorBox);

    if (hasOutdoor) {
      const outdoorBox = el('div', 'env-half outdoor');
      outdoorBox.setAttribute('data-testid', 'env-outdoor-pane');
      const outHead = el('div', 'env-tag-row');
      outHead.append(el('span', '', '室外实况'));
      const outVals = el('div', 'env-primary-row');
      outVals.append(el('span', 'env-big-temp', `${env.outTemp.toFixed(1)}°C`));
      if (env.outHumi !== null) {
        outVals.append(el('span', 'env-inline-humi', `湿度 ${Math.round(env.outHumi)}%`));
      }
      outdoorBox.append(outHead, outVals);
      splitMain.append(outdoorBox);
    }

    const children = [splitMain];
    if (this._envBreakdownExpanded && env.roomReadings.length > 0) {
      const detailGrid = el('div', 'env-room-breakdown');
      detailGrid.setAttribute('data-testid', 'env-room-breakdown');
      for (const rr of env.roomReadings) {
        const cell = el('div', 'env-mini-room');
        cell.append(el('span', 'env-mini-name', rr.roomName), el('span', 'env-mini-val', rr.text));
        detailGrid.append(cell);
      }
      children.push(detailGrid);
    }

    this._envCardEl.replaceChildren(...children);
    this._envCardEl.hidden = false;
  }

  _renderBriefing() {
    if (!this._briefRowEl) return;
    const states = this._getEffectiveStates();
    const b = this._config?.bindings || {};

    // Sky phase pill in header left
    const sunReport = this._viewer?.debug()?.sun;
    if (this._skyPillEl) {
      this._skyPillEl.textContent = sunReport?.phaseLabel || '柔和自然光';
    }

    const pills = [];

    // 1. Active Lights Capsule (aware of physical wall-switch fallback!)
    const lightSpecs = [
      ...Object.values(b.lights || {}),
      ...Object.values(b.switches || {})
    ].filter(Boolean);
    const seenPrimaryKeys = new Set();
    let totalCircuits = 0;
    let litCount = 0;

    for (const rawSpec of lightSpecs) {
      const resolved = this._resolveLightBindingState(rawSpec, states);
      const key = resolved.spec.entity || resolved.spec.fallback;
      if (!key || seenPrimaryKeys.has(key)) continue;
      seenPrimaryKeys.add(key);
      totalCircuits++;
      if (!resolved.isOffline && resolved.stateObj?.state === 'on') {
        litCount++;
      }
    }

    const lightPill = el('span', `pill${litCount > 0 ? ' active' : ''}`);
    lightPill.setAttribute('data-testid', 'pill-lights');
    lightPill.append(
      el('span', 'pill-dot'),
      el('span', '', totalCircuits > 0 ? `${litCount}/${totalCircuits} 盏亮` : '0 盏灯')
    );
    pills.push(lightPill);

    // 2. Conditional: Temperature & Humidity compact badge (zero '--°C' when unconfigured!)
    const tempId = parseDeviceBinding(b.sensors?.temperature).entity;
    const humiId = parseDeviceBinding(b.sensors?.humidity).entity;
    if (tempId || humiId) {
      const envPill = el('span', 'pill');
      envPill.setAttribute('data-testid', 'pill-env');
      const parts = [];
      let anyOffline = false;

      if (tempId) {
        const ts = states[tempId];
        const val = Number.parseFloat(ts?.state);
        if (ts && ts.state !== 'unavailable' && ts.state !== 'unknown' && Number.isFinite(val)) {
          parts.push(`${val.toFixed(1)}°C`);
        } else {
          anyOffline = true;
        }
      }
      if (humiId) {
        const hs = states[humiId];
        const val = Number.parseFloat(hs?.state);
        if (hs && hs.state !== 'unavailable' && hs.state !== 'unknown' && Number.isFinite(val)) {
          parts.push(`${Math.round(val)}%`);
        } else {
          anyOffline = true;
        }
      }

      if (parts.length > 0) {
        envPill.append(el('span', '', parts.join(' · ')));
        if (anyOffline) {
          envPill.append(el('span', 'offline-badge', '部分离线'));
        }
      } else {
        envPill.append(el('span', '', '温湿度'), el('span', 'offline-badge', '离线'));
      }
      pills.push(envPill);
    }

    // 3. Conditional: Running Climates
    const climateIds = [
      ...new Set(
        Object.values(b.climates || {})
          .map((v) => parseDeviceBinding(v).entity)
          .filter(Boolean)
      )
    ];
    if (climateIds.length > 0) {
      let runningAc = 0;
      let offlineAc = 0;
      for (const cid of climateIds) {
        const cs = states[cid];
        if (!cs || cs.state === 'unavailable' || cs.state === 'unknown') {
          offlineAc++;
        } else if (cs.state !== 'off') {
          runningAc++;
        }
      }
      const acPill = el('span', `pill${runningAc > 0 ? ' active' : ''}`);
      acPill.setAttribute('data-testid', 'pill-climate');
      if (offlineAc === climateIds.length) {
        acPill.append(el('span', '', '空调'), el('span', 'offline-badge', '离线'));
      } else {
        acPill.textContent = runningAc > 0 ? `${runningAc} 台空调运行` : '空调待机';
      }
      pills.push(acPill);
    }

    // 4. Conditional: Curtains
    const curtainIds = [
      ...new Set(
        Object.values(b.curtains || {})
          .map((v) => parseDeviceBinding(v).entity)
          .filter(Boolean)
      )
    ];
    if (curtainIds.length > 0) {
      const positions = [];
      let offlineCover = 0;
      for (const covId of curtainIds) {
        const cs = states[covId];
        if (!cs || cs.state === 'unavailable' || cs.state === 'unknown') {
          offlineCover++;
        } else if (Number.isFinite(cs.attributes?.current_position)) {
          positions.push(Math.round(cs.attributes.current_position));
        } else {
          positions.push(cs.state === 'closed' ? 0 : 100);
        }
      }
      const curPill = el('span', 'pill');
      curPill.setAttribute('data-testid', 'pill-curtain');
      if (offlineCover === curtainIds.length) {
        curPill.append(el('span', '', '窗帘'), el('span', 'offline-badge', '离线'));
      } else {
        const avgPos = positions.length
          ? Math.round(positions.reduce((a, c) => a + c, 0) / positions.length)
          : 0;
        curPill.textContent = avgPos === 0 ? '窗帘已合' : `窗帘 ${avgPos}%`;
      }
      pills.push(curPill);
    }

    this._briefRowEl.replaceChildren(...pills);
  }

  _updateRoomPins(projectedRooms = []) {
    if (!this._pinLayerEl) return;
    const states = this._getEffectiveStates();
    const metaLights = this._viewer?.metadata?.lights || [];
    const bLights = this._config?.bindings?.lights || {};

    const litRoomIds = new Set();
    for (const lm of metaLights) {
      const rawSpec = bLights[lm.id];
      if (!rawSpec) continue;
      const resolved = this._resolveLightBindingState(rawSpec, states);
      if (!resolved.isOffline && resolved.stateObj?.state === 'on') {
        litRoomIds.add(lm.roomId);
      }
    }

    const env = this._collectEnvSensorData();
    const stageW = this._stageWrapEl?.clientWidth || 640;
    const stageH = this._stageWrapEl?.clientHeight || 480;

    renderRoomHotspots({
      layerEl: this._pinLayerEl,
      projectedRooms,
      roomsMeta: this._viewer?.metadata?.rooms || [],
      selectedRoomId: this._selectedRoomId,
      litRoomIds,
      roomEnvTextById: env.roomEnvTextById,
      showHotspots: this._showHotspots,
      showEnvLayer: this._showEnvLayer,
      stageWidth: stageW,
      stageHeight: stageH,
      onSelectRoom: (roomId) => {
        this._selectedRoomId = this._selectedRoomId === roomId ? 'all' : roomId;
        this._devicesRoomFilter = this._selectedRoomId;
        this._renderAllUi(true);
      }
    });
  }

  _collectGroupedDevices() {
    const states = this._getEffectiveStates();
    const b = this._config?.bindings || {};
    const meta = this._viewer?.metadata;
    const rooms = Array.isArray(meta?.rooms) ? meta.rooms.filter((r) => r.type !== 'bay') : [];
    const roomNameById = new Map(rooms.map((r) => [r.id, r.name]));

    const items = [];
    const seenPrimaryIds = new Set();

    // 1. Lights
    const metaLightMap = new Map((meta?.lights || []).map((l) => [l.id, l]));
    for (const [slotId, rawSpec] of Object.entries(b.lights || {})) {
      const resolved = this._resolveLightBindingState(rawSpec, states);
      const primaryId = resolved.spec.entity;
      if (!primaryId || seenPrimaryIds.has(primaryId)) continue;
      seenPrimaryIds.add(primaryId);
      if (resolved.spec.fallback) seenPrimaryIds.add(resolved.spec.fallback);

      const lm = metaLightMap.get(slotId);
      const roomId = lm?.roomId || this._guessRoomId(slotId, rooms) || 'other';
      const friendlyName =
        resolved.spec.name ||
        resolved.primaryStateObj?.attributes?.friendly_name ||
        lm?.name ||
        resolved.stateObj?.attributes?.friendly_name ||
        slotId;

      items.push({
        kind: 'light',
        lightKind: lm?.kind || 'ceiling',
        slotId,
        entityId: primaryId,
        activeEntityId: resolved.activeEntityId,
        fallbackEntityId: resolved.spec.fallback,
        usingFallback: resolved.usingFallback,
        isOffline: resolved.isOffline,
        roomId,
        roomName: roomNameById.get(roomId) || '其他空间',
        name: friendlyName,
        stateObj: resolved.stateObj || null
      });
    }

    // 2. Standalone Switches
    for (const [slotKey, rawSpec] of Object.entries(b.switches || {})) {
      const spec = parseDeviceBinding(rawSpec);
      const entityId = spec.entity;
      if (!entityId || seenPrimaryIds.has(entityId)) continue;
      seenPrimaryIds.add(entityId);
      const st = states[entityId];
      const roomId = roomNameById.has(slotKey) ? slotKey : (this._guessRoomId(slotKey, rooms) || 'other');
      items.push({
        kind: 'switch',
        slotId: slotKey,
        entityId,
        activeEntityId: entityId,
        usingFallback: false,
        isOffline: !st || st.state === 'unavailable' || st.state === 'unknown',
        roomId,
        roomName: roomNameById.get(roomId) || '其他空间',
        name: spec.name || st?.attributes?.friendly_name || slotKey,
        stateObj: st || null
      });
    }

    // 3. Climates
    for (const [slotKey, rawSpec] of Object.entries(b.climates || {})) {
      const spec = parseDeviceBinding(rawSpec);
      const entityId = spec.entity;
      if (!entityId || seenPrimaryIds.has(entityId)) continue;
      seenPrimaryIds.add(entityId);
      const st = states[entityId];
      const roomId = roomNameById.has(slotKey) ? slotKey : (this._guessRoomId(slotKey, rooms) || 'other');
      items.push({
        kind: 'climate',
        slotId: slotKey,
        entityId,
        activeEntityId: entityId,
        usingFallback: false,
        isOffline: !st || st.state === 'unavailable' || st.state === 'unknown',
        roomId,
        roomName: roomNameById.get(roomId) || '其他空间',
        name: spec.name || st?.attributes?.friendly_name || `${roomNameById.get(roomId) || ''}空调`,
        stateObj: st || null
      });
    }

    // 4. Curtains / Covers
    const metaCurtainMap = new Map((meta?.curtains || []).map((c) => [c.id, c]));
    for (const [slotId, rawSpec] of Object.entries(b.curtains || {})) {
      const spec = parseDeviceBinding(rawSpec);
      const entityId = spec.entity;
      if (!entityId || seenPrimaryIds.has(entityId)) continue;
      seenPrimaryIds.add(entityId);
      const cm = metaCurtainMap.get(slotId);
      const st = states[entityId];
      const roomId = cm?.roomId || this._guessRoomId(slotId, rooms) || 'other';
      items.push({
        kind: 'cover',
        slotId,
        entityId,
        activeEntityId: entityId,
        usingFallback: false,
        isOffline: !st || st.state === 'unavailable' || st.state === 'unknown',
        roomId,
        roomName: roomNameById.get(roomId) || '其他空间',
        name: spec.name || st?.attributes?.friendly_name || cm?.name || '电动窗帘',
        stateObj: st || null
      });
    }

    const roomsWithDevices = [];
    const seenRoomTab = new Set();
    for (const r of rooms) {
      if (items.some((it) => it.roomId === r.id)) {
        roomsWithDevices.push({ id: r.id, name: r.name });
        seenRoomTab.add(r.id);
      }
    }
    for (const it of items) {
      if (!seenRoomTab.has(it.roomId)) {
        roomsWithDevices.push({ id: it.roomId, name: it.roomName });
        seenRoomTab.add(it.roomId);
      }
    }

    return { roomsWithDevices, items };
  }

  _guessRoomId(key, rooms) {
    const lower = String(key).toLowerCase();
    const found = rooms.find((r) => lower.includes(r.id.toLowerCase()));
    return found ? found.id : (rooms[0]?.id || null);
  }

  _computeOverviewSignature(items) {
    return (
      `${this._selectedRoomId}|${[...this._favorites].join(',')}|` +
      items
        .map((it) => {
          const s = it.stateObj;
          const pend = this._pendingCovers.get(it.entityId);
          const pendTag = pend ? `${pend.label}:${pend.targetPos}` : '';
          if (!s) return `${it.entityId}:missing:${it.usingFallback}:${pendTag}`;
          const a = s.attributes || {};
          return [
            it.entityId,
            it.activeEntityId || '',
            it.usingFallback ? 'fb' : 'pri',
            s.state,
            a.friendly_name || '',
            a.brightness ?? '',
            a.color_temp_kelvin ?? '',
            a.temperature ?? '',
            a.target_temp_step ?? '',
            a.current_temperature ?? '',
            a.current_position ?? '',
            a.supported_features ?? '',
            (a.supported_color_modes || []).join(','),
            (a.hvac_modes || []).join(','),
            pendTag
          ].join(':');
        })
        .join(';')
    );
  }

  _renderOverviewDevices(roomsWithDevices, items, force = false) {
    const sig = this._computeOverviewSignature(items);
    if (!force && sig === this._lastOverviewSig) {
      return;
    }
    this._lastOverviewSig = sig;

    if (this._selectedRoomId !== 'all' && !roomsWithDevices.some((r) => r.id === this._selectedRoomId)) {
      this._selectedRoomId = 'all';
    }

    const activeRoomObj = roomsWithDevices.find((r) => r.id === this._selectedRoomId);
    if (activeRoomObj) {
      this._quickSecTitleEl.textContent = `${activeRoomObj.name} · 快捷控制`;
      this._jumpToDevicesBtn.textContent = `在设备页聚焦${activeRoomObj.name} ›`;
    } else {
      this._quickSecTitleEl.textContent = this._favorites.size > 0 ? '收藏置顶与全屋快捷控制' : '全屋快捷控制';
      this._jumpToDevicesBtn.textContent = '全部设备 ›';
    }

    const tabNodes = [];
    const allTab = el('button', 'room-tab', `全部 (${items.length})`);
    allTab.type = 'button';
    allTab.setAttribute('role', 'tab');
    allTab.setAttribute('aria-selected', String(this._selectedRoomId === 'all'));
    allTab.addEventListener('click', () => {
      this._selectedRoomId = 'all';
      this._renderOverviewDevices(roomsWithDevices, items, true);
      this._updateRoomPins(this._latestProjectedRooms);
    });
    tabNodes.push(allTab);

    for (const r of roomsWithDevices) {
      const tBtn = el('button', 'room-tab', r.name);
      tBtn.type = 'button';
      tBtn.setAttribute('role', 'tab');
      tBtn.setAttribute('data-room-tab', r.id);
      tBtn.setAttribute('aria-selected', String(this._selectedRoomId === r.id));
      tBtn.addEventListener('click', () => {
        this._selectedRoomId = this._selectedRoomId === r.id ? 'all' : r.id;
        this._devicesRoomFilter = this._selectedRoomId;
        this._renderOverviewDevices(roomsWithDevices, items, true);
        this._updateRoomPins(this._latestProjectedRooms);
      });
      tabNodes.push(tBtn);
    }
    this._roomTabsEl.replaceChildren(...tabNodes);

    let visibleItems =
      this._selectedRoomId === 'all'
        ? items.slice()
        : items.filter((it) => it.roomId === this._selectedRoomId);

    // Pin localStorage favorites to the top of Tab 1 quick controls!
    if (this._favorites.size > 0) {
      visibleItems.sort((a, b) => {
        const fa = this._favorites.has(a.entityId) ? 1 : 0;
        const fb = this._favorites.has(b.entityId) ? 1 : 0;
        return fb - fa;
      });
    }

    if (visibleItems.length === 0) {
      this._deviceGridEl.replaceChildren(el('div', 'empty-hint', '当前空间暂无绑定的受控设备'));
      return;
    }

    const tiles = visibleItems.map((item) => this._buildDeviceTile(item, { allItems: items }));
    this._deviceGridEl.replaceChildren(...tiles);
  }

  _buildDeviceTile(item, opts = {}) {
    const st = item.stateObj;
    const isOffline = item.isOffline;
    const isOn =
      !isOffline &&
      (item.kind === 'cover'
        ? (st.attributes?.current_position ?? (st.state === 'open' ? 100 : 0)) > 0
        : st.state !== 'off');

    const tile = el('div', `device-tile${isOn ? ' is-on' : ''}${isOffline ? ' is-offline' : ''}`);
    tile.setAttribute('data-entity-id', item.entityId);
    if (item.activeEntityId) {
      tile.setAttribute('data-active-entity-id', item.activeEntityId);
    }
    tile.setAttribute('data-device-kind', item.kind);

    const head = el('div', 'tile-head');
    const info = el('div', 'tile-info');
    const isFav = this._favorites.has(item.entityId);
    const nameEl = el('span', 'tile-name', `${isFav ? '★ ' : ''}${item.name}`);
    const subEl = el('span', 'tile-sub');

    if (isOffline) {
      const offBadge = el('span', 'offline-badge', '离线');
      subEl.append(el('span', '', `${item.roomName} · `), offBadge);
    } else {
      subEl.textContent = `${item.roomName} · ${this._formatDeviceStatusText(item, st)}`;
    }
    info.append(nameEl, subEl);
    if (!opts.insideDrawer) {
      info.title = '点击打开设备详情与历史趋势抽屉';
      info.addEventListener('click', () => {
        const snapshot = opts.allItems || this._collectGroupedDevices().items;
        this._drawerCtrl.openDevice(item, snapshot, 'control');
      });
    }
    head.append(info);

    if (item.kind === 'light' || item.kind === 'switch') {
      const controlTargetId = item.activeEntityId || item.entityId;
      const toggleLabel = isOffline
        ? '离线'
        : item.usingFallback
          ? (isOn ? '墙控供电中' : '墙控已断电')
          : (isOn ? '已开启' : '已关闭');
      const toggleBtn = el('button', 'toggle-btn', toggleLabel);
      toggleBtn.type = 'button';
      toggleBtn.disabled = isOffline;
      toggleBtn.setAttribute('data-action', 'toggle');
      toggleBtn.addEventListener('click', () => this._toggleBinaryDevice(controlTargetId));
      head.append(toggleBtn);
      tile.append(head);

      if (item.usingFallback && !isOffline) {
        const fbNotice = el(
          'div',
          'fallback-badge',
          item.lightKind === 'strip' || item.name.includes('灯带')
            ? '仅确认供电 · 调光待灯带上线'
            : '仅确认供电 · 调光待主灯上线'
        );
        fbNotice.setAttribute('data-testid', 'fallback-badge');
        tile.append(fbNotice);
      } else if (item.kind === 'light' && !isOffline) {
        const modes = Array.isArray(st.attributes?.supported_color_modes)
          ? st.attributes.supported_color_modes
          : [];
        const supportsBrightness =
          modes.some((m) => COLOR_BRIGHTNESS_MODES.has(m)) ||
          Number.isFinite(st.attributes?.brightness);
        const supportsColorTemp = modes.includes('color_temp');

        if (supportsBrightness) {
          const briPct = st.state === 'on'
            ? Math.max(1, Math.round(((st.attributes?.brightness ?? 255) / 255) * 100))
            : 0;
          tile.append(
            this._buildSliderRow('亮度', 1, 100, briPct || 100, '%', (val) => {
              const bri255 = Math.max(3, Math.min(255, Math.round((val / 100) * 255)));
              this._applyOptimisticAndCall(
                item.entityId,
                { state: 'on', attributes: { brightness: bri255 } },
                'light',
                'turn_on',
                { brightness: bri255 }
              );
            }, 'brightness')
          );
        }

        if (supportsColorTemp) {
          const minK = Number.isFinite(st.attributes?.min_color_temp_kelvin) ? st.attributes.min_color_temp_kelvin : 2700;
          const maxK = Number.isFinite(st.attributes?.max_color_temp_kelvin) ? st.attributes.max_color_temp_kelvin : 6500;
          const curK = Number.isFinite(st.attributes?.color_temp_kelvin) ? st.attributes.color_temp_kelvin : 3200;
          tile.append(
            this._buildSliderRow('色温', minK, maxK, curK, 'K', (val) => {
              this._applyOptimisticAndCall(
                item.entityId,
                { state: 'on', attributes: { color_temp_kelvin: val } },
                'light',
                'turn_on',
                { color_temp_kelvin: val }
              );
            }, 'kelvin', 100)
          );
        }
      }
    } else if (item.kind === 'climate') {
      tile.append(head);
      if (!isOffline) {
        const hvacModes = Array.isArray(st.attributes?.hvac_modes) && st.attributes.hvac_modes.length
          ? st.attributes.hvac_modes
          : ['off', 'cool', 'heat', 'auto'];
        const hasTargetTemp = Number.isFinite(st.attributes?.temperature);
        const targetTemp = hasTargetTemp ? st.attributes.temperature : 25;
        const minTemp = Number.isFinite(st.attributes?.min_temp) ? st.attributes.min_temp : 16;
        const maxTemp = Number.isFinite(st.attributes?.max_temp) ? st.attributes.max_temp : 30;
        const step =
          Number.isFinite(st.attributes?.target_temp_step) && st.attributes.target_temp_step > 0
            ? st.attributes.target_temp_step
            : 0.5;
        const tempAdjustable = st.state !== 'off' && st.state !== 'fan_only' && hasTargetTemp;

        const row = el('div', 'climate-row');
        const modeWrap = el('div', 'mode-pills');
        for (const mode of hvacModes) {
          const mBtn = el('button', `mode-btn${st.state === mode ? ' active' : ''}`, HVAC_MODE_LABELS[mode] || mode);
          mBtn.type = 'button';
          mBtn.setAttribute('data-hvac-mode', mode);
          mBtn.addEventListener('click', () => {
            this._applyOptimisticAndCall(
              item.entityId,
              { state: mode },
              'climate',
              'set_hvac_mode',
              { hvac_mode: mode }
            );
          });
          modeWrap.append(mBtn);
        }

        const stepper = el('div', `stepper${tempAdjustable ? '' : ' is-disabled'}`);
        const minusBtn = el('button', 'step-btn', '−');
        minusBtn.type = 'button';
        minusBtn.disabled = !tempAdjustable || targetTemp <= minTemp;
        minusBtn.setAttribute('data-action', 'temp-down');

        const valSpan = el('span', 'step-val', hasTargetTemp ? `${targetTemp.toFixed(1)}°C` : '待机');

        const plusBtn = el('button', 'step-btn', '+');
        plusBtn.type = 'button';
        plusBtn.disabled = !tempAdjustable || targetTemp >= maxTemp;
        plusBtn.setAttribute('data-action', 'temp-up');

        const adjustTemp = (delta) => {
          const liveSt = this._getEffectiveStates()[item.entityId];
          if (!liveSt || liveSt.state === 'off' || liveSt.state === 'fan_only') return;
          const cur = Number.isFinite(liveSt.attributes?.temperature)
            ? liveSt.attributes.temperature
            : targetTemp;
          const inv = 1 / step;
          const stepped = Math.round((cur + delta) * inv) / inv;
          const nextT = Math.max(minTemp, Math.min(maxTemp, Number(stepped.toFixed(2))));
          this._applyOptimisticAndCall(
            item.entityId,
            { state: liveSt.state, attributes: { temperature: nextT } },
            'climate',
            'set_temperature',
            { temperature: nextT }
          );
        };

        minusBtn.addEventListener('click', () => adjustTemp(-step));
        plusBtn.addEventListener('click', () => adjustTemp(step));
        stepper.append(minusBtn, valSpan, plusBtn);
        row.append(modeWrap, stepper);
        tile.append(row);
      }
    } else if (item.kind === 'cover') {
      const features = Number.isFinite(st?.attributes?.supported_features) && st.attributes.supported_features > 0
        ? st.attributes.supported_features
        : (COVER_FEATURE_OPEN | COVER_FEATURE_CLOSE | COVER_FEATURE_SET_POSITION | COVER_FEATURE_STOP);

      const curPos = !isOffline
        ? (Number.isFinite(st.attributes?.current_position)
            ? Math.round(st.attributes.current_position)
            : (st.state === 'open' ? 100 : 0))
        : 0;

      const actionsWrap = el('div', 'cover-actions');
      if (features & COVER_FEATURE_OPEN) {
        const openBtn = el('button', 'cover-act-btn', '拉开');
        openBtn.type = 'button';
        openBtn.disabled = isOffline;
        openBtn.setAttribute('data-action', 'cover-open');
        openBtn.addEventListener('click', () => {
          this._callCoverService(item.entityId, 'open_cover', {}, { targetPos: 100, label: '正在拉开 → 100%' });
        });
        actionsWrap.append(openBtn);
      }

      if (features & COVER_FEATURE_STOP) {
        const stopBtn = el('button', 'cover-act-btn', '暂停');
        stopBtn.type = 'button';
        stopBtn.disabled = isOffline;
        stopBtn.setAttribute('data-action', 'cover-stop');
        stopBtn.addEventListener('click', () => {
          this._callCoverService(item.entityId, 'stop_cover');
        });
        actionsWrap.append(stopBtn);
      }

      if (features & COVER_FEATURE_CLOSE) {
        const closeBtn = el('button', 'cover-act-btn', '合上');
        closeBtn.type = 'button';
        closeBtn.disabled = isOffline;
        closeBtn.setAttribute('data-action', 'cover-close');
        closeBtn.addEventListener('click', () => {
          this._callCoverService(item.entityId, 'close_cover', {}, { targetPos: 0, label: '正在合上 → 0%' });
        });
        actionsWrap.append(closeBtn);
      }

      head.append(actionsWrap);
      tile.append(head);

      if (!isOffline && (features & COVER_FEATURE_SET_POSITION)) {
        tile.append(
          this._buildHonestCoverSliderRow(curPos, (targetVal) => {
            this._callCoverService(
              item.entityId,
              'set_cover_position',
              { position: targetVal },
              { targetPos: targetVal, label: `调节中 → ${targetVal}%` }
            );
          })
        );
      }
    }

    return tile;
  }

  _buildSliderRow(labelText, min, max, value, unit, onChange, sliderAttrName, step = 1) {
    const row = el('div', 'slider-row');
    const lbl = el('span', 'slider-label', labelText);
    const input = document.createElement('input');
    input.type = 'range';
    input.className = `slider-input${sliderAttrName === 'kelvin' ? ' kelvin-gradient' : ''}`;
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.setAttribute('data-slider', sliderAttrName);

    const valEl = el('span', 'slider-val', `${value}${unit}`);
    const handleInput = () => {
      const num = Number(input.value);
      valEl.textContent = `${num}${unit}`;
      onChange(num);
    };
    input.addEventListener('input', handleInput);
    input.addEventListener('change', handleInput);

    row.append(lbl, input, valEl);
    return row;
  }

  _buildHonestCoverSliderRow(reportedPos, onCommitPosition) {
    const row = el('div', 'slider-row');
    const lbl = el('span', 'slider-label', '开合');
    const input = document.createElement('input');
    input.type = 'range';
    input.className = 'slider-input';
    input.min = '0';
    input.max = '100';
    input.step = '1';
    input.value = String(reportedPos);
    input.setAttribute('data-slider', 'position');

    const valEl = el('span', 'slider-val', `${reportedPos}%`);
    valEl.setAttribute('data-testid', 'cover-reported-pos');

    const handleTrigger = () => {
      const target = Number(input.value);
      onCommitPosition(target);
    };
    input.addEventListener('input', handleTrigger);
    input.addEventListener('change', handleTrigger);

    row.append(lbl, input, valEl);
    return row;
  }

  _formatDeviceStatusText(item, st) {
    if (!st) return '未就绪';
    if (item.kind === 'light') {
      if (item.usingFallback) {
        return st.state === 'on' ? '墙控供电开启' : '墙控已断电';
      }
      if (st.state !== 'on') return '已关闭';
      if (Number.isFinite(st.attributes?.brightness)) {
        return `亮度 ${Math.max(1, Math.round((st.attributes.brightness / 255) * 100))}%`;
      }
      return '照明中';
    }
    if (item.kind === 'switch') {
      return st.state === 'on' ? '运行中' : '已关闭';
    }
    if (item.kind === 'climate') {
      const modeName = HVAC_MODE_LABELS[st.state] || st.state;
      const curT = Number.isFinite(st.attributes?.current_temperature)
        ? ` · 室温 ${st.attributes.current_temperature}°C`
        : '';
      return `${modeName}${curT}`;
    }
    if (item.kind === 'cover') {
      const pos = Number.isFinite(st.attributes?.current_position)
        ? Math.round(st.attributes.current_position)
        : (st.state === 'open' ? 100 : 0);
      const baseText = pos === 0 ? '已闭合' : `开启 ${pos}%`;
      const pending = this._pendingCovers.get(item.entityId);
      if (pending && Date.now() <= pending.expiresAt) {
        return `${pending.label}（当前 ${baseText}）`;
      }
      if (st.state === 'opening') return `正在拉开（当前 ${pos}%）`;
      if (st.state === 'closing') return `正在合上（当前 ${pos}%）`;
      return baseText;
    }
    return st.state;
  }
}

export function registerHa3dHomeCard() {
  if (typeof customElements !== 'undefined' && !customElements.get('ha-3d-home-card')) {
    customElements.define('ha-3d-home-card', Ha3dHomeCard);
  }
  if (typeof window !== 'undefined') {
    window.customCards = window.customCards || [];
    if (!window.customCards.some((c) => c && c.type === 'ha-3d-home-card')) {
      window.customCards.push({
        type: 'ha-3d-home-card',
        name: 'HA 3D Floorplan',
        description: '暖米白 3D 交互户型遥控器、全屋设备与能耗中控卡片 (6 主题)',
        preview: true,
        documentationURL: 'https://github.com/leidao/ha-3d-floorplan'
      });
    }
  }
}

export { THEME_IDS, THEMES, resolveTheme, hasValidEnergyBindings, filterPragmaticScenes };
