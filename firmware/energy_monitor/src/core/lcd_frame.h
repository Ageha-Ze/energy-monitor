// 20x4 text frame with per-row dirty tracking. The renderer sets wanted rows;
// the LCD driver writes at most one changed row per loop iteration, and only the
// changed span of that row, so a redraw never blocks the ATS loop for long
// (QA S-04). Pure logic.
#pragma once

#include <stdint.h>

class LcdFrame {
 public:
  static constexpr uint8_t kRows = 4;
  static constexpr uint8_t kCols = 20;

  LcdFrame() { invalidate(); }

  // Stores text padded or cut to 20 columns.
  void set(uint8_t row, const char* text) {
    if (row >= kRows) return;
    uint8_t k = 0;
    for (; k < kCols && text && text[k]; ++k) want_[row][k] = text[k];
    for (; k < kCols; ++k) want_[row][k] = ' ';
    want_[row][kCols] = '\0';
  }

  // Next row whose wanted text differs from what is on the glass, scanning
  // round robin from the row after the last one written. -1 when nothing changed.
  int nextDirty() const {
    for (uint8_t n = 1; n <= kRows; ++n) {
      const uint8_t r = (uint8_t)((last_ + n) % kRows);
      if (!same(r)) return r;
    }
    return -1;
  }
  const char* wanted(uint8_t row) const { return want_[row % kRows]; }
  // First and last differing column of a row (inclusive). False when equal.
  bool dirtySpan(uint8_t row, uint8_t* from, uint8_t* to) const {
    if (row >= kRows) return false;
    int a = -1, b = -1;
    for (uint8_t k = 0; k < kCols; ++k) {
      if (want_[row][k] != shown_[row][k]) {
        if (a < 0) a = k;
        b = k;
      }
    }
    if (a < 0) return false;
    *from = (uint8_t)a;
    *to = (uint8_t)b;
    return true;
  }
  void markShown(uint8_t row) {
    if (row >= kRows) return;
    for (uint8_t k = 0; k <= kCols; ++k) shown_[row][k] = want_[row][k];
    last_ = row;
  }
  // Forget what is on the glass (after LCD init or bus recovery).
  void invalidate() {
    for (uint8_t r = 0; r < kRows; ++r) {
      for (uint8_t k = 0; k <= kCols; ++k) shown_[r][k] = '\x01';
      if (want_[r][0] == '\0') set(r, "");
    }
  }

 private:
  bool same(uint8_t r) const {
    for (uint8_t k = 0; k < kCols; ++k) {
      if (want_[r][k] != shown_[r][k]) return false;
    }
    return true;
  }
  char want_[kRows][kCols + 1] = {};
  char shown_[kRows][kCols + 1] = {};
  uint8_t last_ = kRows - 1;
};
