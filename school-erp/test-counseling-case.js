require('dotenv').config({ path: '.env.local' });
const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

async function test() {
  const { data: cases } = await supabase.from('discipline_counseling_cases').select('id').limit(1);
  if (!cases || cases.length === 0) {
    console.log("No cases found in DB");
    return;
  }
  
  const id = cases[0].id;
  console.log("Testing with ID:", id);
  
  const { data, error } = await supabase
    .from('discipline_counseling_cases')
    .select('*, counselor:profiles!discipline_counseling_cases_counselor_id_fkey(full_name), student:students(first_name, last_name, class_name, section), incident:discipline_incidents(incident_no)')
    .eq('id', id)
    .single();
    
  console.log("Error:", error);
  console.log("Data:", data);
}
test();
