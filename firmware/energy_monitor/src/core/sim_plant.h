// Simple electrical model used only with SIMULATE_SENSORS (Wokwi or no sensors).
// It is a demo model, NOT a description of the real hardware. Pure logic.
#pragma once

#include <stdint.h>

#include "types.h"

struct SimInputs {
  bool utilityOn = true;    // mains present (adaptor and charger)
  uint8_t loadLevel = 1;    // 1 = 12 W, 2 = 24 W (at 12 V)
  bool relayUtility = false;
  bool relayBattery = false;
};

struct SimOutputs {
  Reading utility;
  Reading battery;
};

class SimPlant {
 public:
  void begin(float socPct, uint32_t seed);
  SimOutputs step(const SimInputs& in, uint32_t dtMs);
  float trueSoc() const { return soc_; }

 private:
  float noise(float amplitude);
  float soc_ = 80.0f;
  uint32_t rng_ = 1;
};

// Automatic demo pattern: utility on for onS, off for offS, repeating.
bool simUtilityPattern(uint32_t nowMs, uint32_t onS, uint32_t offS);
// Load level toggles every periodS seconds.
uint8_t simLoadPattern(uint32_t nowMs, uint32_t periodS);
