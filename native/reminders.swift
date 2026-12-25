// 撕啦和“提醒事项”之间的传话人：从标准输入读一段 JSON，办完把结果写到标准输出。
//   {"op":"status"}                      只看有没有权限，不弹窗
//   {"op":"ask","list":"撕啦"}            没问过就弹窗问，准了就建好列表
//   {"op":"pull","list":"撕啦"}           列表里现在有什么；列表不在了 items 为 null
//   {"op":"push","list":"撕啦","put":[…],"remove":[…]}  回 alarm：像闹钟一样响设成了没有，ok / none / fail
// 时区跟着环境变量 TZ，由叫它的人定：闹钟只存得下几点几分，读和写得在同一个时区里。
import EventKit
import Foundation

struct Put: Decodable { let key: String; let ref: String?; let title: String; let note: String; let due: Double; let alarm: Bool? }
struct Request: Decodable { let op: String; let list: String?; let put: [Put]?; let remove: [String]? }

func reply(_ object: [String: Any]) -> Never {
  FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: object))
  exit(0)
}
func fail(_ why: String) -> Never { reply(["error": why]) }

let store = EKEventStore()

func access() -> String {
  let s = EKEventStore.authorizationStatus(for: .reminder)
  if #available(macOS 14.0, *), s == .fullAccess { return "ok" }
  switch s {
  case .authorized: return "ok"
  case .notDetermined: return "ask"
  default: return "access"
  }
}

func requestAccess() {
  let wait = DispatchSemaphore(value: 0)
  if #available(macOS 14.0, *) { store.requestFullAccessToReminders { _, _ in wait.signal() } }
  else { store.requestAccess(to: .reminder) { _, _ in wait.signal() } }
  wait.wait()
}

/// 会同步到手机的账户。只存在本机的不算
func account() -> EKSource? {
  let synced = store.sources.filter { $0.sourceType == .calDAV || $0.sourceType == .exchange }
  if let cloud = synced.first(where: { $0.title.lowercased().contains("icloud") }) { return cloud }
  let usual = store.defaultCalendarForNewReminders()?.source
  return synced.first { $0.sourceIdentifier == usual?.sourceIdentifier }
}

func findList(_ name: String, in source: EKSource) -> EKCalendar? {
  store.calendars(for: .reminder).first { $0.title == name && $0.source.sourceIdentifier == source.sourceIdentifier }
}
func makeList(_ name: String, in source: EKSource) -> EKCalendar {
  let c = EKCalendar(for: .reminder, eventStore: store)
  c.title = name
  c.source = source
  c.cgColor = CGColor(red: 0.96, green: 0.77, blue: 0.13, alpha: 1)
  do { try store.saveCalendar(c, commit: true) } catch { fail("建不了列表：\(error.localizedDescription)") }
  return c
}

func fetch(_ predicate: NSPredicate) -> [EKReminder] {
  let wait = DispatchSemaphore(value: 0)
  var found: [EKReminder] = []
  store.fetchReminders(matching: predicate) { found = $0 ?? []; wait.signal() }
  wait.wait()
  return found
}

// ── 像闹钟一样响（“提醒事项”里的“紧急”）──
// 苹果没公开这个开关，只能找系统内部的 ReminderKit。每一步都先看有没有再用：哪天系统改了，就退回普通通知，不会崩。
@objc private protocol Kit {
  @objc(objectIDWithUUID:) func objectID(_ uuid: NSUUID) -> AnyObject?
  @objc(fetchReminderWithObjectID:error:) func fetch(_ id: AnyObject, _ error: NSErrorPointer) -> AnyObject?
  @objc(initWithStore:) func begin(_ store: AnyObject) -> AnyObject?
  @objc(updateReminder:) func change(_ reminder: AnyObject) -> AnyObject?
  @objc(urgentAlarmContext) func urgent() -> AnyObject?
  @objc(setIsUrgentStateEnabledForCurrentUser:) func setUrgent(_ on: Bool)
  @objc(saveSynchronouslyWithError:) func saveNow(_ error: NSErrorPointer) -> Bool
}
func kit(_ name: String, _ needs: Selector...) -> NSObject.Type? {
  guard dlopen("/System/Library/PrivateFrameworks/ReminderKit.framework/ReminderKit", RTLD_NOW) != nil,
    let c = NSClassFromString(name) as? NSObject.Type, needs.allSatisfy(c.instancesRespond) else { return nil }
  return c
}
var canRing: Bool {
  kit("REMReminder")?.responds(to: #selector(Kit.objectID)) == true && kit("REMStore", #selector(Kit.fetch)) != nil
    && kit("REMSaveRequest", #selector(Kit.begin), #selector(Kit.change), #selector(Kit.saveNow)) != nil
    && kit("REMReminderChangeItem", #selector(Kit.urgent)) != nil
    && kit("REMReminderUrgentAlarmContextChangeItem", #selector(Kit.setUrgent)) != nil
}
/// 刚存好的几条，设成响或不响。ok 都设成了，none 这台电脑或这个账户没有这回事，fail 没设成
func ring(_ want: [(ref: String, on: Bool)]) -> String {
  guard canRing, let reminders = kit("REMReminder") as AnyObject?, let store = kit("REMStore")?.init() as AnyObject?,
    let blank = kit("REMSaveRequest")?.perform(NSSelectorFromString("alloc"))?.takeUnretainedValue(),
    let request = blank.begin?(store) ?? nil else { return "none" }
  var all = true
  for x in want {
    guard let uuid = NSUUID(uuidString: x.ref), let id = reminders.objectID?(uuid) ?? nil else { all = false; continue }
    var found: AnyObject?
    for go in 0..<6 where found == nil { // 刚存进去的，那边可能要等一下才看得到
      if go > 0 { Thread.sleep(forTimeInterval: 0.2) }
      found = store.fetch?(id, nil) ?? nil
    }
    guard let reminder = found, let change = request.change?(reminder) ?? nil else { all = false; continue }
    guard let urgent = change.urgent?() ?? nil else { return "none" }
    urgent.setUrgent?(x.on)
  }
  return request.saveNow?(nil) == true && all ? "ok" : "fail"
}

let gregorian = Calendar(identifier: .gregorian)
/// 什么时候响：先看闹钟，再看到期时间。毫秒
func due(_ r: EKReminder) -> Double? {
  let at = r.alarms?.compactMap(\.absoluteDate).first ?? r.dueDateComponents.flatMap { gregorian.date(from: $0) }
  return at.map { ($0.timeIntervalSince1970 * 1000).rounded() }
}

guard let q = try? JSONDecoder().decode(Request.self, from: FileHandle.standardInput.readDataToEndOfFile()) else { fail("看不懂的请求") }
if q.op == "status" { reply(["access": access(), "alarm": canRing]) }
if q.op == "ask", access() == "ask" { requestAccess(); store.reset() }
guard access() == "ok" else { fail(access()) }
guard let source = account() else { fail("nocloud") }
let name = q.list ?? "撕啦"

switch q.op {
case "ask":
  if findList(name, in: source) == nil { _ = makeList(name, in: source) }
  reply(["who": source.title])

case "pull":
  guard let list = findList(name, in: source) else { reply(["items": NSNull()]) }
  let open = fetch(store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: [list]))
  let done = fetch(store.predicateForCompletedReminders(withCompletionDateStarting: Date(timeIntervalSinceNow: -30 * 86400), ending: nil, calendars: [list]))
  reply(["items": (open + done).map { r -> [String: Any] in
    ["ref": r.calendarItemIdentifier, "title": r.title ?? "", "due": due(r) ?? NSNull(), "done": r.isCompleted]
  }])

case "push":
  let list = findList(name, in: source) ?? makeList(name, in: source)
  let open = fetch(store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: [list]))
  var saved: [(put: Put, item: EKReminder)] = []
  do {
    for ref in q.remove ?? [] {
      if let r = store.calendarItem(withIdentifier: ref) as? EKReminder { try store.remove(r, commit: false) }
    }
    for p in q.put ?? [] {
      let at = Date(timeIntervalSince1970: p.due / 1000)
      let r = p.ref.flatMap { store.calendarItem(withIdentifier: $0) as? EKReminder }
        ?? open.first { $0.title == p.title && abs((due($0) ?? 0) - p.due) < 1000 } // 另一台电脑已经放上去了
        ?? EKReminder(eventStore: store)
      if r.calendar == nil { r.calendar = list }
      r.title = p.title
      r.notes = p.note.isEmpty ? nil : p.note
      r.dueDateComponents = gregorian.dateComponents(in: .current, from: at).trimmed
      r.alarms?.forEach(r.removeAlarm)
      r.addAlarm(EKAlarm(absoluteDate: at))
      try store.save(r, commit: false)
      saved.append((p, r))
    }
    try store.commit()
  } catch { fail("没存进“提醒事项”：\(error.localizedDescription)") }
  let rings = saved.compactMap { x in x.put.alarm.map { (ref: x.item.calendarItemIdentifier, on: $0) } }
  reply([
    "put": saved.map { x -> [String: Any] in ["key": x.put.key, "ref": x.item.calendarItemIdentifier, "due": due(x.item) ?? NSNull()] },
    "alarm": rings.isEmpty ? NSNull() : ring(rings),
  ])

default: fail("看不懂的请求")
}

extension DateComponents {
  /// 只留年月日时分秒，多余的字段“提醒事项”不认
  var trimmed: DateComponents {
    DateComponents(timeZone: timeZone, year: year, month: month, day: day, hour: hour, minute: minute, second: second)
  }
}
