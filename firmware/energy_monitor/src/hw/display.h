// LCD 20x4 over PCF8574 I2C backpack. Address 0x27, fallback 0x3F.
#pragma once

#include <stdint.h>

#include "../core/types.h"

struct DisplayModel {
  Source source = Source::Utility;
  bool transferring = false;
  Alarms alarms;
  float utilityV = 0, utilityI = 0;
  float batteryV = 0, batteryI = 0;
  float loadP = 0;
  float socPct = 0;
  bool runtimeValid = false;
  float runtimeMin = 0;
  bool online = false;
  bool simulated = false;
};

class Display {
 public:
  bool begin();  // false when no LCD answers on either address
  void render(const DisplayModel& m);
  uint8_t address() const { return addr_; }

 private:
  void line(uint8_t row, const char* text);
  uint8_t addr_ = 0;
};
