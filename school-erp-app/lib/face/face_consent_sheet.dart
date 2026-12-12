import 'package:flutter/material.dart';

import '../theme.dart';
import '../widgets.dart';
import 'face_check.dart';

/// What somebody agrees to before their face is registered.
///
/// Ported from the CRM app. A full sheet rather than a checkbox on another
/// screen, and it cannot be dismissed by tapping outside: consent to biometric
/// processing is not a detail to be collected in passing — the DPDP Act wants
/// it specific and informed, and a tick box beside a Continue button is
/// neither. The agree button sits below the text, so reaching it means the
/// text has been on screen.
class FaceConsentSheet extends StatefulWidget {
  const FaceConsentSheet({super.key});

  /// Returns true if consent was given.
  static Future<bool> ask(BuildContext context) async {
    final agreed = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      isDismissible: false,
      enableDrag: false,
      backgroundColor: context.sr.card,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (_) => const FaceConsentSheet(),
    );
    return agreed ?? false;
  }

  @override
  State<FaceConsentSheet> createState() => _FaceConsentSheetState();
}

class _FaceConsentSheetState extends State<FaceConsentSheet> {
  bool _agreed = false;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;

    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.of(context).size.height * 0.88,
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  const NavChip(icon: Icons.face_outlined, size: 40, radius: 13),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      FaceConsent.title,
                      style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              Flexible(
                child: SingleChildScrollView(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      for (final point in FaceConsent.points)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 12),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Padding(
                                padding: const EdgeInsets.only(top: 3, right: 10),
                                child: Icon(Icons.check_circle_outline,
                                    size: 16, color: c.brandInk),
                              ),
                              Expanded(
                                child: Text(
                                  point,
                                  style: TextStyle(fontSize: 13.5, height: 1.45, color: c.ink),
                                ),
                              ),
                            ],
                          ),
                        ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 4),
              CheckboxListTile(
                value: _agreed,
                onChanged: (value) => setState(() => _agreed = value ?? false),
                controlAffinity: ListTileControlAffinity.leading,
                contentPadding: EdgeInsets.zero,
                title: Text(FaceConsent.agree,
                    style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
              ),
              const SizedBox(height: 8),
              // Dead until the box is ticked: nothing has been agreed to yet.
              BrandButton(
                'Continue',
                onTap: _agreed ? () => Navigator.of(context).pop(true) : null,
              ),
              const SizedBox(height: 8),
              SizedBox(
                width: double.infinity,
                child: TextButton(
                  onPressed: () => Navigator.of(context).pop(false),
                  child: Text('Not now', style: TextStyle(color: c.muted)),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
