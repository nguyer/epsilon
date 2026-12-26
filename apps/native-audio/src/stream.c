#include "stream.h"
#include <math.h>
#include <pthread.h>
#include <stdlib.h>
#include <string.h>

#define MAX_VOICES 12
#define MAX_INPUTS 32
#define MAX_POINTS 129

typedef struct {
    float gain, gate, target, enabled, peak;
    int first, width;
} Strip;

typedef struct {
    int id, stems, capacity, state;
    int16_t *ring;
    int64_t read, written;
    bool last, configured;
    Strip strip[MAX_INPUTS];
    float master, target, peak;
    float curve[MAX_POINTS];
    int points, length, cursor;
} Voice;

struct EPSStream {
    int rate, outputs;
    float smoothing;
    size_t allocated;
    pthread_mutex_t lock;
    Voice voices[MAX_VOICES];
};

EPSStream *eps_create(int rate, int outputs) {
    if (rate < 8000 || rate > 192000 || outputs < 1 || outputs > 32)
        return NULL;
    EPSStream *s = calloc(1, sizeof(*s));
    if (!s)
        return NULL;
    if (pthread_mutex_init(&s->lock, NULL)) {
        free(s);
        return NULL;
    }
    s->rate = rate;
    s->outputs = outputs;
    s->smoothing = 1 - expf(-1.0f / (rate * 0.01f));
    return s;
}

void eps_destroy(EPSStream *s) {
    if (!s)
        return;
    for (int i = 0; i < MAX_VOICES; ++i)
        free(s->voices[i].ring);
    pthread_mutex_destroy(&s->lock);
    free(s);
}

static Voice *find(EPSStream *s, int id) {
    for (int i = 0; i < MAX_VOICES; ++i)
        if (s->voices[i].id == id)
            return &s->voices[i];
    return NULL;
}

static float envelope(const Voice *v) {
    if (!v->points)
        return 1;
    if (v->cursor >= v->length)
        return v->curve[v->points - 1];
    double pos = (double)v->cursor * (v->points - 1) / v->length;
    int i = (int)pos;
    return v->curve[i] + (v->curve[i + 1] - v->curve[i]) * (float)(pos - i);
}

static bool configure(EPSStream *s, Voice *v, int op, const double *a, int n) {
    if (op == EPS_MIX) {
        if (n != 1 + v->stems * 4)
            return false;
        for (int i = 1; i < n; i += 4)
            if (a[i + 1] > 1 || floor(a[i + 2]) != a[i + 2] || (a[i + 3] != 1 && a[i + 3] != 2) ||
                a[i + 2] + a[i + 3] > s->outputs)
                return false;
        v->target = a[0];
        if (v->state == 0)
            v->master = v->target;
        for (int i = 0; i < v->stems; ++i) {
            Strip *p = &v->strip[i];
            p->target = a[4 * i + 1];
            p->enabled = a[4 * i + 2];
            p->first = (int)a[4 * i + 3];
            p->width = (int)a[4 * i + 4];
            if (v->state == 0) {
                p->gain = p->target;
                p->gate = p->enabled;
            }
        }
        v->configured = true;
        return true;
    }
    if (op != EPS_START && op != EPS_FADE)
        return false;
    if (n < 3 || n > MAX_POINTS + 1 || !v->configured || !v->written ||
        v->state != (op == EPS_START ? 0 : 1))
        return false;
    float from = op == EPS_FADE ? envelope(v) : 1;
    v->length = (int)round(a[0] * s->rate);
    v->cursor = 0;
    v->points = n - 1;
    for (int i = 1; i < n; ++i)
        v->curve[i - 1] = from * a[i];
    v->state = 1;
    return true;
}

int eps_control(EPSStream *s, int id, int op, const double *a, int n, const uint8_t *data,
                int bytes, double result[36]) {
    if (!s || id <= 0 || n < 0 || n > 132 || (n && !a) || !result)
        return -1;
    for (int i = 0; i < n; ++i)
        if (!isfinite(a[i]) || a[i] < 0 ||
            a[i] > (i == 0 && (op == EPS_START || op == EPS_FADE) ? 3600 : 64))
            return -1;
    Voice *v = find(s, id);
    if (op == EPS_CREATE) {
        if (v || n != 1 || a[0] < 1 || a[0] > MAX_INPUTS || floor(a[0]) != a[0])
            return -1;
        v = find(s, 0);
        if (!v)
            return -1;
        int capacity = s->rate * 2;
        size_t bytesNeeded = (size_t)capacity * (int)a[0] * 4;
        if (s->allocated + bytesNeeded > 96 * 1024 * 1024)
            return -1;
        int16_t *ring = malloc(bytesNeeded);
        if (!ring)
            return -1;
        s->allocated += bytesNeeded;
        pthread_mutex_lock(&s->lock);
        *v = (Voice){.id = id, .stems = (int)a[0], .capacity = capacity, .ring = ring};
        pthread_mutex_unlock(&s->lock);
        return 0;
    }
    if (!v)
        return op == EPS_REMOVE ? 0 : -1;
    if (op == EPS_REMOVE) {
        int16_t *ring = v->ring;
        s->allocated -= (size_t)v->capacity * v->stems * 4;
        pthread_mutex_lock(&s->lock);
        *v = (Voice){0};
        pthread_mutex_unlock(&s->lock);
        free(ring);
        return 0;
    }
    if (op == EPS_APPEND) {
        int stride = v->stems * 4;
        if (!data || bytes <= 0 || bytes % stride || n != 1 || v->last)
            return -1;
        int frames = bytes / stride;
        pthread_mutex_lock(&s->lock);
        int available = v->capacity - (int)(v->written - v->read);
        pthread_mutex_unlock(&s->lock);
        if (frames > available)
            return -1;
        // The reader cannot see this region until the write cursor is committed.
        int index = (int)(v->written % v->capacity);
        int first = frames < v->capacity - index ? frames : v->capacity - index;
        memcpy((uint8_t *)v->ring + index * stride, data, first * stride);
        memcpy(v->ring, data + first * stride, bytes - first * stride);
        pthread_mutex_lock(&s->lock);
        v->written += frames;
        v->last = a[0] != 0;
        pthread_mutex_unlock(&s->lock);
        return 0;
    }
    pthread_mutex_lock(&s->lock);
    int length = 0;
    if (op == EPS_STATUS) {
        result[0] = (double)v->read;
        result[1] = (double)(v->written - v->read);
        result[2] = v->state;
        result[3] = v->peak;
        v->peak = 0;
        for (int i = 0; i < v->stems; ++i) {
            result[4 + i] = v->strip[i].peak;
            v->strip[i].peak = 0;
        }
        length = 4 + v->stems;
    } else if (!configure(s, v, op, a, n))
        length = -1;
    pthread_mutex_unlock(&s->lock);
    return length;
}

static void mix_frame(EPSStream *s, Voice *v, float *out) {
    if (v->read == v->written) {
        v->state = v->last ? 2 : 3;
        return;
    }
    const int16_t *pcm = v->ring + (v->read % v->capacity) * 2 * v->stems;
    float bus[32] = {0};
    for (int i = 0; i < v->stems; ++i, pcm += 2) {
        Strip *p = &v->strip[i];
        p->gain += (p->target - p->gain) * s->smoothing;
        p->gate += (p->enabled - p->gate) * s->smoothing;
        float left = pcm[0] * (p->gain / 32768), right = pcm[1] * (p->gain / 32768);
        p->peak = fmaxf(p->peak, fmaxf(fabsf(left), fabsf(right)));
        if (p->width == 1)
            bus[p->first] += (left + right) * 0.5f * p->gate;
        else {
            bus[p->first] += left * p->gate;
            bus[p->first + 1] += right * p->gate;
        }
    }
    v->master += (v->target - v->master) * s->smoothing;
    float gain = envelope(v);
    for (int i = 0; i < s->outputs; ++i) {
        float value = bus[i] * v->master;
        v->peak = fmaxf(v->peak, fabsf(value));
        out[i] += value * gain;
    }
    if (v->cursor < v->length)
        ++v->cursor;
    if (++v->read == v->written && v->last)
        v->state = 2;
}

void eps_render(EPSStream *s, int frames, float **planes, float *interleaved) {
    if (!s || frames <= 0 || (!planes && !interleaved))
        return;
    for (int base = 0; base < frames; base += 128) {
        pthread_mutex_lock(&s->lock);
        for (int f = base; f < frames && f < base + 128; ++f) {
            float out[32] = {0};
            for (int i = 0; i < MAX_VOICES; ++i)
                if (s->voices[i].state == 1)
                    mix_frame(s, &s->voices[i], out);
            for (int i = 0; i < s->outputs; ++i) {
                float value = fmaxf(-1, fminf(1, out[i]));
                if (planes)
                    planes[i][f] = value;
                else
                    interleaved[f * s->outputs + i] = value;
            }
        }
        pthread_mutex_unlock(&s->lock);
    }
}
