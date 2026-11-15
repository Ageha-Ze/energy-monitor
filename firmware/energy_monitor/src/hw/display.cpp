#include "display.h"

#include <Arduino.h>
#include <LiquidCrystal_I2C.h>
#include <Wire.h>

#include "board.h"

namespace {

LiquidCrystal_I2C* lcd = nullptr;
char shown[4][21];  // last text per row, only changed rows are rewritten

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
  memset(shown, 0, sizeof shown);
  Serial.printf("[lcd] 20x4 di 0x%02X\n", addr_);
  line(0, "Energy Monitor");
  line(1, "fw " FW_VERSION);
  return true;
}

void Display::line(uint8_t row, const char* text) {
  if (!lcd || row > 3) return;
  char padded[21];
  snprintf(padded, sizeof padded, "%-20.20s", text);
  if (strcmp(padded, shown[row]) == 0) return;
  memcpy(shown[row], padded, sizeof padded);
  lcd->setCursor(0, row);
  lcd->print(padded);
}

void Display::render(const DisplayModel& m) {
  if (!lcd) return;
  char b[32];
  const char* src = m.transferring ? "PINDAH" : (m.source == Source::Battery ? "BATT" : "PLN");
  snprintf(b, sizeof b, "%-6s PLN:%-4s %s%s", src, m.alarms.utilityDown ? "MATI" : "OK",
           m.simulated ? "S" : " ", m.online ? "*" : "!");
  line(0, b);
  snprintf(b, sizeof b, "U %5.2fV %6.3fA", m.utilityV, m.utilityI);
  line(1, b);
  snprintf(b, sizeof b, "B %5.2fV %+6.3fA", m.batteryV, m.batteryI);
  line(2, b);
  const char* alarm = m.alarms.batteryCritical ? "KRIT" : (m.alarms.batteryLow ? "LOW" : "");
  if (m.runtimeValid && m.runtimeMin < 999.5f) {
    snprintf(b, sizeof b, "%3.0f%% %4.1fW %3.0fm %s", m.socPct, m.loadP, m.runtimeMin, alarm);
  } else if (m.runtimeValid) {  // hours (jam) for long estimates
    snprintf(b, sizeof b, "%3.0f%% %4.1fW %3.0fj %s", m.socPct, m.loadP, m.runtimeMin / 60.0f,
             alarm);
  } else {
    snprintf(b, sizeof b, "%3.0f%% %4.1fW --m %s", m.socPct, m.loadP, alarm);
  }
  line(3, b);
}
