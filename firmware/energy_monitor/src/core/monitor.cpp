#include "monitor.h"

#include "config.h"
#include "json_writer.h"
#include "payloads.h"

namespace {

// Small bounded string builder (no printf in pure code).
class Text {
 public:
  Text(char* buf, size_t cap) : buf_(buf), cap_(cap) { buf_[0] = '\0'; }
  Text& s(const char* t) {
    while (*t && len_ + 1 < cap_) buf_[len_++] = *t++;
    buf_[len_] = '\0';
    return *this;
  }
  Text& n(double v, int decimals) {
    char tmp[24];
    formatFixed(v, decimals, tmp, sizeof tmp);
    return s(tmp);
  }

 private:
  char* buf_;
  size_t cap_;
  size_t len_ = 0;
};

}  // namespace

void Monitor::begin(const Sample& first, uint32_t nowMs) {
  if (first.utilityOk) lastUtility_ = first.utility;
  if (first.batteryOk) lastBattery_ = first.battery;
  soc_.begin(first.batteryOk ? ocvToSoc(first.battery.v) : 0.0f);
  windowStartMs_ = nowMs;
  const AtsEvents ev = ats_.begin(first.utility.v, first.utilityOk, nowMs);
  updateSnapshot();
  if (ev.count) {
    downSinceMs_ = nowMs;
    emit(EventType::UtilityDown, "utility mati saat boot", nowMs);
  }
}

void Monitor::tick(uint32_t nowMs) { handleAts(ats_.tick(nowMs), nowMs); }

void Monitor::onSample(const Sample& s, uint32_t nowMs, uint32_t uptimeS, int8_t rssi) {
  if (s.utilityOk) lastUtility_ = s.utility;
  if (s.batteryOk) lastBattery_ = s.battery;
  handleAts(ats_.onSample(s.utility.v, s.utilityOk, nowMs), nowMs);
  if (s.batteryOk) soc_.update(s.battery.v, s.battery.i, !ats_.utilityDown(), nowMs);
  avg_.add(s.utility, s.utilityOk, s.battery, s.batteryOk);
  updateSnapshot();
  if ((uint32_t)(nowMs - windowStartMs_) >= cfg::kTelemetryPeriodMs) {
    emitTelemetry(nowMs, uptimeS, rssi);
    windowStartMs_ = nowMs;
  }
}

void Monitor::handleAts(const AtsEvents& ev, uint32_t nowMs) {
  for (uint8_t k = 0; k < ev.count; ++k) {
    char d[kDetailMax + 1];
    Text t(d, sizeof d);
    switch (ev.items[k]) {
      case AtsEvent::UtilityDown:
        downSinceMs_ = nowMs;
        updateSnapshot();
        if (ats_.downReason() == DownReason::SensorFailure) {
          t.s("sensor utility gagal > ").n(cfg::kUtilitySensorFailMs / 1000.0, 0).s(" s");
        } else {
          t.s("V adaptor < ").n(cfg::kUtilityDownV, 1).s(" V selama ")
              .n(cfg::kUtilityDownMs, 0).s(" ms");
        }
        emit(EventType::UtilityDown, d, nowMs);
        break;
      case AtsEvent::UtilityRestored:
        updateSnapshot();
        // The hold that was just satisfied (grows with the anti chatter backoff).
        t.s("V adaptor > ").n(cfg::kUtilityUpV, 1).s(" V stabil ")
            .n(ats_.restoreHoldMs() / 1000.0, 1).s(" s");
        emit(EventType::UtilityRestored, d, nowMs);
        break;
      case AtsEvent::Transfer:
        updateSnapshot();
        t.s(ats_.activeSource() == Source::Battery ? "utility->battery" : "battery->utility");
        emit(EventType::AtsTransfer, d, nowMs);
        break;
    }
  }
}

void Monitor::updateSnapshot() {
  snap_.utilityV = lastUtility_.v;
  snap_.batteryV = lastBattery_.v;
  snap_.batteryI = lastBattery_.i;
  snap_.loadP = loadPower(ats_.activeSource(), lastUtility_, lastBattery_);
  snap_.socPct = soc_.socPct();
  snap_.source = ats_.activeSource();
}

void Monitor::emit(EventType type, const char* detail, uint32_t nowMs) {
  EventRecord e;
  e.seq = eventSeq_++;
  e.ms = nowMs;
  e.type = type;
  sanitizeDetail(detail, e.detail, sizeof e.detail);
  e.snap = snap_;
  events_.push(e);
}

EventRecord Monitor::makeBootEvent(const char* detail, uint32_t nowMs) const {
  EventRecord e;
  e.seq = 0;
  e.ms = nowMs;
  e.type = EventType::Boot;
  sanitizeDetail(detail, e.detail, sizeof e.detail);
  e.snap = snap_;
  return e;
}

void Monitor::emitTelemetry(uint32_t nowMs, uint32_t uptimeS, int8_t rssi) {
  TelemetryRecord t;
  t.seq = telemetrySeq_++;
  t.ms = nowMs;
  t.uptimeS = uptimeS;
  const WindowResult w = avg_.finish(&t.utility, &t.battery);
  if (!w.utilityFresh) ++windowStats_.utilityStaleWindows;
  if (!w.batteryFresh) ++windowStats_.batteryStaleWindows;
  t.source = ats_.activeSource();
  t.loadP = loadPower(t.source, t.utility, t.battery);
  t.loadLevel = loadLevel(t.loadP);
  t.socPct = soc_.socPct();
  t.energyWh = energyWhRemaining(t.socPct);
  t.runtimeValid = runtimeMinutes(t.energyWh, t.loadP, &t.runtimeMin);

  const AlarmEdges e = alarms_.update(t.battery.v, t.battery.i, t.socPct, ats_.utilityDown());
  char d[kDetailMax + 1];
  if (e.lowSet) {
    Text x(d, sizeof d);
    if (t.socPct <= cfg::kLowSocPct) x.s("SOC <= ").n(cfg::kLowSocPct, 0).s(" %");
    else x.s("V baterai < ").n(cfg::kLowV, 1).s(" V");
    emit(EventType::BatteryLow, d, nowMs);
  }
  if (e.lowCleared) emit(EventType::BatteryLowCleared, "", nowMs);
  if (e.criticalSet) {
    Text x(d, sizeof d);
    x.s("V baterai < ").n(cfg::kCutoffV, 1).s(" V");
    emit(EventType::BatteryCritical, d, nowMs);
  }
  if (e.criticalCleared) emit(EventType::BatteryCriticalCleared, "", nowMs);

  t.alarms = alarms_.state();
  t.rssi = rssi;
  telemetry_.push(t);
}

bool Monitor::popEvent(EventRecord* out) {
  const EventRecord* f = events_.front();
  if (!f) return false;
  *out = *f;
  events_.pop();
  return true;
}

bool Monitor::popTelemetry(TelemetryRecord* out) {
  const TelemetryRecord* f = telemetry_.front();
  if (!f) return false;
  *out = *f;
  telemetry_.pop();
  return true;
}
