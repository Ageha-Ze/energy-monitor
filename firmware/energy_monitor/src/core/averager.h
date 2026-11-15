// Averages 100 ms samples over the telemetry window. Pure logic.
// Failed samples are not added (QA S-02). A channel without any valid sample in
// the window repeats its previous result (zero before the first valid sample).
#pragma once

#include <stdint.h>

#include "types.h"

class ChannelAverager {
 public:
  void add(const Reading& r) {
    v_ += r.v;
    i_ += r.i;
    ++n_;
  }
  uint32_t count() const { return n_; }
  // p is computed as v * i of the averaged values (contract: p = v * i).
  // Returns false when the window had no valid sample (previous value repeated).
  bool result(Reading* out) {
    if (n_) {
      last_.v = v_ / (float)n_;
      last_.i = i_ / (float)n_;
      last_.p = last_.v * last_.i;
    }
    *out = last_;
    return n_ != 0;
  }
  // Starts a new window, keeps the last result for repetition.
  void reset() {
    v_ = i_ = 0;
    n_ = 0;
  }

 private:
  float v_ = 0, i_ = 0;
  uint32_t n_ = 0;
  Reading last_;
};

struct WindowResult {
  bool utilityFresh = false;  // false: every utility sample failed, value repeated
  bool batteryFresh = false;
};

class Averager {
 public:
  void add(const Reading& utility, bool utilityOk, const Reading& battery, bool batteryOk) {
    if (utilityOk) u_.add(utility);
    if (batteryOk) b_.add(battery);
  }
  uint32_t utilityCount() const { return u_.count(); }
  uint32_t batteryCount() const { return b_.count(); }
  // Closes the window: writes averages and starts the next window.
  WindowResult finish(Reading* utility, Reading* battery) {
    WindowResult w;
    w.utilityFresh = u_.result(utility);
    w.batteryFresh = b_.result(battery);
    u_.reset();
    b_.reset();
    return w;
  }

 private:
  ChannelAverager u_, b_;
};
