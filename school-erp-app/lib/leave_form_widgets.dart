import 'package:flutter/material.dart';

import 'theme.dart';

/// The pieces the two leave forms share: the staff "My leave" screen
/// (`staff_screens3.dart`) and the family's "Leave" screen
/// (`parent_screens2.dart`).
///
/// Each file used to draw its own copy, and the copies had drifted into the
/// same faults: a From/To row whose third box (the day count) was a different
/// height from the two dates beside it, an "Attach" link 12 points tall, and
/// Withdraw/Cancel drawn either as full-size buttons or as bare text. One set
/// here keeps the two forms the same shape.

/// A date, as a tappable field rather than a button that says "Pick date".
///
/// Fixed minimum height, so two of them side by side always line up whatever
/// is written in them.
class LeaveDateField extends StatelessWidget {
  const LeaveDateField({
    super.key,
    required this.label,
    required this.value,
    required this.onTap,
  });

  final String label;

  /// What is chosen, already formatted. Null draws the prompt.
  final String? value;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final set = value != null;
    return Semantics(
      button: true,
      label: '$label, ${value ?? 'not chosen'}',
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(minHeight: 56),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
          decoration: BoxDecoration(
            color: c.canvas,
            borderRadius: BorderRadius.circular(13),
            border: Border.all(
                color: set ? c.brandSolid : c.hairline, width: set ? 1.5 : 1),
          ),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(label.toUpperCase(),
                  style: TextStyle(
                      fontSize: 9.5,
                      fontWeight: FontWeight.w700,
                      letterSpacing: 0.7,
                      color: c.faint)),
              const SizedBox(height: 3),
              Row(children: [
                Icon(Icons.calendar_today_outlined,
                    size: 14, color: set ? c.brandInk : c.faint),
                const SizedBox(width: 7),
                Flexible(
                  child: Text(value ?? 'Select date',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                          fontSize: 13.5,
                          fontWeight: FontWeight.w600,
                          color: set ? c.ink : c.faint)),
                ),
              ]),
            ],
          ),
        ),
      ),
    );
  }
}

/// From and To side by side — or one Date, for a half day.
class LeaveDateRow extends StatelessWidget {
  const LeaveDateRow({
    super.key,
    required this.single,
    required this.from,
    required this.to,
    required this.onFrom,
    required this.onTo,
  });

  /// A half day is one date, so there is no second box to fill in.
  final bool single;
  final String? from, to;
  final VoidCallback? onFrom, onTo;

  @override
  Widget build(BuildContext context) => Row(children: [
        Expanded(
          child: LeaveDateField(label: single ? 'Date' : 'From', value: from, onTap: onFrom),
        ),
        if (!single) ...[
          const SizedBox(width: 10),
          Expanded(child: LeaveDateField(label: 'To', value: to, onTap: onTo)),
        ],
      ]);
}

/// What the dates cost, in one strip under them.
///
/// It replaces a "— days" box squeezed in beside the two dates, which was a
/// different height from them and left no room for anything but the number.
class LeaveCostStrip extends StatelessWidget {
  const LeaveCostStrip({
    super.key,
    required this.text,
    this.detail,
    this.tone = Tone.brand,
    this.icon = Icons.event_available_outlined,
  });

  final String text;
  final String? detail;
  final Tone tone;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final neutral = tone == Tone.neutral;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: neutral ? c.canvas : c.toneBg[tone],
        borderRadius: BorderRadius.circular(12),
        border: neutral ? Border.all(color: c.hairline) : null,
      ),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Padding(
          padding: const EdgeInsets.only(top: 1),
          child: Icon(icon, size: 16, color: neutral ? c.faint : c.tone[tone]),
        ),
        const SizedBox(width: 9),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(text,
                style: TextStyle(
                    fontSize: 13,
                    height: 1.35,
                    fontWeight: neutral ? FontWeight.w500 : FontWeight.w700,
                    color: neutral ? c.muted : c.ink)),
            if (detail != null) ...[
              const SizedBox(height: 2),
              Text(detail!,
                  style: TextStyle(fontSize: 11.5, height: 1.35, color: c.muted)),
            ],
          ]),
        ),
      ]),
    );
  }
}

/// Full day, or one half of it — one segmented control.
///
/// Values are the screens' own three: `full`, `first`, `second`.
class LeaveSpanPicker extends StatelessWidget {
  const LeaveSpanPicker({super.key, required this.value, required this.onChanged});

  final String value;
  final ValueChanged<String> onChanged;

  static const _options = [
    ('full', 'Full day'),
    ('first', '1st half'),
    ('second', '2nd half'),
  ];

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: c.canvas,
        borderRadius: BorderRadius.circular(13),
        border: Border.all(color: c.hairline),
      ),
      child: Row(children: [
        for (final (key, label) in _options)
          Expanded(
            child: Semantics(
              button: true,
              selected: value == key,
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => onChanged(key),
                child: AnimatedContainer(
                  duration: const Duration(milliseconds: 140),
                  padding: const EdgeInsets.symmetric(vertical: 9),
                  decoration: BoxDecoration(
                    color: value == key ? c.card : Colors.transparent,
                    borderRadius: BorderRadius.circular(10),
                    boxShadow: value == key
                        ? [
                            BoxShadow(
                                blurRadius: 6,
                                offset: const Offset(0, 1),
                                color: c.brandSolid2.withValues(alpha: 0.12)),
                          ]
                        : null,
                  ),
                  child: Center(
                    child: Text(label,
                        style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w600,
                            color: value == key ? c.brandInk : c.muted)),
                  ),
                ),
              ),
            ),
          ),
      ]),
    );
  }
}

/// One kind of leave to choose, as a chip — with what is left of it, where
/// there is a number to say.
class LeaveKindChip extends StatelessWidget {
  const LeaveKindChip({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
    this.trailing,
  });

  final String label;
  final String? trailing;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Semantics(
      button: true,
      selected: selected,
      child: GestureDetector(
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(minHeight: 36),
          padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 8),
          decoration: BoxDecoration(
            gradient:
                selected ? LinearGradient(colors: [c.brandSolid, c.brandSolid2]) : null,
            color: selected ? null : c.canvas,
            borderRadius: BorderRadius.circular(999),
            border: Border.all(color: selected ? Colors.transparent : c.hairline),
          ),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            if (selected) ...[
              const Icon(Icons.check, size: 14, color: Colors.white),
              const SizedBox(width: 5),
            ],
            Flexible(
              child: Text(label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w600,
                      color: selected ? Colors.white : c.ink)),
            ),
            if (trailing != null) ...[
              const SizedBox(width: 6),
              Text(trailing!,
                  style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                      color: selected ? Colors.white70 : c.faint)),
            ],
          ]),
        ),
      ),
    );
  }
}

/// "Attach a document", as a control the size of a finger rather than a
/// 12-point link at the end of a label.
class LeaveAttachTile extends StatelessWidget {
  const LeaveAttachTile({
    super.key,
    required this.hint,
    required this.onTap,
    this.count = 0,
  });

  final String hint;

  /// How many are already chosen — the title changes to "Add another".
  final int count;

  /// Null while sending, or when the limit is reached.
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final enabled = onTap != null;
    return Semantics(
      button: true,
      enabled: enabled,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Opacity(
          opacity: enabled ? 1 : 0.55,
          child: Container(
            padding: const EdgeInsets.fromLTRB(10, 10, 12, 10),
            decoration: BoxDecoration(
              color: c.canvas,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: c.hairline),
            ),
            child: Row(children: [
              Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(
                  color: c.toneBg[Tone.brand],
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Icon(Icons.attach_file, size: 18, color: c.chipInk[Tone.brand]),
              ),
              const SizedBox(width: 11),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(count == 0 ? 'Attach a document' : 'Add another document',
                      style: TextStyle(
                          fontSize: 13.5, fontWeight: FontWeight.w600, color: c.ink)),
                  const SizedBox(height: 2),
                  Text(hint, style: TextStyle(fontSize: 11.5, height: 1.35, color: c.faint)),
                ]),
              ),
              const SizedBox(width: 8),
              Icon(Icons.add_circle_outline, size: 20, color: c.brandInk),
            ]),
          ),
        ),
      ),
    );
  }
}

/// A file chosen for an application that has not been sent yet.
class LeaveStagedFile extends StatelessWidget {
  const LeaveStagedFile({
    super.key,
    required this.name,
    required this.size,
    required this.onRemove,
  });

  final String name, size;
  final VoidCallback? onRemove;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      padding: const EdgeInsets.fromLTRB(11, 6, 4, 6),
      decoration: BoxDecoration(
        color: c.card,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: c.hairline),
      ),
      child: Row(children: [
        Icon(Icons.description_outlined, size: 16, color: c.faint),
        const SizedBox(width: 9),
        Expanded(
          child: Text(name,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 12.5, color: c.ink)),
        ),
        const SizedBox(width: 6),
        Text(size, style: TextStyle(fontSize: 11, color: c.faint)),
        IconButton(
          icon: const Icon(Icons.close, size: 17),
          color: c.tone[Tone.destructive],
          constraints: const BoxConstraints(minWidth: 40, minHeight: 40),
          padding: EdgeInsets.zero,
          tooltip: 'Remove $name',
          onPressed: onRemove,
        ),
      ]),
    );
  }
}

/// The one thing that can still be done to an application — Withdraw, or
/// Cancel leave — in a footer that sits in the same place on every card,
/// with a line saying when it is allowed.
class LeaveCardAction extends StatelessWidget {
  const LeaveCardAction({
    super.key,
    required this.note,
    required this.label,
    required this.icon,
    required this.onTap,
  });

  final String note, label;
  final IconData icon;

  /// Null while the action is in flight.
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final ink = c.tone[Tone.destructive]!;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const SizedBox(height: 12),
      Container(height: 1, color: c.hairline),
      const SizedBox(height: 10),
      Row(children: [
        Expanded(
          child: Text(note, style: TextStyle(fontSize: 11.5, height: 1.35, color: c.faint)),
        ),
        const SizedBox(width: 10),
        Semantics(
          button: true,
          enabled: onTap != null,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: onTap,
            child: Opacity(
              opacity: onTap == null ? 0.55 : 1,
              child: Container(
                constraints: const BoxConstraints(minHeight: 38),
                padding: const EdgeInsets.symmetric(horizontal: 13),
                decoration: BoxDecoration(
                  color: c.toneBg[Tone.destructive],
                  borderRadius: BorderRadius.circular(11),
                ),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  Icon(icon, size: 15, color: ink),
                  const SizedBox(width: 6),
                  Text(label,
                      style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: ink)),
                ]),
              ),
            ),
          ),
        ),
      ]),
    ]);
  }
}

/// A quoted decision, full width under the application it answers.
class LeaveDecisionNote extends StatelessWidget {
  const LeaveDecisionNote({super.key, required this.title, required this.note, required this.tone});

  final String title, note;
  final Tone tone;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 11),
      decoration: BoxDecoration(
        color: c.canvas,
        borderRadius: BorderRadius.circular(12),
        border: Border(left: BorderSide(color: c.tone[tone]!, width: 3)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(title,
            style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: c.tone[tone])),
        const SizedBox(height: 4),
        Text('“$note”', style: TextStyle(fontSize: 12.5, height: 1.45, color: c.ink)),
      ]),
    );
  }
}

/// A short notice inside a form — a clash, or the server's refusal.
class LeaveNotice extends StatelessWidget {
  const LeaveNotice({super.key, required this.text, required this.tone, required this.icon});

  final String text;
  final Tone tone;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(11),
      decoration: BoxDecoration(
        color: c.toneBg[tone],
        borderRadius: BorderRadius.circular(12),
        border: Border(left: BorderSide(color: c.tone[tone]!, width: 3)),
      ),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Icon(icon, size: 16, color: c.tone[tone]),
        const SizedBox(width: 9),
        Expanded(
          child: Text(text, style: TextStyle(fontSize: 12.5, height: 1.45, color: c.ink)),
        ),
      ]),
    );
  }
}
