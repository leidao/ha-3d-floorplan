---
name: ha-3d-floorplan
description: Build, preview in 2D+3D, and safely deploy a Home Assistant 3D floorplan card via 15-line Chinese compact syntax (zero-.glb YAML) or .glb.
license: MIT
compatibility: Requires Node.js >= 20
---

# HA 3D Floorplan (`ha-3d-floorplan`)

零第三方依赖、隐私优先的 Home Assistant 3D 户型编译器与安全部署套件。
- 仓库：`https://github.com/leidao/ha-3d-floorplan`
- 样板间：`https://leidao.github.io/ha-3d-floorplan/`
- 在线工作台：`https://leidao.github.io/ha-3d-floorplan/?mode=studio`
- 自包含运行：`scripts/*.mjs` 与 `core/*.mjs` 仅用 Node.js >= 20 原生模块，单独复制到空目录即可跑。

## 双路线分流、安全红线与分步短卡
- **网页/手机端双路引导**：无法读写本机文件时不要甩命令行。已装 HA 的引导去在线工作台 `?mode=studio` 走 4 步复制粘贴，未装 HA 或想全自动的建议换用桌面 AI（豆包工作版 / Trae、DeepSeek 桌面端、Cursor 等）。
- **五条安全红线**：不索要 HA 密码、Token、GPS，墙控只配 `fallback` 不改纯无线，不全屋群开关试灯，新建独立测试页不改原首页，不改引擎源码。
- **按需读卡（做哪步只读哪张短卡）**：
  1. [`./steps/step1-layout.md`](./steps/step1-layout.md)：15 行中文语法、相对拼接、6 套底稿、5 句问卷与弹预览。
  2. [`./steps/step2-furniture.md`](./steps/step2-furniture.md)：贴墙摆家具、37 款预设、灯光简写与单房局部补丁。
  3. [`./steps/step3-ha-deploy.md`](./steps/step3-ha-deploy.md)：导脱敏设备、首选免 `.glb` 内联 YAML 与进阶 `.glb` 打包。
  4. [`./steps/common-mistakes.md`](./steps/common-mistakes.md)：国产与轻量 AI 常见 8 类报错速查。

## 首选：15 行极简中文户型语法（替代 300 行 JSON）
坐标系上北下南左西右东（`+X` 东、`-Y` 北、`+Y` 南），支持 `客厅东侧`、`主卧北侧(东对齐)` 相对拼接与 `靠北墙, 居中` 自动贴壁：
```text
标题: 阳光两居 | 层高: 2.8

[客厅] 位置: 0, 0 | 尺寸: 4.2x5.0 | 地面: 木地板
- 窗: 南墙, 居中, 宽2.4
- 门: 东墙, 偏北1.0, 宽0.9
- 家具: 三人沙发(靠西墙, 居中), 电视柜(靠东墙, 居中)

[主卧] 位置: 客厅东侧 | 尺寸: 3.6x4.2 | 地面: 木地板
- 窗: 南墙, 居中, 宽1.8
- 家具: 双人床(靠东墙, 居中), 衣柜(靠北墙, 居中)
```

## 零依赖脚本速查（`./scripts/`）
```bash
# 0. 本机环境探测（Git / Node / 剪贴板 / 浏览器与 HA 引导）
node scripts/detect-host-env.mjs --json

# 1. 手机拍房视频抽帧拼图
node scripts/extract-video-keyframes.mjs home.mp4 --out-dir ./.tmp/frames

# 2. 编译户型（支持 .txt 中文语法与 .json）并弹开 2D+3D 离线预览
node scripts/compile.mjs home.txt --out-dir ./build --stem my-home --auto-fix --open-preview

# 3. JSON 单房增量补丁（不重写整份 JSON）
node scripts/patch-floorplan.mjs floorplan.json --patch-json '{"room_furniture":{"master":[{"preset":"wardrobe_full","against":"E"}]}}' --compile --auto-fix --out-dir ./build --stem my-home --open-preview

# 4. 离线去噪实体清单、配墙控 fallback 并输出 YAML 片段
node scripts/analyze-entities.mjs entities.local.json --floorplan home.txt --out-bindings ./bindings.local.json --out-yaml ./build/bindings.yaml --out-md ./build/entity-guide.md

# 5. 进阶：打包独立 .glb 与防缓存静态目录并复制粘贴卡
node scripts/pack-ha-deploy.mjs --glb ./build/my-home.<hash8>.glb --bindings ./bindings.local.json --title "我的三维家" --out-dir ./ha-deploy-bundle --copy-card-yaml

# 6. 隐私凭据扫描
node scripts/privacy-check.mjs .
```

## 37 款内置预设 ID
- 客餐：`sofa_3seat`, `sofa_l_shape`, `coffee_table`, `tv_cabinet`, `tv_wall_cabinet`, `dining_table_4`, `dining_table_6`, `chair`, `sideboard_cabinet`, `shoe_cabinet`, `entry_bench`, `rug_rect`, `plant_potted`
- 卧书：`bed_double`, `bed_single`, `nightstand`, `wardrobe`, `wardrobe_full`, `wardrobe_sliding`, `desk`, `study_bookcase`, `bay_window_cushion`, `curtain_pelmet`
- 厨卫：`kitchen_counter`, `kitchen_l_counter`, `kitchen_u_counter`, `kitchen_wall_cabinet`, `kitchen_island`, `vanity`, `toilet`, `shower_glass`
- 家电：`fridge`, `washer`, `washer_dryer_tower`, `ac_wall_unit`, `ac_floor_unit`, `water_heater_wall`

## 深度参考手册（`./references/`）
- [`./references/templates-gallery.md`](./references/templates-gallery.md)：6 套户型模板与 6 套视觉主题图鉴。
- [`./references/ha-zero-to-one-install.md`](./references/ha-zero-to-one-install.md)：从 0 安装 HAOS 与 Docker 指南。
- [`./references/device-binding-guide.md`](./references/device-binding-guide.md)：实体去噪、墙控 `fallback` 与家电排障。
- [`./references/external-glb-contract.md`](./references/external-glb-contract.md)：外部 `.glb` 模型接入规范。
