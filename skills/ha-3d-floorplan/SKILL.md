---
name: ha-3d-floorplan
description: Build, calibrate, and safely deploy a warm-minimalist 3D interactive Home Assistant floorplan card and deterministic glTF 2.0 (.glb) model from any combination of a 2D floorplan image, custom cabinetry drawing, home walkthrough video, spoken dimensions, and an offline redacted HA entity dump. Also guides zero-to-one Home Assistant installation when the user has no HA instance yet.
license: MIT
compatibility: Requires Node.js >= 20
---

# HA 3D Floorplan (`ha-3d-floorplan`)

零外部依赖、隐私优先的 Home Assistant 暖米白 3D 交互户型编译器、多模态建房流水线与安全部署工具集（仓库主页：[`https://github.com/leidao/ha-3d-floorplan`](https://github.com/leidao/ha-3d-floorplan) · 在线 6×6 全矩阵 3D 样板间：[`https://leidao.github.io/ha-3d-floorplan/`](https://leidao.github.io/ha-3d-floorplan/) · 一行安装：`npx skills add leidao/ha-3d-floorplan`）。
**硬性自包含边界**：`scripts/` 下全部 `.mjs` 脚本 **100% 仅依赖 Node.js >= 20 原生内置模块**，单独复制 `skills/ha-3d-floorplan/` 到无 `node_modules` 的空目录即可完整运行。

---

## 全流程阶段协议（Phase 0 → Phase 4）

### Phase 0：宿主机探测与 HA 从 0 安装（仅当用户尚未安装 HA 时触发）
- 运行只读环境探测，并详细阅读 [`./references/ha-zero-to-one-install.md`](./references/ha-zero-to-one-install.md)：
  ```bash
  node scripts/detect-host-env.mjs --json
  ```
- 首选推荐 **HAOS 虚拟机（强制 Bridged 桥接网卡）**（Mac 用 UTM，Windows 用 VMware/VirtualBox/Hyper-V 外部虚拟交换机，小主机用 PVE 或直刷）；严禁推荐新手在 Windows/macOS Docker Desktop 跑 HA Core（虚拟 NAT 阻断局域网 mDNS 设备发现且无 Supervisor/自动全量备份）；仅原生 Linux / 群晖 / 威联通 NAS 可备选 Docker HA Core（强制 `network_mode: host`）。

### Phase 1：先选户型底稿与主题风格，再做三源多模态融合建模
- **开工第一步**：先查阅 [`./references/templates-gallery.md`](./references/templates-gallery.md)，给用户展示 [`assets/templates/`](assets/templates/) 下的 **6 套中国主流户型底稿**（`1br-compact.json` 48㎡ 单身公寓、`2br-minimal.json` 68㎡ 极简两室、`2br-compact-82sqm.json` 82㎡ 刚需两居、`3br-sunny-through.json` 115㎡ 晴居三居、`3br-l-living-120sqm.json` 120㎡ L 厅三居、`4br-grand-142sqm.json` 142㎡ 四房大横厅）与 **6 套视觉主题**（`warm-ivory` / `midnight-gold` / `dusk-aurora` / `mint-fresh` / `obsidian-pro` / `glass-minimal` / `auto`），请用户选定起步底稿与主题风格。
- **绝不修改 3D 渲染引擎源码**，统一通过声明式 `floorplan.json`（Schema 见 [`assets/floorplan.schema.json`](assets/floorplan.schema.json)）融合三类输入：
1. **平面户型图** → 确定房间多边形（单位米 `units: "m"`, `x` 向东, `y` 向南）、朝向 `north_deg` 与门窗墙段比例；
2. **全屋定制图 / 彩平图** → 使用内置 **37 款参数化家具与定制柜体预设**（玄关鞋柜 `shoe_cabinet`、换鞋凳 `entry_bench`、餐边水吧柜 `sideboard_cabinet`、满墙电视柜 `tv_wall_cabinet`、一门到顶衣柜 `wardrobe_full`、移门衣柜 `wardrobe_sliding`、L 型/U 型橱柜 `kitchen_l_counter` / `kitchen_u_counter`、厨房吊柜 `kitchen_wall_cabinet`、岛台 `kitchen_island`、满墙书柜 `study_bookcase`、飘窗茶席垫 `bay_window_cushion`、窗帘盒 `curtain_pelmet` 等）贴墙落位，设置 `floor_finish`（`wood` / `walnut_wood` / `tile` / `stone` / `rug`）；
   - **空间连通与门窗零踩坑约定**：
     - `type: "bay"` 飘窗房间与相邻主房间之间的共享边**会自动打通敞开**并联动采光，**无需**再额外声明 `type: "open"` 垭口；
     - `type: "open"` 敞开垭口可省略 `width`（或填 `"width": "full"`），自动打通整段共享墙；
     - 两房间共享内墙的 `offset` 恒沿自然读图方向测量（**水平墙自西向东 `x` 递增，竖直/斜墙自北向南 `y` 递增**，与 `rooms[]` 书写先后无关）；
     - 门洞 `between: [roomA, roomB]` 中，`in-*` 恒朝 `roomA` 内开、`out-*` 恒朝 `roomB` 开；更推荐直接填写语义字段 `"swing_into": "<目标房间id>"` 与 `"hinge_side": "W"|"E"|"N"|"S"`！
   - **家具朝向与左右镜像约定**：
     - `rot_deg: 0` 时家具**背靠北墙（`-Y/-Z`）、正面朝南（`+Y/+Z`）**；
     - 可直接填 `"against": "N"|"S"|"W"|"E"`（背靠哪面墙：`"N"→0°, "S"→180°, "W"→-90°, "E"→90°`）或 `"facing": "S"|"N"|"E"|"W"`（正面朝哪边）；
     - 对 L 型沙发 `sofa_l_shape`、L/U 型橱柜等非对称家具，设置 `"mirror": true` 即可一键左右翻转贵妃榻或转角侧翼！
   - **底图半透明叠底像素比例校准（`source.calib`）**：
     ```json
     "source": {
       "image": "./floorplan-ref.png",
       "calib": { "image_px": [1600, 1900], "origin_px": [260, 380], "px_per_m": 130, "opacity": 0.38 }
     }
     ```
3. **手机拍房走动视频（`.mp4` / `.mov`）** → 先运行零依赖跨平台抽帧拼图工具：
   ```bash
   node scripts/extract-video-keyframes.mjs <walkthrough.mp4> --out-dir ./.tmp/keyframes
   ```
   读取生成的 `keyframes-contact-sheet.jpg` 多宫格带时间戳拼图，反推或校准房间门洞连通方式、顶面真实吸顶灯/射灯/灯带、壁挂空调（`ac_wall_unit`, `elevation_m: 2.25`）/ 立柜圆柱空调（`ac_floor_unit`）/ 洗烘塔（`washer_dryer_tower`）/ 壁挂热水器（`water_heater_wall`）及窗帘位置。
4. **若用户已有 Blender / Sweet Home 3D / CAD 导出的外部 `.glb` 模型**：按 [`./references/external-glb-contract.md`](./references/external-glb-contract.md) 校验或构造 `ha3dHome` sidecar 元数据（支持 `cutHeight` 自动削去封闭天花板，或无元数据零配置安全降级）。

### Phase 2：两段式确认 —— 先看 `<stem>.preview.svg` 校准尺寸与朝向，再编译哈希 `.glb`
1. 先跑拓扑校验与 2D 蓝图（正方形居中画幅，`qlmanage -t` 不裁边，自带家具正面箭头与简称标签）：
   ```bash
   node scripts/compile.mjs floorplan.json --out-dir ./build --validate-only
   ```
2. 按 `report.json` 的 `hint` 清零错误或缝隙警告，并检查 `summary.openings_resolved[]` 中每扇门的 `swings_into` 与 `hinge_at` 坐标；若无标尺，请用户用大白话报 **1 个已知真实开间长度**写入 `calibration: { "room": "living", "edge": 0, "length": 4.2 }` 自动全局等比缩放。
3. 用户确认 `floorplan.preview.svg` 房间排布、面积、门向与家具正面箭头无误后，编译带 8 位内容哈希的 `.glb`（产出单一 `my-home.preview.svg` 与 `my-home.<hash8>.glb`）：
   ```bash
   node scripts/compile.mjs floorplan.json --out-dir ./build --stem my-home
   ```

### Phase 3：零 Token 离线导实体、去噪与自动生成 `bindings.local.json`
1. **严禁索要 HA 密码、Long-Lived Access Token、精确 GPS 经纬度或 `secrets.yaml`**！引导用户在 HA「开发者工具 → 模板」粘贴 [`assets/export-ha-entities.jinja2`](assets/export-ha-entities.jinja2) 导出脱敏 JSON，并用隐私扫描核验：
   ```bash
   node scripts/privacy-check.mjs --allow-custom-entities entities.local.json
   ```
2. 运行去噪、自动配对与 `bindings.local.json` 初稿生成脚本（Schema 见 [`assets/bindings.schema.json`](assets/bindings.schema.json)，示例见 [`assets/bindings.example.json`](assets/bindings.example.json)，六大避坑细则必读 [`./references/device-binding-guide.md`](./references/device-binding-guide.md)）：
   ```bash
   node scripts/analyze-entities.mjs entities.local.json \
     --floorplan floorplan.json \
     --out-bindings ./bindings.local.json \
     --out-md ./build/entity-guide.md
   ```
   - 自动滤除 40%~50% 的 `event.*`/`button.*`/指示灯/背光/童锁/蜂鸣器噪音；
   - 自动将同房间智能灯 `light.*` 与物理墙控 `switch.*` 配对为 `{ "entity": "light.xxx", "fallback": "switch.yyy", "name": "..." }`（当物理墙控断电导致灯带 `unavailable` 时，卡片无缝回退控制墙控供电并提示 `仅确认供电 · 调光待灯带上线`；**严禁擅自将物理墙控改成断网失控的纯无线开关**！）；
   - 对剩余模糊开关 ID 生成三步确认表，**严禁批量群开群关全屋灯光**，每次仅在用户同意后点动确认单路。

### Phase 4：防缓存打包、双轨零破坏挂载与一句话增量维护
若脱离主仓库独立运行本 Skill，先从官方 Release 直链下载预编译单文件卡片（或在完整仓库根目录执行 `npm install && npm run build:card`）：
```bash
curl -fsSL -L https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js -o ha-3d-home-card.js
```
运行一键部署打包脚本，为所有 JS / GLB URL 自动附加 `?v=<hash8>` 版本指纹（解决 HA 手机 App WebView 死缓存不刷新坑）：
```bash
node scripts/pack-ha-deploy.mjs --glb ./build/my-home.<hash8>.glb --bindings ./bindings.local.json --title "我的三维家" --out-dir ./ha-deploy-bundle
```
- **零破坏独立挂载**：将 `www/ha-3d-home` 放入 `/config/www/ha-3d-home`，在**新建的独立测试仪表盘**挂载 `custom:ha-3d-home-card`（或零 HACS Webpage 卡片指向 `/local/ha-3d-home/index.html?v=<hash8>`），**绝不覆盖用户默认首页仪表盘**。
- **10 秒回滚**：执行产出的 `rollback-ha-3d-home.sh` 并删除新建测试仪表盘即可无痕恢复。
- **后期一句话增量维护**：添置新灯具/空调或改动单个柜体时，仅增量编辑 `floorplan.json` 或 `bindings.local.json`，重跑 `compile.mjs` + `pack-ha-deploy.mjs` 更新 `?v=<new_hash8>` 即可 5 秒热更。

---

## 自包含参考手册索引（`./references/`）
- [`./references/templates-gallery.md`](./references/templates-gallery.md)：6 套中国主流住宅开箱模板（48㎡~142㎡）与 6 套原创 MIT 视觉主题高清实拍图鉴与一键编译速查。
- [`./references/ha-zero-to-one-install.md`](./references/ha-zero-to-one-install.md)：HAOS 虚拟机（强制 Bridged 桥接网络）与原生 Linux/NAS Docker（强制 `network_mode: host`）从 0 安装、DNS 自检、异机备份与远程组网指南。
- [`./references/device-binding-guide.md`](./references/device-binding-guide.md)：1,000+ 实体去噪、米家重新同步防删与房间旧名歧义确认、物理墙控 `fallback` 最高安全铁律、海尔空壳排障、美的空调动态步长与十大实战指南。
- [`./references/external-glb-contract.md`](./references/external-glb-contract.md)：外部 `.glb` 接入 `scene.extras.ha3dHome` 元数据契约、`cutHeight` 削顶机制与材质安全边界。

---

## 内置 37 款原创 MIT 参数化家具、定制柜体与大家电默认尺寸速查表（宽 `width` × 深 `depth` × 高 `height`，单位：米）

> 局部坐标默认 `rot_deg: 0`（即 `against: "N"` / `facing: "S"`）：宽沿东西 `X` 轴，深沿南北 `Z/Y` 轴，正面朝 `+Z/+Y`；非对称款式加 `"mirror": true` 可左右翻转。

| 类别 | 预设名 `preset` | 默认 `宽 × 深 × 高 (m)` | 默认离地 `elevation_m` / 说明 |
| :--- | :--- | :---: | :--- |
| **软装家具** | `sofa_3seat` | `2.20 × 0.92 × 0.82` | 三人直排棉麻沙发 |
| 软装家具 | `sofa_l_shape` | `2.75 × 1.65 × 0.82` | L 型贵妃沙发（默认贵妃在局部 `+X`，设 `mirror: true` 翻至 `-X`） |
| 软装家具 | `coffee_table` | `1.15 × 0.62 × 0.38` | 双层原木胡桃茶几 |
| 软装家具 | `tv_cabinet` | `2.00 × 0.42 × 0.46` | 成品低矮四抽电视柜 |
| 软装家具 | `dining_table_4` | `1.35 × 0.80 × 0.75` | 四人餐桌 |
| 软装家具 | `dining_table_6` | `1.80 × 0.88 × 0.75` | 六人长餐桌 |
| 软装家具 | `bed_double` | `1.85 × 2.10 × 0.98` | 双人床（床头枕头在背面 `-Z`，床尾在正面 `+Z`） |
| 软装家具 | `bed_single` | `1.25 × 2.05 × 0.92` | 单人床 |
| 软装家具 | `nightstand` | `0.48 × 0.42 × 0.52` | 双抽床头柜 |
| 软装家具 | `wardrobe` | `1.80 × 0.60 × 2.40` | 标准成品平开门衣柜 |
| 软装家具 | `desk` | `1.30 × 0.62 × 0.75` | 书桌/办公桌（右侧抽屉柜，`mirror: true` 翻至左侧） |
| 软装家具 | `chair` | `0.48 × 0.50 × 0.82` | 餐椅/书椅（靠背在 `-Z`，坐面朝 `+Z`） |
| 软装家具 | `kitchen_counter` | `2.40 × 0.62 × 0.88` | 一字型厨房地柜（左水槽右双灶，`mirror: true` 可翻转） |
| 软装家具 | `fridge` | `0.82 × 0.70 × 1.82` | 对开门法式冰箱 |
| 软装家具 | `washer` | `0.62 × 0.62 × 0.85` | 滚筒洗衣机 |
| 软装家具 | `vanity` | `0.90 × 0.52 × 0.84` | 悬空浴室柜 + 台上盆 |
| 软装家具 | `toilet` | `0.42 × 0.68 × 0.76` | 陶瓷坐便器（水箱在 `-Z`） |
| 软装家具 | `shower_glass` | `1.00 × 0.95 × 2.00` | 转角玻璃淋浴房（挡水玻璃在 `+X` 与 `+Z`） |
| 软装家具 | `rug_rect` | `2.20 × 1.60 × 0.015` | 燕麦色编织地毯（不参与地面碰撞报警） |
| 软装家具 | `plant_potted` | `0.38 × 0.38 × 0.95` | 暖陶盆大型绿植 |
| **全屋定制** | `shoe_cabinet` | `1.35 × 0.38 × 2.65` | 玄关通顶鞋柜（底部悬空换鞋格 + 中部胡桃木留空台面） |
| 全屋定制 | `entry_bench` | `1.00 × 0.38 × 0.45` | 玄关换鞋凳（胡桃木腿 + 底层鞋架 + 棉麻软垫） |
| 全屋定制 | `sideboard_cabinet` | `1.65 × 0.44 × 2.65` | 餐厅通顶餐边水吧柜（石材台面 + 上部玻璃展示柜） |
| 全屋定制 | `tv_wall_cabinet` | `2.80 × 0.42 × 2.45` | 满墙组合电视柜 + 挂壁电视屏 |
| 全屋定制 | `wardrobe_full` | `2.00 × 0.60 × 2.68` | 一门到顶通顶定制衣柜 |
| 全屋定制 | `wardrobe_sliding` | `1.90 × 0.62 × 2.55` | 双移门定制衣柜 |
| 全屋定制 | `kitchen_l_counter` | `2.20 × 1.60 × 0.88` | L 型转角橱柜（侧翼默认在 `-X`，`mirror: true` 翻至 `+X`） |
| 全屋定制 | `kitchen_u_counter` | `2.30 × 1.90 × 0.88` | U 型三面环绕橱柜（后侧水槽 + 左翼双灶 + 右翼备餐台） |
| 全屋定制 | `kitchen_wall_cabinet` | `1.80 × 0.35 × 0.78` | 厨房壁挂吊柜（默认离地 `1.55m`，自带底板暖光灯条） |
| 全屋定制 | `kitchen_island` | `1.60 × 0.82 × 0.90` | 开放式餐厨岛台 |
| 全屋定制 | `study_bookcase` | `2.00 × 0.36 × 2.55` | 满墙开放格书柜 |
| 全屋定制 | `bay_window_cushion` | `2.20 × 0.68 × 0.30` | 飘窗软垫 + 飘窗小茶几（放在 `bay` 房间自动取飘窗台高） |
| 全屋定制 | `curtain_pelmet` | `2.80 × 0.20 × 0.16` | 顶面暗藏窗帘盒（默认离地 `2.58m`） |
| **大家电** | `ac_wall_unit` | `0.92 × 0.23 × 0.30` | 壁挂式空调室内机（默认离地 `2.25m`，不与地面家具碰撞） |
| 大家电 | `ac_floor_unit` | `0.42 × 0.42 × 1.78` | 立柜式圆柱空调 |
| 大家电 | `washer_dryer_tower` | `0.64 × 0.65 × 1.72` | 阳台洗烘叠放套装 |
| 大家电 | `water_heater_wall` | `0.42 × 0.24 × 0.66` | 厨房/阳台壁挂燃气热水器（默认离地 `1.35m`） |
