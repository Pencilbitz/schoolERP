const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

async function run() {
  console.log('Fetching school, student, and counselor...');
  
  // Get a school
  const { data: schools, error: schoolErr } = await supabase.from('schools').select('id').limit(1);
  if (schoolErr || !schools.length) return console.error('School fetch failed:', schoolErr);
  const schoolId = schools[0].id;

  // Get a student
  const { data: students, error: studentErr } = await supabase.from('students').select('id, first_name, last_name').eq('school_id', schoolId).limit(2);
  if (studentErr || students.length < 2) return console.error('Need at least 2 students in DB:', studentErr);

  // Get a counselor (profile)
  const { data: profiles, error: profileErr } = await supabase.from('profiles').select('id, full_name').limit(1);
  if (profileErr || !profiles.length) return console.error('Profile fetch failed:', profileErr);
  const counselorId = profiles[0].id;

  console.log('Inserting 2 counseling cases...');
  
  const { data: cases, error: caseErr } = await supabase.from('discipline_counseling_cases').insert([
    {
      school_id: schoolId,
      case_no: 'CC-2026-0001',
      student_id: students[0].id,
      counselor_id: counselorId,
      referral_type: 'self_referral',
      status: 'open',
      opened_at: new Date().toISOString()
    },
    {
      school_id: schoolId,
      case_no: 'CC-2026-0002',
      student_id: students[1].id,
      counselor_id: counselorId,
      referral_type: 'incident_referral',
      status: 'follow_up',
      opened_at: new Date(Date.now() - 86400000).toISOString()
    }
  ]).select();

  if (caseErr) return console.error('Case insert failed:', caseErr);

  console.log('Inserting sessions and follow-ups...');

  // Insert session for case 1
  await supabase.from('discipline_counseling_sessions').insert({
    school_id: schoolId,
    case_id: cases[0].id,
    created_by: counselorId,
    session_date: new Date().toISOString(),
    duration_minutes: 45,
    topics: ['Academic Stress', 'Time Management'],
    observations: 'Student is feeling overwhelmed with upcoming exams.',
    notes: '<p>Discussed schedule planning and breathing exercises.</p>',
    follow_up_plan: 'Check in next week to see if the new schedule helps.'
  });

  // Insert follow-up for case 2
  await supabase.from('discipline_counseling_followups').insert({
    school_id: schoolId,
    case_id: cases[1].id,
    counselor_id: counselorId,
    follow_up_date: new Date(Date.now() + 86400000 * 2).toISOString(),
    purpose: 'Check progress on behavioral plan',
    status: 'upcoming',
    created_by: counselorId
  });

  console.log('Test data inserted successfully!');
}

run();
