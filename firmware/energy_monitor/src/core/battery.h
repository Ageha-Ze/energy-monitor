// SOC estimation (coulomb counting with voltage correction), energy, runtime,
// load power and load level. Pure logic.
#pragma once

#include <stdint.h>

#include "config.h"
#include "types.h"

// Approximate VRLA 12 V resting voltage (OCV) to SOC, linear interpolation.
// Generic table, must be checked against the real battery.
float ocvToSoc(float restingV);
float socToOcv(float socPct);

// Energy usable until the DoD limit, Wh.
float energyWhRemaining(float socPct);

// runtime = energy / load * 60, clamped. Returns false (null) when load < 0.5 W.
bool runtimeMinutes(float energyWh, float loadW, float* outMin);

// load_p from the active source, never negative.
float loadPower(Source s, const Reading& utility, const Reading& battery);

uint8_t loadLevel(float loadW);

class SocEstimator {
 public:
  void begin(float socPct);
  // chargerPresent: utility is up (charger shares the mains with the adaptor).
  void update(float batteryV, float batteryI, bool chargerPresent, uint32_t nowMs);
  float socPct() const { return soc_; }
  bool fullDetected() const { return fullLatched_; }

 private:
  float soc_ = 0;
  bool hasLast_ = false;
  uint32_t lastMs_ = 0;
  bool fullTiming_ = false;
  uint32_t fullSince_ = 0;
  bool fullLatched_ = false;
  bool restTiming_ = false;
  uint32_t restSince_ = 0;
};
