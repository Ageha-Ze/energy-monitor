// Public (browser) configuration. Only NEXT_PUBLIC_* values here; never secrets.
import { DEFAULT_TOPIC, DEFAULT_WS_URL } from './contract';

export const DEFAULT_MQTT_WS_URL: string = DEFAULT_WS_URL;
export const DEFAULT_MQTT_TOPIC: string = DEFAULT_TOPIC;

export interface PublicConfig {
  mqttUrl: string;
  topic: string;
  /** True when live data comes from the built-in demo generator. */
  demo: boolean;
  /** Why demo mode is on, for the UI. */
  demoReason: string | null;
}

export interface PublicEnv {
  NEXT_PUBLIC_MQTT_WS_URL?: string;
  NEXT_PUBLIC_TOPIC?: string;
  NEXT_PUBLIC_DEMO?: string;
}

/** Subscribe only: wildcards are never allowed, one exact topic is followed. */
export function isValidTopic(topic: string): boolean {
  return topic.length > 0 && topic.length <= 200 && !/[+#\0]/.test(topic) && !topic.startsWith('$');
}

/**
 * Demo mode when NEXT_PUBLIC_DEMO is 1/true, when NEXT_PUBLIC_MQTT_WS_URL is "demo",
 * or when both broker variables are empty. If only one is set, the other uses the contract default.
 */
export function resolvePublicConfig(env: PublicEnv): PublicConfig {
  const rawUrl = env.NEXT_PUBLIC_MQTT_WS_URL?.trim() ?? '';
  const rawTopic = env.NEXT_PUBLIC_TOPIC?.trim() ?? '';
  const forced = env.NEXT_PUBLIC_DEMO === '1' || env.NEXT_PUBLIC_DEMO === 'true';
  const mqttUrl = rawUrl || DEFAULT_MQTT_WS_URL;
  const topic = rawTopic || DEFAULT_MQTT_TOPIC;

  let demoReason: string | null = null;
  if (forced) demoReason = 'NEXT_PUBLIC_DEMO aktif';
  else if (rawUrl.toLowerCase() === 'demo') demoReason = 'NEXT_PUBLIC_MQTT_WS_URL diisi demo';
  else if (rawUrl === '' && rawTopic === '') demoReason = 'NEXT_PUBLIC_MQTT_WS_URL dan NEXT_PUBLIC_TOPIC belum diisi';
  else if (!/^wss?:\/\//.test(mqttUrl)) demoReason = 'NEXT_PUBLIC_MQTT_WS_URL harus ws:// atau wss://';
  else if (!isValidTopic(topic)) demoReason = 'NEXT_PUBLIC_TOPIC tidak valid (tanpa wildcard)';

  return { mqttUrl, topic, demo: demoReason !== null, demoReason };
}

// NEXT_PUBLIC_* must be referenced literally so Next.js inlines them in the client bundle.
export const publicConfig: PublicConfig = resolvePublicConfig({
  NEXT_PUBLIC_MQTT_WS_URL: process.env.NEXT_PUBLIC_MQTT_WS_URL,
  NEXT_PUBLIC_TOPIC: process.env.NEXT_PUBLIC_TOPIC,
  NEXT_PUBLIC_DEMO: process.env.NEXT_PUBLIC_DEMO,
});
