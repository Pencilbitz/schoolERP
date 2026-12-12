import { createClient } from '@supabase/supabase-js';


const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

async function addStudent() {
  // Get the DEMO01 school ID
  const { data: schools, error: schoolErr } = await supabase
    .from('schools')
    .select('id, code')
    .limit(1);

  if (schoolErr || !schools?.length) {
    console.error('Error fetching school', schoolErr);
    return;
  }
  
  const school = schools[0];
  console.log('Using school:', school.code);

  const studentId = 'e2b5b8d2-4573-40e8-8a8b-4b11f42a1234';

  const { data, error } = await supabase
    .from('students')
    .insert({
      id: studentId,
      school_id: school.id,
      first_name: 'John',
      last_name: 'Doe',
      admission_no: 'ADM1001',
      class_name: 'Grade 10',
      section: 'A',
      dob: '2010-05-15',
      gender: 'Male',
      religion: 'None',
      blood_group: 'O+',
      category: 'General',
      is_active: true
    })
    .select();

  if (error) {
    if (error.code === '23505') {
       console.log("Student John Doe already exists!");
    } else {
      console.error('Error inserting student:', error);
    }
  } else {
    console.log('Successfully inserted student:', data[0]);
  }
}

addStudent();
