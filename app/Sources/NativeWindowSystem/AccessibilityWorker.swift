import ApplicationServices
import Foundation

typealias WorkerJob = @Sendable (AXUIElement) -> Void
typealias MessagingTimeoutSetting = @Sendable (AXUIElement, Float) -> Void

let setMessagingTimeout: MessagingTimeoutSetting = { element, seconds in
  _ = AXUIElementSetMessagingTimeout(element, seconds)
}

final class ConditionGuardedWorkerJobs: @unchecked Sendable {
  private let condition = NSCondition()
  private var jobs: [WorkerJob] = []

  func add(_ job: @escaping WorkerJob) {
    condition.lock()
    jobs.append(job)
    condition.signal()
    condition.unlock()
  }

  func next() -> WorkerJob {
    condition.lock()
    defer { condition.unlock() }
    while jobs.isEmpty {
      condition.wait()
    }
    return jobs.removeFirst()
  }
}

final class AccessibilityWorker: Sendable {
  private let jobs = ConditionGuardedWorkerJobs()

  init(
    pid: pid_t, messagingTimeout: Float,
    boundMessaging: @escaping MessagingTimeoutSetting = setMessagingTimeout
  ) {
    let jobs = self.jobs
    let thread = Thread {
      let element = AXUIElementCreateApplication(pid)
      boundMessaging(element, messagingTimeout)
      while true {
        jobs.next()(element)
      }
    }
    thread.name = "HyperFlow Accessibility worker \(pid)"
    thread.start()
  }

  func run<Answer: Sendable>(
    _ job: @escaping @Sendable (AXUIElement) -> Answer
  ) async -> Answer {
    await withCheckedContinuation { continuation in
      jobs.add { element in
        continuation.resume(returning: job(element))
      }
    }
  }
}
