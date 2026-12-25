# AI Agent 全自动执行手册 (`AGENT_START.md`)

本文件专为 AI 编程助手（Claude Code / Codex / Cursor / Antigravity / Windsurf / OpenClaw 等）设计。当用户把本仓库连同户型资料发给你时，请严格按以下 **Phase 0 → Phase 4** 顺序推进，**全程零 Token 索取、零破坏挂载、2~3 轮大白话完成交付**。

> 详细 Schema 与脚本参数亦可见 [`skills/ha-3d-floorplan/SKILL.md`](skills/ha-3d-floorplan/SKILL.md)。`skills/ha-3d-floorplan/scripts/` 下所有 `.mjs` 脚本均 **100% 零第三方依赖**（仅需 Node.js >= 20）。公开仓库主页：[`https://github.com/leidao/ha-3d-floorplan`](https://github.com/leidao/ha-3d-floorplan) · 在线 6×6 全矩阵 3D 样板间：[`https://leidao.github.io/ha-3d-floorplan/`](https://leidao.github.io/ha-3d-floorplan/) · 实拍图鉴：[`docs/templates-gallery.md`](docs/templates-gallery.md)。

---

## 硬性安全与体验红线（全程必守）

1. **零敏感凭据索取**：严禁向用户索要 Home Assistant 密码、Long-Lived Access Token、精确 GPS 经纬度或 `secrets.yaml`。
2. **严禁改物理墙控为纯无线模式**：遇到“智能灯 + 物理墙控开关”组合，一律使用本卡片原生支持的 `fallback` 绑定机制（详见 [`./skills/ha-3d-floorplan/references/device-binding-guide.md`](./skills/ha-3d-floorplan/references/device-binding-guide.md)），严禁擅自引导用户把墙壁开关改成断网即失控的“纯无线开关”。
3. **严禁全屋批量开关灯试探**：核对未知开关实体时，严禁批量全开/全关全屋灯光惊扰家人；每次必须征得用户同意后仅点动确认单路。
4. **严禁覆盖用户默认仪表盘**：部署进 HA 时必须新建独立测试仪表盘/视图挂载，并保留 `?v=<hash8>` 防缓存指纹与一键回滚脚本。
5. **严禁魔改渲染引擎源码**：所有户型定制一律通过声明式 `floorplan.json` + `compile.mjs` 完成。

---

## Phase 0：检查 Home Assistant 环境（未装 HA 时先引导安装）

先询问或确认用户是否已有运行中的 Home Assistant：
- **已有 HA**：直接跳至 Phase 1。
- **尚未安装 HA**：运行本机只读探测脚本，结合 [`./skills/ha-3d-floorplan/references/ha-zero-to-one-install.md`](./skills/ha-3d-floorplan/references/ha-zero-to-one-install.md) 给出最稳方案：
  ```bash
  node skills/ha-3d-floorplan/scripts/detect-host-env.mjs --json
  ```
  - 首选引导安装 **HAOS 虚拟机（强制 Bridged 桥接网络）**（Mac 用 UTM，Windows 用 VMware/VirtualBox/Hyper-V 外部交换机，小主机用 PVE 或直刷）；
  - 严禁劝新手在 Windows / macOS 的 Docker Desktop 里装 HA Core；仅在原生 Linux / 群晖 / 威联通 NAS 下才可备选 Docker HA Core（强制 `network_mode: host`）。

---

## Phase 1：先选户型底稿与视觉主题，再做三源多模态户型解析

1. **开工第一步：先给用户看图鉴挑户型底稿与视觉主题**：
   先打开 [`./skills/ha-3d-floorplan/references/templates-gallery.md`](./skills/ha-3d-floorplan/references/templates-gallery.md)（或 [`docs/templates-gallery.md`](docs/templates-gallery.md)），向用户简要列出内置的 **6 套中国主流住宅底稿**（`1br-compact.json` 48㎡ 单身公寓 / `2br-minimal.json` 68㎡ 极简两室 / `2br-compact-82sqm.json` 82㎡ 刚需南北两居 / `3br-sunny-through.json` 115㎡ 晴居三居 / `3br-l-living-120sqm.json` 120㎡ L 厅三居 / `4br-grand-142sqm.json` 142㎡ 四房大横厅）与 **6 套原创视觉主题**（`warm-ivory` 暖米白默认 / `midnight-gold` 流金夜幕 / `dusk-aurora` 暮紫星光 / `mint-fresh` 薄荷奶绿 / `obsidian-pro` 曜石黑 / `glass-minimal` 极简纯白 / `auto` 跟随明暗），让用户挑一套最接近的模板起步并选好心仪主题！

用户可能同时提供以下任意一种或多种资料，按“有啥用啥、多源互补”原则构建 `floorplan.json`：

1. **若有手机拍摄的全屋走动视频（`.mp4` / `.mov`）**：
   先运行零依赖抽帧拼图工具（macOS 自动调内置 `/usr/bin/swift` `AVFoundation` 并自动转正竖屏旋转；Linux/Windows 优先调 `ffmpeg`，无 `ffmpeg` 自动生成本地离线浏览器抽帧页）：
   ```bash
   node skills/ha-3d-floorplan/scripts/extract-video-keyframes.mjs <user-video.mp4> --out-dir ./.tmp/video-frames
   ```
   直接读取生成的 `.tmp/video-frames/keyframes-contact-sheet.jpg` 多宫格时间戳拼图，提取：
   - 房间之间的真实连通关系（推拉门 / 平开门 / 敞开垭口 / 飘窗台）；
   - 顶面真实灯具形态（吸顶主灯 `ceiling`、筒射灯 `spot`、暗藏灯带 `strip`、落地/阅读灯 `lamp`）；
   - 大家电与窗帘真实安装位置（壁挂空调 `ac_wall_unit` 设 `elevation_m: 2.25`、立柜圆柱空调 `ac_floor_unit`、洗烘叠放塔 `washer_dryer_tower`、壁挂热水器 `water_heater_wall`、双开/单开电动窗帘）。
2. **若有平面户型图**：提取房间多边形拓扑、指北针朝向 `north_deg`、外窗位置与参考开间尺寸。
3. **若有全屋定制平立面图 / 彩平图**：使用内置 37 款参数化家具与定制柜体预设（如玄关通顶鞋柜 `shoe_cabinet`、换鞋凳 `entry_bench`、餐边水吧柜 `sideboard_cabinet`、满墙电视柜 `tv_wall_cabinet`、一门到顶衣柜 `wardrobe_full`、双移门衣柜 `wardrobe_sliding`、L 型/U 型橱柜 `kitchen_l_counter` / `kitchen_u_counter` + 吊柜 `kitchen_wall_cabinet`、满墙书柜 `study_bookcase`、飘窗茶席垫 `bay_window_cushion` 等，支持 `against: "N"|"S"|"E"|"W"` 背靠墙向、`facing` 正面朝向与 `mirror: true` 左右镜像）逐一贴墙落位，并匹配 `floor_finish`（`wood` / `walnut_wood` / `tile` / `stone` / `rug`）。外部 `.glb` 接入契约见 [`./skills/ha-3d-floorplan/references/external-glb-contract.md`](./skills/ha-3d-floorplan/references/external-glb-contract.md)。

---

## Phase 2：两轮大白话校准 2D 蓝图并编译 `.glb`

1. **先跑 2D 拓扑校验与蓝图生成**：
   ```bash
   node skills/ha-3d-floorplan/scripts/compile.mjs floorplan.json --out-dir ./build --validate-only
   ```
2. 检查 `build/report.json`：
   - 若有 `E_ROOM_OVERLAP`、`W_NEAR_GAP`（`hint` 已直接算好对齐目标坐标）或 `W_FURNITURE_COLLISION`，立即按 `hint` 修正到 `ok: true`；
   - 核对 `summary.openings_resolved[]` 中每扇门的 `swings_into`（开向房间）与 `hinge_at`（合页世界坐标），以及 `build/floorplan.preview.svg` 上的家具正面箭头指示，确保门扇和柜门朝向 100% 准确。
3. 将生成的 **`build/floorplan.preview.svg`** 展示给用户确认：
   - 如果用户没给精确米数（例如只给了视频或无标尺图片），只需请用户用大白话报 **1 个已知基准尺寸**（例如“客厅东西面宽是 4.2 米”），写入 `calibration: { "room": "living", "edge": 0, "length": 4.2 }` 即可一键全屋等比缩放校准！
4. 用户点头确认 2D 布局无误后，正式编译带 8 位内容哈希的 3D 模型（产出 `build/my-home.preview.svg` 与 `build/my-home.<hash8>.glb`）：
   ```bash
   node skills/ha-3d-floorplan/scripts/compile.mjs floorplan.json --out-dir ./build --stem my-home
   ```

---

## Phase 3：零 Token 离线导出 HA 实体、自动去噪与生成 `bindings.local.json`

1. 请用户把 [`skills/ha-3d-floorplan/assets/export-ha-entities.jinja2`](skills/ha-3d-floorplan/assets/export-ha-entities.jinja2) 粘贴进 HA「开发者工具 → 模板」，把右侧输出的脱敏 JSON 保存或发回。
2. 运行实体去噪、配对与初稿绑定自动生成脚本（绑定格式 Schema 见 [`skills/ha-3d-floorplan/assets/bindings.schema.json`](skills/ha-3d-floorplan/assets/bindings.schema.json)）：
   ```bash
   node skills/ha-3d-floorplan/scripts/analyze-entities.mjs entities.local.json \
     --floorplan floorplan.json \
     --out-bindings ./bindings.local.json \
     --out-md ./build/entity-guide.md
   ```
   - 自动过滤掉 40%~50% 的指示灯、童锁、背光、`event.*`、`button.*` 噪音；
   - 自动把同房间的智能灯 `light.*` 与物理墙控 `switch.*` 配成 `{ entity, fallback, name }` 写入 `bindings.local.json` 初稿防断电假死；
   - 若有少量无语义 ID（如 `switch.xxx_on_p_2_1`），把 `entity-guide.md` 里的精简表格发给用户一句话指派房间，补全 `bindings.local.json`（不入公开 Git）。

---

## Phase 4：防缓存打包、独立仪表盘挂载与一句话增量热更

1. 确保本地已有卡片单文件 `ha-3d-home-card.js`（若仅安装了独立 Skill 无仓库 `node_modules`，可直接从官方 Release 直链下载：`curl -fsSL -L https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js -o ha-3d-home-card.js`；若在完整仓库根目录，亦可执行 `npm install && npm run build:card` 生成 `dist/ha-3d-home-card.js`）。
2. 运行防缓存部署打包脚本：
   ```bash
   node skills/ha-3d-floorplan/scripts/pack-ha-deploy.mjs \
     --glb ./build/my-home.<hash8>.glb \
     --bindings ./bindings.local.json \
     --title "我的三维家" \
     --out-dir ./ha-deploy-bundle
   ```
3. 按产出的 `./ha-deploy-bundle/lovelace-dashboard.yaml` 指引用户：
   - 将 `./ha-deploy-bundle/www/ha-3d-home` 放入 HA 的 `/config/www/ha-3d-home`；
   - 注册带 `?v=<hash8>` 参数的模块资源，并在**新建的独立测试仪表盘**粘贴卡片 YAML（手机 App 秒刷不卡旧缓存）；
   - 如需卸载，执行包内的 `rollback-ha-3d-home.sh` 即可 10 秒无痕回滚。

### 后期一句话增量维护协议（5 秒热更）
日后用户家里发生局部变动（如“书房新加了一盏台灯”、“主卧换了一台新空调”、“客厅添了一个餐边柜”）：
- 只增量修改 `floorplan.json` 对应房间条目或 `bindings.local.json` 对应槽位；
- 重跑 `compile.mjs` + `pack-ha-deploy.mjs`；
- 替换 `/config/www/ha-3d-home/` 内新哈希 `.glb` 并把卡片 YAML 中的 `model_url` 更新为新的 `?v=<new_hash8>` 即可立即生效，全屋其余配置零返工。
