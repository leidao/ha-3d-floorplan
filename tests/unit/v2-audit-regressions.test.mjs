import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  compileRawToGlb,
  parseForgivingFloorplan,
  floorplanToCompactText,
  matchEntitiesCore,
  renderSvgCore
} from '../../skills/ha-3d-floorplan/core/index.mjs';
import { compileFloorplan } from '../../skills/ha-3d-floorplan/scripts/compile.mjs';
import { buildStep2DoubaoPrompt } from '../../demo/studio/prompts.js';
import {
  isValidGlbBuffer,
  createFloorplanViewer,
  IDB_STORES
} from '../../src/engine/index.js';
import {
  mergeIncrementalWindow,
  persistSealedEnergyDays,
  buildEnergyDayCacheKey,
  renderEnergyTab
} from '../../src/card/tab-energy.js';
import {
  createFallbackIdbCache,
  createCrashGuard,
  fnv1aHex,
  buildSnapshotKey
} from '../../src/card/runtime-bridge.js';
import {
  collectEntityCatalog,
  collectWatchedEntityIds,
  computeRelevantHassFingerprint,
  filterAllOffLightTargets
} from '../../src/card/entity-catalog.js';
import { renderHeaderPills } from '../../src/card/header-pills.js';
import { Ha3dHomeCard } from '../../src/card/ha-3d-home-card.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sunnyTemplate = path.resolve(
  __dirname,
  '../../skills/ha-3d-floorplan/assets/templates/3br-sunny-through.json'
);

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
    if (res && typeof res.then === 'function') return res.finally(restore);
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

test('P0-1 Energy tab refresh: unified local dayKey dedup (0 duplicate bars) & incremental IDB-first fetch window', async () => {
  // Anchor: local 2026-12-20 14:00:00
  const nowMs = new Date(2026, 11, 20, 14, 0, 0, 0).getTime();
  const statId = 'sensor.demo_home_today_kwh';
  const idbCache = createFallbackIdbCache('test_p0_1_energy_refresh');

  // Seed 13 sealed historical days (12/07 .. 12/19) into IndexedDB
  const historicalRows = [];
  for (let daysAgo = 13; daysAgo >= 1; daysAgo--) {
    const d = new Date(nowMs - daysAgo * 86400000);
    const startMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
    historicalRows.push({ start: startMs, change: Number((8 + (daysAgo % 5)).toFixed(1)) });
  }
  const sealed = await persistSealedEnergyDays({
    statId,
    wsRows: historicalRows,
    nowMs,
    idbCache
  });
  assert.equal(sealed.length, 13);

  // Direct mergeIncrementalWindow test: sealed rows WITH dayKey + Recorder rows WITHOUT dayKey MUST NOT duplicate!
  const yesterdayStart = new Date(2026, 11, 19, 0, 0, 0, 0).getTime();
  const todayStart = new Date(2026, 11, 20, 0, 0, 0, 0).getTime();
  const directMerged = mergeIncrementalWindow(
    [{ start: yesterdayStart, change: 9.1, dayKey: '2026-12-19' }],
    [
      { start: yesterdayStart, change: 9.1 }, // identical ts, missing dayKey
      { start: todayStart, change: 5.4 }
    ]
  );
  assert.equal(directMerged.length, 2, 'Sealed row with dayKey and Recorder row without dayKey must deduplicate into 1 day');

  // Full page refresh simulation: fresh containerEl, warm IDB cache with 13 sealed days
  await withMiniDocument(async () => {
    const containerEl = new MiniNode('div');
    let lastWsQuery = null;

    renderEnergyTab({
      containerEl,
      nowMs,
      idbCache,
      bindings: { energy: { today_kwh_entity: statId } },
      states: { [statId]: { state: '6.2', attributes: {} } },
      hass: {
        __isDemoMock: false,
        callWS: async (msg) => {
          lastWsQuery = msg;
          // Even if HA returns overlapping yesterday + today (no dayKey), bars must stay exactly 14 unique days!
          return {
            [statId]: [
              { start: yesterdayStart, change: 999.0 }, // pre-cutMs sealed echo -> must be ignored!
              { start: todayStart, change: 6.2 }
            ]
          };
        }
      }
    });

    await new Promise((r) => setTimeout(r, 25));
    assert.ok(lastWsQuery, 'callWS must be invoked for unsealed tail');

    const queriedSpanHours = (Date.parse(lastWsQuery.end_time) - Date.parse(lastWsQuery.start_time)) / 3600000;
    assert.ok(
      queriedSpanHours < 36,
      `Expected incremental tail fetch (<36h) after IDB hydration, got ${queriedSpanHours.toFixed(1)}h`
    );

    const svg = containerEl.findByAttr('data-testid', 'energy-14d-svg');
    assert.ok(svg, '14-day energy SVG chart must render');
    const bars = svg.findAll((n) => n.getAttribute('data-day-index') !== null);
    assert.equal(bars.length, 14, 'Must render exactly 14 unique daily bars with zero duplicates');

    // Verify no duplicate day labels exist and earliest visible tick (12/8, idx=1) was preserved!
    const textLabels = svg
      .findAll((n) => n.getAttribute('data-testid') === 'energy-x-tick')
      .map((n) => n.textContent);
    assert.equal(new Set(textLabels).size, textLabels.length, `Duplicate day labels detected: ${textLabels.join(', ')}`);
    assert.ok(textLabels.includes('12/8'), `Earliest visible tick (12/8) must not be pushed out: ${textLabels.join(', ')}`);
    assert.ok(textLabels.includes('今日'));
  });
});

test('P0-2 Security: bare CR/LF YAML injection blocked, floorplan_text uses |2, and protocol-relative // SVG href blocked', () => {
  const hostileFloorplan = {
    meta: { title: '正常标题\rtype: custom:evil\n恶意行' },
    units: 'm',
    source: {
      image: '//evil.example.com/tracker.svg',
      calibration: { origin_px: [0, 0], px_per_m: 100 }
    },
    rooms: [
      { id: 'living', name: '客厅\rtype: custom:evil\n- 门: 假门', type: 'living', rect: [0, 0, 4.0, 4.5] },
      { id: 'master', name: '主卧\u2028注入', type: 'bedroom', rect: [4.0, 0, 3.5, 4.0] }
    ],
    openings: [
      { id: 'd_entry', type: 'door', room: 'living', wall: 'N', width: 1.0 },
      { id: 'd_m', type: 'door', between: ['living', 'master'], width: 0.9 }
    ]
  };

  // 1. Compact text strips all CR / LF / U+2028 / U+2029 inside names & title
  const compact = floorplanToCompactText(hostileFloorplan);
  assert.equal(/[\r\u2028\u2029]/.test(compact), false, 'floorplanToCompactText must never emit bare CR or Unicode line separators');
  for (const ln of compact.split('\n')) {
    assert.equal(ln.trim().startsWith('type:'), false, `Room name escaped onto a new line: ${ln}`);
    assert.equal(ln.trim().startsWith('- 门: 假门'), false, `Injected opening syntax leaked onto new line: ${ln}`);
  }
  const reparsed = parseForgivingFloorplan(compact);
  assert.equal(reparsed.ok, true);
  assert.equal(reparsed.floorplan.rooms.length, 2);
  assert.equal(reparsed.floorplan.openings.length, 2, 'Injected text inside room name must NEVER create a 3rd opening');

  // 2. matchEntitiesCore YAML export normalizes raw CR and uses `floorplan_text: |2`
  const matched = matchEntitiesCore([], hostileFloorplan);
  assert.ok(matched.yamlSnippet.includes('floorplan_text: |2'));
  assert.equal(matched.yamlSnippet.includes('\r'), false);
  const topLevelTypeLines = matched.yamlSnippet
    .split('\n')
    .filter((ln) => ln.startsWith('type:'));
  assert.equal(topLevelTypeLines.length, 1, 'Only the single card `type:` top-level key may exist in YAML');

  // 3. SVG renderer rejects protocol-relative `//evil.example.com/...` image hrefs
  const svg = renderSvgCore(hostileFloorplan, { rawDoc: hostileFloorplan });
  assert.equal(svg.includes('evil.example.com'), false, 'Protocol-relative // image URL must be rejected by sanitizeImageHref');
  assert.equal(svg.includes('<image'), false);
});

test('P1-4 Corrupt cached GLB eviction & single network retry recovery + P2-10 external AbortSignal listener cleanup', async () => {
  const compiled = compileFloorplan({ inputPath: sunnyTemplate, writeFiles: false });
  assert.equal(compiled.report.ok, true);
  const realGlbBuf = compiled.glbBuffer.buffer.slice(
    compiled.glbBuffer.byteOffset,
    compiled.glbBuffer.byteOffset + compiled.glbBuffer.byteLength
  );
  assert.equal(isValidGlbBuffer(realGlbBuf), true);

  // Build a >10KB buffer with valid glTF 2.0 20-byte header BUT invalid JSON payload inside chunk 0
  // (passes header check so GLTFLoader.parseAsync throws, triggering viewer cache-eviction + network retry!)
  const badPayloadBuf = new ArrayBuffer(12048);
  const badView = new DataView(badPayloadBuf);
  badView.setUint32(0, 0x46546c67, true); // 'glTF'
  badView.setUint32(4, 2, true); // version 2
  badView.setUint32(8, 12048, true); // declared length === byteLength
  badView.setUint32(12, 16, true); // json chunk length
  badView.setUint32(16, 0x4e4f534a, true); // 'JSON'
  new Uint8Array(badPayloadBuf, 20, 16).fill(0x7b); // invalid JSON '{{{{{{{{{{{{{{{{'

  const store = new Map([['models:corrupt_key', badPayloadBuf]]);
  const deletedKeys = [];
  const writtenKeys = [];
  const mockIdbCache = {
    async get(s, k) {
      return store.get(`${s}:${k}`) ?? null;
    },
    async set(s, k, v) {
      writtenKeys.push(`${s}:${k}`);
      store.set(`${s}:${k}`, v);
      return true;
    },
    async del(s, k) {
      deletedKeys.push(`${s}:${k}`);
      store.delete(`${s}:${k}`);
      return true;
    }
  };

  let fetchCalls = 0;
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetchCalls++;
    return {
      ok: true,
      status: 200,
      async arrayBuffer() {
        return realGlbBuf;
      }
    };
  };

  let removedAbortListeners = 0;
  const abortCtrl = new AbortController();
  const origRemove = abortCtrl.signal.removeEventListener.bind(abortCtrl.signal);
  abortCtrl.signal.removeEventListener = (type, fn, opts) => {
    if (type === 'abort') removedAbortListeners++;
    return origRemove(type, fn, opts);
  };

  const mockCanvas = {
    width: 640,
    height: 480,
    style: {},
    tabIndex: 0,
    setAttribute() {},
    addEventListener() {},
    removeEventListener() {},
    remove() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 480 })
  };
  const host = {
    clientWidth: 640,
    clientHeight: 480,
    replaceChildren() {}
  };

  try {
    const viewer = await createFloorplanViewer({
      host,
      modelUrl: '/local/test-recovery.glb',
      cacheKey: 'corrupt_key',
      idbCache: mockIdbCache,
      signal: abortCtrl.signal,
      rendererFactory: () => ({
        domElement: mockCanvas,
        outputColorSpace: null,
        toneMapping: null,
        toneMappingExposure: 1,
        shadowMap: { enabled: false },
        renderLists: { dispose() {} },
        setClearColor() {},
        setPixelRatio() {},
        setSize() {},
        getPixelRatio: () => 1,
        render() {},
        dispose() {}
      })
    });

    assert.equal(viewer.isDegraded(), false, 'Viewer must recover cleanly after evicting corrupt cache and refetching');
    assert.equal(fetchCalls, 1, 'Viewer must retry network fetch exactly once');
    assert.ok(deletedKeys.includes('models:corrupt_key'), 'Corrupt cached key must be deleted before retry');
    assert.ok(writtenKeys.includes('models:corrupt_key'), 'Recovered valid GLB must be written back to cache');
    assert.ok((viewer.metadata?.rooms?.length || 0) >= 3);

    viewer.destroy();
    assert.equal(removedAbortListeners, 1, 'destroy() must remove external AbortSignal listener to avoid retaining viewer');
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('P1-5 Multi-card cache isolation, P1-6 onSnap protection, P1-8 bindings.fans + ac_airflow reuse, P1-9 lights-only all-off & excludeAllOff counts, P2-11 <=849 mobile threshold', async () => {
  await withMiniDocument(async () => {
    const prevWin = globalThis.window;
    globalThis.window = {
      innerWidth: 820, // Between 768 and 849 -> MUST be classified as mobile!
      devicePixelRatio: 2,
      addEventListener() {},
      removeEventListener() {},
      localStorage: createMemoryStorage()
    };

    try {
      const idbCache = createFallbackIdbCache('test_p1_multicard_db');
      const compileCounts = new Map();
      const fakeGlb = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0]);
      const viewerCalls = [];
      let lastAirflowValue = null;

      class AuditCard extends Ha3dHomeCard {
        constructor() {
          super();
          this.isConnected = true;
          this.style = { setProperty() {} };
          this._idbCache = idbCache;
          this._crashGuard = createCrashGuard(createMemoryStorage());
          this._coreLoader = async () => ({
            compileRawToGlb: async (raw) => {
              const key = String(raw);
              compileCounts.set(key, (compileCounts.get(key) || 0) + 1);
              return {
                ok: true,
                glbBytes: fakeGlb,
                metadata: { rooms: [{ id: 'living', name: '客厅', type: 'living' }], lights: [] }
              };
            }
          });
          this._viewerFactory = async (opts) => {
            viewerCalls.push(opts);
            const mockViewer = {
              metadata: { rooms: [{ id: 'living', name: '客厅', type: 'living' }], lights: [] },
              setThemeVisuals() {},
              updateStates() {},
              setBindings() {},
              setAcAirflow(v) {
                lastAirflowValue = v;
              },
              setActive() {},
              getCameraMode: () => 'top',
              getWallMode: () => 'smart',
              debug: () => ({ sun: { phaseLabel: '柔和自然光' } }),
              destroy() {}
            };
            // Simulate viewer synchronous onSnap followed by onFrame with a trap canvas.toDataURL
            opts.onSnap?.({ dataUrl: 'data:image/jpeg;base64,LIGHTWEIGHT390' });
            opts.onFrame?.({
              canvas: {
                toDataURL() {
                  throw new Error('onFrame must NOT call full-res canvas.toDataURL after onSnap succeeded');
                }
              },
              projectedRooms: []
            });
            return mockViewer;
          };
        }
        setAttribute() {}
        attachShadow() {
          this._mockShadow = new MiniNode('shadow-root');
          return this._mockShadow;
        }
      }

      // 1. P1-5 Multi-card cache non-interference
      const planA = '[客厅] 位置: 0, 0 | 尺寸: 4x4';
      const planB = '[卧室] 位置: 0, 0 | 尺寸: 3.5x3.8';
      const keyA = `fp_v2_${fnv1aHex(planA)}`;
      const keyB = `fp_v2_${fnv1aHex(planB)}`;

      const cardA = new AuditCard();
      cardA.setConfig({ floorplan_text: planA });
      await new Promise((r) => setTimeout(r, 15));

      const cardB = new AuditCard();
      cardB.setConfig({ floorplan_text: planB });
      await new Promise((r) => setTimeout(r, 15));

      assert.ok(await idbCache.get(IDB_STORES.MODELS, keyA), 'Card B compiling must NOT erase Card A cached model');
      assert.ok(await idbCache.get(IDB_STORES.MODELS, keyB), 'Card B model must be cached');

      // Remounting another Card A hits cache in 0ms without recompiling
      const cardA2 = new AuditCard();
      cardA2.setConfig({ floorplan_text: planA });
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(compileCounts.get(planA), 1, 'Card A remount must hit IndexedDB cache');

      // 2. P1-6 Snapshot protection & no duplicate snapshotCache + P2-11 mobile <= 849px
      const lastOpts = viewerCalls[viewerCalls.length - 1];
      assert.equal(lastOpts.snapshotCache, undefined, 'Card must not pass duplicate snapshotCache to viewer');
      assert.equal(lastOpts.idbCache, idbCache);
      assert.equal(lastOpts.mobile, true, '820px width must enable mobile slimming (<= 849px)');
      assert.equal(
        await idbCache.get(IDB_STORES.SNAPSHOTS, buildSnapshotKey(keyA, false)),
        'data:image/jpeg;base64,LIGHTWEIGHT390'
      );

      // 3. P1-8 bindings.fans preserved, watched & setAcAirflow synced on viewer reuse
      const mountCountBefore = viewerCalls.length;
      cardA.setConfig({
        floorplan_text: planA,
        ac_airflow: false,
        bindings: {
          lights: {
            l_main: 'light.demo_living_main',
            l_night: { entity: 'light.demo_night_lamp', exclude_all_off: true }
          },
          switches: {
            router: 'switch.demo_router_plug',
            desk_lamp: { entity: 'switch.demo_desk_lamp_relay', is_light: true }
          },
          climates: { living: 'climate.demo_living_ac' },
          fans: { living: 'fan.demo_fresh_air' }
        }
      });
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(cardA._config.bindings.fans.living, 'fan.demo_fresh_air');
      assert.equal(collectWatchedEntityIds(cardA._config.bindings).has('fan.demo_fresh_air'), true);

      const fpOff = computeRelevantHassFingerprint({
        hass: { states: { 'fan.demo_fresh_air': { state: 'off', attributes: {} } } },
        bindings: cardA._config.bindings
      });
      const fpOn = computeRelevantHassFingerprint({
        hass: { states: { 'fan.demo_fresh_air': { state: 'on', attributes: {} } } },
        bindings: cardA._config.bindings
      });
      assert.notEqual(fpOff, fpOn, 'Fan state change must invalidate hass fingerprint');

      // Re-apply config with same source & ac_airflow: true -> reuses viewer and calls setAcAirflow(true)
      cardA.setConfig({
        floorplan_text: planA,
        ac_airflow: true,
        bindings: cardA._config.bindings
      });
      assert.equal(viewerCalls.length, mountCountBefore, 'Same source must reuse viewer');
      assert.equal(lastAirflowValue, true, 'Reused viewer must sync updated ac_airflow flag');

      // 4. P1-9 Active-lights drawer & pill exclude generic switches + scene preview/exec exclude excludeAllOff
      const serviceCalls = [];
      const liveStates = {
        'light.demo_living_main': { state: 'on', attributes: { friendly_name: '客厅主灯' } },
        'light.demo_night_lamp': { state: 'on', attributes: { friendly_name: '常亮夜灯' } },
        'switch.demo_router_plug': { state: 'on', attributes: { friendly_name: '路由器插座' } },
        'switch.demo_desk_lamp_relay': { state: 'on', attributes: { friendly_name: '书桌灯开关' } },
        'climate.demo_living_ac': { state: 'cool', attributes: { friendly_name: '客厅空调' } },
        'fan.demo_fresh_air': { state: 'on', attributes: { friendly_name: '新风' } }
      };
      cardA.hass = {
        connected: true,
        states: liveStates,
        callService: async (d, s, data) => serviceCalls.push({ d, s, data })
      };

      const catalog = collectEntityCatalog({ bindings: cardA._config.bindings, states: liveStates });
      const allOff = filterAllOffLightTargets(catalog.items, []);
      assert.deepEqual(
        allOff.targets.map((x) => x.entityId).sort(),
        ['light.demo_living_main', 'switch.demo_desk_lamp_relay'],
        'Generic switch.demo_router_plug must NEVER be targeted by lights all-off; explicit is_light switch is included'
      );
      assert.equal(allOff.litItems.some((x) => x.entityId === 'switch.demo_router_plug'), false);

      // Top lights pill matches lighting-only count (3/3, NOT 4/4 with router!)
      const pillHost = new MiniNode('div');
      renderHeaderPills({ containerEl: pillHost, states: liveStates, bindings: cardA._config.bindings });
      assert.equal(pillHost.findByAttr('data-testid', 'pill-lights').textContent, '3/3 盏亮');

      // Scene previews & away execution exclude excludeAllOff accurately
      const lightsOffPreview = cardA._previewSceneTargets('lights_off');
      assert.equal(lightsOffPreview.onlineCount, 2, 'lights_off preview must exclude white-listed night lamp & generic router plug');
      assert.equal(lightsOffPreview.protectedSkipped, 1);

      const awayPreview = cardA._previewSceneTargets('away');
      assert.equal(awayPreview.onlineCount, 4, 'away preview must exclude white-listed night lamp (4 actionable: main light, desk switch, router, AC)');
      const awayMsg = cardA._executePragmaticScene('away');
      assert.ok(awayMsg.includes('4 台设备'), `away report must match actual 4 executed devices, got: ${awayMsg}`);
      assert.equal(
        serviceCalls.some((c) => c.data?.entity_id === 'light.demo_night_lamp'),
        false,
        'White-listed night lamp must never be turned off in away scene'
      );
    } finally {
      globalThis.window = prevWin;
    }
  });
});

test('P1-7 prompts.js fallback prompt self-compiles & compact parser supports `主卧-客厅` / `厨房—餐厅` door shorthand', () => {
  // 1. Default fallback prompt from buildStep2DoubaoPrompt('') MUST compile cleanly with 0 errors!
  const fallbackPrompt = buildStep2DoubaoPrompt('');
  const compiledFallback = compileRawToGlb(fallbackPrompt);
  assert.equal(
    compiledFallback.ok,
    true,
    `buildStep2DoubaoPrompt('') fallback must self-compile cleanly; errors=${JSON.stringify(compiledFallback.errors)}`
  );
  assert.ok(compiledFallback.glbBytes.byteLength > 10000);

  // 2. `- 门: 主卧-客厅, 宽0.9` & `- 推拉门: 厨房—餐厅, 宽1.4` pair shorthand connects rooms with 0 W_UNREACHABLE
  const pairSyntax = `
标题: 房间对门简写测试
[客厅] 位置: 0, 0 | 尺寸: 4.0x4.5 | 地面: 木地板
- 入户门: 北墙, 居中, 宽1.0
- 门: 主卧-客厅, 宽0.9

[主卧] 位置: 4.0, 0 | 尺寸: 3.4x3.8 | 地面: 木地板
- 窗: 南墙, 居中, 宽1.8

[餐厅] 位置: 0, -2.4 | 尺寸: 4.0x2.4 | 地面: 木地板
- 垭口: 餐厅-客厅, 宽3.0

[厨房] 位置: 4.0, -2.4 | 尺寸: 2.4x2.4 | 地面: 瓷砖
- 推拉门: 厨房—餐厅, 宽1.4
- 窗: 北墙, 居中, 宽1.2
`;
  const res = compileRawToGlb(pairSyntax);
  assert.equal(res.ok, true, `Pair door syntax failed: ${JSON.stringify(res.errors)}`);
  const unreachable = (res.warnings || []).filter((w) => String(w).includes('W_UNREACHABLE') || String(w).includes('无法连通'));
  assert.equal(unreachable.length, 0, `Expected 0 unreachable warnings, got: ${JSON.stringify(unreachable)}`);
});
