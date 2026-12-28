---
name: ha-3d-floorplan
description: Build, calibrate, patch, preview offline in 2D+3D, and safely deploy a warm-minimalist 3D Home Assistant floorplan card and deterministic glTF 2.0 (.glb) model from floorplan images, video walkthroughs, or plain-Chinese answers. Beginner & domestic-LLM friendly.
license: MIT
compatibility: Requires Node.js >= 20
---

# HA 3D Floorplan (`ha-3d-floorplan`)

零第三方依赖、隐私优先的 Home Assistant 暖米白 3D 户型编译器与安全部署套件（仓库：[`https://github.com/leidao/ha-3d-floorplan`](https://github.com/leidao/ha-3d-floorplan) · 样板间：[`https://leidao.github.io/ha-3d-floorplan/`](https://leidao.github.io/ha-3d-floorplan/)）。
**自包含铁律**：`scripts/*.mjs` 100% 仅使用 Node.js >= 20 原生内置模块，单独复制本目录到空文件夹即可运行。

## 核心红线与按需分步短卡（做哪步只读哪张短卡！）
- **网页/手机纯聊天框诚实告知**：若当前环境无法读写用户本机文件或执行本地命令，立刻停下，用 3 句大白话引导用户换用能操作本地文件的桌面 AI（如内置豆包的 Trae、Cursor 等），严禁硬吐大段命令。
- **五条安全红线**：① 严禁索要 HA 密码/Token/精确 GPS；② 物理墙控一律配 `fallback`，严禁改纯无线开关；③ 严禁全屋批量开关灯试探；④ 必须新建独立测试仪表盘，绝不覆盖原首页；⑤ 严禁改动引擎源码。
- **渐进式短卡导航（`./steps/`）**：
  1. [`./steps/step1-layout.md`](./steps/step1-layout.md)：选 6 套底稿、看图 vs 纯文本 5 句问卷、`rect`/`wall` 简写与弹浏览器预览。
  2. [`./steps/step2-furniture.md`](./steps/step2-furniture.md)：家具 `against` 免坐标贴内壁、灯光自动居中与 `patch-floorplan.mjs` 单房补丁。
  3. [`./steps/step3-ha-deploy.md`](./steps/step3-ha-deploy.md)：离线导脱敏实体、`--copy-card-yaml` 自动写剪贴板与纯新手 3 步菜单指引。
  4. [`./steps/common-mistakes.md`](./steps/common-mistakes.md)：国产/轻量 AI 最高频 8 个报错对照表。

## 零依赖脚本速查（`./scripts/`）
```bash
# 0. 本机环境与零环境自举探测（含无 Git 下 zip 方案、Node 安装命令、剪贴板/浏览器工具）
node scripts/detect-host-env.mjs --json

# 1. 手机拍房视频零依赖抽帧拼图
node scripts/extract-video-keyframes.mjs home.mp4 --out-dir ./.tmp/frames

# 2. 编译户型（支持简写、--auto-fix 自动纠偏、3 行中文短报错、--open-preview 弹离线 2D+3D 预览页）
node scripts/compile.mjs floorplan.json --out-dir ./build --stem my-home --auto-fix --open-preview

# 3. 按单房间增量打补丁（严禁重写整份 JSON 丢房间！）
node scripts/patch-floorplan.mjs floorplan.json --patch-json '{"room_furniture":{"master":[{"preset":"wardrobe_full","against":"E"}]}}' --compile --auto-fix --out-dir ./build --stem my-home --open-preview

# 4. 离线实体去噪与物理墙控 fallback 自动配对
node scripts/analyze-entities.mjs entities.local.json --floorplan floorplan.json --out-bindings ./bindings.local.json --out-md ./build/entity-guide.md

# 5. 防缓存打包 + 生成纯净粘贴卡与新手 3 步指南 + 自动写入剪贴板
node scripts/pack-ha-deploy.mjs --glb ./build/my-home.<hash8>.glb --bindings ./bindings.local.json --title "我的三维家" --out-dir ./ha-deploy-bundle --copy-card-yaml

# 6. 隐私凭据安全扫描
node scripts/privacy-check.mjs .
```

## 内置 37 款参数化家具/定制柜/家电预设 ID（支持 `against: "N"|"S"|"E"|"W"` 免 `x,y` 贴墙与 `mirror: true`）
- **软装家具 (20)**：`sofa_3seat`, `sofa_l_shape`, `coffee_table`, `tv_cabinet`, `dining_table_4`, `dining_table_6`, `bed_double`, `bed_single`, `nightstand`, `wardrobe`, `desk`, `chair`, `kitchen_counter`, `fridge`, `washer`, `vanity`, `toilet`, `shower_glass`, `rug_rect`, `plant_potted`
- **全屋定制 (13)**：`shoe_cabinet`, `entry_bench`, `sideboard_cabinet`, `tv_wall_cabinet`, `wardrobe_full`, `wardrobe_sliding`, `kitchen_l_counter`, `kitchen_u_counter`, `kitchen_wall_cabinet` (离地1.55m), `kitchen_island`, `study_bookcase`, `bay_window_cushion`, `curtain_pelmet` (离地2.58m)
- **大家电 (4)**：`ac_wall_unit` (离地2.25m), `ac_floor_unit`, `washer_dryer_tower`, `water_heater_wall` (离地1.35m)

## 深度排障参考手册（`./references/`，按需查阅）
- [`./references/templates-gallery.md`](./references/templates-gallery.md)：6 套中国主流户型模板（48㎡~142㎡）与 6 套视觉主题图鉴。
- [`./references/ha-zero-to-one-install.md`](./references/ha-zero-to-one-install.md)：HAOS 桥接虚拟机与 Linux/NAS Host Docker 从 0 安装指南。
- [`./references/device-binding-guide.md`](./references/device-binding-guide.md)：1,000+ 实体去噪、物理墙控 `fallback` 铁律与多品牌家电避坑。
- [`./references/external-glb-contract.md`](./references/external-glb-contract.md)：外部 Blender / Sweet Home 3D `.glb` 接入 `ha3dHome` 元数据契约。
