// ATS state machine: debounce + hysteresis on utility voltage, interlocked relays
// with break-before-make dead time, restore-hold backoff against chatter, and a
// fallback to the battery when the utility sensor stops answering.
// Pure logic, time is passed in (ms).
#pragma once

#include <stdint.h>

#include "config.h"
#include "types.h"

enum class AtsEvent : uint8_t { UtilityDown, UtilityRestored, Transfer };

struct AtsEvents {
  uint8_t count = 0;
  AtsEvent items[3] = {AtsEvent::UtilityDown, AtsEvent::UtilityDown, AtsEvent::UtilityDown};
  void add(AtsEvent e) {
    if (count < 3) items[count++] = e;
  }
};

enum class DownReason : uint8_t { None, Voltage, SensorFailure, Boot };

struct AtsConfig {
  float downV = cfg::kUtilityDownV;
  uint32_t downMs = cfg::kUtilityDownMs;
  float upV = cfg::kUtilityUpV;
  uint32_t upMs = cfg::kUtilityUpMs;
  uint32_t upMaxMs = cfg::kUtilityUpMaxMs;
  uint32_t relapseWindowMs = cfg::kRelapseWindowMs;
  uint32_t backoffResetMs = cfg::kBackoffResetMs;
  uint32_t sensorFailMs = cfg::kUtilitySensorFailMs;
  uint32_t deadTimeMs = cfg::kDeadTimeMs;
};

class AtsController {
 public:
  explicit AtsController(const AtsConfig& c = AtsConfig()) : cfg_(c), upHoldMs_(c.upMs) {}

  // Initial decision from the first reading (no debounce). If the utility sensor
  // is not readable the controller starts on utility; the sensor-failure fallback
  // then moves to the battery if it stays unreadable.
  AtsEvents begin(float utilityV, bool sensorOk, uint32_t nowMs);

  // Feed one utility voltage sample. sensorOk=false never restores utility; on
  // utility it triggers the fallback after sensorFailMs of continuous failure.
  AtsEvents onSample(float utilityV, bool sensorOk, uint32_t nowMs);

  // Advance the dead-time timer. Call as often as possible.
  AtsEvents tick(uint32_t nowMs);

  bool relayUtility() const { return state_ == State::OnUtility; }
  bool relayBattery() const { return state_ == State::OnBattery; }
  bool transferring() const {
    return state_ == State::ToBattery || state_ == State::ToUtility;
  }
  // Source of the last completed connection (unchanged during dead time).
  Source activeSource() const { return source_; }
  bool utilityDown() const { return utilityDown_; }
  DownReason downReason() const { return downReason_; }
  // Hold currently required before utility counts as restored.
  uint32_t restoreHoldMs() const { return upHoldMs_; }

 private:
  enum class State : uint8_t { Off, OnUtility, ToBattery, OnBattery, ToUtility };
  void startTransfer(Source target, uint32_t nowMs);
  void declareDown(DownReason why, uint32_t nowMs, AtsEvents* ev);

  AtsConfig cfg_;
  State state_ = State::Off;
  Source source_ = Source::Utility;
  bool utilityDown_ = false;
  DownReason downReason_ = DownReason::None;
  bool timing_ = false;   // voltage debounce timer running
  uint32_t since_ = 0;    // voltage debounce start
  bool failing_ = false;  // utility sensor failing continuously
  uint32_t failSince_ = 0;
  uint32_t deadStart_ = 0;
  uint32_t upHoldMs_;
  bool restored_ = false;  // a transfer back happened and the backoff window is open
  uint32_t restoredAt_ = 0;
};
