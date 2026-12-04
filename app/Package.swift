// swift-tools-version: 6.2
import PackageDescription

let everyTarget: [SwiftSetting] = [
  .treatAllWarnings(as: .error),
  .enableUpcomingFeature("NonisolatedNonsendingByDefault"),
  .strictMemorySafety(),
]

let package = Package(
  name: "HyperFlowKit",
  platforms: [.macOS(.v15)],
  products: [
    .library(name: "HyperFlowApp", targets: ["HyperFlowApp"])
  ],
  targets: [
    .target(name: "PressRules", swiftSettings: everyTarget),
    .target(
      name: "WindowNumber",
      cSettings: [.treatAllWarnings(as: .error)]
    ),
    .target(
      name: "NativeWindowSystem",
      dependencies: ["PressRules", "WindowNumber"],
      swiftSettings: everyTarget
    ),
    .target(
      name: "HyperFlowApp",
      dependencies: ["PressRules", "NativeWindowSystem"],
      swiftSettings: everyTarget + [.defaultIsolation(MainActor.self)]
    ),
    .testTarget(
      name: "HyperFlowAppTests",
      dependencies: ["HyperFlowApp", "NativeWindowSystem", "PressRules"],
      swiftSettings: everyTarget
    ),
  ],
  swiftLanguageModes: [.v6]
)
