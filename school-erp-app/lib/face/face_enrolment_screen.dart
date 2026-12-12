import 'package:flutter/material.dart';

import '../theme.dart';
import '../widgets.dart';
import 'face_consent_sheet.dart';
import 'face_scan_screen.dart';
import 'face_status.dart';

/// Registering a face: consent, three poses, then wait for the office's yes.
///
/// Ported from the CRM app's `face_enrolment_screen.dart`.
///
/// ── Why three, and why three DIFFERENT angles ─────────────────────────────
/// A single front-on capture is compared, months later, against a face at the
/// gate in different light and at a slightly different angle. Similarity falls
/// off with pose far faster than it falls off between two different people,
/// so one pose produces the failure that kills trust in the feature: the right
/// person, refused. `submit_face_enrolment` refuses anything but front, left
/// and right, so this screen asks for one of each rather than counting to
/// three.
///
/// ── All three go up together ──────────────────────────────────────────────
/// Each photograph uploads as it is taken — the slow part, hidden between
/// shots — but the registration itself is one call at the end, so closing the
/// app after the second pose cannot leave a half-registration that looks
/// submitted and can never be approved.
///
/// ── It ends at "waiting", not at "done" ───────────────────────────────────
/// Nothing here approves anything. Somebody in the office with
/// `attendance:approve` — never the person whose face it is — has to look.
class FaceEnrolmentScreen extends StatefulWidget {
  const FaceEnrolmentScreen({
    super.key,
    required this.onCapture,
    required this.onSubmit,
  });

  /// Uploads one pose and returns it, or throws a `FaceCheckError` saying why
  /// not (unreadable, below the school's quality floor, no signal).
  final Future<FaceCapture> Function(FaceAngle angle, FaceScanResult scan) onCapture;

  /// Submits the finished set. Null when the server took it, or its reason.
  final Future<String?> Function(List<FaceCapture> captures) onSubmit;

  @override
  State<FaceEnrolmentScreen> createState() => _FaceEnrolmentScreenState();
}

class _FaceEnrolmentScreenState extends State<FaceEnrolmentScreen> {
  final List<FaceCapture> _captures = [];
  bool _consented = false;
  bool _busy = false;
  bool _submitted = false;
  String? _error;

  FaceAngle? get _next {
    for (final angle in FaceAngle.sequence) {
      if (!_captures.any((c) => c.angle == angle)) return angle;
    }
    return null;
  }

  Future<void> _capture(FaceAngle angle) async {
    // Consent before the first photograph and never after it. The sheet cannot
    // be dismissed by tapping outside, and the server refuses a registration
    // without a consent version — so skipping it fails loudly, not quietly.
    if (!_consented) {
      final agreed = await FaceConsentSheet.ask(context);
      if (!agreed || !mounted) return;
      _consented = true;
    }

    final scan = await Navigator.of(context).push<FaceScanResult>(
      MaterialPageRoute(
        builder: (_) => FaceScanScreen(
          title: angle.instruction,
          purpose: 'so your face can be registered',
          // Each photograph taken when the person says so. Letting the camera
          // decide made the side poses impossible to line up — turn your head
          // and the shutter fires before you have finished turning.
          autoCapture: false,
        ),
      ),
    );
    if (!mounted || scan == null) return;

    if (!scan.isOk) {
      setState(() => _error = '${scan.check.guidance}. Nothing was saved.');
      return;
    }

    setState(() {
      _busy = true;
      _error = null;
    });

    String? problem;
    FaceCapture? capture;
    try {
      capture = await widget.onCapture(angle, scan);
    } catch (e) {
      problem = e.toString();
    }
    if (!mounted) return;

    setState(() {
      _busy = false;
      if (capture == null) {
        _error = problem ?? 'That photo could not be saved. Try again.';
      } else {
        _captures.removeWhere((c) => c.angle == angle);
        _captures.add(capture);
      }
    });
  }

  Future<void> _submit() async {
    setState(() {
      _busy = true;
      _error = null;
    });

    // Front, left, right — the order the server's queue shows them in.
    final ordered = [
      for (final angle in FaceAngle.sequence)
        ..._captures.where((c) => c.angle == angle),
    ];
    final problem = await widget.onSubmit(List.unmodifiable(ordered));
    if (!mounted) return;

    setState(() {
      _busy = false;
      _submitted = problem == null;
      _error = problem;
    });
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final next = _next;

    return SRScaffold(
      header: const PageHead(
        title: 'Register your face',
        sub: 'Three photos, three angles',
        icon: Icons.face_outlined,
      ),
      children: _submitted
          ? [_waiting(context)]
          : [
              SRCard(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('One straight on, and one to each side',
                      style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 6),
                  Text(
                    'Three of the same pose would look thorough without making '
                    'the check any more reliable — and it is you who is refused '
                    'when it is wrong.',
                    style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    'Take your glasses off for these photos. Once your face is '
                    'approved you can add your glasses look from Face attendance.',
                    style: TextStyle(
                        fontSize: 12.5, height: 1.45, fontWeight: FontWeight.w600, color: c.ink),
                  ),
                ]),
              ),
              const SizedBox(height: 14),
              SRCard(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
                child: Column(children: [
                  for (final (i, angle) in FaceAngle.sequence.indexed) ...[
                    if (i > 0) Container(height: 1, color: c.hairline),
                    _AngleRow(
                      angle: angle,
                      done: _captures.any((x) => x.angle == angle),
                      isNext: angle == next,
                      onTap: _busy ? null : () => _capture(angle),
                    ),
                  ],
                ]),
              ),
              if (_error != null) ...[
                const SizedBox(height: 12),
                Text(
                  _error!,
                  style: TextStyle(fontSize: 12.5, height: 1.45, color: c.tone[Tone.destructive]),
                ),
              ],
              const SizedBox(height: 18),
              BrandButton(
                _busy
                    ? 'Working…'
                    : next == null
                        ? 'Send for approval'
                        : 'Take all three first',
                icon: next == null && !_busy ? Icons.send_outlined : null,
                onTap: (next == null && !_busy) ? _submit : null,
              ),
              const SizedBox(height: 10),
              Text(
                'Somebody in the school office checks the photos before your face '
                'can be used to mark attendance. Nothing is approved here.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 11.5, height: 1.45, color: c.faint),
              ),
            ],
    );
  }

  Widget _waiting(BuildContext context) {
    final c = context.sr;
    return SRCard(
      padding: const EdgeInsets.fromLTRB(20, 24, 20, 20),
      child: Column(children: [
        NavChip(icon: Icons.hourglass_top_rounded, tone: Tone.info, size: 56, radius: 18),
        const SizedBox(height: 14),
        const Text('Sent for approval',
            style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700)),
        const SizedBox(height: 8),
        Text(
          'Somebody in the school office will check your photos. Until they '
          'do, mark your attendance the way you do now — this changes nothing '
          'about today.',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 13, height: 1.5, color: c.muted),
        ),
        const SizedBox(height: 20),
        BrandButton('Done', onTap: () => Navigator.of(context).pop(true)),
      ]),
    );
  }
}

class _AngleRow extends StatelessWidget {
  const _AngleRow({
    required this.angle,
    required this.done,
    required this.isNext,
    required this.onTap,
  });

  final FaceAngle angle;
  final bool done;
  final bool isNext;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 13),
        child: Row(children: [
          NavChip(
            icon: done ? Icons.check_rounded : Icons.person_outline,
            tone: done ? Tone.success : (isNext ? Tone.brand : Tone.neutral),
            size: 40,
            radius: 13,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(angle.label,
                  style: TextStyle(
                    fontSize: 14.5,
                    fontWeight: isNext ? FontWeight.w700 : FontWeight.w600,
                    color: c.ink,
                  )),
              const SizedBox(height: 2),
              Text(angle.instruction,
                  style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
            ]),
          ),
          const SizedBox(width: 8),
          // The next one is called out, so there is never a question about
          // which row to press.
          Pill(done ? 'Retake' : 'Take', tone: isNext ? Tone.brand : Tone.neutral),
        ]),
      ),
    );
  }
}
