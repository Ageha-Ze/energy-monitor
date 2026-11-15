// Relay driver with hardware-side interlock, LEDs, buzzer.
#pragma once

#include <stdint.h>

#include "../core/alarms.h"

class Relays {
 public:
  void begin();  // both relays open before pins become outputs
  // Interlock: if both are requested the driver opens both. Opens before closing.
  void apply(bool utility, bool battery);
  bool utility() const { return utility_; }
  bool battery() const { return battery_; }

 private:
  void write(uint8_t pin, bool on);
  bool utility_ = false;
  bool battery_ = false;
};

class Indicators {
 public:
  void begin();
  void update(const IndicatorOut& out, bool online);

 private:
  bool buzzer_ = false;
};
