#pragma once

#include <stdbool.h>
#include <stdint.h>

// Interleaved float mix bus, initially zero. Routes are zero-based.
// Each call adds one synchronized mono/stereo PCM16LE stem at the bus rate.
// The caller resolves mute, solo and master gain before submitting a block.
bool eps_mix(float *bus, int frames, int outputs, int first, int width,
             const uint8_t *pcm, int bytes, int inputs, float gain);
bool eps_tone(float *bus, int frames, int outputs, int first, int rate);
// Apply a short edge fade and clamp only after all stems have been summed.
void eps_finish(float *bus, int frames, int outputs, int rate);
