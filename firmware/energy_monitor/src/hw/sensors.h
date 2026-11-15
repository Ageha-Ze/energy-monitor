// Sensor front end: two INA219, or the simulated plant with SIMULATE_SENSORS.
#pragma once

#include <stdint.h>

#include "../core/monitor.h"

class Sensors {
 public:
  void begin();
  // Relay states are needed only by the simulation (the plant reacts to them).
  Sample read(uint32_t nowMs, bool relayUtility, bool relayBattery);
  bool simulated() const;
  // Simulation-only state for the LCD (mains on, load level).
  bool simUtilityOn() const { return simUtilityOn_; }
  uint8_t simLoadLevel() const { return simLoadLevel_; }

 private:
  bool simUtilityOn_ = true;
  uint8_t simLoadLevel_ = 1;
};
