import Foundation
import ApplicationServices
import HyperFlowApp
import NativeWindowSystem
import Synchronization
import Testing

let rerun = "rerun: swift test --package-path app --filter AppStates"

@MainActor
final class TrustReads {
  private var script: [Bool]

  init(_ script: [Bool]) { self.script = script }

  func read() -> Bool {
    return script.count > 1 ? script.removeFirst() : script[0]
  }
}

final class WindowReadCount: Sendable {
  private let count = Mutex(0)

  func counted() -> Int {
    count.withLock { count in
      count += 1
      return count
    }
  }
}

struct AccessibilityRow: Sendable, CustomTestStringConvertible {
  let launch: Bool
  let now: Bool
  let readsWindows: Bool?
  let expected: AccessibilityState
  var testDescription: String {
    "launch \(launch), now \(now), reads windows \(readsWindows.map(String.init) ?? "unprobed")"
  }
}

let accessibilityRows: [AccessibilityRow] = [
  AccessibilityRow(launch: true, now: true, readsWindows: nil, expected: .granted),
  AccessibilityRow(launch: true, now: true, readsWindows: true, expected: .granted),
  AccessibilityRow(launch: false, now: false, readsWindows: nil, expected: .denied),
  AccessibilityRow(launch: false, now: false, readsWindows: false, expected: .denied),
  AccessibilityRow(launch: true, now: true, readsWindows: false, expected: .trustedButBlind),
  AccessibilityRow(launch: false, now: true, readsWindows: nil, expected: .unknownUntilRelaunch),
  AccessibilityRow(launch: true, now: false, readsWindows: nil, expected: .unknownUntilRelaunch),
  AccessibilityRow(launch: false, now: true, readsWindows: true, expected: .unknownUntilRelaunch),
]

@MainActor
func permission(_ reads: TrustReads, readsWindows: Bool?) -> AccessibilityPermission {
  AccessibilityPermission(
    trusted: { reads.read() },
    readsWindows: readsWindows.map { answer in { @Sendable @concurrent () async in answer } })
}

@MainActor
func accessibilityAnswers(
  _ reads: TrustReads, readsWindows: Bool? = nil,
  whenPermissionMissing: @escaping (AccessibilityState) -> Void = { _ in }
) throws -> (AppSocketRequests, String) {
  let root = try temporaryFolder()
  let answers = AppSocketRequests(
    folders: testFolders(config: root, state: root), testMode: false,
    windowSystem: QuietWindowSystem(), trusted: { reads.read() },
    readsWindows: readsWindows.map { answer in { @Sendable @concurrent () async in answer } },
    whenPermissionMissing: whenPermissionMissing)
  return (answers, root)
}

struct RefusedPressRow: Sendable, CustomTestStringConvertible {
  let script: [Bool]
  let readsWindows: Bool?
  let state: AccessibilityState
  let repair: String
  var testDescription: String { "\(state)" }
}

let refusedPressRows: [RefusedPressRow] = [
  RefusedPressRow(
    script: [false], readsWindows: nil, state: .denied,
    repair: "turn on HyperFlow in System Settings > Privacy & Security > Accessibility"),
  RefusedPressRow(
    script: [true], readsWindows: false, state: .trustedButBlind,
    repair: "remove HyperFlow from System Settings > Privacy & Security > Accessibility"),
  RefusedPressRow(
    script: [true, false], readsWindows: nil, state: .unknownUntilRelaunch,
    repair: "quit HyperFlow and open it again"),
]

enum AlertEvent: Equatable {
  case activated
  case presented(AccessibilityRepair)
}

@MainActor
final class AlertRecord {
  var events: [AlertEvent] = []
  func alert() -> PermissionAlert {
    PermissionAlert(
      activate: { self.events.append(.activated) },
      present: { self.events.append(.presented($0)) })
  }
}

@MainActor
final class FakeLoginItem: LoginItemService {
  private(set) var status: LoginItemStatus
  let afterRegister: LoginItemStatus
  let refusal: String?
  private(set) var registers = 0
  private(set) var settingsOpened = 0

  init(_ status: LoginItemStatus, afterRegister: LoginItemStatus = .enabled, refusal: String? = nil)
  {
    self.status = status
    self.afterRegister = afterRegister
    self.refusal = refusal
  }

  struct Refused: Error, CustomStringConvertible {
    let description: String
  }

  func register() throws {
    registers += 1
    if let refusal { throw Refused(description: refusal) }
    status = afterRegister
  }

  func openLoginItemsSettings() { settingsOpened += 1 }
}

struct LoginItemRow: Sendable, CustomTestStringConvertible {
  let start: LoginItemStatus
  let afterRegister: LoginItemStatus
  let refusal: String?
  let expected: LoginItemOutcome
  let registers: Int
  let settingsOpened: Int
  var testDescription: String { "\(start), then \(afterRegister), refusal \(refusal ?? "none")" }
}

let loginItemRows: [LoginItemRow] = [
  LoginItemRow(
    start: .notRegistered, afterRegister: .enabled, refusal: nil, expected: .enabled,
    registers: 1, settingsOpened: 0),
  LoginItemRow(
    start: .notRegistered, afterRegister: .requiresApproval, refusal: nil,
    expected: .requiresApproval, registers: 1, settingsOpened: 1),
  LoginItemRow(
    start: .notRegistered, afterRegister: .enabled, refusal: "Operation not permitted",
    expected: .failed(reason: "Operation not permitted"), registers: 1, settingsOpened: 0),
  LoginItemRow(
    start: .enabled, afterRegister: .enabled, refusal: nil, expected: .enabled, registers: 0,
    settingsOpened: 0),
  LoginItemRow(
    start: .requiresApproval, afterRegister: .enabled, refusal: nil, expected: .requiresApproval,
    registers: 0, settingsOpened: 1),
  LoginItemRow(
    start: .notFound, afterRegister: .enabled, refusal: nil, expected: .notFound, registers: 0,
    settingsOpened: 0),
  LoginItemRow(
    start: .notRegistered, afterRegister: .notRegistered, refusal: nil,
    expected: .failed(
      reason: "macOS still reports HyperFlow as not registered after register()"),
    registers: 1, settingsOpened: 0),
]

let everyLoginItemStatus: [LoginItemStatus] = [
  .notRegistered, .enabled, .requiresApproval, .notFound,
]

@Suite("AppStates")
@MainActor
struct AppStatesTests {
  @Test("each Accessibility row reads one of the four states", arguments: accessibilityRows)
  func accessibilityStates(row: AccessibilityRow) async {
    let reads = TrustReads([row.launch, row.now])
    let state = await permission(reads, readsWindows: row.readsWindows).state()
    #expect(state == row.expected, "\(rerun)")
  }

  @Test("each state answers its own name on the app socket", arguments: accessibilityRows)
  func accessibilityAnswer(row: AccessibilityRow) async throws {
    let expectedName: [AccessibilityState: String] = [
      .granted: "granted", .denied: "denied", .trustedButBlind: "trusted-but-blind",
      .unknownUntilRelaunch: "unknown-until-relaunch",
    ]
    let (answers, root) = try accessibilityAnswers(
      TrustReads([row.launch, row.now]), readsWindows: row.readsWindows)
    defer { try? FileManager.default.removeItem(atPath: root) }
    let answer = fields(await answers.answer(to: #"{"v":1,"request":"accessibility"}"#))
    #expect(answer["accessibility"] as? String == expectedName[row.expected], "\(rerun)")
    #expect(answer["ok"] as? Bool == true, "\(rerun)")
    #expect(answer["test"] as? Bool == false, "\(rerun)")
  }

  @Test("a trust change while running holds unknown until relaunch, even when trust returns")
  func trustChangeWhileRunning() async throws {
    let reads = TrustReads([false, false, true, false])
    let (answers, root) = try accessibilityAnswers(reads)
    defer { try? FileManager.default.removeItem(atPath: root) }
    var seen: [String] = []
    for _ in 0..<3 {
      let answer = fields(await answers.answer(to: #"{"v":1,"request":"accessibility"}"#))
      seen.append(answer["accessibility"] as? String ?? "missing")
    }
    #expect(seen == ["denied", "unknown-until-relaunch", "unknown-until-relaunch"], "\(rerun)")
  }

  @Test("a trust change during the window read holds unknown until relaunch for the waiting call")
  func trustChangeDuringWindowRead() async {
    let (entered, enter) = AsyncStream<Void>.makeStream()
    let (release, letGo) = AsyncStream<Void>.makeStream()
    let reads = TrustReads([true, true, false])
    let windowReads = WindowReadCount()
    let reader = AccessibilityPermission(
      trusted: { reads.read() },
      readsWindows: { @Sendable @concurrent () async in
        guard windowReads.counted() == 1 else { return true }
        enter.yield()
        for await _ in release { break }
        return true
      })
    let first = Task { await reader.state() }
    for await _ in entered { break }
    let second = await reader.state()
    letGo.yield()
    #expect(second == .unknownUntilRelaunch, "\(rerun)")
    #expect(
      await first.value == .unknownUntilRelaunch,
      "the call waiting on the window read sees the change; \(rerun)")
  }

  @Test("every trust sequence: never granted on a false read, unknown once any read differs")
  func everyTrustSequence() async {
    for length in 1...5 {
      for bits in 0..<(1 << length) {
        let sequence = (0..<length).map { bits & (1 << $0) != 0 }
        let reads = TrustReads(sequence)
        let reader = permission(reads, readsWindows: nil)
        for (index, read) in sequence.enumerated().dropFirst() {
          let state = await reader.state()
          let changed = sequence[1...index].contains { $0 != sequence[0] }
          let expected: AccessibilityState =
            changed ? .unknownUntilRelaunch : (read ? .granted : .denied)
          #expect(state == expected, "sequence \(sequence) at read \(index); \(rerun)")
        }
      }
    }
  }

  @Test(
    "a refused press names the one repair and hands its state to the alert",
    arguments: refusedPressRows)
  func refusedPressNamesRepair(row: RefusedPressRow) async throws {
    var handed: [AccessibilityState] = []
    let (answers, root) = try accessibilityAnswers(
      TrustReads(row.script), readsWindows: row.readsWindows,
      whenPermissionMissing: { handed.append($0) })
    defer { try? FileManager.default.removeItem(atPath: root) }
    let press = fields(await answers.answer(to: pressRequest(config: root)))
    #expect(press["ok"] as? Bool == false, "\(row.state); \(rerun)")
    #expect(press["error"] as? String == "permission-missing", "\(row.state); \(rerun)")
    #expect(
      (press["reason"] as? String)?.contains("Repair: \(row.repair)") == true,
      "\(row.state) names its repair; \(rerun)")
    #expect(handed == [row.state], "the alert hears the refused state; \(rerun)")
  }

  @Test("the alert activates the app first and offers each repair once")
  func alertOncePerRepair() {
    let record = AlertRecord()
    let alert = record.alert()
    let offered: [AccessibilityState] = [
      .granted, .denied, .denied, .unknownUntilRelaunch, .trustedButBlind, .unknownUntilRelaunch,
      .granted,
    ]
    for state in offered { alert.offer(state) }
    #expect(
      record.events == [
        .activated, .presented(.allowInSettings),
        .activated, .presented(.reopen),
        .activated, .presented(.allowAgainInSettings),
      ], "\(rerun)")
  }

  @Test("AppLaunch wiring: trusted while the window read fails answers trusted-but-blind")
  func launchWiringReportsBlind() async throws {
    let root = try temporaryFolder()
    defer { try? FileManager.default.removeItem(atPath: root) }
    let record = AlertRecord()
    let answers = AppLaunch.requests(
      folders: testFolders(config: root, state: root), testMode: false,
      windowSystem: QuietWindowSystem(), trusted: { true },
      readsWindows: { @Sendable @concurrent () async in false }, alert: record.alert())
    let answer = fields(await answers.answer(to: #"{"v":1,"request":"accessibility"}"#))
    #expect(answer["accessibility"] as? String == "trusted-but-blind", "\(rerun)")
    let press = fields(await answers.answer(to: pressRequest(config: root)))
    #expect(press["error"] as? String == "permission-missing", "\(rerun)")
    #expect(
      record.events == [.activated, .presented(.allowAgainInSettings)],
      "the refused press offers its repair; \(rerun)")
  }

  @Test(
    "AppLaunch wiring: only a disabled Accessibility API reads as trusted-but-blind",
    arguments: [
      (AXError?.some(.apiDisabled), "trusted-but-blind"),
      (AXError?.some(.success), "granted"),
      (AXError?.some(.cannotComplete), "granted"),
      (AXError?.some(.invalidUIElement), "granted"),
      (AXError?.some(.noValue), "granted"),
      (AXError?.some(.failure), "granted"),
      (AXError?.none, "granted"),
    ])
  func launchWiringWindowRead(read: AXError?, expected: String) async throws {
    let root = try temporaryFolder()
    defer { try? FileManager.default.removeItem(atPath: root) }
    let answers = AppLaunch.requests(
      folders: testFolders(config: root, state: root), testMode: false,
      windowSystem: QuietWindowSystem(), trusted: { true },
      readsWindows: { @Sendable @concurrent () async in windowsReadable(after: read) },
      alert: AlertRecord().alert())
    let answer = fields(await answers.answer(to: #"{"v":1,"request":"accessibility"}"#))
    #expect(
      answer["accessibility"] as? String == expected,
      "window read \(read.map { String($0.rawValue) } ?? "with no frontmost app"); \(rerun)")
  }

  @Test(
    "AppLaunch wiring: app test mode changes no login item and shows no alert",
    arguments: [true, false])
  func launchWiringTestMode(testMode: Bool) async throws {
    let root = try temporaryFolder()
    defer { try? FileManager.default.removeItem(atPath: root) }
    let record = AlertRecord()
    let alert = record.alert()
    let answers = AppLaunch.requests(
      folders: testFolders(config: root, state: root), testMode: testMode,
      windowSystem: QuietWindowSystem(), trusted: { false },
      readsWindows: { @Sendable @concurrent () async in true }, alert: alert)
    let loginItem = FakeLoginItem(.notRegistered)
    let outcome = await AppLaunch.begin(
      testMode: testMode, answers: answers, loginItem: loginItem, alert: alert)
    let press = fields(await answers.answer(to: pressRequest(config: root)))
    #expect(press["error"] as? String == "permission-missing", "\(rerun)")
    if testMode {
      #expect(outcome == nil, "\(rerun)")
      #expect(loginItem.registers == 0, "no login item change in test mode; \(rerun)")
      #expect(loginItem.settingsOpened == 0, "\(rerun)")
      #expect(record.events.isEmpty, "no alert in test mode; \(rerun)")
    } else {
      #expect(outcome == .enabled, "\(rerun)")
      #expect(loginItem.registers == 1, "\(rerun)")
      #expect(
        record.events == [.activated, .presented(.allowInSettings)],
        "outside test mode the launch offers the repair once; \(rerun)")
    }
  }

  @Test("the login item registers only from not registered", arguments: loginItemRows)
  func loginItem(row: LoginItemRow) {
    let service = FakeLoginItem(row.start, afterRegister: row.afterRegister, refusal: row.refusal)
    #expect(startAtLogin(service) == row.expected, "\(rerun)")
    #expect(service.registers == row.registers, "register() calls; \(rerun)")
    #expect(service.settingsOpened == row.settingsOpened, "Login Items settings opens; \(rerun)")
  }

  @Test("every login item start: register() only from not registered, settings at most once")
  func everyLoginItemStart() {
    for start in everyLoginItemStatus {
      for after in everyLoginItemStatus {
        for refusal in [nil, "refused"] as [String?] {
          let service = FakeLoginItem(start, afterRegister: after, refusal: refusal)
          _ = startAtLogin(service)
          let label = "\(start) then \(after), refusal \(refusal ?? "none"); \(rerun)"
          #expect(service.registers == (start == .notRegistered ? 1 : 0), "\(label)")
          #expect(service.settingsOpened <= 1, "\(label)")
        }
      }
    }
  }

  @Test(
    "each Automation status reads one of the four states",
    arguments: [
      (Int32(0), AutomationState.granted),
      (Int32(-1743), AutomationState.denied),
      (Int32(-1744), AutomationState.notYetAsked),
      (Int32(-600), AutomationState.chromeNotRunning),
    ])
  func automationStates(status: Int32, expected: AutomationState) {
    #expect(AutomationState(determined: status) == expected, "\(rerun)")
  }

  @Test("an Automation status outside the four is no state", arguments: [Int32(-50), Int32(1)])
  func automationUnknown(status: Int32) {
    #expect(AutomationState(determined: status) == nil, "\(rerun)")
  }
}
