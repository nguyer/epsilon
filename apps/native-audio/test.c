#include "src/mixer.h"
#include <assert.h>
#include <math.h>
#include <stdlib.h>

static void test_tone(int rate, int channels, int first) {
    int frames = rate * 3 / 4;
    float *bus = calloc(frames * channels, sizeof(float));
    assert(bus && eps_tone(bus, frames, channels, first, rate));
    eps_finish(bus, frames, channels, rate);
    float peak = 0;
    for (int i = 0; i < frames * channels; ++i) {
        if (i % channels != first) assert(bus[i] == 0);
        peak = fmaxf(peak, fabsf(bus[i]));
    }
    assert(peak > 0.049f && peak <= 0.05f);
    assert(bus[first] == 0 && bus[(frames - 1) * channels + first] == 0);
    free(bus);
}

int main(void) {
    for (int n = 1; n <= 32; n *= 2) {
        test_tone(44100, n, 0);
        test_tone(48000, n, n - 1);
    }
    float bus[8] = {0};
    const uint8_t mono[] = {0, 64, 0, 128};
    const uint8_t stereo[] = {0, 32, 0, 192, 0, 128, 0, 64};
    assert(!eps_tone(bus, 2, 4, 4, 48000));
    assert(!eps_mix(bus, 2, 4, 3, 2, mono, 4, 1, 1));
    assert(!eps_mix(bus, 2, 4, -1, 1, mono, 4, 1, 1));
    assert(!eps_mix(bus, 2, 4, 0, 1, mono, 3, 1, 1));
    assert(!eps_mix(bus, 2, 4, 0, 1, mono, 4, 1, NAN));
    assert(eps_mix(bus, 2, 4, 0, 2, stereo, 8, 2, 1));
    assert(eps_mix(bus, 2, 4, 2, 1, mono, 4, 1, 0.5f));
    assert(eps_mix(bus, 2, 4, 3, 1, stereo, 8, 2, 1));
    assert(bus[0] == 0.25f && bus[1] == -0.5f && bus[2] == 0.25f && bus[3] == -0.125f);
    assert(bus[4] == -1 && bus[5] == 0.5f && bus[6] == -0.5f && bus[7] == -0.25f);
    assert(eps_mix(bus, 2, 4, 0, 2, mono, 4, 1, 1));
    assert(bus[0] == 0.75f && bus[1] == 0 && bus[4] == -2 && bus[5] == -0.5f);
    float loud[4800] = {0};
    loud[2000] = 2;
    loud[2001] = -3;
    eps_finish(loud, 4800, 1, 48000);
    assert(loud[2000] == 1 && loud[2001] == -1);
}
