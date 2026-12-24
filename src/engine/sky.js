/**
 * Astronomical solar trajectory, weather cloud attenuation, golden-hour warmth,
 * and soft nighttime cutaway ambient floor controller.
 * Model convention: meters, X = East, Y = Up, Z = South (rotated by northDeg when non-zero).
 */
import { Vector3 } from 'three';

const WEATHER_OVERCAST = {
  sunny: 0,
  clear: 0,
  'clear-night': 0,
  partlycloudy: 0.42,
  windy: 0.22,
  'windy-variant': 0.56,
  cloudy: 0.86,
  exceptional: 0.5,
  fog: 0.98,
  rainy: 0.97,
  pouring: 1.0,
  snowy: 0.96,
  'snowy-rainy': 1.0,
  lightning: 1.0,
  'lightning-rainy': 1.0,
  hail: 1.0
};

export function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * Compute solar elevation and azimuth (degrees clockwise from North: E=90, S=180, W=270)
 * from UTC timestamp (ms) and observer latitude/longitude (UTC+8 standard meridian fallback: 30.0°N, 120.0°E).
 */
export function computeSolarPosition(ms, lat = 30.0, lon = 120.0) {
  const deg = Math.PI / 180;
  const d = ms / 86400000 - 10957.5;
  const g = deg * (357.529 + 0.98560028 * d);
  const mean = 280.459 + 0.98564736 * d;
  const lambda = deg * (mean + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g));
  const tilt = deg * (23.439 - 0.00000036 * d);
  const ra = Math.atan2(Math.cos(tilt) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(tilt) * Math.sin(lambda));
  const h = (280.46061837 + 360.98564736629 * d + lon) * deg - ra;
  const p = lat * deg;
  const up = Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(h);
  const elevation = Math.asin(Math.max(-1, Math.min(1, up))) / deg;
  const azimuth =
    (540 +
      Math.atan2(
        Math.sin(h),
        Math.cos(h) * Math.sin(p) - Math.tan(dec) * Math.cos(p)
      ) /
        deg) %
    360;
  return { elevation, azimuth };
}

/** Derive approximate observer longitude from local timezone offset when HA geo is absent. */
function estimateLongitudeFromTimezone(nowMs) {
  const offsetMinutes = -new Date(nowMs).getTimezoneOffset(); // e.g. UTC+8 => +480
  const lon = (offsetMinutes / 60) * 15;
  return Number.isFinite(lon) && Math.abs(lon) <= 180 ? lon : 120;
}

export function describeSkyPhase(elevation, cover) {
  if (elevation <= -6) return { phase: 'night', label: '静谧柔夜' };
  if (elevation <= 5) return { phase: 'golden', label: cover > 0.65 ? '暮色微光' : '日落余晖' };
  if (cover >= 0.72) return { phase: 'overcast', label: '阴云柔光' };
  if (elevation < 20) return { phase: 'morning', label: '晨光漫射' };
  return { phase: 'day', label: '晴朗日光' };
}

/**
 * Create sky lighting controller updating HemisphereLight, DirectionalLight (sun + fill),
 * and shader uniforms uSkyDir, uSkyDome, uSkyBeam.
 */
export function createSkyController({
  ambient,
  sun,
  fill,
  center,
  northDeg = 0,
  config = null,
  // UTC+8 standard meridian fallback (30.0°N, 120.0°E) when both sun.sun and hass.config geo are absent
  defaultCityGeo = { latitude: 30.0, longitude: 120.0 }
}) {
  const uniforms = {
    uSkyDir: { value: new Vector3(0, 1, 0) },
    uSkyDome: { value: new Vector3(0, 0, 0) },
    uSkyBeam: { value: new Vector3(0, 0, 0) }
  };

  let lastSignature = '';
  let latestReport = null;

  function sync(states = {}, weatherId = null, windowOpenSignature = '', nowMs = Date.now()) {
    const solar = states?.['sun.sun'];
    const attrs = solar?.attributes;
    const valid = solar && solar.state !== 'unavailable' && solar.state !== 'unknown';
    const goodEl = valid && Number.isFinite(attrs?.elevation) && Math.abs(attrs.elevation) <= 90;
    const goodAz = valid && Number.isFinite(attrs?.azimuth) && attrs.azimuth >= 0 && attrs.azimuth <= 360;

    const hasGeo = Number.isFinite(config?.latitude) && Number.isFinite(config?.longitude);
    const fallbackLat = hasGeo ? config.latitude : defaultCityGeo.latitude;
    const fallbackLon = hasGeo
      ? config.longitude
      : (defaultCityGeo.longitude ?? estimateLongitudeFromTimezone(nowMs));

    const calc = goodEl && goodAz
      ? null
      : computeSolarPosition(Math.floor(nowMs / 60000) * 60000, fallbackLat, fallbackLon);

    const el = goodEl ? attrs.elevation : calc.elevation;
    const rawAz = goodAz ? attrs.azimuth : calc.azimuth;
    // Rotate solar azimuth into plan local frame when north_deg != 0
    const az = ((rawAz - (Number.isFinite(northDeg) ? northDeg : 0)) % 360 + 360) % 360;

    const wx = weatherId ? states?.[weatherId] : null;
    const condition = wx?.state;
    const cloud = wx?.attributes?.cloud_coverage;
    const overcast =
      typeof condition === 'string' && Object.hasOwn(WEATHER_OVERCAST, condition)
        ? WEATHER_OVERCAST[condition]
        : 0.26;
    const cover =
      Number.isFinite(cloud) && cloud >= 0 && cloud <= 100
        ? Math.max(overcast * 0.7, cloud * 0.01)
        : overcast;

    const sig = [el.toFixed(4), az.toFixed(4), cover.toFixed(4), windowOpenSignature].join('/');
    if (sig === lastSignature && latestReport) {
      return false;
    }
    lastSignature = sig;

    const rad = Math.PI / 180;
    const alt = el * rad;
    const angle = az * rad;
    const dir = uniforms.uSkyDir.value.set(
      Math.sin(angle) * Math.cos(alt),
      Math.sin(alt),
      -Math.cos(angle) * Math.cos(alt)
    );

    const twilight = smoothstep(-8, 5, el);
    const day = 0.48 * twilight + 0.52 * smoothstep(-3, 32, el);
    const golden = twilight * (1 - smoothstep(3, 26, el)) * (1 - 0.65 * cover);
    const clear = smoothstep(-0.7, 10, el) * (1 - 0.94 * cover * cover);

    if (ambient && sun && fill && center) {
      ambient.intensity = 0.47 + day * (0.69 - 0.115 * cover);
      ambient.color.setRGB(
        0.53 + 0.47 * day + 0.18 * golden,
        0.65 + 0.335 * day - 0.071 * golden,
        0.96 + 0.028 * day - 0.34 * golden
      );
      ambient.groundColor.setRGB(
        0.36 + 0.5 * day,
        0.41 + 0.32 * day,
        0.65 - 0.03 * day
      );

      sun.position.copy(center).addScaledVector(dir, 18);
      sun.target.position.copy(center);
      sun.color.setRGB(1, 0.96 - 0.4 * golden, 0.87 - 0.63 * golden);
      sun.intensity = clear * (0.28 + 0.33 * day);

      fill.position.copy(center).add(new Vector3(-4, 13, 6));
      fill.target.position.copy(center);
      fill.color.setRGB(
        0.51 + 0.49 * day,
        0.65 + 0.295 * day - 0.1 * golden,
        1 - 0.11 * day - 0.22 * golden
      );
      fill.intensity = 0.165 + day * (0.465 - 0.088 * cover);

      // Soft nighttime cutaway illumination floor: keeps walls & furniture readable at night without washing highlights
      const dusk = 1 - smoothstep(-1, 10, el);
      if (dusk > 0) {
        const warm = (c, r, g, b) =>
          c.setRGB(c.r + (r - c.r) * dusk, c.g + (g - c.g) * dusk, c.b + (b - c.b) * dusk);
        warm(ambient.color, 0.99, 0.955, 0.925);
        warm(ambient.groundColor, 0.8, 0.725, 0.65);
        warm(fill.color, 1.0, 0.96, 0.9);
      }
      ambient.intensity = Math.max(ambient.intensity, 0.91 + 0.065 * day);
      fill.intensity = Math.max(fill.intensity, 0.37 + 0.085 * day);
    }

    uniforms.uSkyDome.value
      .set(1, 0.965 - 0.13 * golden, 0.93 - 0.33 * golden)
      .multiplyScalar(day * (0.49 - 0.105 * cover));
    uniforms.uSkyBeam.value
      .set(1, 0.85 - 0.46 * golden, 0.63 - 0.51 * golden)
      .multiplyScalar(clear * (1.54 + 0.23 * day));

    const phaseInfo = describeSkyPhase(el, cover);
    latestReport = {
      elevation: Number(el.toFixed(2)),
      azimuth: Number(rawAz.toFixed(2)),
      effectiveAzimuth: Number(az.toFixed(2)),
      source: goodEl && goodAz ? 'sun.sun' : hasGeo ? 'solar-position' : 'local-solar-estimate',
      day: Number(day.toFixed(4)),
      golden: Number(golden.toFixed(4)),
      clear: Number(clear.toFixed(4)),
      cover: Number(cover.toFixed(4)),
      phase: phaseInfo.phase,
      phaseLabel: phaseInfo.label
    };
    return true;
  }

  return {
    sync,
    uniforms,
    report: () => latestReport
  };
}
