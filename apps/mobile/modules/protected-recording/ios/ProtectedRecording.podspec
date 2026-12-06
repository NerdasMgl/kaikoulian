Pod::Spec.new do |s|
  s.name = 'ProtectedRecording'
  s.version = '0.2.0'
  s.summary = 'Protect active interview audio in the application documents folder.'
  s.description = s.summary
  s.author = 'Kaikoulian'
  s.homepage = 'https://github.com/NerdasMgl/kaikoulian'
  s.source = { :git => 'https://github.com/NerdasMgl/kaikoulian.git' }
  s.license = 'Private'
  s.platforms = { :ios => '15.1' }
  s.dependency 'ExpoModulesCore'
  s.static_framework = true
  s.source_files = '**/*.swift'
end
