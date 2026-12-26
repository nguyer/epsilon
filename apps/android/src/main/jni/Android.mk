LOCAL_PATH := $(call my-dir)
include $(CLEAR_VARS)
LOCAL_MODULE := epsilon_audio
LOCAL_SRC_FILES := audio.c ../../../../native-audio/src/mixer.c ../../../../native-audio/src/stream.c
LOCAL_C_INCLUDES := $(LOCAL_PATH)/../../../../native-audio/src
LOCAL_LDLIBS := -lm
include $(BUILD_SHARED_LIBRARY)
