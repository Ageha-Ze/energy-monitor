// Pin map and board-level constants (ESP32 DevKit V1, WROOM-32).
// Avoided: strapping pins 0, 2, 5, 12, 15; flash pins 6 to 11; input-only 34 to 39.
#pragma once

#include <stdint.h>

// Build flags (override with -D..., see README):
//   SIMULATE_SENSORS=1   model instead of INA219 (Wokwi, bench without sensors)
//   RELAY_ACTIVE_LOW=0   relay module that switches ON with a HIGH input (Wokwi relay)
//   BUZZER_PASSIVE=1     passive buzzer, driven with tone() (Wokwi buzzer)
#ifndef SIMULATE_SENSORS
#define SIMULATE_SENSORS 0
#endif
#ifndef RELAY_ACTIVE_LOW
#define RELAY_ACTIVE_LOW 1
#endif
#ifndef BUZZER_PASSIVE
#define BUZZER_PASSIVE 0
#endif

#define FW_VERSION_BASE "1.0.0"
#if SIMULATE_SENSORS
#define FW_VERSION FW_VERSION_BASE "-sim"
#else
#define FW_VERSION FW_VERSION_BASE
#endif

namespace board {

// I2C bus shared by both INA219 and the LCD.
constexpr uint8_t kPinSda = 21;
constexpr uint8_t kPinScl = 22;
constexpr uint32_t kI2cHz = 100000;

constexpr uint8_t kAddrInaUtility = 0x40;
constexpr uint8_t kAddrInaBattery = 0x41;  // A0 bridged to VS
constexpr uint8_t kAddrLcdPrimary = 0x27;
constexpr uint8_t kAddrLcdFallback = 0x3F;

// Relay module, 2 channels.
constexpr uint8_t kPinRelayUtility = 26;  // CH1: adaptor -> load bus
constexpr uint8_t kPinRelayBattery = 27;  // CH2: battery -> load bus
// Most 5 V relay modules switch ON when IN is pulled LOW. Check your module.
constexpr bool kRelayActiveLow = RELAY_ACTIVE_LOW != 0;

constexpr uint8_t kPinLedAlarm = 32;   // red: utility down / battery alarm
constexpr uint8_t kPinLedOnline = 33;  // green: MQTT connected
constexpr uint8_t kPinBuzzer = 25;
// false: active buzzer (on/off). true: passive buzzer driven with tone().
constexpr bool kBuzzerPassive = BUZZER_PASSIVE != 0;
constexpr unsigned kBuzzerToneHz = 2700;

// Pushbuttons to GND, used only with SIMULATE_SENSORS.
constexpr uint8_t kPinSimButtonUtility = 18;  // toggle mains on/off
constexpr uint8_t kPinSimButtonLoad = 19;     // toggle 12 W / 24 W

// INA219 wiring sign and calibration (adjust after measuring with a multimeter).
constexpr float kUtilityCurrentSign = 1.0f;
constexpr float kBatteryCurrentSign = 1.0f;  // + = charging, per contract
constexpr float kUtilityCurrentOffsetA = 0.0f;
constexpr float kBatteryCurrentOffsetA = 0.0f;
constexpr float kUtilityCurrentGain = 1.0f;
constexpr float kBatteryCurrentGain = 1.0f;

// Simulation defaults.
constexpr float kSimStartSocPct = 80.0f;
constexpr uint32_t kSimUtilityOnS = 90;   // auto pattern until a button is pressed
constexpr uint32_t kSimUtilityOffS = 45;
constexpr uint32_t kSimLoadPeriodS = 60;

}  // namespace board
