// Unit tests for the pure firmware logic (firmware/energy_monitor/src/core).
// Build and run: node firmware/test/run-tests.mjs
#include "core/alarms.h"
#include "core/ats.h"
#include "core/battery.h"
#include "core/config.h"
#include "core/i2c_health.h"
#include "core/json_writer.h"
#include "core/lcd_frame.h"
#include "core/monitor.h"
#include "core/payloads.h"
#include "core/ring_buffer.h"
#include "core/sim_plant.h"
#include "harness.h"

namespace {

constexpr uint32_t kTs = 1794707965u;  // fixed epoch for dumps

Identity makeId(const char* dev = "em-proto-01") {
  Identity id;
  int k = 0;
  for (; dev[k] && k < 32; ++k) id.deviceId[k] = dev[k];
  id.deviceId[k] = '\0';
  formatBootId(0x3fa92c10u, id.bootId);
  return id;
}

const char* fmt(double v, int dec) {
  static char b[32];
  formatFixed(v, dec, b, sizeof b);
  return b;
}

void testFormatFixed() {
  CHECK_STR(fmt(12.05, 3), "12.05");
  CHECK_STR(fmt(12.0, 3), "12");
  CHECK_STR(fmt(0.0, 3), "0");
  CHECK_STR(fmt(-0.0001, 3), "0");
  CHECK_STR(fmt(-1.2346, 3), "-1.235");
  CHECK_STR(fmt(0.05, 3), "0.05");
  CHECK_STR(fmt(100.0, 1), "100");
  CHECK_STR(fmt(3.2, 3), "3.2");
  CHECK_STR(fmt(191.25, 1), "191.3");
  CHECK_STR(fmt(-0.1, 3), "-0.1");
  CHECK_STR(fmt(10080.0, 1), "10080");
  const float nan = __builtin_nanf("");
  CHECK_STR(fmt(nan, 2), "0");
  CHECK_STR(fmt(__builtin_inff(), 2), "0");
  CHECK_STR(fmt(12.049999f, 2), "12.05");
  char small[3];
  CHECK(formatFixed(123.0, 0, small, sizeof small) == 0);
}

void testJsonWriter() {
  char b[128];
  JsonWriter w(b, sizeof b);
  w.beginObject();
  w.i32("a", -5);
  w.beginObject("o");
  w.boolean("x", true);
  w.null("n");
  w.endObject();
  w.str("s", "q\"b\\");
  w.u32("u", 4294967295u);
  w.endObject();
  CHECK(w.ok());
  CHECK_STR(b, "{\"a\":-5,\"o\":{\"x\":true,\"n\":null},\"s\":\"q\\\"b\\\\\",\"u\":4294967295}");

  char tiny[10];
  JsonWriter w2(tiny, sizeof tiny);
  w2.beginObject();
  w2.str("long_key", "value");
  w2.endObject();
  CHECK(!w2.ok());
}

void testAtsDownDebounceAndDeadTime() {
  AtsController a;
  AtsEvents e = a.begin(12.1f, true, 0);
  CHECK(e.count == 0);
  CHECK(a.relayUtility() && !a.relayBattery());
  CHECK(a.activeSource() == Source::Utility);

  // Glitch 200 ms below threshold: ignored.
  uint32_t t = 1000;
  for (int k = 0; k < 3; ++k, t += 100) CHECK(a.onSample(9.0f, true, t).count == 0);
  CHECK(a.onSample(12.0f, true, t).count == 0);
  CHECK(!a.utilityDown());

  // Real outage at t0: confirmed when 300 ms elapsed.
  const uint32_t t0 = 5000;
  CHECK(a.onSample(0.5f, true, t0).count == 0);
  CHECK(a.onSample(0.4f, true, t0 + 100).count == 0);
  CHECK(a.onSample(0.3f, true, t0 + 200).count == 0);
  e = a.onSample(0.2f, true, t0 + 300);
  CHECK(e.count == 1 && e.items[0] == AtsEvent::UtilityDown);
  CHECK(a.utilityDown());
  CHECK(!a.relayUtility() && !a.relayBattery());  // dead time, both open
  CHECK(a.activeSource() == Source::Utility);
  CHECK(a.tick(t0 + 300 + 49).count == 0);
  CHECK(!a.relayBattery());
  e = a.tick(t0 + 300 + 50);
  CHECK(e.count == 1 && e.items[0] == AtsEvent::Transfer);
  CHECK(a.relayBattery() && !a.relayUtility());
  CHECK(a.activeSource() == Source::Battery);
  CHECK(a.tick(t0 + 1000).count == 0);
}

void testAtsRestoreHysteresis() {
  AtsController a;
  AtsEvents e = a.begin(0.0f, true, 0);  // boot without utility
  CHECK(e.count == 1 && e.items[0] == AtsEvent::UtilityDown);
  CHECK(a.relayBattery() && !a.relayUtility());

  // Between thresholds (10.5..11.5): stays down.
  uint32_t t = 100;
  for (; t < 20000; t += 100) CHECK(a.onSample(11.0f, true, t).count == 0);
  CHECK(a.utilityDown());

  // Above 11.5 for 4.9 s, then a dip to 11.2 resets the timer.
  const uint32_t t1 = t;
  for (; t < t1 + 4900; t += 100) CHECK(a.onSample(12.0f, true, t).count == 0);
  CHECK(a.onSample(11.2f, true, t).count == 0);
  t += 100;
  const uint32_t t2 = t;
  for (; t < t2 + 5000; t += 100) CHECK(a.onSample(12.0f, true, t).count == 0);
  e = a.onSample(12.0f, true, t);  // exactly 5000 ms after t2
  CHECK(e.count == 1 && e.items[0] == AtsEvent::UtilityRestored);
  CHECK(!a.utilityDown());
  CHECK(!a.relayUtility() && !a.relayBattery());
  e = a.tick(t + 50);
  CHECK(e.count == 1 && e.items[0] == AtsEvent::Transfer);
  CHECK(a.relayUtility() && a.activeSource() == Source::Utility);
}

void testAtsSensorFailureAndInterlock() {
  AtsController a;
  a.begin(0.0f, false, 0);  // sensor missing at boot: start on utility
  CHECK(a.relayUtility() && !a.utilityDown());
  // Still unreadable after more than 1 s: fallback to the battery (QA S-02).
  for (uint32_t t = 100; t <= 1000; t += 100) CHECK(a.onSample(0.0f, false, t).count == 0);
  CHECK(a.relayUtility());
  AtsEvents f = a.onSample(0.0f, false, 1100);
  CHECK(f.count == 1 && f.items[0] == AtsEvent::UtilityDown);
  CHECK(a.downReason() == DownReason::SensorFailure);
  f = a.tick(1150);
  CHECK(f.count == 1 && f.items[0] == AtsEvent::Transfer && a.relayBattery());

  // Pseudo random voltages, tick every 10 ms: relays never both closed.
  AtsController b;
  b.begin(12.0f, true, 0);
  uint32_t rng = 12345;
  int transfers = 0;
  for (uint32_t t = 10; t < 600000; t += 10) {
    if (t % 100 == 0) {
      rng = rng * 1664525u + 1013904223u;
      // On 70 s, off 7 s, plus random noise. On stays > 60 s after restore so the
      // anti chatter backoff does not kick in (tested separately).
      const bool on = ((t / 7000) % 11) != 0;
      const float v = (on ? 12.0f : 0.5f) + ((float)(rng >> 24) / 255.0f - 0.5f) * 0.8f;
      b.onSample(v, true, t);
    }
    AtsEvents e = b.tick(t);
    transfers += e.count;
    CHECK(!(b.relayUtility() && b.relayBattery()));
  }
  CHECK(transfers > 10);
}

void testOcvAndEnergy() {
  // Shared table from docs/assumptions.md (QA S-05): every point both ways.
  const float tableV[11] = {11.31f, 11.51f, 11.66f, 11.81f, 11.96f, 12.10f,
                            12.24f, 12.37f, 12.50f, 12.62f, 12.73f};
  for (int k = 0; k <= 10; ++k) {
    CHECK_NEAR(ocvToSoc(tableV[k]), k * 10.0, 1e-3);
    CHECK_NEAR(socToOcv((float)k * 10.0f), tableV[k], 1e-4);
  }
  CHECK_NEAR(ocvToSoc(13.60f), 100.0, 1e-3);
  CHECK_NEAR(ocvToSoc(12.80f), 100.0, 1e-3);
  CHECK_NEAR(ocvToSoc(12.17f), 55.0, 1e-2);  // midway 12.10 .. 12.24
  CHECK_NEAR(ocvToSoc(12.0f), 50.0 - 0.10 / 0.14 * 10.0, 1e-2);  // about 42.9 %
  CHECK_NEAR(ocvToSoc(11.41f), 5.0, 1e-2);
  CHECK_NEAR(ocvToSoc(11.0f), 0.0, 1e-3);
  CHECK_NEAR(socToOcv(-5.0f), 11.31, 1e-4);
  CHECK_NEAR(socToOcv(120.0f), 12.73, 1e-4);
  CHECK_NEAR(ocvToSoc(socToOcv(73.0f)), 73.0, 1e-2);

  CHECK_NEAR(energyWhRemaining(100.0f), 42.0, 1e-3);
  CHECK_NEAR(energyWhRemaining(75.0f), 21.0, 1e-3);
  CHECK_NEAR(energyWhRemaining(50.0f), 0.0, 1e-6);
  CHECK_NEAR(energyWhRemaining(20.0f), 0.0, 1e-6);

  float m = -1;
  CHECK(runtimeMinutes(21.0f, 12.0f, &m));
  CHECK_NEAR(m, 105.0, 1e-3);
  CHECK(!runtimeMinutes(21.0f, 0.4f, &m));
  CHECK(runtimeMinutes(42.0f, 0.5f, &m));
  CHECK_NEAR(m, 5040.0, 1e-2);
  CHECK(runtimeMinutes(84.0f, 0.5f, &m));
  CHECK_NEAR(m, 10080.0, 1e-3);  // clamped
}

void testLoadPowerAndLevel() {
  Reading u{12.07f, 1.011f, 12.2f}, b{13.6f, 0.2f, 2.72f};
  CHECK_NEAR(loadPower(Source::Utility, u, b), 12.2, 1e-4);
  u.p = -0.3f;
  CHECK_NEAR(loadPower(Source::Utility, u, b), 0.0, 1e-6);
  b = Reading{12.1f, -1.98f, -23.96f};
  CHECK_NEAR(loadPower(Source::Battery, u, b), 23.96, 1e-4);
  b.p = 1.0f;  // charging while on battery source -> 0
  CHECK_NEAR(loadPower(Source::Battery, u, b), 0.0, 1e-6);
  CHECK(loadLevel(17.99f) == 1);
  CHECK(loadLevel(18.0f) == 2);
  CHECK(loadLevel(0.0f) == 1);
}

void testSocCoulombCounting() {
  SocEstimator s;
  s.begin(80.0f);
  // Discharge 2 A for 1 hour at 100 ms steps: -2/7*100 = -28.571 %.
  uint32_t t = 0;
  s.update(12.2f, -2.0f, false, t);
  for (int k = 0; k < 36000; ++k) {
    t += 100;
    s.update(12.2f, -2.0f, false, t);
  }
  CHECK_NEAR(s.socPct(), 80.0 - 200.0 / 7.0, 0.05);

  // Charging 0.7 A for 30 min: +5 %.
  SocEstimator c;
  c.begin(40.0f);
  t = 0;
  c.update(13.0f, 0.7f, true, t);
  for (int k = 0; k < 18000; ++k) {
    t += 100;
    c.update(13.0f, 0.7f, true, t);
  }
  CHECK_NEAR(c.socPct(), 45.0, 0.05);

  // Large gap is capped to 1 s.
  SocEstimator g;
  g.begin(50.0f);
  g.update(12.0f, -2.0f, false, 0);
  g.update(12.0f, -2.0f, false, 3600000);
  CHECK_NEAR(g.socPct(), 50.0 - 2.0 / 3600.0 / 7.0 * 100.0, 1e-3);

  // Clamp.
  SocEstimator z;
  z.begin(150.0f);
  CHECK_NEAR(z.socPct(), 100.0, 1e-6);
}

void testSocFullDetection() {
  SocEstimator s;
  s.begin(85.0f);
  uint32_t t = 0;
  s.update(13.6f, 0.2f, true, t);
  for (; t < 599000; t += 1000) s.update(13.6f, 0.2f, true, t);
  CHECK(!s.fullDetected());
  CHECK(s.socPct() < 100.0f);
  for (; t <= 601000; t += 1000) s.update(13.6f, 0.2f, true, t);
  CHECK(s.fullDetected());
  CHECK_NEAR(s.socPct(), 100.0, 1e-6);

  // Interrupted by high current: timer restarts.
  SocEstimator r;
  r.begin(70.0f);
  t = 0;
  for (; t < 500000; t += 1000) r.update(13.6f, 0.2f, true, t);
  r.update(13.6f, 0.6f, true, t);
  t += 1000;
  for (; t < 1000000; t += 1000) r.update(13.6f, 0.2f, true, t);
  CHECK(!r.fullDetected());
  // Without charger no full detection.
  SocEstimator n;
  n.begin(70.0f);
  for (t = 0; t < 1300000; t += 1000) n.update(13.6f, 0.2f, false, t);
  CHECK(!n.fullDetected());
}

void testSocRestCorrection() {
  SocEstimator s;
  s.begin(80.0f);
  uint32_t t = 0;
  // Rest at 12.10 V (50 % in table), no charger.
  for (; t < 600000; t += 1000) s.update(12.10f, 0.0f, false, t);
  CHECK_NEAR(s.socPct(), 80.0, 1e-3);  // hold time not yet elapsed
  for (; t < 600000 + 1800000; t += 1000) s.update(12.10f, 0.0f, false, t);
  // 30 min with tau 10 min: 50 + 30 * e^-3 ~ 51.5
  CHECK(s.socPct() < 53.0f && s.socPct() > 50.0f);

  // Charger present: no rest correction.
  SocEstimator c;
  c.begin(80.0f);
  for (t = 0; t < 2400000; t += 1000) c.update(12.24f, 0.0f, true, t);
  CHECK_NEAR(c.socPct(), 80.0, 1e-3);
}

void testAlarms() {
  // battery_low by SOC: set at <= 60 %, clears only above 61 %.
  AlarmEvaluator a;
  AlarmEdges e = a.update(13.5f, 0.2f, 60.5f, false);
  CHECK(!a.state().batteryLow && !e.lowSet);
  e = a.update(13.5f, 0.2f, 60.0f, false);
  CHECK(a.state().batteryLow && e.lowSet);
  e = a.update(13.5f, 0.2f, 60.8f, false);
  CHECK(a.state().batteryLow && !e.lowCleared);
  e = a.update(13.5f, 0.2f, 61.0f, false);  // not > 61
  CHECK(a.state().batteryLow && !e.lowCleared);
  e = a.update(13.5f, 0.2f, 61.1f, false);
  CHECK(!a.state().batteryLow && e.lowCleared);
  e = a.update(13.5f, 0.2f, 61.1f, false);
  CHECK(!e.lowCleared && !e.lowSet);  // edges fire once

  // battery_low by voltage only while discharging; clears at V >= 11.6 V.
  e = a.update(11.4f, 0.3f, 90.0f, false);
  CHECK(!a.state().batteryLow);
  e = a.update(11.5f, -1.0f, 90.0f, true);  // not < 11.5
  CHECK(!a.state().batteryLow);
  e = a.update(11.49f, -1.0f, 90.0f, true);
  CHECK(a.state().batteryLow && e.lowSet && a.state().utilityDown);
  e = a.update(11.55f, -1.0f, 90.0f, true);
  CHECK(a.state().batteryLow);
  e = a.update(11.59f, -1.0f, 90.0f, true);
  CHECK(a.state().batteryLow);
  e = a.update(11.6f, -1.0f, 90.0f, true);
  CHECK(!a.state().batteryLow && e.lowCleared);
  // Low voltage but charging again (not discharging) also clears when SOC > 61.
  a.update(11.3f, -1.0f, 90.0f, true);
  CHECK(a.state().batteryLow);
  e = a.update(11.3f, 0.4f, 90.0f, false);
  CHECK(!a.state().batteryLow && e.lowCleared);
  // Both conditions required: SOC ok but still discharging below 11.6 V.
  a.update(11.3f, -1.0f, 90.0f, true);
  e = a.update(11.58f, -1.0f, 95.0f, true);
  CHECK(a.state().batteryLow && !e.lowCleared);

  // battery_critical: set V < 11.0 V while discharging, clears only at V > 11.1 V.
  AlarmEvaluator c;
  e = c.update(10.9f, 0.0f, 55.0f, true);
  CHECK(!c.state().batteryCritical);  // not discharging
  e = c.update(11.0f, -2.0f, 55.0f, true);  // not < 11.0
  CHECK(!c.state().batteryCritical);
  e = c.update(10.99f, -2.0f, 55.0f, true);
  CHECK(c.state().batteryCritical && e.criticalSet);
  e = c.update(11.05f, -2.0f, 55.0f, true);
  CHECK(c.state().batteryCritical && !e.criticalCleared);
  e = c.update(11.1f, -2.0f, 55.0f, true);  // not > 11.1
  CHECK(c.state().batteryCritical && !e.criticalCleared);
  e = c.update(11.1f, 0.5f, 55.0f, false);  // charging alone does not clear
  CHECK(c.state().batteryCritical && !e.criticalCleared);
  e = c.update(11.11f, -2.0f, 55.0f, true);
  CHECK(!c.state().batteryCritical && e.criticalCleared);
  CHECK(c.state().batteryLow);  // SOC 55 %: low stays on
}

void testIndicators() {
  Alarms a;
  IndicatorOut o = indicatorPattern(a, 1234, 0);
  CHECK(!o.alarmLed && !o.buzzer);
  a.utilityDown = true;
  o = indicatorPattern(a, 10, 10);
  CHECK(o.alarmLed && o.buzzer);
  o = indicatorPattern(a, 40010, 40000);  // after beep window
  CHECK(o.alarmLed && !o.buzzer);
  a.batteryCritical = true;
  o = indicatorPattern(a, 100, 40000);
  CHECK(o.alarmLed && o.buzzer);
  o = indicatorPattern(a, 1100, 40000);
  CHECK(!o.buzzer);
}

void testRingBuffer() {
  RingBuffer<int, 3> r;
  CHECK(r.empty() && r.front() == nullptr && !r.pop());
  CHECK(r.push(1) && r.push(2) && r.push(3));
  CHECK(!r.push(4));  // drops 1
  CHECK(r.size() == 3 && r.dropped() == 1);
  CHECK(*r.front() == 2);
  r.pop();
  CHECK(*r.front() == 3);
  r.pop();
  CHECK(*r.front() == 4);
  r.pop();
  CHECK(r.empty());
  for (int k = 0; k < 10; ++k) r.push(k);
  CHECK(*r.front() == 7 && r.size() == 3);
}

void testIdentityHelpers() {
  CHECK(isValidDeviceId("em-proto-01"));
  CHECK(isValidDeviceId("abc"));
  CHECK(!isValidDeviceId("ab"));
  CHECK(!isValidDeviceId("1em"));
  CHECK(!isValidDeviceId("Em-proto"));
  CHECK(!isValidDeviceId("em_proto"));
  CHECK(isValidDeviceId("a1234567890123456789012345678901"));    // 32
  CHECK(!isValidDeviceId("a12345678901234567890123456789012"));  // 33

  CHECK(isValidTopicPrefix("emon/3f9c2a7be41d4c0a9b8e7f6a5d4c3b2a"));
  CHECK(isValidTopicPrefix("e/abcdefghijklmnopqrstuvwx"));  // 24
  CHECK(!isValidTopicPrefix("e/abcdefghijklmnopqrstuvw"));  // 23
  CHECK(!isValidTopicPrefix("emon/REPLACE_WITH_RANDOM_HEX"));
  CHECK(!isValidTopicPrefix("emon/3f9c2a7be41d4c0a9b8e7f6a5d4c3b2a/"));
  CHECK(!isValidTopicPrefix("/3f9c2a7be41d4c0a9b8e7f6a5d4c3b2a"));
  CHECK(!isValidTopicPrefix("emon/3f9c2a7be41d4c0a9b8e7f6a5d4c#b2a"));
  CHECK(!isValidTopicPrefix("abcdefghijklmnopq/3f9c2a7be41d4c0a9b8e7f6a5d4c3b2a"));  // label 17
  CHECK(!isValidTopicPrefix("emon"));

  char b[9];
  formatBootId(0x3fa92c10u, b);
  CHECK_STR(b, "3fa92c10");
  formatBootId(0u, b);
  CHECK_STR(b, "00000000");
  formatBootId(0xFFFFFFFFu, b);
  CHECK_STR(b, "ffffffff");

  char topic[64];
  CHECK(buildTopic("emon/abc", "telemetry", topic, sizeof topic));
  CHECK_STR(topic, "emon/abc/telemetry");
  CHECK(!buildTopic("emon/abc", "telemetry", topic, 18));

  CHECK(resolveTs(kTs, 50000, 50000) == kTs);
  CHECK(resolveTs(kTs, 50000, 47999) == kTs - 2);
  CHECK(resolveTs(kTs, 1000, 0xFFFFF000u) == kTs - 5);  // millis wrap
  CHECK(isTsValid(kTs) && !isTsValid(1699999999u) && !isTsValid(0));

  char d[200];
  sanitizeDetail("ok\t\"x\"\n\xC3\xA9", d, sizeof d);
  CHECK_STR(d, "ok?\"x\"???");
  char longText[300];
  for (int k = 0; k < 299; ++k) longText[k] = 'a';
  longText[299] = '\0';
  sanitizeDetail(longText, d, sizeof d);
  int n = 0;
  while (d[n]) ++n;
  CHECK(n == 120);
}

TelemetryRecord baseTelemetry() {
  TelemetryRecord t;
  t.seq = 1532;
  t.uptimeS = 3065;
  t.utility = Reading{12.07f, 1.011f, 12.2f};
  t.battery = Reading{13.61f, 0.21f, 2.858f};
  t.loadP = 12.2f;
  t.source = Source::Utility;
  t.loadLevel = 1;
  t.socPct = 96.3f;
  t.energyWh = 38.9f;
  t.runtimeMin = 191.3f;
  t.runtimeValid = true;
  t.rssi = -61;
  return t;
}

void testTelemetrySerialization() {
  const Identity id = makeId();
  char b[cfg::kPayloadMax];

  TelemetryRecord t = baseTelemetry();
  size_t n = serializeTelemetry(t, id, kTs, b, sizeof b);
  CHECK(n > 0);
  CHECK_STR(b,
            "{\"schema_version\":1,\"ts\":1794707965,\"device_id\":\"em-proto-01\","
            "\"boot_id\":\"3fa92c10\",\"seq\":1532,\"utility\":{\"v\":12.07,\"i\":1.011,"
            "\"p\":12.2},\"battery\":{\"v\":13.61,\"i\":0.21,\"p\":2.86},\"load_p\":12.2,"
            "\"active_source\":\"utility\",\"load_level\":1,\"soc_pct\":96.3,"
            "\"energy_wh_remaining\":38.9,\"runtime_min_est\":191.3,\"alarms\":{"
            "\"utility_down\":false,\"battery_low\":false,\"battery_critical\":false},"
            "\"rssi\":-61,\"uptime_s\":3065}");
  dumpPayload("telemetry", "utility-normal", b);

  // Battery source, alarms, null runtime.
  t.source = Source::Battery;
  t.utility = Reading{0.0f, -0.002f, 0.0f};
  t.battery = Reading{10.95f, -2.1f, -23.0f};
  t.loadP = 23.0f;
  t.loadLevel = 2;
  t.socPct = 51.0f;
  t.energyWh = 0.84f;
  t.runtimeValid = false;
  t.alarms = Alarms{true, true, true};
  t.rssi = -127;
  CHECK(serializeTelemetry(t, id, kTs, b, sizeof b) > 0);
  dumpPayload("telemetry", "battery-alarms-null-runtime", b);

  // Out-of-range and NaN values are clamped into the schema range.
  const float nan = __builtin_nanf("");
  t.utility = Reading{30.0f, -1.0f, -50.0f};
  t.battery = Reading{nan, 5.0f, -100.0f};
  t.loadP = 200.0f;
  t.socPct = 130.0f;
  t.energyWh = -3.0f;
  t.runtimeValid = true;
  t.runtimeMin = 99999.0f;
  t.rssi = 5;
  t.seq = 4294967295u;
  t.uptimeS = 4294967295u;
  CHECK(serializeTelemetry(t, id, kTs, b, sizeof b) > 0);
  dumpPayload("telemetry", "clamped-extremes", b);

  // Worst-case length: longest device_id and many digits.
  const Identity longId = makeId("a1234567890123456789012345678901");
  t.utility = Reading{25.999f, -0.099f, -4.99f};
  t.battery = Reading{19.999f, -3.199f, -69.99f};
  t.loadP = 84.99f;
  t.socPct = 99.9f;
  t.energyWh = 83.99f;
  t.runtimeMin = 10079.9f;
  t.rssi = -127;
  n = serializeTelemetry(t, longId, 4102444800u, b, sizeof b);
  CHECK(n > 0 && n < 480);
  t::out("    worst-case telemetry bytes: ");
  t::outInt((long)n);
  t::out("\n");
  dumpPayload("telemetry", "worst-case-length", b);

  // Invalid ts and too small buffer.
  CHECK(serializeTelemetry(t, id, 1000, b, sizeof b) == 0);
  char small[100];
  CHECK(serializeTelemetry(t, id, kTs, small, sizeof small) == 0);
}

void testEventAndStatusSerialization() {
  const Identity id = makeId();
  char b[cfg::kPayloadMax];
  const EventType types[] = {
      EventType::Boot,       EventType::AtsTransfer,       EventType::UtilityDown,
      EventType::UtilityRestored, EventType::BatteryLow, EventType::BatteryLowCleared,
      EventType::BatteryCritical, EventType::BatteryCriticalCleared,
  };
  for (uint32_t k = 0; k < sizeof(types) / sizeof(types[0]); ++k) {
    EventRecord e;
    e.seq = k;
    e.type = types[k];
    sanitizeDetail("V adaptor < 10.5 V selama 300 ms", e.detail, sizeof e.detail);
    e.snap = Snapshot{0.0f, 12.31f, -1.02f, 12.4f, 88.0f, Source::Battery};
    CHECK(serializeEvent(e, id, kTs, b, sizeof b) > 0);
    dumpPayload("event", eventTypeName(types[k]), b);
  }
  // Hostile detail: quotes, backslash, control chars, non-ASCII, too long.
  EventRecord e;
  e.seq = 99;
  e.type = EventType::AtsTransfer;
  char detail[200];
  const char* src = "=cmd \"quoted\" back\\slash\ttab\nnl \xE2\x80\x94 ";
  int n = 0;
  for (; src[n]; ++n) detail[n] = src[n];
  for (; n < 199; ++n) detail[n] = 'x';
  detail[199] = '\0';
  for (int k = 0; k < kDetailMax; ++k) e.detail[k] = detail[k];
  e.detail[kDetailMax] = '\0';
  e.detail[30] = '\x01';
  CHECK(serializeEvent(e, id, kTs, b, sizeof b) > 0);
  dumpPayload("event", "hostile-detail", b);
  e.detail[0] = '\0';
  CHECK(serializeEvent(e, id, kTs, b, sizeof b) > 0);
  dumpPayload("event", "empty-detail", b);
  CHECK(serializeEvent(e, id, 5, b, sizeof b) == 0);

  CHECK(serializeStatusOnline(id, kTs, "1.0.0", b, sizeof b) > 0);
  CHECK_STR(b,
            "{\"schema_version\":1,\"state\":\"online\",\"device_id\":\"em-proto-01\","
            "\"boot_id\":\"3fa92c10\",\"ts\":1794707965,\"fw_version\":\"1.0.0\"}");
  dumpPayload("status", "online", b);
  CHECK(serializeStatusOnline(id, kTs, "1.0.0-sim", b, sizeof b) > 0);
  dumpPayload("status", "online-sim", b);
  CHECK(serializeStatusOffline(id, b, sizeof b) > 0);
  CHECK_STR(b,
            "{\"schema_version\":1,\"state\":\"offline\",\"device_id\":\"em-proto-01\","
            "\"boot_id\":\"3fa92c10\"}");
  dumpPayload("status", "offline", b);
}

// Closed loop: Monitor drives the relays of the simulated plant.
struct Loop {
  Monitor m;
  SimPlant plant;
  SimInputs in;
  uint32_t now = 0;
  EventRecord events[64];
  int nEvents = 0;
  int nTelemetry = 0;
  TelemetryRecord lastTelemetry;
  bool interlockOk = true;

  Sample sample(uint32_t dtMs) {
    in.relayUtility = m.relayUtility();
    in.relayBattery = m.relayBattery();
    const SimOutputs o = plant.step(in, dtMs);
    Sample s;
    s.utility = o.utility;
    s.battery = o.battery;
    return s;
  }
  void begin(float soc) {
    plant.begin(soc, 42);
    m.begin(sample(0), now);
  }
  void drain() {
    EventRecord e;
    while (m.popEvent(&e)) {
      if (nEvents < 64) events[nEvents++] = e;
    }
    TelemetryRecord t;
    while (m.popTelemetry(&t)) {
      ++nTelemetry;
      lastTelemetry = t;
    }
  }
  // Advances time in 10 ms ticks with a sample every 100 ms.
  void run(uint32_t ms) {
    const uint32_t end = now + ms;
    while (now < end) {
      now += 10;
      m.tick(now);
      if (m.relayUtility() && m.relayBattery()) interlockOk = false;
      if (now % cfg::kSamplePeriodMs == 0) m.onSample(sample(100), now, now / 1000, -60);
      drain();
    }
  }
};

void testMonitorOutageScenario() {
  static Loop l;  // large, keep off the stack
  l.in.utilityOn = true;
  l.in.loadLevel = 1;
  l.begin(90.0f);
  l.drain();
  CHECK(l.nEvents == 0);
  l.run(10000);
  CHECK(l.nTelemetry == 5);
  CHECK(l.lastTelemetry.seq == 4);
  CHECK(l.lastTelemetry.source == Source::Utility);
  CHECK_NEAR(l.lastTelemetry.loadP, 12.0, 0.6);
  CHECK(l.lastTelemetry.loadLevel == 1);
  CHECK(l.lastTelemetry.runtimeValid);

  // Mains fails.
  l.in.utilityOn = false;
  l.in.loadLevel = 2;
  l.run(3000);
  CHECK(l.nEvents == 2);
  CHECK(l.events[0].type == EventType::UtilityDown && l.events[0].seq == 1);
  CHECK(l.events[1].type == EventType::AtsTransfer && l.events[1].seq == 2);
  CHECK(l.events[1].snap.source == Source::Battery);
  const uint32_t delayMs = l.events[1].ms - l.events[0].ms;
  CHECK(delayMs >= cfg::kDeadTimeMs && delayMs < cfg::kDeadTimeMs + 20);
  CHECK(l.m.alarms().utilityDown);

  l.run(4000);
  CHECK(l.lastTelemetry.source == Source::Battery);
  CHECK(l.lastTelemetry.battery.i < -1.5f);
  CHECK(l.lastTelemetry.loadLevel == 2);
  CHECK(l.lastTelemetry.alarms.utilityDown);

  char b[cfg::kPayloadMax];
  const Identity id = makeId();
  CHECK(serializeTelemetry(l.lastTelemetry, id, kTs, b, sizeof b) > 0);
  dumpPayload("telemetry", "loop-on-battery", b);
  for (int k = 0; k < l.nEvents; ++k) {
    CHECK(serializeEvent(l.events[k], id, kTs, b, sizeof b) > 0);
    dumpPayload("event", "loop-outage", b);
  }

  // Mains returns: restored after 5 s, then transfer back.
  l.in.utilityOn = true;
  l.run(4000);
  CHECK(l.nEvents == 2);
  l.run(3000);
  CHECK(l.nEvents == 4);
  CHECK(l.events[2].type == EventType::UtilityRestored && l.events[2].seq == 3);
  CHECK(l.events[3].type == EventType::AtsTransfer && l.events[3].seq == 4);
  CHECK(l.events[3].snap.source == Source::Utility);
  CHECK(!l.m.alarms().utilityDown);
  CHECK(l.interlockOk);

  const EventRecord boot = l.m.makeBootEvent("reset=POWERON fw=1.0.0", 0);
  CHECK(boot.seq == 0 && boot.type == EventType::Boot);
  CHECK(serializeEvent(boot, id, kTs, b, sizeof b) > 0);
  dumpPayload("event", "loop-boot", b);
}

void testMonitorBatteryDrain() {
  static Loop l;
  l.in.utilityOn = false;
  l.in.loadLevel = 2;
  l.begin(63.0f);  // boots on battery
  l.drain();
  CHECK(l.nEvents == 1 && l.events[0].type == EventType::UtilityDown);
  CHECK(l.m.relayBattery());
  l.run(15 * 60 * 1000);  // 15 min at about 2 A
  bool low = false;
  for (int k = 0; k < l.nEvents; ++k) low = low || l.events[k].type == EventType::BatteryLow;
  CHECK(low);
  CHECK(l.lastTelemetry.alarms.batteryLow);
  CHECK(l.m.socPct() < 60.0f);
  // 15 min at about 2 A removes about 7 % (0.5 Ah of 7 Ah): 63 -> 56 %, about 5 Wh left.
  CHECK_NEAR(l.m.socPct(), 63.0 - 0.5 / 7.0 * 100.0, 0.6);
  CHECK(l.lastTelemetry.energyWh > 3.0f && l.lastTelemetry.energyWh < 6.0f);
  CHECK(l.interlockOk);
  char b[cfg::kPayloadMax];
  CHECK(serializeTelemetry(l.lastTelemetry, makeId(), kTs, b, sizeof b) > 0);
  dumpPayload("telemetry", "loop-drained", b);
}


// ---- Fase 4 (QA T-03, S-02, S-04, S-05) ----

// Weak adaptor: 10.3 V with the load on relay CH1, 12.1 V unloaded.
float weakAdaptorV(bool relayUtility) { return relayUtility ? 10.3f : 12.1f; }

struct AtsRun {
  AtsController a;
  int transfers = 0, downs = 0, restores = 0;
  uint32_t lastDown = 0;
  uint32_t gaps[64] = {};  // down -> restored, ms
  int nGaps = 0;
  bool interlockOk = true;
  void count(const AtsEvents& e, uint32_t t) {
    for (uint8_t k = 0; k < e.count; ++k) {
      if (e.items[k] == AtsEvent::Transfer) ++transfers;
      if (e.items[k] == AtsEvent::UtilityDown) {
        ++downs;
        lastDown = t;
      }
      if (e.items[k] == AtsEvent::UtilityRestored) {
        ++restores;
        if (nGaps < 64) gaps[nGaps++] = t - lastDown;
      }
    }
  }
  // 10 ms ticks, a sample every 100 ms; voltage from the weak adaptor model.
  void run(uint32_t from, uint32_t to) {
    for (uint32_t t = from; t < to; t += 10) {
      if (t % 100 == 0) count(a.onSample(weakAdaptorV(a.relayUtility()), true, t), t);
      count(a.tick(t), t);
      if (a.relayUtility() && a.relayBattery()) interlockOk = false;
    }
  }
};

void testAtsBackoffWeakAdaptor() {
  static AtsRun r;
  r.a.begin(12.1f, true, 0);  // boots unloaded, relay CH1 closes, voltage sags
  r.run(10, 3600000);         // 1 hour

  // Restore holds: 5, 10, 20, 40, 80, 160, 300, 300, ... s. The gap from
  // utility_down to utility_restored is hold + 100 ms (first unloaded sample).
  const uint32_t expected[] = {5000, 10000, 20000, 40000, 80000, 160000, 300000, 300000};
  CHECK(r.nGaps >= 8);
  for (int k = 0; k < 8 && k < r.nGaps; ++k) CHECK(r.gaps[k] == expected[k] + 100);
  for (int k = 8; k < r.nGaps; ++k) CHECK(r.gaps[k] == 300000 + 100);
  CHECK(r.a.restoreHoldMs() == 300000);
  CHECK(r.interlockOk);
  // Before the fix: 1359 transfers per hour. Now bounded by the 300 s cap.
  CHECK(r.transfers <= 40);
  CHECK(r.downs == r.restores + 1 || r.downs == r.restores);
  t::out("    T-03 weak adaptor 1 h (ATS): transfers=");
  t::outInt(r.transfers);
  t::out(" utility_down=");
  t::outInt(r.downs);
  t::out(" utility_restored=");
  t::outInt(r.restores);
  t::out("\n");
}

void testAtsBackoffReset() {
  AtsController a;
  a.begin(12.0f, true, 0);
  uint32_t t = 0;
  auto feed = [&](float v, uint32_t ms) {
    const uint32_t end = t + ms;
    while (t < end) {
      t += 10;
      if (t % 100 == 0) a.onSample(v, true, t);
      a.tick(t);
    }
  };
  // Outage, restore after 5 s, relapse 10 s later: hold doubles to 10 s.
  feed(0.0f, 2000);
  CHECK(a.utilityDown() && a.restoreHoldMs() == 5000);
  feed(12.0f, 5200);
  CHECK(!a.utilityDown());
  feed(12.0f, 10000);
  feed(0.0f, 1000);
  CHECK(a.utilityDown() && a.restoreHoldMs() == 10000);
  // 9.9 s of good voltage is not enough any more.
  feed(12.0f, 9900);
  CHECK(a.utilityDown());
  feed(12.0f, 300);
  CHECK(!a.utilityDown());
  // Down again after 61 s on utility: outside the 60 s window, no doubling.
  feed(12.0f, 61000);
  feed(0.0f, 1000);
  CHECK(a.utilityDown() && a.restoreHoldMs() == 10000);
  feed(12.0f, 10200);
  CHECK(!a.utilityDown());
  // Utility stable 10 min after the transfer back: hold resets to 5 s.
  feed(12.0f, 599000);
  CHECK(a.restoreHoldMs() == 10000);
  feed(12.0f, 1500);
  CHECK(a.restoreHoldMs() == 5000);
  // A later relapse starts again from 5 s (the window closed with the reset).
  feed(0.0f, 1000);
  CHECK(a.utilityDown() && a.restoreHoldMs() == 5000);
  feed(12.0f, 5200);
  CHECK(!a.utilityDown());

  // Cap at 300 s with a custom config.
  AtsConfig c;
  c.upMs = 200000;
  AtsController b(c);
  b.begin(0.0f, true, 0);
  t = 0;
  uint32_t tt = 0;
  auto feedB = [&](float v, uint32_t ms) {
    const uint32_t end = tt + ms;
    while (tt < end) {
      tt += 10;
      if (tt % 100 == 0) b.onSample(v, true, tt);
      b.tick(tt);
    }
  };
  feedB(12.0f, 200200);
  CHECK(!b.utilityDown());
  feedB(0.0f, 1000);
  CHECK(b.utilityDown() && b.restoreHoldMs() == 300000);  // 400 s capped
}

void testMonitorWeakAdaptorHour() {
  static Monitor m;
  Sample s;
  s.battery = Reading{12.6f, -0.9f, -11.34f};
  s.utility = Reading{12.1f, 0.0f, 0.0f};
  m.begin(s, 0);
  int transfers = 0, downs = 0, restores = 0, other = 0;
  bool interlockOk = true;
  EventRecord e;
  TelemetryRecord tr;
  for (uint32_t t = 10; t < 3600000; t += 10) {
    m.tick(t);
    if (m.relayUtility() && m.relayBattery()) interlockOk = false;
    if (t % 100 == 0) {
      const bool loaded = m.relayUtility();
      s.utility.v = weakAdaptorV(loaded);
      s.utility.i = loaded ? 1.1f : 0.0f;
      s.utility.p = s.utility.v * s.utility.i;
      // Charger present while mains is there; on battery the load discharges it.
      s.battery = m.relayBattery() ? Reading{12.4f, -1.0f, -12.4f} : Reading{13.4f, 0.3f, 4.02f};
      m.onSample(s, t, t / 1000, -60);
    }
    while (m.popEvent(&e)) {
      if (e.type == EventType::AtsTransfer) ++transfers;
      else if (e.type == EventType::UtilityDown) ++downs;
      else if (e.type == EventType::UtilityRestored) ++restores;
      else ++other;
    }
    while (m.popTelemetry(&tr)) {
    }
  }
  CHECK(interlockOk);
  CHECK(transfers <= 40 && transfers >= 20);
  CHECK(m.eventsDropped() == 0);
  t::out("    T-03 weak adaptor 1 h (Monitor): ats_transfer=");
  t::outInt(transfers);
  t::out(" utility_down=");
  t::outInt(downs);
  t::out(" utility_restored=");
  t::outInt(restores);
  t::out(" other=");
  t::outInt(other);
  t::out("\n");
}

void testAveragerSkipsFailedSamples() {
  Averager a;
  // Mixed window: failed samples carry garbage (zeros) and must not count.
  a.add(Reading{12.0f, 1.0f, 0}, true, Reading{13.0f, 0.2f, 0}, true);
  a.add(Reading{0.0f, 0.0f, 0}, false, Reading{12.0f, 0.4f, 0}, true);
  a.add(Reading{12.2f, 1.2f, 0}, true, Reading{0.0f, 0.0f, 0}, false);
  CHECK(a.utilityCount() == 2 && a.batteryCount() == 2);
  Reading u, b;
  WindowResult w = a.finish(&u, &b);
  CHECK(w.utilityFresh && w.batteryFresh);
  CHECK_NEAR(u.v, 12.1, 1e-5);
  CHECK_NEAR(u.i, 1.1, 1e-5);
  CHECK_NEAR(u.p, 12.1 * 1.1, 1e-4);
  CHECK_NEAR(b.v, 12.5, 1e-5);
  CHECK_NEAR(b.i, 0.3, 1e-5);

  // Whole window failed on utility: previous value repeated, flagged as stale.
  a.add(Reading{0.0f, 0.0f, 0}, false, Reading{12.8f, 0.1f, 0}, true);
  a.add(Reading{0.0f, 0.0f, 0}, false, Reading{12.8f, 0.1f, 0}, true);
  w = a.finish(&u, &b);
  CHECK(!w.utilityFresh && w.batteryFresh);
  CHECK_NEAR(u.v, 12.1, 1e-5);
  CHECK_NEAR(u.i, 1.1, 1e-5);
  CHECK_NEAR(b.v, 12.8, 1e-5);

  // Nothing valid ever: zeros, not stale garbage.
  Averager z;
  z.add(Reading{9.9f, 9.9f, 0}, false, Reading{9.9f, 9.9f, 0}, false);
  w = z.finish(&u, &b);
  CHECK(!w.utilityFresh && !w.batteryFresh);
  CHECK_NEAR(u.v, 0.0, 1e-6);
  CHECK_NEAR(b.v, 0.0, 1e-6);
}

void testAtsSensorFallback() {
  // Intermittent failures shorter than 1 s with a good sample between: no fallback.
  AtsController a;
  a.begin(12.0f, true, 0);
  uint32_t t = 0;
  for (int cycle = 0; cycle < 20; ++cycle) {
    for (int k = 0; k < 9; ++k) {
      t += 100;
      CHECK(a.onSample(0.0f, false, t).count == 0);
    }
    t += 100;
    CHECK(a.onSample(12.0f, true, t).count == 0);
  }
  CHECK(a.relayUtility() && !a.utilityDown());

  // Exactly 1000 ms of failure is not "more than 1 s"; 1100 ms is.
  const uint32_t t0 = t + 100;
  for (t = t0; t <= t0 + 1000; t += 100) CHECK(a.onSample(0.0f, false, t).count == 0);
  AtsEvents e = a.onSample(0.0f, false, t0 + 1100);
  CHECK(e.count == 1 && e.items[0] == AtsEvent::UtilityDown);
  CHECK(a.utilityDown() && a.downReason() == DownReason::SensorFailure);
  CHECK(!a.relayUtility() && !a.relayBattery());
  e = a.tick(t0 + 1100 + cfg::kDeadTimeMs);
  CHECK(e.count == 1 && e.items[0] == AtsEvent::Transfer && a.relayBattery());

  // On battery with the sensor still failing: stays, no event storm.
  for (t = t0 + 1200; t < t0 + 60000; t += 100) {
    CHECK(a.onSample(0.0f, false, t).count == 0);
    CHECK(a.tick(t).count == 0);
  }
  CHECK(a.relayBattery());
  // Sensor back with good voltage: normal restore after the hold.
  const uint32_t t1 = t;
  for (; t < t1 + 5000; t += 100) CHECK(a.onSample(12.0f, true, t).count == 0);
  e = a.onSample(12.0f, true, t);
  CHECK(e.count == 1 && e.items[0] == AtsEvent::UtilityRestored);
  CHECK(a.downReason() == DownReason::None);

  // Sensor failure during the dead time toward utility: back to battery.
  AtsController b;
  b.begin(0.0f, true, 0);
  for (t = 100; t <= 5100; t += 100) b.onSample(12.0f, true, t);
  CHECK(!b.utilityDown() && b.transferring());
  for (t = 5200; t <= 6300; t += 100) b.onSample(0.0f, false, t);
  CHECK(b.utilityDown());
  b.tick(6400);
  CHECK(b.relayBattery() && !b.relayUtility());
}

void testMonitorSensorFailure() {
  static Monitor m;
  Sample good;
  good.utility = Reading{12.0f, 1.0f, 12.0f};
  good.battery = Reading{13.5f, 0.2f, 2.7f};
  m.begin(good, 0);
  Sample bad = good;
  bad.utilityOk = false;
  bad.utility = Reading{};  // what a failed read leaves behind
  TelemetryRecord tr;
  EventRecord e;
  // Window 1: every other utility sample fails. Average must stay about 12 V.
  uint32_t t = 0;
  for (int k = 0; k < 20; ++k) {
    t += 100;
    m.onSample((k % 2) ? bad : good, t, t / 1000, -60);
    m.tick(t);
  }
  CHECK(m.popTelemetry(&tr));
  CHECK_NEAR(tr.utility.v, 12.0, 1e-4);
  CHECK_NEAR(tr.loadP, 12.0, 1e-3);
  CHECK(m.windowStats().utilityStaleWindows == 0);
  CHECK(m.snapshot().utilityV > 11.9f);  // snapshot ignores failed samples

  // Utility sensor fails for good: telemetry repeats 12 V, ATS falls back.
  bool down = false, transfer = false;
  for (int k = 0; k < 20; ++k) {
    t += 100;
    m.onSample(bad, t, t / 1000, -60);
    m.tick(t + 50);
    while (m.popEvent(&e)) {
      if (e.type == EventType::UtilityDown) {
        down = true;
        CHECK_STR(e.detail, "sensor utility gagal > 1 s");
        CHECK_NEAR(e.snap.utilityV, 12.0, 1e-4);  // last valid value, not 0
      }
      if (e.type == EventType::AtsTransfer) transfer = true;
    }
  }
  CHECK(down && transfer);
  CHECK(m.relayBattery());
  CHECK(m.popTelemetry(&tr));
  CHECK_NEAR(tr.utility.v, 12.0, 1e-4);
  CHECK(m.windowStats().utilityStaleWindows == 1);
  CHECK(tr.source == Source::Battery && tr.alarms.utilityDown);
  char b[cfg::kPayloadMax];
  CHECK(serializeTelemetry(tr, makeId(), kTs, b, sizeof b) > 0);
  dumpPayload("telemetry", "utility-sensor-failed", b);
}

void testI2cHealth() {
  I2cHealth h;
  uint32_t t = 0;
  // One sensor failing alone never triggers a recovery.
  for (int k = 0; k < 50; ++k, t += 100) CHECK(!h.onRound(false, true, t));
  CHECK(h.stats().utilityFailures == 50 && h.stats().recoveries == 0);
  // Both failing: recovery on the 5th consecutive round.
  for (int k = 0; k < 4; ++k, t += 100) CHECK(!h.onRound(false, false, t));
  CHECK(h.onRound(false, false, t));
  t += 100;
  CHECK(h.stats().recoveries == 1);
  // Still stuck: next attempt only after 2 s.
  int more = 0;
  for (int k = 0; k < 19; ++k, t += 100) more += h.onRound(false, false, t) ? 1 : 0;
  CHECK(more == 0);
  CHECK(h.onRound(false, false, t));
  CHECK(h.stats().recoveries == 2);
  // A good round resets the run.
  t += 100;
  CHECK(!h.onRound(true, true, t));
  for (int k = 0; k < 4; ++k) CHECK(!h.onRound(false, false, t += 100));
  CHECK(h.stats().batteryFailures == 4 + 1 + 19 + 1 + 4);
}

void testLcdFrame() {
  LcdFrame f;
  // Fresh frame: every row is dirty (unknown glass content).
  int seen = 0;
  for (int r = f.nextDirty(); r >= 0; r = f.nextDirty()) {
    f.markShown((uint8_t)r);
    ++seen;
  }
  CHECK(seen == 4);
  f.set(1, "U 12.00V  1.000A");
  f.set(3, "80% 12.0W 105m");
  CHECK_STR(f.wanted(1), "U 12.00V  1.000A    ");
  // One row per call, round robin.
  CHECK(f.nextDirty() == 1);
  f.markShown(1);
  CHECK(f.nextDirty() == 3);
  f.markShown(3);
  CHECK(f.nextDirty() == -1);
  // Same text again: nothing to write.
  f.set(1, "U 12.00V  1.000A");
  CHECK(f.nextDirty() == -1);
  // Only the changed span is written.
  f.set(1, "U 12.03V  1.000A");
  uint8_t a = 0, b = 0;
  CHECK(f.nextDirty() == 1);
  CHECK(f.dirtySpan(1, &a, &b) && a == 6 && b == 6);
  f.markShown(1);
  CHECK(!f.dirtySpan(1, &a, &b));
  // Long text is cut to 20 columns.
  f.set(0, "0123456789012345678901234");
  CHECK_STR(f.wanted(0), "01234567890123456789");
  // Round robin fairness: row 0 keeps changing, row 2 still gets its turn.
  f.markShown(0);
  f.set(2, "B 12.60V -1.000A");
  f.set(0, "changing A");
  CHECK(f.nextDirty() == 2 || f.nextDirty() == 0);
  int r1 = f.nextDirty();
  f.markShown((uint8_t)r1);
  f.set(0, "changing B");
  int r2 = f.nextDirty();
  CHECK(r1 != r2);
  // Invalidate: everything dirty again.
  f.markShown((uint8_t)r2);
  while (f.nextDirty() >= 0) f.markShown((uint8_t)f.nextDirty());
  f.invalidate();
  seen = 0;
  for (int r = f.nextDirty(); r >= 0; r = f.nextDirty()) {
    f.markShown((uint8_t)r);
    ++seen;
  }
  CHECK(seen == 4);
}

void testCriticalRecoveryVoltageOnly() {
  // QA S-05: battery_critical clears only by V > 11.1 V, whatever the current.
  AlarmEvaluator c;
  c.update(10.8f, -2.0f, 52.0f, true);
  CHECK(c.state().batteryCritical);
  // Charging (or current near zero) below 11.1 V does not clear.
  AlarmEdges e = c.update(11.05f, 0.8f, 52.0f, false);
  CHECK(c.state().batteryCritical && !e.criticalCleared);
  e = c.update(11.1f, 0.0f, 52.0f, false);
  CHECK(c.state().batteryCritical && !e.criticalCleared);
  // Still discharging but above 11.1 V: clears.
  e = c.update(11.12f, -1.5f, 52.0f, true);
  CHECK(!c.state().batteryCritical && e.criticalCleared);
  // Set again requires discharging and V < 11.0 V.
  e = c.update(10.95f, 0.5f, 52.0f, false);
  CHECK(!c.state().batteryCritical && !e.criticalSet);
  e = c.update(10.95f, -0.5f, 52.0f, true);
  CHECK(c.state().batteryCritical && e.criticalSet);
  // Clears while charging once above 11.1 V.
  e = c.update(11.3f, 0.9f, 52.0f, false);
  CHECK(!c.state().batteryCritical && e.criticalCleared);
}

}  // namespace

extern "C" int run_tests() {
  testFormatFixed();
  testJsonWriter();
  testAtsDownDebounceAndDeadTime();
  testAtsRestoreHysteresis();
  testAtsSensorFailureAndInterlock();
  testOcvAndEnergy();
  testLoadPowerAndLevel();
  testSocCoulombCounting();
  testSocFullDetection();
  testSocRestCorrection();
  testAlarms();
  testIndicators();
  testRingBuffer();
  testIdentityHelpers();
  testTelemetrySerialization();
  testEventAndStatusSerialization();
  testMonitorOutageScenario();
  testMonitorBatteryDrain();
  testAtsBackoffWeakAdaptor();
  testAtsBackoffReset();
  testMonitorWeakAdaptorHour();
  testAveragerSkipsFailedSamples();
  testAtsSensorFallback();
  testMonitorSensorFailure();
  testI2cHealth();
  testLcdFrame();
  testCriticalRecoveryVoltageOnly();
  t::out("checks: ");
  t::outInt(t::checks());
  t::out(", failures: ");
  t::outInt(t::failures());
  t::out("\n");
  return t::failures();
}

#if !defined(__wasm__)
int main() { return run_tests() == 0 ? 0 : 1; }
#endif
