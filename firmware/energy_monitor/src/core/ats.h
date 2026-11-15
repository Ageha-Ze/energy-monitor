// ATS state machine: debounce + hysteresis on utility voltage, interlocked relays
// with break-before-make dead time. Pure logic, time is passed in (ms).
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

struct AtsConfig {
  float downV = cfg::kUtilityDownV;
  uint32_t downMs = cfg::kUtilityDownMs;
  float upV = cfg::kUtilityUpV;
  uint32_t upMs = cfg::kUtilityUpMs;
  uint32_t deadTimeMs = cfg::kDeadTimeMs;
};

class AtsController {
 public:
  explicit AtsController(const AtsConfig& c = AtsConfig()) : cfg_(c) {}

  // Initial decision from the first reading (no debounce). If the utility sensor
  // is not readable the controller starts on utility (adaptor powers the load).
  AtsEvents begin(float utilityV, bool sensorOk, uint32_t nowMs);

  // Feed one utility voltage sample. sensorOk=false freezes the decision.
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

 private:
  enum class State : uint8_t { Off, OnUtility, ToBattery, OnBattery, ToUtility };
  void startTransfer(Source target, uint32_t nowMs);

  AtsConfig cfg_;
  State state_ = State::Off;
  Source source_ = Source::Utility;
  bool utilityDown_ = false;
  bool timing_ = false;   // debounce timer running
  uint32_t since_ = 0;    // debounce start
  uint32_t deadStart_ = 0;
};
