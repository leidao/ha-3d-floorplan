import test from 'node:test';
import assert from 'node:assert/strict';
import { Color, Vector3 } from 'three';
import {
  computeSolarPosition,
  createSkyController,
  createCurtainsController,
  verifyThreeShaderAnchors,
  MICRO_TEXTURE_SIZE,
  generateMicroTexturePixels
} from '../../src/engine/index.js';
import { THEME_IDS, THEMES, resolveTheme } from '../../src/card/themes.js';
import { resolveHotspotCollisions } from '../../src/card/hotspots.js';
import { hasValidEnergyBindings } from '../../src/card/tab-energy.js';

function makeMockLights() {
  return {
    ambient: {
      intensity: 1,
      color: new Color(),
      groundColor: new Color()
    },
    sun: {
      intensity: 1,
      color: new Color(),
      position: new Vector3(),
      target: { position: new Vector3() }
    },
    fill: {
      intensity: 1,
      color: new Color(),
      position: new Vector3(),
      target: { position: new Vector3() }
    },
    center: new Vector3(6, 1.2, 5)
  };
}

test('Three.js locked version exposes every required GLSL #include and spotlight shader anchor', () => {
  const check = verifyThreeShaderAnchors();
  assert.equal(check.ok, true, `Missing shader anchors: ${check.missing.join(', ')}`);
  assert.equal(check.revision, '180');
});

test('Solar trajectory 06:00-19:00 monotonicity, sun.sun priority, local fallback, cloud attenuation & soft night floor', () => {
  // 2026-03-21 local daytime sweep at city-level latitude 31.4, longitude 119.5 (UTC+8)
  const elevations = [];
  const azimuths = [];
  for (let hour = 6; hour <= 19; hour++) {
    const utcMs = Date.UTC(2026, 2, 21, hour - 8, 0, 0);
    const pos = computeSolarPosition(utcMs, 31.4, 119.5);
    elevations.push(pos.elevation);
    azimuths.push(pos.azimuth);
  }

  // Azimuth advances monotonically East -> South -> West across 06:00..19:00
  for (let i = 1; i < azimuths.length; i++) {
    assert.ok(
      azimuths[i] > azimuths[i - 1],
      `Expected azimuth[${i}] (${azimuths[i]}) > azimuth[${i - 1}] (${azimuths[i - 1]})`
    );
  }

  // Elevation rises in the morning up to solar noon (~12:00 index 6) and descends into evening
  for (let i = 1; i <= 6; i++) {
    assert.ok(elevations[i] > elevations[i - 1]);
  }
  for (let i = 7; i < elevations.length; i++) {
    assert.ok(elevations[i] < elevations[i - 1]);
  }

  const lights = makeMockLights();
  const sky = createSkyController({ ...lights, northDeg: 0, config: { latitude: 31.4, longitude: 119.5 } });

  // 1. sun.sun entity takes priority when available
  sky.sync(
    {
      'sun.sun': { state: 'above_horizon', attributes: { elevation: 35, azimuth: 181 } },
      'weather.demo_home': { state: 'sunny', attributes: { cloud_coverage: 5 } }
    },
    'weather.demo_home',
    'c1:1.0'
  );
  const sunnyNoon = sky.report();
  const sunnyBeamR = sky.uniforms.uSkyBeam.value.x;
  assert.equal(sunnyNoon.source, 'sun.sun');
  assert.equal(sunnyNoon.elevation, 35);
  assert.ok(sunnyBeamR > 1.2);

  // 2. Heavy rain / cloud coverage strongly attenuates direct sun beam
  sky.sync(
    {
      'sun.sun': { state: 'above_horizon', attributes: { elevation: 35, azimuth: 181 } },
      'weather.demo_home': { state: 'pouring', attributes: { cloud_coverage: 98 } }
    },
    'weather.demo_home',
    'c1:1.0'
  );
  const rainyBeamR = sky.uniforms.uSkyBeam.value.x;
  assert.ok(rainyBeamR < sunnyBeamR * 0.15, `Expected rainy beam (${rainyBeamR}) << sunny beam (${sunnyBeamR})`);

  // 3. Fallback when sun.sun is unavailable
  sky.sync(
    { 'sun.sun': { state: 'unavailable', attributes: {} } },
    null,
    'c1:1.0',
    Date.UTC(2026, 5, 21, 4, 0, 0)
  );
  assert.equal(sky.report().source, 'solar-position');
  assert.ok(sky.report().elevation > 50);

  // 4. Nighttime (el = -18) preserves soft cutaway ambient floor (>= 0.91 ambient, >= 0.37 fill)
  sky.sync(
    { 'sun.sun': { state: 'below_horizon', attributes: { elevation: -18, azimuth: 253 } } },
    null,
    'c1:0.0'
  );
  assert.ok(lights.ambient.intensity >= 0.909);
  assert.ok(lights.fill.intensity >= 0.369);
  assert.equal(sky.uniforms.uSkyBeam.value.length(), 0);
});

test('Pleated curtains controller scales arbitrary-angle panels and links window aperture transmittance', () => {
  const ctrl = createCurtainsController([
    {
      id: 'curtain_south',
      start: [3.8, 8.6],
      end: [9.0, 8.6],
      inwardNormal: [0, -1],
      mode: 'double',
      openFraction: 0.5
    },
    {
      id: 'curtain_angled',
      start: [12.0, 0.2],
      end: [13.0, 1.2],
      inwardNormal: [-0.707, 0.707],
      mode: 'single',
      openFraction: 0.4
    }
  ]);

  const winMeta = { id: 'win_south', curtainId: 'curtain_south' };
  assert.equal(ctrl.getWindowOpenFraction(winMeta), 0.5);

  // Close curtain to 0% -> cloth widens & window aperture drops to 0.0
  ctrl.sync({ curtain_south: 0, curtain_angled: 0 });
  assert.equal(ctrl.getWindowOpenFraction(winMeta), 0);
  const closedScale = ctrl.entries[0].panels[0].mesh.scale.x;

  // Open curtain to 100% -> cloth compresses toward rail anchors & window aperture rises to 1.0
  ctrl.sync({ curtain_south: 100, curtain_angled: 100 });
  assert.equal(ctrl.getWindowOpenFraction(winMeta), 1);
  const openScale = ctrl.entries[0].panels[0].mesh.scale.x;
  assert.ok(openScale < closedScale, 'Open curtain cloth scale must be narrower than closed cloth scale');

  ctrl.dispose();
});

test('256x256 RGBA procedural micro-texture is deterministic, non-uniform across all 4 channels, and wrap-safe', () => {
  const pxA = generateMicroTexturePixels(MICRO_TEXTURE_SIZE);
  const pxB = generateMicroTexturePixels(MICRO_TEXTURE_SIZE);
  assert.equal(pxA.length, 256 * 256 * 4);
  assert.equal(Buffer.compare(Buffer.from(pxA), Buffer.from(pxB)), 0);

  // Verify each channel (R=wood, G=mineral, B=rug, A=fabric) has meaningful tonal variance
  for (let ch = 0; ch < 4; ch++) {
    let min = 255;
    let max = 0;
    for (let i = ch; i < pxA.length; i += 4) {
      if (pxA[i] < min) min = pxA[i];
      if (pxA[i] > max) max = pxA[i];
    }
    assert.ok(max - min >= 35, `Expected micro-texture channel ${ch} range >= 35, got ${max - min}`);

    // Verify periodic wrap continuity across left/right edges (x=255 -> x=0) and top/bottom edges (y=255 -> y=0)
    let sumEdgeDiffX = 0;
    let sumEdgeDiffY = 0;
    for (let k = 0; k < 256; k++) {
      const left = pxA[(k * 256 + 0) * 4 + ch];
      const right = pxA[(k * 256 + 255) * 4 + ch];
      sumEdgeDiffX += Math.abs(left - right);

      const top = pxA[(0 * 256 + k) * 4 + ch];
      const bot = pxA[(255 * 256 + k) * 4 + ch];
      sumEdgeDiffY += Math.abs(top - bot);
    }
    assert.ok(sumEdgeDiffX / 256 < 28, `Channel ${ch} horizontal wrap seam jump too large: ${sumEdgeDiffX / 256}`);
    assert.ok(sumEdgeDiffY / 256 < 28, `Channel ${ch} vertical wrap seam jump too large: ${sumEdgeDiffY / 256}`);
  }
});

test('6 visual themes registry, auto darkMode resolution, 2D hotspot repulsion solver & on-demand energy gate', () => {
  assert.equal(THEME_IDS.length, 6);
  for (const id of THEME_IDS) {
    const t = THEMES[id];
    assert.ok(t && t.id === id && t.wallCapHex && t.vars['--ha3d-accent']);
  }

  assert.equal(resolveTheme('auto', { themes: { darkMode: false } }).id, 'warm-ivory');
  assert.equal(resolveTheme('auto', { themes: { darkMode: true } }).id, 'midnight-gold');
  assert.equal(resolveTheme('unknown-theme', null).id, 'warm-ivory');

  // Overlapping hotspots at identical/tight coordinates get pushed >= 40px apart within stage bounds
  const solved = resolveHotspotCollisions(
    [
      { id: 'r1', x: 200, y: 200 },
      { id: 'r2', x: 202, y: 201 },
      { id: 'r3', x: 205, y: 199 }
    ],
    640,
    480,
    42
  );
  for (let i = 0; i < solved.length; i++) {
    for (let j = i + 1; j < solved.length; j++) {
      const d = Math.hypot(solved[i].x - solved[j].x, solved[i].y - solved[j].y);
      assert.ok(d >= 40, `Expected pushed hotspot distance >= 40px, got ${d.toFixed(2)}px`);
    }
  }

  // Strictly on-demand Energy tab gate
  assert.equal(hasValidEnergyBindings({ lights: { a: 'light.demo_a' } }), false);
  assert.equal(hasValidEnergyBindings({ energy: {} }), false);
  assert.equal(hasValidEnergyBindings({ energy: { devices: [] } }), false);
  assert.equal(
    hasValidEnergyBindings({ energy: { today_kwh_entity: 'sensor.demo_today_kwh' } }),
    true
  );
});
