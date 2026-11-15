// WiFi + NTP + MQTT in a separate FreeRTOS task, so blocking connects never delay
// the ATS loop. Records are queued in RAM ring buffers (events drained first) and
// get their ts when published (from the millis() stamp, so buffered data keeps the
// original time).
#pragma once

#include <stdint.h>

#include "../core/types.h"

struct NetConfig {
  const char* wifiSsid;
  const char* wifiPassword;
  const char* mqttHost;
  uint16_t mqttPort;
  const char* mqttUser;      // "" = none
  const char* mqttPassword;  // "" = none
  const char* topicPrefix;
  const char* fwVersion;
};

struct NetStatus {
  bool wifi = false;
  bool timeSynced = false;
  bool mqtt = false;
  int8_t rssi = -127;
  uint32_t telemetryQueued = 0;
  uint32_t eventsQueued = 0;
  uint32_t telemetryDropped = 0;  // overflow or older than 900 s
  uint32_t eventsDropped = 0;
};

class NetLink {
 public:
  // Returns false (and never publishes) when device id or topic prefix is invalid.
  bool begin(const NetConfig& cfg, const Identity& id, const EventRecord& bootEvent);
  void enqueueTelemetry(const TelemetryRecord& t);
  void enqueueEvent(const EventRecord& e);
  NetStatus status() const;
  int8_t rssi() const;
  bool online() const;  // MQTT connected
};
