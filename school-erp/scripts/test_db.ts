import { createClient } from '@supabase/supabase-js';
import * as fs from 'fs';
import * as path from 'path';

// Parse .env manually
try {
  const envPath = path.resolve(process.cwd(), '.env');
  const envContent = fs.readFileSync(envPath, 'utf-8');
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const splitIndex = trimmed.indexOf('=');
    if (splitIndex === -1) continue;
    const key = trimmed.substring(0, splitIndex).trim();
    const value = trimmed.substring(splitIndex + 1).trim().replace(/^['"]|['"]$/g, '');
    process.env[key] = value;
  }
} catch (e) {
  console.error('Could not load .env file:', e);
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

async function test() {
  const supabase = createClient(supabaseUrl, supabaseAnonKey);
  const { data: classes } = await supabase.from('classes').select('name');
  const { data: sections } = await supabase.from('sections').select('name');
  const { data: students } = await supabase.from('students').select('id');
  
  console.log('Classes count:', classes?.length);
  console.log('Sections count:', sections?.length);
  console.log('Students count:', students?.length);
}
test();
