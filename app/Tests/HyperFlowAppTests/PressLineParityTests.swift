import Foundation
import HyperFlowApp
import Testing

struct Activation: Decodable, Sendable, CustomTestStringConvertible {
  let name: String
  let app: String
  let line: String
  var testDescription: String { name }
}

struct PressLineParity: Decodable {
  let activations: [Activation]
}

let pressLineParity: PressLineParity = {
  let tests = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent()
    .deletingLastPathComponent().deletingLastPathComponent()
    .appendingPathComponent("tests/press-line-parity.json")
  guard
    let data = try? Data(contentsOf: tests),
    let parity = try? JSONDecoder().decode(PressLineParity.self, from: data)
  else { return PressLineParity(activations: []) }
  return parity
}()

@Suite("PressLineParity", .serialized)
@MainActor
struct PressLineParityTests {
  @Test("the shared press line cases loaded")
  func loaded() {
    #expect(pressLineParity.activations.count > 2)
  }

  @Test("the app answers the line the CLI prints", arguments: pressLineParity.activations)
  func answers(item: Activation) async throws {
    let root = try temporaryFolder()
    defer { try? FileManager.default.removeItem(atPath: root) }
    let map = ["workspaces": ["1": ["apps": [item.app]]]]
    try JSONSerialization.data(withJSONObject: map).write(
      to: URL(fileURLWithPath: root + "/workspaces.json"))
    let answers = AppSocketRequests(
      folders: testFolders(config: root, state: root), testMode: false,
      windowSystem: QuietWindowSystem(), trusted: { true })
    let press = fields(await answers.answer(to: #"{"v":1,"request":"press","slot":"1"}"#))
    #expect(press["ok"] as? Bool == true)
    #expect(press["line"] as? String == item.line)
  }
}
