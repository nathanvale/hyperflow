import Foundation

nonisolated public enum SlotLookup: Sendable, Equatable {
  case found(SlotEntry)
  case unknownSlot
  case configUnusable(reason: String)
}

nonisolated public enum SlotMapPick: Sendable, Equatable {
  case found(path: String, data: Data)
  case missing(path: String)
  case unreadable(path: String)
}

nonisolated private enum FileRead {
  case read(Data)
  case missing
  case unreadable
}

nonisolated private func readFile(_ path: String) -> FileRead {
  do {
    return .read(try Data(contentsOf: URL(fileURLWithPath: path)))
  } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
    return .missing
  } catch {
    return .unreadable
  }
}

nonisolated private let profileNameLimit = 32

nonisolated public func workProfileName(_ selectorText: String) -> String? {
  var scalars = selectorText.unicodeScalars
  if scalars.last == "\n" { scalars.removeLast() }
  let name = String(scalars)
  guard !name.isEmpty, name.unicodeScalars.count <= profileNameLimit else { return nil }
  return name.wholeMatch(of: /[a-z0-9]([a-z0-9]|-[a-z0-9]){0,31}/) == nil ? nil : name
}

nonisolated private func selectedWorkProfile(_ folders: StorageFolders) -> String? {
  guard
    let selector = folders.workProfileSelector,
    case .read(let data) = readFile(selector)
  else { return nil }
  return workProfileName(String(decoding: data, as: UTF8.self))
}

nonisolated private func pickSlotMap(in folder: String, name: String?) -> SlotMapPick? {
  let fileNames = (name.map { ["workspaces.\($0).json"] } ?? []) + ["workspaces.json"]
  for fileName in fileNames {
    let path = joined(folder, fileName)
    switch readFile(path) {
    case .read(let data): return .found(path: path, data: data)
    case .unreadable: return .unreadable(path: path)
    case .missing: continue
    }
  }
  return nil
}

nonisolated public func pickSlotMapFile(_ folders: StorageFolders) -> SlotMapPick {
  let name = selectedWorkProfile(folders)
  return pickSlotMap(in: folders.config, name: name)
    ?? pickSlotMap(in: folders.legacyConfig, name: name)
    ?? .missing(path: joined(folders.config, "workspaces.json"))
}

nonisolated public func lookUpSlot(_ slot: String, folders: StorageFolders) -> SlotLookup {
  switch pickSlotMapFile(folders) {
  case .missing(let path):
    return .configUnusable(reason: "The slot map file is missing: \(path).")
  case .unreadable(let path):
    return .configUnusable(reason: "The slot map file cannot be read: \(path).")
  case .found(let path, let data):
    switch slotMap(from: data) {
    case .unusable(let reason): return .configUnusable(reason: "\(path): \(reason)")
    case .slots(let slots): return slots[slot].map(SlotLookup.found) ?? .unknownSlot
    }
  }
}
