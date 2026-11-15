#include "outputs.h"

#include <Arduino.h>

#include "board.h"

namespace {
uint8_t level(bool on) {
  return (on != board::kRelayActiveLow) ? HIGH : LOW;
}
}  // namespace

void Relays::begin() {
  // Set the latch to "off" first so the pin never drives "on" when it becomes an output.
  digitalWrite(board::kPinRelayUtility, level(false));
  digitalWrite(board::kPinRelayBattery, level(false));
  pinMode(board::kPinRelayUtility, OUTPUT);
  pinMode(board::kPinRelayBattery, OUTPUT);
  digitalWrite(board::kPinRelayUtility, level(false));
  digitalWrite(board::kPinRelayBattery, level(false));
  utility_ = battery_ = false;
}

void Relays::write(uint8_t pin, bool on) { digitalWrite(pin, level(on)); }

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
