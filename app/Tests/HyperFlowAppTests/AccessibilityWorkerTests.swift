import ApplicationServices
import Foundation
import Synchronization
import Testing

@testable import NativeWindowSystem

final class MessagingTimeoutRecord: Sendable {
  let settings = Mutex<[(owner: pid_t, seconds: Float)]>([])
}

func owner(of element: AXUIElement) -> pid_t {
  var owner: pid_t = 0
  return unsafe AXUIElementGetPid(element, &owner) == .success ? owner : -1
}

@Suite("AccessibilityWorker")
struct AccessibilityWorkerTests {
  @Test("a worker bounds its own application element by the messaging timeout before any job runs")
  func messagingTimeoutReachesTheApplicationElement() async {
    let record = MessagingTimeoutRecord()
    let pid = ProcessInfo.processInfo.processIdentifier
    let worker = AccessibilityWorker(pid: pid, messagingTimeout: 0.25) { element, seconds in
      record.settings.withLock { $0.append((owner(of: element), seconds)) }
    }
    let seenBeforeJob = await worker.run { element in
      (owner(of: element), record.settings.withLock { $0.map(\.owner) })
    }
    #expect(seenBeforeJob.0 == pid)
    #expect(seenBeforeJob.1 == [pid])
    let settings = record.settings.withLock { $0 }
    #expect(settings.map(\.seconds) == [0.25])
  }
}
