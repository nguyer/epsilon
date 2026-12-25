#import <CoreMIDI/CoreMIDI.h>
#import "PedalMessages.h"

// Read variable-length packets in-place. Only scalar values leave the MIDI callback.
static inline OSStatus EPSCreateInput(MIDIClientRef client, MIDIPortRef *port,
                                      void (^receive)(uint32_t, uint32_t)) {
    return MIDIInputPortCreateWithProtocol(client, CFSTR("Charts pedals"), kMIDIProtocol_1_0, port,
        ^(const MIDIEventList *list, void *context) {
            const MIDIEventPacket *packet = &list->packet[0];
            for (UInt32 i = 0; i < list->numPackets; ++i) {
                size_t offset = 0;
                uint32_t word;
                while ((offset = EPSNextPedalMessage(packet->words, packet->wordCount, offset, &word))) {
                    receive((uint32_t)(uintptr_t)context, word);
                }
                packet = MIDIEventPacketNext(packet);
            }
        });
}
