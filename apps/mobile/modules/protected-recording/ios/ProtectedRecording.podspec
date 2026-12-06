unless File.file?(File.join(__dir__, 'Runtime/SpeechModels/model.int8.onnx')) &&
       File.directory?(File.join(__dir__, 'Runtime/Frameworks/SherpaOnnxC.xcframework'))
  raise 'Prepare iOS speech assets by running python3 apps/mobile/modules/protected-recording/ios/prepare_speech.py from the repository root.'
end

Pod::Spec.new do |s|
  s.name = 'ProtectedRecording'
  s.version = '0.2.0'
  s.summary = 'Protect and transcribe interview recordings on the device.'
  s.description = s.summary
  s.author = 'Kaikoulian'
  s.homepage = 'https://github.com/NerdasMgl/kaikoulian'
  s.source = { :git => 'https://github.com/NerdasMgl/kaikoulian.git' }
  s.license = 'Private'
  s.platforms = { :ios => '15.1' }
  s.dependency 'ExpoModulesCore'
  s.static_framework = true
  s.source_files = '*.swift', 'Runtime/OnDeviceSpeechBridge.h'
  s.vendored_frameworks = 'Runtime/Frameworks/*.xcframework'
  s.resource_bundles = {
    'ProtectedRecordingSpeechModels' => [
      'Runtime/SpeechModels/*.onnx',
      'Runtime/SpeechModels/tokens.txt',
      'Runtime/SpeechModels/Notices/*'
    ]
  }
  s.frameworks = 'AVFoundation', 'CoreML'
  s.libraries = 'c++'
end
