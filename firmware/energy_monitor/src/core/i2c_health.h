// Decides when to run an I2C bus recovery (9 SCL pulses + STOP) and keeps the
// failure counters for the serial log. Pure logic (QA S-02).
#pragma once

#include <stdint.h>

#include "config.h"

struct I2cStats {
  uint32_t utilityFailures = 0;  // failed utility INA219 reads since boot
  uint32_t batteryFailures = 0;
  uint32_t recoveries = 0;       // bus recoveries performed
};

class I2cHealth {
 public:
  // Report one sampling round. Returns true when the caller should recover the
  // bus now. Only both sensors failing together points at a stuck bus; a single
  // failing sensor is more likely unplugged.
  bool onRound(bool utilityOk, bool batteryOk, uint32_t nowMs) {
    if (!utilityOk) ++stats_.utilityFailures;
    if (!batteryOk) ++stats_.batteryFailures;
    if (utilityOk || batteryOk) {
      bothFailRun_ = 0;
      return false;
    }
    ++bothFailRun_;
    if (bothFailRun_ < cfg::kI2cRecoverAfterFails) return false;
    if (recovered_ && (uint32_t)(nowMs - lastRecoveryMs_) < cfg::kI2cRecoverMinIntervalMs) {
      return false;
    }
    recovered_ = true;
    lastRecoveryMs_ = nowMs;
    ++stats_.recoveries;
    return true;
  }
  const I2cStats& stats() const { return stats_; }

 private:
  I2cStats stats_;
  uint32_t bothFailRun_ = 0;
  bool recovered_ = false;
  uint32_t lastRecoveryMs_ = 0;
};
