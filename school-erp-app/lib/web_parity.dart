/// Whether the phone may offer things the web application does not.
///
/// On 2026-12-22 the product owner asked for the app to carry only the
/// features the web application has, with every other option hidden. They are
/// hidden behind this one switch rather than deleted, so any of them can come
/// back without rewriting it: search the code for `appOnlyExtras` to find
/// each one, or build with `--dart-define=APP_ONLY_EXTRAS=true` to bring them
/// all back at once.
///
/// What it hides, family side:
///   * Transport: today's trip card with the crew's phone numbers
///   * Help Desk: the "Asked most often" list (fixed text, not the school's)
///   * Calendar: the 8:00 and 9:00 reminders the phone placed by itself
///   * Leave: the half-day choice
///   * Notices: the bookmark and "Mark unread"
///   * Alerts: "Clear the list"
///   * Profile: the Appearance row, the Guardians card and the
///     phone-only Chat notification switch
///   * Forms: opening a file already attached to an answer
///   * Home: the Bus figure
///   * the "date sheet published" alert the phone raised by itself
///
/// Staff side:
///   * Messages and Notices: "Hold it back" on a scheduled message
///   * Transport: the bus register for a driver or attendant who has no
///     `transport` grant (the web asks for the grant)
///   * Front desk: the phone-only "Visitor in" alert after a check-in
///
/// `bool.fromEnvironment`, the way Flutter's own `kReleaseMode` is written, so
/// the analyzer does not treat every guarded branch as dead code.
const bool appOnlyExtras = bool.fromEnvironment('APP_ONLY_EXTRAS');
