// Minimal JSON writer into a fixed buffer. Fixed-decimal numbers without printf,
// so output is deterministic and testable freestanding.
#pragma once

#include <stddef.h>
#include <stdint.h>

// Writes v with at most `decimals` decimals (trailing zeros trimmed), rounding half
// away from zero. NaN/inf become 0, never "-0". Returns chars written (no NUL), 0 on overflow.
size_t formatFixed(double v, int decimals, char* out, size_t cap);

class JsonWriter {
 public:
  JsonWriter(char* buf, size_t cap);

  void beginObject(const char* key = nullptr);
  void endObject();
  void str(const char* key, const char* value);  // value must be ASCII without control chars
  void num(const char* key, double value, int decimals);
  void u32(const char* key, uint32_t value);
  void i32(const char* key, int32_t value);
  void boolean(const char* key, bool value);
  void null(const char* key);

  bool ok() const { return ok_ && depth_ == 0; }
  size_t length() const { return len_; }

 private:
  void raw(const char* s);
  void rawChar(char c);
  void prefix(const char* key);
  void quoted(const char* s);

  char* buf_;
  size_t cap_;
  size_t len_ = 0;
  bool ok_ = true;
  int depth_ = 0;
  bool first_[6] = {true, true, true, true, true, true};
};
