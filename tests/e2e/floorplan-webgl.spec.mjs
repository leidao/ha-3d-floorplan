import { test, expect } from '@playwright/test';

function collectErrors(page) {
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(String(err?.stack || err?.message || err));
  });
  return { consoleErrors, pageErrors };
}

async function sampleCanvasStats(page) {
  return page.evaluate(() => {
    const card = document.getElementById('demo-card');
    const viewer = card?.getViewer?.();
    const canvas = viewer?.canvas || card?.shadowRoot?.querySelector('canvas');
    if (!canvas || !canvas.width || !canvas.height) {
      return null;
    }

    const w = 360;
    const h = 260;
    const probe = document.createElement('canvas');
    probe.width = w;
    probe.height = h;
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    // Composite over warm page background just like actual presentation
    ctx.fillStyle = '#f3ece0';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(canvas, 0, 0, w, h);

    const data = ctx.getImageData(0, 0, w, h).data;
    // Also inspect raw canvas alpha to ensure 3D model actually rendered opaque geometry
    const rawProbe = document.createElement('canvas');
    rawProbe.width = w;
    rawProbe.height = h;
    const rawCtx = rawProbe.getContext('2d', { willReadFrequently: true });
    rawCtx.drawImage(canvas, 0, 0, w, h);
    const rawData = rawCtx.getImageData(0, 0, w, h).data;

    let opaqueCount = 0;
    let sumR = 0, sumG = 0, sumB = 0, sumLum = 0;
    let pureWhite = 0, pureBlack = 0;

    for (let i = 0; i < rawData.length; i += 4) {
      if (rawData[i + 3] > 200) {
        opaqueCount++;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        sumR += r;
        sumG += g;
        sumB += b;
        sumLum += lum;
        if (r >= 252 && g >= 252 && b >= 252) pureWhite++;
        if (r <= 4 && g <= 4 && b <= 4) pureBlack++;
      }
    }

    const total = w * h;
    const denom = Math.max(1, opaqueCount);
    return {
      opaqueRatio: opaqueCount / total,
      avgR: sumR / denom,
      avgG: sumG / denom,
      avgB: sumB / denom,
      avgLum: sumLum / denom,
      pureWhiteRatio: pureWhite / denom,
      pureBlackRatio: pureBlack / denom,
      debug: viewer?.debug?.() || null
    };
  });
}

async function sampleRoomRegionLum(page, roomId) {
  return page.evaluate((targetRoomId) => {
    const card = document.getElementById('demo-card');
    const viewer = card.getViewer();
    const canvas = viewer.canvas;
    const rect = canvas.getBoundingClientRect();

    // Switch temporarily or read current projected pin position
    const pin = [...card.shadowRoot.querySelectorAll('.room-pin')].find(
      (el) => el.textContent === (viewer.metadata.rooms.find((r) => r.id === targetRoomId)?.name)
    );
    if (!pin) return null;

    const cx = Number.parseFloat(pin.style.left);
    const cy = Number.parseFloat(pin.style.top);
    const probe = document.createElement('canvas');
    probe.width = Math.round(rect.width);
    probe.height = Math.round(rect.height);
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, probe.width, probe.height);

    const r = 22;
    const x0 = Math.max(0, Math.round(cx - r));
    const y0 = Math.max(0, Math.round(cy - r));
    const img = ctx.getImageData(x0, y0, r * 2, r * 2).data;
    let sum = 0;
    let cnt = 0;
    for (let i = 0; i < img.length; i += 4) {
      if (img[i + 3] > 180) {
        sum += 0.2126 * img[i] + 0.7152 * img[i + 1] + 0.0722 * img[i + 2];
        cnt++;
      }
    }
    return cnt > 0 ? sum / cnt : null;
  }, roomId);
}

test('Desktop & Mobile portrait (<3s render, 0 console/page errors, warm-beige WebGL pixels, noon->night transition, room lamp isolation)', async ({
  page
}) => {
  const { consoleErrors, pageErrors } = collectErrors(page);

  // 1. Desktop first-paint within 3000ms
  const t0 = Date.now();
  await page.goto('/');
  await page.waitForFunction(() => {
    const v = document.getElementById('demo-card')?.getViewer?.();
    return Boolean(v && v.debug().totalFramesRendered >= 1 && v.debug().triangles > 1000);
  }, { timeout: 3000 });
  const desktopPaintMs = Date.now() - t0;
  expect(desktopPaintMs).toBeLessThan(3000);

  // Switch to top view so all room pins & floors are clearly visible, then wait for tween to settle to 0 idle rAF
  await page.locator('#demo-card').locator('[data-camera="top"]').click();
  await page.waitForFunction(
    () => document.getElementById('demo-card')?.getViewer?.()?.debug()?.rafPending === false,
    { timeout: 2000 }
  );
  const framesAtRest = await page.evaluate(() => document.getElementById('demo-card').getViewer().debug().totalFramesRendered);
  await page.waitForTimeout(120);
  const framesAfterIdle = await page.evaluate(() => document.getElementById('demo-card').getViewer().debug().totalFramesRendered);
  expect(framesAfterIdle).toBe(framesAtRest);

  // Verify idle demand-driven rendering (0 spinning rAF when static)
  const noonStats = await sampleCanvasStats(page);
  expect(noonStats).not.toBeNull();
  expect(noonStats.opaqueRatio).toBeGreaterThan(0.25);
  expect(noonStats.pureWhiteRatio).toBeLessThan(0.15);
  expect(noonStats.pureBlackRatio).toBeLessThan(0.05);
  // Warm beige palette signature: R > G > B
  expect(noonStats.avgR).toBeGreaterThan(noonStats.avgG);
  expect(noonStats.avgG).toBeGreaterThan(noonStats.avgB);
  expect(noonStats.debug.rafPending).toBe(false);

  // Turn off the 2 initially lit living room lights to compare pure solar noon (12:00) vs deep night (22:00)
  await page.evaluate(() => {
    window.__ha3dDemo.setMinutesOfDay(720); // 12:00 Noon
  });
  const card = page.locator('#demo-card');
  await card.locator('[data-entity-id="light.demo_living_ceiling"] [data-action="toggle"]').click();
  await card.locator('[data-entity-id="light.demo_living_cove"] [data-action="toggle"]').click();
  await page.waitForTimeout(260);

  await expect(card.locator('[data-testid="pill-lights"]')).toContainText('0/9 盏亮');
  const pureNoonStats = await sampleCanvasStats(page);

  // Drag timeline to 22:00 Night (1320 mins)
  await page.evaluate(() => {
    window.__ha3dDemo.setMinutesOfDay(1320); // 22:00 Deep Night
  });
  await page.waitForTimeout(100);
  const nightOffStats = await sampleCanvasStats(page);

  // Night average luminance drops significantly vs noon, while keeping soft warm visibility (> 55)
  expect(nightOffStats.avgLum).toBeLessThan(pureNoonStats.avgLum - 12);
  expect(nightOffStats.avgLum).toBeGreaterThan(55);

  // Turn ON Master Bedroom main lamp -> verify master room pixel brightness rises & north bedroom behind wall stays isolated!
  const masterBefore = await sampleRoomRegionLum(page, 'bedroom_master');
  const northBefore = await sampleRoomRegionLum(page, 'bedroom_north');

  await card.locator('[data-entity-id="light.demo_master_ceiling"] [data-action="toggle"]').click();
  await page.waitForTimeout(260);

  await expect(card.locator('[data-testid="pill-lights"]')).toContainText('1/9 盏亮');
  const masterAfter = await sampleRoomRegionLum(page, 'bedroom_master');
  const northAfter = await sampleRoomRegionLum(page, 'bedroom_north');

  expect(masterAfter).toBeGreaterThan(masterBefore + 14);
  // Strict room wall isolation: distant room behind solid walls changes by < 1.5 luminance units
  expect(Math.abs(northAfter - northBefore)).toBeLessThan(1.5);

  // 2. Mobile portrait (390x844) reload & < 3s render check
  await page.setViewportSize({ width: 390, height: 844 });
  const tm0 = Date.now();
  await page.reload();
  await page.waitForFunction(() => {
    const v = document.getElementById('demo-card')?.getViewer?.();
    return Boolean(v && v.debug().totalFramesRendered >= 1);
  }, { timeout: 3000 });
  expect(Date.now() - tm0).toBeLessThan(3000);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('Drawer controls (brightness, climate temp, curtain pleats), 5x rapid click debounce, and Minimal 2BR adaptive subtraction', async ({
  page
}) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  await page.goto('/');
  await page.waitForFunction(() => Boolean(document.getElementById('demo-card')?.getViewer?.()));

  const card = page.locator('#demo-card');

  // 1. Rapidly click the same off lamp 5 times (off -> on -> off -> on -> off -> on)
  const diningToggle = card.locator('[data-entity-id="light.demo_dining_pendant"] [data-action="toggle"]');
  await expect(diningToggle).toHaveText('已关闭');
  for (let i = 0; i < 5; i++) {
    await diningToggle.click({ delay: 10 });
  }
  await page.waitForTimeout(320);

  // Odd number (5) of toggles from 'off' must deterministically settle to 'on' across UI, hass, and 3D spotlight!
  await expect(diningToggle).toHaveText('已开启');
  await expect(card.locator('[data-testid="pill-lights"]')).toContainText('3/9 盏亮');
  const diningPower = await page.evaluate(() => {
    const dbg = document.getElementById('demo-card').getViewer().debug();
    return dbg.lights.find((l) => l.id === 'light_dining_pendant')?.power ?? 0;
  });
  expect(diningPower).toBeGreaterThan(10);

  // 2. Adjust light brightness slider, climate target temperature, and curtain position slider
  const briSlider = card.locator('[data-entity-id="light.demo_living_ceiling"] [data-slider="brightness"]');
  await briSlider.fill('40');
  await briSlider.dispatchEvent('input');
  await page.waitForTimeout(150);
  await expect(card.locator('[data-entity-id="light.demo_living_ceiling"]')).toContainText('40%');

  // Climate temperature +0.5°C (25.0 -> 25.5°C)
  const acTile = card.locator('[data-entity-id="climate.demo_living_ac"]');
  await expect(acTile).toContainText('25.0°C');
  await acTile.locator('[data-action="temp-up"]').click();
  await page.waitForTimeout(150);
  await expect(acTile).toContainText('25.5°C');

  // Curtain slider 72% -> 10% (waits for two-step motor arrival report)
  const curtainSlider = card.locator('[data-entity-id="cover.demo_living_curtain"] [data-slider="position"]');
  await curtainSlider.fill('10');
  await curtainSlider.dispatchEvent('input');
  await page.waitForTimeout(260);
  await expect(card.locator('[data-entity-id="cover.demo_living_curtain"]')).toContainText('开启 10%');

  // 3. Switch to "Minimal 2BR (2 lights, 0 sensors)" preset
  await page.locator('[data-preset="minimal2br"]').click();
  await page.waitForFunction(() => {
    const v = document.getElementById('demo-card')?.getViewer?.();
    return v && v.debug().rooms === 5 && v.debug().totalFramesRendered >= 1;
  });

  // Assert ZERO "--°C", ZERO "unavailable", ZERO empty sensor/climate/curtain capsules!
  await expect(card.locator('[data-testid="pill-lights"]')).toContainText('1/2 盏亮');
  await expect(card.locator('[data-testid="pill-env"]')).toHaveCount(0);
  await expect(card.locator('[data-testid="pill-climate"]')).toHaveCount(0);
  await expect(card.locator('[data-testid="pill-curtain"]')).toHaveCount(0);
  await expect(card.locator('[data-device-kind="cover"]')).toHaveCount(0);

  const shadowText = await page.evaluate(() => document.getElementById('demo-card').shadowRoot.textContent);
  expect(shadowText).not.toContain('--°C');
  expect(shadowText.toLowerCase()).not.toContain('unavailable');

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('Resilience: WEBGL_lose_context recovery, WebSocket disconnect banner, metadata-free external .glb & broken config fallback, standalone dist bundle', async ({
  page
}) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  await page.goto('/');
  await page.waitForFunction(() => Boolean(document.getElementById('demo-card')?.getViewer?.()));

  const card = page.locator('#demo-card');

  // 1. WebSocket disconnect & reconnect light banner
  await page.evaluate(() => window.__ha3dDemo.setWsConnected(false));
  await expect(card.locator('[data-testid="ws-reconnect-banner"]')).toBeVisible();
  await page.evaluate(() => window.__ha3dDemo.setWsConnected(true));
  await expect(card.locator('[data-testid="ws-reconnect-banner"]')).toBeHidden();

  // 2. Simulate mobile background WebGL context loss & restoration
  const restoredStats = await page.evaluate(async () => {
    const viewer = document.getElementById('demo-card').getViewer();
    const ctrl = viewer.simulateContextLoss();
    if (!ctrl) return { skipped: true };
    await new Promise((r) => setTimeout(r, 80));
    const lostDuring = viewer.debug().contextLost;
    ctrl.restore();
    await new Promise((r) => setTimeout(r, 180));
    return {
      skipped: false,
      lostDuring,
      lostAfter: viewer.debug().contextLost
    };
  });
  if (!restoredStats.skipped) {
    expect(restoredStats.lostDuring).toBe(true);
    expect(restoredStats.lostAfter).toBe(false);
    const afterRestoreCanvas = await sampleCanvasStats(page);
    expect(afterRestoreCanvas.opaqueRatio).toBeGreaterThan(0.2);
  }

  // 2b. Updating sidecar_metadata under the exact same model_url must trigger a hot viewer reload
  const sidecarReloaded = await page.evaluate(async () => {
    const cardEl = document.getElementById('demo-card');
    const prevViewer = cardEl.getViewer();
    const baseMeta = prevViewer.metadata;
    const prevModelUrl = cardEl._config.model_url;
    cardEl.setConfig({
      ...cardEl._config,
      model_url: prevModelUrl,
      sidecar_metadata: {
        ...baseMeta,
        cutHeight: 2.15
      }
    });
    for (let i = 0; i < 40; i++) {
      const cur = cardEl.getViewer();
      if (cur && cur !== prevViewer && cur.metadata?.cutHeight === 2.15 && cur.debug().totalFramesRendered >= 1) {
        return true;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  });
  expect(sidecarReloaded).toBe(true);

  // 3. Feed external .glb missing ha3dHome metadata -> graceful PBR fallback + Chinese notice
  await page.evaluate(() => window.__ha3dDemo.loadExternalRawGlb());
  await page.waitForFunction(() => {
    const v = document.getElementById('demo-card')?.getViewer?.();
    return Boolean(v && v.isDegraded());
  });
  const notice = card.locator('[data-testid="degraded-notice"]');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('标准暖色预览模式');
  const degradedCanvas = await sampleCanvasStats(page);
  expect(degradedCanvas.opaqueRatio).toBeGreaterThan(0.15);

  // 4. Feed broken/empty config -> graceful Chinese configuration prompt without crash
  await page.evaluate(() => window.__ha3dDemo.loadBrokenConfig(null));
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('卡片配置格式无效');

  // 5. Verify standalone single-file `dist/ha-3d-home-card.js` bundle mounts cleanly with zero external imports
  const standaloneOk = await page.evaluate(async () => {
    const mod = await import('/ha-3d-home-card.js');
    return (
      typeof mod.Ha3dHomeCard === 'function' &&
      Array.isArray(window.customCards) &&
      window.customCards.some((c) => c.type === 'ha-3d-home-card')
    );
  });
  expect(standaloneOk).toBe(true);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('Real-world device edge cases: wall-switch fallback anti-freeze, dynamic 0.5°C vs 1°C AC step & off-disable, cover stop_cover & honest position', async ({
  page
}) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  await page.goto('/');
  await page.waitForFunction(() => Boolean(document.getElementById('demo-card')?.getViewer?.()));

  const card = page.locator('#demo-card');

  // 1. Physical Wall-Switch Fallback Anti-Freeze:
  // Simulate turning off the wall switch so smart cove strip becomes `unavailable` while fallback `switch.*` stays online
  const coveTile = card.locator('[data-entity-id="light.demo_living_cove"]');
  await expect(coveTile.locator('[data-slider="brightness"]')).toHaveCount(1);

  await page.locator('[data-testid="toggle-cove-fallback"]').click();
  await expect(coveTile.locator('[data-testid="fallback-badge"]')).toBeVisible();
  await expect(coveTile.locator('[data-testid="fallback-badge"]')).toContainText('仅确认供电');
  // Dimming slider hides cleanly while smart strip is offline, and toggle button remains active!
  await expect(coveTile.locator('[data-slider="brightness"]')).toHaveCount(0);
  await expect(coveTile.locator('[data-action="toggle"]')).toBeEnabled();
  await expect(coveTile.locator('[data-action="toggle"]')).toHaveText('墙控已断电');
  await expect(card.locator('[data-testid="pill-lights"]')).toContainText('1/9 盏亮');

  // Click toggle to turn ON the physical fallback switch -> power restores & briefing pill increments +1!
  await coveTile.locator('[data-action="toggle"]').click();
  await page.waitForTimeout(180);
  await expect(coveTile.locator('[data-action="toggle"]')).toHaveText('墙控供电中');
  await expect(card.locator('[data-testid="pill-lights"]')).toContainText('2/9 盏亮');

  // Restore smart cove strip online -> brightness & kelvin sliders return seamlessly
  await page.locator('[data-testid="toggle-cove-fallback"]').click();
  await expect(coveTile.locator('[data-testid="fallback-badge"]')).toHaveCount(0);
  await expect(coveTile.locator('[data-slider="brightness"]')).toHaveCount(1);

  // 2. Dynamic Climate Step (0.5°C vs 1°C) & `off` Mode Stepper Disable:
  const livingAc = card.locator('[data-entity-id="climate.demo_living_ac"]');
  const masterAc = card.locator('[data-entity-id="climate.demo_master_ac"]');

  // Living AC is `cool` at 25.0°C with target_temp_step = 0.5 -> +1 click reaches 25.5°C
  await expect(livingAc).toContainText('25.0°C');
  await livingAc.locator('[data-action="temp-up"]').click();
  await page.waitForTimeout(140);
  await expect(livingAc).toContainText('25.5°C');

  // Turn Living AC `off` -> +/- temperature buttons must automatically disable
  await livingAc.locator('[data-hvac-mode="off"]').click();
  await page.waitForTimeout(140);
  await expect(livingAc.locator('[data-action="temp-up"]')).toBeDisabled();
  await expect(livingAc.locator('[data-action="temp-down"]')).toBeDisabled();

  // Master AC starts `off` at 26.0°C with target_temp_step = 1 -> +/- initially disabled; enable `cool` -> +1 click reaches 27.0°C!
  await expect(masterAc.locator('[data-action="temp-up"]')).toBeDisabled();
  await masterAc.locator('[data-hvac-mode="cool"]').click();
  await page.waitForTimeout(140);
  await expect(masterAc.locator('[data-action="temp-up"]')).toBeEnabled();
  await masterAc.locator('[data-action="temp-up"]').click();
  await page.waitForTimeout(140);
  await expect(masterAc).toContainText('27.0°C');

  // 3. Electric Curtain `supported_features` STOP button & Honest Reported Position:
  await page.evaluate(() => window.__ha3dDemo.setCoverMotorDelayMs(220));
  const livingCover = card.locator('[data-entity-id="cover.demo_living_curtain"]');
  await expect(livingCover.locator('[data-testid="cover-reported-pos"]')).toHaveText('72%');

  // Issue `close_cover` (toward 0%), verify readout does NOT lie as 0% immediately, then click STOP mid-way!
  await livingCover.locator('[data-action="cover-close"]').click();
  await page.waitForTimeout(80);
  const immediateText = await livingCover.locator('[data-testid="cover-reported-pos"]').textContent();
  expect(immediateText).toBe('72%');

  // Wait past first motor tick (~36%) then hit STOP (`stop_cover`)
  await page.waitForTimeout(210);
  await livingCover.locator('[data-action="cover-stop"]').click();
  await page.waitForTimeout(300);

  const haltedPosText = await livingCover.locator('[data-testid="cover-reported-pos"]').textContent();
  const haltedVal = Number.parseInt(haltedPosText, 10);
  expect(haltedVal).toBeGreaterThan(10);
  expect(haltedVal).toBeLessThan(65);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('GitHub Pages subpath (/ha-3d-floorplan/) hosting loads JS & hashed .glb models with ZERO 404s', async ({
  page
}) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  const failedResponses = [];
  const requestedPaths = [];

  page.on('response', (resp) => {
    const url = new URL(resp.url());
    if (url.protocol.startsWith('http')) {
      requestedPaths.push(url.pathname);
      if (resp.status() >= 400) {
        failedResponses.push(`${resp.status()} ${url.pathname}`);
      }
    }
  });

  await page.goto('/ha-3d-floorplan/');
  await page.waitForFunction(() => {
    const v = document.getElementById('demo-card')?.getViewer?.();
    return Boolean(v && v.debug().totalFramesRendered >= 1 && v.debug().triangles > 1000);
  }, { timeout: 3000 });

  // Switch across all 4 presets (sunny3br -> minimal2br -> blindtestA -> blindtestB) under subpath to verify zero 404s & zero console errors
  for (const [presetKey, expectedRooms] of [
    ['minimal2br', 5],
    ['blindtestA', 9],
    ['blindtestB', 9]
  ]) {
    await page.locator(`[data-preset="${presetKey}"]`).click();
    await page.waitForFunction((rooms) => {
      const v = document.getElementById('demo-card')?.getViewer?.();
      return Boolean(v && v.debug().rooms === rooms && v.debug().totalFramesRendered >= 1 && v.debug().triangles > 1000);
    }, expectedRooms, { timeout: 3000 });
  }

  // On blindtestB (currently active), verify 3 curtains & 3 climates; switch back to blindtestA to verify wall-switch fallback badge & zero --°C
  const card = page.locator('#demo-card');
  await expect(card.locator('[data-testid="pill-curtain"]')).toBeVisible();
  await page.locator('[data-preset="blindtestA"]').click();
  await page.waitForFunction(() => {
    const v = document.getElementById('demo-card')?.getViewer?.();
    return Boolean(v && v.metadata?.title?.includes('实测户型 A') && v.debug().totalFramesRendered >= 1);
  }, { timeout: 3000 });
  await expect(card.locator('[data-testid="pill-env"]')).toHaveCount(0);
  await expect(card.locator('[data-testid="fallback-badge"]')).toContainText('仅确认供电');

  expect(failedResponses).toEqual([]);
  expect(requestedPaths.every((p) => p.startsWith('/ha-3d-floorplan/'))).toBe(true);
  expect(requestedPaths.some((p) => p.endsWith('.glb') && p.startsWith('/ha-3d-floorplan/models/'))).toBe(true);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
