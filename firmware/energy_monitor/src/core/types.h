// Plain data types shared by pure logic and the hardware layer.
#pragma once

#include <stdint.h>

enum class Source : uint8_t { Utility = 0, Battery = 1 };

struct Reading {
  float v = 0;  // volt
  float i = 0;  // ampere (battery: + charging, - discharging)
  float p = 0;  // watt
};

struct Alarms {
  bool utilityDown = false;
  bool batteryLow = false;
  bool batteryCritical = false;
};

struct TelemetryRecord {
  uint32_t seq = 0;
  uint32_t ms = 0;        // millis() at end of the averaging window, ts resolved at publish
  uint32_t uptimeS = 0;
  Reading utility;
  Reading battery;
  float loadP = 0;
  Source source = Source::Utility;
  uint8_t loadLevel = 1;
  float socPct = 0;
  float energyWh = 0;
  float runtimeMin = 0;
  bool runtimeValid = false;  // false -> null
  Alarms alarms;
  int8_t rssi = -127;
};

enum class EventType : uint8_t {
  Boot,
  AtsTransfer,
  UtilityDown,
  UtilityRestored,
  BatteryLow,
  BatteryLowCleared,
  BatteryCritical,
  BatteryCriticalCleared,
};

struct Snapshot {
  float utilityV = 0;
  float batteryV = 0;
  float batteryI = 0;
  float loadP = 0;
  float socPct = 0;
  Source source = Source::Utility;
};

constexpr int kDetailMax = 120;

struct EventRecord {
  uint32_t seq = 0;
  uint32_t ms = 0;  // millis() when confirmed
  EventType type = EventType::Boot;
  char detail[kDetailMax + 1] = {0};
  Snapshot snap;
};

struct Identity {
  char deviceId[33] = {0};
  char bootId[9] = {0};
};
