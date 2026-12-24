/**
 * Zero-backend interactive showcase controller for HA 3D Floorplan Demo
 * (https://leidao.github.io/ha-3d-floorplan/ · https://github.com/leidao/ha-3d-floorplan).
 * Drives <ha-3d-home-card> with an in-memory Home Assistant state simulator,
 * 00:00-24:00 astronomical solar scrubber, weather toggle, 4 showroom apartment presets,
 * and physical wall-switch `fallback` / honest cover motor simulation.
 */
import '../src/card/index.js';
import { computeSolarPosition } from '../src/engine/index.js';
import manifest from './generated-manifest.json';

const BASE_DATE_UTC_MS = Date.UTC(2026, 4, 15, -8, 0, 0);
const DEMO_CITY_LAT = 31.2;
const DEMO_CITY_LON = 121.5;

function buildSunny3brPreset() {
  return {
    config: {
      title: '晴居 · 南北通透三室两厅样板间',
      model_url: manifest.sunny3br.glb,
      default_camera: 'axon',
      weather_entity: 'weather.demo_home',
      bindings: {
        lights: {
          light_living_main: 'light.demo_living_ceiling',
          light_living_cove: {
            entity: 'light.demo_living_cove',
            fallback: 'switch.demo_living_cove_wall',
            name: '客餐厅暖光灯带'
          },
          light_dining_pendant: 'light.demo_dining_pendant',
          light_master_main: 'light.demo_master_ceiling',
          light_south_main: 'light.demo_south_ceiling',
          light_north_main: 'light.demo_north_ceiling',
          light_study_lamp: 'light.demo_study_lamp',
          light_kitchen_main: 'light.demo_kitchen_panel',
          light_balcony_main: 'switch.demo_balcony_light'
        },
        curtains: {
          curtain_living_balcony: 'cover.demo_living_curtain',
          curtain_master_bay: 'cover.demo_master_curtain'
        },
        climates: {
          living: 'climate.demo_living_ac',
          bedroom_master: 'climate.demo_master_ac'
        },
        sensors: {
          temperature: 'sensor.demo_indoor_temp',
          humidity: 'sensor.demo_indoor_humidity'
        }
      }
    },
    states: {
      'light.demo_living_ceiling': {
        state: 'on',
        attributes: {
          friendly_name: '客厅吸顶主灯',
          brightness: 230,
          color_temp_kelvin: 3200,
          min_color_temp_kelvin: 2700,
          max_color_temp_kelvin: 6500,
          supported_color_modes: ['color_temp']
        }
      },
      'light.demo_living_cove': {
        state: 'on',
        attributes: {
          friendly_name: '客餐厅暖光灯带',
          brightness: 205,
          color_temp_kelvin: 2850,
          min_color_temp_kelvin: 2700,
          max_color_temp_kelvin: 5000,
          supported_color_modes: ['color_temp']
        }
      },
      'switch.demo_living_cove_wall': {
        state: 'on',
        attributes: {
          friendly_name: '客餐厅灯带物理墙控'
        }
      },
      'light.demo_dining_pendant': {
        state: 'off',
        attributes: {
          friendly_name: '餐厅吊灯',
          brightness: 220,
          supported_color_modes: ['brightness']
        }
      },
      'light.demo_master_ceiling': {
        state: 'off',
        attributes: {
          friendly_name: '主卧主灯',
          brightness: 215,
          color_temp_kelvin: 2900,
          min_color_temp_kelvin: 2700,
          max_color_temp_kelvin: 6000,
          supported_color_modes: ['color_temp']
        }
      },
      'light.demo_south_ceiling': {
        state: 'off',
        attributes: {
          friendly_name: '南次卧吸顶灯',
          brightness: 220,
          supported_color_modes: ['brightness']
        }
      },
      'light.demo_north_ceiling': {
        state: 'off',
        attributes: {
          friendly_name: '北次卧吸顶灯',
          brightness: 210,
          supported_color_modes: ['brightness']
        }
      },
      'light.demo_study_lamp': {
        state: 'off',
        attributes: {
          friendly_name: '斜角书房阅读灯',
          brightness: 240,
          color_temp_kelvin: 3500,
          supported_color_modes: ['color_temp']
        }
      },
      'light.demo_kitchen_panel': {
        state: 'off',
        attributes: {
          friendly_name: '北厨房平板灯',
          supported_color_modes: ['onoff']
        }
      },
      'switch.demo_balcony_light': {
        state: 'off',
        attributes: {
          friendly_name: '南阳台吸顶开关'
        }
      },
      'cover.demo_living_curtain': {
        state: 'open',
        attributes: {
          friendly_name: '客厅阳台电动纱帘',
          current_position: 72,
          supported_features: 15 // OPEN(1) | CLOSE(2) | SET_POSITION(4) | STOP(8)
        }
      },
      'cover.demo_master_curtain': {
        state: 'open',
        attributes: {
          friendly_name: '主卧飘窗遮光帘',
          current_position: 55,
          supported_features: 15
        }
      },
      'climate.demo_living_ac': {
        state: 'cool',
        attributes: {
          friendly_name: '客餐厅中央空调',
          hvac_modes: ['off', 'cool', 'heat', 'dry', 'auto'],
          temperature: 25.0,
          current_temperature: 24.2,
          min_temp: 16,
          max_temp: 30,
          target_temp_step: 0.5
        }
      },
      'climate.demo_master_ac': {
        state: 'off',
        attributes: {
          friendly_name: '主卧壁挂空调',
          hvac_modes: ['off', 'cool', 'heat', 'fan_only', 'auto'],
          temperature: 26.0,
          current_temperature: 24.6,
          min_temp: 17,
          max_temp: 30,
          target_temp_step: 1
        }
      },
      'sensor.demo_indoor_temp': {
        state: '24.2',
        attributes: {
          friendly_name: '室内平均温度',
          unit_of_measurement: '°C',
          device_class: 'temperature'
        }
      },
      'sensor.demo_indoor_humidity': {
        state: '48',
        attributes: {
          friendly_name: '室内相对湿度',
          unit_of_measurement: '%',
          device_class: 'humidity'
        }
      }
    }
  };
}

function buildMinimal2brPreset() {
  return {
    config: {
      title: '极简 · 两室入门样板（仅 2 盏灯 0 传感器）',
      model_url: manifest.minimal2br.glb,
      default_camera: 'axon',
      weather_entity: 'weather.demo_home',
      bindings: {
        lights: {
          light_living_main: 'light.demo_minimal_living',
          light_master_main: 'light.demo_minimal_master'
        },
        switches: {},
        curtains: {},
        climates: {},
        sensors: {}
      }
    },
    states: {
      'light.demo_minimal_living': {
        state: 'on',
        attributes: {
          friendly_name: '客厅主灯',
          supported_color_modes: ['onoff']
        }
      },
      'light.demo_minimal_master': {
        state: 'off',
        attributes: {
          friendly_name: '主卧主灯',
          supported_color_modes: ['onoff']
        }
      }
    }
  };
}

function buildBlindtestAPreset() {
  return {
    config: {
      title: '实测 A · 82㎡ 紧凑两居（墙控 fallback）',
      model_url: manifest.blindtestA.glb,
      default_camera: 'axon',
      weather_entity: 'weather.demo_home',
      bindings: {
        lights: {
          living_main: {
            entity: 'light.demo_a_living_main',
            name: '客厅吸顶主灯'
          },
          living_strip: {
            entity: 'light.demo_a_living_strip',
            fallback: 'switch.demo_a_living_strip_wall',
            name: '客厅氛围灯带'
          },
          master_main: {
            entity: 'light.demo_a_master_main',
            name: '主卧吸顶灯'
          }
        },
        switches: {},
        curtains: {},
        climates: {
          living: {
            entity: 'climate.demo_a_living_ac',
            name: '客厅壁挂空调'
          }
        },
        sensors: {}
      }
    },
    states: {
      'light.demo_a_living_main': {
        state: 'on',
        attributes: {
          friendly_name: '客厅吸顶主灯',
          brightness: 235,
          color_temp_kelvin: 3200,
          min_color_temp_kelvin: 2700,
          max_color_temp_kelvin: 6500,
          supported_color_modes: ['color_temp']
        }
      },
      // Starts in wall-switched-off (`unavailable`) state so fallback recovery UI is immediately visible & testable!
      'light.demo_a_living_strip': {
        state: 'unavailable',
        attributes: {
          friendly_name: '客厅氛围灯带',
          brightness: 200,
          color_temp_kelvin: 2750,
          min_color_temp_kelvin: 2700,
          max_color_temp_kelvin: 5000,
          supported_color_modes: ['color_temp']
        }
      },
      'switch.demo_a_living_strip_wall': {
        state: 'on',
        attributes: {
          friendly_name: '客厅灯带物理墙控'
        }
      },
      'light.demo_a_master_main': {
        state: 'off',
        attributes: {
          friendly_name: '主卧吸顶灯',
          brightness: 215,
          color_temp_kelvin: 2900,
          min_color_temp_kelvin: 2700,
          max_color_temp_kelvin: 6000,
          supported_color_modes: ['color_temp']
        }
      },
      'climate.demo_a_living_ac': {
        state: 'cool',
        attributes: {
          friendly_name: '客厅壁挂空调',
          hvac_modes: ['off', 'cool', 'heat', 'dry', 'auto'],
          temperature: 25.0,
          current_temperature: 24.5,
          min_temp: 16,
          max_temp: 30,
          target_temp_step: 0.5
        }
      }
    }
  };
}

function buildBlindtestBPreset() {
  return {
    config: {
      title: '实测 B · 120㎡ 南北通透 L 厅三居（飘窗+全屋定制）',
      model_url: manifest.blindtestB.glb,
      default_camera: 'axon',
      weather_entity: 'weather.demo_home',
      bindings: {
        lights: {
          light_living_main: { entity: 'light.demo_b_living_main', name: '客厅主灯' },
          light_dining_pendant: { entity: 'light.demo_b_dining_pendant', name: '餐厅吊灯' },
          light_entryway_downlight: { entity: 'light.demo_b_entry_downlight', name: '玄关筒灯' },
          light_balcony_main: { entity: 'switch.demo_b_balcony_panel_2_1', name: '阳台吸顶灯' },
          light_master_main: { entity: 'light.demo_b_master_main', name: '主卧吸顶灯' },
          light_master_cove: {
            entity: 'light.demo_b_master_cove',
            fallback: 'switch.demo_b_master_cove_wall',
            name: '主卧床头灯带'
          },
          light_second_bedroom_main: { entity: 'light.demo_b_second_main', name: '次卧主灯' },
          light_study_main: { entity: 'light.demo_b_study_main', name: '书房主灯' },
          light_study_desk_lamp: { entity: 'switch.demo_b_study_lamp', name: '书房护眼台灯' },
          light_kitchen_panel: { entity: 'light.demo_b_kitchen_panel', name: '厨房平板灯' },
          light_common_bath_main: { entity: 'light.demo_b_common_bath', name: '公卫吸顶灯' },
          light_master_bath_main: { entity: 'light.demo_b_master_bath', name: '主卫镜前灯' }
        },
        switches: {},
        curtains: {
          curtain_balcony: { entity: 'cover.demo_b_balcony_curtain', name: '阳台电动窗帘' },
          curtain_master_bay: { entity: 'cover.demo_b_master_bay_curtain', name: '主卧飘窗窗帘' },
          curtain_second_bedroom: { entity: 'cover.demo_b_second_curtain', name: '次卧窗帘' }
        },
        climates: {
          living: { entity: 'climate.demo_b_living_ac', name: '客厅立式空调' },
          bedroom_master: { entity: 'climate.demo_b_master_ac', name: '主卧壁挂空调' },
          bedroom_second: { entity: 'climate.demo_b_second_ac', name: '次卧壁挂空调' }
        },
        sensors: {
          temperature: 'sensor.demo_b_indoor_temp',
          humidity: 'sensor.demo_b_indoor_humidity'
        }
      }
    },
    states: {
      'light.demo_b_living_main': {
        state: 'on',
        attributes: {
          friendly_name: '客厅主灯',
          brightness: 235,
          color_temp_kelvin: 3100,
          min_color_temp_kelvin: 2700,
          max_color_temp_kelvin: 6500,
          supported_color_modes: ['color_temp']
        }
      },
      'light.demo_b_dining_pendant': {
        state: 'on',
        attributes: {
          friendly_name: '餐厅吊灯',
          brightness: 225,
          color_temp_kelvin: 2900,
          min_color_temp_kelvin: 2700,
          max_color_temp_kelvin: 5500,
          supported_color_modes: ['color_temp']
        }
      },
      'light.demo_b_entry_downlight': {
        state: 'off',
        attributes: {
          friendly_name: '玄关筒灯',
          brightness: 210,
          supported_color_modes: ['brightness']
        }
      },
      'switch.demo_b_balcony_panel_2_1': {
        state: 'off',
        attributes: { friendly_name: '阳台吸顶灯开关' }
      },
      'light.demo_b_master_main': {
        state: 'on',
        attributes: {
          friendly_name: '主卧吸顶灯',
          brightness: 220,
          color_temp_kelvin: 2900,
          min_color_temp_kelvin: 2700,
          max_color_temp_kelvin: 6000,
          supported_color_modes: ['color_temp']
        }
      },
      'light.demo_b_master_cove': {
        state: 'on',
        attributes: {
          friendly_name: '主卧床头灯带',
          brightness: 190,
          color_temp_kelvin: 2700,
          min_color_temp_kelvin: 2700,
          max_color_temp_kelvin: 5000,
          supported_color_modes: ['color_temp']
        }
      },
      'switch.demo_b_master_cove_wall': {
        state: 'on',
        attributes: { friendly_name: '主卧灯带物理墙控' }
      },
      'light.demo_b_second_main': {
        state: 'off',
        attributes: {
          friendly_name: '次卧主灯',
          brightness: 215,
          supported_color_modes: ['brightness']
        }
      },
      'light.demo_b_study_main': {
        state: 'off',
        attributes: {
          friendly_name: '书房主灯',
          brightness: 225,
          supported_color_modes: ['brightness']
        }
      },
      'switch.demo_b_study_lamp': {
        state: 'off',
        attributes: { friendly_name: '书房护眼台灯' }
      },
      'light.demo_b_kitchen_panel': {
        state: 'off',
        attributes: {
          friendly_name: '厨房平板灯',
          supported_color_modes: ['onoff']
        }
      },
      'light.demo_b_common_bath': {
        state: 'off',
        attributes: {
          friendly_name: '公卫吸顶灯',
          supported_color_modes: ['onoff']
        }
      },
      'light.demo_b_master_bath': {
        state: 'off',
        attributes: {
          friendly_name: '主卫镜前灯',
          supported_color_modes: ['onoff']
        }
      },
      'cover.demo_b_balcony_curtain': {
        state: 'open',
        attributes: {
          friendly_name: '阳台电动窗帘',
          current_position: 65,
          supported_features: 15
        }
      },
      'cover.demo_b_master_bay_curtain': {
        state: 'open',
        attributes: {
          friendly_name: '主卧飘窗窗帘',
          current_position: 55,
          supported_features: 15
        }
      },
      'cover.demo_b_second_curtain': {
        state: 'open',
        attributes: {
          friendly_name: '次卧窗帘',
          current_position: 50,
          supported_features: 15
        }
      },
      'climate.demo_b_living_ac': {
        state: 'cool',
        attributes: {
          friendly_name: '客厅立式空调',
          hvac_modes: ['off', 'cool', 'heat', 'dry', 'auto'],
          temperature: 24.5,
          current_temperature: 24.1,
          min_temp: 16,
          max_temp: 30,
          target_temp_step: 0.5
        }
      },
      'climate.demo_b_master_ac': {
        state: 'cool',
        attributes: {
          friendly_name: '主卧壁挂空调',
          hvac_modes: ['off', 'cool', 'heat', 'dry', 'auto'],
          temperature: 25.5,
          current_temperature: 24.8,
          min_temp: 16,
          max_temp: 30,
          target_temp_step: 0.5
        }
      },
      'climate.demo_b_second_ac': {
        state: 'off',
        attributes: {
          friendly_name: '次卧壁挂空调',
          hvac_modes: ['off', 'cool', 'heat', 'fan_only'],
          temperature: 26.0,
          current_temperature: 25.2,
          min_temp: 17,
          max_temp: 30,
          target_temp_step: 1
        }
      },
      'sensor.demo_b_indoor_temp': {
        state: '24.3',
        attributes: {
          friendly_name: '室内平均温度',
          unit_of_measurement: '°C',
          device_class: 'temperature'
        }
      },
      'sensor.demo_b_indoor_humidity': {
        state: '49',
        attributes: {
          friendly_name: '室内相对湿度',
          unit_of_measurement: '%',
          device_class: 'humidity'
        }
      }
    }
  };
}

const PRESETS = {
  sunny3br: buildSunny3brPreset,
  minimal2br: buildMinimal2brPreset,
  blindtestA: buildBlindtestAPreset,
  blindtestB: buildBlindtestBPreset
};

const FALLBACK_PAIR_BY_PRESET = {
  sunny3br: { light: 'light.demo_living_cove', wall: 'switch.demo_living_cove_wall' },
  blindtestA: { light: 'light.demo_a_living_strip', wall: 'switch.demo_a_living_strip_wall' },
  blindtestB: { light: 'light.demo_b_master_cove', wall: 'switch.demo_b_master_cove_wall' }
};

const cardEl = document.getElementById('demo-card');
const sliderEl = document.querySelector('[data-testid="solar-slider"]');
const timeLabelEl = document.querySelector('[data-testid="solar-time-label"]');
const presetBtns = [...document.querySelectorAll('[data-preset]')];
const weatherBtns = [...document.querySelectorAll('[data-weather]')];
const fallbackBtn = document.querySelector('[data-testid="toggle-cove-fallback"]');

let currentPresetKey = 'sunny3br';
let minutesOfDay = 750;
let weatherState = 'sunny';
let wsConnected = true;
let entityStates = {};
let coverMotorDelayMs = 45;
const activeCoverTimers = new Map();

function formatTime(mins) {
  const h = Math.floor(mins / 60) % 24;
  const m = Math.floor(mins % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function scheduleCoverMovement(entityId, targetPos) {
  const prevTimer = activeCoverTimers.get(entityId);
  if (prevTimer) clearInterval(prevTimer);

  const cur = entityStates[entityId];
  if (!cur) return;
  const startPos = Number.isFinite(cur.attributes?.current_position)
    ? cur.attributes.current_position
    : 50;

  if (Math.abs(targetPos - startPos) <= 1 || coverMotorDelayMs <= 0) {
    entityStates = {
      ...entityStates,
      [entityId]: {
        ...cur,
        state: targetPos > 0 ? 'open' : 'closed',
        attributes: { ...(cur.attributes || {}), current_position: targetPos }
      }
    };
    pushHass();
    return;
  }

  // Two-step motor simulation so STOP (`stop_cover`) can genuinely halt mid-travel!
  const midPos = Math.round((startPos + targetPos) * 0.5);
  entityStates = {
    ...entityStates,
    [entityId]: {
      ...cur,
      state: targetPos > startPos ? 'opening' : 'closing',
      attributes: { ...(cur.attributes || {}), current_position: startPos }
    }
  };
  pushHass();

  let stepCount = 0;
  const interval = setInterval(() => {
    stepCount++;
    const live = entityStates[entityId];
    if (!live) {
      clearInterval(interval);
      activeCoverTimers.delete(entityId);
      return;
    }
    if (stepCount === 1) {
      entityStates = {
        ...entityStates,
        [entityId]: {
          ...live,
          state: targetPos > startPos ? 'opening' : 'closing',
          attributes: { ...(live.attributes || {}), current_position: midPos }
        }
      };
      pushHass();
    } else {
      clearInterval(interval);
      activeCoverTimers.delete(entityId);
      entityStates = {
        ...entityStates,
        [entityId]: {
          ...live,
          state: targetPos > 0 ? 'open' : 'closed',
          attributes: { ...(live.attributes || {}), current_position: targetPos }
        }
      };
      pushHass();
    }
  }, coverMotorDelayMs);

  activeCoverTimers.set(entityId, interval);
}

function buildSimulatedHass() {
  const simMs = BASE_DATE_UTC_MS + minutesOfDay * 60000;
  const solar = computeSolarPosition(simMs, DEMO_CITY_LAT, DEMO_CITY_LON);

  const fullStates = {
    ...entityStates,
    'sun.sun': {
      state: solar.elevation > 0 ? 'above_horizon' : 'below_horizon',
      attributes: {
        elevation: Number(solar.elevation.toFixed(2)),
        azimuth: Number(solar.azimuth.toFixed(2))
      }
    },
    'weather.demo_home': {
      state: weatherState,
      attributes: {
        cloud_coverage: weatherState === 'cloudy' ? 88 : 8
      }
    }
  };

  return {
    connected: wsConnected,
    config: {
      latitude: DEMO_CITY_LAT,
      longitude: DEMO_CITY_LON
    },
    states: fullStates,
    callService: async (domain, service, data = {}) => {
      const entityId = data.entity_id;
      if (!entityId || !entityStates[entityId]) return;
      const cur = entityStates[entityId];
      const nextAttrs = { ...(cur.attributes || {}) };
      let nextState = cur.state;

      if (domain === 'light' || domain === 'switch') {
        if (service === 'turn_off') {
          nextState = 'off';
        } else if (service === 'turn_on') {
          nextState = 'on';
          if (Number.isFinite(data.brightness)) nextAttrs.brightness = data.brightness;
          else if (domain === 'light' && !Number.isFinite(nextAttrs.brightness)) nextAttrs.brightness = 255;
          if (Number.isFinite(data.color_temp_kelvin)) nextAttrs.color_temp_kelvin = data.color_temp_kelvin;
        }
      } else if (domain === 'climate') {
        if (service === 'set_hvac_mode' && data.hvac_mode) {
          nextState = data.hvac_mode;
        } else if (service === 'set_temperature' && Number.isFinite(data.temperature)) {
          nextAttrs.temperature = data.temperature;
        }
      } else if (domain === 'cover') {
        if (service === 'stop_cover') {
          const timer = activeCoverTimers.get(entityId);
          if (timer) {
            clearInterval(timer);
            activeCoverTimers.delete(entityId);
          }
          const stoppedPos = Number.isFinite(nextAttrs.current_position) ? nextAttrs.current_position : 50;
          entityStates = {
            ...entityStates,
            [entityId]: {
              ...cur,
              state: stoppedPos > 0 ? 'open' : 'closed',
              attributes: nextAttrs
            }
          };
          pushHass();
          return;
        }
        if (service === 'open_cover') {
          scheduleCoverMovement(entityId, 100);
          return;
        }
        if (service === 'close_cover') {
          scheduleCoverMovement(entityId, 0);
          return;
        }
        if (service === 'set_cover_position' && Number.isFinite(data.position)) {
          scheduleCoverMovement(entityId, data.position);
          return;
        }
      }

      entityStates = {
        ...entityStates,
        [entityId]: {
          ...cur,
          state: nextState,
          attributes: nextAttrs
        }
      };
      pushHass();
    }
  };
}

function pushHass() {
  const simMs = BASE_DATE_UTC_MS + minutesOfDay * 60000;
  cardEl.hass = buildSimulatedHass();
  cardEl.setSimulatedTime(simMs);
}

function activatePreset(key) {
  for (const t of activeCoverTimers.values()) clearInterval(t);
  activeCoverTimers.clear();
  const builder = PRESETS[key] || PRESETS.sunny3br;
  currentPresetKey = key;
  const { config, states } = builder();
  entityStates = states;

  for (const btn of presetBtns) {
    btn.setAttribute('aria-pressed', String(btn.dataset.preset === key));
  }
  if (fallbackBtn) {
    const pair = FALLBACK_PAIR_BY_PRESET[key];
    fallbackBtn.hidden = !pair;
    if (pair) {
      const isOff = entityStates[pair.light]?.state === 'unavailable';
      fallbackBtn.setAttribute('aria-pressed', String(isOff));
      fallbackBtn.textContent = isOff ? '恢复智能灯带在线' : '模拟灯带墙控断电';
    }
  }

  cardEl.setConfig(config);
  pushHass();
}

function setMinutesOfDay(mins) {
  minutesOfDay = Math.max(0, Math.min(1439, Number(mins) || 0));
  sliderEl.value = String(minutesOfDay);
  timeLabelEl.textContent = formatTime(minutesOfDay);
  pushHass();
}

function setWeather(cond) {
  weatherState = cond === 'cloudy' ? 'cloudy' : 'sunny';
  for (const btn of weatherBtns) {
    btn.setAttribute('aria-pressed', String(btn.dataset.weather === weatherState));
  }
  pushHass();
}

function setCoveWallCutSimulation(cutOff) {
  const pair = FALLBACK_PAIR_BY_PRESET[currentPresetKey];
  if (!pair || !entityStates[pair.light]) return;
  const curCove = entityStates[pair.light];
  const curWall = entityStates[pair.wall];
  entityStates = {
    ...entityStates,
    [pair.light]: {
      ...curCove,
      state: cutOff ? 'unavailable' : 'on'
    },
    [pair.wall]: {
      ...curWall,
      state: cutOff ? 'off' : 'on'
    }
  };
  if (fallbackBtn) {
    fallbackBtn.setAttribute('aria-pressed', String(cutOff));
    fallbackBtn.textContent = cutOff ? '恢复智能灯带在线' : '模拟灯带墙控断电';
  }
  pushHass();
}

for (const btn of presetBtns) {
  btn.addEventListener('click', () => activatePreset(btn.dataset.preset));
}

for (const btn of weatherBtns) {
  btn.addEventListener('click', () => setWeather(btn.dataset.weather));
}

if (fallbackBtn) {
  fallbackBtn.addEventListener('click', () => {
    const pair = FALLBACK_PAIR_BY_PRESET[currentPresetKey];
    if (!pair) return;
    const isUnavailable = entityStates[pair.light]?.state === 'unavailable';
    setCoveWallCutSimulation(!isUnavailable);
  });
}

sliderEl.addEventListener('input', () => {
  setMinutesOfDay(Number(sliderEl.value));
});

timeLabelEl.textContent = formatTime(minutesOfDay);
activatePreset('sunny3br');

window.__ha3dDemo = {
  manifest,
  getCard: () => cardEl,
  getStates: () => entityStates,
  getCurrentPreset: () => currentPresetKey,
  switchPreset: (key) => activatePreset(key),
  setMinutesOfDay,
  setWeather,
  setCoverMotorDelayMs: (ms) => {
    coverMotorDelayMs = Math.max(0, Number(ms) || 0);
  },
  setCoveWallCutSimulation,
  setEntityState: (entityId, patch) => {
    const prev = entityStates[entityId] || { state: 'off', attributes: {} };
    entityStates = {
      ...entityStates,
      [entityId]: {
        ...prev,
        ...patch,
        attributes: {
          ...(prev.attributes || {}),
          ...(patch?.attributes || {})
        }
      }
    };
    pushHass();
  },
  setWsConnected: (connected) => {
    wsConnected = Boolean(connected);
    pushHass();
  },
  loadExternalRawGlb: () => {
    cardEl.setConfig({
      title: '外部无元数据三维模型测试',
      model_url: manifest.externalRaw.glb,
      default_camera: 'axon',
      bindings: {}
    });
    pushHass();
  },
  loadBrokenConfig: (brokenCfg = null) => {
    cardEl.setConfig(brokenCfg);
  }
};
