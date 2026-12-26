#pragma once
#include <stdbool.h>
#include <stdint.h>

typedef struct EPSStream EPSStream;
EPSStream *eps_create(int rate, int outputs);
void eps_destroy(EPSStream *stream);

// One control producer, one device render thread. A voice is one song or pad.
// Commands: create(stems), append(PCM16LE), mix(master, [gain,gate,first,width]...),
// start(seconds,curve...), fade(seconds,curve...), status, remove.
// Status: frames played, queued, state (0 ready/1 playing/2 ended/3 starved),
// master peak, then per-stem peaks. Returns the result length or -1 on error.
enum { EPS_CREATE = 1, EPS_APPEND, EPS_MIX, EPS_START, EPS_FADE, EPS_STATUS, EPS_REMOVE };
int eps_control(EPSStream *stream, int id, int op, const double *args, int n, const uint8_t *data,
                int bytes, double result[36]);
// Supply one output layout. No allocation or bridge calls on the render thread.
void eps_render(EPSStream *stream, int frames, float **planes, float *interleaved);
