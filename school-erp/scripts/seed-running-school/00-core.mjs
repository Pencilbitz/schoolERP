/**
 * Stage 0 — the school itself, across two academic years.
 *
 * Builds everything the module stages hang off:
 *
 *   2025-2026  run to completion. Classes, sections, subject mappings, ~360
 *              children, a handful who left mid-year with a TC, and Grade 10
 *              passing out at the end of it.
 *   2026-2027  the year the school is in now. Every remaining child promoted
 *              through the real `promote_students` RPC (so `promotion_runs`,
 *              lineage and the "already promoted" flags are the product's own),
 *              a fresh Nursery intake and a few mid-stream joiners, sections and
 *              roll numbers re-assigned, a full weekly timetable.
 *
 * Staff, logins, departments, houses, periods, subjects, guardians and the
 * holiday calendar for both years come with it.
 *
 * Re-runnable: each step checks whether its rows already exist and skips if so,
 * so a run that failed half-way can simply be started again.
 *
 *   node scripts/seed-running-school/00-core.mjs
 */
import {
  AS_OF,
  LOGINS,
  MAIL_DOMAIN,
  PASSWORD,
  SCHOOL_CODE,
  YEARS,
  addDays,
  banner,
  countFor,
  db,
  getSchool,
  insertMany,
  must,
  near,
  rng,
  selectAll,
  signOutHere,
  signedIn,
} from './lib.mjs';

/* -------------------------------------------------------------------------- */
/* The shape of the school                                                     */
/* -------------------------------------------------------------------------- */

// size = children on the 2025-2026 roll. Sections are kept the same both years.
const CLASSES = [
  { name: 'Nursery', type: 'Pre-Primary', level: 'pre', sections: ['A'], size: 18 },
  { name: 'LKG', type: 'Pre-Primary', level: 'pre', sections: ['A'], size: 20 },
  { name: 'UKG', type: 'Pre-Primary', level: 'pre', sections: ['A', 'B'], size: 26 },
  { name: 'Grade 1', type: 'Primary', level: 'primary', sections: ['A', 'B'], size: 30 },
  { name: 'Grade 2', type: 'Primary', level: 'primary', sections: ['A', 'B'], size: 30 },
  { name: 'Grade 3', type: 'Primary', level: 'primary', sections: ['A', 'B'], size: 32 },
  { name: 'Grade 4', type: 'Primary', level: 'primary', sections: ['A', 'B'], size: 28 },
  { name: 'Grade 5', type: 'Primary', level: 'primary', sections: ['A', 'B'], size: 30 },
  { name: 'Grade 6', type: 'Middle', level: 'middle', sections: ['A', 'B'], size: 30 },
  { name: 'Grade 7', type: 'Middle', level: 'middle', sections: ['A', 'B'], size: 28 },
  { name: 'Grade 8', type: 'Middle', level: 'middle', sections: ['A', 'B'], size: 30 },
  { name: 'Grade 9', type: 'Secondary', level: 'secondary', sections: ['A', 'B'], size: 28 },
  { name: 'Grade 10', type: 'Secondary', level: 'secondary', sections: ['A', 'B'], size: 26 },
];
const classIndex = (name) => CLASSES.findIndex((c) => c.name === name);
const levelGroup = (level) => (level === 'pre' ? 'pre' : level === 'primary' ? 'primary' : 'upper');

const SUBJECTS = [
  ['English', 'ENG', 'language'],
  ['Hindi', 'HIN', 'language'],
  ['Kannada', 'KAN', 'language'],
  ['Mathematics', 'MATH', 'core'],
  ['Environmental Studies', 'EVS', 'core'],
  ['Science', 'SCI', 'core'],
  ['Social Science', 'SST', 'core'],
  ['Computer Science', 'CS', 'core'],
  ['General Knowledge', 'GK', 'non_scholastic'],
  ['Art & Craft', 'ART', 'co_scholastic'],
  ['Music', 'MUS', 'co_scholastic'],
  ['Physical Education', 'PE', 'co_scholastic'],
];

// Weekly periods per subject, 42 a week (7 a day, Monday to Saturday). In
// Grades 9-10 Hindi and Kannada are the second-language choice and run in the
// same five slots, so each child takes one of them.
const PLAN = {
  pre: { ENG: 10, MATH: 10, EVS: 8, ART: 10, MUS: 4 },
  primary: { ENG: 7, HIN: 5, KAN: 3, MATH: 7, EVS: 6, CS: 3, GK: 3, ART: 3, PE: 3, MUS: 2 },
  middle: { ENG: 6, HIN: 5, KAN: 3, MATH: 7, SCI: 7, SST: 6, CS: 3, GK: 2, ART: 1, PE: 2 },
  secondary: { ENG: 6, HIN: 5, KAN: 5, MATH: 8, SCI: 8, SST: 7, CS: 3, PE: 3, ART: 2 },
};
const ELECTIVE = new Set(['HIN', 'KAN']); // only in secondary

const PERIODS = [
  ['Period 1', '08:45', '09:25', false],
  ['Period 2', '09:25', '10:05', false],
  ['Short Break', '10:05', '10:20', true],
  ['Period 3', '10:20', '11:00', false],
  ['Period 4', '11:00', '11:40', false],
  ['Lunch Break', '11:40', '12:20', true],
  ['Period 5', '12:20', '13:00', false],
  ['Period 6', '13:00', '13:40', false],
  ['Period 7', '13:40', '14:20', false],
];

const HOUSES = [
  ['Ruby', 'RUB', '#e11d48', 'Courage above all'],
  ['Emerald', 'EMR', '#059669', 'Grow in wisdom'],
  ['Sapphire', 'SAP', '#2563eb', 'Depth and calm'],
  ['Topaz', 'TOP', '#d97706', 'Shine together'],
];

const DEPARTMENTS = {
  Academics: ['Principal', 'Vice Principal', 'Senior Teacher', 'Teacher', 'Pre-Primary Teacher', 'Art Teacher', 'Music Teacher', 'Physical Education Teacher'],
  Administration: ['Office Manager', 'Receptionist', 'Office Assistant'],
  Accounts: ['Accountant', 'Accounts Assistant'],
  Library: ['Librarian'],
  Transport: ['Transport Incharge', 'Driver', 'Bus Attendant'],
  Sports: ['Sports Coach'],
  'Health & Wellness': ['School Nurse', 'Counsellor'],
  'Support Services': ['Lab Assistant', 'Housekeeping', 'Security Guard'],
};

const T = (subjects, levels, extra = {}) => ({ subjects, levels, ...extra });

// [first, last, gender, department, designation, joined, salary, qualification, teaching]
const STAFF = [
  ['Lakshmi', 'Narayan', 'F', 'Academics', 'Principal', '2012-06-01', 95000, 'M.Sc., M.Ed.', T([], [], { login: 'principal' })],
  ['Ramesh', 'Hegde', 'M', 'Academics', 'Vice Principal', '2013-06-01', 72000, 'M.Sc. (Mathematics), B.Ed.', T(['MATH'], ['upper'])],
  ['Shalini', 'Rao', 'F', 'Academics', 'Pre-Primary Teacher', '2017-06-01', 28000, 'B.A., NTT', T(['ENG', 'MATH', 'EVS', 'ART'], ['pre'])],
  ['Pooja', 'Shetty', 'F', 'Academics', 'Pre-Primary Teacher', '2019-06-01', 26000, 'B.Com., NTT', T(['ENG', 'MATH', 'EVS', 'ART'], ['pre'])],
  ['Anjali', 'Bhat', 'F', 'Academics', 'Pre-Primary Teacher', '2020-06-01', 25000, 'B.A., Montessori Diploma', T(['ENG', 'MATH', 'EVS', 'ART'], ['pre'])],
  ['Kavya', 'Murthy', 'F', 'Academics', 'Pre-Primary Teacher', '2022-06-01', 24000, 'B.Sc., NTT', T(['ENG', 'MATH', 'EVS', 'ART'], ['pre'])],
  ['Sarah', 'Thomas', 'F', 'Academics', 'Senior Teacher', '2014-06-01', 48000, 'M.A. (English), B.Ed.', T(['ENG', 'GK'], ['primary'])],
  ['Neha', 'Kapoor', 'F', 'Academics', 'Teacher', '2019-06-01', 36000, 'B.A. (English), B.Ed.', T(['ENG', 'GK'], ['primary'])],
  ['Rohit', 'Menon', 'M', 'Academics', 'Senior Teacher', '2015-06-01', 50000, 'M.A. (English), B.Ed.', T(['ENG'], ['upper'])],
  ['Priya', 'Iyer', 'F', 'Academics', 'Teacher', '2018-06-01', 42000, 'M.A. (English Literature), B.Ed.', T(['ENG'], ['upper'])],
  ['Sunita', 'Sharma', 'F', 'Academics', 'Senior Teacher', '2013-06-01', 47000, 'M.A. (Hindi), B.Ed.', T(['HIN'], ['primary', 'upper'])],
  ['Manoj', 'Pandey', 'M', 'Academics', 'Teacher', '2018-06-01', 40000, 'M.A. (Hindi), B.Ed.', T(['HIN'], ['upper', 'primary'])],
  ['Rekha', 'Verma', 'F', 'Academics', 'Teacher', '2021-06-01', 34000, 'B.A. (Hindi), B.Ed.', T(['HIN'], ['primary', 'upper'])],
  ['Manjunath', 'Gowda', 'M', 'Academics', 'Teacher', '2016-06-01', 41000, 'M.A. (Kannada), B.Ed.', T(['KAN'], ['primary', 'upper'])],
  ['Shwetha', 'Kulkarni', 'F', 'Academics', 'Teacher', '2020-06-01', 35000, 'B.A. (Kannada), B.Ed.', T(['KAN'], ['primary', 'upper'])],
  ['Deepa', 'Nair', 'F', 'Academics', 'Teacher', '2017-06-01', 39000, 'B.Sc. (Mathematics), B.Ed.', T(['MATH'], ['primary'], { login: 'teacher' })],
  ['Karthik', 'Reddy', 'M', 'Academics', 'Teacher', '2021-06-01', 34000, 'B.Sc., B.Ed.', T(['MATH'], ['primary'])],
  ['Arvind', 'Joshi', 'M', 'Academics', 'Senior Teacher', '2014-06-01', 52000, 'M.Sc. (Mathematics), B.Ed.', T(['MATH'], ['upper'])],
  ['Farhan', 'Ahmed', 'M', 'Academics', 'Teacher', '2019-06-01', 42000, 'M.Sc. (Mathematics), B.Ed.', T(['MATH'], ['upper'])],
  ['Meena', 'Krishnan', 'F', 'Academics', 'Teacher', '2016-06-01', 38000, 'B.Sc. (Botany), B.Ed.', T(['EVS', 'GK'], ['primary'])],
  ['Divya', 'Prasad', 'F', 'Academics', 'Teacher', '2022-06-01', 32000, 'B.Sc., B.Ed.', T(['EVS', 'GK'], ['primary'])],
  ['Suresh', 'Pillai', 'M', 'Academics', 'Senior Teacher', '2013-06-01', 54000, 'M.Sc. (Physics), B.Ed.', T(['SCI'], ['upper'])],
  ['Ayesha', 'Siddiqui', 'F', 'Academics', 'Teacher', '2018-06-01', 43000, 'M.Sc. (Chemistry), B.Ed.', T(['SCI'], ['upper'])],
  ['Vivek', 'Acharya', 'M', 'Academics', 'Teacher', '2026-06-01', 38000, 'M.Sc. (Biology), B.Ed.', T(['SCI'], ['upper'])],
  ['Gopal', 'Desai', 'M', 'Academics', 'Senior Teacher', '2015-06-01', 49000, 'M.A. (History), B.Ed.', T(['SST', 'GK'], ['upper'])],
  ['Nandini', 'Joshi', 'F', 'Academics', 'Teacher', '2020-06-01', 38000, 'M.A. (Geography), B.Ed.', T(['SST', 'GK'], ['upper'])],
  ['Anil', 'Kamath', 'M', 'Academics', 'Teacher', '2017-06-01', 40000, 'MCA', T(['CS'], ['primary', 'upper'])],
  ['Sneha', 'Agarwal', 'F', 'Academics', 'Teacher', '2023-06-01', 33000, 'B.E. (Computer Science)', T(['CS'], ['upper', 'primary'])],
  ['Joseph', 'Fernandes', 'M', 'Academics', 'Art Teacher', '2016-06-01', 32000, 'BFA', T(['ART'], ['primary', 'upper'], { specialist: true })],
  ['Radha', 'Srinivasan', 'F', 'Academics', 'Music Teacher', '2018-06-01', 30000, 'Vidwat (Carnatic Music)', T(['MUS', 'ART'], ['pre', 'primary', 'upper'], { specialist: true })],
  ['Prakash', 'Naidu', 'M', 'Academics', 'Physical Education Teacher', '2015-06-01', 36000, 'M.P.Ed.', T(['PE'], ['primary', 'upper'], { specialist: true })],
  ['Vinod', 'Kumar', 'M', 'Sports', 'Sports Coach', '2021-06-01', 30000, 'B.P.Ed., NIS Certificate', T(['PE'], ['primary', 'upper'], { specialist: true })],
  ['Anita', 'Joshi', 'F', 'Administration', 'Office Manager', '2014-06-01', 40000, 'MBA', null],
  ['Swathi', 'Gowda', 'F', 'Administration', 'Receptionist', '2021-06-01', 22000, 'B.Com.', { login: 'frontdesk' }],
  ['Raju', 'Basavaiah', 'M', 'Administration', 'Office Assistant', '2018-06-01', 16000, 'PUC', null],
  ['Srinivas', 'Murthy', 'M', 'Accounts', 'Accountant', '2015-06-01', 45000, 'M.Com., CA Inter', { login: 'accounts' }],
  ['Pavithra', 'Shenoy', 'F', 'Accounts', 'Accounts Assistant', '2022-06-01', 24000, 'B.Com.', null],
  ['Geetha', 'Raman', 'F', 'Library', 'Librarian', '2016-06-01', 30000, 'M.Lib.I.Sc.', null],
  ['Naveen', 'Shetty', 'M', 'Transport', 'Transport Incharge', '2017-06-01', 28000, 'Diploma (Automobile)', null],
  ['Basavaraj', 'Hosamani', 'M', 'Transport', 'Driver', '2016-06-01', 20000, 'SSLC, HMV Licence', null],
  ['Mohammed', 'Rafiq', 'M', 'Transport', 'Driver', '2019-06-01', 19000, 'SSLC, HMV Licence', null],
  ['Shivakumar', 'Nayak', 'M', 'Transport', 'Driver', '2022-06-01', 18500, 'SSLC, HMV Licence', null],
  ['Lalitha', 'Mahadev', 'F', 'Transport', 'Bus Attendant', '2019-06-01', 12000, 'SSLC', null],
  ['Gowramma', 'Kempaiah', 'F', 'Transport', 'Bus Attendant', '2020-06-01', 12000, '8th Standard', null],
  ['Mary', 'Joseph', 'F', 'Health & Wellness', 'School Nurse', '2018-06-01', 26000, 'GNM Nursing', null],
  ['Shruti', 'Menon', 'F', 'Health & Wellness', 'Counsellor', '2021-06-01', 35000, 'M.Sc. (Psychology)', null],
  ['Mahesh', 'Patil', 'M', 'Support Services', 'Lab Assistant', '2018-06-01', 18000, 'B.Sc.', null],
  ['Nagamma', 'Hanumaiah', 'F', 'Support Services', 'Housekeeping', '2015-06-01', 11000, '—', null],
  ['Ramappa', 'Lamani', 'M', 'Support Services', 'Security Guard', '2017-06-01', 14000, 'SSLC', null],
];

/* -------------------------------------------------------------------------- */
/* People generator                                                            */
/* -------------------------------------------------------------------------- */

const HINDU_SURNAMES = {
  Kannada: ['Gowda', 'Hegde', 'Shetty', 'Bhat', 'Kamath', 'Rao', 'Murthy', 'Kulkarni', 'Shenoy', 'Acharya', 'Prasad', 'Naik', 'Patil', 'Hiremath'],
  Telugu: ['Reddy', 'Naidu', 'Raju', 'Chowdary', 'Varma'],
  Tamil: ['Iyer', 'Krishnan', 'Srinivasan', 'Subramanian', 'Iyengar'],
  Malayalam: ['Nair', 'Menon', 'Pillai', 'Kurup'],
  Hindi: ['Sharma', 'Gupta', 'Singh', 'Verma', 'Agarwal', 'Mishra', 'Pandey', 'Chopra', 'Kapoor', 'Saxena'],
  Marathi: ['Desai', 'Joshi', 'Deshpande', 'Kulkarni'],
  Bengali: ['Bose', 'Banerjee', 'Mukherjee'],
  Gujarati: ['Patel', 'Shah', 'Mehta'],
};

const COMMUNITIES = [
  {
    weight: 0.8,
    religion: 'Hindu',
    boys: ['Aarav', 'Vihaan', 'Advait', 'Kabir', 'Rohan', 'Aditya', 'Arnav', 'Dhruv', 'Reyansh', 'Shaurya', 'Atharv', 'Ishaan', 'Krishna', 'Sai', 'Arjun', 'Vivaan', 'Rudra', 'Yash', 'Pranav', 'Siddharth', 'Karthik', 'Nikhil', 'Varun', 'Tejas', 'Manav', 'Dev', 'Aryan', 'Laksh', 'Samarth', 'Tanish', 'Veer', 'Akshay', 'Chirag', 'Hemanth', 'Mohit', 'Pratham', 'Rishi', 'Sathvik', 'Tarun', 'Abhinav', 'Anirudh', 'Darshan', 'Keshav', 'Madhav', 'Nithin', 'Prajwal', 'Raghav', 'Shreyas', 'Vedant', 'Yuvraj', 'Charan', 'Gagan', 'Harsha', 'Kushal', 'Sujay'],
    girls: ['Diya', 'Ananya', 'Ishita', 'Meera', 'Saanvi', 'Riya', 'Tara', 'Kiara', 'Navya', 'Anvi', 'Myra', 'Aadhya', 'Aarohi', 'Avni', 'Bhavya', 'Charvi', 'Esha', 'Gauri', 'Harini', 'Ira', 'Jhanvi', 'Kavya', 'Lavanya', 'Mahi', 'Nandini', 'Prisha', 'Rhea', 'Sanjana', 'Shreya', 'Tanvi', 'Vaishnavi', 'Aditi', 'Amrutha', 'Bhoomika', 'Chaitra', 'Disha', 'Gayathri', 'Keerthi', 'Likhitha', 'Nisha', 'Pallavi', 'Sahana', 'Spoorthi', 'Varsha', 'Yashika', 'Anika', 'Sneha', 'Shruti', 'Tejaswini', 'Vibha', 'Samhitha', 'Pranavi'],
    fathers: ['Rajesh', 'Suresh', 'Mahesh', 'Ramesh', 'Venkatesh', 'Prakash', 'Anil', 'Sunil', 'Vijay', 'Sanjay', 'Manoj', 'Deepak', 'Ravi', 'Srinivas', 'Naveen', 'Harish', 'Girish', 'Sandeep', 'Arun', 'Kiran', 'Praveen', 'Satish', 'Vinod', 'Ashok', 'Rakesh', 'Mohan', 'Gopal', 'Murali', 'Raghavendra', 'Nagaraj', 'Sudhir', 'Ajay', 'Vikram', 'Pradeep'],
    mothers: ['Lakshmi', 'Priya', 'Sunita', 'Anitha', 'Kavitha', 'Rekha', 'Deepa', 'Shilpa', 'Swathi', 'Vidya', 'Divya', 'Shobha', 'Asha', 'Geetha', 'Radha', 'Meena', 'Sowmya', 'Bhavana', 'Nandini', 'Pooja', 'Archana', 'Smitha', 'Usha', 'Jyothi', 'Rashmi', 'Veena'],
  },
  {
    weight: 0.12,
    religion: 'Muslim',
    surnames: ['Khan', 'Sheikh', 'Ahmed', 'Siddiqui', 'Pasha', 'Syed', 'Ansari', 'Qureshi'],
    tongues: ['Urdu', 'Urdu', 'Hindi'],
    boys: ['Ayaan', 'Zaid', 'Rayyan', 'Imran', 'Faizan', 'Arham', 'Rehan', 'Sameer', 'Aman', 'Farhan', 'Adnan', 'Huzaifa'],
    girls: ['Zara', 'Ayesha', 'Inaya', 'Sana', 'Fatima', 'Alina', 'Aleena', 'Mariam', 'Hiba', 'Nida', 'Zoya', 'Iqra'],
    fathers: ['Imran', 'Salim', 'Javed', 'Asif', 'Irfan', 'Rizwan', 'Shakeel', 'Nadeem', 'Arif', 'Mushtaq'],
    mothers: ['Ayesha', 'Farah', 'Nazia', 'Shabana', 'Rukhsar', 'Sameena', 'Heena', 'Tabassum'],
  },
  {
    weight: 0.08,
    religion: 'Christian',
    surnames: ["D'Souza", 'Fernandes', 'Pereira', 'Thomas', 'Mathew', 'Rodrigues', 'Lobo', 'Pinto'],
    tongues: ['Konkani', 'Malayalam', 'English', 'Tamil'],
    boys: ['Aaron', 'Joel', 'Ryan', 'Ethan', 'Jason', 'Daniel', 'Kevin', 'Allen', 'Samuel', 'Nathan'],
    girls: ['Angel', 'Sarah', 'Grace', 'Rachel', 'Shirley', 'Diana', 'Joanna', 'Merlin', 'Hannah', 'Christina'],
    fathers: ['Joseph', 'Thomas', 'Anthony', 'Francis', 'George', 'Wilson', 'Peter', 'Stephen'],
    mothers: ['Mary', 'Anita', 'Grace', 'Jessica', 'Priscilla', 'Sheela', 'Rita', 'Gloria'],
  },
];

const LOCALITIES = [
  ['Jayanagar 4th Block', '560041'], ['JP Nagar 2nd Phase', '560078'], ['BTM Layout 2nd Stage', '560076'],
  ['HSR Layout Sector 2', '560102'], ['Koramangala 5th Block', '560095'], ['Banashankari 2nd Stage', '560070'],
  ['Basavanagudi', '560004'], ['Kumaraswamy Layout', '560078'], ['Uttarahalli', '560061'],
  ['Bannerghatta Road', '560076'], ['Bilekahalli', '560076'], ['Arekere', '560076'], ['Hulimavu', '560076'],
  ['Puttenahalli', '560078'], ['Padmanabhanagar', '560070'], ['Girinagar', '560085'], ['Konanakunte', '560062'],
  ['Electronic City Phase 1', '560100'], ['Begur', '560068'], ['Wilson Garden', '560027'],
];

const OCCUPATIONS_F = ['Software Engineer', 'Business', 'Doctor', 'Government Employee', 'Bank Officer', 'Chartered Accountant', 'Advocate', 'Shop Owner', 'Architect', 'Sales Manager', 'Pharmacist', 'Civil Engineer', 'Professor', 'Police Officer', 'Real Estate', 'Project Manager'];
const OCCUPATIONS_M = ['Homemaker', 'Homemaker', 'Homemaker', 'Software Engineer', 'Teacher', 'Doctor', 'Nurse', 'Bank Officer', 'Business', 'HR Manager', 'Chartered Accountant', 'Designer'];
const QUALIFICATIONS = ['B.E.', 'B.Com.', 'MBA', 'B.Sc.', 'M.Sc.', 'MBBS', 'B.A.', 'M.Com.', 'Diploma', 'PUC', 'M.Tech.', 'LLB', 'CA'];
const BLOOD = ['O+', 'B+', 'A+', 'AB+', 'O-', 'B-', 'A-'];
const BIRTH_PLACES = ['Bengaluru', 'Bengaluru', 'Bengaluru', 'Mysuru', 'Hubballi', 'Mangaluru', 'Chennai', 'Hyderabad', 'Kochi', 'Pune', 'Delhi'];

function makePeople(R) {
  const usedPhones = new Set();
  const usedNames = new Set();

  const phone = () => {
    for (;;) {
      const p = `+91 ${R.pick(['98', '99', '97', '96', '94', '90', '88', '81', '70'])}${String(R.int(10000000, 99999999))}`;
      if (!usedPhones.has(p)) {
        usedPhones.add(p);
        return p;
      }
    }
  };

  const community = () => {
    const x = R();
    let acc = 0;
    for (const c of COMMUNITIES) {
      acc += c.weight;
      if (x < acc) return c;
    }
    return COMMUNITIES[0];
  };

  function family() {
    const c = community();
    let surname;
    let tongue;
    if (c.religion === 'Hindu') {
      tongue = R.pick(['Kannada', 'Kannada', 'Kannada', 'Kannada', 'Telugu', 'Tamil', 'Malayalam', 'Hindi', 'Hindi', 'Marathi', 'Bengali', 'Gujarati']);
      surname = R.pick(HINDU_SURNAMES[tongue]);
    } else {
      tongue = R.pick(c.tongues);
      surname = R.pick(c.surnames);
    }
    // "Thomas" is both a first name and a surname; nobody is "Thomas Thomas".
    let fatherFirst = R.pick(c.fathers);
    if (fatherFirst === surname) fatherFirst = 'Anthony';
    const motherFirst = R.pick(c.mothers);
    const [locality, pincode] = R.pick(LOCALITIES);
    const slug = `${fatherFirst}.${surname}`.toLowerCase().replace(/[^a-z.]/g, '');
    return {
      community: c,
      religion: c.religion,
      tongue,
      surname,
      father: `${fatherFirst} ${surname}`,
      mother: `${motherFirst} ${surname}`,
      fatherPhone: phone(),
      motherPhone: phone(),
      fatherEmail: `${slug}${R.int(1, 99)}@gmail.com`,
      motherEmail: `${motherFirst.toLowerCase()}.${surname.toLowerCase().replace(/[^a-z]/g, '')}${R.int(1, 99)}@gmail.com`,
      fatherOccupation: R.pick(OCCUPATIONS_F),
      motherOccupation: R.pick(OCCUPATIONS_M),
      fatherQualification: R.pick(QUALIFICATIONS),
      motherQualification: R.pick(QUALIFICATIONS),
      address1: `#${R.int(1, 480)}, ${R.int(1, 18)}${['st', 'nd', 'rd'][R.int(0, 2)]} Cross, ${R.int(1, 12)}th Main`,
      locality,
      pincode,
      category: R.pick(['General', 'General', 'General', 'OBC', 'OBC', 'SC', 'ST']),
      house: null,
      kids: [],
    };
  }

  function child(fam, gender) {
    for (let tries = 0; ; tries++) {
      const first = R.pick(gender === 'M' ? fam.community.boys : fam.community.girls);
      const key = `${first} ${fam.surname}`;
      if (!usedNames.has(key) || tries > 30) {
        usedNames.add(key);
        return first;
      }
    }
  }

  return { family, child, phone };
}

/** The `students` row fields that come from the family, shared by every child in it. */
function familyFields(fam) {
  return {
    phone: fam.fatherPhone,
    email: fam.fatherEmail,
    guardian_name: fam.father,
    guardian_phone: fam.fatherPhone,
    father_name: fam.father,
    mother_name: fam.mother,
    religion: fam.religion,
  };
}

function childDetails(fam, R) {
  return {
    nationality: 'Indian',
    mother_tongue: fam.tongue,
    category: fam.category,
    birth_place: R.pick(BIRTH_PLACES),
    uid: `${R.int(2000, 9999)} ${R.int(1000, 9999)} ${R.int(1000, 9999)}`,
    addr_line1: fam.address1,
    addr_line2: fam.locality,
    city: 'Bengaluru',
    state: 'Karnataka',
    country: 'India',
    pincode: fam.pincode,
    primary_contact: 'Father',
    father_salutation: 'Mr',
    father_name: fam.father,
    father_mobile: fam.fatherPhone,
    father_email: fam.fatherEmail,
    father_occupation: fam.fatherOccupation,
    father_qualification: fam.fatherQualification,
    mother_salutation: 'Mrs',
    mother_name: fam.mother,
    mother_mobile: fam.motherPhone,
    mother_email: fam.motherEmail,
    mother_occupation: fam.motherOccupation,
    mother_qualification: fam.motherQualification,
  };
}

/** A birthday that fits the class in a given year (Nursery ≈ 3½ in June). */
function dobFor(R, classIdx, sessionStartYear) {
  const base = `${sessionStartYear - 4 - classIdx}-09-01`;
  return addDays(base, R.int(0, 364));
}

/* -------------------------------------------------------------------------- */
/* Steps                                                                       */
/* -------------------------------------------------------------------------- */

async function ensureSessions(sid) {
  banner('academic years');
  const rows = must('sessions', await db.from('academic_sessions').select('*').eq('school_id', sid));
  let past = rows.find((r) => r.name === YEARS.past.name);
  if (!past) {
    past = must(
      'create past year',
      await db
        .from('academic_sessions')
        .insert({
          school_id: sid,
          name: YEARS.past.name,
          start_date: YEARS.past.start,
          end_date: YEARS.past.end,
          is_active: false,
          admission_enabled: false,
          created_at: '2025-02-15T05:30:00Z',
        })
        .select('*')
        .single(),
    );
    console.log(`✓ created ${YEARS.past.name}`);
  }
  const current = rows.find((r) => r.name === YEARS.current.name);
  if (!current) throw new Error(`${YEARS.current.name} is missing — run seed-10-demo-schools.mjs first`);
  console.log(`· ${past.name} (closed)  ${current.name} (active)`);
  return { past, current };
}

async function ensureSchoolProfile(sid) {
  must(
    'school profile',
    await db
      .from('schools')
      .update({
        address: 'No. 42, 9th Cross, JP Nagar 2nd Phase',
        city: 'Bengaluru',
        state: 'Karnataka',
        pincode: '560078',
        country: 'India',
        phone: '+91 80 4567 2100',
        alternate_phone: '+91 98450 21000',
        email: process.env.SCHOOL_EMAIL ?? `office@${MAIL_DOMAIN}`,
        website: process.env.SCHOOL_WEBSITE ?? `https://www.${MAIL_DOMAIN}`,
        affiliation_no: process.env.AFFILIATION_NO ?? '830412',
        boards: ['CBSE'],
      })
      .eq('id', sid),
  );
}

async function ensureOrganisation(sid) {
  banner('departments + designations');
  const existing = must('departments', await db.from('departments').select('id, name').eq('school_id', sid));
  const missing = Object.keys(DEPARTMENTS).filter((n) => !existing.some((d) => d.name === n));
  if (missing.length) {
    existing.push(...(await insertMany('departments', missing.map((name) => ({ school_id: sid, name })), { select: 'id, name' })));
  }
  const deptId = (n) => existing.find((d) => d.name === n).id;

  const desig = must('designations', await db.from('designations').select('id, name, department_id').eq('school_id', sid));
  const want = Object.entries(DEPARTMENTS).flatMap(([dept, names]) => names.map((name) => ({ dept, name })));
  const missingD = want.filter((w) => !desig.some((d) => d.name === w.name));
  if (missingD.length) {
    desig.push(
      ...(await insertMany(
        'designations',
        missingD.map((w) => ({ school_id: sid, department_id: deptId(w.dept), name: w.name })),
        { select: 'id, name, department_id' },
      )),
    );
  }
  console.log(`· ${existing.length} departments, ${desig.length} designations`);
  return { deptId, desigId: (n) => desig.find((d) => d.name === n).id };
}

async function ensureStaff(sid, org) {
  banner('staff');
  if ((await countFor('staff', sid)) > 0) {
    console.log('· staff already present — kept');
  } else {
    const R = rng(`${SCHOOL_CODE}-staff`);
    const rows = STAFF.map(([first, last, gender, dept, designation, joined, salary, qual, teaching], i) => {
      const [locality, pincode] = R.pick(LOCALITIES);
      return {
        school_id: sid,
        employee_no: `EMP${String(i + 1).padStart(4, '0')}`,
        first_name: first,
        last_name: last,
        gender,
        dob: addDays(`${1972 + (i % 24)}-01-01`, R.int(0, 360)),
        email: `${first}.${last}`.toLowerCase().replace(/[^a-z.]/g, '') + `@${MAIL_DOMAIN}`,
        phone: `+91 9${String(845000000 + i * 7919).slice(0, 9)}`,
        department_id: org.deptId(dept),
        designation_id: org.desigId(designation),
        department: dept,
        designation,
        date_of_joining: joined,
        status: 'active',
        created_at: `${joined}T05:30:00Z`,
        details: {
          blood_group: R.pick(BLOOD),
          marital_status: R.chance(0.8) ? 'Married' : 'Single',
          nationality: 'Indian',
          religion: last === 'Ahmed' || last === 'Siddiqui' || first === 'Mohammed' ? 'Muslim' : ['Thomas', 'Fernandes', 'Joseph'].includes(last) ? 'Christian' : 'Hindu',
          current_address: `#${R.int(1, 400)}, ${R.int(1, 15)}th Cross, ${locality}`,
          city: 'Bengaluru',
          state: 'Karnataka',
          pincode,
          emergency_contact_name: `${R.pick(['Ravi', 'Suma', 'Kiran', 'Latha', 'Mohan'])} ${last}`,
          emergency_contact_phone: `+91 9${String(900000000 + i * 3571).slice(0, 9)}`,
          employment_type: joined >= '2025-01-01' ? 'Probation' : 'Permanent',
          work_shift: dept === 'Transport' ? 'Transport (07:00 - 16:30)' : 'General (08:15 - 15:30)',
          previous_experience_years: String(R.int(0, 8)),
          highest_qualification: qual,
          basic_salary: String(salary),
          pan_number: `${'ABCDEFGHJKLMNPQRSTUVWXYZ'[i % 24]}${'PQRSTUVWXY'[i % 10]}${'KLMNPQ'[i % 6]}P${last[0].toUpperCase()}${String(1000 + i * 37).slice(0, 4)}${'ABCDEFGHJK'[i % 10]}`,
          pf_number: `KN/BNG/0045821/000/${String(100 + i).padStart(7, '0')}`,
          bank_name: R.pick(['State Bank of India', 'Canara Bank', 'HDFC Bank', 'ICICI Bank']),
          bank_account_number: String(30000000000 + i * 104729),
          bank_ifsc: R.pick(['SBIN0040312', 'CNRB0002614', 'HDFC0001249', 'ICIC0000634']),
        },
      };
    });
    await insertMany('staff', rows, { select: null });
    console.log(`✓ ${rows.length} staff`);
  }

  const staff = must(
    'read staff',
    await db.from('staff').select('id, employee_no, first_name, last_name, designation, date_of_joining, profile_id').eq('school_id', sid).order('employee_no'),
  );
  // Re-attach the teaching profile from the STAFF table by position.
  return staff.map((s) => {
    const spec = STAFF.find(([f, l]) => f === s.first_name && l === s.last_name);
    return { ...s, teaching: spec?.[8] ?? null, salary: spec?.[6] };
  });
}

async function findUser(email) {
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email?.toLowerCase() === email);
    if (hit || data.users.length < 1000) return hit ?? null;
  }
}

async function ensureLogins(sid, staff) {
  banner('logins');
  const roles = must('roles', await db.from('roles').select('id, name').eq('school_id', sid));
  for (const [key, login] of Object.entries(LOGINS)) {
    const person = staff.find((s) => s.teaching?.login === key);
    const fullName = `${person.first_name} ${person.last_name}`;
    let user = await findUser(login.email);
    if (!user) {
      user = must(
        `create ${login.email}`,
        await db.auth.admin.createUser({
          email: login.email,
          password: login.password ?? PASSWORD,
          email_confirm: true,
          user_metadata: { full_name: fullName },
        }),
      ).user;
    }
    // An existing login keeps its password. Writing one would also end every
    // session it holds, the person's phone included (see `sessionFor`).
    const roleId = roles.find((r) => r.name === login.roleName)?.id ?? null;
    must(
      `profile ${login.email}`,
      await db
        .from('profiles')
        .update({ school_id: sid, role: login.coarse, role_id: roleId, full_name: fullName, email: login.email })
        .eq('id', user.id),
    );
    const member = must(
      `member ${login.email}`,
      await db
        .from('school_members')
        .upsert({ user_id: user.id, school_id: sid, coarse_role: login.coarse, is_active: true }, { onConflict: 'user_id,school_id' })
        .select('id')
        .single(),
    );
    if (roleId) {
      must(
        `member role ${login.email}`,
        await db.from('school_member_roles').upsert({ member_id: member.id, role_id: roleId }, { onConflict: 'member_id,role_id' }),
      );
    }
    must(
      `link staff ${login.email}`,
      await db.from('staff').update({ profile_id: user.id, login_enabled: true, email: login.email }).eq('id', person.id),
    );
    person.profile_id = user.id;
    console.log(`✓ ${login.email.padEnd(32)} ${login.roleName.padEnd(14)} ${fullName}`);
  }
}

/**
 * Grants a running school's staff actually use. The seeded roles ship narrow;
 * without these a teacher cannot open the chats, tickets and leave screens the
 * module stages fill with their own activity. Only adds — never narrows a grant
 * somebody set by hand in Settings → Roles.
 */
const EXTRA_GRANTS = {
  Teacher: [
    ['communication_chat', 'edit'], ['helpdesk', 'edit'], ['leave_management', 'view'],
    ['library', 'view'], ['discipline', 'edit'], ['health', 'view'],
  ],
  'Front Desk': [['communication_chat', 'edit'], ['helpdesk', 'edit'], ['transport', 'view'], ['student_letters', 'edit']],
  Accountant: [['communication_chat', 'edit'], ['helpdesk', 'edit'], ['payroll', 'edit'], ['transport', 'view'], ['communication', 'view']],
};

async function ensureRoleGrants(sid) {
  banner('role grants');
  const roles = must('roles', await db.from('roles').select('id, name').eq('school_id', sid));
  const have = must('grants', await db.from('role_permissions').select('role_id, page_key').eq('school_id', sid));
  const rows = [];
  for (const [roleName, grants] of Object.entries(EXTRA_GRANTS)) {
    const role = roles.find((r) => r.name === roleName);
    if (!role) continue;
    for (const [page, level] of grants) {
      if (have.some((h) => h.role_id === role.id && h.page_key === page)) continue;
      rows.push({
        school_id: sid, role_id: role.id, page_key: page,
        can_view: true, can_edit: level === 'edit', can_approve: false, can_export: false, can_print: level === 'edit',
      });
    }
  }
  if (rows.length) await insertMany('role_permissions', rows, { select: null });
  console.log(rows.length ? `✓ ${rows.length} grants added` : '· grants already in place');
}

async function ensureHousesAndPeriods(sid, staff) {
  banner('houses + periods');
  let houses = must('houses', await db.from('houses').select('id, name').eq('school_id', sid).order('sort_order'));
  if (!houses.length) {
    const heads = ['Rohit', 'Sunita', 'Suresh', 'Gopal'].map((f) => staff.find((s) => s.first_name === f)?.id ?? null);
    houses = await insertMany(
      'houses',
      HOUSES.map(([name, code, color, motto], i) => ({ school_id: sid, name, code, color, motto, head_staff_id: heads[i], sort_order: i + 1 })),
      { select: 'id, name' },
    );
  }
  let periods = must('periods', await db.from('periods').select('id, name, is_break, sort_order').eq('school_id', sid).order('sort_order'));
  if (!periods.length) {
    periods = await insertMany(
      'periods',
      PERIODS.map(([name, start, end, isBreak], i) => ({ school_id: sid, name, start_time: start, end_time: end, is_break: isBreak, sort_order: i + 1 })),
      { select: 'id, name, is_break, sort_order' },
    );
  }
  console.log(`· ${houses.length} houses, ${periods.length} periods`);
  return { houses, periods };
}

async function ensureSubjects(sid) {
  banner('subjects');
  const existing = must('subjects', await db.from('subjects').select('id, name, code, subject_type').eq('school_id', sid));
  const missing = SUBJECTS.filter(([, code]) => !existing.some((s) => s.code === code));
  if (missing.length) {
    existing.push(
      ...(await insertMany(
        'subjects',
        missing.map(([name, code, type]) => ({
          school_id: sid,
          name,
          code,
          subject_type: type,
          is_graded: type !== 'co_scholastic' && type !== 'non_scholastic',
          sort_order: SUBJECTS.findIndex(([, c]) => c === code) + 1,
        })),
        { select: 'id, name, code, subject_type' },
      )),
    );
  }
  console.log(`· ${existing.length} subjects`);
  return (code) => existing.find((s) => s.code === code).id;
}

/** Classes, sections and terms for one year. */
async function ensureStructure(sid, session, yearStart) {
  let classes = must(
    'classes',
    await db.from('classes').select('id, name, sort_order').eq('academic_session_id', session.id).order('sort_order'),
  );
  if (!classes.length) {
    classes = await insertMany(
      'classes',
      CLASSES.map((c, i) => ({
        school_id: sid,
        academic_session_id: session.id,
        name: c.name,
        class_type: c.type,
        total_capacity: c.sections.length * 35,
        admission_open: session.is_active,
        sort_order: i + 1,
      })),
      { select: 'id, name, sort_order' },
    );
    const sectionRows = [];
    for (const c of CLASSES) {
      const cls = classes.find((x) => x.name === c.name);
      c.sections.forEach((name, i) => sectionRows.push({ school_id: sid, class_id: cls.id, name, capacity: 35, sort_order: i + 1 }));
    }
    await insertMany('sections', sectionRows, { select: null });

    const y = Number(yearStart.slice(0, 4));
    await insertMany(
      'terms',
      [
        { school_id: sid, academic_session_id: session.id, name: 'Term 1', code: 'T1', start_date: `${y}-04-01`, end_date: `${y}-09-30`, sort_order: 1, weightage: 40 },
        { school_id: sid, academic_session_id: session.id, name: 'Term 2', code: 'T2', start_date: `${y}-10-01`, end_date: `${y + 1}-03-31`, sort_order: 2, weightage: 60 },
      ],
      { select: null },
    );
  }
  const sections = must(
    'sections',
    await db.from('sections').select('id, name, class_id, class_teacher_id, sort_order').in('class_id', classes.map((c) => c.id)),
  );
  const ordered = [];
  for (const c of CLASSES) {
    const cls = classes.find((x) => x.name === c.name);
    for (const s of sections.filter((x) => x.class_id === cls.id).sort((a, b) => a.sort_order - b.sort_order)) {
      ordered.push({ ...s, className: c.name, classIdx: classIndex(c.name), level: c.level });
    }
  }
  console.log(`· ${session.name}: ${classes.length} classes, ${ordered.length} sections`);
  return { classes, sections: ordered, classId: (n) => classes.find((c) => c.name === n).id };
}

/**
 * Who teaches what, for one year: a class teacher per section, then every
 * (section, subject) pair to the least-loaded teacher qualified for it.
 */
function allocate(staff, struct, yearStartIso, rotateBy, forced = {}) {
  const teachers = staff.filter(
    (s) => s.teaching?.subjects?.length && s.date_of_joining <= yearStartIso && s.designation !== 'Principal',
  );
  const classTeacher = new Map();
  const used = new Set();

  for (const [secKey, first] of Object.entries(forced)) {
    const sec = struct.sections.find((s) => `${s.className} ${s.name}` === secKey);
    const t = teachers.find((x) => x.first_name === first);
    if (sec && t) {
      classTeacher.set(sec.id, t);
      used.add(t.id);
    }
  }

  // Upper sections have the fewest candidates, so they choose first.
  const order = [...struct.sections].sort((a, b) => {
    const rank = { upper: 0, primary: 1, pre: 2 };
    return rank[levelGroup(a.level)] - rank[levelGroup(b.level)] || a.classIdx - b.classIdx;
  });
  for (const sec of order) {
    if (classTeacher.has(sec.id)) continue;
    const lg = levelGroup(sec.level);
    const pool = teachers
      .filter((t) => !used.has(t.id) && !t.teaching.specialist && t.designation !== 'Vice Principal' && t.teaching.levels.includes(lg))
      .sort((a, b) => a.teaching.levels.length - b.teaching.levels.length);
    if (!pool.length) continue;
    const narrowest = pool.filter((t) => t.teaching.levels.length === pool[0].teaching.levels.length);
    const pick = narrowest[(rotateBy + sec.classIdx) % narrowest.length];
    classTeacher.set(sec.id, pick);
    used.add(pick.id);
  }

  const load = new Map(teachers.map((t) => [t.id, 0]));
  const mapping = []; // { section, code, teacher, periods }
  for (const sec of struct.sections) {
    const plan = PLAN[sec.level];
    const lg = levelGroup(sec.level);
    for (const [code, periods] of Object.entries(plan)) {
      const ct = classTeacher.get(sec.id);
      let teacher = null;
      if (ct && ct.teaching.subjects.includes(code) && (lg === 'pre' || ['MATH', 'ENG', 'EVS'].includes(code))) {
        teacher = ct;
      } else {
        const pool = teachers
          .filter((t) => t.teaching.subjects.includes(code) && t.teaching.levels.includes(lg))
          .sort((a, b) => load.get(a.id) - load.get(b.id) || a.employee_no.localeCompare(b.employee_no));
        teacher = pool.find((t) => load.get(t.id) + periods <= 36) ?? pool[0] ?? null;
      }
      if (teacher) load.set(teacher.id, load.get(teacher.id) + periods);
      mapping.push({ section: sec, code, teacher, periods });
    }
  }
  return { classTeacher, mapping, load };
}

async function ensureMappings(sid, session, struct, alloc, subjectId) {
  const have = await countFor('class_subjects', sid, (q) => q.eq('academic_session_id', session.id));
  if (have > 0) {
    console.log(`· ${session.name}: subject mappings already present — kept`);
    return;
  }
  // Class teachers (and an assistant from the same level, where one is free).
  for (const sec of struct.sections) {
    const ct = alloc.classTeacher.get(sec.id);
    if (ct) must('class teacher', await db.from('sections').update({ class_teacher_id: ct.id }).eq('id', sec.id));
  }

  const rows = alloc.mapping.map((m, i) => ({
    school_id: sid,
    academic_session_id: session.id,
    class_id: m.section.class_id,
    section_id: m.section.id,
    subject_id: subjectId(m.code),
    staff_id: m.teacher?.id ?? null,
    is_elective: m.section.level === 'secondary' && ELECTIVE.has(m.code),
    max_marks: 100,
    pass_marks: 33,
    weekly_periods: m.periods,
    sort_order: SUBJECTS.findIndex(([, c]) => c === m.code) + 1,
  }));
  // A trigger mirrors `staff_id` into `class_subject_teachers` as the primary.
  const inserted = await insertMany('class_subjects', rows, { select: 'id, staff_id' });
  const busiest = [...alloc.load.values()].sort((a, b) => b - a)[0];
  console.log(`✓ ${session.name}: ${inserted.length} section-subject mappings, busiest teacher ${busiest} periods/week`);
}

/* ---- holidays -------------------------------------------------------------- */

const H = (name, start, end, type = 'holiday', closes = true, description = null) => ({ name, start, end, type, closes, description });
const HOLIDAYS = {
  past: [
    H('Ambedkar Jayanti', '2025-04-14', '2025-04-14'),
    H('Summer Vacation', '2025-04-26', '2025-06-01', 'vacation', true, 'School reopens on Monday, 2 June.'),
    H('Bakrid', '2025-06-07', '2025-06-07'),
    H('Unit Test 1', '2025-07-14', '2025-07-19', 'exam', false),
    H('Parent-Teacher Meeting', '2025-07-26', '2025-07-26', 'meeting', false),
    H('Independence Day', '2025-08-15', '2025-08-15'),
    H('Ganesh Chaturthi', '2025-08-27', '2025-08-27'),
    H("Teachers' Day", '2025-09-05', '2025-09-05', 'cultural', false),
    H('Half-Yearly Examinations', '2025-09-15', '2025-09-26', 'exam', false),
    H('Dasara Vacation', '2025-09-27', '2025-10-05', 'vacation'),
    H('Deepavali', '2025-10-20', '2025-10-22'),
    H('Kannada Rajyotsava', '2025-11-01', '2025-11-01'),
    H("Children's Day", '2025-11-14', '2025-11-14', 'cultural', false),
    H('Unit Test 2', '2025-12-08', '2025-12-12', 'exam', false),
    H('Annual Sports Day', '2025-12-13', '2025-12-13', 'sports', false),
    H('Christmas Vacation', '2025-12-24', '2026-01-01', 'vacation'),
    H('Makara Sankranti', '2026-01-14', '2026-01-14'),
    H('Republic Day', '2026-01-26', '2026-01-26'),
    H('Annual Day', '2026-01-31', '2026-01-31', 'cultural', false),
    H('Annual Examinations', '2026-03-02', '2026-03-14', 'exam', false),
    H('Holi', '2026-03-04', '2026-03-04', 'optional', false),
    H('Ugadi', '2026-03-19', '2026-03-19'),
    H('Ramzan', '2026-03-21', '2026-03-21'),
    H('Results Day & PTM', '2026-03-28', '2026-03-28', 'meeting', false),
    H('Year-End Break', '2026-03-30', '2026-03-31', 'vacation'),
  ],
  current: [
    H('Ambedkar Jayanti', '2026-04-14', '2026-04-14'),
    H('Summer Vacation', '2026-04-25', '2026-06-07', 'vacation', true, 'School reopens on Monday, 8 June.'),
    H('Muharram', '2026-06-26', '2026-06-26'),
    H('Unit Test 1', '2026-07-13', '2026-07-18', 'exam', false),
    H('Parent-Teacher Meeting', '2026-07-25', '2026-07-25', 'meeting', false),
    H('Independence Day', '2026-08-15', '2026-08-15'),
    H("Teachers' Day", '2026-09-05', '2026-09-05', 'cultural', false),
    H('Ganesh Chaturthi', '2026-09-14', '2026-09-14'),
    H('Half-Yearly Examinations', '2026-09-16', '2026-09-26', 'exam', false),
    H('Gandhi Jayanti', '2026-10-02', '2026-10-02'),
    H('Parent-Teacher Meeting (Half-Yearly)', '2026-10-10', '2026-10-10', 'meeting', false),
    H('Dasara Vacation', '2026-10-17', '2026-10-25', 'vacation'),
    H('Kannada Rajyotsava', '2026-11-01', '2026-11-01'),
    H('Deepavali', '2026-11-09', '2026-11-10'),
    H("Children's Day", '2026-11-14', '2026-11-14', 'cultural', false),
    H('Science Exhibition', '2026-11-21', '2026-11-21', 'activity', false),
    H('Unit Test 2', '2026-12-07', '2026-12-11', 'exam', false),
    H('Annual Sports Day', '2026-12-12', '2026-12-12', 'sports', false),
    H('Christmas Vacation', '2026-12-24', '2027-01-01', 'vacation'),
    H('Makara Sankranti', '2027-01-14', '2027-01-14'),
    H('Republic Day', '2027-01-26', '2027-01-26'),
    H('Annual Day', '2027-01-30', '2027-01-30', 'cultural', false),
    H('Annual Examinations', '2027-03-01', '2027-03-13', 'exam', false),
    H('Maha Shivaratri', '2027-03-06', '2027-03-06'),
    H('Ramzan', '2027-03-10', '2027-03-10'),
  ],
};
const HOLIDAY_COLOURS = { holiday: '#dc2626', vacation: '#7c3aed', exam: '#2563eb', meeting: '#0891b2', cultural: '#db2777', sports: '#16a34a', activity: '#ea580c', optional: '#64748b' };

async function ensureHolidays(sid, sessions) {
  banner('holiday calendar');
  for (const key of ['past', 'current']) {
    const session = sessions[key];
    if ((await countFor('holidays', sid, (q) => q.eq('academic_session_id', session.id))) > 0) {
      console.log(`· ${session.name}: calendar already present — kept`);
      continue;
    }
    await insertMany(
      'holidays',
      HOLIDAYS[key].map((h) => ({
        school_id: sid,
        academic_session_id: session.id,
        name: h.name,
        start_date: h.start,
        end_date: h.end,
        holiday_type: h.type,
        closes_school: h.closes,
        color: HOLIDAY_COLOURS[h.type],
        description: h.description,
      })),
      { select: null },
    );
    console.log(`✓ ${session.name}: ${HOLIDAYS[key].length} calendar entries`);
  }
}

/* ---- students: 2025-2026 --------------------------------------------------- */

async function seedPastStudents(sid, session, struct, houses, people) {
  banner(`students ${session.name}`);
  const existing = await countFor('students', sid, (q) => q.eq('academic_session_id', session.id));
  if (existing > 0) {
    console.log(`· ${existing} students already on the ${session.name} roll — kept`);
    return null;
  }
  const R = rng(`${SCHOOL_CODE}-students-past`);
  const remaining = Object.fromEntries(CLASSES.map((c) => [c.name, c.size]));
  const families = [];
  const kids = [];
  const total = () => Object.values(remaining).reduce((a, b) => a + b, 0);

  const weightedClass = (filter = () => true) => {
    const options = CLASSES.filter((c) => remaining[c.name] > 0 && filter(c));
    const sum = options.reduce((a, c) => a + remaining[c.name], 0);
    if (!sum) return null;
    let x = R() * sum;
    for (const c of options) {
      x -= remaining[c.name];
      if (x < 0) return c;
    }
    return options[options.length - 1];
  };

  while (total() > 0) {
    const fam = people.family();
    fam.house = houses[families.length % houses.length].id;
    families.push(fam);
    const count = R.chance(0.05) ? 3 : R.chance(0.22) ? 2 : 1;
    const first = weightedClass();
    const chosen = [first];
    for (let n = 1; n < count; n++) {
      const idx = chosen.map((c) => classIndex(c.name));
      const sib = weightedClass((c) => {
        const k = classIndex(c.name);
        return idx.every((j) => Math.abs(k - j) >= 1 && Math.abs(k - j) <= 5);
      });
      if (sib) chosen.push(sib);
    }
    for (const cls of chosen) {
      remaining[cls.name]--;
      const k = classIndex(cls.name);
      const gender = R.chance(0.52) ? 'M' : 'F';
      // Most children joined in Nursery; some came in later as transfers.
      const entry = k === 0 || R.chance(0.6) ? 0 : R.int(1, k);
      const joinYear = 2025 - (k - entry);
      const admitted = joinYear === 2025 ? addDays('2025-03-20', R.int(0, 110)) : addDays(`${joinYear}-03-15`, R.int(0, 75));
      const kid = {
        fam,
        cls,
        gender,
        first: people.child(fam, gender),
        dob: dobFor(R, k, 2025),
        admitted,
        blood: R.pick(BLOOD),
        details: childDetails(fam, R),
      };
      fam.kids.push(kid);
      kids.push(kid);
    }
  }

  // Admission numbers follow the order children actually joined.
  kids.sort((a, b) => a.admitted.localeCompare(b.admitted) || a.first.localeCompare(b.first));
  kids.forEach((k, i) => {
    k.admissionNo = `ADM${String(i + 1).padStart(4, '0')}`;
  });

  // Sections: alternate within each class after a shuffle.
  for (const c of CLASSES) {
    const inClass = R.shuffle(kids.filter((k) => k.cls.name === c.name));
    inClass.forEach((k, i) => {
      k.section = c.sections[i % c.sections.length];
    });
    for (const sec of c.sections) {
      const roll = inClass.filter((k) => k.section === sec).sort((a, b) => `${a.first} ${a.fam.surname}`.localeCompare(`${b.first} ${b.fam.surname}`));
      roll.forEach((k, i) => {
        k.roll = i + 1;
      });
    }
  }

  const rows = kids.map((k) => ({
    school_id: sid,
    academic_session_id: session.id,
    admission_no: k.admissionNo,
    first_name: k.first,
    last_name: k.fam.surname,
    gender: k.gender,
    dob: k.dob,
    ...familyFields(k.fam),
    class_name: k.cls.name,
    section: k.section,
    roll_no: k.roll,
    blood_group: k.blood,
    date_of_admission: k.admitted,
    status: 'active',
    house_id: k.fam.house,
    details: k.details,
    created_at: `${k.admitted < session.start_date ? session.start_date : k.admitted}T04:30:00Z`,
  }));
  const inserted = await insertMany('students', rows, { chunk: 100, select: 'id, admission_no' });
  for (const k of kids) k.id = inserted.find((r) => r.admission_no === k.admissionNo).id;
  console.log(`✓ ${kids.length} children in ${families.length} families (${kids.length - families.length} siblings)`);
  return { kids, families };
}

/* ---- guardians ------------------------------------------------------------- */

async function ensureGuardians(sid, families) {
  banner('guardians');
  if (!families) {
    console.log('· students were kept, so guardians are too');
    return;
  }
  if ((await countFor('guardians', sid)) > 0) {
    console.log('· guardians already present — kept');
    return;
  }
  const rows = [];
  for (const fam of families) {
    rows.push({ school_id: sid, full_name: fam.father, phone: fam.fatherPhone, email: fam.fatherEmail, relation: 'father' });
    rows.push({ school_id: sid, full_name: fam.mother, phone: fam.motherPhone, email: fam.motherEmail, relation: 'mother' });
  }
  const inserted = await insertMany('guardians', rows, { chunk: 200, select: 'id, phone' });
  const byPhone = new Map(inserted.map((g) => [g.phone, g.id]));
  const links = [];
  for (const fam of families) {
    fam.fatherId = byPhone.get(fam.fatherPhone);
    fam.motherId = byPhone.get(fam.motherPhone);
    for (const kid of fam.kids) {
      links.push({ school_id: sid, guardian_id: fam.fatherId, student_id: kid.id, relation: 'father', is_primary: true });
      links.push({ school_id: sid, guardian_id: fam.motherId, student_id: kid.id, relation: 'mother', is_primary: false });
    }
  }
  await insertMany('guardian_students', links, { chunk: 300, select: null });
  console.log(`✓ ${inserted.length} guardians, ${links.length} links`);
}

/* ---- exits ----------------------------------------------------------------- */

let tcSeq = 0;
const nextTc = () => `TC${String(++tcSeq).padStart(4, '0')}`;

async function issueExit(sid, session, student, exit, staffProfiles) {
  const issued = exit.status === 'issued';
  const approved = issued || exit.status === 'approved';
  must(
    `exit ${student.admission_no}`,
    await db.from('student_exits').insert({
      school_id: sid,
      student_id: student.id,
      academic_session_id: session.id,
      class_id: student.class_id,
      leaving_date: exit.leaving,
      reason: exit.reason,
      destination: exit.destination ?? null,
      status: exit.status,
      tc_no: issued ? nextTc() : null,
      issued_on: issued ? exit.issuedOn : null,
      dues_at_issue: issued ? 0 : null,
      requested_by: staffProfiles.frontdesk,
      requested_at: `${exit.requested}T06:00:00Z`,
      decided_by: approved ? staffProfiles.principal : null,
      decided_at: approved ? `${addDays(exit.requested, 1)}T07:00:00Z` : null,
      decision_note: approved ? 'Dues cleared. Approved.' : null,
      issued_by: issued ? staffProfiles.frontdesk : null,
      certificate_fields: {},
      created_at: `${exit.requested}T06:00:00Z`,
    }),
  );
  if (issued || exit.deactivate) {
    must(
      `deactivate ${student.admission_no}`,
      await db
        .from('students')
        .update({
          status: 'inactive',
          inactive_type: exit.type,
          inactive_reason: exit.reason,
          inactive_from: exit.leaving,
          deactivated_at: `${exit.issuedOn ?? exit.leaving}T07:30:00Z`,
          deactivated_by: staffProfiles.principal,
        })
        .eq('id', student.id),
    );
  }
}

async function seedPastExits(sid, session, staffProfiles) {
  banner(`exits ${session.name}`);
  if ((await countFor('student_exits', sid)) > 0) {
    console.log('· exits already recorded — kept');
    tcSeq = (await countFor('student_exits', sid, (q) => q.not('tc_no', 'is', null)));
    return;
  }
  const R = rng(`${SCHOOL_CODE}-exits-past`);
  const roll = await selectAll('past roll', () =>
    db.from('students').select('id, admission_no, class_name, class_id, first_name, date_of_admission').eq('academic_session_id', session.id).order('admission_no'),
  );

  // A few children leave during the year — the register, fee and TC trail
  // for a school that has families moving cities.
  const leavers = R.shuffle(roll.filter((s) => !['Grade 10', 'Nursery'].includes(s.class_name) && s.date_of_admission < '2025-06-01')).slice(0, 6);
  const REASONS = [
    ['relocated', 'Family relocating to Pune on job transfer', 'Pune'],
    ['transferred', 'Moving to a school closer to home', 'Bengaluru'],
    ['relocated', 'Father transferred to Hyderabad', 'Hyderabad'],
    ['financial', 'Unable to continue due to financial reasons', 'Bengaluru'],
    ['relocated', 'Family moving abroad (Dubai)', 'Dubai, UAE'],
    ['transferred', 'Admission secured in a residential school', 'Mysuru'],
  ];
  const leaveDates = ['2025-08-29', '2025-10-31', '2025-11-28', '2025-12-19', '2026-01-23', '2026-02-27'];
  const exits = leavers.map((s, i) => ({
    s,
    exit: {
      type: REASONS[i][0],
      reason: REASONS[i][1],
      destination: REASONS[i][2],
      leaving: leaveDates[i],
      requested: addDays(leaveDates[i], -10),
      issuedOn: addDays(leaveDates[i], 2),
      status: 'issued',
    },
  }));

  // Grade 10 sits the board exams and passes out at the end of the year.
  const tenth = roll.filter((s) => s.class_name === 'Grade 10').sort((a, b) => a.first_name.localeCompare(b.first_name));
  tenth.forEach((s, i) =>
    exits.push({
      s,
      exit: {
        type: 'completed',
        reason: 'Completed Class X (CBSE)',
        destination: R.pick(['PU College, Bengaluru', 'Junior College', 'Class XI elsewhere']),
        leaving: '2026-03-31',
        requested: addDays('2026-04-06', i % 10),
        issuedOn: addDays('2026-04-08', i % 25),
        status: 'issued',
      },
    }),
  );

  exits.sort((a, b) => a.exit.issuedOn.localeCompare(b.exit.issuedOn));
  for (const { s, exit } of exits) await issueExit(sid, session, s, exit, staffProfiles);
  console.log(`✓ ${leavers.length} mid-year transfers + ${tenth.length} Grade 10 pass-outs, TCs issued`);
}

/* ---- promotion ------------------------------------------------------------- */

async function promoteAll(sid, sessions) {
  banner(`promotion ${sessions.past.name} → ${sessions.current.name}`);
  const already = await countFor('students', sid, (q) => q.eq('academic_session_id', sessions.current.id).not('promoted_from_id', 'is', null));
  if (already > 0) {
    console.log(`· ${already} children already promoted — kept`);
    return;
  }
  const client = await signedIn('principal');
  const roll = await selectAll('past roll', () =>
    db.from('students').select('id, class_name, status, promoted').eq('academic_session_id', sessions.past.id).order('admission_no'),
  );
  let total = 0;
  for (let k = 0; k < CLASSES.length - 1; k++) {
    const from = CLASSES[k].name;
    const to = CLASSES[k + 1].name;
    const ids = roll.filter((s) => s.class_name === from && s.status === 'active' && !s.promoted).map((s) => s.id);
    if (!ids.length) continue;
    const n = must(
      `promote ${from}`,
      await client.rpc('promote_students', {
        p_student_ids: ids,
        p_to_session_id: sessions.current.id,
        p_to_class_name: to,
        p_kind: 'permanent',
        p_reason: null,
      }),
    );
    total += n;
    console.log(`  ${from.padEnd(9)} → ${to.padEnd(9)} ${n}`);
  }
  await signOutHere(client);

  // The runs happened at the start of the year, not today.
  must(
    'date promotion runs',
    await db.from('promotion_runs').update({ created_at: '2026-04-01T05:30:00Z' }).eq('school_id', sid).eq('to_session_id', sessions.current.id),
  );
  must(
    'date promoted rows',
    await db.from('students').update({ created_at: '2026-04-01T05:30:00Z' }).eq('academic_session_id', sessions.current.id).not('promoted_from_id', 'is', null),
  );
  console.log(`✓ ${total} children promoted through promote_students()`);
}

/* ---- students: 2026-2027 new admissions ------------------------------------ */

async function seedNewAdmissions(sid, sessions, houses, people) {
  banner(`new admissions ${sessions.current.name}`);
  const fresh = await countFor('students', sid, (q) => q.eq('academic_session_id', sessions.current.id).is('promoted_from_id', null));
  if (fresh > 0) {
    console.log(`· ${fresh} new admissions already present — kept`);
    return;
  }
  const R = rng(`${SCHOOL_CODE}-students-new`);
  const all = await selectAll('all students', () =>
    db.from('students').select('admission_no, last_name, father_name, mother_name, phone, email, guardian_name, guardian_phone, religion, house_id, details, academic_session_id').eq('school_id', sid).order('admission_no'),
  );
  const maxNo = Math.max(...all.map((s) => Number(String(s.admission_no).replace(/\D/g, '')) || 0));

  // Younger siblings of families already at the school join Nursery.
  const pastRows = all.filter((s) => s.academic_session_id === sessions.past.id);
  const sibFamilies = R.shuffle([...new Map(pastRows.map((s) => [s.phone, s])).values()]).slice(0, 6);

  const plan = [];
  for (const s of sibFamilies) plan.push({ cls: 'Nursery', sibling: s });
  for (let i = 0; i < 14; i++) plan.push({ cls: 'Nursery' });
  for (const [cls, n] of [['LKG', 2], ['Grade 1', 3], ['Grade 2', 1], ['Grade 3', 2], ['Grade 5', 1], ['Grade 6', 2], ['Grade 8', 1], ['Grade 9', 2]]) {
    for (let i = 0; i < n; i++) plan.push({ cls });
  }

  const kids = plan.map((p, i) => {
    const k = classIndex(p.cls);
    const gender = R.chance(0.5) ? 'M' : 'F';
    let fields;
    let details;
    let last;
    let house;
    let fam;
    if (p.sibling) {
      const s = p.sibling;
      const community = COMMUNITIES.find((c) => c.religion === s.religion) ?? COMMUNITIES[0];
      fam = { community, surname: s.last_name, sibling: s };
      last = s.last_name;
      fields = {
        phone: s.phone, email: s.email, guardian_name: s.guardian_name, guardian_phone: s.guardian_phone,
        father_name: s.father_name, mother_name: s.mother_name, religion: s.religion,
      };
      details = { ...s.details, birth_place: 'Bengaluru', uid: `${R.int(2000, 9999)} ${R.int(1000, 9999)} ${R.int(1000, 9999)}` };
      house = s.house_id;
    } else {
      fam = people.family();
      last = fam.surname;
      fields = familyFields(fam);
      details = childDetails(fam, R);
      house = houses[i % houses.length].id;
    }
    const admitted = k === 0 ? addDays('2026-03-02', R.int(0, 36)) : addDays('2026-04-01', R.int(0, 100));
    return {
      fam,
      row: {
        school_id: sid,
        academic_session_id: sessions.current.id,
        first_name: people.child(fam, gender),
        last_name: last,
        gender,
        dob: dobFor(R, k, 2026),
        ...fields,
        class_name: p.cls,
        blood_group: R.pick(BLOOD),
        date_of_admission: admitted,
        status: 'active',
        house_id: house,
        details,
        created_at: `${admitted}T04:30:00Z`,
      },
    };
  });
  kids.sort((a, b) => a.row.date_of_admission.localeCompare(b.row.date_of_admission));
  kids.forEach((k, i) => {
    k.row.admission_no = `ADM${String(maxNo + i + 1).padStart(4, '0')}`;
  });
  const inserted = await insertMany('students', kids.map((k) => k.row), { chunk: 100, select: 'id, admission_no' });

  // Guardians: a sibling's family already has them; a new family gets two.
  const links = [];
  for (const k of kids) {
    const id = inserted.find((r) => r.admission_no === k.row.admission_no).id;
    if (k.fam.sibling) {
      const existing = must(
        'sibling guardians',
        await db.from('guardians').select('id, relation').eq('school_id', sid).in('phone', [k.fam.sibling.phone, k.fam.sibling.details?.mother_mobile ?? '']),
      );
      for (const g of existing) links.push({ school_id: sid, guardian_id: g.id, student_id: id, relation: g.relation, is_primary: g.relation === 'father' });
    } else {
      const [father, mother] = await insertMany(
        'guardians',
        [
          { school_id: sid, full_name: k.fam.father, phone: k.fam.fatherPhone, email: k.fam.fatherEmail, relation: 'father' },
          { school_id: sid, full_name: k.fam.mother, phone: k.fam.motherPhone, email: k.fam.motherEmail, relation: 'mother' },
        ],
        { select: 'id' },
      );
      links.push({ school_id: sid, guardian_id: father.id, student_id: id, relation: 'father', is_primary: true });
      links.push({ school_id: sid, guardian_id: mother.id, student_id: id, relation: 'mother', is_primary: false });
    }
  }
  await insertMany('guardian_students', links, { select: null });
  console.log(`✓ ${kids.length} new admissions (${sibFamilies.length} younger siblings), ADM${String(maxNo + 1).padStart(4, '0')}–${kids.at(-1).row.admission_no.slice(3)}`);
}

/** Promotion clears sections and roll numbers; the new year assigns its own. */
async function assignSectionsAndRolls(sid, session) {
  banner(`sections + roll numbers ${session.name}`);
  const roll = await selectAll('current roll', () =>
    db.from('students').select('id, first_name, last_name, class_name, section, roll_no, status, promoted_from_id').eq('academic_session_id', session.id).order('admission_no'),
  );
  const past = await selectAll('past sections', () =>
    db.from('students').select('id, section').eq('school_id', sid).not('section', 'is', null).order('id'),
  );
  const prevSection = new Map(past.map((p) => [p.id, p.section]));
  let changed = 0;
  for (const c of CLASSES) {
    const inClass = roll.filter((s) => s.class_name === c.name);
    if (!inClass.length) continue;
    // Keep last year's section where the class has it; otherwise balance.
    const counts = Object.fromEntries(c.sections.map((s) => [s, inClass.filter((x) => x.section === s).length]));
    for (const s of inClass.filter((x) => !x.section).sort((a, b) => a.first_name.localeCompare(b.first_name))) {
      const prev = prevSection.get(s.promoted_from_id);
      const sameCount = c.sections.length === (CLASSES[classIndex(c.name) - 1]?.sections.length ?? 0);
      const target = prev && sameCount && c.sections.includes(prev)
        ? prev
        : c.sections.reduce((best, x) => (counts[x] < counts[best] ? x : best), c.sections[0]);
      counts[target]++;
      s.section = target;
      s.dirty = true;
    }
    for (const sec of c.sections) {
      const list = inClass
        .filter((x) => x.section === sec)
        .sort((a, b) => `${a.first_name} ${a.last_name}`.localeCompare(`${b.first_name} ${b.last_name}`));
      // Only rows that actually move: a re-run must not touch 358 rows (and fire
      // their triggers) to write back the values they already hold.
      for (const [i, s] of list.entries()) {
        if (!s.dirty && s.roll_no === i + 1) continue;
        must('section/roll', await db.from('students').update({ section: s.section, roll_no: i + 1 }).eq('id', s.id));
        changed++;
      }
    }
  }
  console.log(changed ? `✓ ${changed} children placed in sections with roll numbers` : '· sections and roll numbers already in place');
}

async function seedCurrentExits(sid, session, staffProfiles) {
  banner(`exits ${session.name}`);
  if ((await countFor('student_exits', sid, (q) => q.eq('academic_session_id', session.id))) > 0) {
    console.log('· already recorded — kept');
    return;
  }
  const roll = await selectAll('current roll', () =>
    db.from('students').select('id, admission_no, class_name, class_id, first_name').eq('academic_session_id', session.id).not('promoted_from_id', 'is', null).order('admission_no'),
  );
  const pick = (cls, n) => roll.filter((s) => s.class_name === cls)[n];
  await issueExit(sid, session, pick('Grade 4', 3), {
    type: 'relocated', reason: 'Family relocating to Chennai', destination: 'Chennai',
    leaving: '2026-08-14', requested: '2026-08-03', issuedOn: '2026-08-17', status: 'issued',
  }, staffProfiles);
  await issueExit(sid, session, pick('Grade 7', 5), {
    type: 'transferred', reason: 'Shifting to a school near new residence in Whitefield', destination: 'Bengaluru',
    leaving: near('2026-11-13'), requested: near('2026-10-27'), status: 'requested',
  }, staffProfiles);
  console.log('✓ 1 TC issued (Aug), 1 leaving request awaiting approval');
}

/* ---- electives ------------------------------------------------------------- */

async function ensureElectives(sid, session, struct) {
  const have = await countFor('student_subjects', sid, (q) => q.in('class_id', struct.classes.map((c) => c.id)));
  if (have > 0) return;
  const electives = must(
    'elective mappings',
    await db.from('class_subjects').select('id, section_id, subject_id, subjects(code)').eq('academic_session_id', session.id).eq('is_elective', true),
  );
  if (!electives.length) return;
  const roll = await selectAll('elective roll', () =>
    db.from('students').select('id, class_id, section_id, details, date_of_admission').eq('academic_session_id', session.id).in('class_name', ['Grade 9', 'Grade 10']).order('id'),
  );
  const rows = [];
  for (const s of roll) {
    const code = s.details?.mother_tongue === 'Kannada' ? 'KAN' : 'HIN';
    const cs = electives.find((e) => e.section_id === s.section_id && e.subjects?.code === code);
    if (!cs) continue;
    rows.push({
      school_id: sid,
      student_id: s.id,
      class_subject_id: cs.id,
      class_id: s.class_id,
      section_id: s.section_id,
      starts_on: s.date_of_admission > session.start_date ? s.date_of_admission : session.start_date,
    });
  }
  await insertMany('student_subjects', rows, { select: null });
  console.log(`✓ ${session.name}: ${rows.length} second-language choices (Grades 9–10)`);
}

/* ---- timetable ------------------------------------------------------------- */

async function ensureTimetable(sid, session, struct, alloc, periods, subjectId) {
  banner(`timetable ${session.name}`);
  if ((await countFor('timetable_entries', sid, (q) => q.eq('academic_session_id', session.id))) > 0) {
    console.log('· already present — kept');
    return;
  }
  const teaching = periods.filter((p) => !p.is_break).sort((a, b) => a.sort_order - b.sort_order);
  const teacherOf = new Map(alloc.mapping.map((m) => [`${m.section.id}:${m.code}`, m.teacher?.id ?? null]));

  let best = null;
  for (let attempt = 0; attempt < 25; attempt++) {
    const R = rng(`${SCHOOL_CODE}-tt-${attempt}`);
    const busy = new Set();
    const rows = [];
    let unstaffed = 0;
    const remaining = new Map();
    for (const sec of struct.sections) {
      const plan = { ...PLAN[sec.level] };
      if (sec.level === 'secondary') delete plan.KAN; // shares the HIN slots
      remaining.set(sec.id, plan);
    }
    for (let day = 1; day <= 6; day++) {
      const usedToday = new Map(struct.sections.map((s) => [s.id, {}]));
      for (const period of teaching) {
        for (const sec of R.shuffle(struct.sections)) {
          const left = remaining.get(sec.id);
          const today = usedToday.get(sec.id);
          const options = Object.keys(left)
            .filter((c) => left[c] > 0)
            .sort((a, b) => (today[a] ?? 0) - (today[b] ?? 0) || left[b] - left[a] || R() - 0.5);
          let code = options.find((c) => (today[c] ?? 0) < 2 && !busy.has(`${teacherOf.get(`${sec.id}:${c}`)}:${day}:${period.id}`));
          let staffId = code ? teacherOf.get(`${sec.id}:${code}`) : null;
          if (!code) {
            code = options[0];
            staffId = null;
            unstaffed++;
          }
          if (!code) continue;
          left[code]--;
          today[code] = (today[code] ?? 0) + 1;
          // The second-language slot alternates between the two languages on paper.
          let shown = code;
          if (sec.level === 'secondary' && code === 'HIN' && (day + period.sort_order) % 2 === 0) {
            shown = 'KAN';
            staffId = teacherOf.get(`${sec.id}:KAN`) ?? null;
            if (staffId && busy.has(`${staffId}:${day}:${period.id}`)) {
              shown = 'HIN';
              staffId = teacherOf.get(`${sec.id}:HIN`);
            }
          }
          if (staffId) busy.add(`${staffId}:${day}:${period.id}`);
          rows.push({
            school_id: sid,
            academic_session_id: session.id,
            class_id: sec.class_id,
            section_id: sec.id,
            weekday: day,
            period_id: period.id,
            subject_id: subjectId(shown),
            staff_id: staffId ?? null,
            room: `Room ${100 + struct.sections.indexOf(sec) + 1}`,
          });
        }
      }
    }
    if (!best || unstaffed < best.unstaffed) best = { rows, unstaffed };
    if (unstaffed === 0) break;
  }
  await insertMany('timetable_entries', best.rows, { select: null });
  console.log(`✓ ${best.rows.length} timetable slots (${best.unstaffed} without a free teacher)`);
}

/* -------------------------------------------------------------------------- */
/* Main                                                                        */
/* -------------------------------------------------------------------------- */

async function main() {
  const school = await getSchool();
  const sid = school.id;
  console.log(`Seeding ${school.code} (${school.name}) as a running school, up to ${AS_OF}`);

  await ensureSchoolProfile(sid);
  const sessions = await ensureSessions(sid);
  const org = await ensureOrganisation(sid);
  const staff = await ensureStaff(sid, org);
  await ensureLogins(sid, staff);
  await ensureRoleGrants(sid);
  const staffProfiles = Object.fromEntries(
    Object.keys(LOGINS).map((k) => [k, staff.find((s) => s.teaching?.login === k)?.profile_id ?? null]),
  );
  const { houses, periods } = await ensureHousesAndPeriods(sid, staff);
  const subjectId = await ensureSubjects(sid);
  await ensureHolidays(sid, sessions);

  banner('classes, sections, terms');
  const pastStruct = await ensureStructure(sid, sessions.past, YEARS.past.start);
  const currentStruct = await ensureStructure(sid, sessions.current, YEARS.current.start);

  banner('subject teachers');
  const pastAlloc = allocate(staff, pastStruct, YEARS.past.start, 1, { 'Grade 4 A': 'Deepa' });
  const currentAlloc = allocate(staff, currentStruct, YEARS.current.start, 0, { 'Grade 5 A': 'Deepa' });
  await ensureMappings(sid, sessions.past, pastStruct, pastAlloc, subjectId);
  await ensureMappings(sid, sessions.current, currentStruct, currentAlloc, subjectId);

  const people = makePeople(rng(`${SCHOOL_CODE}-people`));
  const past = await seedPastStudents(sid, sessions.past, pastStruct, houses, people);
  await ensureGuardians(sid, past?.families ?? null);
  await ensureElectives(sid, sessions.past, pastStruct);
  await seedPastExits(sid, sessions.past, staffProfiles);

  await promoteAll(sid, sessions);
  await seedNewAdmissions(sid, sessions, houses, people);
  await assignSectionsAndRolls(sid, sessions.current);
  await ensureElectives(sid, sessions.current, currentStruct);
  await seedCurrentExits(sid, sessions.current, staffProfiles);

  // Promotion carries guardian links forward; anything it missed is linked here.
  banner('guardian links across years');
  const currentRows = await selectAll('current rows', () =>
    db.from('students').select('id, promoted_from_id').eq('academic_session_id', sessions.current.id).not('promoted_from_id', 'is', null).order('id'),
  );
  const linksAll = await selectAll('links', () =>
    db.from('guardian_students').select('guardian_id, student_id, relation, is_primary').eq('school_id', sid).order('id'),
  );
  const linked = new Set(linksAll.map((l) => l.student_id));
  const carry = [];
  for (const row of currentRows) {
    if (linked.has(row.id)) continue;
    for (const l of linksAll.filter((x) => x.student_id === row.promoted_from_id)) {
      carry.push({ school_id: sid, guardian_id: l.guardian_id, student_id: row.id, relation: l.relation, is_primary: l.is_primary });
    }
  }
  if (carry.length) await insertMany('guardian_students', carry, { chunk: 300, select: null });
  console.log(carry.length ? `✓ linked ${carry.length} guardians onto promoted rows` : '· promotion carried every link');

  await ensureTimetable(sid, sessions.current, currentStruct, currentAlloc, periods, subjectId);

  banner('done');
  for (const s of [sessions.past, sessions.current]) {
    const active = await countFor('students', sid, (q) => q.eq('academic_session_id', s.id).eq('status', 'active'));
    const all = await countFor('students', sid, (q) => q.eq('academic_session_id', s.id));
    console.log(`  ${s.name}: ${all} student rows (${active} active)`);
  }
  console.log(`  staff: ${staff.length}`);
  console.log('  logins:');
  for (const l of Object.values(LOGINS)) console.log(`    ${l.email.padEnd(32)} ${l.roleName.padEnd(14)} ${l.password ?? PASSWORD}`);
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
