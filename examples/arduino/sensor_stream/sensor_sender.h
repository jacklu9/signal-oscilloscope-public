#ifndef SENSOR_SENDER_H
#define SENSOR_SENDER_H

#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>
#include <stdio.h>

/* Two ADC readings per tick. One LF-terminated frame per five ticks.
   The caller drains the output without blocking the next sampling deadline. */
#define SENSOR_RATE 100u
#define SENSOR_PERIOD_US (1000000u / SENSOR_RATE)
#define SENSOR_BATCH 5u

typedef bool (*SensorRead)(uint16_t *first, uint16_t *second);
typedef size_t (*SensorWrite)(const char *bytes, size_t length);
typedef enum { SENSOR_IDLE, SENSOR_RUNNING, SENSOR_FINISHING } SensorMode;

typedef struct {
    const char *id;
    const char *channel_a;
    const char *channel_b;
    SensorMode mode;
    bool switch_stable, switch_raw;
    uint32_t switch_changed, due, sequence, first_sample;
    uint16_t a[SENSOR_BATCH], b[SENSOR_BATCH];
    uint8_t count;
    char line[232];
    size_t length, sent;
} SensorSender;

static inline void sensor_start(SensorSender *s, uint32_t now) {
    s->count = 0;
    s->sequence = 0;
    s->first_sample = 0;
    s->due = now + SENSOR_PERIOD_US;
    s->mode = SENSOR_RUNNING;
    s->sent = 0;
    s->length = (size_t)snprintf(s->line, sizeof(s->line),
        "{\"v\":1,\"type\":\"hello\",\"streamId\":\"%.24s\",\"sampleRate\":%u,"
        "\"unit\":\"counts\",\"channels\":[\"%.24s\",\"%.24s\"]}\n",
        s->id, (unsigned)SENSOR_RATE, s->channel_a, s->channel_b);
}

/* id and channel labels are fixed short ASCII literals from the two examples. */
static inline size_t sensor_array(char *dst, size_t capacity, const uint16_t *values, uint8_t n) {
    size_t used = 0;
    for (uint8_t i = 0; i < n; i++) {
        used += (size_t)snprintf(dst + used, capacity - used, i ? ",%u" : "%u", (unsigned)values[i]);
    }
    return used;
}

static inline void sensor_queue_samples(SensorSender *s) {
    size_t pos = (size_t)snprintf(s->line, sizeof(s->line),
        "{\"v\":1,\"type\":\"samples\",\"streamId\":\"%.24s\",\"seq\":%lu,"
        "\"firstSample\":%lu,\"channels\":[[", s->id,
        (unsigned long)s->sequence, (unsigned long)s->first_sample);
    pos += sensor_array(s->line + pos, sizeof(s->line) - pos, s->a, s->count);
    pos += (size_t)snprintf(s->line + pos, sizeof(s->line) - pos, "],[");
    pos += sensor_array(s->line + pos, sizeof(s->line) - pos, s->b, s->count);
    pos += (size_t)snprintf(s->line + pos, sizeof(s->line) - pos, "]]}\n");
    s->length = pos;
    s->sent = 0;
    s->sequence++;
    s->first_sample += s->count;
    s->count = 0;
}

static inline void sensor_queue_end(SensorSender *s) {
    s->length = (size_t)snprintf(s->line, sizeof(s->line),
        "{\"v\":1,\"type\":\"end\",\"streamId\":\"%.24s\",\"seq\":%lu,\"nextSample\":%lu}\n",
        s->id, (unsigned long)s->sequence, (unsigned long)s->first_sample);
    s->sent = 0;
    s->mode = SENSOR_IDLE;
}

static inline void sensor_poll(SensorSender *s, uint32_t now, bool held, SensorRead read_adc, SensorWrite write_some) {
    if (held != s->switch_raw) {
        s->switch_raw = held;
        s->switch_changed = now;
    }
    if (held != s->switch_stable && now - s->switch_changed >= 25000u) {
        s->switch_stable = held;
        if (held && s->mode == SENSOR_IDLE && !s->length) sensor_start(s, now);
        if (!held && s->mode == SENSOR_RUNNING) s->mode = SENSOR_FINISHING;
    }
    if (s->length) {
        s->sent += write_some(s->line + s->sent, s->length - s->sent);
        if (s->sent == s->length) s->length = s->sent = 0;
    }
    if (!s->length) {
        if (s->count == SENSOR_BATCH || (s->mode == SENSOR_FINISHING && s->count))
            sensor_queue_samples(s);
        else if (s->mode == SENSOR_FINISHING)
            sensor_queue_end(s);
    }
    if (s->mode != SENSOR_RUNNING || (int32_t)(now - s->due) < 0) return;
    /* A missed whole tick, failed conversion or full queue ends this stream.
       Sending a burst of late readings would give the receiver a false timebase. */
    if (now - s->due >= SENSOR_PERIOD_US || s->count == SENSOR_BATCH ||
        s->first_sample > UINT32_MAX - SENSOR_BATCH ||
        !read_adc(&s->a[s->count], &s->b[s->count])) {
        s->mode = SENSOR_FINISHING;
        return;
    }
    s->count++;
    s->due += SENSOR_PERIOD_US;
}
#endif
