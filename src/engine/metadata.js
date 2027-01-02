/**
 * Runtime metadata extraction & defensive validation for scene.extras.ha3dHome.
 * Allows graceful fallback to standard warm PBR lighting when loading arbitrary external .glb models.
 */

export function extractHa3dMetadata(gltf, sidecarMetadata = null) {
  if (sidecarMetadata && typeof sidecarMetadata === 'object') {
    return sidecarMetadata;
  }
  const fromSceneUserData = gltf?.scene?.userData?.ha3dHome;
  if (fromSceneUserData && typeof fromSceneUserData === 'object') {
    return fromSceneUserData;
  }
  const scenesJson = gltf?.parser?.json?.scenes;
  const sceneIdx = gltf?.parser?.json?.scene ?? 0;
  const fromParserExtras = scenesJson?.[sceneIdx]?.extras?.ha3dHome;
  if (fromParserExtras && typeof fromParserExtras === 'object') {
    return fromParserExtras;
  }
  return null;
}

export function validateRuntimeMetadata(meta) {
  if (!meta || typeof meta !== 'object') {
    return {
      valid: false,
      reason: '未找到 scene.extras.ha3dHome 元数据，已自动降级为标准暖色预览模式。'
    };
  }

  if (meta.schemaVersion !== '1.0' && meta.schemaVersion !== '2.0') {
    return {
      valid: false,
      reason: `不支持的 ha3dHome 元数据版本 (${String(meta.schemaVersion)})，已降级为标准暖色预览模式。`
    };
  }

  if (!Array.isArray(meta.rooms) || meta.rooms.length === 0) {
    return {
      valid: false,
      reason: 'ha3dHome 元数据缺少有效房间列表 (rooms[])，已降级为标准暖色预览模式。'
    };
  }

  for (const room of meta.rooms) {
    if (
      !room ||
      typeof room.id !== 'string' ||
      !Array.isArray(room.polygon) ||
      room.polygon.length < 3 ||
      !room.polygon.every((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
    ) {
      return {
        valid: false,
        reason: `房间 "${room?.id || 'unknown'}" 多边形元数据损坏，已降级为标准暖色预览模式。`
      };
    }
  }

  return {
    valid: true,
    reason: null
  };
}
