/**
 * Parametric GLSL injection for MeshStandardMaterial (Three.js r180 locked).
 * Implements:
 *   1) 24-sample (12-sample low-power) spiral heightfield contact shadows (contactShade)
 *   2) Multi-window arbitrary-orientation daylight apertures (uWindows[] x uWindowOpen[])
 *   3) Cutaway ceiling clip (y > uCutY), smart foreground exterior wall cutaway (_facade -> uFacadeTop[]),
 *      and distinct olive warm-grey architectural section top-cap shading
 *   4) Zero-UV 256x256 procedural RGBA micro-texture modulation (wood / mineral / woven rug / linen folds)
 *   5) Room-isolated spotlights (cross-room attenuation), room indirect bounce & cove light strips
 *   6) Shoulder tone-curve warm/cool white preservation
 */
import { Vector4, Color, ShaderLib, ShaderChunk, REVISION } from 'three';
import { createMicroTexture } from './micro-texture.js';

const DEFAULT_THREE_SHADER_NS = { ShaderLib, ShaderChunk, REVISION };

export const MAX_SHADER_WINDOWS = 16;
export const MAX_SHADER_STRIPS = 8;
export const MAX_SHADER_FACADES = 16;

export const REQUIRED_VERTEX_INCLUDES = [
  '#include <common>',
  '#include <begin_vertex>'
];

export const REQUIRED_FRAGMENT_INCLUDES = [
  '#include <common>',
  '#include <roughnessmap_fragment>',
  '#include <normal_fragment_maps>',
  '#include <lights_fragment_begin>',
  '#include <lights_fragment_end>',
  '#include <opaque_fragment>',
  '#include <tonemapping_fragment>'
];

export const REQUIRED_SPOTLIGHT_ANCHOR =
  'getSpotLightInfo( spotLight, geometryPosition, directLight );';

/**
 * Unit-testable anchor check ensuring the locked Three.js version exposes every GLSL hook we rely on.
 */
export function verifyThreeShaderAnchors(threeNs = DEFAULT_THREE_SHADER_NS) {
  const lib = threeNs.ShaderLib?.physical || threeNs.ShaderLib?.standard;
  const chunk = threeNs.ShaderChunk;
  const missing = [];

  if (!lib || !chunk) {
    return { ok: false, missing: ['ShaderLib.standard / ShaderChunk'] };
  }

  for (const anchor of REQUIRED_VERTEX_INCLUDES) {
    if (!lib.vertexShader.includes(anchor)) {
      missing.push(`vertex:${anchor}`);
    }
  }
  for (const anchor of REQUIRED_FRAGMENT_INCLUDES) {
    if (!lib.fragmentShader.includes(anchor)) {
      missing.push(`fragment:${anchor}`);
    }
  }
  if (!chunk.lights_fragment_begin?.includes(REQUIRED_SPOTLIGHT_ANCHOR)) {
    missing.push(`lights_fragment_begin:${REQUIRED_SPOTLIGHT_ANCHOR}`);
  }

  return {
    ok: missing.length === 0,
    revision: threeNs.REVISION,
    missing
  };
}

/**
 * Pack window aperture metadata into fixed-length uniform arrays for GLSL.
 */
export function createWindowUniforms(windowsMeta = []) {
  const count = Math.min(MAX_SHADER_WINDOWS, windowsMeta.length);
  const centerWidth = Array.from({ length: MAX_SHADER_WINDOWS }, () => new Vector4(0, 0, 0, 0));
  const outwardTop = Array.from({ length: MAX_SHADER_WINDOWS }, () => new Vector4(0, 0, 1, 0));
  const tangentMask = Array.from({ length: MAX_SHADER_WINDOWS }, () => new Vector4(1, 0, 0, 0));
  const openValues = new Float32Array(MAX_SHADER_WINDOWS);
  openValues.fill(1.0);

  for (let i = 0; i < count; i++) {
    const w = windowsMeta[i];
    const halfW = Math.max(0.1, (w.width || 1.2) * 0.5);
    const gain = Number.isFinite(w.gain) ? w.gain : 1.0;
    centerWidth[i].set(w.center[0], w.sill ?? 0.85, w.center[2], halfW);
    outwardTop[i].set(w.outwardNormal[0], w.top ?? 2.15, w.outwardNormal[2], gain);

    let loMask = 0;
    let hiMask = 0;
    const recipients = Array.isArray(w.recipientRoomIndices) && w.recipientRoomIndices.length
      ? w.recipientRoomIndices
      : (w.roomIndex ? [w.roomIndex] : []);
    for (const rIdx of recipients) {
      if (rIdx >= 1 && rIdx <= 16) loMask |= (1 << (rIdx - 1));
      else if (rIdx >= 17 && rIdx <= 32) hiMask |= (1 << (rIdx - 17));
    }

    const tx = w.tangent?.[0] ?? -w.outwardNormal[2];
    const tz = w.tangent?.[2] ?? w.outwardNormal[0];
    tangentMask[i].set(tx, loMask, tz, hiMask);
  }

  return {
    uWindowCount: { value: count },
    uWinCenterWidth: { value: centerWidth },
    uWinOutwardTop: { value: outwardTop },
    uWinTangentMask: { value: tangentMask },
    uWindowOpen: { value: openValues }
  };
}

/**
 * Pack cove / LED strip light uniforms.
 */
export function createStripUniforms(strips = []) {
  const count = Math.min(MAX_SHADER_STRIPS, strips.length);
  const bounds = Array.from({ length: MAX_SHADER_STRIPS }, () => new Vector4(0, 0, 0, 0));
  const heightLevel = Array.from({ length: MAX_SHADER_STRIPS }, () => new Vector4(2.6, 0, 0, 0));
  const tints = Array.from({ length: MAX_SHADER_STRIPS }, () => new Color('#ffd9b4'));

  for (let i = 0; i < count; i++) {
    const st = strips[i];
    const sp = st.config.span || st.config.bounds || [0, 0, 1, 1];
    bounds[i].set(
      Math.min(sp[0], sp[2]),
      Math.min(sp[1], sp[3]),
      Math.max(sp[0], sp[2]),
      Math.max(sp[1], sp[3])
    );
    heightLevel[i].set(st.config.position?.[1] ?? st.config.height ?? 2.62, 0, st.roomIndex || 0, 0);
    tints[i].copy(st.color);
  }

  return {
    uStripCount: { value: count },
    uStripBounds: { value: bounds },
    uStripHeightLevel: { value: heightLevel },
    uStripTint: { value: tints }
  };
}

/**
 * Resolve zero-UV procedural micro-texture channel (0=R wood, 1=G mineral, 2=B rug, 3=A fabric),
 * modulation amplitude, and world-space UV frequency from material `ohKind` / name.
 */
export function resolveMicroMaterialProfile(material) {
  const ohKind = String(material?.userData?.ohKind || material?.name || '').toLowerCase();
  // Do not override existing external .glb diffuse maps
  if (material?.map) {
    return { channel: 0, strength: 0.0, scale: 0.6 };
  }
  if (ohKind.includes('floor_wood') || ohKind.includes('floor_walnut')) {
    return { channel: 0, strength: 0.075, scale: 0.62 };
  }
  if (ohKind === 'oak' || ohKind === 'walnut' || ohKind === 'door' || ohKind === 'baseboard') {
    return { channel: 0, strength: 0.048, scale: 0.85 };
  }
  if (ohKind.includes('floor_tile') || ohKind.includes('floor_stone') || ohKind === 'stone') {
    return { channel: 1, strength: 0.064, scale: 0.625 };
  }
  if (ohKind === 'wall' || ohKind === 'wall_plaster' || ohKind === 'wall_cap' || ohKind === 'wall_cut_cap') {
    return { channel: 1, strength: 0.026, scale: 0.72 };
  }
  if (ohKind === 'rug' || ohKind === 'floor_rug') {
    return { channel: 2, strength: 0.08, scale: 0.92 };
  }
  if (
    ohKind === 'linen' ||
    ohKind === 'linen_light' ||
    ohKind === 'oatmeal' ||
    ohKind === 'terracotta' ||
    ohKind === 'sage' ||
    ohKind.startsWith('curtain_cloth')
  ) {
    return { channel: 3, strength: 0.068, scale: 1.05 };
  }
  return { channel: 1, strength: 0.0, scale: 0.65 };
}

/**
 * Lightweight cutaway clip for translucent exterior window glazing so lowered foreground walls
 * never leave floating glass panes above 0.42m.
 */
function attachTranslucentGlazingCutaway(material, ctx) {
  material.customProgramCacheKey = () => 'ha3d-glazing-cutaway-v11';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCutY = ctx.uCutY;
    shader.uniforms.uFacadeTop = ctx.uFacadeTop || { value: new Float32Array(MAX_SHADER_FACADES).fill(2.85) };
    shader.uniforms.uHasFacadeAttr = ctx.uHasFacadeAttr || { value: false };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float _facade;
        uniform bool uHasFacadeAttr;
        uniform float uCutY;
        uniform float uFacadeTop[${MAX_SHADER_FACADES}];
        varying vec3 vHaWorldPos;
        varying float vHaWallTop;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float haWallTop = uCutY;
        if (uHasFacadeAttr && _facade >= -0.5) {
          int fIdx = int(_facade + 0.5);
          for (int k = 0; k < ${MAX_SHADER_FACADES}; k++) {
            if (k == fIdx) haWallTop = uFacadeTop[k];
          }
        }
        vHaWallTop = haWallTop;
        vHaWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uCutY;
        varying vec3 vHaWorldPos;
        varying float vHaWallTop;`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (vHaWorldPos.y > min(uCutY, vHaWallTop)) {
          discard;
        }`
      );
  };
  material.needsUpdate = true;
}

/**
 * Enhance a MeshStandardMaterial with the parametric heightfield + smart cutaway + micro-texture + room lighting shader.
 */
export function attachFloorplanShader(material, ctx) {
  if (!material || !material.isMeshStandardMaterial) return;
  const matName = String(material.name || '');
  const ohKind = String(material.userData?.ohKind || matName).toLowerCase();

  if (/glass|glazing/i.test(matName) && material.transparent) {
    attachTranslucentGlazingCutaway(material, ctx);
    return;
  }
  if (/luminaire_diffuser/i.test(matName) && material.transparent) {
    return;
  }

  const samples = ctx.lowPower || ctx.mobile ? 12 : 24;
  const occWeight = (0.984 / samples).toFixed(5);
  const roomCount = Math.max(1, ctx.roomField.roomCount);
  const isWallCap = matName === 'wall_cut_cap' || ohKind === 'wall_cap';
  const isWallBody = matName === 'wall_plaster' || ohKind === 'wall';
  const isWindowFrame = matName === 'window_frame' || ohKind === 'frame';
  const microProfile = resolveMicroMaterialProfile(material);
  const microTex = ctx.microTexture || createMicroTexture();

  material.customProgramCacheKey = () =>
    `ha3d-floorplan-v11:${roomCount}:${samples}:${ctx.crossRoomFactor.toFixed(2)}:${isWallCap ? 1 : 0}:${isWallBody ? 1 : 0}:${isWindowFrame ? 1 : 0}`;

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, ctx.skyUniforms);
    Object.assign(shader.uniforms, ctx.windowUniforms);
    Object.assign(shader.uniforms, ctx.stripUniforms);
    shader.uniforms.uFieldMap = { value: ctx.fieldInfo.texture };
    shader.uniforms.uFieldRes = { value: ctx.fieldInfo.resolution };
    shader.uniforms.uBoundsLower = { value: ctx.fieldInfo.boundsLower };
    shader.uniforms.uBoundsSize = { value: ctx.fieldInfo.boundsSize };
    shader.uniforms.uMaxHeight = { value: ctx.fieldInfo.maxHeight };
    shader.uniforms.uCutY = ctx.uCutY;
    shader.uniforms.uFacadeTop = ctx.uFacadeTop || { value: new Float32Array(MAX_SHADER_FACADES).fill(2.85) };
    shader.uniforms.uHasFacadeAttr = ctx.uHasFacadeAttr || { value: false };
    shader.uniforms.uWallCapColor = ctx.uWallCapColor || { value: new Color('#cfc9bc') };
    shader.uniforms.uRoomColor = { value: ctx.roomField.roomColors };
    shader.uniforms.uRoomGlowMap = { value: ctx.roomField.glowTexture };
    shader.uniforms.uSpotRoom = { value: ctx.spotRooms };
    shader.uniforms.uCrossRoomAtten = { value: ctx.crossRoomFactor };
    shader.uniforms.uIsWallCap = { value: isWallCap };
    shader.uniforms.uIsWallOrCap = { value: isWallCap || isWallBody };
    shader.uniforms.uFrameDropOffset = { value: isWindowFrame ? 0.005 : 0.0 };
    shader.uniforms.uMicroMap = { value: microTex };
    shader.uniforms.uMicroChannel = { value: microProfile.channel };
    shader.uniforms.uMicroStrength = { value: microProfile.strength };
    shader.uniforms.uMicroScale = { value: microProfile.scale };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float _facade;
        uniform bool uHasFacadeAttr;
        uniform float uCutY;
        uniform float uFacadeTop[${MAX_SHADER_FACADES}];
        uniform float uFrameDropOffset;
        varying vec3 vHaWorldPos;
        varying float vHaWallTop;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float haRawY = transformed.y;
        float haWallTop = uCutY;
        if (uHasFacadeAttr && _facade >= -0.5) {
          int fIdx = int(_facade + 0.5);
          for (int k = 0; k < ${MAX_SHADER_FACADES}; k++) {
            if (k == fIdx) haWallTop = uFacadeTop[k];
          }
          float zBias = clamp((haRawY - haWallTop) * 0.0005, 0.0, 0.0016);
          transformed.y = min(transformed.y, haWallTop - zBias - uFrameDropOffset);
        }
        vHaWallTop = haWallTop;
        vHaWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    const fragmentPrelude = `
      varying vec3 vHaWorldPos;
      varying float vHaWallTop;
      uniform sampler2D uFieldMap;
      uniform float uFieldRes;
      uniform vec3 uBoundsLower;
      uniform vec3 uBoundsSize;
      uniform float uMaxHeight;
      uniform float uCutY;
      uniform vec3 uWallCapColor;
      uniform vec3 uRoomColor[${roomCount}];
      uniform sampler2D uRoomGlowMap;
      uniform float uCrossRoomAtten;
      uniform bool uIsWallCap;
      uniform bool uIsWallOrCap;

      uniform sampler2D uMicroMap;
      uniform int uMicroChannel;
      uniform float uMicroStrength;
      uniform float uMicroScale;

      uniform vec3 uSkyDir;
      uniform vec3 uSkyDome;
      uniform vec3 uSkyBeam;

      uniform int uWindowCount;
      uniform vec4 uWinCenterWidth[${MAX_SHADER_WINDOWS}];
      uniform vec4 uWinOutwardTop[${MAX_SHADER_WINDOWS}];
      uniform vec4 uWinTangentMask[${MAX_SHADER_WINDOWS}];
      uniform float uWindowOpen[${MAX_SHADER_WINDOWS}];

      uniform int uStripCount;
      uniform vec4 uStripBounds[${MAX_SHADER_STRIPS}];
      uniform vec4 uStripHeightLevel[${MAX_SHADER_STRIPS}];
      uniform vec3 uStripTint[${MAX_SHADER_STRIPS}];

      #if NUM_SPOT_LIGHTS > 0
        uniform int uSpotRoom[NUM_SPOT_LIGHTS];
      #endif

      float sampleHeightMeters(vec2 uv) {
        vec2 clampedUv = clamp(uv, vec2(0.001), vec2(0.999));
        vec2 st = clampedUv * uFieldRes - 0.5;
        vec2 iuv = floor(st);
        vec2 f = fract(st);
        float inv = 1.0 / uFieldRes;
        float h00 = texture2D(uFieldMap, (iuv + vec2(0.5, 0.5)) * inv).r;
        float h10 = texture2D(uFieldMap, (iuv + vec2(1.5, 0.5)) * inv).r;
        float h01 = texture2D(uFieldMap, (iuv + vec2(0.5, 1.5)) * inv).r;
        float h11 = texture2D(uFieldMap, (iuv + vec2(1.5, 1.5)) * inv).r;
        return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y) * uMaxHeight;
      }

      float contactShade(vec3 pos) {
        vec2 at = (pos.xz - uBoundsLower.xz) / uBoundsSize.xz;
        vec2 dir = vec2(0.985, 0.173);
        float occ = 0.0;
        for (int k = 0; k < ${samples}; k++) {
          float t = (float(k) + 0.5) / ${samples}.0;
          float r = 0.025 + t * t * 0.455;
          vec2 offsetUv = dir * (r / uBoundsSize.xz);
          float delta = sampleHeightMeters(at + offsetUv) - pos.y;
          occ += smoothstep(0.016 + r * 0.10, 0.045 + r * 1.18, delta);
          dir = mat2(-0.737368879, 0.675490294, -0.675490294, -0.737368879) * dir;
        }
        return max(0.34, 1.0 - occ * ${occWeight});
      }

      bool roomMatchesMask(int roomId, float loMask, float hiMask) {
        if (roomId <= 0) return false;
        if (loMask == 0.0 && hiMask == 0.0) return true;
        if (roomId <= 16) {
          float bit = exp2(float(roomId - 1));
          return mod(floor(loMask / bit), 2.0) >= 0.5;
        } else if (roomId <= 32) {
          float bit = exp2(float(roomId - 17));
          return mod(floor(hiMask / bit), 2.0) >= 0.5;
        }
        return false;
      }

      vec3 evalWindowAperture(
        vec3 p,
        vec3 normalW,
        vec4 cw,
        vec4 ot,
        vec2 tangentXZ,
        float opened
      ) {
        vec3 winCenter = vec3(cw.x, 0.5 * (cw.y + ot.y), cw.z);
        vec3 outward = normalize(vec3(ot.x, 0.0, ot.z));
        vec3 tangent = normalize(vec3(tangentXZ.x, 0.0, tangentXZ.y));
        float halfW = cw.w;
        float sill = cw.y;
        float topY = ot.y;
        float gain = ot.w;

        float inset = dot(winCenter - p, outward);
        float lateralP = dot(p - winCenter, tangent);
        float across = max(abs(lateralP) - halfW * 0.54, 0.0);
        float sky = exp(-0.22 * across * across - 0.105 * inset * inset) * (0.28 + 0.72 * opened);

        float reach = dot(uSkyDir, outward);
        float beam = 0.0;
        if (reach > 0.015 && inset > 0.0 && uSkyBeam.r > 0.0) {
          float t = inset / reach;
          vec3 hit = p + uSkyDir * t;
          float hitAcross = abs(dot(hit - winCenter, tangent));
          float penumbra = 0.16 + min(t * 0.055, 0.46);
          float through = 1.0 - smoothstep(-penumbra, penumbra, hitAcross - halfW * opened);
          through *= smoothstep(sill - penumbra, sill + penumbra, hit.y) *
            (1.0 - smoothstep(topY - penumbra, topY + penumbra, hit.y));
          beam = through * smoothstep(0.0, 0.15, opened) * smoothstep(0.01, 0.32, reach) *
            (0.18 + 0.82 * max(0.0, dot(normalW, uSkyDir))) * exp(-0.075 * t);
        }
        return gain * (uSkyDome * sky * (0.41 + 0.59 * max(0.0, normalW.y)) + uSkyBeam * beam);
      }

      vec3 computeDaylightApertures(vec3 p, vec3 nw, int roomId) {
        if (uSkyDome.r <= 0.0 || p.y > uCutY - 0.04) return vec3(0.0);
        vec3 acc = vec3(0.0);
        for (int i = 0; i < ${MAX_SHADER_WINDOWS}; i++) {
          if (i >= uWindowCount) break;
          vec4 tm = uWinTangentMask[i];
          if (!roomMatchesMask(roomId, tm.y, tm.w)) continue;
          acc += evalWindowAperture(p, nw, uWinCenterWidth[i], uWinOutwardTop[i], tm.xz, uWindowOpen[i]);
        }
        return acc;
      }

      vec3 computeStripIrradiance(vec3 p, vec3 n, int roomId) {
        vec3 light = vec3(0.0);
        for (int i = 0; i < ${MAX_SHADER_STRIPS}; i++) {
          if (i >= uStripCount) break;
          vec4 hl = uStripHeightLevel[i];
          float level = hl.y;
          if (level <= 0.0001) continue;
          int stripRoom = int(hl.z + 0.5);
          if (stripRoom > 0 && roomId > 0 && roomId != stripRoom) continue;

          vec4 b = uStripBounds[i];
          vec2 span = b.zw - b.xy;
          vec2 inside = clamp((p.xz - b.xy) / max(span, vec2(0.05)), 0.0, 1.0);
          float inBox = inside.x * (1.0 - inside.x) * inside.y * (1.0 - inside.y);
          float roomFactor = mix(0.28, 1.0, smoothstep(0.0, 0.04, inBox));
          vec4 d = vec4(p.x - b.x, b.z - p.x, p.z - b.y, b.w - p.z);
          vec2 outside = max(max(b.xy - p.xz, p.xz - b.zw), 0.0);
          float h = hl.x - p.y;
          vec4 corner = vec4(outside.y, outside.y, outside.x, outside.x);
          vec4 distSq = d * d + corner * corner + h * h + 0.13;
          vec4 cosAngle = clamp((d * vec4(n.x, n.x, n.z, n.z) + h * n.y) * inversesqrt(distSq), 0.0, 1.0);
          vec4 falloff = (0.26 + 0.74 * cosAngle) / (0.87 + 1.7 * d * d + 0.74 * h * h + 2.0 * corner * corner);
          light += uStripTint[i] * (level * roomFactor * dot(falloff, vec4(0.36)));
        }
        return light;
      }
    `;

    const patchedLightsBegin = ShaderChunk.lights_fragment_begin.replace(
      REQUIRED_SPOTLIGHT_ANCHOR,
      `${REQUIRED_SPOTLIGHT_ANCHOR}
        if (uSpotRoom[i] > 0 && haRoomId != uSpotRoom[i]) {
          directLight.color *= uCrossRoomAtten;
        }
        {
          float hotspot = max(directLight.color.r, max(directLight.color.g, directLight.color.b));
          directLight.color *= 0.34 / (1.0 + 0.082 * hotspot);
        }
        haLampRGB += directLight.color * (0.1 + 0.24 * max(dot(normal, directLight.direction), 0.0));`
    );

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${fragmentPrelude}`)
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (vHaWorldPos.y > uCutY) {
          discard;
        }
        vec3 haWorldNormalPre = inverseTransformDirection(normal, viewMatrix);
        if (uIsWallOrCap && (uIsWallCap || vHaWorldPos.y >= vHaWallTop - 0.06) && haWorldNormalPre.y > 0.85) {
          diffuseColor.rgb = mix(diffuseColor.rgb, uWallCapColor, 0.72);
        }
        if (uMicroStrength > 0.001) {
          vec3 haRelPos = vHaWorldPos - uBoundsLower;
          vec3 haAbsN = abs(haWorldNormalPre);
          vec2 haMicroUv = (haAbsN.y >= haAbsN.x && haAbsN.y >= haAbsN.z)
            ? haRelPos.xz
            : (haAbsN.x >= haAbsN.z ? haRelPos.zy : haRelPos.xy);
          vec4 haMicroTex = texture2D(uMicroMap, haMicroUv * uMicroScale);
          float haMicroVal = uMicroChannel == 0 ? haMicroTex.r
            : (uMicroChannel == 1 ? haMicroTex.g
            : (uMicroChannel == 2 ? haMicroTex.b : haMicroTex.a));
          float haMicroDelta = haMicroVal - 0.5;
          diffuseColor.rgb *= clamp(1.0 + haMicroDelta * uMicroStrength * 2.0, 0.84, 1.16);
          roughnessFactor = clamp(roughnessFactor - haMicroDelta * uMicroStrength * 0.65, 0.08, 1.0);
        }`
      )
      .replace(
        '#include <lights_fragment_begin>',
        `
        int haRoomId = 0;
        vec3 haLampRGB = vec3(0.0);
        vec2 haFieldUv = (vHaWorldPos.xz - uBoundsLower.xz) / uBoundsSize.xz;
        if (all(greaterThanEqual(haFieldUv, vec2(0.0))) && all(lessThan(haFieldUv, vec2(1.0)))) {
          haRoomId = int(texture2D(uFieldMap, haFieldUv).g * 255.0 + 0.5);
        }
        ${patchedLightsBegin}
        `
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        if (haRoomId > 0) {
          reflectedLight.indirectDiffuse += uRoomColor[haRoomId - 1] * diffuseColor.rgb * 0.38;
        }
        if (uStripCount > 0) {
          vec3 stripLux = computeStripIrradiance(vHaWorldPos, inverseTransformDirection(normal, viewMatrix), haRoomId);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * stripLux * 1.35;
          haLampRGB += stripLux * 1.35;
        }`
      )
      .replace(
        '#include <opaque_fragment>',
        `
        vec3 nWorld = inverseTransformDirection(normal, viewMatrix);
        float skyFactor = mix(0.93, contactShade(vHaWorldPos), smoothstep(0.12, 0.81, nWorld.y));
        vec3 roomGlow = vec3(0.0);
        if (haRoomId > 0) {
          vec2 interiorUv = haFieldUv + nWorld.xz * 0.067 / uBoundsSize.xz;
          roomGlow = texture2D(uRoomGlowMap, interiorUv).rgb * 2.0;
          roomGlow *= 1.0 - smoothstep(uCutY - 0.37, uCutY - 0.04, vHaWorldPos.y);
          roomGlow *= 0.60 + 0.40 * max(nWorld.y, 0.0);
        }
        haLampRGB += roomGlow;
        outgoingLight += diffuseColor.rgb * (roomGlow + computeDaylightApertures(vHaWorldPos, nWorld, haRoomId));
        outgoingLight *= mix(vec3(0.18, 0.146, 0.124), vec3(1.0), skyFactor);
        #include <opaque_fragment>`
      )
      .replace(
        '#include <tonemapping_fragment>',
        `#include <tonemapping_fragment>
        float lampPeak = max(haLampRGB.r, max(haLampRGB.g, haLampRGB.b));
        if (lampPeak > 0.0001 && vHaWorldPos.y < uCutY - 0.09) {
          vec3 tint = haLampRGB / lampPeak;
          float k = 1.0 - exp(-lampPeak * 1.25);
          vec3 adjusted = gl_FragColor.rgb * (0.585 + 0.415 * tint);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, adjusted, k);
        }`
      );
  };

  material.needsUpdate = true;
}
