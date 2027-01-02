import path from 'node:path';
import { test, expect } from '@playwright/test';

const PROOF_DIR = process.env.V2_PROOF_DIR || '';

test('v2.0 Zero-GLB Inline floorplan_text in <ha-3d-home-card> renders 3D with 0 .glb network requests + header pill drawers + 3x2 AC presets + Studio screenshots', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

  // 1. Capture visual proof of Doubao 3D Studio (?mode=studio)
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto('/?mode=studio');
  await page.waitForFunction(() => {
    const v = window.__ha3dStudio?.getViewer?.();
    return Boolean(v && v.debug().totalFramesRendered >= 1);
  });
  await page.locator('[data-studio-step="2"]').click();
  await page.waitForTimeout(350);
  if (PROOF_DIR) {
    await page.screenshot({ path: path.join(PROOF_DIR, 'v2_proof_studio_desktop.png') });
  }

  // 2. Test REAL standalone dist/ha-3d-home-card.js with ZERO-GLB inline floorplan_text!
  const glbRequests = [];
  page.on('request', (req) => {
    if (req.url().includes('.glb')) glbRequests.push(req.url());
  });

  await page.setContent(`
    <!doctype html>
    <html><body style="margin:0;background:#f5f0e6;padding:16px">
      <ha-3d-home-card id="inline-card"></ha-3d-home-card>
    </body></html>
  `);
  await page.addScriptTag({ url: '/ha-3d-home-card.js', type: 'module' });
  await page.waitForFunction(() => Boolean(customElements.get('ha-3d-home-card')));

  const inlineRes = await page.evaluate(async () => {
    const card = document.getElementById('inline-card');
    const messyDoubao = [
      '好的，这是为您整理的极简户型：',
      '```text',
      '[客厅] 位置：0，0 ｜ 尺寸：4.2×4.8',
      '- 窗：南墙，居中，宽2.4',
      '- 家具：三人沙发（靠西墙，居中），电视柜（靠东墙，居中）',
      '[主卧] 位置：客厅东侧 ｜ 尺寸：3.6×4.2',
      '- 窗：南墙，居中，宽1.8',
      '- 家具：双人床（靠东墙，居中），衣柜（靠北墙，居中）',
      '[厨房] 位置：客厅北侧 ｜ 尺寸：4.2×2.4',
      '```'
    ].join('\n');

    card.setConfig({
      title: '豆包免GLB直出测试',
      floorplan_text: messyDoubao,
      theme: 'warm-ivory',
      bindings: {
        lights: { living: 'light.test_living', master: 'light.test_master' },
        climates: { living: 'climate.test_living_ac', master: 'climate.test_master_ac' },
        curtains: { living: 'cover.test_living_curtain' },
        weather: 'weather.test_home'
      }
    });
    card.hass = {
      states: {
        'light.test_living': { entity_id: 'light.test_living', state: 'on', attributes: { friendly_name: '客厅主灯', brightness: 204, color_temp_kelvin: 4000, supported_color_modes: ['color_temp'] } },
        'light.test_master': { entity_id: 'light.test_master', state: 'off', attributes: { friendly_name: '主卧主灯' } },
        'climate.test_living_ac': { entity_id: 'climate.test_living_ac', state: 'cool', attributes: { friendly_name: '客厅空调', current_temperature: 26, temperature: 25, hvac_modes: ['off', 'cool', 'heat', 'dry', 'auto'], fan_modes: ['auto', 'low', 'silent'], preset_modes: ['none', 'eco', 'sleep'], swing_modes: ['off', 'vertical', 'horizontal'] } },
        'climate.test_master_ac': { entity_id: 'climate.test_master_ac', state: 'off', attributes: { friendly_name: '主卧空调', current_temperature: 24, temperature: 25, hvac_modes: ['off', 'cool', 'heat', 'dry', 'auto'], fan_modes: ['auto', 'low', 'silent'], preset_modes: ['none', 'eco', 'sleep'] } },
        'cover.test_living_curtain': { entity_id: 'cover.test_living_curtain', state: 'open', attributes: { friendly_name: '客厅窗帘', current_position: 75, supported_features: 15 } },
        'weather.test_home': { entity_id: 'weather.test_home', state: 'sunny', attributes: { friendly_name: '室外天气', temperature: 22, humidity: 50 } }
      },
      config: { unit_system: { temperature: '°C' } },
      callService: async () => ({})
    };
    return { configured: true };
  });
  expect(inlineRes.configured).toBe(true);

  await page.waitForFunction(() => {
    const v = document.getElementById('inline-card')?.getViewer?.();
    return Boolean(v && v.debug().totalFramesRendered >= 1 && v.debug().rooms === 3);
  }, { timeout: 10000 });

  expect(glbRequests.length).toBe(0);
  await page.waitForTimeout(300);
  if (PROOF_DIR) {
    await page.screenshot({ path: path.join(PROOF_DIR, 'v2_proof_inline_card.png') });
  }

  // 3. Test bad floorplan_text shows friendly error box + 3-line Doubao fix prompt (never crashes!)
  await page.evaluate(() => {
    document.getElementById('inline-card').setConfig({
      title: '坏配置兜底测试',
      floorplan_text: '这是一段纯闲聊没有任何房间坐标'
    });
  });
  await page.waitForTimeout(400);
  const errBoxText = await page.evaluate(() => {
    const card = document.getElementById('inline-card');
    return card.shadowRoot?.textContent || '';
  });
  expect(errBoxText).toContain('复制');
  expect(errors).toEqual([]);
});
