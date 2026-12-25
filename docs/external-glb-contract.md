# 外部 `.glb` 模型接入与 `ha3dHome` 运行时元数据契约

除了使用内置的声明式 `floorplan.json` → `compile.mjs` 编译器生成三维模型外，`<ha-3d-home-card>` 与底层渲染引擎也支持直接加载你用 **Blender、Sweet Home 3D、SketchUp 或 CAD** 导出的外部 glTF 2.0 二进制模型（`.glb`）。

本文档定义外部 `.glb` 接入暖米白高度场 + 房间不穿墙软光影引擎的元数据契约、自动削顶机制与材质兼容边界。

---

## 一、两种接入模式：完整软光影模式 vs 零配置优雅降级

### 1. 零配置直接加载（标准暖色 PBR 优雅降级模式）
如果你直接把一个不含任何自定义元数据的普通外部 `.glb` 传给卡片 `model_url`：
- 引擎会自动检测出模型缺少 `scene.extras.ha3dHome`；
- **绝不崩溃或白屏**，自动降级为标准 `MeshStandardMaterial` + 暖色半球光与双方向光预览模式，自动按模型包围盒居中适配相机，并在左下角展示温和提示：`未找到 scene.extras.ha3dHome 元数据，已自动降级为标准暖色预览模式`。

### 2. 挂载 `ha3dHome` 元数据（解锁完整高度场接触影 + 隔墙控灯 + 多窗天光 + 褶皱窗帘）
要让外部 `.glb` 获得与内置编译器完全一致的暖米白光影效果，你有两种方式提供元数据：
- **方式 A（内嵌进 `.glb`）**：在 Blender 自定义属性或构建脚本中，将元数据写入 glTF JSON 顶层激活场景 `scenes[scene].extras.ha3dHome`；
- **方式 B（外部 Sidecar 配置，免改 `.glb` 文件）**：直接在卡片配置中传入 `sidecar_metadata: { ... }`。

---

## 二、坐标系、单位与自动削顶 (`cutHeight` / `uCutY`)

1. **单位与轴向契约（`transform`）**：
   - 长度单位必须为 **米（`m`）**（若外部建模软件默认用毫米或厘米导出，请在导出 `.glb` 时将缩放设为 `1 unit = 1 meter`）；
   - 右手三维坐标系：**`+X` 向东（右）、`+Y` 向上（高度）、`+Z` 向南（下）**，地面基准高度建议在 `Y = 0`；
   - 若户型正北并非朝向 `-Z`，设置 `northDeg`（正北顺时针偏移角度，`-180 ~ 360`），太阳天文轨迹会自动按 `northDeg` 旋转对齐真实采光方向。
2. **天花板与高墙自动削顶（`cutHeight` → `uCutY`）**：
   - 许多从 Sweet Home 3D 或家装软件导出的 `.glb` 自带封闭天花板吊顶，直接俯视会挡住整个室内。
   - 只需设置 `cutHeight`（例如层高 `2.8m` 的房子设为 `2.65` 或 `2.75`）：片元着色器会自动将世界坐标 `Y > cutHeight` 的天花板和超高墙顶平滑剖切剔除，并对 `Y ≈ cutHeight` 且法线朝上的墙体剖切顶面赋予柔和暖灰封边色调。
3. **可选墙壁剖切切换（`BuildingWalls` 节点与 `_FACADE` 外立面属性兼容）**：
   - 内置编译器生成的模型自带 `_FACADE` 自定义顶点属性与 `facades[]` 元数据，在三维旋转视角下会自动将遮挡视线的前景外墙平滑降矮至 `0.42m`；
   - 外部导入的 `.glb` 模型无需包含 `_FACADE` 属性——引擎会自动将 `uHasFacadeAttr` 置为 `false`，100% 安全退回全局 `cutHeight`（`uCutY`）水平削顶，绝不误伤外部模型顶点。

---

## 三、`ha3dHome` 完整 JSON 结构规范

```json
{
  "schemaVersion": "1.0",
  "title": "外部 Blender 户型模型",
  "maxHeight": 2.8,
  "cutHeight": 2.68,
  "northDeg": 0,
  "transform": {
    "units": "m",
    "axes": "X=East,Y=Up,Z=South"
  },
  "bounds": {
    "min": [0.0, 0.0, 0.0],
    "max": [12.4, 2.8, 9.6]
  },
  "rooms": [
    {
      "id": "living",
      "index": 1,
      "name": "客餐厅",
      "type": "living",
      "polygon": [[0.0, 0.0], [6.2, 0.0], [6.2, 5.4], [0.0, 5.4]],
      "center": [3.1, 0.0, 2.7]
    },
    {
      "id": "master",
      "index": 2,
      "name": "主卧",
      "type": "bedroom",
      "polygon": [[6.2, 0.0], [10.2, 0.0], [10.2, 5.4], [6.2, 5.4]],
      "center": [8.2, 0.0, 2.7]
    }
  ],
  "openPassages": [
    ["living", "balcony"]
  ],
  "windows": [
    {
      "id": "win_living_south",
      "roomId": "living",
      "roomIndex": 1,
      "recipientRoomIndices": [1],
      "center": [3.1, 1.25, 5.4],
      "outwardNormal": [0, 0, 1],
      "tangent": [-1, 0, 0],
      "width": 3.2,
      "sill": 0.15,
      "top": 2.35,
      "curtainId": "curtain_living"
    }
  ],
  "curtains": [
    {
      "id": "curtain_living",
      "name": "客厅电动窗帘",
      "roomId": "living",
      "windowId": "win_living_south",
      "start": [1.5, 5.32],
      "end": [4.7, 5.32],
      "inwardNormal": [0, -1],
      "bottom": 0.04,
      "top": 2.55,
      "mode": "double",
      "color": "#ddd4c7",
      "openFraction": 0.6
    }
  ],
  "lights": [
    {
      "id": "light_living_main",
      "name": "客厅主灯",
      "roomId": "living",
      "roomIndex": 1,
      "kind": "ceiling",
      "position": [3.1, 2.62, 2.7],
      "target": [3.1, 0.0, 2.7],
      "kelvin": 3100,
      "intensity": 1.1,
      "range": 5.5,
      "angle": 0.8,
      "bounce": 0.85
    }
  ]
}
```

### 关键字段要求
- `schemaVersion`: 固定为 `"1.0"`。
- `rooms[]`（必填，1..32 个空间）：
  - `polygon`: `[[x, z], ...]` 二维俯视顶点数组（对应 3D 世界坐标的 `(X, Z)`），引擎据此在模型加载时一次性光栅化 `512×512` `RGBA` 纹理的 **G 通道（房间 ID `1..32`）**，实现聚光灯与软光池跨实墙严格防漏光。
- `openPassages[]`（可选）：声明通过敞开垭口或透明玻璃推拉门相连的房间 ID 对（如 `[["living", "balcony"]]`），允许软光池在敞开交界处自然柔和过渡。
- `windows[]`（可选，最多 16 扇参与天光着色器）：
  - `outwardNormal`: `[nx, 0, nz]` 指向**窗外**的水平单位法向量（例如南窗为 `[0, 0, 1]`，北窗为 `[0, 0, -1]`，东窗为 `[1, 0, 0]`，西窗为 `[-1, 0, 0]`）。
- `lights[]`（可选）：支持 `ceiling` / `spot` / `lamp`（聚光与软光池复合光源）及 `strip`（需额外提供 `span: [x0, z0, x1, z1]` 矩形灯带范围）。

---

## 四、已知边界与纹理安全约束

1. **所有贴图必须内嵌于 `.glb` 二进制块内**：出于隐私与防 SSRF 安全护栏，引擎加载器仅放行 `.glb` 内嵌二进制贴图与 `blob:` / `data:` URI，**严禁在 `.gltf` / `.glb` 中引用外部远程 HTTP 贴图链接**（否则会被安全拦截）。
2. **保留外部模型原有材质颜色与 UV 贴图**：引擎通过 `MeshStandardMaterial.onBeforeCompile` 在原有 PBR 材质之上叠加高度场接触阴影、房间防漏光与窗户天光，**不会强行覆盖或重映射外部 `.glb` 自带的木纹/瓷砖贴图与基础色**。
3. **半透明玻璃免遮光约定**：窗户玻璃、淋浴房玻璃等不应产生实心高度场阴影的材质，请将材质设为 `transparent: true`（`alphaMode: "BLEND"`）或在材质名称中包含 `glass` / `glazing`，高度场烘焙器会自动跳过它们以确保阳光与视线通透。
