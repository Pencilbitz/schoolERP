const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');
const path = require('path');

// Manually parse .env
const envPath = path.join(__dirname, '..', '.env');
const envContent = fs.readFileSync(envPath, 'utf8');
const envVars = {};
envContent.split('\n').forEach((line) => {
  const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
  if (match) {
    const key = match[1];
    let val = match[2] || '';
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    if (val.startsWith("'") && val.endsWith("'")) val = val.slice(1, -1);
    envVars[key] = val;
  }
});

const supabase = createClient(
  envVars.NEXT_PUBLIC_SUPABASE_URL,
  envVars.SUPABASE_SERVICE_ROLE_KEY
);

async function run() {
  const categoryId = '605b0f2c-1712-47d9-b507-7ec971baa8a0'; // Custom Report Category ID

  // 1. Update 4.1 report
  console.log('Updating 4.1 Custom Student List Report...');
  const { data: updateData, error: updateErr } = await supabase
    .from('student_reports')
    .update({
      title: 'Custom Student List Report',
      description: 'Filter students dynamically by gender, status, admission date, and custom tags.',
      code: '4.1',
      sort_order: 1
    })
    .eq('report_key', 'custom-student-filter-report');

  if (updateErr) {
    console.error('Update 4.1 error:', updateErr);
  } else {
    console.log('Update 4.1 success');
  }

  // 2. Insert/Upsert 4.2 report
  console.log('Upserting 4.2 Student Custom Report...');
  const { data: insertData, error: insertErr } = await supabase
    .from('student_reports')
    .upsert({
      category_id: categoryId,
      report_key: 'student-custom-report',
      code: '4.2',
      title: 'Student Custom Report',
      description: 'Tailor reports to specific needs with custom student reports and lists, enabling personalized analysis and reporting for diverse student demographics.',
      query_type: 'student_custom_report',
      sort_order: 2,
      is_active: true
    }, { onConflict: 'report_key' });

  if (insertErr) {
    console.error('Upsert 4.2 error:', insertErr);
  } else {
    console.log('Upsert 4.2 success');
  }
}

run();
