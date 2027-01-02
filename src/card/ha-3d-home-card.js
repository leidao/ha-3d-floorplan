/**
 * <ha-3d-home-card> Flagship v2.0 Custom Lovelace Card for Home Assistant (`src/card/ha-3d-home-card.js`).
 *
 * Slimmed Modular Architecture:
 *   - `runtime-bridge.js`: Zero-.glb inline `floorplan` / `floorplan_text` compilation + IndexedDB `fp_v2_<hash>` cache
 *     + 3-line Doubao fix prompt error card + `<100ms` static snapshot + `pagehide` safe OOM crash guard
 *   - `entity-catalog.js`: Pure-JS device index, zero-hardcoding capability derivation & `set hass` fingerprint filter
 *   - `header-pills.js` & `quick-drawers.js`: Clickable top capsules & on-demand lightweight drawers
 *   - `viewport-hud.js`: 3D top-corner dynamic layer capsules & bottom-edge single-hand mini control bar
 *   - `device-drawer.js`: Right slide-over drawer (`控制 | 历史 | 设置` + 3x2 AC presets + `quick_actions`)
 *   - `tab-devices.js` & `tab-energy.js`: Lazy-built Devices & Sealed-day Energy tabs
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
import {
  COVER_FEATURE_OPEN,
  COVER_FEATURE_CLOSE,
  COVER_FEATURE_SET_POSITION,
  COVER_FEATURE_STOP,
  COVER_STOP_ACTIVE_WINDOW_MS,
  deriveCoverCapabilities,
  scanHealthIssues,
  resolveLightBindingState,
  collectEntityCatalog,
  computeRelevantHassFingerprint
} from './entity-catalog.js';
import {
  formatDeviceStatusText,
  collectEnvSensorData,
  renderEnvSplitCard,
  buildDeviceControlTile
} from './overview-panels.js';
import { renderHeaderPills } from './header-pills.js';
import { createQuickDrawerController } from './quick-drawers.js';
import { renderViewportHud } from './viewport-hud.js';
import {
  getSharedIdbCache,
  resolveModelSource,
  loadOrCompileInlineGlb,
  readStageSnapshot,
  saveStageSnapshot,
  createCrashGuard
} from './runtime-bridge.js';

export {
  parseDeviceBinding,
  COVER_FEATURE_OPEN,
  COVER_FEATURE_CLOSE,
  COVER_FEATURE_SET_POSITION,
  COVER_FEATURE_STOP
};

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
        { name: 'floorplan_text', selector: { text: { multiline: true } } },
        { name: 'model_url', selector: { text: {} } },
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
        { name: 'weather_entity', selector: { entity: { domain: 'weather' } } },
        { name: 'low_power', selector: { boolean: {} } }
      ]
    };
  }

  constructor() {
    super();
    this._shadow = this.attachShadow({ mode: 'open' });
    this._config = null;
    this._hass = null;
    this._viewer = null;
    this._viewerFactory = createFloorplanViewer;
    this._idbCache = null;
    this._coreLoader = null;
    this._crashGuard = createCrashGuard();
    this._viewerLoadToken = 0;

    // Navigation & Lazy Tab DOM Flags
    this._activeTab = 'overview';
    this._devicesDomBuilt = false;
    this._energyDomBuilt = false;
    this._selectedRoomId = 'all';
    this._hudLayer = 'rooms';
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

    this._modelSource = { mode: 'empty', cacheKey: '', signature: '' };
    this._lastCompiledModelCacheKey = null;
    this._latestProjectedRooms = [];
    this._latestSnapshotUrl = '';
    this._webglContextLost = false;
    this._crashPaused = false;
    this._inlineCompileError = null;
    this._configErrorMsg = '';
    this._engineNoticeMsg = '';
    this._wsDisconnected = false;
    this._customNowMs = null;

    // Optimistic UI overrides, cover timers & hass fingerprint cache
    this._optimistic = new Map();
    this._pendingCovers = new Map();
    this._debounceTimers = new Map();
    this._lastOverviewSig = '';
    this._lastScenesSig = '';
    this._lastHassFingerprint = '';
    this._lastThemeId = '';
    this._renderPassCount = 0;

    this._onKeyDownEsc = (ev) => {
      if (ev.key === 'Escape') {
        if (this._quickDrawerCtrl?.isOpen()) {
          this._quickDrawerCtrl.close();
        } else if (this._drawerCtrl?.isOpen()) {
          this._drawerCtrl.close();
        } else if (this._isFullscreen) {
          this._toggleFullscreen(false);
        }
      }
    };

    this._onPageHide = () => {
      this._crashGuard?.markCleanExit(this._customNowMs ?? Date.now());
    };

    this._onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        this._crashGuard?.markCleanExit(this._customNowMs ?? Date.now());
      }
    };

    this._buildStaticDom();
  }

  connectedCallback() {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', this._onKeyDownEsc);
      window.addEventListener('pagehide', this._onPageHide);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }
    if (
      this._config &&
      !this._viewer &&
      !this._configErrorMsg &&
      this._modelSource.mode !== 'empty'
    ) {
      this._mountViewer();
    }
  }

  disconnectedCallback() {
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('keydown', this._onKeyDownEsc);
      window.removeEventListener('pagehide', this._onPageHide);
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }
    this._crashGuard?.markCleanExit(this._customNowMs ?? Date.now());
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
    return { columns: 12, min_columns: 6, rows: 8, min_rows: 6 };
  }

  setConfig(rawConfig) {
    if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
      this._config = { title: '三维家居概览', theme: 'warm-ivory', bindings: {} };
      this._modelSource = { mode: 'empty', cacheKey: '', signature: '' };
      this._sidecarSignature = '';
      this._inlineCompileError = null;
      this._crashPaused = false;
      this._configErrorMsg = '卡片配置格式无效，请检查 YAML 或可视化配置项。';
      this._lastHassFingerprint = '';
      this._destroyViewer();
      this._renderAllUi(true);
      return;
    }

    const prevSourceSig = this._modelSource?.signature ?? '';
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
    const batteryThreshold = Number.isFinite(rawConfig.battery_threshold)
      ? rawConfig.battery_threshold
      : Number.isFinite(rawConfig.bindings?.battery_threshold)
        ? rawConfig.bindings.battery_threshold
        : 20;

    const source = resolveModelSource(rawConfig);
    this._modelSource = source;

    this._config = {
      title:
        typeof rawConfig.title === 'string' && rawConfig.title.trim()
          ? rawConfig.title.trim()
          : '三维家居概览',
      model_url: typeof rawConfig.model_url === 'string' ? rawConfig.model_url.trim() : '',
      model_buffer: rawConfig.model_buffer || null,
      floorplan: rawConfig.floorplan || null,
      floorplan_text: typeof rawConfig.floorplan_text === 'string' ? rawConfig.floorplan_text : '',
      sidecar_metadata: rawConfig.sidecar_metadata || null,
      default_camera: rawConfig.default_camera === 'axon' ? 'axon' : 'top',
      theme: configuredTheme,
      low_power: Boolean(rawConfig.low_power),
      ac_airflow: rawConfig.ac_airflow === true,
      motion_enabled: rawConfig.motion_enabled !== false,
      battery_threshold: batteryThreshold,
      weather_entity:
        rawConfig.weather_entity ||
        rawConfig.bindings?.weather_entity ||
        rawConfig.bindings?.weather ||
        null,
      show_room_pins: this._showHotspots,
      bindings: this._normalizeBindings(rawConfig.bindings, rawConfig.weather_entity)
    };

    if (this._activeTab === 'energy' && !hasValidEnergyBindings(this._config.bindings)) {
      this._activeTab = 'overview';
    }

    this._lastHassFingerprint = '';
    this._crashPaused = false;

    if (source.mode === 'invalid_floorplan') {
      const errMsg = '内联 floorplan 配置须为结构化对象，或改用 floorplan_text 多行文本。';
      this._configErrorMsg = '';
      this._inlineCompileError = {
        errors: [errMsg],
        fixPrompt: `你生成的户型有 1 处错误，请只输出修正后的完整户型代码块，不要写任何解释：\n1. ${errMsg}`
      };
      this._destroyViewer();
      this._renderAllUi(true);
      return;
    }

    if (source.mode === 'empty') {
      this._configErrorMsg =
        '尚未配置三维户型（可填写 floorplan_text 内联文本、floorplan 对象或 model_url 路径）。';
      this._inlineCompileError = null;
      this._sidecarSignature = '';
      this._destroyViewer();
      this._renderAllUi(true);
      return;
    }

    this._configErrorMsg = '';
    this._inlineCompileError = null;
    this._engineNoticeMsg = '';
    this._selectedRoomId = 'all';
    this._hudLayer = 'rooms';
    this._devicesRoomFilter = 'all';
    this._devicesStatusFilter = 'all';
    this._drawerCtrl?.close();
    this._quickDrawerCtrl?.close();

    this._applyActiveTheme();

    const sourceChanged =
      !this._viewer ||
      prevSourceSig !== source.signature ||
      prevLowPower !== this._config.low_power ||
      prevSidecarSig !== this._sidecarSignature ||
      source.mode === 'model_buffer';

    if (sourceChanged) {
      if (this.isConnected) {
        this._mountViewer();
      } else {
        this._renderAllUi(true);
      }
    } else {
      this._viewer.setBindings?.(this._config.bindings);
      this._viewer.setAcAirflow?.(this._config.ac_airflow);
      this._viewer.setActive?.(this._activeTab === 'overview');
      this._renderAllUi(true);
    }
  }

  set hass(nextHass) {
    this._hass = nextHass;
    const disconnected = nextHass ? nextHass.connected === false : false;
    this._reconcileOptimisticWithHass();
    this._reconcilePendingCoversWithHass();

    const themeDef = this._resolveEffectiveTheme();
    const nextFp = computeRelevantHassFingerprint({
      hass: nextHass,
      bindings: this._config?.bindings,
      optimistic: this._optimistic,
      pendingCovers: this._pendingCovers
    });

    if (
      nextFp === this._lastHassFingerprint &&
      this._wsDisconnected === disconnected &&
      this._lastThemeId === themeDef.id
    ) {
      return;
    }

    this._wsDisconnected = disconnected;
    this._lastHassFingerprint = nextFp;
    this._lastThemeId = themeDef.id;

    this._applyActiveTheme();
    const mergedStates = this._getEffectiveStates();

    if (this._viewer) {
      this._viewer.updateStates?.(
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
      this._viewer.updateStates?.(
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
      this._viewer.setThemeVisuals?.({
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
      fans: b.fans && typeof b.fans === 'object' ? { ...b.fans } : {},
      sensors: b.sensors && typeof b.sensors === 'object' ? { ...b.sensors } : {},
      room_sensors: b.room_sensors && typeof b.room_sensors === 'object' ? { ...b.room_sensors } : {},
      scenes: b.scenes || null,
      energy: b.energy && typeof b.energy === 'object' ? { ...b.energy } : null,
      exclude_all_off: Array.isArray(b.exclude_all_off) ? [...b.exclude_all_off] : [],
      health_entities: Array.isArray(b.health_entities) ? [...b.health_entities] : [],
      weather: topWeather || b.weather_entity || b.weather || null
    };
  }

  _buildStaticDom() {
    const styleEl = document.createElement('style');
    styleEl.textContent = CARD_STYLES;

    this._shellEl = el('div', 'card-shell');
    this._shellEl.setAttribute('data-testid', 'card-shell');

    this._wsBannerEl = el('div', 'banner-bar');
    this._wsBannerEl.hidden = true;
    this._wsBannerEl.setAttribute('data-testid', 'ws-reconnect-banner');
    this._wsBannerEl.append(
      el('span', 'banner-dot'),
      el('span', '', '连接已断开，正在自动重连 Home Assistant…')
    );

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

    // --- Tab 1: 3D Overview (Built immediately on first paint) ---
    this._tabOverviewEl = el('div', 'tab-panel-overview');
    this._tabOverviewEl.setAttribute('data-tab-panel', 'overview');

    const overviewGrid = el('div', 'overview-layout');

    this._stageWrapEl = el('div', 'stage-wrap');
    this._stageWrapEl.setAttribute('data-testid', 'stage-wrap');
    this._canvasHostEl = el('div', 'canvas-host');

    this._snapshotImgEl = el('img', 'stage-snapshot-overlay');
    this._snapshotImgEl.setAttribute('data-testid', 'stage-snapshot-overlay');
    this._snapshotImgEl.setAttribute('alt', '户型静态预览快照');
    this._snapshotImgEl.hidden = true;

    this._pinLayerEl = el('div', 'room-pin-layer');
    this._pinLayerEl.setAttribute('data-testid', 'room-hotspot-layer');

    this._layerHudEl = el('div', 'viewport-layer-hud');
    this._layerHudEl.setAttribute('data-testid', 'viewport-layer-hud');
    this._layerHudEl.hidden = true;

    this._miniBarEl = el('div', 'viewport-mini-bar');
    this._miniBarEl.setAttribute('data-testid', 'viewport-mini-bar');
    this._miniBarEl.hidden = true;

    this._inlineErrorCardEl = el('div', 'stage-overlay-card');
    this._inlineErrorCardEl.setAttribute('data-testid', 'inline-error-card');
    this._inlineErrorCardEl.hidden = true;

    this._crashGuardCardEl = el('div', 'stage-overlay-card');
    this._crashGuardCardEl.setAttribute('data-testid', 'crash-guard-card');
    this._crashGuardCardEl.hidden = true;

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
    this._btnEnvLayer.append(
      el('span', 'ctrl-txt-full', '温湿层'),
      el('span', 'ctrl-txt-short', '温湿')
    );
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

    layerGroup.append(
      this._btnWallCutaway,
      this._btnPinsToggle,
      this._btnEnvLayer,
      this._btnFullscreen
    );
    rightCluster.append(layerGroup);
    controlsWrap.append(leftCluster, rightCluster);

    this._stageWrapEl.append(
      this._canvasHostEl,
      this._snapshotImgEl,
      this._pinLayerEl,
      this._layerHudEl,
      this._miniBarEl,
      this._inlineErrorCardEl,
      this._crashGuardCardEl,
      this._noticeToastEl,
      controlsWrap
    );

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

    this._scenesBlockEl = el('div', 'scenes-block');
    this._scenesBlockEl.setAttribute('data-testid', 'pragmatic-scenes-block');
    const scenesHead = el('div', 'sidebar-sec-head');
    scenesHead.append(el('span', 'sidebar-sec-title', '快捷场景'));
    this._scenesRowEl = el('div', 'scenes-row');
    this._scenesRowEl.setAttribute('data-testid', 'pragmatic-scenes-row');
    this._scenesBlockEl.append(scenesHead, this._scenesRowEl);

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

    // --- Tab 2 & Tab 3: Lazy Empty Shells (DOM built ONLY on first tab click!) ---
    this._tabDevicesEl = el('div', 'tab-panel-devices');
    this._tabDevicesEl.hidden = true;
    this._tabDevicesEl.setAttribute('data-tab-panel', 'devices');

    this._tabEnergyEl = el('div', 'tab-panel-energy');
    this._tabEnergyEl.hidden = true;
    this._tabEnergyEl.setAttribute('data-tab-panel', 'energy');

    this._mobileNavEl = el('nav', 'mobile-bottom-nav');
    this._mobileNavEl.setAttribute('role', 'tablist');
    this._mobileNavEl.setAttribute('data-testid', 'mobile-bottom-nav');

    // Device Detail & Pragmatic Scene Confirmation Drawer
    this._drawerCtrl = createDeviceDrawerController({
      hostShellEl: this._shellEl,
      onClose: () => {},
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
      onConfirmScene: (sceneId) => this._executePragmaticScene(sceneId),
      onCallStep: (domain, service, payload) => this._dispatchServiceStep(domain, service, payload),
      onCoverAction: (entityId, service, data) =>
        this._callCoverService(
          entityId,
          service,
          data,
          service === 'open_cover'
            ? { targetPos: 100, label: '正在开帘 → 100%' }
            : service === 'close_cover'
              ? { targetPos: 0, label: '正在关帘 → 0%' }
              : Number.isFinite(data?.position)
                ? { targetPos: data.position, label: `调节中 → ${data.position}%` }
                : null
        )
    });

    // Header Capsule On-Demand Quick Drawers
    this._quickDrawerCtrl = createQuickDrawerController({
      hostShellEl: this._shellEl,
      getHass: () => this._hass,
      getNowMs: () => this._customNowMs ?? Date.now(),
      onToggleLight: (entityId) => this._toggleBinaryDevice(entityId),
      onTurnOffLightItem: (item) => {
        const targetId = item.activeEntityId || item.entityId;
        const dom = targetId.split('.')[0] || 'light';
        this._applyOptimisticAndCall(targetId, { state: 'off' }, dom, 'turn_off', {});
      },
      onClimateSetMode: (entityId, hvacMode) =>
        this._applyOptimisticAndCall(
          entityId,
          { state: hvacMode },
          'climate',
          'set_hvac_mode',
          { hvac_mode: hvacMode }
        ),
      onClimateSetTemp: (entityId, temp) =>
        this._applyOptimisticAndCall(
          entityId,
          { attributes: { temperature: temp } },
          'climate',
          'set_temperature',
          { temperature: temp }
        ),
      onOpenDeviceDetail: (item) => {
        const { items } = this._collectGroupedDevices();
        this._drawerCtrl.openDevice(item, items, 'control');
      }
    });

    this._shellEl.append(
      this._wsBannerEl,
      headerEl,
      this._tabOverviewEl,
      this._tabDevicesEl,
      this._tabEnergyEl,
      this._mobileNavEl,
      this._drawerCtrl.backdropEl,
      this._drawerCtrl.panelEl,
      this._quickDrawerCtrl.backdropEl,
      this._quickDrawerCtrl.panelEl
    );

    this._shadow.append(styleEl, this._shellEl);
  }

  _dispatchServiceStep(domain, service, payload = {}) {
    const entityId = payload.entity_id;
    const restData = { ...payload };
    delete restData.entity_id;

    if (entityId) {
      if ((domain === 'light' || domain === 'switch') && (service === 'turn_on' || service === 'turn_off')) {
        this._applyOptimisticAndCall(
          entityId,
          { state: service === 'turn_on' ? 'on' : 'off', attributes: restData },
          domain,
          service,
          restData
        );
        return Promise.resolve();
      }
      if (domain === 'climate' && service === 'set_hvac_mode' && restData.hvac_mode) {
        this._applyOptimisticAndCall(
          entityId,
          { state: restData.hvac_mode },
          'climate',
          'set_hvac_mode',
          restData
        );
        return Promise.resolve();
      }
      if (domain === 'climate' && service === 'set_temperature' && Number.isFinite(restData.temperature)) {
        this._applyOptimisticAndCall(
          entityId,
          { attributes: { temperature: restData.temperature } },
          'climate',
          'set_temperature',
          restData
        );
        return Promise.resolve();
      }
    }

    if (typeof this._hass?.callService === 'function') {
      return Promise.resolve(this._hass.callService(domain, service, payload)).catch(() => {});
    }
    return Promise.resolve();
  }

  _toggleFullscreen(enable) {
    this._isFullscreen = Boolean(enable);
    this._shellEl.classList.toggle('is-fullscreen', this._isFullscreen);
    if (this._fsTxtFull) this._fsTxtFull.textContent = this._isFullscreen ? '退出全屏' : '全屏 3D';
    if (this._fsTxtShort) this._fsTxtShort.textContent = this._isFullscreen ? '退出' : '全屏';
    this._syncStageButtons();
    if (this._viewer && this._activeTab === 'overview') {
      const cb = () => this._viewer?.setActive?.(true);
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(cb);
      else cb();
    }
  }

  _syncTabVisibilityAndLifecycle() {
    this._tabOverviewEl.hidden = this._activeTab !== 'overview';
    this._tabDevicesEl.hidden = this._activeTab !== 'devices';
    this._tabEnergyEl.hidden = this._activeTab !== 'energy';

    if (this._viewer) {
      this._viewer.setActive?.(this._activeTab === 'overview');
    }
  }

  async _mountViewer(manualBypassCrashGuard = false) {
    const token = ++this._viewerLoadToken;
    this._destroyViewer();
    if (!this._config) return;

    const source = this._modelSource;
    if (!source || source.mode === 'empty' || source.mode === 'invalid_floorplan') {
      this._renderAllUi(true);
      return;
    }

    const themeDef = this._resolveEffectiveTheme();
    const isDark = Boolean(themeDef.dark);
    const cache = getSharedIdbCache(this._idbCache);

    // 1. <100ms Static Snapshot Instant Paint while compiling / booting WebGL
    if (source.cacheKey) {
      readStageSnapshot(cache, source.cacheKey, isDark).then((dataUrl) => {
        if (token !== this._viewerLoadToken || !dataUrl) return;
        this._latestSnapshotUrl = dataUrl;
        if (!this._viewer || this._webglContextLost) {
          this._showSnapshotOverlay(dataUrl);
        }
      });
    }

    // 2. `pagehide` Safe OOM Crash Guard (pauses auto-3D only after 2 consecutive un-cleared crashes within 60s)
    if (!manualBypassCrashGuard && this._crashGuard) {
      const guardRes = this._crashGuard.enterWebglSession(this._customNowMs ?? Date.now());
      if (guardRes.paused) {
        this._crashPaused = true;
        this._renderAllUi(true);
        return;
      }
    }
    this._crashPaused = false;
    this._inlineCompileError = null;
    this._renderAllUi(true);

    // 3. Inline Floorplan Compilation + IndexedDB `models` Cache (`fp_v2_<hash>`)
    let modelUrl = null;
    let modelBuffer = null;
    let modelBytes = null;
    let compiledMetadata = null;

    if (source.mode === 'floorplan_text' || source.mode === 'floorplan') {
      const compiled = await loadOrCompileInlineGlb({
        source,
        idbCache: cache,
        coreLoader: this._coreLoader,
        previousCacheKey: this._lastCompiledModelCacheKey
      });
      if (token !== this._viewerLoadToken) return;

      if (!compiled.ok) {
        this._crashGuard?.markCleanExit(this._customNowMs ?? Date.now());
        this._inlineCompileError = {
          errors: compiled.errors,
          fixPrompt: compiled.fixPrompt
        };
        this._renderAllUi(true);
        return;
      }

      this._lastCompiledModelCacheKey = compiled.cacheKey;
      modelBuffer = compiled.modelBuffer;
      modelBytes = compiled.modelBytes;
      compiledMetadata = compiled.metadata || null;
    } else if (source.mode === 'model_buffer') {
      modelBuffer = source.modelBuffer;
      modelBytes =
        modelBuffer instanceof Uint8Array
          ? modelBuffer
          : modelBuffer instanceof ArrayBuffer
            ? new Uint8Array(modelBuffer)
            : null;
    } else if (source.mode === 'model_url') {
      modelUrl = source.modelUrl;
    }

    let firstFrameHandled = false;
    let receivedViewerSnap = false;
    const isMobile =
      typeof window !== 'undefined' && Number.isFinite(window.innerWidth) && window.innerWidth <= 849;

    try {
      const viewer = await this._viewerFactory({
        host: this._canvasHostEl,
        modelUrl,
        modelBuffer,
        modelBytes,
        cacheKey: source.cacheKey,
        idbCache: cache,
        sidecarMetadata: this._config.sidecar_metadata || compiledMetadata,
        hass: this._hass,
        hassConfig: this._hass?.config || null,
        bindings: this._config.bindings,
        initialStates: this._getEffectiveStates(),
        theme: themeDef,
        camera: this._config.default_camera,
        initialCamera: this._config.default_camera,
        mobile: isMobile,
        lowPower: this._config.low_power,
        acAirflow: this._config.ac_airflow,
        motionEnabled: this._config.motion_enabled,
        wallStyle: { capColor: themeDef.wallCapHex, opacity: 0.56 },
        onSnap: (snapPayload) => {
          if (token !== this._viewerLoadToken) return;
          const url =
            typeof snapPayload === 'string' ? snapPayload : snapPayload?.dataUrl || '';
          if (url.startsWith('data:image/')) {
            receivedViewerSnap = true;
            this._latestSnapshotUrl = url;
            saveStageSnapshot(cache, source.cacheKey, Boolean(this._resolveEffectiveTheme().dark), url);
          }
        },
        onFrame: ({ canvas, projectedRooms }) => {
          if (token !== this._viewerLoadToken) return;
          this._latestProjectedRooms = projectedRooms || [];
          this._updateRoomPins(this._latestProjectedRooms);
          this._renderBriefing();

          if (!firstFrameHandled) {
            firstFrameHandled = true;
            this._fadeOutSnapshotOverlay();
            if (!receivedViewerSnap && !this._latestSnapshotUrl) {
              this._captureCanvasSnapshotIfPossible(canvas, cache, source.cacheKey);
            }
          }
        },
        onRoomTap: (room) => {
          this._selectedRoomId = this._selectedRoomId === room.id ? 'all' : room.id;
          this._devicesRoomFilter = this._selectedRoomId;
          this._renderAllUi(true);
        },
        onLightTap: (lightMeta) => {
          const rawSpec = this._config?.bindings?.lights?.[lightMeta.id];
          if (rawSpec) {
            const resolved = resolveLightBindingState(rawSpec, this._getEffectiveStates());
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
        onContextLost: () => {
          if (token !== this._viewerLoadToken) return;
          this._handleWebglContextLost();
        },
        onContextChange: (ctx) => {
          if (token !== this._viewerLoadToken) return;
          if (ctx?.lost) this._handleWebglContextLost();
          else this._handleWebglContextRestored();
        },
        onError: (err) => {
          if (token !== this._viewerLoadToken) return;
          this._engineNoticeMsg = `三维视图运行提示：${err?.message || '已切换至安全模式'}`;
          this._renderNoticeState();
        },
        onNotice: (notice) => {
          if (token !== this._viewerLoadToken) return;
          this._engineNoticeMsg = notice?.message || '';
          this._renderNoticeState();
        }
      });

      if (token !== this._viewerLoadToken) {
        viewer?.destroy?.();
        return;
      }

      this._viewer = viewer;
      this._webglContextLost = false;
      this._viewer.setThemeVisuals?.({
        wallCapHex: themeDef.wallCapHex,
        exposure: themeDef.exposure
      });

      if (this._customNowMs !== null) {
        this._viewer.updateStates?.(
          this._getEffectiveStates(),
          null,
          this._config.bindings.weather,
          this._customNowMs
        );
      }

      this._viewer.setActive?.(this._activeTab === 'overview');
      this._syncStageButtons();
      this._renderAllUi(true);
    } catch (err) {
      if (token !== this._viewerLoadToken) return;
      this._crashGuard?.markCleanExit(this._customNowMs ?? Date.now());
      this._engineNoticeMsg = `三维视图初始化异常：${err?.message || '请检查模型文件格式'}`;
      this._renderAllUi(true);
    }
  }

  _showSnapshotOverlay(dataUrl) {
    if (!this._snapshotImgEl || !dataUrl) return;
    this._snapshotImgEl.setAttribute('src', dataUrl);
    this._snapshotImgEl.src = dataUrl;
    this._snapshotImgEl.classList.remove('is-faded');
    this._snapshotImgEl.hidden = false;
  }

  _fadeOutSnapshotOverlay() {
    if (!this._snapshotImgEl || this._webglContextLost || this._snapshotImgEl.hidden) return;
    this._snapshotImgEl.classList.add('is-faded');
    setTimeout(() => {
      if (!this._webglContextLost && this._snapshotImgEl) {
        this._snapshotImgEl.hidden = true;
      }
    }, 280);
  }

  _captureCanvasSnapshotIfPossible(canvas, cache, cacheKey) {
    if (!canvas || !cacheKey || typeof canvas.toDataURL !== 'function') return;
    try {
      const dataUrl = canvas.toDataURL('image/webp', 0.8);
      if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
        this._latestSnapshotUrl = dataUrl;
        saveStageSnapshot(cache, cacheKey, Boolean(this._resolveEffectiveTheme().dark), dataUrl);
      }
    } catch {
      // Ignore tainted or headless canvas capture errors
    }
  }

  _handleWebglContextLost() {
    this._webglContextLost = true;
    if (this._latestSnapshotUrl) {
      this._showSnapshotOverlay(this._latestSnapshotUrl);
    }
  }

  _handleWebglContextRestored() {
    this._webglContextLost = false;
    this._fadeOutSnapshotOverlay();
  }

  _destroyViewer() {
    if (this._viewer) {
      this._crashGuard?.markCleanExit(this._customNowMs ?? Date.now());
      if (typeof this._viewer.destroy === 'function') this._viewer.destroy();
      else this._viewer.dispose?.();
      this._viewer = null;
    }
    this._latestProjectedRooms = [];
    if (this._pinLayerEl) {
      this._pinLayerEl.replaceChildren();
    }
  }

  _switchCamera(mode) {
    if (!this._viewer) return;
    this._viewer.setCamera?.(mode, true);
    this._syncStageButtons();
  }

  _syncStageButtons() {
    const mode = this._viewer?.getCameraMode
      ? this._viewer.getCameraMode()
      : this._config?.default_camera || 'top';
    this._btnTop.setAttribute('aria-pressed', String(mode === 'top'));
    this._btnAxon.setAttribute('aria-pressed', String(mode === 'axon'));

    const smartWall = this._viewer?.getWallMode ? this._viewer.getWallMode() === 'smart' : true;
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
    const now = this._customNowMs ?? Date.now();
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
    const now = this._customNowMs ?? Date.now();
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
    const now = this._customNowMs ?? Date.now();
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
    const now = this._customNowMs ?? Date.now();
    const current = this._getEffectiveStates()[entityId] || { state: 'off', attributes: {} };
    this._optimistic.set(entityId, {
      state: nextPatch.state ?? current.state,
      attributes: {
        ...(current.attributes || {}),
        ...(nextPatch.attributes || {})
      },
      expiresAt: now + 2200
    });

    const merged = this._getEffectiveStates();
    if (this._viewer) {
      this._viewer.updateStates?.(
        merged,
        null,
        this._config?.bindings?.weather || null,
        now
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
        Promise.resolve(
          this._hass.callService('cover', 'stop_cover', { entity_id: entityId })
        ).catch(() => {});
      }
      return;
    }

    const now = this._customNowMs ?? Date.now();
    const curSt = this._hass?.states?.[entityId];
    const curPos = Number.isFinite(curSt?.attributes?.current_position)
      ? Math.round(curSt.attributes.current_position)
      : null;

    this._pendingCovers.set(entityId, {
      ...(pendingMeta || { targetPos: null, label: '正在动作' }),
      initialPos: curPos,
      startedAt: now,
      expiresAt: now + COVER_STOP_ACTIVE_WINDOW_MS
    });
    // For open/close buttons re-render immediately so the 12-second `暂停` stop button surfaces;
    // for range slider `set_cover_position`, wait for the 60ms debounce so we never destroy the active <input> mid-drag!
    if (service !== 'set_cover_position') {
      this._renderAllUi(true);
    }

    const existingTimer = this._debounceTimers.get(entityId);
    if (existingTimer) clearTimeout(existingTimer);

    const timer = setTimeout(() => {
      this._debounceTimers.delete(entityId);
      if (service === 'set_cover_position') {
        this._renderAllUi(true);
      }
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
        : item.stateObj?.state === 'open'
          ? 100
          : 0;
      if (curPos > 0) {
        this._callCoverService(
          item.entityId,
          'close_cover',
          {},
          { targetPos: 0, label: '正在关帘 → 0%' }
        );
      } else {
        this._callCoverService(
          item.entityId,
          'open_cover',
          {},
          { targetPos: 100, label: '正在开帘 → 100%' }
        );
      }
    }
  }

  _collectGroupedDevices() {
    return collectEntityCatalog({
      bindings: this._config?.bindings || {},
      states: this._getEffectiveStates(),
      metadata: this._viewer?.metadata || null
    });
  }

  _collectHealthReport(items) {
    return scanHealthIssues({
      items,
      states: this._getEffectiveStates(),
      bindings: this._config?.bindings || {},
      batteryThreshold: this._config?.battery_threshold ?? 20
    });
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
      sb.addEventListener('click', () => {
        const preview = this._previewSceneTargets(sc.id);
        this._drawerCtrl.openSceneConfirmation(sc.id, preview);
      });
      return sb;
    });
    this._scenesRowEl.replaceChildren(...btns);
    this._scenesBlockEl.hidden = false;
  }

  _previewSceneTargets(sceneId) {
    const mappedSceneId = resolveMappedSceneEntity(this._config?.bindings?.scenes, sceneId);
    const { items } = this._collectGroupedDevices();
    const isLightTarget = (it) =>
      it.kind === 'light' || (it.kind === 'switch' && it.isLightSwitch === true);

    let candidates = [];
    let protectedSkipped = 0;
    if (sceneId === 'lights_on' || sceneId === 'home') {
      candidates = items.filter(isLightTarget);
      if (sceneId === 'home') {
        const livingLights = candidates.filter((it) => /living|dining|entry/.test(it.roomId));
        if (livingLights.length > 0) candidates = livingLights;
      }
    } else if (sceneId === 'lights_off') {
      const allLighting = items.filter(isLightTarget);
      candidates = allLighting.filter((it) => !it.excludeAllOff);
      protectedSkipped = allLighting.length - candidates.length;
    } else if (sceneId === 'ac_off') {
      candidates = items.filter((it) => it.kind === 'climate');
    } else if (sceneId === 'away') {
      const awayPool = items.filter(
        (it) => it.kind === 'light' || it.kind === 'switch' || it.kind === 'climate'
      );
      candidates = awayPool.filter((it) => it.kind === 'climate' || !it.excludeAllOff);
      protectedSkipped = awayPool.length - candidates.length;
    }
    const online = candidates.filter((it) => !it.isOffline);
    const offlineSkipped = candidates.length - online.length;
    return {
      online,
      onlineCount: online.length,
      offlineSkipped,
      protectedSkipped,
      mappedSceneId
    };
  }

  _executePragmaticScene(sceneId) {
    const sceneDef = PRAGMATIC_SCENES.find((s) => s.id === sceneId);
    const preview = this._previewSceneTargets(sceneId);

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
        if (item.excludeAllOff) continue;
        this._applyOptimisticAndCall(targetId, { state: 'off' }, domain, 'turn_off', {});
        changedCount++;
      } else if (sceneId === 'ac_off') {
        this._applyOptimisticAndCall(
          item.entityId,
          { state: 'off' },
          'climate',
          'set_hvac_mode',
          { hvac_mode: 'off' }
        );
        changedCount++;
      } else if (sceneId === 'away') {
        if (item.kind === 'climate') {
          this._applyOptimisticAndCall(
            item.entityId,
            { state: 'off' },
            'climate',
            'set_hvac_mode',
            { hvac_mode: 'off' }
          );
          changedCount++;
        } else if (!item.excludeAllOff) {
          this._applyOptimisticAndCall(targetId, { state: 'off' }, domain, 'turn_off', {});
          changedCount++;
        }
      }
    }

    const skipNote =
      preview.offlineSkipped > 0 ? `，自动跳过 ${preview.offlineSkipped} 台离线设备` : '';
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

  _renderStageOverlayCards() {
    // 1. Inline Floorplan Error Card + "复制 3 行豆包修复提示词" Button
    if (this._inlineCompileError) {
      const { errors, fixPrompt } = this._inlineCompileError;
      const title = el('h3', 'overlay-card-title', '内联户型配置存在格式错误');
      const ul = el('ul', 'overlay-error-list');
      for (const msg of (errors || []).slice(0, 3)) {
        ul.append(el('li', '', msg));
      }
      const pre = el('pre', 'overlay-fix-pre', fixPrompt || '');
      pre.setAttribute('data-testid', 'doubao-fix-prompt-text');

      const copyBtn = el('button', 'drawer-primary-btn', '复制 3 行豆包修复提示词');
      copyBtn.type = 'button';
      copyBtn.setAttribute('data-testid', 'copy-doubao-fix-btn');
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard?.writeText?.(fixPrompt || '');
        } catch {
          // Ignore headless clipboard restriction
        }
        copyBtn.textContent = '已复制修复提示词';
        setTimeout(() => {
          copyBtn.textContent = '复制 3 行豆包修复提示词';
        }, 1600);
      });

      this._inlineErrorCardEl.replaceChildren(title, ul, pre, copyBtn);
      this._inlineErrorCardEl.hidden = false;
    } else {
      this._inlineErrorCardEl.hidden = true;
      this._inlineErrorCardEl.replaceChildren();
    }

    // 2. OOM Crash-Guard Manual Load Card
    if (this._crashPaused) {
      const title = el('h3', 'overlay-card-title', '已暂停自动加载 3D 视图');
      const desc = el(
        'div',
        'tile-sub',
        '检测到短时间内连续 2 次图形内存异常退出。为优先保障开关与空调遥控稳定，已暂停自动启动三维画面。'
      );
      const manualBtn = el('button', 'drawer-primary-btn', '手动加载 3D 视图');
      manualBtn.type = 'button';
      manualBtn.setAttribute('data-testid', 'crash-guard-manual-btn');
      manualBtn.addEventListener('click', () => {
        this._crashGuard?.reset(this._customNowMs ?? Date.now());
        this._crashPaused = false;
        this._mountViewer(true);
      });
      this._crashGuardCardEl.replaceChildren(title, desc, manualBtn);
      this._crashGuardCardEl.hidden = false;
    } else {
      this._crashGuardCardEl.hidden = true;
      this._crashGuardCardEl.replaceChildren();
    }
  }

  _renderAllUi(forceRebuild = false) {
    this._renderPassCount++;
    this._titleEl.textContent = this._config?.title || '三维家居概览';
    this._wsBannerEl.hidden = !this._wsDisconnected;
    this._renderNavTabs();
    this._syncTabVisibilityAndLifecycle();
    this._syncStageButtons();
    this._renderNoticeState();
    this._renderStageOverlayCards();

    const { roomsWithDevices, items } = this._collectGroupedDevices();
    const healthReport = this._collectHealthReport(items);
    const states = this._getEffectiveStates();

    this._renderBriefing(items, healthReport);
    this._renderEnvCard();
    this._updateRoomPins(this._latestProjectedRooms);

    renderViewportHud({
      layerHudEl: this._layerHudEl,
      miniBarEl: this._miniBarEl,
      items,
      roomsMeta: this._viewer?.metadata?.rooms || roomsWithDevices,
      activeLayer: this._hudLayer,
      selectedRoomId: this._selectedRoomId,
      formatStatusText: (it, st) => this._formatDeviceStatusText(it, st),
      onSelectLayer: (nextLayer) => {
        this._hudLayer = nextLayer;
        this._renderAllUi(true);
      },
      onQuickToggle: (it) => this._quickToggleAnyItem(it),
      onOpenDetail: (it) => this._drawerCtrl.openDevice(it, items, 'control'),
      onClearSelection: () => {
        this._selectedRoomId = 'all';
        this._hudLayer = 'rooms';
        this._renderAllUi(true);
      }
    });

    this._renderHealthAlertBar(items);
    this._renderPragmaticScenes(items, forceRebuild);
    this._renderOverviewDevices(roomsWithDevices, items, forceRebuild);

    // Lazy Tab 2 (Devices): built strictly when user switches to 'devices' tab!
    if (this._activeTab === 'devices') {
      this._devicesDomBuilt = true;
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
    }

    // Lazy Tab 3 (Energy): built strictly when configured AND user switches to 'energy' tab!
    const hasEnergy = hasValidEnergyBindings(this._config?.bindings);
    if (!hasEnergy) {
      if (this._energyDomBuilt) {
        this._tabEnergyEl.replaceChildren();
        this._energyDomBuilt = false;
      }
    } else if (this._activeTab === 'energy') {
      this._energyDomBuilt = true;
      renderEnergyTab({
        containerEl: this._tabEnergyEl,
        bindings: this._config.bindings,
        states,
        hass: this._hass,
        selectedDayIdx: this._selectedEnergyDayIdx,
        idbCache: getSharedIdbCache(this._idbCache),
        onSelectDay: (idx) => {
          this._selectedEnergyDayIdx = idx;
          this._renderAllUi(false);
        },
        nowMs: this._customNowMs ?? Date.now()
      });
    }

    this._drawerCtrl.updateItems(items);
    this._quickDrawerCtrl.update({
      items,
      states,
      bindings: this._config?.bindings || {},
      healthReport
    });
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

    this._healthBarEl.replaceChildren(
      el('span', 'health-badges-wrap', parts.join(' · ')),
      el('span', '', '排查 ›')
    );
    this._healthBarEl.hidden = false;
  }

  _collectEnvSensorData() {
    return collectEnvSensorData({
      states: this._getEffectiveStates(),
      bindings: this._config?.bindings || {},
      metadataRooms: this._viewer?.metadata?.rooms || []
    });
  }

  _renderEnvCard() {
    renderEnvSplitCard({
      envCardEl: this._envCardEl,
      env: this._collectEnvSensorData(),
      expanded: this._envBreakdownExpanded
    });
  }

  _renderBriefing(precollectedItems = null, precollectedHealth = null) {
    if (!this._briefRowEl) return;
    const states = this._getEffectiveStates();
    const items = precollectedItems || this._collectGroupedDevices().items;
    const healthReport = precollectedHealth || this._collectHealthReport(items);

    renderHeaderPills({
      containerEl: this._briefRowEl,
      skyPillEl: this._skyPillEl,
      sunReport: this._viewer?.debug?.()?.sun || null,
      states,
      bindings: this._config?.bindings || {},
      healthReport,
      onOpenQuickDrawer: (mode) => {
        this._drawerCtrl?.close();
        this._quickDrawerCtrl.open(mode, {
          items,
          states,
          bindings: this._config?.bindings || {},
          healthReport
        });
      }
    });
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
      const resolved = resolveLightBindingState(rawSpec, states);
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

  _computeOverviewSignature(items) {
    const now = this._customNowMs ?? Date.now();
    return (
      `${this._selectedRoomId}|${[...this._favorites].join(',')}|` +
      items
        .map((it) => {
          const s = it.stateObj;
          const pend = this._pendingCovers.get(it.entityId);
          const showStop =
            it.kind === 'cover'
              ? deriveCoverCapabilities(s, pend, now).showStop
              : false;
          const pendTag = pend ? `${pend.label}:${pend.targetPos}:${showStop}` : String(showStop);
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

    if (
      this._selectedRoomId !== 'all' &&
      !roomsWithDevices.some((r) => r.id === this._selectedRoomId)
    ) {
      this._selectedRoomId = 'all';
    }

    const activeRoomObj = roomsWithDevices.find((r) => r.id === this._selectedRoomId);
    if (activeRoomObj) {
      this._quickSecTitleEl.textContent = `${activeRoomObj.name} · 快捷控制`;
      this._jumpToDevicesBtn.textContent = `在设备页聚焦${activeRoomObj.name} ›`;
    } else {
      this._quickSecTitleEl.textContent =
        this._favorites.size > 0 ? '收藏置顶与全屋快捷控制' : '全屋快捷控制';
      this._jumpToDevicesBtn.textContent = '全部设备 ›';
    }

    const tabNodes = [];
    const allTab = el('button', 'room-tab', `全部 (${items.length})`);
    allTab.type = 'button';
    allTab.setAttribute('role', 'tab');
    allTab.setAttribute('aria-selected', String(this._selectedRoomId === 'all'));
    allTab.addEventListener('click', () => {
      this._selectedRoomId = 'all';
      this._renderAllUi(true);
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
        this._renderAllUi(true);
      });
      tabNodes.push(tBtn);
    }
    this._roomTabsEl.replaceChildren(...tabNodes);

    const visibleItems =
      this._selectedRoomId === 'all'
        ? items.slice()
        : items.filter((it) => it.roomId === this._selectedRoomId);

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
    return buildDeviceControlTile(item, {
      insideDrawer: Boolean(opts.insideDrawer),
      favorites: this._favorites,
      pendingCovers: this._pendingCovers,
      nowMs: this._customNowMs ?? Date.now(),
      getLiveState: (eid) => this._getEffectiveStates()[eid],
      onOpenDrawer: (it) => {
        const snapshot = opts.allItems || this._collectGroupedDevices().items;
        this._drawerCtrl.openDevice(it, snapshot, 'control');
      },
      onToggleBinary: (targetId) => this._toggleBinaryDevice(targetId),
      onOptimisticCall: (eid, patch, dom, svc, data) =>
        this._applyOptimisticAndCall(eid, patch, dom, svc, data),
      onCoverCall: (eid, svc, data, meta) => this._callCoverService(eid, svc, data, meta)
    });
  }

  _formatDeviceStatusText(item, st) {
    return formatDeviceStatusText(item, st, this._pendingCovers, this._customNowMs ?? Date.now());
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
        description: '暖米白 3D 交互户型遥控器、免 GLB 内联直出与全屋设备能耗中控卡片 (v2.0)',
        preview: true,
        documentationURL: 'https://github.com/leidao/ha-3d-floorplan'
      });
    }
  }
}

export { THEME_IDS, THEMES, resolveTheme, hasValidEnergyBindings, filterPragmaticScenes };
