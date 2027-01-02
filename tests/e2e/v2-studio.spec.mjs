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

async function sampleStudioCanvasOpaqueRatio(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="studio-3d-host"] canvas');
    if (!canvas || !canvas.width || !canvas.height) return 0;
    const w = 240;
    const h = 180;
    const probe = document.createElement('canvas');
    probe.width = w;
    probe.height = h;
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    let opaque = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 180) opaque++;
    }
    return opaque / (w * h);
  });
}

test('v2.0 Doubao 3D Studio: ?mode=studio lazy load, 15-line messy Doubao paste, error-safe 3D retention, 2D tweak & Undo/Redo, entity matching, zero-upload YAML + .glb download, and 6x6 showcase roundtrip', async ({
  page
}) => {
  const { consoleErrors, pageErrors } = collectErrors(page);

  // 1. Direct ?mode=studio entry lazy-loads Studio with 0 errors
  await page.setViewportSize({ width: 1360, height: 860 });
  await page.goto('/?mode=studio');

  await expect(page.locator('[data-testid="studio-app"]')).toBeVisible();
  await expect(page.locator('#showcase-shell')).toBeHidden();

  await page.waitForFunction(() => {
    const v = window.__ha3dStudio?.getViewer?.();
    return Boolean(v && v.debug().totalFramesRendered >= 1);
  });
  expect(await sampleStudioCanvasOpaqueRatio(page)).toBeGreaterThan(0.1);

  // Step 1 two-step prompts copy cleanly
  await page.locator('[data-testid="copy-step1-prompt"]').click();
  const copiedStep1 = await page.evaluate(() => window.__ha3dStudio.lastCopiedText);
  expect(copiedStep1).toContain('上北下南');

  // 2. Switch to Step 2 and paste a 15-line Doubao reply with Chinese chit-chat + code fence + full-width punctuation
  await page.locator('[data-studio-step="2"]').click();
  const doubaoMessy15Lines = [
    '好的！我已经根据您上传的户型图，帮您核对并算好了每个房间的坐标与尺寸：',
    '```text',
    '[客厅] 位置：0，0 ｜ 尺寸：4.2×4.8',
    '[餐厅] 位置：0，-2.6 ｜ 尺寸：4.2×2.6',
    '[厨房] 位置：4.2，-2.6 ｜ 尺寸：2.4×2.6',
    '[主卧] 位置：4.2，0 ｜ 尺寸：3.6×3.6',
    '[书房] 位置：4.2，3.6 ｜ 尺寸：3.6×2.6',
    '[次卧] 位置：-3.2，0 ｜ 尺寸：3.2×3.4',
    '[卫生间] 位置：-3.2，-2.6 ｜ 尺寸：2.2×2.6',
    '[过道] 位置：-1.0，-2.6 ｜ 尺寸：1.0×2.6',
    '[南阳台] 位置：0，4.8 ｜ 尺寸：4.2×1.4',
    '```',
    '',
    '以上就是整套 9 个空间的极简户型数据，您可以直接粘贴进工作台看 3D 效果，哪里需要调整随时告诉我！',
    '祝您装修顺利！'
  ].join('\n');

  const inputBox = page.locator('[data-testid="studio-input-textarea"]');
  await inputBox.fill(doubaoMessy15Lines);

  // Wait for 220ms debounce + 2D SVG & 3D WebGL sync
  await page.waitForFunction(() => {
    const svgRooms = document.querySelectorAll('[data-testid="studio-2d-host"] svg [data-room-id]').length;
    const viewerRooms = window.__ha3dStudio?.getViewer?.()?.debug()?.rooms || 0;
    return svgRooms === 9 && viewerRooms === 9;
  });

  await expect(page.locator('[data-testid="studio-error-card"]')).toBeHidden();
  const savedDraft = await page.evaluate(() => localStorage.getItem('studio_last_good_v2'));
  expect(savedDraft).toContain('客厅');
  expect(await sampleStudioCanvasOpaqueRatio(page)).toBeGreaterThan(0.12);

  // 3. Paste invalid text -> diagnostic card + 3-line fix prompt pops up while last good 3D stays alive!
  await inputBox.fill('这是一段没有任何房间坐标的普通聊天文字');
  await expect(page.locator('[data-testid="studio-error-card"]')).toBeVisible({ timeout: 2500 });
  await expect(page.locator('[data-testid="copy-fix-prompt-btn"]')).toBeVisible();

  await page.locator('[data-testid="copy-fix-prompt-btn"]').click();
  const fixPromptText = await page.evaluate(() => window.__ha3dStudio.lastCopiedText);
  expect(fixPromptText.split('\n').length).toBeLessThanOrEqual(4);
  expect(await sampleStudioCanvasOpaqueRatio(page)).toBeGreaterThan(0.12);
  const retainedRooms = await page.evaluate(() => window.__ha3dStudio.getViewer().debug().rooms);
  expect(retainedRooms).toBe(9);

  // Restore valid draft and test 2D room resize, Escape drag cleanup, quick-add furniture + 90-deg rotation + Undo/Redo
  await inputBox.fill(doubaoMessy15Lines);
  await expect(page.locator('[data-testid="studio-error-card"]')).toBeHidden({ timeout: 2500 });

  // Test Escape interrupted-drag cleanup (zero orphan ghost elements, zero unintended mutation)
  const eastHandle = page.locator('[data-testid="studio-2d-host"] svg [data-resize-edge="E"]');
  const handleBox = await eastHandle.boundingBox();
  expect(handleBox).not.toBeNull();
  const textBeforeCancel = await inputBox.inputValue();
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + 35, handleBox.y + handleBox.height / 2, { steps: 3 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  const ghostChildrenAfterEsc = await page.evaluate(
    () => document.querySelector('[data-testid="studio-2d-host"] svg [data-drag-ghost]')?.children?.length || 0
  );
  expect(ghostChildrenAfterEsc).toBe(0);
  expect(await inputBox.inputValue()).toBe(textBeforeCancel);

  await page.locator('[data-add-furn="sofa_3seat"]').click();
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="studio-2d-host"] svg [data-furniture-id]').length >= 1
  );
  await expect(page.locator('[data-testid="furn-rotate-90"]')).toBeEnabled();
  await page.locator('[data-testid="furn-rotate-90"]').click();

  await expect(page.locator('[data-testid="studio-undo-btn"]')).toBeEnabled();
  await page.locator('[data-testid="studio-undo-btn"]').click();
  await expect(page.locator('[data-testid="studio-redo-btn"]')).toBeEnabled();
  await page.locator('[data-testid="studio-redo-btn"]').click();

  // 4. Click Doubao Chinese correction prompt button ("南北颠倒")
  await page.locator('[data-testid="fix-issue-north_south"]').click();
  await expect(page.locator('[data-testid="correction-prompt-box"]')).toBeVisible();
  const corrText = await page.locator('[data-testid="correction-prompt-box"]').inputValue();
  expect(corrText).toContain('南北');
  expect(corrText).toContain('[客厅]');

  // 5. Step 3: Paste simulated desensitized HA entities JSON -> auto-matches rooms
  await page.locator('[data-studio-step="3"]').click();
  const mockHaEntities = JSON.stringify({
    entities: [
      {
        entity_id: 'light.demo_living_ceiling',
        name: '客厅主灯',
        area: '客厅',
        domain: 'light',
        device_class: '',
        supported_features: 0
      },
      {
        entity_id: 'climate.demo_living_ac',
        name: '客厅空调',
        area: '客厅',
        domain: 'climate',
        device_class: '',
        supported_features: 1
      },
      {
        entity_id: 'cover.demo_balcony_curtain',
        name: '南阳台电动纱帘',
        area: '南阳台',
        domain: 'cover',
        device_class: 'curtain',
        supported_features: 15
      },
      {
        entity_id: 'light.demo_master_ceiling',
        name: '主卧吸顶灯',
        area: '主卧',
        domain: 'light',
        device_class: '',
        supported_features: 0
      },
      {
        entity_id: 'sensor.demo_living_temp',
        name: '客厅温度计',
        area: '客厅',
        domain: 'sensor',
        device_class: 'temperature',
        supported_features: 0
      }
    ]
  });

  await page.locator('[data-testid="ha-entities-textarea"]').fill(mockHaEntities);
  await expect(page.locator('[data-testid="matched-entity-list"] [data-entity-row]')).toHaveCount(5);
  await expect(page.locator('[data-testid="entity-match-summary"]')).toContainText('已绑定 5 台');
  await page.locator('[data-testid="preview-bindings-3d-btn"]').click();

  // 6. Step 4: One-click zero-upload YAML + pure-JS binary .glb download
  await page.locator('[data-studio-step="4"]').click();
  await page.locator('[data-testid="copy-zero-glb-yaml-btn"]').click();

  const yamlOut = await page.locator('[data-testid="zero-glb-yaml-box"]').inputValue();
  expect(yamlOut).toContain('type: custom:ha-3d-home-card');
  expect(yamlOut).toContain('floorplan_text: |');
  expect(yamlOut).toContain('[客厅]');
  expect(yamlOut).toContain('light.demo_living_ceiling');
  expect(yamlOut).toContain('climate.demo_living_ac');

  // Verify pure-JS .glb download produces valid glTF 2.0 binary magic header ("glTF")
  await page.locator('[data-testid="advanced-glb-export"] summary').click();
  const downloadPromise = page.waitForEvent('download');
  await page.locator('[data-testid="download-glb-btn"]').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^my-home\.[a-f0-9]{8}\.glb$/);
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const glbBuf = Buffer.concat(chunks);
  expect(glbBuf.subarray(0, 4).toString('ascii')).toBe('glTF');

  // 7. Mobile < 768px adaptation: hides 2D drag panel, shows gentle hint, keeps 3D & copy usable
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('[data-testid="studio-2d-pane"]')).toBeHidden();
  await expect(page.locator('[data-testid="mobile-2d-hint"]')).toBeVisible();
  await expect(page.locator('[data-testid="studio-3d-host"]')).toBeVisible();

  // 8. Switch back to 6x6 Showcase -> zero regression!
  await page.setViewportSize({ width: 1360, height: 860 });
  await page.locator('[data-testid="back-to-showcase-btn"]').click();
  await expect(page.locator('#showcase-shell')).toBeVisible();
  await expect(page.locator('[data-testid="studio-shell"]')).toBeHidden();

  await page.waitForFunction(() => {
    const v = document.getElementById('demo-card')?.getViewer?.();
    return Boolean(v && v.debug().totalFramesRendered >= 1 && v.debug().triangles > 1000);
  });

  // Switch preset in 6x6 showcase & re-enter Studio via top-bar button
  await page.locator('[data-preset="minimal2br"]').click();
  await page.waitForFunction(() => document.getElementById('demo-card')?.getViewer?.()?.debug()?.rooms === 5);

  await page.locator('[data-testid="open-studio-btn"]').click();
  await expect(page.locator('[data-testid="studio-app"]')).toBeVisible();

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
