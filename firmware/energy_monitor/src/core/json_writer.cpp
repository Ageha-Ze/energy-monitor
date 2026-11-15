#include "json_writer.h"

#include "num.h"

size_t formatFixed(double v, int decimals, char* out, size_t cap) {
  if (decimals < 0) decimals = 0;
  if (decimals > 6) decimals = 6;
  if (!num::isFinite(v)) v = 0;
  if (v > 1e9) v = 1e9;
  if (v < -1e9) v = -1e9;

  int64_t scale = 1;
  for (int k = 0; k < decimals; ++k) scale *= 10;
  const double scaled = v * (double)scale;
  int64_t r = (int64_t)(scaled + (scaled >= 0 ? 0.5 : -0.5));
  const bool neg = r < 0;
  uint64_t mag = neg ? (uint64_t)(-r) : (uint64_t)r;

  // Trim trailing zeros of the fraction.
  int frac = decimals;
  while (frac > 0 && mag % 10 == 0 && mag != 0) {
    mag /= 10;
    --frac;
  }
  if (mag == 0) frac = 0;

  char tmp[32];
  int n = 0;
  for (int k = 0; k < frac; ++k) {
    tmp[n++] = (char)('0' + mag % 10);
    mag /= 10;
  }
  if (frac > 0) tmp[n++] = '.';
  do {
    tmp[n++] = (char)('0' + mag % 10);
    mag /= 10;
  } while (mag > 0);
  if (neg) tmp[n++] = '-';

  if ((size_t)n + 1 > cap) return 0;
  for (int k = 0; k < n; ++k) out[k] = tmp[n - 1 - k];
  out[n] = '\0';
  return (size_t)n;
}

JsonWriter::JsonWriter(char* buf, size_t cap) : buf_(buf), cap_(cap) {
  if (cap_ == 0) ok_ = false;
  else buf_[0] = '\0';
}

void JsonWriter::rawChar(char c) {
  if (!ok_) return;
  if (len_ + 1 >= cap_) {
    ok_ = false;
    return;
  }
  buf_[len_++] = c;
  buf_[len_] = '\0';
}

void JsonWriter::raw(const char* s) {
  while (*s) rawChar(*s++);
}

void JsonWriter::quoted(const char* s) {
  rawChar('"');
  for (; *s; ++s) {
    const char c = *s;
    if (c == '"' || c == '\\') rawChar('\\');
    rawChar(c);
  }
  rawChar('"');
}

void JsonWriter::prefix(const char* key) {
  if (depth_ > 0) {
    if (!first_[depth_]) rawChar(',');
    first_[depth_] = false;
  }
  if (key) {
    quoted(key);
    rawChar(':');
  }
}

void JsonWriter::beginObject(const char* key) {
  prefix(key);
  rawChar('{');
  if (depth_ >= 5) {
    ok_ = false;
    return;
  }
  first_[++depth_] = true;
}

void JsonWriter::endObject() {
  rawChar('}');
  if (depth_ > 0) --depth_;
}

void JsonWriter::str(const char* key, const char* value) {
  prefix(key);
  quoted(value ? value : "");
}

void JsonWriter::num(const char* key, double value, int decimals) {
  prefix(key);
  char tmp[32];
  if (formatFixed(value, decimals, tmp, sizeof tmp) == 0) {
    ok_ = false;
    return;
  }
  raw(tmp);
}

void JsonWriter::u32(const char* key, uint32_t value) {
  prefix(key);
  char tmp[12];
  int n = 0;
  do {
    tmp[n++] = (char)('0' + value % 10);
    value /= 10;
  } while (value > 0);
  while (n > 0) rawChar(tmp[--n]);
}

void JsonWriter::i32(const char* key, int32_t value) {
  if (value < 0) {
    prefix(key);
    rawChar('-');
    // Write magnitude without a key and without a comma.
    uint32_t mag = (uint32_t)(-(int64_t)value);
    char tmp[12];
    int n = 0;
    do {
      tmp[n++] = (char)('0' + mag % 10);
      mag /= 10;
    } while (mag > 0);
    while (n > 0) rawChar(tmp[--n]);
  } else {
    u32(key, (uint32_t)value);
  }
}

void JsonWriter::boolean(const char* key, bool value) {
  prefix(key);
  raw(value ? "true" : "false");
}

void JsonWriter::null(const char* key) {
  prefix(key);
  raw("null");
}
