#include "sim_plant.h"

#include "battery.h"
#include "config.h"
#include "num.h"

namespace {
constexpr float kAdaptorOpenV = 12.2f;
constexpr float kAdaptorR = 0.1f;     // ohm, source resistance
constexpr float kBatteryR = 0.05f;    // ohm, internal resistance
constexpr float kFloatV = 13.6f;
constexpr float kBulkA = 0.8f;
constexpr float kTaperStartSoc = 85.0f;
constexpr float kTaperEndA = 0.03f;

float loadOhm(uint8_t level) { return level == 2 ? 6.0f : 12.0f; }  // 24 W / 12 W at 12 V
}  // namespace

void SimPlant::begin(float socPct, uint32_t seed) {
  soc_ = num::clamp(socPct, 0.0f, 100.0f);
  rng_ = seed ? seed : 1;
}

float SimPlant::noise(float amplitude) {
  rng_ = rng_ * 1664525u + 1013904223u;  // LCG
  const float u = (float)(rng_ >> 8) / 16777216.0f;  // [0, 1)
  return (u * 2.0f - 1.0f) * amplitude;
}

SimOutputs SimPlant::step(const SimInputs& in, uint32_t dtMs) {
  SimOutputs o;
  const float r = loadOhm(in.loadLevel);
  const float ocv = socToOcv(soc_);

  // Adaptor, measured before relay CH1.
  if (in.utilityOn) {
    const float iu = in.relayUtility ? kAdaptorOpenV / (r + kAdaptorR) : 0.0f;
    o.utility.v = kAdaptorOpenV - iu * kAdaptorR;
    o.utility.i = iu;
  }

  // Charger current (float charger, tapering near full).
  float ic = 0.0f;
  if (in.utilityOn) {
    ic = kBulkA;
    if (soc_ > kTaperStartSoc) {
      const float f = (100.0f - soc_) / (100.0f - kTaperStartSoc);
      ic = kTaperEndA + (kBulkA - kTaperEndA) * num::clamp(f, 0.0f, 1.0f);
    }
  }
  float iLoad = 0.0f;
  if (in.relayBattery) iLoad = ocv / (r + kBatteryR);
  const float ib = ic - iLoad;
  float vb = ocv + ib * kBatteryR;
  if (in.utilityOn) {
    const float vCharge = ocv + 0.9f;
    vb = vCharge < kFloatV ? vCharge : kFloatV;
    if (in.relayBattery) vb -= iLoad * kBatteryR;
  }
  o.battery.v = vb;
  o.battery.i = ib;

  soc_ += ib * ((float)dtMs / 3600000.0f) / cfg::kCapacityAh * 100.0f;
  soc_ = num::clamp(soc_, 0.0f, 100.0f);

  o.utility.v = num::clamp(o.utility.v + noise(0.005f), 0.0f, 26.0f);
  o.utility.i += noise(0.002f);
  o.battery.v = num::clamp(o.battery.v + noise(0.005f), 0.0f, 20.0f);
  o.battery.i += noise(0.002f);
  o.utility.p = o.utility.v * o.utility.i;
  o.battery.p = o.battery.v * o.battery.i;
  return o;
}

bool simUtilityPattern(uint32_t nowMs, uint32_t onS, uint32_t offS) {
  const uint32_t period = (onS + offS) * 1000u;
  if (period == 0) return true;
  return (nowMs % period) < onS * 1000u;
}

uint8_t simLoadPattern(uint32_t nowMs, uint32_t periodS) {
  if (periodS == 0) return 1;
  return ((nowMs / (periodS * 1000u)) % 2) ? 2 : 1;
}
