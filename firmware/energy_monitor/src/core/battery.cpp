#include "battery.h"

#include "num.h"

namespace {

struct OcvPoint {
  float v;
  float soc;
};

// Shared VRLA 12 V resting voltage table (25 C), identical to the simulator and
// docs/assumptions.md (Fase 4, QA S-05). Generic literature values: calibrate on
// the real battery.
const OcvPoint kOcv[] = {
    {11.31f, 0.0f},  {11.51f, 10.0f}, {11.66f, 20.0f}, {11.81f, 30.0f},
    {11.96f, 40.0f}, {12.10f, 50.0f}, {12.24f, 60.0f}, {12.37f, 70.0f},
    {12.50f, 80.0f}, {12.62f, 90.0f}, {12.73f, 100.0f},
};
constexpr int kOcvLen = sizeof(kOcv) / sizeof(kOcv[0]);

}  // namespace

float ocvToSoc(float v) {
  if (!num::isFinite(v) || v <= kOcv[0].v) return 0.0f;
  if (v >= kOcv[kOcvLen - 1].v) return 100.0f;
  for (int k = 1; k < kOcvLen; ++k) {
    if (v <= kOcv[k].v) {
      const OcvPoint& a = kOcv[k - 1];
      const OcvPoint& b = kOcv[k];
      return a.soc + (v - a.v) * (b.soc - a.soc) / (b.v - a.v);
    }
  }
  return 100.0f;
}

float socToOcv(float soc) {
  if (!num::isFinite(soc) || soc <= 0.0f) return kOcv[0].v;
  if (soc >= 100.0f) return kOcv[kOcvLen - 1].v;
  for (int k = 1; k < kOcvLen; ++k) {
    if (soc <= kOcv[k].soc) {
      const OcvPoint& a = kOcv[k - 1];
      const OcvPoint& b = kOcv[k];
      return a.v + (soc - a.soc) * (b.v - a.v) / (b.soc - a.soc);
    }
  }
  return kOcv[kOcvLen - 1].v;
}

float energyWhRemaining(float socPct) {
  const float usablePct = num::clamp(socPct, 0.0f, 100.0f) - (100.0f - cfg::kDoDPct);
  if (usablePct <= 0.0f) return 0.0f;
  return usablePct / 100.0f * cfg::kCapacityAh * cfg::kNominalV;
}

bool runtimeMinutes(float energyWh, float loadW, float* outMin) {
  if (!num::isFinite(loadW) || loadW < cfg::kRuntimeMinLoadW) return false;
  float m = energyWh / loadW * 60.0f;
  *outMin = num::clamp(m, 0.0f, cfg::kRuntimeMaxMin);
  return true;
}

float loadPower(Source s, const Reading& utility, const Reading& battery) {
  const float p = (s == Source::Utility) ? utility.p : -battery.p;
  return (num::isFinite(p) && p > 0.0f) ? p : 0.0f;
}

uint8_t loadLevel(float loadW) { return loadW >= cfg::kLoadLevel2W ? 2 : 1; }

void SocEstimator::begin(float socPct) {
  soc_ = num::clamp(socPct, 0.0f, 100.0f);
  hasLast_ = false;
  fullTiming_ = restTiming_ = fullLatched_ = false;
}

void SocEstimator::update(float v, float i, bool chargerPresent, uint32_t nowMs) {
  if (!num::isFinite(v) || !num::isFinite(i)) return;
  uint32_t dtMs = hasLast_ ? (uint32_t)(nowMs - lastMs_) : 0;
  if (dtMs > cfg::kMaxCoulombDtMs) dtMs = cfg::kMaxCoulombDtMs;
  hasLast_ = true;
  lastMs_ = nowMs;

  // Coulomb counting: + charging, - discharging.
  const float dtH = (float)dtMs / 3600000.0f;
  soc_ += i * dtH / cfg::kCapacityAh * 100.0f;

  // Full detection: float voltage reached and charge current tapered.
  const bool fullCond = chargerPresent && v >= cfg::kFullV && i < cfg::kFullMaxChargeA &&
                        i > -cfg::kRestMaxAbsA;
  if (fullCond) {
    if (!fullTiming_) {
      fullTiming_ = true;
      fullSince_ = nowMs;
    }
    if ((uint32_t)(nowMs - fullSince_) >= cfg::kFullHoldMs) {
      fullLatched_ = true;
      soc_ = 100.0f;
    }
  } else {
    fullTiming_ = false;
    fullLatched_ = false;
  }

  // Rest correction: no charger and almost no current for a while, pull toward OCV.
  const bool restCond = !chargerPresent && num::absf(i) < cfg::kRestMaxAbsA;
  if (restCond) {
    if (!restTiming_) {
      restTiming_ = true;
      restSince_ = nowMs;
    }
    if ((uint32_t)(nowMs - restSince_) >= cfg::kRestHoldMs) {
      float k = ((float)dtMs / 1000.0f) / cfg::kRestPullTauS;
      if (k > 1.0f) k = 1.0f;
      soc_ += (ocvToSoc(v) - soc_) * k;
    }
  } else {
    restTiming_ = false;
  }

  soc_ = num::clamp(soc_, 0.0f, 100.0f);
}
