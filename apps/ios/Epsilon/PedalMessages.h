#pragma once
#include <stdint.h>
#include <stddef.h>

// CoreMIDI converts the source to MIDI 1.0 Universal MIDI Packets. Walk
// complete messages, including multiword messages we deliberately ignore.
static inline size_t EPSNextPedalMessage(const uint32_t *words, size_t count, size_t offset, uint32_t *message) {
    static const uint8_t lengths[16] = {1,1,1,2,2,4,1,1,2,2,2,3,3,4,4,4};
    while (offset < count) {
        uint32_t word = words[offset];
        unsigned type = word >> 28;
        offset += lengths[type];
        unsigned command = (word >> 20) & 15;
        if (type == 2 && (command == 8 || command == 9 || command == 11 || command == 12)) {
            *message = word;
            return offset;
        }
    }
    return 0;
}
