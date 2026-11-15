// Tunable constants. Values follow docs/assumptions.md; change here, not in logic.
// Pure header: no Arduino dependency.
#pragma once

#include <stddef.h>
#include <stdint.h>

namespace cfg {

// Contract
constexpr int kSchemaVersion = 1;
constexpr uint32_t kTsMin = 1700000000u;   // schema minimum for ts
constexpr uint32_t kTsMaxPastS = 900;      // bridge rejects older; drop from buffer
constexpr size_t kPayloadMax = 512;        // our cap, contract max is 1024 bytes

// Timing
constexpr uint32_t kSamplePeriodMs = 100;
constexpr uint32_t kTelemetryPeriodMs = 2000;
constexpr uint32_t kMaxCoulombDtMs = 1000;  // cap integration step after stalls

// ATS
constexpr float kUtilityDownV = 10.5f;
constexpr uint32_t kUtilityDownMs = 300;
constexpr float kUtilityUpV = 11.5f;
constexpr uint32_t kUtilityUpMs = 5000;
constexpr uint32_t kDeadTimeMs = 50;       // minimum, break before make
// Anti chatter (QA T-03): utility down again within kRelapseWindowMs after a
// transfer back doubles the restore hold (5, 10, 20, ... s, capped). The hold
// returns to kUtilityUpMs once utility has stayed up for kBackoffResetMs.
constexpr uint32_t kRelapseWindowMs = 60000;
constexpr uint32_t kUtilityUpMaxMs = 300000;
constexpr uint32_t kBackoffResetMs = 600000;
// Fallback (QA S-02): on utility and its INA219 unreadable longer than this,
// move the load to the battery.
constexpr uint32_t kUtilitySensorFailMs = 1000;

// I2C bus recovery (QA S-02): both INA219 failing this many consecutive samples
// triggers 9 SCL pulses + STOP, at most once per kI2cRecoverMinIntervalMs.
constexpr uint32_t kI2cRecoverAfterFails = 5;
constexpr uint32_t kI2cRecoverMinIntervalMs = 2000;

// Load
constexpr float kLoadLevel2W = 18.0f;      // >= this is level 2 (24 W load)
constexpr float kRuntimeMinLoadW = 0.5f;   // below: runtime_min_est = null
constexpr float kRuntimeMaxMin = 10080.0f;

// Battery (VRLA 12 V 7 Ah)
constexpr float kCapacityAh = 7.0f;
constexpr float kNominalV = 12.0f;
constexpr float kDoDPct = 50.0f;
constexpr float kCutoffV = 11.0f;
constexpr float kLowSocPct = 60.0f;
constexpr float kLowV = 11.5f;
constexpr float kDischargingA = -0.05f;    // i below this counts as discharging
// Clear hysteresis (docs/assumptions.md, same values as the simulator):
// battery_low clears when SOC > 61 % and not (discharging and V < 11.6 V);
// battery_critical clears when V > 11.1 V.
constexpr float kLowSocClearPct = 61.0f;
constexpr float kLowVClearV = 11.6f;
constexpr float kCriticalClearV = 11.1f;

// SOC correction
constexpr float kFullV = 13.2f;
constexpr float kFullMaxChargeA = 0.35f;   // 0.05 C
constexpr uint32_t kFullHoldMs = 600000;   // 10 min
constexpr float kRestMaxAbsA = 0.1f;
constexpr uint32_t kRestHoldMs = 600000;   // 10 min
constexpr float kRestPullTauS = 600.0f;    // time constant of the pull toward OCV

// Offline buffer
constexpr size_t kTelemetryBufferLen = 60; // about 2 minutes
constexpr size_t kEventBufferLen = 20;

}  // namespace cfg
