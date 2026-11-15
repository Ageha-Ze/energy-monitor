// Tiny test harness. Works hosted (g++/clang, stdio) and freestanding wasm32
// (output through an imported host function, run by run-tests.mjs).
#pragma once

#include <stddef.h>
#include <stdint.h>

#include "core/json_writer.h"

#if defined(__wasm__)
extern "C" __attribute__((import_module("env"), import_name("write"))) void host_write(
    const char* s, int len);
#else
#include <stdio.h>
inline void host_write(const char* s, int len) { fwrite(s, 1, (size_t)len, stdout); }
#endif

namespace t {

inline int& failures() {
  static int f = 0;
  return f;
}
inline int& checks() {
  static int c = 0;
  return c;
}

inline void out(const char* s) {
  int n = 0;
  while (s[n]) ++n;
  host_write(s, n);
}
inline void outNum(double v, int dec = 4) {
  char b[32];
  formatFixed(v, dec, b, sizeof b);
  out(b);
}
inline void outInt(long v) { outNum((double)v, 0); }

inline void fail(const char* file, int line, const char* expr) {
  ++failures();
  out("FAIL ");
  out(file);
  out(":");
  outInt(line);
  out(" ");
  out(expr);
  out("\n");
}

inline bool streq(const char* a, const char* b) {
  while (*a && *a == *b) ++a, ++b;
  return *a == *b;
}

}  // namespace t

#define CHECK(cond)                                   \
  do {                                                \
    ++t::checks();                                    \
    if (!(cond)) t::fail(__FILE__, __LINE__, #cond);  \
  } while (0)

#define CHECK_NEAR(a, b, eps)                                                 \
  do {                                                                        \
    ++t::checks();                                                            \
    double _d = (double)(a) - (double)(b);                                    \
    if (_d < 0) _d = -_d;                                                     \
    if (!(_d <= (eps))) {                                                     \
      t::fail(__FILE__, __LINE__, #a " ~= " #b);                              \
      t::out("    got ");                                                     \
      t::outNum((double)(a));                                                 \
      t::out(" expected ");                                                   \
      t::outNum((double)(b));                                                 \
      t::out("\n");                                                           \
    }                                                                         \
  } while (0)

#define CHECK_STR(a, b)                                  \
  do {                                                   \
    ++t::checks();                                       \
    if (!t::streq((a), (b))) {                           \
      t::fail(__FILE__, __LINE__, #a " == " #b);         \
      t::out("    got: ");                               \
      t::out(a);                                         \
      t::out("\n");                                      \
    }                                                    \
  } while (0)

// Emits a payload line for schema validation: "@@DUMP <kind> <name> <json>".
inline void dumpPayload(const char* kind, const char* name, const char* json) {
  t::out("@@DUMP ");
  t::out(kind);
  t::out(" ");
  t::out(name);
  t::out(" ");
  t::out(json);
  t::out("\n");
}
