/**
 * Zero-backend interactive showcase controller for HA 3D Floorplan v1.1 Demo
 * (https://leidao.github.io/ha-3d-floorplan/ · https://github.com/leidao/ha-3d-floorplan).
 * Drives <ha-3d-home-card> across 6 Chinese mainstream apartment templates × 6 visual themes,
 * 00:00-24:00 astronomical solar scrubber, 3 keep-alive tabs, and wall-switch `fallback` simulation.
 */
import { THEMES } from '../src/card/index.js';
import { computeSolarPosition } from '../src/engine/index.js';
import manifest from './generated-manifest.json';

const BASE_DATE_UTC_MS = Date.UTC(2026, 4, 15, -8, 0, 0);
const DEMO_CITY_LAT = 31.2;
const DEMO_CITY_LON = 121.5;

function buildSunny3brPreset() {
  return {
    config: {
      title: '晴居 · 115㎡ 南北通透三室两厅样板间',
      model_url: manifest.sunny3br.glb,
      default_camera: 'top',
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
        },
        room_sensors: {
          living: {
            temperature: 'sensor.demo_living_temp',
            humidity: 'sensor.demo_living_humidity'
          },
          bedroom_master: {
            temperature: 'sensor.demo_master_temp',
            humidity: 'sensor.demo_master_humidity'
          },
          study: {
            temperature: 'sensor.demo_study_temp',
            humidity: 'sensor.demo_study_humidity'
          }
        },
        energy: {
          total_power_w_entity: 'sensor.demo_home_total_power',
          today_kwh_entity: 'sensor.demo_home_today_kwh',
          month_kwh_entity: 'sensor.demo_home_month_kwh',
          tariff: {
            currency: '¥',
            mode: 'tou',
            peak_rate: 0.62,
            valley_rate: 0.36,
            peak_hours: '08:00-21:00'
          },
          devices: [
            { name: '客餐厅中央空调', room: '客餐厅', power_entity: 'sensor.demo_living_ac_power', kwh_entity: 'sensor.demo_living_ac_kwh' },
            { name: '阳台热泵洗烘塔', room: '南阳台', power_entity: 'sensor.demo_balcony_dryer_power', kwh_entity: 'sensor.demo_balcony_dryer_kwh' },
            { name: '厨房对开门冰箱', room: '北厨房', power_entity: 'sensor.demo_kitchen_fridge_power', kwh_entity: 'sensor.demo_kitchen_fridge_kwh' },
            { name: '全屋智能照明回路', room: '全屋', power_entity: 'sensor.demo_home_lighting_power', kwh_entity: 'sensor.demo_home_lighting_kwh' }
          ]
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
        attributes: { friendly_name: '客餐厅灯带物理墙控' }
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
        attributes: { friendly_name: '南次卧吸顶灯', brightness: 220, supported_color_modes: ['brightness'] }
      },
      'light.demo_north_ceiling': {
        state: 'off',
        attributes: { friendly_name: '北次卧吸顶灯', brightness: 210, supported_color_modes: ['brightness'] }
      },
      'light.demo_study_lamp': {
        state: 'off',
        attributes: { friendly_name: '斜角书房阅读灯', brightness: 240, color_temp_kelvin: 3500, supported_color_modes: ['color_temp'] }
      },
      'light.demo_kitchen_panel': {
        state: 'off',
        attributes: { friendly_name: '北厨房平板灯', supported_color_modes: ['onoff'] }
      },
      'switch.demo_balcony_light': {
        state: 'off',
        attributes: { friendly_name: '南阳台吸顶开关' }
      },
      'cover.demo_living_curtain': {
        state: 'open',
        attributes: { friendly_name: '客厅阳台电动纱帘', current_position: 72, supported_features: 15 }
      },
      'cover.demo_master_curtain': {
        state: 'open',
        attributes: { friendly_name: '主卧飘窗遮光帘', current_position: 55, supported_features: 15 }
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
      'sensor.demo_indoor_temp': { state: '24.2', attributes: { unit_of_measurement: '°C' } },
      'sensor.demo_indoor_humidity': { state: '48', attributes: { unit_of_measurement: '%' } },
      'sensor.demo_living_temp': { state: '24.1', attributes: { unit_of_measurement: '°C' } },
      'sensor.demo_living_humidity': { state: '47', attributes: { unit_of_measurement: '%' } },
      'sensor.demo_master_temp': { state: '24.6', attributes: { unit_of_measurement: '°C' } },
      'sensor.demo_master_humidity': { state: '50', attributes: { unit_of_measurement: '%' } },
      'sensor.demo_study_temp': { state: '23.9', attributes: { unit_of_measurement: '°C' } },
      'sensor.demo_study_humidity': { state: '46', attributes: { unit_of_measurement: '%' } },
      'sensor.demo_home_total_power': { state: '1185', attributes: { unit_of_measurement: 'W' } },
      'sensor.demo_home_today_kwh': { state: '12.6', attributes: { unit_of_measurement: 'kWh' } },
      'sensor.demo_home_month_kwh': { state: '294.8', attributes: { unit_of_measurement: 'kWh' } },
      'sensor.demo_living_ac_power': { state: '760', attributes: { unit_of_measurement: 'W' } },
      'sensor.demo_living_ac_kwh': { state: '6.4', attributes: { unit_of_measurement: 'kWh' } },
      'sensor.demo_balcony_dryer_power': { state: '245', attributes: { unit_of_measurement: 'W' } },
      'sensor.demo_balcony_dryer_kwh': { state: '2.9', attributes: { unit_of_measurement: 'kWh' } },
      'sensor.demo_kitchen_fridge_power': { state: '95', attributes: { unit_of_measurement: 'W' } },
      'sensor.demo_kitchen_fridge_kwh': { state: '1.8', attributes: { unit_of_measurement: 'kWh' } },
      'sensor.demo_home_lighting_power': { state: '85', attributes: { unit_of_measurement: 'W' } },
      'sensor.demo_home_lighting_kwh': { state: '1.5', attributes: { unit_of_measurement: 'kWh' } }
    }
  };
}

function buildGrand4brPreset() {
  return {
    config: {
      title: '改善旗舰 · 142㎡ 南向大横厅四室两厅两卫',
      model_url: manifest.grand4br.glb,
      default_camera: 'top',
      weather_entity: 'weather.demo_home',
      bindings: {
        lights: {
          light_entry_spot: 'light.demo_g_entry_spot',
          light_living_main: 'light.demo_g_living_main',
          light_living_cove: {
            entity: 'light.demo_g_living_cove',
            fallback: 'switch.demo_g_living_cove_wall',
            name: '大横厅回字微光灯带'
          },
          light_dining_pendant: 'light.demo_g_dining_pendant',
          light_island_spot: 'light.demo_g_island_spot',
          light_kitchen_main: 'light.demo_g_kitchen_main',
          light_balcony_main: 'switch.demo_g_balcony_main',
          light_master_main: 'light.demo_g_master_main',
          light_closet_spot: 'light.demo_g_closet_spot',
          light_elder_main: 'light.demo_g_elder_main',
          light_kids_main: 'light.demo_g_kids_main',
          light_study_lamp: 'light.demo_g_study_lamp'
        },
        curtains: {
          curtain_balcony_wide: 'cover.demo_g_balcony_curtain',
          curtain_master_bay: 'cover.demo_g_master_curtain',
          curtain_elder_south: 'cover.demo_g_elder_curtain'
        },
        climates: {
          living: 'climate.demo_g_living_ac',
          bedroom_master: 'climate.demo_g_master_ac',
          bedroom_elder: 'climate.demo_g_elder_ac',
          bedroom_kids: 'climate.demo_g_kids_ac'
        },
        sensors: {
          temperature: 'sensor.demo_g_indoor_temp',
          humidity: 'sensor.demo_g_indoor_humidity'
        },
        room_sensors: {
          living: { temperature: 'sensor.demo_g_living_temp', humidity: 'sensor.demo_g_living_humi' },
          bedroom_master: { temperature: 'sensor.demo_g_master_temp', humidity: 'sensor.demo_g_master_humi' },
          bedroom_elder: { temperature: 'sensor.demo_g_elder_temp', humidity: 'sensor.demo_g_elder_humi' },
          study: { temperature: 'sensor.demo_g_study_temp', humidity: 'sensor.demo_g_study_humi' }
        },
        energy: {
          total_power_w_entity: 'sensor.demo_g_total_power',
          today_kwh_entity: 'sensor.demo_g_today_kwh',
          month_kwh_entity: 'sensor.demo_g_month_kwh',
          tariff: {
            currency: '¥',
            mode: 'tou',
            peak_rate: 0.62,
            valley_rate: 0.35,
            peak_hours: '08:00-21:00'
          },
          devices: [
            { name: '大横厅立柜空调', room: '宽景大横厅', power_entity: 'sensor.demo_g_ac_power', kwh_entity: 'sensor.demo_g_ac_kwh' },
            { name: '西厨蒸烤箱与岛台', room: '宽景大横厅', power_entity: 'sensor.demo_g_island_power', kwh_entity: 'sensor.demo_g_island_kwh' },
            { name: '家政阳台洗烘塔', room: '双开景阳台', power_entity: 'sensor.demo_g_dryer_power', kwh_entity: 'sensor.demo_g_dryer_kwh' },
            { name: '全屋无主灯与暗藏灯带', room: '全屋', power_entity: 'sensor.demo_g_light_power', kwh_entity: 'sensor.demo_g_light_kwh' }
          ]
        }
      }
    },
    states: {
      'light.demo_g_entry_spot': { state: 'on', attributes: { friendly_name: '玄关迎宾射灯', brightness: 210, supported_color_modes: ['brightness'] } },
      'light.demo_g_living_main': { state: 'on', attributes: { friendly_name: '大横厅主吸顶灯', brightness: 235, color_temp_kelvin: 3150, supported_color_modes: ['color_temp'] } },
      'light.demo_g_living_cove': { state: 'on', attributes: { friendly_name: '大横厅回字微光灯带', brightness: 215, color_temp_kelvin: 2850, supported_color_modes: ['color_temp'] } },
      'switch.demo_g_living_cove_wall': { state: 'on', attributes: { friendly_name: '大横厅灯带物理墙控' } },
      'light.demo_g_dining_pendant': { state: 'on', attributes: { friendly_name: '餐厅悬浮吊灯', brightness: 220, color_temp_kelvin: 2900, supported_color_modes: ['color_temp'] } },
      'light.demo_g_island_spot': { state: 'on', attributes: { friendly_name: '西厨岛台射灯', brightness: 205, supported_color_modes: ['brightness'] } },
      'light.demo_g_kitchen_main': { state: 'off', attributes: { friendly_name: 'U型中厨平板灯', supported_color_modes: ['onoff'] } },
      'switch.demo_g_balcony_main': { state: 'off', attributes: { friendly_name: '宽景阳台吸顶灯' } },
      'light.demo_g_master_main': { state: 'on', attributes: { friendly_name: '主卧套房主灯', brightness: 210, color_temp_kelvin: 2850, supported_color_modes: ['color_temp'] } },
      'light.demo_g_closet_spot': { state: 'off', attributes: { friendly_name: '步入衣帽间筒灯', brightness: 200, supported_color_modes: ['brightness'] } },
      'light.demo_g_elder_main': { state: 'off', attributes: { friendly_name: '长辈房吸顶灯', brightness: 215, supported_color_modes: ['brightness'] } },
      'light.demo_g_kids_main': { state: 'off', attributes: { friendly_name: '儿童房护眼主灯', brightness: 230, color_temp_kelvin: 3600, supported_color_modes: ['color_temp'] } },
      'light.demo_g_study_lamp': { state: 'on', attributes: { friendly_name: '书房阅读落地灯', brightness: 235, color_temp_kelvin: 3500, supported_color_modes: ['color_temp'] } },
      'cover.demo_g_balcony_curtain': { state: 'open', attributes: { friendly_name: '宽景阳台双开电动纱帘', current_position: 76, supported_features: 15 } },
      'cover.demo_g_master_curtain': { state: 'open', attributes: { friendly_name: '主卧飘窗电动遮光帘', current_position: 60, supported_features: 15 } },
      'cover.demo_g_elder_curtain': { state: 'open', attributes: { friendly_name: '长辈房电动布帘', current_position: 65, supported_features: 15 } },
      'climate.demo_g_living_ac': { state: 'cool', attributes: { friendly_name: '大横厅立柜空调', hvac_modes: ['off', 'cool', 'heat', 'dry', 'auto'], temperature: 24.5, current_temperature: 23.9, min_temp: 16, max_temp: 30, target_temp_step: 0.5 } },
      'climate.demo_g_master_ac': { state: 'cool', attributes: { friendly_name: '主卧套房空调', hvac_modes: ['off', 'cool', 'heat', 'auto'], temperature: 25.5, current_temperature: 24.4, min_temp: 16, max_temp: 30, target_temp_step: 0.5 } },
      'climate.demo_g_elder_ac': { state: 'off', attributes: { friendly_name: '长辈房空调', hvac_modes: ['off', 'cool', 'heat', 'auto'], temperature: 26.0, current_temperature: 25.0, min_temp: 17, max_temp: 30, target_temp_step: 1 } },
      'climate.demo_g_kids_ac': { state: 'off', attributes: { friendly_name: '儿童房空调', hvac_modes: ['off', 'cool', 'heat', 'auto'], temperature: 26.0, current_temperature: 24.8, min_temp: 17, max_temp: 30, target_temp_step: 0.5 } },
      'sensor.demo_g_indoor_temp': { state: '24.1', attributes: { unit_of_measurement: '°C' } },
      'sensor.demo_g_indoor_humidity': { state: '47', attributes: { unit_of_measurement: '%' } },
      'sensor.demo_g_living_temp': { state: '23.9', attributes: {} },
      'sensor.demo_g_living_humi': { state: '46', attributes: {} },
      'sensor.demo_g_master_temp': { state: '24.4', attributes: {} },
      'sensor.demo_g_master_humi': { state: '49', attributes: {} },
      'sensor.demo_g_elder_temp': { state: '25.0', attributes: {} },
      'sensor.demo_g_elder_humi': { state: '50', attributes: {} },
      'sensor.demo_g_study_temp': { state: '23.8', attributes: {} },
      'sensor.demo_g_study_humi': { state: '45', attributes: {} },
      'sensor.demo_g_total_power': { state: '1840', attributes: { unit_of_measurement: 'W' } },
      'sensor.demo_g_today_kwh': { state: '18.4', attributes: { unit_of_measurement: 'kWh' } },
      'sensor.demo_g_month_kwh': { state: '412.5', attributes: { unit_of_measurement: 'kWh' } },
      'sensor.demo_g_ac_power': { state: '1120', attributes: {} },
      'sensor.demo_g_ac_kwh': { state: '9.6', attributes: {} },
      'sensor.demo_g_island_power': { state: '320', attributes: {} },
      'sensor.demo_g_island_kwh': { state: '3.8', attributes: {} },
      'sensor.demo_g_dryer_power': { state: '260', attributes: {} },
      'sensor.demo_g_dryer_kwh': { state: '3.1', attributes: {} },
      'sensor.demo_g_light_power': { state: '140', attributes: {} },
      'sensor.demo_g_light_kwh': { state: '1.9', attributes: {} }
    }
  };
}

function buildMinimal2brPreset() {
  return {
    config: {
      title: '极简 · 68㎡ 两室入门样板（仅 2 盏灯 0 传感器）',
      model_url: manifest.minimal2br.glb,
      default_camera: 'top',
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
        attributes: { friendly_name: '客厅主灯', supported_color_modes: ['onoff'] }
      },
      'light.demo_minimal_master': {
        state: 'off',
        attributes: { friendly_name: '主卧主灯', supported_color_modes: ['onoff'] }
      }
    }
  };
}

function buildCompact1brPreset() {
  return {
    config: {
      title: '都市单身公寓 · 48㎡ 一室一厅阳光户型',
      model_url: manifest.compact1br.glb,
      default_camera: 'top',
      weather_entity: 'weather.demo_home',
      bindings: {
        lights: {
          light_living: 'light.demo_1br_living',
          light_bedroom: 'light.demo_1br_bedroom',
          light_kitchen: 'light.demo_1br_kitchen'
        },
        curtains: {
          curtain_living: 'cover.demo_1br_curtain'
        },
        climates: {
          living: 'climate.demo_1br_ac'
        },
        sensors: {
          temperature: 'sensor.demo_1br_temp',
          humidity: 'sensor.demo_1br_humi'
        }
      }
    },
    states: {
      'light.demo_1br_living': { state: 'on', attributes: { friendly_name: '客餐厅主灯', brightness: 225, color_temp_kelvin: 3100, supported_color_modes: ['color_temp'] } },
      'light.demo_1br_bedroom': { state: 'off', attributes: { friendly_name: '卧室吸顶灯', brightness: 205, color_temp_kelvin: 2900, supported_color_modes: ['color_temp'] } },
      'light.demo_1br_kitchen': { state: 'off', attributes: { friendly_name: '厨房平板灯', supported_color_modes: ['onoff'] } },
      'cover.demo_1br_curtain': { state: 'open', attributes: { friendly_name: '南阳台电动纱帘', current_position: 68, supported_features: 15 } },
      'climate.demo_1br_ac': { state: 'cool', attributes: { friendly_name: '公寓变频空调', hvac_modes: ['off', 'cool', 'heat', 'auto'], temperature: 25.0, current_temperature: 24.4, min_temp: 16, max_temp: 30, target_temp_step: 0.5 } },
      'sensor.demo_1br_temp': { state: '24.4', attributes: { unit_of_measurement: '°C' } },
      'sensor.demo_1br_humi': { state: '49', attributes: { unit_of_measurement: '%' } }
    }
  };
}

function buildBlindtestAPreset() {
  return {
    config: {
      title: '实测 A · 82㎡ 经典刚需两居（墙控 fallback）',
      model_url: manifest.blindtestA.glb,
      default_camera: 'top',
      weather_entity: 'weather.demo_home',
      bindings: {
        lights: {
          living_main: { entity: 'light.demo_a_living_main', name: '客厅吸顶主灯' },
          living_strip: {
            entity: 'light.demo_a_living_strip',
            fallback: 'switch.demo_a_living_strip_wall',
            name: '客厅氛围灯带'
          },
          master_main: { entity: 'light.demo_a_master_main', name: '主卧吸顶灯' }
        },
        switches: {},
        curtains: {},
        climates: {
          living: { entity: 'climate.demo_a_living_ac', name: '客厅壁挂空调' }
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
        attributes: { friendly_name: '客厅灯带物理墙控' }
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
      default_camera: 'top',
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
        },
        energy: {
          total_power_w_entity: 'sensor.demo_b_total_power',
          today_kwh_entity: 'sensor.demo_b_today_kwh',
          month_kwh_entity: 'sensor.demo_b_month_kwh',
          tariff: {
            currency: '¥',
            mode: 'flat',
            flat_rate: 0.56
          },
          devices: [
            { name: '客厅立柜空调', room: 'L型客餐厅', power_entity: 'sensor.demo_b_living_ac_w', kwh_entity: 'sensor.demo_b_living_ac_kwh' },
            { name: '主卧变频壁挂空调', room: '主卧', power_entity: 'sensor.demo_b_master_ac_w', kwh_entity: 'sensor.demo_b_master_ac_kwh' },
            { name: '阳台洗烘套装', room: '南向阳台', power_entity: 'sensor.demo_b_washer_w', kwh_entity: 'sensor.demo_b_washer_kwh' }
          ]
        }
      }
    },
    states: {
      'light.demo_b_living_main': { state: 'on', attributes: { friendly_name: '客厅主灯', brightness: 235, color_temp_kelvin: 3100, min_color_temp_kelvin: 2700, max_color_temp_kelvin: 6500, supported_color_modes: ['color_temp'] } },
      'light.demo_b_dining_pendant': { state: 'on', attributes: { friendly_name: '餐厅吊灯', brightness: 225, color_temp_kelvin: 2900, min_color_temp_kelvin: 2700, max_color_temp_kelvin: 5500, supported_color_modes: ['color_temp'] } },
      'light.demo_b_entry_downlight': { state: 'off', attributes: { friendly_name: '玄关筒灯', brightness: 210, supported_color_modes: ['brightness'] } },
      'switch.demo_b_balcony_panel_2_1': { state: 'off', attributes: { friendly_name: '阳台吸顶灯开关' } },
      'light.demo_b_master_main': { state: 'on', attributes: { friendly_name: '主卧吸顶灯', brightness: 220, color_temp_kelvin: 2900, min_color_temp_kelvin: 2700, max_color_temp_kelvin: 6000, supported_color_modes: ['color_temp'] } },
      'light.demo_b_master_cove': { state: 'on', attributes: { friendly_name: '主卧床头灯带', brightness: 190, color_temp_kelvin: 2700, min_color_temp_kelvin: 2700, max_color_temp_kelvin: 5000, supported_color_modes: ['color_temp'] } },
      'switch.demo_b_master_cove_wall': { state: 'on', attributes: { friendly_name: '主卧灯带物理墙控' } },
      'light.demo_b_second_main': { state: 'off', attributes: { friendly_name: '次卧主灯', brightness: 215, supported_color_modes: ['brightness'] } },
      'light.demo_b_study_main': { state: 'off', attributes: { friendly_name: '书房主灯', brightness: 225, supported_color_modes: ['brightness'] } },
      'switch.demo_b_study_lamp': { state: 'off', attributes: { friendly_name: '书房护眼台灯' } },
      'light.demo_b_kitchen_panel': { state: 'off', attributes: { friendly_name: '厨房平板灯', supported_color_modes: ['onoff'] } },
      'light.demo_b_common_bath': { state: 'off', attributes: { friendly_name: '公卫吸顶灯', supported_color_modes: ['onoff'] } },
      'light.demo_b_master_bath': { state: 'off', attributes: { friendly_name: '主卫镜前灯', supported_color_modes: ['onoff'] } },
      'cover.demo_b_balcony_curtain': { state: 'open', attributes: { friendly_name: '阳台电动窗帘', current_position: 65, supported_features: 15 } },
      'cover.demo_b_master_bay_curtain': { state: 'open', attributes: { friendly_name: '主卧飘窗窗帘', current_position: 55, supported_features: 15 } },
      'cover.demo_b_second_curtain': { state: 'open', attributes: { friendly_name: '次卧窗帘', current_position: 50, supported_features: 15 } },
      'climate.demo_b_living_ac': { state: 'cool', attributes: { friendly_name: '客厅立式空调', hvac_modes: ['off', 'cool', 'heat', 'dry', 'auto'], temperature: 24.5, current_temperature: 24.1, min_temp: 16, max_temp: 30, target_temp_step: 0.5 } },
      'climate.demo_b_master_ac': { state: 'cool', attributes: { friendly_name: '主卧壁挂空调', hvac_modes: ['off', 'cool', 'heat', 'dry', 'auto'], temperature: 25.5, current_temperature: 24.8, min_temp: 16, max_temp: 30, target_temp_step: 0.5 } },
      'climate.demo_b_second_ac': { state: 'off', attributes: { friendly_name: '次卧壁挂空调', hvac_modes: ['off', 'cool', 'heat', 'fan_only'], temperature: 26.0, current_temperature: 25.2, min_temp: 17, max_temp: 30, target_temp_step: 1 } },
      'sensor.demo_b_indoor_temp': { state: '24.3', attributes: { unit_of_measurement: '°C' } },
      'sensor.demo_b_indoor_humidity': { state: '49', attributes: { unit_of_measurement: '%' } },
      'sensor.demo_b_total_power': { state: '1420', attributes: {} },
      'sensor.demo_b_today_kwh': { state: '14.8', attributes: {} },
      'sensor.demo_b_month_kwh': { state: '336.2', attributes: {} },
      'sensor.demo_b_living_ac_w': { state: '820', attributes: {} },
      'sensor.demo_b_living_ac_kwh': { state: '7.2', attributes: {} },
      'sensor.demo_b_master_ac_w': { state: '410', attributes: {} },
      'sensor.demo_b_master_ac_kwh': { state: '4.6', attributes: {} },
      'sensor.demo_b_washer_w': { state: '190', attributes: {} },
      'sensor.demo_b_washer_kwh': { state: '3.0', attributes: {} }
    }
  };
}

const PRESETS = {
  sunny3br: buildSunny3brPreset,
  grand4br: buildGrand4brPreset,
  blindtestB: buildBlindtestBPreset,
  blindtestA: buildBlindtestAPreset,
  minimal2br: buildMinimal2brPreset,
  compact1br: buildCompact1brPreset
};

const FALLBACK_PAIR_BY_PRESET = {
  sunny3br: { light: 'light.demo_living_cove', wall: 'switch.demo_living_cove_wall' },
  grand4br: { light: 'light.demo_g_living_cove', wall: 'switch.demo_g_living_cove_wall' },
  blindtestA: { light: 'light.demo_a_living_strip', wall: 'switch.demo_a_living_strip_wall' },
  blindtestB: { light: 'light.demo_b_master_cove', wall: 'switch.demo_b_master_cove_wall' }
};

const cardEl = document.getElementById('demo-card');
const showcaseShellEl = document.getElementById('showcase-shell');
const studioShellEl = document.getElementById('studio-shell');
const openStudioBtn = document.querySelector('[data-testid="open-studio-btn"]');
const sliderEl = document.querySelector('[data-testid="solar-slider"]');
const timeLabelEl = document.querySelector('[data-testid="solar-time-label"]');
const presetBtns = [...document.querySelectorAll('[data-preset]')];
const themeBtns = [...document.querySelectorAll('[data-theme-pick]')];
const weatherBtns = [...document.querySelectorAll('[data-weather]')];
const fallbackBtn = document.querySelector('[data-testid="toggle-cove-fallback"]');

let currentPresetKey = 'sunny3br';
let currentThemeId = 'warm-ivory';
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
  const outdoorTemp = Number((22.4 + Math.max(0, solar.elevation) * 0.08).toFixed(1));
  const outdoorHumi = weatherState === 'cloudy' ? 72 : 56;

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
        temperature: outdoorTemp,
        humidity: outdoorHumi,
        cloud_coverage: weatherState === 'cloudy' ? 88 : 8
      }
    }
  };

  return {
    __isDemoMock: true,
    connected: wsConnected,
    themes: {
      darkMode: Boolean(THEMES[currentThemeId]?.dark)
    },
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

function setTheme(themeId) {
  if (!THEMES[themeId] && themeId !== 'auto') return;
  currentThemeId = themeId;
  const isDark = Boolean(THEMES[themeId]?.dark);
  document.body.setAttribute('data-page-dark', String(isDark));
  for (const btn of themeBtns) {
    btn.setAttribute('aria-pressed', String(btn.dataset.themePick === themeId));
  }
  cardEl.setTheme(themeId);
  pushHass();
}

function activatePreset(key) {
  showcaseBooted = true;
  for (const t of activeCoverTimers.values()) clearInterval(t);
  activeCoverTimers.clear();
  const builder = PRESETS[key] || PRESETS.sunny3br;
  currentPresetKey = PRESETS[key] ? key : 'sunny3br';
  const { config, states } = builder();
  entityStates = states;

  for (const btn of presetBtns) {
    btn.setAttribute('aria-pressed', String(btn.dataset.preset === currentPresetKey));
  }
  if (fallbackBtn) {
    const pair = FALLBACK_PAIR_BY_PRESET[currentPresetKey];
    fallbackBtn.hidden = !pair;
    if (pair) {
      const isOff = entityStates[pair.light]?.state === 'unavailable';
      fallbackBtn.setAttribute('aria-pressed', String(isOff));
      fallbackBtn.textContent = isOff ? '恢复智能灯带在线' : '模拟灯带墙控断电';
    }
  }

  cardEl.setConfig({
    ...config,
    theme: currentThemeId
  });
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

for (const btn of themeBtns) {
  btn.addEventListener('click', () => setTheme(btn.dataset.themePick));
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

let showcaseBooted = false;
let currentAppMode = 'showcase';
let studioController = null;
let studioLoadPromise = null;

function ensureShowcaseBooted() {
  if (!showcaseBooted) {
    activatePreset(currentPresetKey);
  }
}

function readModeFromLocation() {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('mode') === 'studio' ? 'studio' : 'showcase';
  } catch {
    return 'showcase';
  }
}

function syncUrlMode(mode, replace = false) {
  try {
    const url = new URL(window.location.href);
    if (mode === 'studio') {
      url.searchParams.set('mode', 'studio');
    } else {
      url.searchParams.delete('mode');
    }
    const nextHref = `${url.pathname}${url.search}${url.hash}`;
    const curHref = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextHref !== curHref) {
      if (replace) {
        window.history.replaceState({ mode }, '', nextHref);
      } else {
        window.history.pushState({ mode }, '', nextHref);
      }
    }
  } catch {
    // Ignore history API restrictions on file:// URLs
  }
}

async function switchAppMode(nextMode, { updateHistory = true, replaceHistory = false } = {}) {
  const targetMode = nextMode === 'studio' ? 'studio' : 'showcase';
  currentAppMode = targetMode;

  if (updateHistory) {
    syncUrlMode(targetMode, replaceHistory);
  }

  if (targetMode === 'studio') {
    cardEl?.getViewer?.()?.setActive?.(false);
    if (showcaseShellEl) showcaseShellEl.hidden = true;
    if (studioShellEl) studioShellEl.hidden = false;

    if (!studioController) {
      if (!studioLoadPromise) {
        studioLoadPromise = import('./studio/studio-app.js').then((mod) =>
          mod.mountStudioApp({
            host: studioShellEl,
            getThemeId: () => currentThemeId,
            onBackToShowcase: () => switchAppMode('showcase')
          })
        );
      }
      studioController = await studioLoadPromise;
    }
    if (currentAppMode === 'studio') {
      studioController?.setActive?.(true);
    }
    return;
  }

  studioController?.setActive?.(false);
  if (studioShellEl) studioShellEl.hidden = true;
  if (showcaseShellEl) showcaseShellEl.hidden = false;
  ensureShowcaseBooted();
  cardEl?.getViewer?.()?.setActive?.(true);
}

if (openStudioBtn) {
  openStudioBtn.addEventListener('click', () => {
    switchAppMode('studio');
  });
}

window.addEventListener('popstate', () => {
  switchAppMode(readModeFromLocation(), { updateHistory: false });
});

timeLabelEl.textContent = formatTime(minutesOfDay);
if (readModeFromLocation() === 'studio') {
  switchAppMode('studio', { updateHistory: false });
} else {
  ensureShowcaseBooted();
}

window.__ha3dDemo = {
  manifest,
  getCard: () => cardEl,
  getMode: () => currentAppMode,
  switchMode: (mode) => switchAppMode(mode),
  getStates: () => entityStates,
  getCurrentPreset: () => currentPresetKey,
  getTheme: () => currentThemeId,
  setTheme,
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
      theme: currentThemeId,
      bindings: {}
    });
    pushHass();
  },
  loadBrokenConfig: (brokenCfg = null) => {
    cardEl.setConfig(brokenCfg);
  }
};
