import test from 'node:test';
import assert from 'node:assert/strict';

import {
  deriveClimateQuickPresets,
  deriveClimateIntersectionPresets,
  deriveCoverCapabilities,
  deriveLightColorTempPresets,
  filterAllOffLightTargets,
  scanHealthIssues,
  normalizeQuickActions,
  collectEntityCatalog,
  computeRelevantHassFingerprint
} from '../../src/card/entity-catalog.js';
import {
  QUICK_STEP_DELAY_MS,
  executeSequentialSteps,
  createDeviceDrawerController
} from '../../src/card/device-drawer.js';
import {
  CLIMATE_MATRIX_STEP_DELAY_MS,
  runSpacedBatch,
  fetchWeatherForecastCached,
  clearWeatherForecastCacheForTest,
  createQuickDrawerController
} from '../../src/card/quick-drawers.js';
import { getAvailableHudLayers } from '../../src/card/viewport-hud.js';
import {
  SEAL_WATERMARK_DELAY_MS,
  shouldSealDay,
  mergeIncrementalWindow,
  persistSealedEnergyDays,
  buildEnergyDayCacheKey,
  renderEnergyTab
} from '../../src/card/tab-energy.js';
import {
  IDB_STORES,
  fnv1aHex,
  createFallbackIdbCache,
  resolveModelSource,
  loadOrCompileInlineGlb,
  createCrashGuard
} from '../../src/card/runtime-bridge.js';
import { Ha3dHomeCard } from '../../src/card/ha-3d-home-card.js';

/**
 * Lightweight XSS-safe DOM shim for testing Shadow DOM components in pure Node.js.
 */
class MiniNode {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.className = '';
    this._text = '';
    this.hidden = false;
    this.disabled = false;
    this.style = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    const self = this;
    this.classList = {
      add(...cls) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        cls.forEach((c) => set.add(c));
        self.className = [...set].join(' ');
      },
      remove(...cls) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        cls.forEach((c) => set.delete(c));
        self.className = [...set].join(' ');
      },
      contains(c) {
        return self.className.split(/\s+/).includes(c);
      },
      toggle(c, force) {
        const shouldHave = force !== undefined ? Boolean(force) : !this.contains(c);
        if (shouldHave) this.add(c);
        else this.remove(c);
      }
    };
  }

  get textContent() {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map((c) => c.textContent).join('');
  }

  set textContent(v) {
    this._text = String(v ?? '');
    this.children = [];
  }

  setAttribute(k, v) {
    this.attributes.set(k, String(v));
  }

  getAttribute(k) {
    return this.attributes.has(k) ? this.attributes.get(k) : null;
  }

  append(...nodes) {
    for (const n of nodes) {
      if (!n) continue;
      n.parentNode = this;
      this.children.push(n);
    }
  }

  replaceChildren(...nodes) {
    this.children = [];
    this._text = '';
    this.append(...nodes);
  }

  addEventListener(type, fn) {
    const arr = this.listeners.get(type) || [];
    arr.push(fn);
    this.listeners.set(type, arr);
  }

  click() {
    const ev = {
      target: this,
      currentTarget: this,
      stopPropagation() {}
    };
    for (const fn of this.listeners.get('click') || []) {
      fn(ev);
    }
  }

  contains(target) {
    let cur = target;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  getRootNode() {
    let cur = this;
    while (cur.parentNode) cur = cur.parentNode;
    return cur;
  }

  findAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const c of this.children) c.findAll(predicate, out);
    return out;
  }

  findByAttr(attrName, attrVal) {
    return this.findAll((n) => n.getAttribute(attrName) === String(attrVal))[0] || null;
  }

  querySelector() {
    return null;
  }
}

function withMiniDocument(fn) {
  const prevDoc = globalThis.document;
  globalThis.document = {
    hidden: false,
    createElement: (tag) => new MiniNode(tag),
    createElementNS: (_ns, tag) => new MiniNode(tag),
    addEventListener() {},
    removeEventListener() {}
  };
  const restore = () => {
    globalThis.document = prevDoc;
  };
  try {
    const res = fn();
    if (res && typeof res.then === 'function') {
      return res.finally(restore);
    }
    restore();
    return res;
  } catch (err) {
    restore();
    throw err;
  }
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

test('v2 Entity Catalog: zero-hardcoding climate presets & intersection, cover bitmask & 12s stop window, light 4-Kelvin presets, health scan & all-off whitelist', () => {
  // 1. Full-featured AC vs Heat-only thermostat intersection
  const fullAcState = {
    state: 'cool',
    attributes: {
      hvac_modes: ['off', 'cool', 'heat', 'dry', 'auto'],
      preset_modes: ['none', 'eco', 'boost', 'sleep'],
      fan_modes: ['auto', 'low', 'medium', 'high', 'quiet'],
      swing_modes: ['off', 'vertical'],
      min_temp: 16,
      max_temp: 30,
      target_temp_step: 0.5,
      temperature: 25
    }
  };
  const fullPresets = deriveClimateQuickPresets(fullAcState, 'climate.demo_living_ac');
  assert.deepEqual(
    fullPresets.map((p) => p.id),
    ['heat_fast', 'heat_eco', 'cool_comfort', 'dry_fresh', 'sleep_quiet', 'power_off']
  );
  const heatFast = fullPresets.find((p) => p.id === 'heat_fast');
  assert.equal(heatFast.steps.length, 3);
  assert.deepEqual(heatFast.steps[0].data, { hvac_mode: 'heat' });
  assert.deepEqual(heatFast.steps[1].data, { temperature: 26 });
  assert.deepEqual(heatFast.steps[2].data, { preset_mode: 'boost' });

  const floorHeatOnlyState = {
    state: 'heat',
    attributes: {
      hvac_modes: ['off', 'heat'],
      min_temp: 18,
      max_temp: 28,
      target_temp_step: 1,
      temperature: 22
    }
  };
  const heatOnlyPresets = deriveClimateQuickPresets(floorHeatOnlyState, 'climate.demo_master_ac');
  assert.deepEqual(
    heatOnlyPresets.map((p) => p.id),
    ['heat_fast', 'heat_eco', 'sleep_quiet', 'power_off'],
    'Heat-only thermostat must never expose cool or dry presets'
  );
  assert.ok(
    heatOnlyPresets.every((p) => p.steps.every((s) => s.service !== 'set_fan_mode')),
    'Device without fan_modes must never emit set_fan_mode steps'
  );

  const intersection = deriveClimateIntersectionPresets([fullAcState, floorHeatOnlyState]);
  assert.deepEqual(
    intersection.map((p) => p.id),
    ['heat_fast', 'heat_eco', 'sleep_quiet', 'power_off']
  );

  // 2. Cover bitmask & 12-second stop button visibility
  const t0 = 1_700_000_000_000;
  const basicCover = deriveCoverCapabilities(
    { state: 'open', attributes: { supported_features: 3 } },
    { startedAt: t0 },
    t0 + 1000
  );
  assert.equal(basicCover.canOpen, true);
  assert.equal(basicCover.canClose, true);
  assert.equal(basicCover.canSetPosition, false);
  assert.equal(basicCover.canStop, false);
  assert.equal(basicCover.showStop, false);
  assert.deepEqual(basicCover.positionPresets, []);

  const fullCoverIdle = deriveCoverCapabilities(
    { state: 'open', attributes: { supported_features: 15 } },
    null,
    t0
  );
  assert.equal(fullCoverIdle.showStop, false, 'Idle cover must hide Stop button');
  assert.deepEqual(fullCoverIdle.positionPresets, [25, 50, 75]);

  const fullCoverMoving = deriveCoverCapabilities(
    { state: 'closing', attributes: { supported_features: 15 } },
    null,
    t0
  );
  assert.equal(fullCoverMoving.showStop, true, 'Moving cover must show Stop button');

  const fullCoverWithin12s = deriveCoverCapabilities(
    { state: 'open', attributes: { supported_features: 15 } },
    { startedAt: t0 },
    t0 + 11_500
  );
  assert.equal(fullCoverWithin12s.showStop, true, 'Cover within 12s of click must show Stop');

  const fullCoverAfter12s = deriveCoverCapabilities(
    { state: 'open', attributes: { supported_features: 15 } },
    { startedAt: t0 },
    t0 + 12_500
  );
  assert.equal(fullCoverAfter12s.showStop, false, 'Cover >12s after click must hide Stop again');

  // 3. Light 4-button color-temp presets clamped to hardware Kelvin range
  const ctPresets = deriveLightColorTempPresets({
    state: 'on',
    attributes: {
      supported_color_modes: ['color_temp'],
      min_color_temp_kelvin: 2800,
      max_color_temp_kelvin: 4600
    }
  });
  assert.equal(ctPresets.length, 4);
  assert.equal(ctPresets[0].kelvin, 4600);
  assert.equal(ctPresets[1].kelvin, 4000);
  assert.equal(ctPresets[2].kelvin, 3000);
  assert.equal(ctPresets[3].kelvin, 2800);
  assert.equal(ctPresets[3].brightnessPct, 10);
  assert.deepEqual(
    deriveLightColorTempPresets({ state: 'on', attributes: { supported_color_modes: ['onoff'] } }),
    []
  );

  // 4. Health scan (<20% low battery + offline) & exclude_all_off light whitelist
  const states = {
    'light.demo_living_main': { state: 'on', attributes: { friendly_name: '客厅主灯' } },
    'light.demo_hall_night': { state: 'on', attributes: { friendly_name: '走廊常亮夜灯' } },
    'light.demo_entry_always': { state: 'on', attributes: { friendly_name: '玄关感应常亮灯' } },
    'climate.demo_living_ac': { state: 'unavailable', attributes: { friendly_name: '客厅空调' } },
    'sensor.demo_door_battery': {
      state: '14',
      attributes: { device_class: 'battery', friendly_name: '入户门磁电池' }
    },
    'sensor.demo_study_battery': {
      state: '92',
      attributes: { device_class: 'battery', friendly_name: '书房温湿度计电池' }
    }
  };
  const bindings = {
    lights: {
      l1: 'light.demo_living_main',
      l2: { entity: 'light.demo_hall_night', exclude_all_off: true },
      l3: 'light.demo_entry_always'
    },
    climates: { living: 'climate.demo_living_ac' },
    exclude_all_off: ['light.demo_entry_always']
  };

  const catalog = collectEntityCatalog({ bindings, states });
  const allOff = filterAllOffLightTargets(catalog.items, bindings.exclude_all_off);
  assert.equal(allOff.litItems.length, 3);
  assert.deepEqual(
    allOff.targets.map((x) => x.entityId),
    ['light.demo_living_main'],
    'Both inline exclude_all_off and bindings.exclude_all_off must be protected from all-off'
  );
  assert.equal(allOff.protectedItems.length, 2);

  const health = scanHealthIssues({ items: catalog.items, states, bindings, batteryThreshold: 20 });
  assert.equal(health.lowBattery.length, 1);
  assert.equal(health.lowBattery[0].entityId, 'sensor.demo_door_battery');
  assert.equal(health.lowBattery[0].level, 14);
  assert.equal(health.offline.length, 1);
  assert.equal(health.offline[0].entityId, 'climate.demo_living_ac');

  // Dynamic HUD layers only show bound device types (light + climate, no cover!)
  assert.deepEqual(
    getAvailableHudLayers(catalog.items, true).map((l) => l.id),
    ['rooms', 'light', 'climate']
  );
});

test('v2 Quick Actions & Quick Drawers: sequential multi-step order, 240ms/220ms spacing, confirm guard & 15-min weather forecast cache', async () => {
  await withMiniDocument(async () => {
    const calls = [];
    const sleeps = [];
    const mockSleep = async (ms) => {
      sleeps.push(ms);
    };

    const rawQuickActions = [
      {
        id: 'bath_preheat',
        label: '洗澡预热',
        confirm: true,
        steps: [
          { service: 'switch.turn_on', entity_id: 'switch.demo_bath_power' },
          { service: 'fan.set_preset_mode', entity_id: 'fan.bath_heater', data: { preset_mode: 'warm' } },
          { service: 'button.press', entity_id: 'button.bath_swing' }
        ]
      },
      {
        id: 'bath_vent',
        label: '快速排湿',
        confirm: false,
        steps: [
          { service: 'fan.set_preset_mode', entity_id: 'fan.bath_heater', data: { preset_mode: 'vent' } },
          { service: 'switch.turn_off', entity_id: 'switch.demo_bath_light' }
        ]
      }
    ];

    const bathItem = {
      kind: 'switch',
      entityId: 'switch.demo_bath_power',
      activeEntityId: 'switch.demo_bath_power',
      roomName: '主卫',
      name: '智能浴霸',
      isOffline: false,
      usingFallback: false,
      quickActions: normalizeQuickActions(rawQuickActions, 'switch.demo_bath_power'),
      stateObj: { state: 'off', attributes: {} }
    };

    const drawer = createDeviceDrawerController({
      hostShellEl: new MiniNode('div'),
      renderDeviceControlBody: () => new MiniNode('div'),
      getHass: () => ({}),
      onCallStep: async (domain, service, payload) => {
        calls.push({ domain, service, payload });
      },
      sleepFn: mockSleep
    });

    drawer.openDevice(bathItem, [bathItem], 'control');

    // 1. Direct (confirm: false) action executes steps sequentially with 240ms delay between steps
    const ventBtn = drawer.panelEl.findByAttr('data-quick-action', 'bath_vent');
    assert.ok(ventBtn);
    ventBtn.click();
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], {
      domain: 'fan',
      service: 'set_preset_mode',
      payload: { entity_id: 'fan.bath_heater', preset_mode: 'vent' }
    });
    assert.deepEqual(calls[1], {
      domain: 'switch',
      service: 'turn_off',
      payload: { entity_id: 'switch.demo_bath_light' }
    });
    assert.deepEqual(sleeps, [QUICK_STEP_DELAY_MS]);

    // 2. Protected (confirm: true) action MUST NOT execute on first tap!
    calls.length = 0;
    sleeps.length = 0;
    const preheatBtn = drawer.panelEl.findByAttr('data-quick-action', 'bath_preheat');
    assert.ok(preheatBtn);
    preheatBtn.click();
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(calls.length, 0, 'confirm:true action must wait for secondary confirmation');
    assert.ok(drawer.panelEl.findByAttr('data-testid', 'quick-action-confirm-bar'));

    // Cancel keeps 0 calls
    drawer.panelEl.findByAttr('data-testid', 'quick-action-cancel-btn').click();
    assert.equal(drawer.panelEl.findByAttr('data-testid', 'quick-action-confirm-bar'), null);
    assert.equal(calls.length, 0);

    // Re-click and confirm -> executes 3 steps sequentially with two 240ms delays!
    drawer.panelEl.findByAttr('data-quick-action', 'bath_preheat').click();
    drawer.panelEl.findByAttr('data-testid', 'quick-action-confirm-btn').click();
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(calls.length, 3);
    assert.deepEqual(
      calls.map((c) => `${c.domain}.${c.service}`),
      ['switch.turn_on', 'fan.set_preset_mode', 'button.press']
    );
    assert.deepEqual(sleeps, [240, 240]);

    // 3. Multi-AC batch spacing (220ms) & Weather forecast 15-minute cache
    const batchSleeps = [];
    const batchOrder = [];
    await runSpacedBatch(
      [() => batchOrder.push('ac1'), () => batchOrder.push('ac2'), () => batchOrder.push('ac3')],
      CLIMATE_MATRIX_STEP_DELAY_MS,
      async (ms) => batchSleeps.push(ms)
    );
    assert.deepEqual(batchOrder, ['ac1', 'ac2', 'ac3']);
    assert.deepEqual(batchSleeps, [220, 220]);

    clearWeatherForecastCacheForTest();
    let wsForecastCalls = 0;
    const mockHass = {
      __isDemoMock: false,
      callWS: async () => {
        wsForecastCalls++;
        return {
          response: {
            'weather.demo_home': {
              forecast: [{ datetime: '2026-05-16', condition: 'sunny', templow: 18, temperature: 26 }]
            }
          }
        };
      }
    };
    const baseNow = 1_710_000_000_000;
    const fc1 = await fetchWeatherForecastCached({
      hass: mockHass,
      weatherId: 'weather.demo_home',
      nowMs: baseNow
    });
    assert.equal(wsForecastCalls, 1);
    assert.equal(fc1.length, 1);
    assert.equal(fc1[0].condition, '晴');

    // Within 15 minutes (e.g. +10 min) -> hits cache, 0 extra WS calls!
    await fetchWeatherForecastCached({
      hass: mockHass,
      weatherId: 'weather.demo_home',
      nowMs: baseNow + 10 * 60 * 1000
    });
    assert.equal(wsForecastCalls, 1);

    // After 16 minutes -> refreshes forecast
    await fetchWeatherForecastCached({
      hass: mockHass,
      weatherId: 'weather.demo_home',
      nowMs: baseNow + 16 * 60 * 1000
    });
    assert.equal(wsForecastCalls, 2);

    // Quick lights drawer: lazy empty before open, 2-step confirm respects exclude_all_off
    const turnedOffIds = [];
    const quickCtrl = createQuickDrawerController({
      hostShellEl: new MiniNode('div'),
      onTurnOffLightItem: (it) => turnedOffIds.push(it.entityId)
    });
    const lit1 = {
      kind: 'light',
      entityId: 'light.demo_living_main',
      name: '客厅主灯',
      roomName: '客厅',
      excludeAllOff: false,
      stateObj: { state: 'on', attributes: { brightness: 200 } }
    };
    const litProtected = {
      kind: 'light',
      entityId: 'light.demo_corridor_night',
      name: '过道夜灯',
      roomName: '过道',
      excludeAllOff: true,
      stateObj: { state: 'on', attributes: { brightness: 30 } }
    };
    quickCtrl.open('lights', {
      items: [lit1, litProtected],
      states: {},
      bindings: {}
    });
    assert.ok(quickCtrl.panelEl.findByAttr('data-testid', 'quick-lights-whitelist-note'));
    quickCtrl.panelEl.findByAttr('data-testid', 'quick-lights-all-off-btn').click();
    assert.deepEqual(turnedOffIds, [], 'First tap on quick all-off must require confirmation');
    quickCtrl.panelEl.findByAttr('data-testid', 'quick-lights-confirm-btn').click();
    assert.deepEqual(turnedOffIds, ['light.demo_living_main']);
  });
});

test('v2 Energy Tab: next-day 00:05 seal watermark (23:55 & 00:02 unsealed, 00:06 sealed), 10-min overlap lossless stitch & optional peak_hours bar', async () => {
  // Natural day 2026-05-15 ends at local 2026-05-16 00:00:00.000
  const dayStart = new Date(2026, 4, 15, 0, 0, 0, 0).getTime();
  const dayEndMs = new Date(2026, 4, 16, 0, 0, 0, 0).getTime();
  assert.equal(SEAL_WATERMARK_DELAY_MS, 5 * 60 * 1000);

  const at2355 = dayEndMs - 5 * 60 * 1000;
  const at0002 = dayEndMs + 2 * 60 * 1000;
  const at0005 = dayEndMs + 5 * 60 * 1000;
  const at0006 = dayEndMs + 6 * 60 * 1000;

  assert.equal(shouldSealDay(dayEndMs, at2355), false, '23:55 must NOT seal current day');
  assert.equal(shouldSealDay(dayEndMs, at0002), false, '00:02 must NOT seal before 00:05 watermark');
  assert.equal(shouldSealDay(dayEndMs, at0005), true, '00:05 exact watermark is eligible to seal');
  assert.equal(shouldSealDay(dayEndMs, at0006), true, '00:06 must seal previous natural day');

  // Verify IndexedDB `energy_days` persistence respects 00:02 vs 00:06
  const idbCache = createFallbackIdbCache('test_energy_seal_db');
  const statId = 'sensor.demo_home_today_kwh';
  const dayKey = '2026-05-15';
  const wsRows = [{ start: dayStart, change: 11.4 }];

  const sealedAt0002 = await persistSealedEnergyDays({
    statId,
    wsRows,
    nowMs: at0002,
    idbCache
  });
  assert.deepEqual(sealedAt0002, []);
  assert.equal(
    await idbCache.get(IDB_STORES.ENERGY_DAYS, buildEnergyDayCacheKey(statId, dayKey)),
    null
  );

  const sealedAt0006 = await persistSealedEnergyDays({
    statId,
    wsRows,
    nowMs: at0006,
    idbCache
  });
  assert.deepEqual(sealedAt0006, [dayKey]);
  const storedRecord = await idbCache.get(
    IDB_STORES.ENERGY_DAYS,
    buildEnergyDayCacheKey(statId, dayKey)
  );
  assert.equal(storedRecord.sealed, true);
  assert.equal(storedRecord.kwh, 11.4);

  // 10-minute overlap window deduplication & lossless stitching
  const t1130 = Date.parse('2026-05-15T11:30:00Z');
  const t1140 = Date.parse('2026-05-15T11:40:00Z');
  const cut1150 = Date.parse('2026-05-15T11:50:00Z'); // 10-min overlap start before 12:00
  const t1152 = Date.parse('2026-05-15T11:52:00Z');
  const t1155 = Date.parse('2026-05-15T11:55:00Z');
  const t1158 = Date.parse('2026-05-15T11:58:00Z');
  const t1205 = Date.parse('2026-05-15T12:05:00Z');

  const baseRows = [
    { start: t1130, change: 1.0 },
    { start: t1140, change: 1.2 },
    { start: t1152, change: 1.5 },
    { start: t1155, change: 1.6 }, // sparse point only in baseRows inside overlap
    { start: t1158, change: 1.7 } // tentative bucket to be updated by incRows
  ];
  const incRows = [
    { start: t1140, change: 999 }, // stray pre-cutMs echo -> MUST NOT overwrite sealed 1.2!
    { start: t1152, change: 1.5 }, // duplicate in 10-min overlap
    { start: t1158, change: 1.9 }, // finalized reading in 10-min overlap
    { start: t1205, change: 2.1 } // new incremental reading
  ];

  const merged = mergeIncrementalWindow(baseRows, incRows, cut1150);
  assert.deepEqual(
    merged.map((r) => [r.start, r.change]),
    [
      [t1130, 1.0],
      [t1140, 1.2],
      [t1152, 1.5],
      [t1155, 1.6],
      [t1158, 1.9],
      [t1205, 2.1]
    ]
  );

  // Peak-valley efficiency bar renders ONLY when `peak_hours` is explicitly configured
  await withMiniDocument(async () => {
    const noPeakContainer = new MiniNode('div');
    renderEnergyTab({
      containerEl: noPeakContainer,
      hass: { __isDemoMock: true },
      bindings: {
        energy: {
          today_kwh_entity: 'sensor.demo_home_today_kwh',
          tariff: { mode: 'flat', flat_rate: 0.55 }
        }
      },
      states: { 'sensor.demo_home_today_kwh': { state: '9.5', attributes: {} } }
    });
    assert.equal(noPeakContainer.findByAttr('data-testid', 'energy-tou-efficiency-bar'), null);

    const withPeakContainer = new MiniNode('div');
    renderEnergyTab({
      containerEl: withPeakContainer,
      hass: { __isDemoMock: true },
      bindings: {
        energy: {
          today_kwh_entity: 'sensor.demo_home_today_kwh',
          tariff: { mode: 'tou', peak_rate: 0.65, valley_rate: 0.35, peak_hours: '08:00-22:00' }
        }
      },
      states: { 'sensor.demo_home_today_kwh': { state: '9.5', attributes: {} } }
    });
    assert.ok(withPeakContainer.findByAttr('data-testid', 'energy-tou-efficiency-bar'));
  });
});

test('v2 Ha3dHomeCard: 3 config modes (floorplan_text / floorplan / model_url), IndexedDB fp_v2_<hash> 0ms hit & error card, pagehide crash guard, lazy Tabs & hass fingerprint skip', async () => {
  // 1. `pagehide` safe OOM crash guard state machine
  const memStore = createMemoryStorage();
  const guard = createCrashGuard(memStore);
  const tBase = 1_720_000_000_000;

  // Normal refreshes with `markCleanExit` (pagehide / document.hidden) NEVER trigger pause
  for (let i = 0; i < 5; i++) {
    assert.equal(guard.enterWebglSession(tBase + i * 1000).paused, false);
    guard.markCleanExit(tBase + i * 1000 + 500);
  }

  // Two consecutive un-cleared crashes within 60s pause automatic 3D startup on next boot
  assert.equal(guard.enterWebglSession(tBase + 10_000).paused, false); // session 1 crashes (no pagehide)
  assert.equal(guard.enterWebglSession(tBase + 20_000).paused, false); // records crash #1, session 2 crashes
  const thirdBoot = guard.enterWebglSession(tBase + 30_000); // records crash #2 -> pauses!
  assert.equal(thirdBoot.paused, true);
  assert.equal(thirdBoot.crashCount, 2);
  guard.reset(tBase + 31_000);
  assert.equal(guard.enterWebglSession(tBase + 32_000).paused, false);

  // 2. Ha3dHomeCard dual-mode, cache hit, bad config isolation, lazy Tabs & fingerprint filter
  await withMiniDocument(async () => {
    const idbCache = createFallbackIdbCache('test_v2_card_db');
    let compileCalls = 0;
    let viewerMountCalls = 0;
    let lastViewerArgs = null;

    const fakeGlbBytes = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x00, 0x00, 12, 0, 0, 0]);

    class TestableCard extends Ha3dHomeCard {
      constructor() {
        super();
        this.isConnected = true;
        this.style = { setProperty() {} };
        this._idbCache = idbCache;
        this._crashGuard = createCrashGuard(createMemoryStorage());
        this._coreLoader = async () => ({
          compileRawToGlb: async (raw) => {
            compileCalls++;
            if (typeof raw === 'string' && raw.includes('BROKEN_SYNTAX')) {
              return {
                ok: false,
                errors: ['第 2 行房间缺少尺寸宽高'],
                fixPrompt: '你生成的户型有 1 处错误，请只输出修正后的完整户型代码块：\n1. 第 2 行房间缺少尺寸宽高'
              };
            }
            return {
              ok: true,
              glbBytes: fakeGlbBytes,
              metadata: { rooms: [{ id: 'living', name: '客厅', type: 'living' }], lights: [] }
            };
          }
        });
        this._viewerFactory = async (opts) => {
          viewerMountCalls++;
          lastViewerArgs = opts;
          return {
            metadata: opts.sidecarMetadata || { rooms: [{ id: 'living', name: '客厅', type: 'living' }], lights: [] },
            setThemeVisuals() {},
            updateStates() {},
            setBindings() {},
            setActive() {},
            getCameraMode: () => 'top',
            getWallMode: () => 'smart',
            debug: () => ({ sun: { phaseLabel: '午后暖阳' } }),
            destroy() {}
          };
        };
      }
      setAttribute() {}
      attachShadow() {
        this._mockShadow = new MiniNode('shadow-root');
        return this._mockShadow;
      }
    }

    const card = new TestableCard();

    // A) Broken / empty configs never throw uncaught exceptions
    for (const bad of [null, undefined, [], 'bad', {}, { floorplan: ['not-an-object'] }]) {
      assert.doesNotThrow(() => card.setConfig(bad));
    }
    assert.ok(card._mockShadow.findByAttr('data-testid', 'inline-error-card'));

    // B) Bad `floorplan_text` isolates parse error inside 3D stage and renders "复制 3 行豆包修复提示词" button
    card.setConfig({
      title: '坏文本隔离测试',
      floorplan_text: 'BROKEN_SYNTAX ???'
    });
    await new Promise((r) => setTimeout(r, 15));
    const errCard = card._mockShadow.findByAttr('data-testid', 'inline-error-card');
    assert.ok(errCard && !errCard.hidden);
    const copyFixBtn = card._mockShadow.findByAttr('data-testid', 'copy-doubao-fix-btn');
    assert.ok(copyFixBtn);
    assert.equal(copyFixBtn.textContent, '复制 3 行豆包修复提示词');

    // C) Valid `floorplan_text` compiles once, caches `fp_v2_<fnv1aHex>` in IDB, and 2nd card hits cache in 0ms!
    const compactText = 'room living 客厅 0 0 4.2 5.0\nlight living ceiling 客厅主灯';
    const expectedKey = `fp_v2_${fnv1aHex(compactText)}`;
    assert.equal(resolveModelSource({ floorplan_text: compactText }).cacheKey, expectedKey);

    compileCalls = 0;
    card.setConfig({
      title: '内联文本直出模式',
      floorplan_text: compactText,
      bindings: {
        lights: { l1: 'light.demo_living_main' },
        energy: { today_kwh_entity: 'sensor.demo_home_today_kwh' }
      }
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(compileCalls, 1);
    assert.equal(viewerMountCalls, 1);
    assert.equal(lastViewerArgs.cacheKey, expectedKey);
    assert.ok(lastViewerArgs.modelBytes instanceof Uint8Array);

    // Remounting another card with identical `floorplan_text` hits IndexedDB `models` -> 0 extra compileCalls!
    const card2 = new TestableCard();
    card2.setConfig({ title: '缓存秒开测试', floorplan_text: compactText });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(compileCalls, 1, 'Cached fp_v2_<hash> must hit IndexedDB in 0ms without recompiling');

    // D) Structured `floorplan: { ... }` mode compiles, caches new hash, and prunes old `fp_v2_*` hash
    const structuredPlan = {
      meta: { title: '结构化内联户型' },
      rooms: [{ id: 'living', name: '客厅', type: 'living', rect: [0, 0, 4.5, 5.2] }]
    };
    const objKey = `fp_v2_${fnv1aHex(JSON.stringify(structuredPlan))}`;
    card.setConfig({
      title: '结构化对象模式',
      floorplan: structuredPlan,
      bindings: {
        lights: { l1: 'light.demo_living_main' },
        energy: { today_kwh_entity: 'sensor.demo_home_today_kwh' }
      }
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(compileCalls, 2);
    assert.ok(await idbCache.get(IDB_STORES.MODELS, objKey));
    assert.equal(
      await idbCache.get(IDB_STORES.MODELS, expectedKey),
      null,
      'Old fp_v2_* model entry must be pruned after new floorplan compiles'
    );

    // E) Classic `model_url` mode remains 100% backwards-compatible
    card.setConfig({
      title: '兼容外部 GLB 模式',
      model_url: '/local/demo_home.glb',
      bindings: {
        lights: { l1: 'light.demo_living_main' },
        energy: { today_kwh_entity: 'sensor.demo_home_today_kwh' }
      }
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(lastViewerArgs.modelUrl, '/local/demo_home.glb');

    // F) Lazy Tab DOM: Devices & Energy tabs have 0 DOM children before user clicks them!
    const baseHass = {
      connected: true,
      themes: { darkMode: false },
      states: {
        'light.demo_living_main': {
          state: 'on',
          last_updated: '2026-05-15T10:00:00Z',
          attributes: { friendly_name: '客厅主灯', brightness: 200 }
        },
        'sensor.demo_home_today_kwh': {
          state: '8.4',
          last_updated: '2026-05-15T10:00:00Z',
          attributes: {}
        },
        'sensor.demo_unrelated_uptime': {
          state: '100',
          last_updated: '2026-05-15T10:00:00Z',
          attributes: {}
        }
      }
    };
    card.hass = baseHass;

    assert.equal(card._devicesDomBuilt, false);
    assert.equal(card._energyDomBuilt, false);
    assert.equal(card._tabDevicesEl.children.length, 0, 'Devices Tab DOM must be lazy on overview');
    assert.equal(card._tabEnergyEl.children.length, 0, 'Energy Tab DOM must be lazy on overview');

    // G) `set hass` fingerprint filtering: unrelated entity updates or identical states skip re-render!
    const renderCountBefore = card._renderPassCount;
    const fp1 = computeRelevantHassFingerprint({
      hass: baseHass,
      bindings: card._config.bindings
    });
    const unrelatedUpdateHass = {
      ...baseHass,
      states: {
        ...baseHass.states,
        'sensor.demo_unrelated_uptime': {
          state: '101',
          last_updated: '2026-05-15T10:00:05Z',
          attributes: {}
        }
      }
    };
    const fp2 = computeRelevantHassFingerprint({
      hass: unrelatedUpdateHass,
      bindings: card._config.bindings
    });
    assert.equal(fp1, fp2);

    card.hass = unrelatedUpdateHass;
    assert.equal(
      card._renderPassCount,
      renderCountBefore,
      'Unrelated HA entity push must skip _renderAllUi completely'
    );

    // Updating a bound entity DOES change fingerprint and re-renders
    card.hass = {
      ...baseHass,
      states: {
        ...baseHass.states,
        'light.demo_living_main': {
          state: 'off',
          last_updated: '2026-05-15T10:01:00Z',
          attributes: { friendly_name: '客厅主灯' }
        }
      }
    };
    assert.equal(card._renderPassCount, renderCountBefore + 1);

    // Clicking Devices & Energy tabs builds their DOM lazily on demand
    card.setActiveTab('devices');
    assert.equal(card._devicesDomBuilt, true);
    assert.ok(card._tabDevicesEl.children.length > 0);

    card.setActiveTab('energy');
    assert.equal(card._energyDomBuilt, true);
    assert.ok(card._tabEnergyEl.children.length > 0);
  });
});

test('v2 Snapshot & HUD & Header Pills: <100ms snapshot cover, onContextLost fallback, dynamic pills & HUD mini bar, and 3x2 AC group sync', async () => {
  await withMiniDocument(async () => {
    const idbCache = createFallbackIdbCache('test_v2_hud_snap_db');
    const planText = 'room living 客厅 0 0 4.6 5.0\nroom master 主卧 4.6 0 3.6 4.2';
    const cacheKey = `fp_v2_${fnv1aHex(planText)}`;

    // Pre-seed day static snapshot + compiled GLB into IDB
    const sampleSnap = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
    await idbCache.set(IDB_STORES.SNAPSHOTS, `snap_v2_${cacheKey}_day`, sampleSnap);
    await idbCache.set(
      IDB_STORES.MODELS,
      cacheKey,
      new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0]).buffer
    );

    let capturedViewerCallbacks = null;
    const serviceCalls = [];

    class HudCard extends Ha3dHomeCard {
      constructor() {
        super();
        this.isConnected = true;
        this.style = { setProperty() {} };
        this._idbCache = idbCache;
        this._crashGuard = createCrashGuard(createMemoryStorage());
        this._viewerFactory = async (opts) => {
          capturedViewerCallbacks = opts;
          return {
            metadata: {
              rooms: [
                { id: 'living', name: '客厅', type: 'living' },
                { id: 'master', name: '主卧', type: 'bedroom' }
              ],
              lights: [{ id: 'l_living', roomId: 'living', name: '客厅主灯' }],
              curtains: [
                { id: 'c_living', roomId: 'living', name: '客厅纱帘' },
                { id: 'c_master', roomId: 'master', name: '主卧布帘' }
              ]
            },
            setThemeVisuals() {},
            updateStates() {},
            setBindings() {},
            setActive() {},
            getCameraMode: () => 'top',
            getWallMode: () => 'smart',
            debug: () => ({ sun: { phaseLabel: '柔和自然光' } }),
            destroy() {}
          };
        };
      }
      setAttribute() {}
      attachShadow() {
        this._mockShadow = new MiniNode('shadow-root');
        return this._mockShadow;
      }
    }

    const card = new HudCard();
    card.setConfig({
      title: '旗舰 HUD 与快照测试',
      floorplan_text: planText,
      weather_entity: 'weather.demo_home',
      bindings: {
        lights: { l_living: 'light.demo_living_main' },
        climates: {
          living: 'climate.demo_living_ac',
          master: 'climate.demo_master_ac'
        },
        curtains: {
          c_living: 'cover.demo_living_curtain',
          c_master: 'cover.demo_master_curtain'
        }
      }
    });
    await new Promise((r) => setTimeout(r, 20));

    // Snapshot overlay is immediately visible before first WebGL frame
    const snapImg = card._mockShadow.findByAttr('data-testid', 'stage-snapshot-overlay');
    assert.ok(snapImg);
    assert.equal(snapImg.hidden, false);
    assert.equal(snapImg.getAttribute('src'), sampleSnap);

    // Push hass with 2 climates, 2 curtains, 1 light, weather & 1 low-battery sensor
    card.hass = {
      connected: true,
      themes: { darkMode: false },
      states: {
        'light.demo_living_main': {
          state: 'on',
          attributes: {
            friendly_name: '客厅主灯',
            brightness: 200,
            supported_color_modes: ['color_temp']
          }
        },
        'climate.demo_living_ac': {
          state: 'cool',
          attributes: {
            friendly_name: '客厅空调',
            hvac_modes: ['off', 'cool', 'heat'],
            temperature: 25,
            current_temperature: 24.5
          }
        },
        'climate.demo_master_ac': {
          state: 'off',
          attributes: {
            friendly_name: '主卧空调',
            hvac_modes: ['off', 'cool', 'heat'],
            temperature: 26,
            current_temperature: 25.2
          }
        },
        'cover.demo_living_curtain': {
          state: 'open',
          attributes: { friendly_name: '客厅纱帘', current_position: 80, supported_features: 15 }
        },
        'cover.demo_master_curtain': {
          state: 'closed',
          attributes: { friendly_name: '主卧布帘', current_position: 0, supported_features: 15 }
        },
        'weather.demo_home': {
          state: 'sunny',
          attributes: { temperature: 22.4, humidity: 50 }
        },
        'sensor.demo_door_bat': {
          state: '11',
          attributes: { device_class: 'battery', friendly_name: '门锁电池' }
        }
      },
      callService: async (domain, service, data) => {
        serviceCalls.push({ domain, service, data });
      }
    };

    // First WebGL frame triggers smooth snapshot fade-out; onContextLost brings static snapshot back!
    capturedViewerCallbacks.onFrame({ canvas: null, projectedRooms: [] });
    assert.equal(snapImg.classList.contains('is-faded'), true);

    capturedViewerCallbacks.onContextLost();
    assert.equal(snapImg.hidden, false);
    assert.equal(snapImg.classList.contains('is-faded'), false);

    // Verify dynamic header pills (lights, climate, curtain, weather, health all present; unconfigured env absent!)
    assert.ok(card._mockShadow.findByAttr('data-testid', 'pill-lights'));
    assert.ok(card._mockShadow.findByAttr('data-testid', 'pill-climate'));
    assert.ok(card._mockShadow.findByAttr('data-testid', 'pill-curtain'));
    assert.ok(card._mockShadow.findByAttr('data-testid', 'pill-weather'));
    assert.ok(card._mockShadow.findByAttr('data-testid', 'pill-health'));
    assert.equal(card._mockShadow.findByAttr('data-testid', 'pill-env'), null);

    // Clicking header health pill opens health inspection quick drawer
    card._mockShadow.findByAttr('data-testid', 'pill-health').click();
    const quickDrawer = card._mockShadow.findByAttr('data-testid', 'quick-pill-drawer');
    assert.equal(quickDrawer.hidden, false);
    assert.ok(quickDrawer.findByAttr('data-testid', 'quick-health-battery-list'));
    card._mockShadow.findByAttr('data-testid', 'quick-drawer-close-btn').click();
    assert.equal(quickDrawer.hidden, true);

    // Viewport HUD top-right layer filter -> clicking 'climate' expands bottom-edge single-hand mini bar!
    const layerHud = card._mockShadow.findByAttr('data-testid', 'viewport-layer-hud');
    assert.equal(layerHud.hidden, false);
    const acLayerBtn = layerHud.findByAttr('data-hud-layer', 'climate');
    assert.ok(acLayerBtn);
    acLayerBtn.click();

    const miniBar = card._mockShadow.findByAttr('data-testid', 'viewport-mini-bar');
    assert.equal(miniBar.hidden, false);

    // Tap '详情 ›' on mini bar -> opens full device drawer with 3x2 AC presets & group sync toggle!
    const openDetailBtn = miniBar.findByAttr('data-action', 'hud-open-detail');
    assert.ok(openDetailBtn);
    openDetailBtn.click();

    const detailDrawer = card._mockShadow.findByAttr('data-testid', 'slide-detail-drawer');
    assert.equal(detailDrawer.hidden, false);
    assert.ok(detailDrawer.findByAttr('data-testid', 'climate-quick-grid'));
    const syncToggle = detailDrawer.findByAttr('data-testid', 'climate-sync-group-toggle');
    assert.ok(syncToggle, 'Multi-AC home must expose group sync toggle inside AC detail drawer');
  });
});

