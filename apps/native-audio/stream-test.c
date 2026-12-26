#include "src/stream.h"
#include <assert.h>
#include <math.h>
#include <stdlib.h>

static double result[36];
static double start[] = {0, 1, 1};
static double last[] = {1};
static double more[] = {0};

static void voice(EPSStream *s, int id, int stems, double *mix) {
    double count[] = {stems};
    assert(eps_control(s, id, EPS_CREATE, count, 1, NULL, 0, result) == 0);
    assert(eps_control(s, id, EPS_MIX, mix, 1 + stems * 4, NULL, 0, result) == 0);
}
static void put(EPSStream *s, int id, int16_t *samples, int size, double *end) {
    assert(eps_control(s, id, EPS_APPEND, end, 1, (uint8_t *)samples, size, result) == 0);
}
static void play(EPSStream *s, int id) {
    assert(eps_control(s, id, EPS_START, start, 3, NULL, 0, result) == 0);
}
static void status(EPSStream *s, int id) {
    assert(eps_control(s, id, EPS_STATUS, NULL, 0, NULL, 0, result) >= 5);
}
static void drop(EPSStream *s, int id) {
    assert(eps_control(s, id, EPS_REMOVE, NULL, 0, NULL, 0, result) == 0);
}
int main(void) {
    EPSStream *s = eps_create(8000, 4);
    assert(s);
    double mix[] = {0.5, 1, 1, 0, 2, 0.5, 1, 2, 1, 1, 0, 3, 1};
    voice(s, 1, 3, mix);
    double invalid[] = {1, 1, 1, 3, 2, 1, 1, 0, 1, 1, 1, 0, 1};
    assert(eps_control(s, 1, EPS_MIX, invalid, 13, NULL, 0, result) < 0);
    int16_t stems[] = {8192, -8192, 16384, 0, 16384, 16384};
    put(s, 1, stems, sizeof stems, last);
    play(s, 1);
    float out[8];
    eps_render(s, 2, NULL, out);
    assert(out[0] == 0.125f && out[1] == -0.125f && out[2] == 0.0625f && out[3] == 0);
    assert(out[4] == 0 && out[7] == 0);
    status(s, 1);
    assert(result[0] == 1 && result[1] == 0 && result[2] == 2 && result[3] == 0.125);
    assert(result[4] == 0.25 && result[5] == 0.25 && result[6] == 0.5);
    drop(s, 1);
    // Two independent buses crossfade on the same render clock.
    double stereo[] = {1, 1, 1, 0, 2}, mono[] = {1, 1, 1, 3, 1};
    voice(s, 2, 1, stereo);
    voice(s, 3, 1, mono);
    int16_t *pcm = malloc(16000 * 4);
    for (int i = 0; i < 32000; ++i)
        pcm[i] = 16384;
    put(s, 2, pcm, 16000 * 4, more);
    put(s, 3, pcm, 16000 * 4, more);
    assert(eps_control(s, 2, EPS_APPEND, more, 1, (uint8_t *)pcm, 4, result) < 0);
    play(s, 2);
    double fadeIn[] = {1, 0, sqrt(0.75), 1}, fadeOut[] = {1, 1, 0.5, 0};
    assert(eps_control(s, 3, EPS_START, fadeIn, 4, NULL, 0, result) == 0);
    assert(eps_control(s, 2, EPS_FADE, fadeOut, 4, NULL, 0, result) == 0);
    float a[8001], b[8001], c[8001], d[8001], *planes[] = {a, b, c, d};
    eps_render(s, 8001, planes, NULL);
    assert(a[0] == 0.5f && b[0] == 0.5f && c[0] == 0 && d[0] == 0);
    assert(fabs(a[4000] * a[4000] + d[4000] * d[4000] - 0.25) < 0.00001);
    assert(a[8000] == 0 && d[8000] == 0.5f);
    drop(s, 2);
    put(s, 3, pcm, 8001 * 4, more);
    eps_render(s, 8001, planes, NULL);
    assert(d[7998] == 0.5f && d[7999] == 0.5f && d[8000] == 0.5f);
    double mute[] = {1, 1, 0, 3, 1};
    assert(eps_control(s, 3, EPS_MIX, mute, 5, NULL, 0, result) == 0);
    eps_render(s, 8001, planes, NULL);
    assert(d[2000] < 0.0001f);
    status(s, 3);
    assert(result[0] == 24001 && result[2] == 3 && result[4] == 0.5);
    drop(s, 3);
    free(pcm);
    eps_destroy(s);
}
