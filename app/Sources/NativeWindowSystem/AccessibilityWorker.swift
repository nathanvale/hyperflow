import ApplicationServices
import Foundation

typealias WorkerJob = @Sendable (AXUIElement) -> Void

// NSCondition guards every read and write of `jobs`, so the queue is safe to share.
final class WorkerJobs: @unchecked Sendable {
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
  private let jobs = WorkerJobs()

  init(pid: pid_t) {
    let jobs = self.jobs
    let thread = Thread {
      let element = AXUIElementCreateApplication(pid)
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
