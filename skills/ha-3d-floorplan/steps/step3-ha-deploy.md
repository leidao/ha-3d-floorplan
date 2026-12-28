# 第 3 步：零黑话导设备并 3 步挂进 Home Assistant (`step3-ha-deploy.md`)

## 1. 零密码引导用户导出脱敏设备清单
**严禁向用户索要 Home Assistant 密码或 Token！** 让用户点 HA 左侧 **「开发者工具 → 顶部 模板」**，把 `skills/ha-3d-floorplan/assets/export-ha-entities.jinja2` 内容粘进左侧框，把右侧生成的清单发回保存为 `entities.local.json`（暂不绑设备可跳过直接打包）。

## 2. 自动去噪并配好墙壁开关 `fallback`
运行去噪与配对脚本（排障手册见 `skills/ha-3d-floorplan/references/device-binding-guide.md`）：
```bash
node skills/ha-3d-floorplan/scripts/analyze-entities.mjs entities.local.json \
  --floorplan floorplan.json \
  --out-bindings ./bindings.local.json \
  --out-md ./build/entity-guide.md
```
- 自动剔除指示灯/童锁等噪音，并把同房间的「智能灯 + 物理墙壁开关」配成 `fallback` 防断电假死（**严禁改纯无线开关、严禁全屋群开群关试灯**）。
- 若 `entity-guide.md` 剩少量看不出房间的开关，发精简表请用户一句话指派。

## 3. 防缓存打包 + 自动将卡片配置写入剪贴板
若本机还没有 `ha-3d-home-card.js`，先从 Release 直链下载：
```bash
curl -fsSL -L https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js -o ha-3d-home-card.js
```
运行打包并加 `--copy-card-yaml`（产出 `lovelace-card-paste.yaml` 与 `新手3步挂进HomeAssistant指南.md`，并自动复制到系统剪贴板）：
```bash
node skills/ha-3d-floorplan/scripts/pack-ha-deploy.mjs \
  --glb ./build/my-home.<hash8>.glb \
  --bindings ./bindings.local.json \
  --title "我的三维家" \
  --out-dir ./ha-deploy-bundle \
  --copy-card-yaml
```

## 4. 纯新手 3 步中文菜单点击指引（勿以专业黑话开头！）
按生成的 `ha-deploy-bundle/新手3步挂进HomeAssistant指南.md` 引导用户：
1. **放文件夹**：用文件管理插件或共享文件夹打开配置目录里的 `www` 文件夹（没有就新建，对应 `/config/www`），把 `ha-deploy-bundle/www/ha-3d-home` 整个拖进去。
2. **登记一次模块**：点左下角 **「设置 → 仪表盘 → 右上角 ⋮ → 资源 → + 添加资源」**，网址填终端输出的 `/local/ha-3d-home/ha-3d-home-card.js?v=...`，勾选 **「JavaScript 模块」** 点创建。
3. **新建独立页面直接粘贴**：在 **「设置 → 仪表盘 → + 添加仪表盘」** 新建 `三维家` 页面（**绝不改动原默认首页**），进入后点右上角铅笔 **「编辑 → + 添加卡片 → 拉到底点 手动」**，清空原有字后按 `Ctrl+V` / `Command+V` 直接粘贴保存！
- **10 秒恢复原样**：删掉新建的 `三维家` 页面与 `www/ha-3d-home` 目录（或跑 `rollback-ha-3d-home.sh`）即无痕复原。
