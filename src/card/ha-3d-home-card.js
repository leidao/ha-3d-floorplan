/**
 * <ha-3d-home-card> Custom Lovelace Card for Home Assistant (2025.1+ / 2026 Marketplace).
 *
 * Security & UX Guarantees:
 *   - 100% XSS-safe DOM updates (strictly createElement + textContent; zero dynamic innerHTML).
 *   - Adaptive subtraction UI: sensors/climates/curtains render ONLY when explicitly bound;
 *     never renders "--°C", "unavailable", or empty curtain placeholders.
 *   - Physical wall-switch `fallback` anti-freeze: when a smart light goes `unavailable` due to
 *     wall power cut, seamlessly falls back to its bound `switch.*` power state with a clear
 *     "仅确认供电 · 调光待灯带上线" notice.
 *   - Dynamic climate `target_temp_step` (0.5°C vs 1°C) & automatic stepper disable in `off` / `fan_only`.
 *   - Cover `supported_features` bitmask (OPEN=1, CLOSE=2, SET_POSITION=4, STOP=8) & honest
 *     reported `current_position` readout (never fakes arrival before entity reports).
 *   - Optimistic state + 85ms coalescing service debounce so rapid 5x taps settle cleanly.
 *   - Zero trackers, zero vehicle telemetry, zero hardcoded electricity tariffs.
 */
import { createFloorplanViewer } from '../engine/index.js';
import { CARD_STYLES } from './styles.js';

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

// Home Assistant CoverEntityFeature bitmask flags
export const COVER_FEATURE_OPEN = 1;
export const COVER_FEATURE_CLOSE = 2;
export const COVER_FEATURE_SET_POSITION = 4;
export const COVER_FEATURE_STOP = 8;

function el(tag, className = '', text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null && text !== undefined) {
    node.textContent = String(text);
  }
  return node;
}

export function parseDeviceBinding(raw) {
  if (!raw) return { entity: null, fallback: null, name: null };
  if (typeof raw === 'string') return { entity: raw, fallback: null, name: null };
  if (typeof raw === 'object') {
    return {
      entity: typeof raw.entity === 'string' ? raw.entity : null,
      fallback: typeof raw.fallback === 'string' ? raw.fallback : null,
      name: typeof raw.name === 'string' ? raw.name : null
    };
  }
  return { entity: null, fallback: null, name: null };
}

export class Ha3dHomeCard extends HTMLElement {
  static getStubConfig() {
    return {
      title: '三维家居概览',
      model_url: '/local/ha-3d-home/floorplan.demo.glb',
      default_camera: 'axon',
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
          name: 'default_camera',
          selector: {
            select: {
              mode: 'dropdown',
              options: [
                { value: 'axon', label: '三维轴测旋转 (Axon)' },
                { value: 'top', label: '平面微倾俯视 (Top)' }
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
    this._selectedRoomId = 'all';
    this._briefCollapsed = false;
    this._configErrorMsg = '';
    this._engineNoticeMsg = '';
    this._wsDisconnected = false;
    this._customNowMs = null;

    // Optimistic UI overrides (for lights/switches/climates) & coalesced service call timers
    this._optimistic = new Map(); // entityId -> { state, attributes, expiresAt }
    this._pendingCovers = new Map(); // entityId -> { targetPos, label, initialPos, expiresAt }
    this._debounceTimers = new Map(); // key -> timeoutId
    this._lastDrawerSignature = '';

    this._buildStaticDom();
  }

  connectedCallback() {
    if (this._config && !this._viewer && !this._configErrorMsg) {
      this._mountViewer();
    }
  }

  disconnectedCallback() {
    for (const timer of this._debounceTimers.values()) {
      clearTimeout(timer);
    }
    this._debounceTimers.clear();
    this._destroyViewer();
  }

  getCardSize() {
    return 7;
  }

  getGridOptions() {
    return {
      columns: 12,
      min_columns: 6,
      rows: 7,
      min_rows: 5
    };
  }

  setConfig(rawConfig) {
    if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
      this._config = { title: '三维家居概览', bindings: {} };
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

    this._config = {
      title: typeof rawConfig.title === 'string' && rawConfig.title.trim() ? rawConfig.title.trim() : '三维家居概览',
      model_url: typeof rawConfig.model_url === 'string' ? rawConfig.model_url.trim() : '',
      model_buffer: rawConfig.model_buffer || null,
      sidecar_metadata: rawConfig.sidecar_metadata || null,
      default_camera: rawConfig.default_camera === 'top' ? 'top' : 'axon',
      low_power: Boolean(rawConfig.low_power),
      motion_enabled: rawConfig.motion_enabled !== false,
      weather_entity: rawConfig.weather_entity || rawConfig.bindings?.weather || null,
      show_room_pins: rawConfig.show_room_pins !== false,
      bindings: this._normalizeBindings(rawConfig.bindings, rawConfig.weather_entity)
    };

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

    if (
      !this._viewer ||
      prevModelUrl !== this._config.model_url ||
      prevLowPower !== this._config.low_power ||
      prevSidecarSig !== this._sidecarSignature ||
      this._config.model_buffer
    ) {
      if (this.isConnected) {
        this._mountViewer();
      }
    } else {
      this._viewer.setBindings(this._config.bindings);
      this._renderAllUi(true);
    }
  }

  set hass(nextHass) {
    this._hass = nextHass;
    const disconnected = nextHass ? nextHass.connected === false : false;
    if (this._wsDisconnected !== disconnected) {
      this._wsDisconnected = disconnected;
    }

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

  _normalizeBindings(raw = {}, topWeather = null) {
    const b = raw && typeof raw === 'object' ? raw : {};
    return {
      lights: b.lights && typeof b.lights === 'object' ? { ...b.lights } : {},
      switches: b.switches && typeof b.switches === 'object' ? { ...b.switches } : {},
      curtains: b.curtains && typeof b.curtains === 'object' ? { ...b.curtains } : {},
      climates: b.climates && typeof b.climates === 'object' ? { ...b.climates } : {},
      sensors: b.sensors && typeof b.sensors === 'object' ? { ...b.sensors } : {},
      weather: topWeather || b.weather || null
    };
  }

  /**
   * Resolve a bound light/switch slot taking physical wall-switch `fallback` into account.
   */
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

    this._wsBannerEl = el('div', 'banner-bar');
    this._wsBannerEl.hidden = true;
    this._wsBannerEl.setAttribute('data-testid', 'ws-reconnect-banner');
    const wsDot = el('span', 'banner-dot');
    this._wsBannerText = el('span', '', '连接已断开，正在自动重连 Home Assistant…');
    this._wsBannerEl.append(wsDot, this._wsBannerText);

    const headerEl = el('div', 'top-header');
    const titleWrap = el('div', 'title-wrap');
    this._titleEl = el('h2', 'card-title', '三维家居概览');
    titleWrap.append(this._titleEl);

    this._briefToggleBtn = el('button', 'brief-toggle-btn', '收起简报');
    this._briefToggleBtn.type = 'button';
    this._briefToggleBtn.addEventListener('click', () => {
      this._briefCollapsed = !this._briefCollapsed;
      this._briefRowEl.hidden = this._briefCollapsed;
      this._briefToggleBtn.textContent = this._briefCollapsed ? '展开简报' : '收起简报';
    });

    headerEl.append(titleWrap, this._briefToggleBtn);

    this._briefRowEl = el('div', 'brief-row');
    this._briefRowEl.setAttribute('data-testid', 'briefing-bar');

    const stageWrap = el('div', 'stage-wrap');
    this._canvasHostEl = el('div', 'canvas-host');
    this._pinLayerEl = el('div', 'room-pin-layer');

    this._noticeToastEl = el('div', 'notice-toast');
    this._noticeToastEl.setAttribute('data-testid', 'degraded-notice');
    this._noticeToastEl.hidden = true;

    const controlsWrap = el('div', 'stage-controls');
    const camGroup = el('div', 'ctrl-group');
    this._btnAxon = el('button', 'ctrl-btn', '三维');
    this._btnAxon.type = 'button';
    this._btnAxon.setAttribute('data-camera', 'axon');
    this._btnAxon.addEventListener('click', () => this._switchCamera('axon'));

    this._btnTop = el('button', 'ctrl-btn', '俯视');
    this._btnTop.type = 'button';
    this._btnTop.setAttribute('data-camera', 'top');
    this._btnTop.addEventListener('click', () => this._switchCamera('top'));
    camGroup.append(this._btnAxon, this._btnTop);

    const wallGroup = el('div', 'ctrl-group');
    this._btnWall = el('button', 'ctrl-btn', '半透墙');
    this._btnWall.type = 'button';
    this._btnWall.addEventListener('click', () => {
      if (!this._viewer) return;
      const next = this._viewer.getWallMode() === 'solid' ? 'transparent' : 'solid';
      this._viewer.setWalls(next);
      this._btnWall.setAttribute('aria-pressed', String(next === 'transparent'));
    });
    wallGroup.append(this._btnWall);

    controlsWrap.append(camGroup, wallGroup);
    stageWrap.append(this._canvasHostEl, this._pinLayerEl, this._noticeToastEl, controlsWrap);

    this._drawerEl = el('div', 'drawer-section');
    this._drawerEl.setAttribute('data-testid', 'device-drawer');
    this._roomTabsEl = el('div', 'room-tabs');
    this._roomTabsEl.setAttribute('role', 'tablist');
    this._deviceGridEl = el('div', 'device-grid');
    this._drawerEl.append(this._roomTabsEl, this._deviceGridEl);

    this._shellEl.append(this._wsBannerEl, headerEl, this._briefRowEl, stageWrap, this._drawerEl);
    this._shadow.append(styleEl, this._shellEl);
  }

  async _mountViewer() {
    const token = ++this._viewerLoadToken;
    this._destroyViewer();
    if (!this._config) return;

    this._renderAllUi(true);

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
        hassConfig: this._hass?.config || null,
        onFrame: ({ projectedRooms }) => {
          this._updateRoomPins(projectedRooms);
          this._renderBriefing();
        },
        onRoomTap: (room) => {
          this._selectedRoomId = room.id;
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
      if (this._customNowMs !== null) {
        this._viewer.updateStates(
          this._getEffectiveStates(),
          null,
          this._config.bindings.weather,
          this._customNowMs
        );
      }
      this._syncCameraButtons();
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
    if (this._pinLayerEl) {
      this._pinLayerEl.replaceChildren();
    }
  }

  _switchCamera(mode) {
    if (!this._viewer) return;
    this._viewer.setCamera(mode, true);
    this._syncCameraButtons();
  }

  _syncCameraButtons() {
    const mode = this._viewer ? this._viewer.getCameraMode() : (this._config?.default_camera || 'axon');
    this._btnAxon.setAttribute('aria-pressed', String(mode === 'axon'));
    this._btnTop.setAttribute('aria-pressed', String(mode === 'top'));
    const wallTrans = this._viewer ? this._viewer.getWallMode() === 'transparent' : false;
    this._btnWall.setAttribute('aria-pressed', String(wallTrans));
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
      // If underlying entity dropped to unavailable externally, yield to real state so fallback can take over!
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

  /**
   * Invoke cover service while strictly keeping displayed position honest to HA's reported `current_position`.
   */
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
      // Update subtitle text in-place without destroying active range slider focus during drag!
      const subNode = this._deviceGridEl?.querySelector(`[data-entity-id="${entityId}"] .tile-sub`);
      if (subNode && curPos !== null) {
        const roomLabel = subNode.textContent.split(' · ')[0] || '';
        const baseText = curPos === 0 ? '已闭合' : `开启 ${curPos}%`;
        subNode.textContent = `${roomLabel} · ${pendingMeta.label}（当前 ${baseText}）`;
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

  _renderAllUi(forceDrawerRebuild = false) {
    this._titleEl.textContent = this._config?.title || '三维家居概览';
    this._wsBannerEl.hidden = !this._wsDisconnected;
    this._syncCameraButtons();
    this._renderNoticeState();
    this._renderBriefing();
    this._renderDrawer(forceDrawerRebuild);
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

  _renderBriefing() {
    if (!this._briefRowEl) return;
    const states = this._getEffectiveStates();
    const b = this._config?.bindings || {};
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

    // 2. Day/Night Sky Status Capsule
    const sunReport = this._viewer?.debug()?.sun;
    const skyLabel = sunReport?.phaseLabel || '柔和自然光';
    const skyPill = el('span', 'pill');
    skyPill.setAttribute('data-testid', 'pill-sky');
    skyPill.textContent = skyLabel;
    pills.push(skyPill);

    // 3. Conditional: Temperature & Humidity
    const tempId = b.sensors?.temperature;
    const humiId = b.sensors?.humidity;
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

    // 4. Conditional: Running Climates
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

    // 5. Conditional: Curtains (strictly honest reported `current_position`)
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
        curPill.textContent = avgPos === 0 ? '窗帘已合' : `窗帘开合 ${avgPos}%`;
      }
      pills.push(curPill);
    }

    this._briefRowEl.replaceChildren(...pills);
  }

  _updateRoomPins(projectedRooms = []) {
    if (!this._pinLayerEl) return;
    if (!this._config?.show_room_pins || !projectedRooms.length) {
      this._pinLayerEl.replaceChildren();
      return;
    }

    const states = this._getEffectiveStates();
    const metaLights = this._viewer?.metadata?.lights || [];
    const bLights = this._config?.bindings?.lights || {};

    const pins = [];
    for (const pr of projectedRooms) {
      if (!pr.visible) continue;
      const roomMeta = this._viewer?.metadata?.rooms?.find((r) => r.id === pr.id);
      if (roomMeta?.type === 'bay') continue;

      const roomHasOnLight = metaLights.some((lm) => {
        if (lm.roomId !== pr.id) return false;
        const rawSpec = bLights[lm.id];
        if (!rawSpec) return false;
        const resolved = this._resolveLightBindingState(rawSpec, states);
        return !resolved.isOffline && resolved.stateObj?.state === 'on';
      });

      const pin = el(
        'button',
        `room-pin${roomHasOnLight ? ' lit' : ''}${this._selectedRoomId === pr.id ? ' selected' : ''}`,
        pr.name
      );
      pin.type = 'button';
      pin.style.left = `${pr.x.toFixed(1)}px`;
      pin.style.top = `${pr.y.toFixed(1)}px`;
      pin.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this._selectedRoomId = pr.id;
        this._renderDrawer(true);
      });
      pins.push(pin);
    }
    this._pinLayerEl.replaceChildren(...pins);
  }

  _collectGroupedDevices() {
    const states = this._getEffectiveStates();
    const b = this._config?.bindings || {};
    const meta = this._viewer?.metadata;
    const rooms = Array.isArray(meta?.rooms) ? meta.rooms.filter((r) => r.type !== 'bay') : [];
    const roomNameById = new Map(rooms.map((r) => [r.id, r.name]));

    const items = [];
    const seenPrimaryIds = new Set();

    // 1. Lights (supporting `{ entity, fallback, name }` physical wall-switch fallback!)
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

    // 2. Standalone Switches (exclude switches already paired as a light fallback!)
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

  _computeDrawerSignature(items) {
    return (
      `${this._selectedRoomId}|` +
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

  _renderDrawer(force = false) {
    const { roomsWithDevices, items } = this._collectGroupedDevices();
    const sig = this._computeDrawerSignature(items);
    if (!force && sig === this._lastDrawerSignature) {
      return;
    }
    this._lastDrawerSignature = sig;

    if (this._selectedRoomId !== 'all' && !roomsWithDevices.some((r) => r.id === this._selectedRoomId)) {
      this._selectedRoomId = 'all';
    }

    const tabNodes = [];
    const allTab = el('button', 'room-tab', `全部设备 (${items.length})`);
    allTab.type = 'button';
    allTab.setAttribute('role', 'tab');
    allTab.setAttribute('aria-selected', String(this._selectedRoomId === 'all'));
    allTab.addEventListener('click', () => {
      this._selectedRoomId = 'all';
      this._renderDrawer(true);
    });
    tabNodes.push(allTab);

    for (const r of roomsWithDevices) {
      const tBtn = el('button', 'room-tab', r.name);
      tBtn.type = 'button';
      tBtn.setAttribute('role', 'tab');
      tBtn.setAttribute('data-room-tab', r.id);
      tBtn.setAttribute('aria-selected', String(this._selectedRoomId === r.id));
      tBtn.addEventListener('click', () => {
        this._selectedRoomId = r.id;
        this._renderDrawer(true);
      });
      tabNodes.push(tBtn);
    }
    this._roomTabsEl.replaceChildren(...tabNodes);

    const visibleItems = this._selectedRoomId === 'all'
      ? items
      : items.filter((it) => it.roomId === this._selectedRoomId);

    if (visibleItems.length === 0) {
      const empty = el('div', 'empty-hint', '当前空间暂无绑定的受控设备');
      this._deviceGridEl.replaceChildren(empty);
      return;
    }

    const tiles = visibleItems.map((item) => this._buildDeviceTile(item));
    this._deviceGridEl.replaceChildren(...tiles);
  }

  _buildDeviceTile(item) {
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
    const nameEl = el('span', 'tile-name', item.name);
    const subEl = el('span', 'tile-sub');

    if (isOffline) {
      const offBadge = el('span', 'offline-badge', '离线');
      subEl.append(el('span', '', `${item.roomName} · `), offBadge);
    } else {
      subEl.textContent = `${item.roomName} · ${this._formatDeviceStatusText(item, st)}`;
    }
    info.append(nameEl, subEl);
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
        // Disable temperature +/- when AC is `off` or in a non-temperature mode (e.g. pure `fan_only` without target temp)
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
    input.className = 'slider-input';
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

  /**
   * Cover slider whose text readout always reflects actual reported `current_position`
   * (shows target preview only while thumb is actively dragged, never lying about motor arrival).
   */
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

    // Readout strictly displays HA's reported position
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
        description: '暖米白 3D 交互户型遥控器与光影中控卡片',
        preview: true,
        documentationURL: 'https://github.com/leidao/ha-3d-floorplan'
      });
    }
  }
}
