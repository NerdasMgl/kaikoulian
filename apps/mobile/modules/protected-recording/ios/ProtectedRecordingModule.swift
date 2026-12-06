import AVFoundation
import ExpoModulesCore
import Foundation
import UIKit

private struct SpeechInterval: Record {
  @Field var itemId: String
  @Field var startMs: Double
  @Field var endMs: Double
}

public final class ProtectedRecordingModule: Module {
  private var observer: NSObjectProtocol?
  private var memoryObserver: NSObjectProtocol?
  private let speech = MeetingSpeech()

  public func definition() -> ModuleDefinition {
    Name("ProtectedRecording")
    Events("captureInterrupted")
    OnCreate {
      let speech = self.speech
      self.memoryObserver = NotificationCenter.default.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil) { _ in
        Task { await speech.releaseRecognizer() }
      }
    }
    OnDestroy {
      if let observer = self.memoryObserver { NotificationCenter.default.removeObserver(observer) }
      if let observer = self.observer { NotificationCenter.default.removeObserver(observer) }
    }
    OnStartObserving {
      self.observer = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] notification in
        if (notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? NSNumber)?.uintValue == AVAudioSession.InterruptionType.began.rawValue {
          self?.sendEvent("captureInterrupted", ["reason":"系统中断了录音"])
        }
      }
    }
    OnStopObserving { if let observer = self.observer { NotificationCenter.default.removeObserver(observer); self.observer = nil } }
    AsyncFunction("protect") { (source: URL, destination: URL) in
      let manager = FileManager.default
      let cache = try manager.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: false).resolvingSymlinksInPath()
      let documents = try manager.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: false).resolvingSymlinksInPath()
      guard source.isFileURL && destination.isFileURL && source.resolvingSymlinksInPath().path.hasPrefix(cache.path + "/") && destination.resolvingSymlinksInPath().path.hasPrefix(documents.path + "/meeting/") else { throw NSError(domain:"ProtectedRecording",code:1) }
      try manager.linkItem(at: source, to: destination)
    }
    AsyncFunction("prewarmSpeech") { () async throws in
      try await self.speech.prewarm()
    }
    AsyncFunction("transcribeSpeech") { (uri: String, intervals: [SpeechInterval]) async throws -> [String: Any] in
      try await self.speech.transcribe(uri, intervals: intervals.map {
        MeetingSpeech.Interval(itemId: $0.itemId, startMs: $0.startMs, endMs: $0.endMs)
      })
    }
  }
}
