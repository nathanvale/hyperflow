import ApplicationServices

nonisolated public enum AutomationState: String, Sendable, Equatable {
  case granted
  case denied
  case notYetAsked = "not-yet-asked"
  case chromeNotRunning = "chrome-not-running"

  public init?(determined status: Int32) {
    switch Int(status) {
    case Int(noErr): self = .granted
    case errAEEventNotPermitted: self = .denied
    case errAEEventWouldRequireUserConsent: self = .notYetAsked
    case procNotFound: self = .chromeNotRunning
    default: return nil
    }
  }
}
