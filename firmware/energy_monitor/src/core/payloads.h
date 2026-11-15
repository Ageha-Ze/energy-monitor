// Contract v1 payload serialization (schema/*.schema.json) and identity helpers.
// Values are clamped to schema ranges so a payload never fails validation because
// of a sensor glitch. Pure logic.
#pragma once

#include <stddef.h>
#include <stdint.h>

#include "types.h"

const char* sourceName(Source s);
const char* eventTypeName(EventType t);

// Copies printable ASCII only (other bytes become '?'), max 120 chars.
void sanitizeDetail(const char* in, char* out, size_t outCap);

bool isValidDeviceId(const char* s);     // ^[a-z][a-z0-9-]{2,31}$
bool isValidTopicPrefix(const char* s);  // ^[a-z][a-z0-9-]{0,15}/[a-z0-9]{24,64}$
void formatBootId(uint32_t r, char out[9]);
// out = prefix + "/" + suffix. Returns false if it does not fit.
bool buildTopic(const char* prefix, const char* suffix, char* out, size_t cap);

// Epoch seconds of a past millis() stamp, given current epoch and millis().
uint32_t resolveTs(uint32_t nowEpoch, uint32_t nowMs, uint32_t stampMs);
bool isTsValid(uint32_t ts);

// All serializers return payload length, or 0 on overflow / invalid ts.
size_t serializeTelemetry(const TelemetryRecord& t, const Identity& id, uint32_t ts, char* buf,
                          size_t cap);
size_t serializeEvent(const EventRecord& e, const Identity& id, uint32_t ts, char* buf,
                      size_t cap);
size_t serializeStatusOnline(const Identity& id, uint32_t ts, const char* fwVersion, char* buf,
                             size_t cap);
size_t serializeStatusOffline(const Identity& id, char* buf, size_t cap);
