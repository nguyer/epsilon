#import "../../native-audio/src/mixer.h"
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

#import <AudioToolbox/AudioToolbox.h>
#import "../../native-audio/src/stream.h"

static inline OSStatus EPSPull(EPSStream *stream, AudioBufferList *buffers,
                               UInt32 frames, UInt32 channels) {
    float *planes[32];
    if (channels > 32 || buffers->mNumberBuffers != channels) return kAudio_ParamError;
    for (UInt32 i = 0; i < channels; ++i) {
        AudioBuffer *buffer = &buffers->mBuffers[i];
        if (!buffer->mData || buffer->mDataByteSize < frames * sizeof(float)) return kAudio_ParamError;
        planes[i] = (float *)buffer->mData;
    }
    eps_render(stream, (int)frames, planes, NULL);
    return noErr;
}
