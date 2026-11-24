#pragma once

#include <SherpaOnnxC/sherpa-onnx/c-api/c-api.h>

// The library consumes the path strings when each configuration is created.
static inline const SherpaOnnxOfflineRecognizer *KKLCreateSenseVoice(const char *model, const char *tokens) {
    SherpaOnnxOfflineRecognizerConfig config = {0};
    config.feat_config.sample_rate = 16000;
    config.feat_config.feature_dim = 80;
    config.model_config.sense_voice.model = model;
    config.model_config.sense_voice.language = "zh";
    config.model_config.sense_voice.use_itn = 1;
    config.model_config.tokens = tokens;
    config.model_config.provider = "cpu";
    config.model_config.num_threads = 2;
    config.decoding_method = "greedy_search";
    return SherpaOnnxCreateOfflineRecognizer(&config);
}

static inline const SherpaOnnxVoiceActivityDetector *KKLCreateSilero(const char *model) {
    SherpaOnnxVadModelConfig config = {0};
    config.sample_rate = 16000;
    config.num_threads = 1;
    config.provider = "cpu";
    config.silero_vad.model = model;
    config.silero_vad.threshold = 0.5f;
    config.silero_vad.window_size = 512;
    config.silero_vad.min_silence_duration = 0.55f;
    config.silero_vad.min_speech_duration = 0.16f;
    config.silero_vad.max_speech_duration = 24.0f;
    return SherpaOnnxCreateVoiceActivityDetector(&config, 32);
}
