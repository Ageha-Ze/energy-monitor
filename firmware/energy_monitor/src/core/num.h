// Tiny numeric helpers without libc (pure code also builds freestanding for tests).
#pragma once

namespace num {

inline bool isFinite(float x) { return x == x && x < 3.0e38f && x > -3.0e38f; }
inline bool isFinite(double x) { return x == x && x < 1.0e300 && x > -1.0e300; }
inline float absf(float x) { return x < 0 ? -x : x; }
inline float clamp(float x, float lo, float hi) {
  if (!isFinite(x)) return lo < 0 && hi > 0 ? 0.0f : lo;
  return x < lo ? lo : (x > hi ? hi : x);
}

}  // namespace num
