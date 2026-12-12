const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

async function run() {
  const { data, error } = await supabase
    .from('discipline_counseling_cases')
    .select('*, counselor:profiles!discipline_counseling_cases_counselor_id_fkey(full_name), student:students(first_name, last_name, class_name, section), incident:discipline_incidents(incident_no)')
    .limit(1);

  console.log("Error:", JSON.stringify(error, null, 2));
  console.log("Data:", data);
}

run();
