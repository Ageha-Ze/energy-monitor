#include "sensors.h"

#include <Arduino.h>
#include <Wire.h>

#include "board.h"

#if SIMULATE_SENSORS

#include "../core/sim_plant.h"

namespace {

SimPlant plant;
uint32_t lastMs = 0;
bool manual = false;  // auto pattern until the first button press

struct Button {
  explicit Button(uint8_t p) : pin(p) {}
  uint8_t pin;
  bool lastRaw = true;
  bool stable = true;
  uint32_t changedMs = 0;
  // Returns true once per press (active LOW, 30 ms debounce).
  bool pressed(uint32_t nowMs) {
    const bool raw = digitalRead(pin) == HIGH;
    if (raw != lastRaw) {
      lastRaw = raw;
      changedMs = nowMs;
    }
    if ((uint32_t)(nowMs - changedMs) >= 30 && raw != stable) {
      stable = raw;
      return !stable;
    }
    return false;
  }
};

Button btnUtility(board::kPinSimButtonUtility);
Button btnLoad(board::kPinSimButtonLoad);

}  // namespace

void Sensors::begin() {
  pinMode(board::kPinSimButtonUtility, INPUT_PULLUP);
  pinMode(board::kPinSimButtonLoad, INPUT_PULLUP);
  plant.begin(board::kSimStartSocPct, esp_random());
  lastMs = millis();
  Serial.println(F("[sim] SIMULATE_SENSORS aktif: INA219 tidak dibaca, nilai dari model."));
}

bool Sensors::simulated() const { return true; }

Sample Sensors::read(uint32_t nowMs, bool relayUtility, bool relayBattery) {
  if (btnUtility.pressed(nowMs)) {
    if (!manual) simUtilityOn_ = simUtilityPattern(nowMs, board::kSimUtilityOnS,
                                                   board::kSimUtilityOffS);
    manual = true;
    simUtilityOn_ = !simUtilityOn_;
    Serial.printf("[sim] tombol: PLN %s\n", simUtilityOn_ ? "nyala" : "mati");
  }
  if (btnLoad.pressed(nowMs)) {
    manual = true;
    simLoadLevel_ = simLoadLevel_ == 1 ? 2 : 1;
    Serial.printf("[sim] tombol: beban tingkat %u\n", simLoadLevel_);
  }
  if (!manual) {
    simUtilityOn_ = simUtilityPattern(nowMs, board::kSimUtilityOnS, board::kSimUtilityOffS);
    simLoadLevel_ = simLoadPattern(nowMs, board::kSimLoadPeriodS);
  }

  SimInputs in;
  in.utilityOn = simUtilityOn_;
  in.loadLevel = simLoadLevel_;
  in.relayUtility = relayUtility;
  in.relayBattery = relayBattery;
  const SimOutputs o = plant.step(in, nowMs - lastMs);
  lastMs = nowMs;

  Sample s;
  s.utility = o.utility;
  s.battery = o.battery;
  return s;
}

#else  // real INA219

#include <Adafruit_INA219.h>

namespace {

Adafruit_INA219 inaUtility(board::kAddrInaUtility);
Adafruit_INA219 inaBattery(board::kAddrInaBattery);
bool utilityReady = false;
bool batteryReady = false;

bool probe(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

// 32 V bus range, PGA /8 (+-320 mV): with the 0.1 ohm shunt the current register
// covers about +-3.2 A at 0.1 mA per bit (see README, Batas INA219).
bool init(Adafruit_INA219& ina, uint8_t addr) {
  if (!probe(addr)) return false;
  if (!ina.begin(&Wire)) return false;
  ina.setCalibration_32V_2A();
  return true;
}

// Returns false when the sensor does not answer. The caller decides the voltage:
// utility = bus + shunt (VIN+, adaptor side); battery = bus only (VIN-, battery
// terminal, QA S-01).
bool readOne(Adafruit_INA219& ina, uint8_t addr, bool& ready, bool addShunt, float sign,
             float offset, float gain, Reading* r) {
  if (!probe(addr)) {
    ready = false;
    return false;
  }
  if (!ready) {
    ready = init(ina, addr);
    if (!ready) return false;
  }
  const float busV = ina.getBusVoltage_V();
  const float mA = ina.getCurrent_mA();
  r->v = addShunt ? busV + ina.getShuntVoltage_mV() / 1000.0f : busV;
  r->i = (sign * mA / 1000.0f) * gain + offset;
  r->p = r->v * r->i;
  return true;
}

// Frees a slave that holds SDA low (for example reset in the middle of a byte):
// up to 9 SCL clocks until SDA is released, then a STOP, then restart Wire.
// Open-drain style: a line is driven LOW or released (INPUT_PULLUP), never HIGH.
void recoverBus() {
  Wire.end();
  pinMode(board::kPinSda, INPUT_PULLUP);
  pinMode(board::kPinScl, INPUT_PULLUP);
  delayMicroseconds(5);
  for (int k = 0; k < 9 && digitalRead(board::kPinSda) == LOW; ++k) {
    pinMode(board::kPinScl, OUTPUT);
    digitalWrite(board::kPinScl, LOW);
    delayMicroseconds(5);
    pinMode(board::kPinScl, INPUT_PULLUP);
    delayMicroseconds(5);
  }
  // STOP: SDA low -> high while SCL is high.
  pinMode(board::kPinSda, OUTPUT);
  digitalWrite(board::kPinSda, LOW);
  delayMicroseconds(5);
  pinMode(board::kPinScl, INPUT_PULLUP);
  delayMicroseconds(5);
  pinMode(board::kPinSda, INPUT_PULLUP);
  delayMicroseconds(5);
  Wire.begin(board::kPinSda, board::kPinScl);
  Wire.setClock(board::kI2cHz);
}

}  // namespace

void Sensors::begin() {
  utilityReady = init(inaUtility, board::kAddrInaUtility);
  batteryReady = init(inaBattery, board::kAddrInaBattery);
  Serial.printf("[ina219] utility 0x%02X %s, baterai 0x%02X %s\n", board::kAddrInaUtility,
                utilityReady ? "OK" : "TIDAK DITEMUKAN", board::kAddrInaBattery,
                batteryReady ? "OK" : "TIDAK DITEMUKAN");
}

bool Sensors::simulated() const { return false; }

Sample Sensors::read(uint32_t nowMs, bool, bool) {
  Sample s;
  s.utilityOk = readOne(inaUtility, board::kAddrInaUtility, utilityReady, true,
                        board::kUtilityCurrentSign, board::kUtilityCurrentOffsetA,
                        board::kUtilityCurrentGain, &s.utility);
  s.batteryOk = readOne(inaBattery, board::kAddrInaBattery, batteryReady, false,
                        board::kBatteryCurrentSign, board::kBatteryCurrentOffsetA,
                        board::kBatteryCurrentGain, &s.battery);
  if (health_.onRound(s.utilityOk, s.batteryOk, nowMs)) {
    Serial.printf("[i2c] kedua INA219 gagal, pemulihan bus ke-%lu\n",
                  (unsigned long)health_.stats().recoveries);
    recoverBus();
    utilityReady = batteryReady = false;  // re-init calibration on next read
    busRecovered_ = true;
  }
  return s;
}

#endif
