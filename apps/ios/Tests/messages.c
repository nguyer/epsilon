#include "../Epsilon/PedalMessages.h"
#include <assert.h>
int main(void) {
    const uint32_t input[] = {0x10f80000,0x20913c7f,0x30000000,0x2091007f,
                               0x20813c00,0x20b0147f,0x20b01400,0x20c00500,0x40000000};
    const uint32_t expected[] = {0x20913c7f,0x20813c00,0x20b0147f,0x20b01400,0x20c00500};
    size_t offset = 0;
    uint32_t word;
    for (size_t i=0; i<5; i++) {
        offset = EPSNextPedalMessage(input,9,offset,&word);
        assert(offset && word == expected[i]);
    }
    assert(!EPSNextPedalMessage(input,9,offset,&word));
}
