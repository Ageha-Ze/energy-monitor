// LCD 20x4 over PCF8574 I2C backpack. Address 0x27, fallback 0x3F.
#pragma once

#include <stdint.h>

#include "../core/lcd_frame.h"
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
  // Composes the text only (no I2C traffic).
  void render(const DisplayModel& m);
  // Writes at most one changed row. Call once per loop iteration (QA S-04).
  void service();
  // Forces a full redraw, spread over the next loop iterations (after bus recovery).
  void invalidate() { frame_.invalidate(); }
  uint8_t address() const { return addr_; }
  // Longest single-row write so far, microseconds (for the serial log).
  uint32_t maxRowWriteUs() const { return maxRowUs_; }

 private:
  LcdFrame frame_;
  uint8_t addr_ = 0;
  uint32_t maxRowUs_ = 0;
};
