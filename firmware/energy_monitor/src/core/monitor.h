// Glue of the pure logic: ATS, SOC, averaging, alarms, event and telemetry records.
// The firmware feeds samples and drains the produced records. Pure logic.
#pragma once

#include <stdint.h>

#include "alarms.h"
#include "ats.h"
#include "averager.h"
#include "battery.h"
#include "ring_buffer.h"
#include "types.h"

struct Sample {
  Reading utility;
  Reading battery;
  bool utilityOk = true;   // false: reading invalid, ignored everywhere
  bool batteryOk = true;
};

// Telemetry windows whose channel had no valid sample (value repeated). Not in
// the payload (contract v1 has no field for it), only for the serial log.
struct SensorWindowStats {
  uint32_t utilityStaleWindows = 0;
  uint32_t batteryStaleWindows = 0;
};

class Monitor {
 public:
  explicit Monitor(const AtsConfig& ats = AtsConfig()) : ats_(ats) {}

  void begin(const Sample& first, uint32_t nowMs);
  // Call every loop iteration (dead-time timing).
  void tick(uint32_t nowMs);
  // Call every sample period. Emits a telemetry record every telemetry period.
  void onSample(const Sample& s, uint32_t nowMs, uint32_t uptimeS, int8_t rssi);

  // Boot event always has event seq 0; other events start at 1.
  EventRecord makeBootEvent(const char* detail, uint32_t nowMs) const;

  bool popEvent(EventRecord* out);
  bool popTelemetry(TelemetryRecord* out);

  bool relayUtility() const { return ats_.relayUtility(); }
  bool relayBattery() const { return ats_.relayBattery(); }
  const AtsController& ats() const { return ats_; }
  // Battery alarms from the last telemetry window, utility_down live from the ATS.
  Alarms alarms() const {
    Alarms a = alarms_.state();
    a.utilityDown = ats_.utilityDown();
    return a;
  }
  const Snapshot& snapshot() const { return snap_; }
  float socPct() const { return soc_.socPct(); }
  uint32_t utilityDownForMs(uint32_t nowMs) const {
    return ats_.utilityDown() ? (uint32_t)(nowMs - downSinceMs_) : 0;
  }
  uint32_t eventsDropped() const { return events_.dropped(); }
  const SensorWindowStats& windowStats() const { return windowStats_; }

 private:
  void handleAts(const AtsEvents& ev, uint32_t nowMs);
  void emit(EventType type, const char* detail, uint32_t nowMs);
  void updateSnapshot();
  void emitTelemetry(uint32_t nowMs, uint32_t uptimeS, int8_t rssi);

  AtsController ats_;
  SocEstimator soc_;
  AlarmEvaluator alarms_;
  Averager avg_;
  Reading lastUtility_;  // last valid readings (failed samples never overwrite)
  Reading lastBattery_;
  SensorWindowStats windowStats_;
  Snapshot snap_;
  uint32_t windowStartMs_ = 0;
  uint32_t downSinceMs_ = 0;
  uint32_t eventSeq_ = 1;
  uint32_t telemetrySeq_ = 0;
  RingBuffer<EventRecord, 8> events_;
  RingBuffer<TelemetryRecord, 2> telemetry_;
};
