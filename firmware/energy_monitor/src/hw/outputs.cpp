#include "outputs.h"

#include <Arduino.h>
#include <driver/gpio.h>

#include "board.h"

namespace {
uint32_t level(bool on) { return (on != board::kRelayActiveLow) ? 1u : 0u; }

// QA S-03: the output latch is set to "off" BEFORE the pin becomes an output,
// using ESP-IDF directly. arduino-esp32 3.x ignores digitalWrite() on a pin that
// pinMode() has not claimed, so the Arduino order "digitalWrite then pinMode"
// can drive LOW (= ON for active-LOW modules) for a moment. Relay pins are then
// driven only through gpio_set_level(), never through digitalWrite().
void initOff(uint8_t pin) {
  const gpio_num_t g = (gpio_num_t)pin;
  gpio_set_level(g, level(false));  // GPIO_OUT register, effective once output
  gpio_config_t c = {};
  c.pin_bit_mask = 1ULL << pin;
  c.mode = GPIO_MODE_OUTPUT;
  c.pull_up_en = GPIO_PULLUP_DISABLE;
  c.pull_down_en = GPIO_PULLDOWN_DISABLE;
  c.intr_type = GPIO_INTR_DISABLE;
  gpio_config(&c);                  // GPIO matrix + direction, latch already "off"
  gpio_set_level(g, level(false));
}
}  // namespace

void Relays::begin() {
  // One pin after the other: the second is configured only when the first is off.
  initOff(board::kPinRelayUtility);
  initOff(board::kPinRelayBattery);
  utility_ = battery_ = false;
}

void Relays::write(uint8_t pin, bool on) { gpio_set_level((gpio_num_t)pin, level(on)); }

void Relays::apply(bool utility, bool battery) {
  if (utility && battery) utility = battery = false;  // never both closed
  if (!utility && utility_) {
    write(board::kPinRelayUtility, false);
    utility_ = false;
  }
  if (!battery && battery_) {
    write(board::kPinRelayBattery, false);
    battery_ = false;
  }
  if (utility && !utility_ && !battery_) {
    write(board::kPinRelayUtility, true);
    utility_ = true;
  }
  if (battery && !battery_ && !utility_) {
    write(board::kPinRelayBattery, true);
    battery_ = true;
  }
}

void Indicators::begin() {
  pinMode(board::kPinLedAlarm, OUTPUT);
  pinMode(board::kPinLedOnline, OUTPUT);
  pinMode(board::kPinBuzzer, OUTPUT);
  digitalWrite(board::kPinLedAlarm, LOW);
  digitalWrite(board::kPinLedOnline, LOW);
  digitalWrite(board::kPinBuzzer, LOW);
}

void Indicators::update(const IndicatorOut& out, bool online) {
  digitalWrite(board::kPinLedAlarm, out.alarmLed ? HIGH : LOW);
  digitalWrite(board::kPinLedOnline, online ? HIGH : LOW);
  if (out.buzzer == buzzer_) return;
  buzzer_ = out.buzzer;
  if (board::kBuzzerPassive) {
    if (buzzer_) tone(board::kPinBuzzer, board::kBuzzerToneHz);
    else noTone(board::kPinBuzzer);
  } else {
    digitalWrite(board::kPinBuzzer, buzzer_ ? HIGH : LOW);
  }
}
