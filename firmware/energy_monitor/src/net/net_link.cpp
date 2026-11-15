#include "net_link.h"

#include <Arduino.h>
#include <PubSubClient.h>
#include <WiFi.h>
#include <time.h>

#include "../core/config.h"
#include "../core/payloads.h"
#include "../core/ring_buffer.h"

namespace {

constexpr uint16_t kMqttKeepAliveS = 15;
constexpr uint16_t kMqttSocketTimeoutS = 5;
constexpr uint32_t kWifiRetryMs = 15000;
constexpr uint32_t kMqttBackoffMinMs = 2000;
constexpr uint32_t kMqttBackoffMaxMs = 30000;
constexpr int kMaxPublishPerStep = 10;
// Topic: prefix (<= 81) + "/telemetry".
constexpr size_t kTopicMax = 96;
// PubSubClient buffer holds the whole packet: header + topic + payload.
constexpr uint16_t kMqttBufferSize = (uint16_t)(cfg::kPayloadMax + kTopicMax + 16);

struct Shared {
  SemaphoreHandle_t lock = nullptr;
  RingBuffer<TelemetryRecord, cfg::kTelemetryBufferLen> telemetry;
  RingBuffer<EventRecord, cfg::kEventBufferLen> events;
  uint32_t telemetryAged = 0;
  uint32_t eventsAged = 0;
  volatile int8_t rssi = -127;
  volatile bool wifi = false;
  volatile bool synced = false;
  volatile bool mqtt = false;
};

Shared sh;
NetConfig conf;
Identity ident;
EventRecord boot;
bool bootPending = true;
char topicTelemetry[kTopicMax], topicEvent[kTopicMax], topicStatus[kTopicMax];
char offlinePayload[160];
char clientId[48];
char payload[cfg::kPayloadMax];

WiFiClient tcp;
PubSubClient mqtt(tcp);

class Lock {
 public:
  Lock() { xSemaphoreTake(sh.lock, portMAX_DELAY); }
  ~Lock() { xSemaphoreGive(sh.lock); }
};

const char* orNull(const char* s) { return (s && s[0]) ? s : nullptr; }

bool epochNow(uint32_t* out) {
  const time_t now = time(nullptr);
  if (now < (time_t)cfg::kTsMin) return false;
  *out = (uint32_t)now;
  return true;
}

bool connectMqtt(uint32_t nowEpoch) {
  const bool ok = mqtt.connect(clientId, orNull(conf.mqttUser), orNull(conf.mqttPassword),
                               topicStatus, 1, true, offlinePayload, true);
  if (!ok) {
    Serial.printf("[mqtt] connect gagal, state=%d\n", mqtt.state());
    return false;
  }
  Serial.printf("[mqtt] terhubung ke %s:%u\n", conf.mqttHost, conf.mqttPort);
  size_t n = serializeStatusOnline(ident, nowEpoch, conf.fwVersion, payload, sizeof payload);
  if (n) mqtt.publish(topicStatus, (const uint8_t*)payload, n, true);
  if (bootPending) {
    n = serializeEvent(boot, ident, nowEpoch, payload, sizeof payload);
    if (n && mqtt.publish(topicEvent, (const uint8_t*)payload, n, false)) bootPending = false;
  }
  return true;
}

// Publishes the oldest record of one queue. Returns false when nothing was sent.
template <typename Rec, size_t N>
bool publishFront(RingBuffer<Rec, N>& q, uint32_t& aged, const char* topic, uint32_t nowEpoch,
                  size_t (*serialize)(const Rec&, const Identity&, uint32_t, char*, size_t)) {
  Rec rec;
  {
    Lock l;
    const Rec* f = q.front();
    if (!f) return false;
    rec = *f;
  }
  const uint32_t ts = resolveTs(nowEpoch, millis(), rec.ms);
  const bool tooOld = !isTsValid(ts) || nowEpoch - ts > cfg::kTsMaxPastS;
  bool sent = false;
  if (!tooOld) {
    const size_t n = serialize(rec, ident, ts, payload, sizeof payload);
    if (n == 0) {
      Serial.println(F("[mqtt] serialisasi gagal, record dibuang"));
    } else {
      sent = mqtt.publish(topic, (const uint8_t*)payload, n, false);
      if (!sent) return false;  // keep it for the next attempt
    }
  }
  Lock l;
  // The queue may have overwritten its head meanwhile; pop only the same record.
  const Rec* f = q.front();
  if (f && f->seq == rec.seq && f->ms == rec.ms) {
    q.pop();
    if (tooOld) ++aged;
  }
  return true;
}

void netTask(void*) {
  uint32_t lastWifiAttempt = millis();
  uint32_t lastMqttAttempt = 0;
  uint32_t mqttBackoff = 0;
  bool sntpStarted = false;
  bool wasWifi = false;

  for (;;) {
    const uint32_t now = millis();
    const bool wifiUp = WiFi.status() == WL_CONNECTED;
    sh.wifi = wifiUp;
    if (wifiUp != wasWifi) {
      Serial.printf("[wifi] %s\n", wifiUp ? "terhubung" : "terputus");
      wasWifi = wifiUp;
    }
    if (!wifiUp) {
      sh.rssi = -127;
      sh.mqtt = false;
      if ((uint32_t)(now - lastWifiAttempt) >= kWifiRetryMs) {
        lastWifiAttempt = now;
        WiFi.disconnect();
        WiFi.begin(conf.wifiSsid, conf.wifiPassword);
      }
      vTaskDelay(pdMS_TO_TICKS(100));
      continue;
    }
    const int32_t r = WiFi.RSSI();
    sh.rssi = (int8_t)(r > 0 ? 0 : (r < -127 ? -127 : r));

    if (!sntpStarted) {
      configTime(0, 0, "pool.ntp.org", "time.google.com");  // UTC
      sntpStarted = true;
    }
    uint32_t epoch = 0;
    if (!epochNow(&epoch)) {
      vTaskDelay(pdMS_TO_TICKS(200));
      continue;
    }
    if (!sh.synced) Serial.printf("[ntp] tersinkron, epoch=%lu\n", (unsigned long)epoch);
    sh.synced = true;

    if (!mqtt.connected()) {
      sh.mqtt = false;
      if ((uint32_t)(now - lastMqttAttempt) >= mqttBackoff) {
        lastMqttAttempt = now;
        if (connectMqtt(epoch)) {
          mqttBackoff = 0;
        } else {
          mqttBackoff = mqttBackoff ? mqttBackoff * 2 : kMqttBackoffMinMs;
          if (mqttBackoff > kMqttBackoffMaxMs) mqttBackoff = kMqttBackoffMaxMs;
        }
      }
      if (!mqtt.connected()) {
        vTaskDelay(pdMS_TO_TICKS(100));
        continue;
      }
    }
    sh.mqtt = true;
    mqtt.loop();

    if (bootPending) {
      const size_t n = serializeEvent(boot, ident, epoch, payload, sizeof payload);
      if (n && mqtt.publish(topicEvent, (const uint8_t*)payload, n, false)) bootPending = false;
    }
    // Events first, then telemetry.
    for (int k = 0; k < kMaxPublishPerStep && !bootPending; ++k) {
      if (publishFront(sh.events, sh.eventsAged, topicEvent, epoch, serializeEvent)) continue;
      if (!publishFront(sh.telemetry, sh.telemetryAged, topicTelemetry, epoch,
                        serializeTelemetry)) {
        break;
      }
    }
    vTaskDelay(pdMS_TO_TICKS(20));
  }
}

}  // namespace

bool NetLink::begin(const NetConfig& cfgIn, const Identity& id, const EventRecord& bootEvent) {
  conf = cfgIn;
  ident = id;
  boot = bootEvent;
  sh.lock = xSemaphoreCreateMutex();

  if (!isValidDeviceId(ident.deviceId)) {
    Serial.println(F("[net] DEVICE_ID tidak valid (pola ^[a-z][a-z0-9-]{2,31}$), MQTT nonaktif"));
    return false;
  }
  if (!isValidTopicPrefix(conf.topicPrefix)) {
    Serial.println(F("[net] TOPIC_PREFIX tidak valid atau masih contoh, MQTT nonaktif. "
                     "Isi secrets.h (lihat README)."));
    return false;
  }
  if (!buildTopic(conf.topicPrefix, "telemetry", topicTelemetry, kTopicMax) ||
      !buildTopic(conf.topicPrefix, "event", topicEvent, kTopicMax) ||
      !buildTopic(conf.topicPrefix, "status", topicStatus, kTopicMax) ||
      !serializeStatusOffline(ident, offlinePayload, sizeof offlinePayload)) {
    return false;
  }
  snprintf(clientId, sizeof clientId, "%s-%s", ident.deviceId, ident.bootId);

  mqtt.setServer(conf.mqttHost, conf.mqttPort);
  mqtt.setBufferSize(kMqttBufferSize);
  mqtt.setKeepAlive(kMqttKeepAliveS);
  mqtt.setSocketTimeout(kMqttSocketTimeoutS);

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(conf.wifiSsid, conf.wifiPassword);
  Serial.printf("[net] topik %s/{telemetry,event,status}\n", conf.topicPrefix);

  // Core 0 with the WiFi stack; the Arduino loop (ATS) runs on core 1.
  xTaskCreatePinnedToCore(netTask, "net", 8192, nullptr, 1, nullptr, 0);
  return true;
}

void NetLink::enqueueTelemetry(const TelemetryRecord& t) {
  if (!sh.lock) return;
  Lock l;
  sh.telemetry.push(t);
}

void NetLink::enqueueEvent(const EventRecord& e) {
  if (!sh.lock) return;
  Lock l;
  sh.events.push(e);
}

NetStatus NetLink::status() const {
  NetStatus s;
  s.wifi = sh.wifi;
  s.timeSynced = sh.synced;
  s.mqtt = sh.mqtt;
  s.rssi = sh.rssi;
  if (!sh.lock) return s;
  Lock l;
  s.telemetryQueued = sh.telemetry.size();
  s.eventsQueued = sh.events.size();
  s.telemetryDropped = sh.telemetry.dropped() + sh.telemetryAged;
  s.eventsDropped = sh.events.dropped() + sh.eventsAged;
  return s;
}

int8_t NetLink::rssi() const { return sh.rssi; }

bool NetLink::online() const { return sh.mqtt; }
