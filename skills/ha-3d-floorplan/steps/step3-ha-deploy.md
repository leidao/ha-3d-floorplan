# 第 3 步：零密码导设备与免 `.glb` 挂进 HA (`step3-ha-deploy.md`)

## 1. 免密码引导用户导出脱敏设备清单
**严禁索要 HA 密码、Token 或定位！** 让用户点 HA 左侧 **「开发者工具 → 模板」**，清空左侧框并粘贴 `skills/ha-3d-floorplan/assets/export-ha-entities.jinja2`（或 6 行轻量版），把右侧 JSON 保存为 `entities.local.json`（暂不绑设备可跳过）。

## 2. 自动去噪、配墙控 `fallback` 并输出绑定 YAML
```bash
node skills/ha-3d-floorplan/scripts/analyze-entities.mjs entities.local.json \
  --floorplan home.txt \
  --out-bindings ./bindings.local.json \
  --out-yaml ./build/bindings.yaml \
  --out-md ./build/entity-guide.md
```
- 自动剔除指示灯、童锁等噪音，并把同房「智能灯 + 物理墙控」配成 `fallback` 防断电离线（不改纯无线开关、不全屋群开关试灯）。
- 若 `entity-guide.md` 剩少量看不出房间的开关，列精简表请用户一句话指派。

## 3. 首选推荐：免上传 `.glb` 内联卡片 YAML
v2.0 卡片支持直接把 `home.txt` 写进 `floorplan_text:`，浏览器自动编译并缓存到 IndexedDB，**无需上传 `.glb` 文件**！拼好以下配置并复制到剪贴板：
```yaml
type: custom:ha-3d-home-card
title: "我的三维家"
theme: "warm-ivory"
default_camera: top
ac_airflow: true # 可选：开启空调冷暖气流丝带
floorplan_text: |
  # 原样缩进 2 格粘贴 home.txt 内容
bindings:
  exclude_all_off: [] # 可填不参与一键全关的常亮设备
  # 粘贴 build/bindings.yaml 绑定（单设备支持 quick_actions 自定义按钮）
```
> **进阶保留（如需独立 `.glb`）**：先准备 `ha-3d-home-card.js`，再跑防缓存打包命令导出 `www/ha-3d-home` 并复制 `model_url` 配置：
```bash
node skills/ha-3d-floorplan/scripts/pack-ha-deploy.mjs \
  --glb ./build/my-home.<hash8>.glb \
  --bindings ./bindings.local.json \
  --title "我的三维家" \
  --out-dir ./ha-deploy-bundle --copy-card-yaml
```

## 4. 纯新手 3 步中文菜单挂进 HA（不碰原首页）
1. **装一次卡片**：在 HACS 添加自定义存储库 `https://github.com/leidao/ha-3d-floorplan`（类别选 Dashboard），或下载 `ha-3d-home-card.js` 放入 `/config/www/ha-3d-home/` 并在 **「设置 → 仪表盘 → ⋮ → 资源」** 登记为 JavaScript 模块。
2. **新建独立页**：在 **「设置 → 仪表盘 → + 添加仪表盘」** 新建 `三维家` 页面，绝不覆盖原首页。
3. **粘贴 YAML 生效**：进新页点右上角铅笔 **「编辑 → + 添加卡片 → 拉到底点 手动」**，清空原字粘贴第 3 步 YAML 保存即可。
- **10 秒复原**：删掉新建 `三维家` 页面（用 `.glb` 时再删 `www/ha-3d-home`）即无痕还原。
