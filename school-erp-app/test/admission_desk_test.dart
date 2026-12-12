import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/admission_data.dart';

/// The desk's pure logic: the pipeline filters, the derived analytics, and
/// the checks made before a record is sent.
AdmRecord _r(String id,
        {String status = 'enquiry',
        String? outcome,
        String? klass,
        String? source,
        String? gender,
        bool online = false,
        String? studentId,
        String created = '2026-11-20T09:00:00Z',
        String? updated}) =>
    AdmRecord({
      'id': id,
      'student_name': 'Child $id',
      'status': status,
      'outcome': outcome,
      'class_applied': klass,
      'source': source,
      'gender': gender,
      'submitted_online': online,
      'student_id': studentId,
      'created_at': created,
      'updated_at': updated ?? created,
    });

void main() {
  final now = DateTime(2026, 12, 8, 10);
  const today = '2026-12-08';

  final season = [
    _r('a', klass: 'Grade 1', source: 'walk-in', gender: 'Male'),
    _r('b', status: 'application', klass: 'Grade 1', source: 'referral', gender: 'Female', online: true),
    _r('c', status: 'confirmation', outcome: 'confirmed', studentId: 's-1', klass: 'Grade 2', source: 'walk-in'),
    _r('d', status: 'confirmation', outcome: 'rejected', klass: 'Grade 2', source: 'website'),
  ];

  group('AdmFilter', () {
    test('values in one question are ORed, questions are ANDed', () {
      const f = AdmFilter(classes: ['Grade 1', 'Grade 2'], sources: ['walk-in']);
      expect(season.where((r) => f.matches(r, const {}, today)).map((r) => r.id), ['a', 'c']);
    });

    test('undecided is its own outcome', () {
      const f = AdmFilter(outcome: 'none');
      expect(season.where((r) => f.matches(r, const {}, today)).map((r) => r.id), ['a', 'b']);
    });

    test('channel and search', () {
      expect(season.where((r) => const AdmFilter(channel: 'online').matches(r, const {}, today)).length, 1);
      expect(season.where((r) => const AdmFilter(query: 'child d').matches(r, const {}, today)).single.id, 'd');
    });

    test('overdue follow-ups ignore closed records', () {
      const f = AdmFilter(followUp: 'overdue');
      final next = {'a': '2026-12-01', 'c': '2026-12-01', 'b': '2026-12-09'};
      expect(season.where((r) => f.matches(r, next, today)).map((r) => r.id), ['a']);
    });
  });

  group('AdmAnalytics', () {
    test('counts conversion, outcomes and sources', () {
      final a = AdmAnalytics.of(season, {'a': '2026-12-01', 'b': today}, now);
      expect(a.total, 4);
      expect(a.converted, 1);
      expect(a.rate, 25);
      expect(a.undecided, 2);
      expect(a.overdue, 1);
      expect(a.dueToday, 1);
      final walkIn = a.sources.firstWhere((s) => s.name == 'Walk In');
      expect((walkIn.total, walkIn.converted, walkIn.rate), (2, 1, 50));
      expect(a.weekly.length, 12);
    });

    test('stalled records are the open ones that have not moved', () {
      final a = AdmAnalytics.of(season, const {}, now);
      expect(a.stalled.map((s) => s.$1.id).toSet(), {'a', 'b'});
    });
  });

  group('validate', () {
    test('needs a name and a way to reach the family', () {
      expect(AdmissionDesk.validate({'student_name': 'A'}), isNotNull);
      expect(AdmissionDesk.validate({'student_name': 'Asha'}), contains('phone number or an email'));
      expect(AdmissionDesk.validate({'student_name': 'Asha', 'phone': '12345'}), contains('10-digit'));
      expect(AdmissionDesk.validate({'student_name': 'Asha', 'phone': '9876543210'}), isNull);
      expect(AdmissionDesk.validate({'student_name': 'Asha', 'email': 'a@b.in'}), isNull);
    });

    test('refuses a birthday in the future', () {
      expect(AdmissionDesk.validate({'student_name': 'Asha', 'phone': '9876543210', 'dob': '2999-01-01'}),
          contains('future'));
    });
  });

  group('AdmExamResult', () {
    const papers = [
      AdmPaper(id: 'm', name: 'Maths', max: 50, pass: 18),
      AdmPaper(id: 'e', name: 'English', max: 50, pass: 18),
    ];

    test('a half-marked sheet is in progress, never a fail', () {
      expect(AdmExamResult.of(papers, const {}, const {}, requireEach: true).verdict, 'not_started');
      expect(AdmExamResult.of(papers, const {'m': 5}, const {}, requireEach: true).verdict, 'in_progress');
    });

    test('every paper must pass when the rule says so', () {
      final r = AdmExamResult.of(papers, const {'m': 45, 'e': 10}, const {}, requireEach: true);
      expect((r.verdict, r.failedPapers, r.percent), ('fail', 1, 55));
      expect(AdmExamResult.of(papers, const {'m': 45, 'e': 10}, const {}, requireEach: false).verdict, 'pass');
    });

    test('an overall percentage, and absent scores nothing', () {
      expect(AdmExamResult.of(papers, const {'m': 30, 'e': 30}, const {}, requireEach: false, passPercent: 70).verdict,
          'fail');
      final r = AdmExamResult.of(papers, const {'m': 40}, const {'e'}, requireEach: false);
      expect((r.verdict, r.obtained, r.entered), ('pass', 40, 2));
    });
  });
}
