#include "display.h"

#include <Arduino.h>
#include <LiquidCrystal_I2C.h>
#include <Wire.h>

#include "board.h"

namespace {

LiquidCrystal_I2C* lcd = nullptr;

bool probe(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

}  // namespace

bool Display::begin() {
  if (probe(board::kAddrLcdPrimary)) addr_ = board::kAddrLcdPrimary;
  else if (probe(board::kAddrLcdFallback)) addr_ = board::kAddrLcdFallback;
  else addr_ = 0;
  if (!addr_) {
    Serial.println(F("[lcd] tidak ditemukan di 0x27 maupun 0x3F, tampilan nonaktif"));
    return false;
  }
  lcd = new LiquidCrystal_I2C(addr_, 20, 4);
  lcd->init();
  lcd->backlight();
  Serial.printf("[lcd] 20x4 di 0x%02X\n", addr_);
  // Splash written in full once at boot, before the ATS loop starts.
  frame_.set(0, "Energy Monitor");
  frame_.set(1, "fw " FW_VERSION);
  frame_.invalidate();
  while (frame_.nextDirty() >= 0) service();
  return true;
}

void Display::service() {
  if (!lcd) return;
  const int next = frame_.nextDirty();
  if (next < 0) return;
  const uint8_t row = (uint8_t)next;
  uint8_t from = 0, to = 0;
  frame_.dirtySpan(row, &from, &to);
  const uint32_t t0 = micros();
  lcd->setCursor(from, row);
  const char* text = frame_.wanted(row);
  for (uint8_t k = from; k <= to; ++k) lcd->write((uint8_t)text[k]);
  frame_.markShown(row);
  const uint32_t us = micros() - t0;
  if (us > maxRowUs_) maxRowUs_ = us;
}

void Display::render(const DisplayModel& m) {
  if (!lcd) return;
  char b[32];
  const char* src = m.transferring ? "PINDAH" : (m.source == Source::Battery ? "BATT" : "PLN");
  snprintf(b, sizeof b, "%-6s PLN:%-4s %s%s", src, m.alarms.utilityDown ? "MATI" : "OK",
           m.simulated ? "S" : " ", m.online ? "*" : "!");
  frame_.set(0, b);
  snprintf(b, sizeof b, "U %5.2fV %6.3fA", m.utilityV, m.utilityI);
  frame_.set(1, b);
  snprintf(b, sizeof b, "B %5.2fV %+6.3fA", m.batteryV, m.batteryI);
  frame_.set(2, b);
  const char* alarm = m.alarms.batteryCritical ? "KRIT" : (m.alarms.batteryLow ? "LOW" : "");
  if (m.runtimeValid && m.runtimeMin < 999.5f) {
    snprintf(b, sizeof b, "%3.0f%% %4.1fW %3.0fm %s", m.socPct, m.loadP, m.runtimeMin, alarm);
  } else if (m.runtimeValid) {  // hours (jam) for long estimates
    snprintf(b, sizeof b, "%3.0f%% %4.1fW %3.0fj %s", m.socPct, m.loadP, m.runtimeMin / 60.0f,
             alarm);
  } else {
    snprintf(b, sizeof b, "%3.0f%% %4.1fW --m %s", m.socPct, m.loadP, alarm);
  }
  frame_.set(3, b);
}
