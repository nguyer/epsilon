#include "mixer.h"
#include <jni.h>

JNIEXPORT jboolean JNICALL Java_stream_opendev_epsilon_NativeMix_add(JNIEnv *env, jobject self,
                                                                     jfloatArray bus, jint outputs,
                                                                     jint first, jint width,
                                                                     jbyteArray data, jint inputs,
                                                                     jfloat gain) {
    (void)self;
    if (!bus || !data || outputs < 1 || outputs > 32)
        return JNI_FALSE;
    int frames = (*env)->GetArrayLength(env, bus) / outputs;
    int bytes = (*env)->GetArrayLength(env, data);
    jfloat *samples = (*env)->GetFloatArrayElements(env, bus, NULL);
    if (!samples)
        return JNI_FALSE;
    jbyte *pcm = (*env)->GetByteArrayElements(env, data, NULL);
    bool ok = pcm && eps_mix(samples, frames, outputs, first, width, (const uint8_t *)pcm, bytes,
                             inputs, gain);
    if (pcm)
        (*env)->ReleaseByteArrayElements(env, data, pcm, JNI_ABORT);
    (*env)->ReleaseFloatArrayElements(env, bus, samples, 0);
    return ok;
}

JNIEXPORT jshortArray JNICALL Java_stream_opendev_epsilon_NativeMix_render(
    JNIEnv *env, jobject self, jfloatArray bus, jint outputs, jint rate, jint tone) {
    (void)self;
    if (!bus || outputs < 1 || outputs > 32 || rate < 8000 || rate > 192000)
        return NULL;
    int count = (*env)->GetArrayLength(env, bus);
    int frames = count / outputs;
    if (count % outputs || frames < 1 || frames > 3 * rate)
        return NULL;
    jshortArray result = (*env)->NewShortArray(env, count);
    if (!result)
        return NULL;
    jfloat *samples = (*env)->GetFloatArrayElements(env, bus, NULL);
    if (!samples)
        return NULL;
    bool ok = tone == 0 || (tone > 0 && eps_tone(samples, frames, outputs, tone - 1, rate));
    if (ok) {
        eps_finish(samples, frames, outputs, rate);
        jshort *out = (*env)->GetShortArrayElements(env, result, NULL);
        if (out) {
            for (int i = 0; i < count; ++i)
                out[i] = (jshort)(samples[i] * 32767);
            (*env)->ReleaseShortArrayElements(env, result, out, 0);
        } else
            ok = false;
    }
    (*env)->ReleaseFloatArrayElements(env, bus, samples, JNI_ABORT);
    return ok ? result : NULL;
}

#include "stream.h"
JNIEXPORT jlong JNICALL Java_stream_opendev_epsilon_AudioStream_create(JNIEnv *env, jobject self,
                                                                       jint rate, jint outputs) {
    return (jlong)(intptr_t)eps_create(rate, outputs);
}

JNIEXPORT void JNICALL Java_stream_opendev_epsilon_AudioStream_destroy(JNIEnv *env, jobject self,
                                                                       jlong ptr) {
    eps_destroy((EPSStream *)(intptr_t)ptr);
}

JNIEXPORT jdoubleArray JNICALL Java_stream_opendev_epsilon_AudioStream_control(
    JNIEnv *env, jobject self, jlong ptr, jint id, jint op, jdoubleArray args, jbyteArray data) {
    double result[36], a[132];
    int n = (*env)->GetArrayLength(env, args);
    if (n > 132)
        return NULL;
    (*env)->GetDoubleArrayRegion(env, args, 0, n, a);
    int bytes = data ? (*env)->GetArrayLength(env, data) : 0;
    jbyte *pcm = data ? (*env)->GetByteArrayElements(env, data, NULL) : NULL;
    int count =
        eps_control((EPSStream *)(intptr_t)ptr, id, op, a, n, (const uint8_t *)pcm, bytes, result);
    if (pcm)
        (*env)->ReleaseByteArrayElements(env, data, pcm, JNI_ABORT);
    if (count < 0)
        return NULL;
    jdoubleArray out = (*env)->NewDoubleArray(env, count);
    if (out && count)
        (*env)->SetDoubleArrayRegion(env, out, 0, count, result);
    return out;
}

JNIEXPORT void JNICALL Java_stream_opendev_epsilon_AudioStream_pull(JNIEnv *env, jobject self,
                                                                    jlong ptr, jshortArray output,
                                                                    jint channels) {
    float frames[256 * 32];
    jshort samples[256 * 32];
    if (channels < 1 || channels > 32 || (*env)->GetArrayLength(env, output) != channels * 256)
        return;
    eps_render((EPSStream *)(intptr_t)ptr, 256, NULL, frames);
    for (int i = 0; i < channels * 256; ++i)
        samples[i] = (jshort)(frames[i] * 32767);
    (*env)->SetShortArrayRegion(env, output, 0, channels * 256, samples);
}
