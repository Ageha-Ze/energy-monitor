// Public (browser) configuration. Only NEXT_PUBLIC_* values here; never secrets.
import { DEVICE_ID_PATTERN, isValidTopicPrefix } from './contract';

export const DEFAULT_MQTT_WS_URL = 'wss://broker.hivemq.com:8884/mqtt';

export interface PublicConfig {
  mqttUrl: string;
  topicPrefix: string | null;
  /** Optional: follow only this device when several share the prefix. */
  deviceId: string | null;
  /** True when live data comes from the built-in demo generator. */
  demo: boolean;
  /** Why demo mode is on, for the UI. */
  demoReason: string | null;
}

export interface PublicEnv {
  NEXT_PUBLIC_MQTT_WS_URL?: string;
  NEXT_PUBLIC_TOPIC_PREFIX?: string;
  NEXT_PUBLIC_DEVICE_ID?: string;
  NEXT_PUBLIC_DEMO?: string;
}

export function resolvePublicConfig(env: PublicEnv): PublicConfig {
  const mqttUrl = env.NEXT_PUBLIC_MQTT_WS_URL?.trim() || DEFAULT_MQTT_WS_URL;
  const rawPrefix = env.NEXT_PUBLIC_TOPIC_PREFIX?.trim() ?? '';
  const rawDevice = env.NEXT_PUBLIC_DEVICE_ID?.trim() ?? '';
  const deviceId = DEVICE_ID_PATTERN.test(rawDevice) ? rawDevice : null;
  const forced = env.NEXT_PUBLIC_DEMO === '1' || env.NEXT_PUBLIC_DEMO === 'true';

  let demoReason: string | null = null;
  if (forced) demoReason = 'NEXT_PUBLIC_DEMO aktif';
  else if (rawPrefix === '') demoReason = 'NEXT_PUBLIC_TOPIC_PREFIX belum diisi';
  else if (!isValidTopicPrefix(rawPrefix)) demoReason = 'NEXT_PUBLIC_TOPIC_PREFIX tidak sesuai format';
  else if (!/^wss?:\/\//.test(mqttUrl)) demoReason = 'NEXT_PUBLIC_MQTT_WS_URL harus ws:// atau wss://';

  return {
    mqttUrl,
    topicPrefix: demoReason === null ? rawPrefix : null,
    deviceId,
    demo: demoReason !== null,
    demoReason,
  };
}

// NEXT_PUBLIC_* must be referenced literally so Next.js inlines them in the client bundle.
export const publicConfig: PublicConfig = resolvePublicConfig({
  NEXT_PUBLIC_MQTT_WS_URL: process.env.NEXT_PUBLIC_MQTT_WS_URL,
  NEXT_PUBLIC_TOPIC_PREFIX: process.env.NEXT_PUBLIC_TOPIC_PREFIX,
  NEXT_PUBLIC_DEVICE_ID: process.env.NEXT_PUBLIC_DEVICE_ID,
  NEXT_PUBLIC_DEMO: process.env.NEXT_PUBLIC_DEMO,
});
