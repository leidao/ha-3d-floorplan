# HA 3D Floorplan (`ha-3d-floorplan`)

把家里的户型图、全屋定制图、拍房视频或 5 句大白话尺寸发给免费 AI，几分钟就能做出可实时控灯、调空调、拉窗帘、看日出日落的 Home Assistant 3D 交互户型卡片。全程不索要密码与 Token，不改动你原来的首页，删掉测试页就能恢复原样。

---

## 一眼选路线：按你手头的免费 AI 选一种即可

| 使用路线 | 适合人群 | 是否要装本地工具 | 怎么操作 |
| --- | --- | --- | --- |
| **路线 A：桌面 AI 全自动（推荐）** | 用豆包工作版 / Trae、DeepSeek 桌面端等，或还没装 HA | 桌面 AI 自动处理 | 发仓库地址和户型图，自动建房、预览并复制配置 |
| **路线 B：在线工作台零安装** | 只有手机/网页版豆包、DeepSeek、Kimi、千问且已装 HA | 不装任何软件 | 打开在线工作台，4 步复制粘贴，5 分钟出 3D |

### 路线 A：桌面 AI 全自动建房（推荐，支持从 0 装 HA）

如果你用的是能操作电脑文件的免费桌面 AI（如豆包工作版 / Trae、DeepSeek 桌面客户端、Cursor、Claude Code、Antigravity），直接把下面这段话连同你家户型图（或拍房视频）发给它：

```text
请下载或克隆 https://github.com/leidao/ha-3d-floorplan 仓库，按根目录 AGENT_START.md 的步骤帮我做出我家的 3D 户型并挂进 Home Assistant：
1. 先检查我电脑环境（如果我还没装 Home Assistant，按文档一步步带我装好）；
2. 根据我发的户型图（或先问我 5 句大白话尺寸），用 15~25 行极简中文户型语法生成初版，并弹开 2D+3D 预览页给我看，哪里不对我直接跟你说大白话改；
3. 免密码带我导出设备清单、自动去噪并配好墙壁开关防断电保护，最后生成免上传 .glb 的内联卡片 YAML 复制到剪贴板，教我挂进新建的独立测试页面（不要动我原来的首页）。
```

### 路线 B：网页/手机版豆包 5 分钟出 3D（零安装）

如果家里已经装好 Home Assistant，手里只有手机或浏览器里的免费豆包、DeepSeek、Kimi、千问，不需要装任何开发软件，直接打开免费在线工具：

- **豆包 3D 建房工作台**：[`https://leidao.github.io/ha-3d-floorplan/?mode=studio`](https://leidao.github.io/ha-3d-floorplan/?mode=studio)
- **纯小白图文指南**：[`docs/doubao-quickstart.md`](docs/doubao-quickstart.md)

工作台全程在你的浏览器本地离线运行，4 步复制粘贴就能完成：
1. 复制工作台内置的「豆包两步提示词」连同户型图发给豆包，拿到 15~25 行极简中文户型文本。
2. 粘回工作台立刻查看 2D 和 3D 预览（自动清理豆包前后的闲聊和全角符号）。画歪了直接在 2D 图上拖拽微调，或点 4 颗纠错按钮复制中文话术让豆包重算。
3. 复制工作台提供的 6 行脱敏 Jinja2 模板，粘贴到 HA「开发者工具 → 模板」，把结果粘回工作台自动按房间匹配设备（不索要密码、Token 或定位）。
4. 一键复制免上传 `.glb` 的内联卡片 YAML，粘贴到 HA 新建独立仪表盘即可开始控制全屋（工作台也折叠保留了导出 `.glb` 的高级选项）。

---

## 快速体验与下载入口

- **在线 3D 建房工作台（路线 B 直达）**：[`https://leidao.github.io/ha-3d-floorplan/?mode=studio`](https://leidao.github.io/ha-3d-floorplan/?mode=studio)
- **在线 6×6 交互样板间（6 套户型 × 6 套主题，打开即玩）**：[`https://leidao.github.io/ha-3d-floorplan/`](https://leidao.github.io/ha-3d-floorplan/)
- **6 套户型底稿与 6 套视觉主题图鉴**：[`docs/templates-gallery.md`](docs/templates-gallery.md)
- **HACS 自定义仓库地址**：`https://github.com/leidao/ha-3d-floorplan`（类别选 Dashboard / Lovelace）
- **单文件卡片 Release 下载（`ha-3d-home-card.js`）**：[`https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js`](https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js)

![HA 3D Floorplan 暖米白三维交互样板间预览](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/showroom-preview.png)

---

## v2.0 新版本亮点

- **15~25 行中文语法直接生成 3D，不用上传 `.glb`**：告别手拼几百行 JSON，把极简中文户型写进卡片 `floorplan_text` 就能直接渲染 3D。二次打开自动走浏览器 IndexedDB 缓存，同时完整兼容老版 `model_url` 加载 `.glb` 文件。
- **手机端流畅省电、不容易闪退**：打开先秒显静态缩略图，再平滑切入实景 3D，运行时合并静态网格以减轻手机负担。切到后台自动暂停渲染零耗电，WebGL 上下文意外丢失时自动退回静态画面，灯光与开关照常能点。
- **顶部可点击状态胶囊与快捷抽屉**：点顶部胶囊立刻展开对应抽屉。亮灯一键全关自带 `exclude_all_off` 防误触白名单（护住鱼缸灯、夜灯、路由器等），同时支持多空调舒适度矩阵批量同步、标准天气预报与低电量离线设备巡检。
- **3D 顶角动态图层快筛与单手控制条**：画面顶角可快速筛选房间、灯光、空调、窗帘图层，底部提供适合单手操作的迷你控制条，还可选配 `ac_airflow: true` 显示空调冷暖气流动态丝带。
- **全屋家电一键快捷与能源历史缓存**：空调支持 3×2 快捷模式与同组同步，窗帘支持开帘、关帘、运行中动态暂停与全屋同控，调光灯带提供 4 键场景。任意家电都能用 `quick_actions` 自定义多步一键按钮，能源页已结束的历史日期自动走本地缓存。

---

## 极简配置示例（免 `.glb` 内联语法 + 自定义快捷动作）

在 Home Assistant 中安装好 `ha-3d-home-card.js` 后，新建一个独立测试仪表盘，添加「手动卡片」粘贴如下配置就能直接渲染 3D 户型：

```yaml
type: custom:ha-3d-home-card
title: "我的三维家"
theme: "warm-ivory"
default_camera: top
ac_airflow: true
floorplan_text: |
  标题: 阳光两居 | 层高: 2.8

  [客厅] 位置: 0, 0 | 尺寸: 4.2x5.0 | 地面: 木地板
  - 窗: 南墙, 居中, 宽2.4
  - 门: 东墙, 偏北1.0, 宽0.9
  - 家具: 三人沙发(靠西墙, 居中), 电视柜(靠东墙, 居中)

  [主卧] 位置: 客厅东侧 | 尺寸: 3.6x4.2 | 地面: 木地板
  - 窗: 南墙, 居中, 宽1.8
  - 家具: 双人床(靠东墙, 居中), 衣柜(靠北墙, 居中)
bindings:
  exclude_all_off:
    - switch.demo_fish_tank
  lights:
    living: light.demo_living_ceiling
    master:
      entity: light.demo_master_ceiling
      fallback: switch.demo_master_wall
  climates:
    living: climate.demo_living_ac
  curtains:
    living: cover.demo_living_curtain
  switches:
    living:
      entity: switch.demo_living_plug
      name: 客厅观影插座
      quick_actions:
        - label: "一键观影"
          confirm: true
          steps:
            - service: light.turn_off
              entity_id: light.demo_living_ceiling
            - service: cover.close_cover
              entity_id: cover.demo_living_curtain
```

> 坐标系遵循「上北下南、左西右东」（`+X` 向东、`-Y` 向北、`+Y` 向南），支持 `客厅东侧`、`主卧北侧(东对齐)` 这类相对拼接写法，以及 `靠北墙, 居中` 自动贴壁防穿墙。

---

## 安装前端卡片与跨 Agent Skill

### 1. 在 Home Assistant 安装前端卡片（二选一）
- **通过 HACS 安装（推荐）**：打开 HACS → 右上角菜单 → 自定义存储库，填入 `https://github.com/leidao/ha-3d-floorplan`，类别选 **Dashboard**（旧版选 **Lovelace**），下载后刷新页面。
- **手动单文件安装**：从 [GitHub Release 直链](https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js) 下载 `ha-3d-home-card.js` 放进 `/config/www/ha-3d-home/`，在「设置 → 仪表盘 → 右上角 ⋮ → 资源」添加 `/local/ha-3d-home/ha-3d-home-card.js`（JavaScript 模块）。

### 2. 一行命令安装跨 Agent Skill（供桌面 AI 调用）
```bash
npx skills add leidao/ha-3d-floorplan
```
`skills/ha-3d-floorplan/` 内部脚本全部仅使用 Node.js >= 20 原生内置模块，不依赖第三方包，单独复制到空文件夹也能直接运行。

---

## 文档导航

- [`docs/doubao-quickstart.md`](docs/doubao-quickstart.md)：纯小白 5 分钟上手指南（涵盖路线 A 桌面端与路线 B 网页/手机端工作台）
- [`AGENT_START.md`](AGENT_START.md)：桌面 AI 自动建房总控卡（按需加载 `skills/ha-3d-floorplan/steps/` 下的 4 张短卡）
- [`docs/templates-gallery.md`](docs/templates-gallery.md)：6 套中国主流户型模板（48㎡~142㎡）与 6 套视觉主题实拍图鉴
- [`docs/ha-zero-to-one-install.md`](docs/ha-zero-to-one-install.md)：还没装 HA？从 0 安装 HAOS 虚拟机与 Docker 指南
- [`docs/device-binding-guide.md`](docs/device-binding-guide.md)：设备清单去噪、物理墙控 `fallback` 保护与多品牌家电排障
- [`docs/external-glb-contract.md`](docs/external-glb-contract.md)：外部 Blender / Sweet Home 3D `.glb` 模型接入规范
- [`schemas/floorplan.schema.json`](schemas/floorplan.schema.json)：户型 JSON Schema 规范

---

## 常用命令行速查

```bash
# 0. 探测本机环境与安装状态（Git / Node / 剪贴板 / 浏览器工具）
node skills/ha-3d-floorplan/scripts/detect-host-env.mjs --json

# 1. 编译户型（支持极简中文 .txt 或 .json），自动修复小偏差并弹开 2D+3D 离线预览
node skills/ha-3d-floorplan/scripts/compile.mjs home.txt --out-dir ./build --stem my-home --auto-fix --open-preview

# 2. 离线去噪实体清单，生成设备绑定 JSON 与可直接粘贴的 YAML 片段
node skills/ha-3d-floorplan/scripts/analyze-entities.mjs entities.local.json --floorplan home.txt --out-bindings ./bindings.local.json --out-yaml ./build/bindings.yaml --out-md ./build/entity-guide.md

# 3. 进阶：如需打包离线 .glb 与防缓存静态目录并复制卡片配置到剪贴板
node skills/ha-3d-floorplan/scripts/pack-ha-deploy.mjs --glb ./build/my-home.<hash8>.glb --bindings ./bindings.local.json --title "我的三维家" --out-dir ./ha-deploy-bundle --copy-card-yaml

# 4. 本地构建、样板间预览与全量测试
npm install && npm run build && npm test && npm run test:e2e && npm run check:privacy
node scripts/serve-static.mjs demo-dist 4173
```

---

## 开源协议

本项目全部源码、37 款参数化家具家电模型生成器与示例户型均采用 [MIT License](LICENSE)。
