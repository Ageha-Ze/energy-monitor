// Energy monitor: ESP32 DevKit V1, 2x INA219, LCD 20x4, 2-channel relay ATS.
// Pure logic lives in src/core (unit tested on the host), hardware in src/hw,
// networking in src/net. Build flag: SIMULATE_SENSORS=1 (see README).

#if __has_include("secrets.h")
#include "secrets.h"
#define USING_EXAMPLE_SECRETS 0
#else
#include "secrets.example.h"
#define USING_EXAMPLE_SECRETS 1
#endif

#include <Arduino.h>
#include <Wire.h>
#include <esp_system.h>
#include <esp_timer.h>

#include "src/core/config.h"
#include "src/core/monitor.h"
#include "src/core/payloads.h"
#include "src/hw/board.h"
#include "src/hw/display.h"
#include "src/hw/outputs.h"
#include "src/hw/sensors.h"
#include "src/net/net_link.h"

// Globals and helpers are static (no namespace) to keep Arduino prototype generation simple.
static Monitor monitor;
static Sensors sensors;
static Relays relays;
static Indicators indicators;
static Display display;
static NetLink net;
static Identity identity;

static uint32_t lastSampleMs = 0;
static uint32_t lastLcdMs = 0;
static uint32_t lastLogMs = 0;
static TelemetryRecord lastTelemetry;
static bool haveTelemetry = false;

static const char* resetReasonName(esp_reset_reason_t r) {
  switch (r) {
    case ESP_RST_POWERON: return "POWERON";
    case ESP_RST_EXT: return "EXT";
    case ESP_RST_SW: return "SW";
    case ESP_RST_PANIC: return "PANIC";
    case ESP_RST_INT_WDT: return "INT_WDT";
    case ESP_RST_TASK_WDT: return "TASK_WDT";
    case ESP_RST_WDT: return "WDT";
    case ESP_RST_DEEPSLEEP: return "DEEPSLEEP";
    case ESP_RST_BROWNOUT: return "BROWNOUT";
    case ESP_RST_SDIO: return "SDIO";
    default: return "UNKNOWN";
  }
}

static uint32_t uptimeS() { return (uint32_t)(esp_timer_get_time() / 1000000LL); }

static void applyRelays() { relays.apply(monitor.relayUtility(), monitor.relayBattery()); }

static void forwardRecords() {
  EventRecord e;
  while (monitor.popEvent(&e)) {
    Serial.printf("[event] #%lu %s: %s\n", (unsigned long)e.seq, eventTypeName(e.type),
                  e.detail);
    net.enqueueEvent(e);
  }
  TelemetryRecord t;
  while (monitor.popTelemetry(&t)) {
    lastTelemetry = t;
    haveTelemetry = true;
    net.enqueueTelemetry(t);
  }
}

static void logStatus(uint32_t now) {
  if (!haveTelemetry || (uint32_t)(now - lastLogMs) < 10000) return;
  lastLogMs = now;
  const TelemetryRecord& t = lastTelemetry;
  const NetStatus n = net.status();
  Serial.printf(
      "[tlm] #%lu src=%s U=%.2fV %.3fA B=%.2fV %+.3fA load=%.1fW soc=%.1f%% E=%.1fWh "
      "wifi=%d ntp=%d mqtt=%d q=%lu/%lu drop=%lu/%lu\n",
      (unsigned long)t.seq, sourceName(t.source), t.utility.v, t.utility.i, t.battery.v,
      t.battery.i, t.loadP, t.socPct, t.energyWh, n.wifi, n.timeSynced, n.mqtt,
      (unsigned long)n.telemetryQueued, (unsigned long)n.eventsQueued,
      (unsigned long)n.telemetryDropped, (unsigned long)n.eventsDropped);
  // Sensor health is not in the payload (contract v1), only logged here.
  const I2cStats& i2c = sensors.i2cStats();
  const SensorWindowStats& w = monitor.windowStats();
  Serial.printf(
      "[diag] ina_fail U=%lu B=%lu i2c_recover=%lu stale_win U=%lu B=%lu "
      "hold_pulih=%lus lcd_row_max=%luus\n",
      (unsigned long)i2c.utilityFailures, (unsigned long)i2c.batteryFailures,
      (unsigned long)i2c.recoveries, (unsigned long)w.utilityStaleWindows,
      (unsigned long)w.batteryStaleWindows,
      (unsigned long)(monitor.ats().restoreHoldMs() / 1000),
      (unsigned long)display.maxRowWriteUs());
}

static void renderLcd() {
  const Snapshot& s = monitor.snapshot();
  DisplayModel m;
  m.source = s.source;
  m.transferring = monitor.ats().transferring();
  m.alarms = monitor.alarms();
  m.utilityV = s.utilityV;
  m.batteryV = s.batteryV;
  m.batteryI = s.batteryI;
  m.loadP = s.loadP;
  m.socPct = s.socPct;
  if (haveTelemetry) {
    m.utilityI = lastTelemetry.utility.i;
    m.runtimeValid = lastTelemetry.runtimeValid;
    m.runtimeMin = lastTelemetry.runtimeMin;
  }
  m.online = net.online();
  m.simulated = sensors.simulated();
  display.render(m);
}

void setup() {
  // Relays first: both open as early as possible.
  relays.begin();
  indicators.begin();
  Serial.begin(115200);
  delay(50);
  Serial.printf("\n[boot] energy monitor fw %s, reset=%s\n", FW_VERSION,
                resetReasonName(esp_reset_reason()));
  if (USING_EXAMPLE_SECRETS) {
    Serial.println(F("[boot] secrets.h tidak ada, memakai secrets.example.h"));
  }

  snprintf(identity.deviceId, sizeof identity.deviceId, "%s", DEVICE_ID);
  formatBootId(esp_random(), identity.bootId);
  Serial.printf("[boot] device_id=%s boot_id=%s\n", identity.deviceId, identity.bootId);

  Wire.begin(board::kPinSda, board::kPinScl);
  Wire.setClock(board::kI2cHz);
  sensors.begin();
  display.begin();

  const uint32_t now = millis();
  monitor.begin(sensors.read(now, false, false), now);
  applyRelays();
  lastSampleMs = now;

  char detail[kDetailMax + 1];
  snprintf(detail, sizeof detail, "reset=%s fw=%s", resetReasonName(esp_reset_reason()),
           FW_VERSION);
  const EventRecord bootEvent = monitor.makeBootEvent(detail, now);

  NetConfig nc;
  nc.wifiSsid = WIFI_SSID;
  nc.wifiPassword = WIFI_PASSWORD;
  nc.mqttHost = MQTT_HOST;
  nc.mqttPort = MQTT_PORT;
  nc.mqttUser = MQTT_USER;
  nc.mqttPassword = MQTT_PASSWORD;
  nc.topicPrefix = TOPIC_PREFIX;
  nc.fwVersion = FW_VERSION;
  net.begin(nc, identity, bootEvent);
  forwardRecords();
}

void loop() {
  const uint32_t now = millis();

  // Dead-time timing needs frequent ticks.
  monitor.tick(now);
  applyRelays();

  if ((uint32_t)(now - lastSampleMs) >= cfg::kSamplePeriodMs) {
    lastSampleMs += cfg::kSamplePeriodMs;
    if ((uint32_t)(now - lastSampleMs) >= cfg::kSamplePeriodMs) lastSampleMs = now;  // no burst
    const Sample s = sensors.read(now, relays.utility(), relays.battery());
    monitor.onSample(s, now, uptimeS(), net.rssi());
    applyRelays();
    if (sensors.takeBusRecovered()) display.invalidate();
  }
  forwardRecords();

  indicators.update(indicatorPattern(monitor.alarms(), now, monitor.utilityDownForMs(now)),
                    net.online());

  // Compose the LCD text every second, write at most one changed row per loop.
  if ((uint32_t)(now - lastLcdMs) >= 1000) {
    lastLcdMs = now;
    renderLcd();
  }
  display.service();
  logStatus(now);
  delay(1);
}
