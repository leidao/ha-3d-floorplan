# HA 3D Floorplan (`ha-3d-floorplan`)

把你家的**户型图、全屋定制图或手机拍房视频**交给 AI Agent，2~3 轮大白话生成可实时控灯、调空调、拉窗帘、看晨昏日落光影的 **Home Assistant 暖米白 3D 交互户型卡片**。零 Token 隐私采集，零外部编译依赖，10 秒无痕回滚。

- 🌐 **在线四套房 3D 交互样板间（免安装即开即玩）**：[`https://leidao.github.io/ha-3d-floorplan/`](https://leidao.github.io/ha-3d-floorplan/)
- 📦 **GitHub 开源仓库（支持 HACS Custom Repository）**：[`https://github.com/leidao/ha-3d-floorplan`](https://github.com/leidao/ha-3d-floorplan)
- ⬇️ **单文件卡片 Release 直链（`ha-3d-home-card.js`）**：[`https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js`](https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js)

![HA 3D Floorplan 暖米白三维交互样板间预览](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/showroom-preview.png)

---

## 零门槛开始（任选一种）

### 入口 1：免装插件 —— 直接复制下面这段话发给你的 AI Agent
支持 Claude Code、Codex、Cursor、Antigravity、Windsurf、OpenClaw 等任意支持本地命令的 AI 助手。把户型图 / 定制柜图纸 / 手机走一圈拍的全屋视频随消息一起发给它即可：

```text
请克隆 https://github.com/leidao/ha-3d-floorplan 仓库，严格按照根目录 AGENT_START.md 的流程帮我生成我家的 3D 交互户型并挂载到 Home Assistant：
1. 先看我发给你的户型图 / 全屋定制图 / 全屋视频，生成 2D 校验蓝图 preview.svg 让我确认房间布局和尺寸；
2. 引导我用离线模板导出脱敏 HA 实体（不要向我索要 Token 或密码），自动过滤噪音实体并配好物理墙控 fallback；
3. 编译 3D 模型并用防缓存脚本打包，挂载到新建的独立测试仪表盘（不要改动我原有的默认首页）。
```

### 入口 2：一行命令安装跨 Agent Skill
```bash
npx skills add leidao/ha-3d-floorplan
```
（`skills/ha-3d-floorplan/` 内部 100% 仅使用 Node.js >= 20 原生内置模块，脱离仓库 `node_modules` 亦可独立编译 `.glb`、视频抽帧拼图、去噪实体与打包部署。）

### 入口 3：在线试玩四套房样板间 / HACS 一键安装卡片
- **浏览器直接打开在线四套房样板间**：[`https://leidao.github.io/ha-3d-floorplan/`](https://leidao.github.io/ha-3d-floorplan/)（拖动 `00:00~24:00` 太阳时间轴，一键切换「晴居三室两厅 / 极简两室 / 实测 A 82㎡ 墙控 fallback / 实测 B 120㎡ L 厅三居」）。
- **HACS 自定义仓库安装前端卡片**：在 Home Assistant `HACS -> 右上角菜单 -> 自定义存储库 (Custom repositories)` 填入 `https://github.com/leidao/ha-3d-floorplan`，类别选择 **Dashboard**（旧版 HACS 选 **Lovelace**），即可一键下载单文件 `ha-3d-home-card.js`；亦可直接从 [GitHub Release 直链](https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js) 下载单文件放入 `/config/www/`。
- **本地构建启动样板间**：
```bash
npm install && npm run build
node scripts/serve-static.mjs demo-dist 4173
# 浏览器打开 http://127.0.0.1:4173 试玩本地四套房样板间
```

---

## 核心亮点

- **三源多模态建房 + 37 款全屋定制/大家电预设**：同时支持平面户型图、全屋定制立面/彩平图与手机拍房视频（内置 `extract-video-keyframes.mjs` 零 npm/pip 依赖抽帧拼图，macOS 原生走 Swift `AVFoundation` 自动转正竖屏，Linux/Win 自动走 `ffmpeg` 或离线 HTML 抽帧）。内置 37 款原创 MIT 参数化低模预设（通顶玄关鞋柜、餐边水吧柜、满墙电视柜、一门到顶衣柜、飘窗茶席、`2.25m` 壁挂空调、圆柱立式空调、阳台洗烘塔等）。
- **暖米白高度场 + 房间不穿墙软光影引擎**：一次烘焙 `512×512` `RGBA` 高度场（R）与房间索引（G），实现 24 采样螺旋软接触阴影、多窗户天光漫射、隔墙防漏光、天文太阳轨迹（晨光→正午→日落余晖→静谧柔夜）与 `190ms` 呼吸控灯。静止时 **0 `requestAnimationFrame` 空转**，省电不发烫。
- **真实家庭实战防坑 UI `<ha-3d-home-card>`**：
  - **物理墙控 `fallback` 防假死**：墙上开关断电导致智能灯带 `unavailable` 时，自动无缝回退控制物理墙控供电并温和提示 `「仅确认供电 · 调光待灯带上线」`；
  - **空调与窗帘真实能力适配**：动态遵循美的等空调 `0.5℃ / 1℃` `target_temp_step` 步长（关机/送风自动禁用加减温）；按窗帘 `supported_features` 位掩码渲染开/停/关与滑条，诚实展示电机实际回报的 `current_position`；
  - **自适应做减法**：没绑温湿度/空调/窗帘的房间自动隐藏对应胶囊，绝不出现 `--°C` 或英文 `unavailable`。
- **防缓存独立部署与 10 秒回滚**：`pack-ha-deploy.mjs` 自动为所有 JS / GLB URL 注入 `?v=<hash8>` 指纹，彻底根治 HA 手机 App WebView 死缓存不刷新；新建独立仪表盘挂载，绝不污染原默认首页。

---

## 完整实战文档导航

- 🤖 **[`AGENT_START.md`](AGENT_START.md)**：AI Agent 全自动端到端执行手册（Phase 0 ~ Phase 4 + 后期一句话 5 秒增量热更）
- 🏠 **[`docs/ha-zero-to-one-install.md`](docs/ha-zero-to-one-install.md)**：还没装 HA？HAOS 虚拟机（桥接网络）与 Linux/NAS Docker（`host` 模式）从 0 安装、DNS 自检、异机备份与 Tailscale 远程访问避坑指南
- 🔌 **[`docs/device-binding-guide.md`](docs/device-binding-guide.md)**：1,000+ 实体去噪、米家/绿米物理墙控 `fallback` 安全铁律（严禁盲改纯无线开关）、海尔重复空壳排障、美的空调步长与混乱 ID 三步绑定指南
- 📦 **[`docs/external-glb-contract.md`](docs/external-glb-contract.md)**：外部 Blender / Sweet Home 3D `.glb` 模型接入 `ha3dHome` 元数据契约、`cutHeight` 自动削顶与材质兼容边界
- 📐 **[`schemas/floorplan.schema.json`](schemas/floorplan.schema.json)**：声明式户型 JSON Schema 规范

---

## 常用 CLI 速查

```bash
# 0. 探测当前机器适合装哪种 Home Assistant
node skills/ha-3d-floorplan/scripts/detect-host-env.mjs

# 1. 从手机拍房视频抽取带时间戳角标的关键帧拼图
node skills/ha-3d-floorplan/scripts/extract-video-keyframes.mjs home-tour.mp4 --out-dir ./.tmp/frames

# 2. 校验户型拓扑并生成 2D 蓝图 preview.svg（第一阶段确认）
node skills/ha-3d-floorplan/scripts/compile.mjs floorplan.json --out-dir ./build --validate-only

# 3. 编译带 8 位内容哈希的 glTF 2.0 模型 my-home.<hash8>.glb
node skills/ha-3d-floorplan/scripts/compile.mjs floorplan.json --out-dir ./build --stem my-home

# 4. 离线实体清单去噪、自动推荐物理墙控 fallback 并输出三步归类表
node skills/ha-3d-floorplan/scripts/analyze-entities.mjs entities.local.json --out-md ./build/entity-guide.md

# 5. 打包带 ?v=<hash8> 防缓存指纹的 HA 部署包与 10 秒回滚脚本
node skills/ha-3d-floorplan/scripts/pack-ha-deploy.mjs --glb ./build/my-home.<hash8>.glb --bindings ./bindings.local.json --out-dir ./ha-deploy-bundle

# 6. 开发构建与全量自动化验证
npm run build         # 构建单文件卡片 dist/ha-3d-home-card.js 与在线样板间 demo-dist/
npm test              # 运行全套单测（含无 node_modules 临时目录断链实测与真视频抽帧实测）
npm run test:e2e      # 运行 Playwright 无头 Chromium WebGL E2E 测试
npm run check:privacy # 运行全仓隐私与 Git 提交邮箱安全扫描
```

---

## 开源协议
全仓源码、37 款原创参数化家具/定制柜/家电生成器与样板户型均采用 [MIT License](LICENSE)。
