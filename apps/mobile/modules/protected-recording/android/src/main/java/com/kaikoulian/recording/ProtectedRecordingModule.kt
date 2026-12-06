package com.kaikoulian.recording

import android.net.Uri
import android.system.Os
import java.io.File
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ProtectedRecordingModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ProtectedRecording")
    AsyncFunction("protect") { source: String, destination: String ->
      val context = requireNotNull(appContext.reactContext)
      val from = File(requireNotNull(Uri.parse(source).path)).canonicalFile
      val to = File(requireNotNull(Uri.parse(destination).path)).canonicalFile
      require(from.path.startsWith(context.cacheDir.canonicalPath + "/"))
      require(to.path.startsWith(context.filesDir.canonicalPath + "/meeting/"))
      Os.link(from.path, to.path)
    }
  }
}
