#include "payloads.h"

#include "config.h"
#include "json_writer.h"
#include "num.h"

namespace {

bool isLowerAlnum(char c) { return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9'); }

size_t slen(const char* s) {
  size_t n = 0;
  while (s[n]) ++n;
  return n;
}

// Precision per docs/data-contract.md: V and A 3 decimals, W and Wh 2, % and min 1.
void reading(JsonWriter& w, const char* key, const Reading& r, float iMin, float iMax, float vMax,
             float pMin, float pMax) {
  w.beginObject(key);
  w.num("v", num::clamp(r.v, 0.0f, vMax), 3);
  w.num("i", num::clamp(r.i, iMin, iMax), 3);
  w.num("p", num::clamp(r.p, pMin, pMax), 2);
  w.endObject();
}

void header(JsonWriter& w, const Identity& id, uint32_t ts, uint32_t seq) {
  w.i32("schema_version", cfg::kSchemaVersion);
  w.u32("ts", ts);
  w.str("device_id", id.deviceId);
  w.str("boot_id", id.bootId);
  w.u32("seq", seq);
}

size_t finish(const JsonWriter& w) { return w.ok() ? w.length() : 0; }

}  // namespace

const char* sourceName(Source s) { return s == Source::Battery ? "battery" : "utility"; }

const char* eventTypeName(EventType t) {
  switch (t) {
    case EventType::Boot: return "boot";
    case EventType::AtsTransfer: return "ats_transfer";
    case EventType::UtilityDown: return "utility_down";
    case EventType::UtilityRestored: return "utility_restored";
    case EventType::BatteryLow: return "battery_low";
    case EventType::BatteryLowCleared: return "battery_low_cleared";
    case EventType::BatteryCritical: return "battery_critical";
    case EventType::BatteryCriticalCleared: return "battery_critical_cleared";
  }
  return "boot";
}

void sanitizeDetail(const char* in, char* out, size_t outCap) {
  if (outCap == 0) return;
  size_t n = 0;
  const size_t max = outCap - 1 < (size_t)kDetailMax ? outCap - 1 : (size_t)kDetailMax;
  for (; in && in[n] && n < max; ++n) {
    const unsigned char c = (unsigned char)in[n];
    out[n] = (c >= 0x20 && c < 0x7F) ? (char)c : '?';
  }
  out[n] = '\0';
}

bool isValidDeviceId(const char* s) {
  if (!s || !(s[0] >= 'a' && s[0] <= 'z')) return false;
  size_t n = 1;
  for (; s[n]; ++n) {
    if (!(isLowerAlnum(s[n]) || s[n] == '-')) return false;
  }
  return n >= 3 && n <= 32;
}

bool isValidTopicPrefix(const char* s) {
  if (!s || !(s[0] >= 'a' && s[0] <= 'z')) return false;
  size_t n = 1;
  while (s[n] && s[n] != '/') {
    if (!(isLowerAlnum(s[n]) || s[n] == '-')) return false;
    ++n;
  }
  if (s[n] != '/' || n > 16) return false;
  const char* rest = s + n + 1;
  size_t m = 0;
  for (; rest[m]; ++m) {
    if (!isLowerAlnum(rest[m])) return false;
  }
  return m >= 24 && m <= 64;
}

void formatBootId(uint32_t r, char out[9]) {
  static const char kHex[] = "0123456789abcdef";
  for (int k = 7; k >= 0; --k) {
    out[k] = kHex[r & 0xF];
    r >>= 4;
  }
  out[8] = '\0';
}

bool buildTopic(const char* prefix, const char* suffix, char* out, size_t cap) {
  const size_t a = slen(prefix), b = slen(suffix);
  if (a + 1 + b + 1 > cap) return false;
  for (size_t k = 0; k < a; ++k) out[k] = prefix[k];
  out[a] = '/';
  for (size_t k = 0; k < b; ++k) out[a + 1 + k] = suffix[k];
  out[a + 1 + b] = '\0';
  return true;
}

uint32_t resolveTs(uint32_t nowEpoch, uint32_t nowMs, uint32_t stampMs) {
  const uint32_t ageS = (uint32_t)(nowMs - stampMs) / 1000u;  // wrap-safe
  return ageS >= nowEpoch ? 0 : nowEpoch - ageS;
}

bool isTsValid(uint32_t ts) { return ts >= cfg::kTsMin && ts <= 4102444800u; }

size_t serializeTelemetry(const TelemetryRecord& t, const Identity& id, uint32_t ts, char* buf,
                          size_t cap) {
  if (!isTsValid(ts)) return 0;
  JsonWriter w(buf, cap);
  w.beginObject();
  header(w, id, ts, t.seq);
  reading(w, "utility", t.utility, -0.1f, 3.2f, 26.0f, -5.0f, 85.0f);
  reading(w, "battery", t.battery, -3.2f, 3.2f, 20.0f, -70.0f, 70.0f);
  w.num("load_p", num::clamp(t.loadP, 0.0f, 85.0f), 2);
  w.str("active_source", sourceName(t.source));
  w.i32("load_level", t.loadLevel == 2 ? 2 : 1);
  w.num("soc_pct", num::clamp(t.socPct, 0.0f, 100.0f), 1);
  w.num("energy_wh_remaining", num::clamp(t.energyWh, 0.0f, 84.0f), 2);
  if (t.runtimeValid) {
    w.num("runtime_min_est", num::clamp(t.runtimeMin, 0.0f, cfg::kRuntimeMaxMin), 1);
  } else {
    w.null("runtime_min_est");
  }
  w.beginObject("alarms");
  w.boolean("utility_down", t.alarms.utilityDown);
  w.boolean("battery_low", t.alarms.batteryLow);
  w.boolean("battery_critical", t.alarms.batteryCritical);
  w.endObject();
  w.i32("rssi", t.rssi > 0 ? 0 : (t.rssi < -127 ? -127 : t.rssi));
  w.u32("uptime_s", t.uptimeS);
  w.endObject();
  return finish(w);
}

size_t serializeEvent(const EventRecord& e, const Identity& id, uint32_t ts, char* buf,
                      size_t cap) {
  if (!isTsValid(ts)) return 0;
  char detail[kDetailMax + 1];
  sanitizeDetail(e.detail, detail, sizeof detail);
  JsonWriter w(buf, cap);
  w.beginObject();
  header(w, id, ts, e.seq);
  w.str("type", eventTypeName(e.type));
  w.str("detail", detail);
  w.beginObject("snapshot");
  w.num("utility_v", num::clamp(e.snap.utilityV, 0.0f, 26.0f), 3);
  w.num("battery_v", num::clamp(e.snap.batteryV, 0.0f, 20.0f), 3);
  w.num("battery_i", num::clamp(e.snap.batteryI, -3.2f, 3.2f), 3);
  w.num("load_p", num::clamp(e.snap.loadP, 0.0f, 85.0f), 2);
  w.num("soc_pct", num::clamp(e.snap.socPct, 0.0f, 100.0f), 1);
  w.str("active_source", sourceName(e.snap.source));
  w.endObject();
  w.endObject();
  return finish(w);
}

size_t serializeStatusOnline(const Identity& id, uint32_t ts, const char* fwVersion, char* buf,
                             size_t cap) {
  if (!isTsValid(ts)) return 0;
  JsonWriter w(buf, cap);
  w.beginObject();
  w.i32("schema_version", cfg::kSchemaVersion);
  w.str("state", "online");
  w.str("device_id", id.deviceId);
  w.str("boot_id", id.bootId);
  w.u32("ts", ts);
  w.str("fw_version", fwVersion);
  w.endObject();
  return finish(w);
}

size_t serializeStatusOffline(const Identity& id, char* buf, size_t cap) {
  JsonWriter w(buf, cap);
  w.beginObject();
  w.i32("schema_version", cfg::kSchemaVersion);
  w.str("state", "offline");
  w.str("device_id", id.deviceId);
  w.str("boot_id", id.bootId);
  w.endObject();
  return finish(w);
}
