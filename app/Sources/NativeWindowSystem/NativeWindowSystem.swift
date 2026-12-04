import AppKit
import ApplicationServices
import PressRules
import Synchronization
import WindowNumber

public final class NativeWindowSystem: WindowSystem {
  private let workers = Mutex<[pid_t: AccessibilityWorker]>([:])
  private let messagingTimeout: Float

  public init(messagingTimeout: Float = 0.25) {
    self.messagingTimeout = messagingTimeout
    AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), messagingTimeout)
  }

  public func frontmostApp() async -> String? {
    NSWorkspace.shared.frontmostApplication?.localizedName
  }

  public func isRunning(app: String) async -> Bool {
    regularApp(named: app) != nil
  }

  public func perform(_ step: FocusStep) async -> FocusStepResult {
    switch step {
    case .activate(let app):
      guard let pid = regularApp(named: app)?.processIdentifier else {
        return .failed(reason: "\(app) is not running")
      }
      return await worker(for: pid).run(activate)
    }
  }

  private func regularApp(named app: String) -> NSRunningApplication? {
    NSWorkspace.shared.runningApplications.first {
      $0.activationPolicy == .regular && $0.localizedName == app
    }
  }

  private func worker(for pid: pid_t) -> AccessibilityWorker {
    workers.withLock { known in
      if let worker = known[pid] { return worker }
      let worker = AccessibilityWorker(pid: pid, messagingTimeout: messagingTimeout)
      known[pid] = worker
      return worker
    }
  }
}

private func activate(_ element: AXUIElement) -> FocusStepResult {
  let raised = AXUIElementSetAttributeValue(
    element, kAXFrontmostAttribute as CFString, kCFBooleanTrue)
  guard raised == .success else {
    return .failed(reason: "the app did not come forward (AXError \(raised.rawValue))")
  }
  return .landed(windowNumber: focusedWindowNumber(element))
}

private func focusedWindowNumber(_ element: AXUIElement) -> UInt32? {
  var focused: CFTypeRef?
  let read = unsafe AXUIElementCopyAttributeValue(
    element, kAXFocusedWindowAttribute as CFString, &focused)
  guard read == .success, let focused, CFGetTypeID(focused) == AXUIElementGetTypeID() else {
    return nil
  }
  var number: CGWindowID = 0
  let window = unsafe unsafeDowncast(focused, to: AXUIElement.self)
  return unsafe WindowNumberOf(window, &number) == .success ? number : nil
}
