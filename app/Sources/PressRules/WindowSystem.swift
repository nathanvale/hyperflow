public enum FocusStepResult: Sendable, Equatable {
  case landed(windowNumber: UInt32?)
  case failed(reason: String)
}

public protocol WindowSystem: Sendable {
  func frontmostApp() async -> String?
  func isRunning(app: String) async -> Bool
  func perform(_ step: FocusStep) async -> FocusStepResult
}
