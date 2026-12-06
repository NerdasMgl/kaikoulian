import AVFoundation
import ExpoModulesCore
import Foundation

public final class ProtectedRecordingModule: Module {
  private var observer: NSObjectProtocol?
  public func definition() -> ModuleDefinition {
    Name("ProtectedRecording")
    Events("captureInterrupted")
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
  }
}
