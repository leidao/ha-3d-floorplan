import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDeviceDrawerController,
  parseRealHaHistorySeries,
  isRealHaHistoryMode,
  filterPragmaticScenes
} from '../../src/card/device-drawer.js';
import { Ha3dHomeCard } from '../../src/card/ha-3d-home-card.js';
import {
  parsePeakHoursRatio,
  normalizeDailyHistory,
  estimateCost,
  renderEnergyTab
} from '../../src/card/tab-energy.js';
import { loadFavoriteEntities, saveFavoriteEntities } from '../../src/card/dom.js';
import { createMicroTexture, getSharedMicroPixels } from '../../src/engine/index.js';

/**
 * Minimal XSS-safe DOM shim for exercising `createDeviceDrawerController` and `renderEnergyTab`
 * in pure Node.js unit tests without any external npm dependency.
 */
class MiniNode {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.className = '';
    this._text = '';
    this.hidden = false;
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
    for (const fn of this.listeners.get('click') || []) {
      fn({ target: this, currentTarget: this });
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
    createElement: (tag) => new MiniNode(tag),
    createElementNS: (_ns, tag) => new MiniNode(tag)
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

test('Drawer History P1-1: Real HA mode auto-fetches on entering History tab, extracts climate current_temperature (never 100°C), and recomputes real binarySegments', async () => {
  await withMiniDocument(async () => {
    const fixedNow = Date.parse('2026-05-15T12:00:00Z');
    const apiCalls = [];

    const hass = {
      callApi: async (method, path) => {
        apiCalls.push({ method, path });
        return [
          [
            {
              state: 'off',
              last_changed: '2026-05-15T00:00:00Z',
              attributes: { current_temperature: 26.2, temperature: 25.0 }
            },
            {
              state: 'cool',
              last_changed: '2026-05-15T04:00:00Z',
              attributes: { current_temperature: 25.1, temperature: 25.0 }
            },
            {
              state: 'cool',
              last_changed: '2026-05-15T08:00:00Z',
              attributes: { current_temperature: 24.5, temperature: 25.0 }
            }
          ]
        ];
      }
    };

    assert.equal(isRealHaHistoryMode(hass), true);
    assert.equal(isRealHaHistoryMode({ __isDemoMock: true, callApi: async () => [] }), false);
    assert.equal(isRealHaHistoryMode({ states: {} }), false);

    const climateItem = {
      entityId: 'climate.demo_living_ac',
      activeEntityId: 'climate.demo_living_ac',
      name: '客餐厅中央空调',
      roomName: '客餐厅',
      kind: 'climate',
      isOffline: false,
      usingFallback: false,
      stateObj: {
        state: 'cool',
        attributes: { current_temperature: 24.5, temperature: 25.0 }
      }
    };

    const switchItem = {
      entityId: 'switch.demo_balcony_light',
      activeEntityId: 'switch.demo_balcony_light',
      name: '南阳台开关',
      roomName: '南阳台',
      kind: 'switch',
      isOffline: false,
      usingFallback: false,
      stateObj: { state: 'on', attributes: {} }
    };

    const hostShellEl = new MiniNode('div');
    const drawer = createDeviceDrawerController({
      hostShellEl,
      renderDeviceControlBody: () => new MiniNode('div'),
      getHass: () => hass,
      getNowMs: () => fixedNow
    });

    // Open on 'control' first -> 0 API calls yet
    drawer.openDevice(climateItem, [climateItem, switchItem], 'control');
    assert.equal(apiCalls.length, 0);

    // Click '历史' sub-tab -> callApi MUST fire immediately (1 time) without clicking 6h/24h/72h!
    const historyTabBtn = drawer.panelEl.findByAttr('data-drawer-tab', 'history');
    assert.ok(historyTabBtn);
    historyTabBtn.click();
    assert.equal(apiCalls.length, 1);
    assert.ok(apiCalls[0].path.includes('filter_entity_id=climate.demo_living_ac'));
    assert.ok(drawer.panelEl.findByAttr('data-testid', 'drawer-history-loading'));

    // Flush microtasks for async callApi completion
    await new Promise((r) => setTimeout(r, 10));

    // Verify real temperature readout (24.5°C, NOT 100°C!) and NO demo badge in Real HA mode
    const curReadout = drawer.panelEl.findByAttr('data-testid', 'drawer-history-current');
    assert.ok(curReadout);
    assert.equal(curReadout.textContent, '24.5°C');
    assert.equal(drawer.panelEl.findByAttr('data-testid', 'drawer-history-demo-badge'), null);
    assert.ok(drawer.panelEl.findByAttr('data-testid', 'drawer-history-svg'));

    // Verify binarySegments were recomputed from the 3 real HA state entries (NOT 24 synthetic segments!)
    const timeline = drawer.panelEl.findByAttr('data-testid', 'drawer-history-timeline');
    assert.ok(timeline);
    assert.ok(
      timeline.children.length <= 4,
      `Expected real binarySegments count <= 4, got ${timeline.children.length}`
    );
    const onSegs = timeline.children.filter((seg) => seg.classList.contains('on'));
    const offSegs = timeline.children.filter((seg) => !seg.classList.contains('on'));
    assert.ok(onSegs.length >= 1 && offSegs.length >= 1);

  // Also verify climate never mixes current_temperature with target temperature, and extends tail to now (winEnd)
    const mixedClimateParsed = parseRealHaHistorySeries(
      climateItem,
      [
        [
          {
            state: 'cool',
            last_changed: '2026-05-15T06:00:00Z',
            attributes: { current_temperature: 25.4, temperature: 18.0 }
          },
          {
            state: 'cool',
            last_changed: '2026-05-15T07:30:00Z',
            // Row missing current_temperature must NOT mix target setpoint 18.0 onto the room-temp curve!
            attributes: { temperature: 18.0 }
          },
          {
            state: 'cool',
            last_changed: '2026-05-15T08:00:00Z',
            attributes: { current_temperature: 24.6, temperature: 18.0 }
          }
        ]
      ],
      12,
      fixedNow
    );
    assert.equal(mixedClimateParsed.metricLabel, '实测室温历史');
    assert.deepEqual(
      mixedClimateParsed.points.map((p) => p.value),
      [25.4, 24.6, 24.6],
      'Curve must exclude setpoint-only row (18.0°C) and extend last reading (08:00) horizontally to now (12:00)'
    );
    assert.equal(mixedClimateParsed.points[mixedClimateParsed.points.length - 1].tMs, fixedNow);

    // When NO row has current_temperature, fall back uniformly to target temperature with clear label
    const targetOnlyClimate = parseRealHaHistorySeries(
      climateItem,
      [
        [
          { state: 'cool', last_changed: '2026-05-15T07:00:00Z', attributes: { temperature: 26.0 } },
          { state: 'cool', last_changed: '2026-05-15T09:00:00Z', attributes: { temperature: 25.0 } }
        ]
      ],
      12,
      fixedNow
    );
    assert.equal(targetOnlyClimate.metricLabel, '目标设定温度历史');
    assert.equal(targetOnlyClimate.interpolation, 'step');
    assert.deepEqual(targetOnlyClimate.points.map((p) => p.value), [26.0, 25.0, 25.0]);
    assert.equal(targetOnlyClimate.points[targetOnlyClimate.points.length - 1].tMs, fixedNow);

    // Verify dimmable light turned on at 08:00 and still lit at 12:00 uses step-hold and extends to fixedNow
    const lightHeldParsed = parseRealHaHistorySeries(
      { entityId: 'light.demo_living_main', kind: 'light' },
      [
        [
          { state: 'off', last_changed: '2026-05-15T06:00:00Z', attributes: {} },
          { state: 'on', last_changed: '2026-05-15T08:00:00Z', attributes: { brightness: 204 } }
        ]
      ],
      12,
      fixedNow
    );
    assert.equal(lightHeldParsed.interpolation, 'step');
    assert.equal(lightHeldParsed.points[lightHeldParsed.points.length - 1].tMs, fixedNow);
    assert.equal(lightHeldParsed.points[lightHeldParsed.points.length - 1].value, 80);

    // Also verify pure binary switch without numeric attributes renders clean binary timeline ONLY (no 100% fake SVG line)
    const switchParsed = parseRealHaHistorySeries(
      switchItem,
      [
        [
          { state: 'off', last_changed: '2026-05-15T06:00:00Z', attributes: {} },
          { state: 'on', last_changed: '2026-05-15T09:00:00Z', attributes: {} }
        ]
      ],
      6,
      fixedNow
    );
    assert.ok(switchParsed);
    assert.equal(switchParsed.hasContinuousLine, false);
    assert.equal(switchParsed.points.length, 0);
    assert.equal(switchParsed.currentDisplay, '已开启');
    assert.equal(switchParsed.binarySegments.length, 2);
    assert.equal(switchParsed.binarySegments[0].isOn, false);
    assert.equal(switchParsed.binarySegments[1].isOn, true);
  });
});

test('Drawer History P1-2 & P1-3: Slow callApi race discards stale responses; failed/empty real HA shows honest empty message while Demo mode shows sample badge', async () => {
  await withMiniDocument(async () => {
    const fixedNow = Date.parse('2026-05-15T12:00:00Z');
    const pendingResolvers = [];

    let currentHass = {
      callApi: (_method, path) =>
        new Promise((resolve, reject) => {
          pendingResolvers.push({ path, resolve, reject });
        })
    };

    const acItem = {
      entityId: 'climate.demo_master_ac',
      activeEntityId: 'climate.demo_master_ac',
      name: '主卧空调',
      roomName: '主卧',
      kind: 'climate',
      stateObj: { state: 'cool', attributes: { current_temperature: 24.0 } }
    };

    const drawer = createDeviceDrawerController({
      hostShellEl: new MiniNode('div'),
      renderDeviceControlBody: () => new MiniNode('div'),
      getHass: () => currentHass,
      getNowMs: () => fixedNow
    });

    // Open directly on 'history' (24h) -> triggers request #1 immediately
    drawer.openDevice(acItem, [acItem], 'history');
    assert.equal(pendingResolvers.length, 1);

    // Immediately switch to 6h before 24h finishes -> triggers request #2
    const btn6h = drawer.panelEl.findByAttr('data-history-hours', '6');
    assert.ok(btn6h);
    btn6h.click();
    assert.equal(pendingResolvers.length, 2);

    // Resolve newer 6h request (#2) FIRST with 23.4°C
    pendingResolvers[1].resolve([
      [
        { state: 'cool', last_changed: '2026-05-15T07:00:00Z', attributes: { current_temperature: 24.2 } },
        { state: 'cool', last_changed: '2026-05-15T11:00:00Z', attributes: { current_temperature: 23.4 } }
      ]
    ]);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(
      drawer.panelEl.findByAttr('data-testid', 'drawer-history-current')?.textContent,
      '23.4°C'
    );

    // Now resolve stale 24h request (#1) LATE with 27.9°C -> MUST be discarded!
    pendingResolvers[0].resolve([
      [
        { state: 'cool', last_changed: '2026-05-14T18:00:00Z', attributes: { current_temperature: 28.5 } },
        { state: 'cool', last_changed: '2026-05-15T10:00:00Z', attributes: { current_temperature: 27.9 } }
      ]
    ]);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(
      drawer.panelEl.findByAttr('data-testid', 'drawer-history-current')?.textContent,
      '23.4°C',
      'Stale out-of-order callApi response must NOT overwrite newer 6h view'
    );

    // Test API failure on 72h -> MUST show honest empty message and ZERO synthetic SVG curve!
    const btn72h = drawer.panelEl.findByAttr('data-history-hours', '72');
    btn72h.click();
    assert.equal(pendingResolvers.length, 3);
    pendingResolvers[2].reject(new Error('HA Recorder offline'));
    await new Promise((r) => setTimeout(r, 10));

    const emptyNode = drawer.panelEl.findByAttr('data-testid', 'drawer-history-empty');
    assert.ok(emptyNode, 'Real HA API failure must show honest empty state card');
    assert.ok(emptyNode.textContent.includes('暂无历史记录'));
    assert.equal(
      drawer.panelEl.findByAttr('data-testid', 'drawer-history-svg'),
      null,
      'Real HA API failure must NEVER silently render synthetic fake curve'
    );

    // Switch to Demo / Mock mode (no callApi) -> renders deterministic sample curve WITH explicit `演示示例数据` badge!
    currentHass = { __isDemoMock: true, states: {} };
    drawer.openDevice(acItem, [acItem], 'history');
    const demoBadge = drawer.panelEl.findByAttr('data-testid', 'drawer-history-demo-badge');
    assert.ok(demoBadge);
    assert.equal(demoBadge.textContent, '演示示例数据');
    assert.ok(drawer.panelEl.findByAttr('data-testid', 'drawer-history-svg'));
  });
});

test('Defensive Polish: per-viewer DataTexture wrapping shared Uint8Array, Energy Tab normalization & peak_hours ratio, and localStorage SecurityError safety', async () => {
  // 1. Micro-texture: distinct DataTexture instances sharing cached Uint8Array (zero cross-renderer dispose listener retention)
  const pixelsSingleton = getSharedMicroPixels();
  const texA = createMicroTexture();
  const texB = createMicroTexture();
  assert.notEqual(texA, texB, 'Each createMicroTexture() call must return an independent DataTexture wrapper');
  assert.equal(texA.image.data, pixelsSingleton);
  assert.equal(texB.image.data, pixelsSingleton);

  let disposedCountA = 0;
  texA.addEventListener('dispose', () => {
    disposedCountA++;
  });
  texA.dispose();
  assert.equal(disposedCountA, 1);
  assert.equal(
    texB._listeners?.dispose?.length || 0,
    0,
    'Disposing or attaching renderer listeners on texA must never pollute texB'
  );
  texB.dispose();

  // 2. Energy Tab: 1440-minute bitmap overlap immunity, negative tariff clamping, malformed daily_history filtering & Real-HA vs Demo boundary
  assert.ok(Math.abs(parsePeakHoursRatio('08:00-21:00') - 13 / 24) < 1e-6);
  assert.ok(Math.abs(parsePeakHoursRatio('22:00-06:00') - 8 / 24) < 1e-6);
  assert.ok(Math.abs(parsePeakHoursRatio('08:00-12:00, 17:00-21:00') - 8 / 24) < 1e-6);
  // Overlapping intervals (08:00-14:00 and 12:00-21:00 overlap by 2h) MUST yield 13/24, never 15/24!
  assert.ok(
    Math.abs(parsePeakHoursRatio('08:00-14:00, 12:00-21:00') - 13 / 24) < 1e-6,
    'Overlapping peak_hours intervals must be deduplicated via 1440-minute bitmap'
  );

  // Verify estimateCost uses peak_hours ratio (13/24 for 08:00-21:00, NOT hardcoded 0.64) and clamps negative rates >= 0
  const touCost = estimateCost(24, {
    mode: 'tou',
    peak_rate: 1.0,
    valley_rate: 0.0,
    peak_hours: '08:00-21:00'
  });
  assert.ok(
    Math.abs(touCost.cost - 13.0) < 1e-6,
    `Expected 24 kWh @ 08:00-21:00 (13/24 peak=1, valley=0) to cost 13.0, got ${touCost.cost}`
  );
  assert.equal(estimateCost(15, { mode: 'flat', flat_rate: -0.9 }).cost, 0);
  assert.equal(estimateCost(15, { mode: 'tou', peak_rate: -2, valley_rate: -1 }).cost, 0);

  const normalized = normalizeDailyHistory([
    8.5,
    '9.4',
    { day: '5/13', kwh: 11.2 },
    null,
    undefined,
    'not-a-number',
    {},
    [],
    { day: 'bad', kwh: NaN },
    -4.5
  ]);
  assert.ok(Array.isArray(normalized));
  assert.equal(normalized.length, 4);
  assert.deepEqual(
    normalized.map((d) => d.kwh),
    [8.5, 9.4, 11.2, 0]
  );
  assert.equal(normalized[2].label, '5/13');

  await withMiniDocument(async () => {
    const containerEl = new MiniNode('div');
    // Malformed daily_history items must render cleanly without throwing TypeError
    renderEnergyTab({
      containerEl,
      bindings: {
        energy: {
          today_kwh_entity: 'sensor.demo_today_kwh',
          tariff: { mode: 'tou', peak_rate: -0.5, valley_rate: 0.3, peak_hours: '09:00-21:00' }
        }
      },
      states: {
        'sensor.demo_today_kwh': {
          state: '10.5',
          attributes: { daily_history: [null, 'bad', 7.2, { day: '昨日', kwh: '8.8' }, { foo: 1 }] }
        }
      }
    });
    assert.ok(containerEl.findByAttr('data-testid', 'energy-14d-svg'));
    assert.equal(containerEl.findByAttr('data-testid', 'energy-14d-demo-badge'), null);

    // Real HA mode WITHOUT month_kwh_entity and WITHOUT daily_history:
    // MUST display `—` (`未配置月电量传感器`) instead of `today * 24.5`, and MUST show honest Recorder empty state instead of 14 fake bars!
    const realHaContainer = new MiniNode('div');
    renderEnergyTab({
      containerEl: realHaContainer,
      hass: { __isDemoMock: false },
      bindings: {
        energy: {
          today_kwh_entity: 'sensor.demo_today_kwh'
        }
      },
      states: {
        'sensor.demo_today_kwh': { state: '8.2', attributes: {} }
      }
    });
    const monthCardReal = realHaContainer.findByAttr('data-testid', 'energy-kpi-month');
    assert.ok(monthCardReal.textContent.includes('—'));
    assert.ok(monthCardReal.textContent.includes('未配置月电量传感器'));
    assert.ok(!monthCardReal.textContent.includes('200.9'));
    assert.ok(realHaContainer.findByAttr('data-testid', 'energy-14d-empty'));
    assert.equal(realHaContainer.findByAttr('data-testid', 'energy-14d-svg'), null);

    // Demo Mock mode (`hass.__isDemoMock === true`) renders showcase 14-day bars WITH `演示示例数据` badge
    const demoContainer = new MiniNode('div');
    renderEnergyTab({
      containerEl: demoContainer,
      hass: { __isDemoMock: true },
      bindings: {
        energy: {
          today_kwh_entity: 'sensor.demo_today_kwh',
          month_kwh_entity: 'sensor.demo_month_kwh',
          tariff: {
            currency: '¥',
            mode: 'tou',
            peak_rate: 0.62,
            valley_rate: 0.36,
            peak_hours: '08:00-21:00'
          }
        }
      },
      states: {
        'sensor.demo_today_kwh': { state: '12.6', attributes: {} },
        'sensor.demo_month_kwh': { state: '294.8', attributes: {} }
      }
    });
    assert.ok(demoContainer.findByAttr('data-testid', 'energy-14d-svg'));
    assert.equal(
      demoContainer.findByAttr('data-testid', 'energy-14d-demo-badge')?.textContent,
      '演示示例数据'
    );

    // Zero-cent discrepancy check: top '今日累计用电' KPI card and 14d chart header '今日' readout MUST match identically!
    const topTodayText = demoContainer.findByAttr('data-testid', 'energy-kpi-today')?.textContent || '';
    const chartDayText = demoContainer.findByAttr('data-testid', 'energy-day-readout')?.textContent || '';
    const topYenMatch = topTodayText.match(/¥(\d+\.\d{2})/);
    const chartYenMatch = chartDayText.match(/¥(\d+\.\d{2})/);
    assert.ok(topYenMatch && chartYenMatch, `Expected ¥ amounts in "${topTodayText}" and "${chartDayText}"`);
    assert.equal(
      topYenMatch[1],
      chartYenMatch[1],
      `Top today electricity cost (¥${topYenMatch[1]}) must strictly equal 14-day chart today readout (¥${chartYenMatch[1]})`
    );
    assert.equal(topYenMatch[1], '6.31');

    // X-axis tick spacing check: adjacent visible date tick bar indices MUST maintain minimum spacing >= 2 (never 5/2 + 5/3 side by side)
    const demoTickNodes = demoContainer.findAll(
      (n) => n.getAttribute('data-testid') === 'energy-x-tick'
    );
    const tickIndices = demoTickNodes.map((n) => Number.parseInt(n.getAttribute('data-tick-index'), 10));
    assert.deepEqual(tickIndices, [1, 3, 5, 7, 9, 11, 13]);
    for (let i = 1; i < tickIndices.length; i++) {
      assert.ok(
        tickIndices[i] - tickIndices[i - 1] >= 2,
        `Adjacent X-axis tick bar indices (${tickIndices[i - 1]}, ${tickIndices[i]}) must be >= 2 apart`
      );
    }

    // Real HA mode WITH Recorder `hass.callWS` (`recorder/statistics_during_period`) renders real 14d bars without demo badge
    const wsContainer = new MiniNode('div');
    let wsCalls = 0;
    renderEnergyTab({
      containerEl: wsContainer,
      hass: {
        __isDemoMock: false,
        callWS: async (msg) => {
          wsCalls++;
          assert.equal(msg.type, 'recorder/statistics_during_period');
          return {
            'sensor.demo_today_kwh': [
              { start: '2026-05-13T00:00:00Z', change: 9.4 },
              { start: '2026-05-14T00:00:00Z', change: 11.1 },
              { start: '2026-05-15T00:00:00Z', change: 8.6 }
            ]
          };
        }
      },
      bindings: { energy: { today_kwh_entity: 'sensor.demo_today_kwh' } },
      states: { 'sensor.demo_today_kwh': { state: '8.6', attributes: {} } }
    });
    assert.equal(wsCalls, 1);
    assert.ok(wsContainer.findByAttr('data-testid', 'energy-14d-loading'));
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(wsContainer.findByAttr('data-testid', 'energy-14d-svg'));
    assert.equal(wsContainer.findByAttr('data-testid', 'energy-14d-demo-badge'), null);

    // Hostile getter throwing inside states must be caught by outer try/catch without crashing card
    const hostileStates = {};
    Object.defineProperty(hostileStates, 'sensor.demo_today_kwh', {
      get() {
        throw new Error('Corrupted external entity proxy');
      }
    });
    assert.doesNotThrow(() => {
      renderEnergyTab({
        containerEl,
        bindings: { energy: { today_kwh_entity: 'sensor.demo_today_kwh' } },
        states: hostileStates
      });
    });
    assert.ok(containerEl.findByAttr('data-testid', 'energy-tab-error-fallback'));
  });

  // 3. dom.js: localStorage getter throwing SecurityError (disabled third-party cookies/storage)
  const origDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Access is denied for this document', 'SecurityError');
      }
    });
    assert.doesNotThrow(() => {
      const favs = loadFavoriteEntities();
      assert.equal(favs.size, 0);
      saveFavoriteEntities(new Set(['light.demo_living_main']));
    });
  } finally {
    if (origDesc) {
      Object.defineProperty(globalThis, 'localStorage', origDesc);
    } else {
      delete globalThis.localStorage;
    }
  }
});

test('Pragmatic Scenes Adaptive Subtraction: Minimal 68㎡ 2-light 0-climate preset hides 空调全关, 0-light hides light scenes, and 0-executable hides entire section', async () => {
  // 1. Minimal 68㎡ 2-bedroom starter preset (2 lights, 0 climates, 0 custom scenes)
  const minimalItems = [
    { kind: 'light', entityId: 'light.demo_minimal_living' },
    { kind: 'light', entityId: 'light.demo_minimal_master' }
  ];
  const minimalScenes = filterPragmaticScenes(minimalItems, null);
  assert.deepEqual(
    minimalScenes.map((s) => s.label),
    ['回家', '离家', '灯光全开', '灯光全关'],
    '2-light 0-climate preset must show 灯光全开/灯光全关 and auto-hide 空调全关'
  );
  assert.ok(!minimalScenes.some((s) => s.id === 'ac_off'));

  // 2. Climate-only home (0 lights/switches, 1 climate) -> auto-hides 灯光全开 / 灯光全关 / 回家, keeps 离家 & 空调全关
  const climateOnlyScenes = filterPragmaticScenes(
    [{ kind: 'climate', entityId: 'climate.demo_living_ac' }],
    null
  );
  assert.deepEqual(
    climateOnlyScenes.map((s) => s.id),
    ['away', 'ac_off']
  );

  // 3. Explicit custom `bindings.scenes.ac_off` overrides auto-hide even when 0 climate entities are bound
  const customAcScenes = filterPragmaticScenes(minimalItems, {
    ac_off: 'scene.ir_all_ac_off'
  });
  assert.ok(customAcScenes.some((s) => s.id === 'ac_off'));

  // 4. Zero lights, zero switches, zero climates, zero custom scenes -> empty list & Ha3dHomeCard hides entire 快捷场景 block
  assert.deepEqual(filterPragmaticScenes([{ kind: 'cover', entityId: 'cover.demo_curtain' }], null), []);

  await withMiniDocument(async () => {
    class CardHostCard extends Ha3dHomeCard {
      constructor() {
        super();
        this.style = { setProperty() {} };
      }
      setAttribute() {}
      attachShadow() {
        this._mockShadowRoot = new MiniNode('shadow-root');
        return this._mockShadowRoot;
      }
    }
    const card = new CardHostCard();
    card.setConfig({
      title: '极简 · 68㎡ 两室入门样板（仅 2 盏灯 0 传感器）',
      model_url: '/models/minimal2br.glb',
      bindings: {
        lights: {
          light_living_main: 'light.demo_minimal_living',
          light_master_main: 'light.demo_minimal_master'
        },
        switches: {},
        curtains: {},
        climates: {},
        sensors: {}
      }
    });
    const scenesBlock = card._mockShadowRoot.findByAttr('data-testid', 'pragmatic-scenes-block');
    const scenesRow = card._mockShadowRoot.findByAttr('data-testid', 'pragmatic-scenes-row');
    assert.equal(scenesBlock.hidden, false);
    const renderedLabels = scenesRow.children.map((btn) => btn.textContent);
    assert.ok(renderedLabels.includes('灯光全开'));
    assert.ok(renderedLabels.includes('灯光全关'));
    assert.ok(!renderedLabels.includes('空调全关'));

    // Reconfigure with zero lights and zero climates -> entire 快捷场景 block hides automatically
    card.setConfig({
      title: '纯遮阳观察样板',
      model_url: '/models/minimal2br.glb',
      bindings: {
        lights: {},
        switches: {},
        curtains: { c1: 'cover.demo_curtain' },
        climates: {},
        sensors: {}
      }
    });
    assert.equal(scenesBlock.hidden, true);
    assert.equal(scenesRow.children.length, 0);
  });
});
