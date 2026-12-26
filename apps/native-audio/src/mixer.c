#include "mixer.h"
#include <math.h>

static bool valid(int frames, int outputs, int first, int width) {
    return frames > 0 && frames <= 3 * 192000 && outputs >= 1 && outputs <= 32 &&
           (width == 1 || width == 2) && first >= 0 && first <= outputs - width;
}

static float sample(const uint8_t *p) {
    return (int16_t)(p[0] | (p[1] << 8)) / 32768.0f;
}

bool eps_mix(float *bus, int frames, int outputs, int first, int width,
             const uint8_t *pcm, int bytes, int inputs, float gain) {
    if (!bus || !pcm || !valid(frames, outputs, first, width) ||
        (inputs != 1 && inputs != 2) || bytes != frames * inputs * 2 ||
        !isfinite(gain) || gain < 0 || gain > 64) return false;
    for (int i = 0; i < frames; ++i, pcm += inputs * 2) {
        float left = sample(pcm);
        float right = inputs == 2 ? sample(pcm + 2) : left;
        float *out = bus + i * outputs + first;
        if (width == 1) out[0] += (left + right) * 0.5f * gain;
        else {
            out[0] += left * gain;
            out[1] += right * gain;
        }
    }
    return true;
}

bool eps_tone(float *bus, int frames, int outputs, int first, int rate) {
    if (!bus || !valid(frames, outputs, first, 1) || rate < 8000 || rate > 192000)
        return false;
    for (int i = 0; i < frames; ++i)
        bus[i * outputs + first] += (float)(0.05 * sin(880.0 * 3.141592653589793 * i / rate));
    return true;
}

void eps_finish(float *bus, int frames, int outputs, int rate) {
    if (!bus || !valid(frames, outputs, 0, 1) || rate < 8000 || rate > 192000) return;
    for (int i = 0; i < frames; ++i) {
        float gain = fminf(1, fminf(i, frames - 1 - i) / (rate * 0.025f));
        for (int j = 0; j < outputs; ++j, ++bus)
            *bus = isfinite(*bus) ? fmaxf(-1, fminf(1, *bus)) * gain : 0;
    }
}
