// Battery alarm levels with clear hysteresis, edge detection, and the LED/buzzer
// pattern derived from alarm levels. Pure logic.
#pragma once

#include <stdint.h>

#include "config.h"
#include "types.h"

struct AlarmEdges {
  bool lowSet = false;
  bool lowCleared = false;
  bool criticalSet = false;
  bool criticalCleared = false;
};

class AlarmEvaluator {
 public:
  // Evaluate on averaged values (telemetry window). utilityDown is copied from ATS.
  AlarmEdges update(float batteryV, float batteryI, float socPct, bool utilityDown);
  const Alarms& state() const { return state_; }

 private:
  Alarms state_;
};

struct IndicatorOut {
  bool alarmLed = false;
  bool buzzer = false;
};

// utilityDownMs: time since utility was declared down (0 when up).
IndicatorOut indicatorPattern(const Alarms& a, uint32_t nowMs, uint32_t utilityDownMs);
