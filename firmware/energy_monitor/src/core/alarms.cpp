#include "alarms.h"

namespace {
// Buzzer sounds for this long after utility goes down, then stays quiet
// (LED keeps showing the state) unless a battery alarm is active.
constexpr uint32_t kUtilityDownBeepWindowMs = 30000;
}  // namespace

AlarmEdges AlarmEvaluator::update(float v, float i, float soc, bool utilityDown) {
  AlarmEdges e;
  const bool discharging = i < cfg::kDischargingA;
  state_.utilityDown = utilityDown;

  if (!state_.batteryLow) {
    if (soc <= cfg::kLowSocPct || (discharging && v < cfg::kLowV)) {
      state_.batteryLow = true;
      e.lowSet = true;
    }
  } else {
    const bool socOk = soc > cfg::kLowSocClearPct;
    const bool vOk = !(discharging && v < cfg::kLowVClearV);
    if (socOk && vOk) {
      state_.batteryLow = false;
      e.lowCleared = true;
    }
  }

  if (!state_.batteryCritical) {
    if (discharging && v < cfg::kCutoffV) {
      state_.batteryCritical = true;
      e.criticalSet = true;
    }
  } else if (v > cfg::kCriticalClearV) {
    state_.batteryCritical = false;
    e.criticalCleared = true;
  }
  return e;
}

IndicatorOut indicatorPattern(const Alarms& a, uint32_t nowMs, uint32_t utilityDownMs) {
  IndicatorOut o;
  if (a.batteryCritical) {
    o.alarmLed = (nowMs % 250) < 125;     // fast blink
    o.buzzer = (nowMs % 2000) < 1000;     // 1 s on, 1 s off
  } else if (a.batteryLow) {
    o.alarmLed = (nowMs % 1000) < 500;    // 1 Hz blink
    const uint32_t t = nowMs % 10000;     // two short beeps every 10 s
    o.buzzer = t < 150 || (t >= 300 && t < 450);
  } else if (a.utilityDown) {
    o.alarmLed = true;                    // solid
    o.buzzer = utilityDownMs < kUtilityDownBeepWindowMs && (nowMs % 5000) < 200;
  }
  return o;
}
