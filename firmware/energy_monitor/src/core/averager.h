// Averages 100 ms samples over the telemetry window. Pure logic.
#pragma once

#include <stdint.h>

#include "types.h"

class Averager {
 public:
  void add(const Reading& utility, const Reading& battery) {
    uv_ += utility.v;
    ui_ += utility.i;
    bv_ += battery.v;
    bi_ += battery.i;
    ++n_;
  }
  uint32_t count() const { return n_; }
  // p is computed as v * i of the averaged values (contract: p = v * i).
  void result(Reading* utility, Reading* battery) const {
    const float n = n_ ? (float)n_ : 1.0f;
    utility->v = uv_ / n;
    utility->i = ui_ / n;
    utility->p = utility->v * utility->i;
    battery->v = bv_ / n;
    battery->i = bi_ / n;
    battery->p = battery->v * battery->i;
  }
  void reset() { *this = Averager(); }

 private:
  float uv_ = 0, ui_ = 0, bv_ = 0, bi_ = 0;
  uint32_t n_ = 0;
};
