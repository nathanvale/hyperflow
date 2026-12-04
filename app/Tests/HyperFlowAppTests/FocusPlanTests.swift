import PressRules
import Testing

let apps = [[], ["TextEdit"], ["Finder"], ["Google Chrome"], ["TextEdit", "Notes"]]
let groupings: [String?] = [nil, "chrome-profiles"]
let fronts: [String?] = [nil, "TextEdit", "Finder", "Terminal"]
let processNames: [String?] = [nil, "TextEdit", "Code"]

@Suite("FocusPlan")
struct FocusPlanTests {
  @Test(
    "every slot reading is served only as one activation of a running, unfocused, ungrouped single app other than Finder or Google Chrome, with no process name of its own",
    arguments: apps, groupings)
  func everyReading(apps: [String], grouping: String?) {
    for (front, processName) in fronts.flatMap({ front in processNames.map { (front, $0) } }) {
      for running in [true, false] {
        let plan = planFocus(
          SlotReading(
            apps: apps, grouping: grouping, processName: processName, frontmost: front,
            running: running))
        let servable =
          apps.count == 1 && grouping == nil && apps[0] != "Finder" && apps[0] != "Google Chrome"
          && running && front != apps[0] && (processName == nil || processName == apps[0])
        if servable {
          #expect(plan == .steps([.activate(app: apps[0])]))
        } else if case .steps = plan {
          Issue.record(
            "planned steps for \(apps) \(String(describing: grouping)) \(String(describing: processName)) \(String(describing: front)) \(running)"
          )
        }
      }
    }
  }
}
