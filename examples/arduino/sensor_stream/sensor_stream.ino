#include <Arduino.h>
#include "sensor_sender.h"

// Close a switch between D2 and GND to begin. Open it to flush and end.
const uint8_t runPin = 2;
SensorSender sender = {};

bool readPair(uint16_t *a, uint16_t *b) {
  *a = analogRead(A0);
  *b = analogRead(A1);
  return true;
}

size_t writeSome(const char *bytes, size_t length) {
  const int available = Serial.availableForWrite();
  if (available <= 0) return 0;
  const size_t count = length < (size_t)available ? length : (size_t)available;
  return Serial.write((const uint8_t *)bytes, count);
}

void setup() {
  pinMode(runPin, INPUT_PULLUP);
  Serial.begin(115200);
  sender.id = "uno-adc";
  sender.channel_a = "A0";
  sender.channel_b = "A1";
}

void loop() {
  sensor_poll(&sender, micros(), digitalRead(runPin) == LOW, readPair, writeSome);
}
