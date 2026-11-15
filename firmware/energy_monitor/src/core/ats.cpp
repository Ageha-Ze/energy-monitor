#include "ats.h"

AtsEvents AtsController::begin(float utilityV, bool sensorOk, uint32_t nowMs) {
  AtsEvents ev;
  timing_ = false;
  failing_ = !sensorOk;
  failSince_ = nowMs;
  restored_ = false;
  upHoldMs_ = cfg_.upMs;
  if (sensorOk && utilityV < cfg_.downV) {
    utilityDown_ = true;
    downReason_ = DownReason::Boot;
    source_ = Source::Battery;
    state_ = State::OnBattery;
    ev.add(AtsEvent::UtilityDown);
  } else {
    utilityDown_ = false;
    downReason_ = DownReason::None;
    source_ = Source::Utility;
    state_ = State::OnUtility;
  }
  deadStart_ = nowMs;
  return ev;
}

void AtsController::declareDown(DownReason why, uint32_t nowMs, AtsEvents* ev) {
  // Down again shortly after a transfer back: wait longer next time.
  if (restored_ && (uint32_t)(nowMs - restoredAt_) < cfg_.relapseWindowMs) {
    const uint32_t doubled = upHoldMs_ * 2u;
    upHoldMs_ = (doubled > cfg_.upMaxMs || doubled < upHoldMs_) ? cfg_.upMaxMs : doubled;
  }
  restored_ = false;
  utilityDown_ = true;
  downReason_ = why;
  timing_ = false;
  ev->add(AtsEvent::UtilityDown);
  startTransfer(Source::Battery, nowMs);
}

AtsEvents AtsController::onSample(float utilityV, bool sensorOk, uint32_t nowMs) {
  AtsEvents ev;
  if (state_ == State::Off) return ev;

  // Utility stable long enough after a transfer back: forget the backoff.
  if (!utilityDown_ && restored_ && (uint32_t)(nowMs - restoredAt_) >= cfg_.backoffResetMs) {
    restored_ = false;
    upHoldMs_ = cfg_.upMs;
  }

  if (!sensorOk) {
    timing_ = false;
    if (!failing_) {
      failing_ = true;
      failSince_ = nowMs;
    }
    if (!utilityDown_ && (uint32_t)(nowMs - failSince_) > cfg_.sensorFailMs) {
      declareDown(DownReason::SensorFailure, nowMs, &ev);
    }
    return ev;
  }
  failing_ = false;

  // Condition that would change the current decision.
  const bool towardChange = utilityDown_ ? (utilityV > cfg_.upV) : (utilityV < cfg_.downV);
  if (!towardChange) {
    timing_ = false;
    return ev;
  }
  if (!timing_) {
    timing_ = true;
    since_ = nowMs;
  }
  const uint32_t hold = utilityDown_ ? upHoldMs_ : cfg_.downMs;
  if ((uint32_t)(nowMs - since_) < hold) return ev;

  timing_ = false;
  if (utilityDown_) {
    utilityDown_ = false;
    downReason_ = DownReason::None;
    restored_ = true;
    restoredAt_ = nowMs;
    ev.add(AtsEvent::UtilityRestored);
    startTransfer(Source::Utility, nowMs);
  } else {
    declareDown(DownReason::Voltage, nowMs, &ev);
  }
  return ev;
}

void AtsController::startTransfer(Source target, uint32_t nowMs) {
  switch (state_) {
    case State::OnUtility:
      if (target == Source::Utility) return;
      state_ = State::ToBattery;
      deadStart_ = nowMs;  // both relays open from now
      break;
    case State::OnBattery:
      if (target == Source::Battery) return;
      state_ = State::ToUtility;
      deadStart_ = nowMs;
      break;
    case State::ToBattery:
    case State::ToUtility:
      // Relays already open: keep the dead-time start, only change the target.
      state_ = (target == Source::Battery) ? State::ToBattery : State::ToUtility;
      break;
    case State::Off:
      break;
  }
}

AtsEvents AtsController::tick(uint32_t nowMs) {
  AtsEvents ev;
  if (!transferring()) return ev;
  if ((uint32_t)(nowMs - deadStart_) < cfg_.deadTimeMs) return ev;
  const Source target = (state_ == State::ToBattery) ? Source::Battery : Source::Utility;
  state_ = (target == Source::Battery) ? State::OnBattery : State::OnUtility;
  if (target != source_) {
    source_ = target;
    ev.add(AtsEvent::Transfer);
  }
  return ev;
}
