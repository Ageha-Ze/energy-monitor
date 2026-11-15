// Sensor front end: two INA219, or the simulated plant with SIMULATE_SENSORS.
#pragma once

#include <stdint.h>

#include "../core/i2c_health.h"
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
  // Read failure and bus recovery counters (zero in simulation).
  const I2cStats& i2cStats() const { return health_.stats(); }
  // True once after each bus recovery (LCD content must be redrawn).
  bool takeBusRecovered() {
    const bool r = busRecovered_;
    busRecovered_ = false;
    return r;
  }

 private:
  bool simUtilityOn_ = true;
  uint8_t simLoadLevel_ = 1;
  I2cHealth health_;
  bool busRecovered_ = false;
};
