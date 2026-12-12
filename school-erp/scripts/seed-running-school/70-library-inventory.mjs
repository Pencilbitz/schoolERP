/**
 * Stage 70 — Library, Inventory/Stores, Procurement and Fixed Assets for a
 * school that has been running for two academic years.
 *
 *   Library     two libraries with their masters, ~270 titles / ~600 copies,
 *               a card for every Grade 3–10 child each year and for staff, and
 *               two years of circulation driven through the product's own RPCs
 *               (issue, renew, return, reserve, fines, lost/damaged, stock
 *               verification, the purchase request → order → goods receipt).
 *   Inventory   four stores, item master with uniform sizes as variants,
 *               suppliers, requests → requirements → quotations → orders →
 *               goods receipts → bills, issues to departments, kit and uniform
 *               sales to children each April/June, returns, adjustments and
 *               transfers. Current stock is the ledger, never typed in.
 *   Assets      categories, locations, ~80 assets and the 2025-26 year-end
 *               physical verification with its discrepancies.
 *
 * ── How the history is made ─────────────────────────────────────────────────
 * The RPCs stamp `now()`. The library is therefore planned first as a day-by-
 * day simulation (copies, cards, reservations, fines, who may borrow when —
 * the same rules the RPCs enforce), the plan is replayed against those rules
 * in memory, and only then executed in strict time order. Each loan's dates
 * are moved to its planned dates afterwards (a loan that earned a fine is
 * moved the moment it comes back, so the fine is real when it is collected).
 *
 * ── Re-running ──────────────────────────────────────────────────────────────
 * Library ledger rows cannot be deleted (0210/0215 triggers), so circulation
 * RESUMES: every planned step is checked against the database and skipped if
 * it already happened. Inventory and asset history can be deleted, so a
 * half-finished inventory run is cleared (this school only) and redone.
 *
 * ── Messages ────────────────────────────────────────────────────────────────
 * `library_notification_settings` is written FIRST with every category and
 * channel off: the hourly library sweep (0479) reads it, and a school with no
 * row gets every notice. Nothing here queues or sends a message.
 *
 *   node scripts/seed-running-school/70-library-inventory.mjs
 *   DRY=1 node scripts/seed-running-school/70-library-inventory.mjs   (plan + checks only)
 */
import {
  AS_OF,
  addDays,
  banner,
  db,
  insertMany,
  loadContext,
  must,
  rng,
  selectAll,
  signedIn,
  weekday,
} from './lib.mjs';

const DRY = process.env.DRY === '1';
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null; // library,inventory,assets
const wants = (part) => !ONLY || ONLY.has(part);

/* -------------------------------------------------------------------------- */
/* Small plumbing                                                              */
/* -------------------------------------------------------------------------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TRANSIENT = /timeout|timed out|fetch failed|ECONNRESET|ETIMEDOUT|socket hang up|network|502|503|504|canceling statement/i;

/** Run a PostgREST call, retrying once on a timeout or dropped connection. */
async function q(label, fn) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fn();
    } catch (error) {
      res = { error: { message: String(error?.message ?? error) } };
    }
    if (!res.error) return res.data;
    if (attempt === 0 && TRANSIENT.test(res.error.message ?? '')) {
      await sleep(2000);
      continue;
    }
    const err = new Error(`✗ ${label}: ${res.error.message}${res.error.details ? ` — ${res.error.details}` : ''}`);
    err.cause = res.error;
    throw err;
  }
}

/**
 * A write that must not happen twice. On a transient failure the caller's
 * `already` check decides whether the first attempt landed before retrying.
 */
async function once(label, fn, already) {
  let res;
  try {
    res = await fn();
  } catch (error) {
    res = { error: { message: String(error?.message ?? error) } };
  }
  if (!res.error) return res.data;
  if (TRANSIENT.test(res.error.message ?? '')) {
    await sleep(2500);
    const done = await already();
    if (done !== undefined && done !== null && done !== false) return done;
    return q(label, fn);
  }
  throw new Error(`✗ ${label}: ${res.error.message}${res.error.details ? ` — ${res.error.details}` : ''}`);
}

/** Update many rows with different values: an upsert of whole rows keyed on id. */
async function upsertRows(table, rows, chunk = 400) {
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    await q(`upsert ${table} [${i}]`, () => db.from(table).upsert(part, { onConflict: 'id' }));
  }
}

const ts = (date, hms) => new Date(`${date}T${hms.length === 5 ? `${hms}:00` : hms}+05:30`).toISOString();
const hms = (secs) => {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = Math.floor(secs % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};
const toSecs = (hhmm) => {
  const [h, m, s = 0] = hhmm.split(':').map(Number);
  return h * 3600 + m * 60 + s;
};
const dayOf = (isoTs) => new Date(new Date(isoTs).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400e3);
const money = (n) => Math.round(n * 100) / 100;
const pad = (n, w) => String(n).padStart(w, '0');
const gradeNo = (className) => {
  const m = /Grade (\d+)/.exec(className ?? '');
  return m ? Number(m[1]) : 0;
};

/** ISBN-13 with a valid check digit. */
function isbn13(prefix, R) {
  let body = prefix;
  while (body.length < 12) body += String(R.int(0, 9));
  const sum = [...body].reduce((acc, d, i) => acc + Number(d) * (i % 2 ? 3 : 1), 0);
  return body + String((10 - (sum % 10)) % 10);
}

/* ========================================================================== */
/*                                   LIBRARY                                   */
/* ========================================================================== */

const LIB_FIRST_DAY = '2025-04-02'; // the day the school went live on the system
const CATALOGUED_ON = '2025-03-26'; // the register was keyed in the week before

const LIBRARIES = [
  {
    key: 'M',
    library_name: 'Main Library',
    library_code: 'MAIN',
    branch: 'Senior Block, First Floor',
    working_days: [1, 2, 3, 4, 5, 6],
    opening_time: '08:30',
    closing_time: '16:30',
  },
  {
    key: 'J',
    library_name: 'Junior Library',
    library_code: 'JUN',
    branch: 'Primary Block, Ground Floor',
    working_days: [1, 2, 3, 4, 5, 6],
    opening_time: '08:45',
    closing_time: '15:30',
  },
];

// [code, name, subcategory, description]
const LIB_CATEGORIES = [
  ['FIC', 'Fiction', 'Novels & Short Stories', 'Novels and story collections in every language'],
  ['BIO', 'Biography & Autobiography', null, 'Lives and memoirs'],
  ['SCI', 'Science & Technology', 'Popular Science', 'Science, mathematics and technology for the general reader'],
  ['HIS', 'History & Geography', null, 'Indian and world history, atlases'],
  ['REF', 'Reference', 'Dictionaries, Encyclopaedias, Yearbooks', 'Reference-only — read in the library'],
  ['TXT', 'Textbooks & Study Aids', 'Book Bank', 'NCERT and supplementary texts kept for the book bank'],
  ['COM', 'Comics & Graphic Novels', null, 'Amar Chitra Katha, Tinkle, Tintin, Asterix'],
  ['MYT', 'Mythology & Folklore', null, 'Epics, Panchatantra, Jataka and folk tales'],
  ['POE', 'Poetry & Drama', null, 'Poetry collections and plays'],
  ['MAG', 'Magazines & Periodicals', null, 'Subscribed magazines — bound by year'],
  ['TCH', 'Teacher Resources', 'Pedagogy & Professional Reading', 'For teaching staff'],
  ['GK', 'General Knowledge', 'Quiz & Activity', 'Quiz, facts and activity books'],
];

const LIB_BOOK_TYPES = [
  ['GEN', 'General Book', 'Fiction and non-fiction for lending'],
  ['TXT', 'Textbook', 'Prescribed and supplementary textbooks'],
  ['REF', 'Reference Book', 'Not for lending'],
  ['PIC', 'Picture Book', 'Illustrated books for young readers'],
  ['COM', 'Comic / Graphic Novel', null],
  ['MAG', 'Magazine / Periodical', 'Bound volumes and current issues'],
];

const LIB_LANGUAGES = ['English', 'Hindi', 'Kannada', 'Sanskrit'];

// [name, city, state, website]
const LIB_PUBLISHERS = {
  'Puffin Books': ['Gurugram', 'Haryana', 'penguin.co.in'],
  'Penguin Random House India': ['Gurugram', 'Haryana', 'penguin.co.in'],
  'Rupa Publications': ['New Delhi', 'Delhi', 'rupapublications.co.in'],
  'HarperCollins India': ['Noida', 'Uttar Pradesh', 'harpercollins.co.in'],
  'Scholastic India': ['Gurugram', 'Haryana', 'scholastic.co.in'],
  'Amar Chitra Katha': ['Mumbai', 'Maharashtra', 'amarchitrakatha.com'],
  'Bloomsbury India': ['New Delhi', 'Delhi', 'bloomsbury.com'],
  'Hachette India': ['Gurugram', 'Haryana', 'hachetteindia.com'],
  'Pan Macmillan India': ['New Delhi', 'Delhi', 'panmacmillan.com'],
  NCERT: ['New Delhi', 'Delhi', 'ncert.nic.in'],
  'S. Chand Publishing': ['New Delhi', 'Delhi', 'schandpublishing.com'],
  'Oxford University Press India': ['New Delhi', 'Delhi', 'india.oup.com'],
  'National Book Trust': ['New Delhi', 'Delhi', 'nbtindia.gov.in'],
  'Pratham Books': ['Bengaluru', 'Karnataka', 'prathambooks.org'],
  'Tulika Publishers': ['Chennai', 'Tamil Nadu', 'tulikabooks.com'],
  'Universities Press': ['Hyderabad', 'Telangana', 'universitiespress.com'],
  'Navajivan Trust': ['Ahmedabad', 'Gujarat', 'navajivantrust.org'],
  'Indian Thought Publications': ['Chennai', 'Tamil Nadu', null],
  'Om Books International': ['Noida', 'Uttar Pradesh', 'ombooksinternational.com'],
  'Westland Books': ['Chennai', 'Tamil Nadu', 'westlandbooks.in'],
  'Bharatiya Vidya Bhavan': ['Mumbai', 'Maharashtra', 'bhavans.info'],
  'Rajkamal Prakashan': ['New Delhi', 'Delhi', 'rajkamalprakashan.com'],
  'Rajpal & Sons': ['New Delhi', 'Delhi', null],
  'Lokbharti Prakashan': ['Prayagraj', 'Uttar Pradesh', null],
  'Bharatiya Jnanpith': ['New Delhi', 'Delhi', 'jnanpith.net'],
  'Udayaravi Prakashana': ['Mysuru', 'Karnataka', null],
  'Sahitya Bhandara': ['Bengaluru', 'Karnataka', null],
  'Pustaka Prakashana': ['Mysuru', 'Karnataka', null],
  'Navakarnataka Publications': ['Bengaluru', 'Karnataka', null],
  'Sapna Book House': ['Bengaluru', 'Karnataka', null],
  'Akshara Prakashana': ['Heggodu', 'Karnataka', null],
  'Karnataka Rajya Vijnana Parishat': ['Bengaluru', 'Karnataka', null],
  'Malayala Manorama': ['Kottayam', 'Kerala', null],
  'Dorling Kindersley': ['London', null, 'dk.com'],
  'Lucent Publications': ['Patna', 'Bihar', null],
  'Dhanpat Rai Publications': ['New Delhi', 'Delhi', null],
  'Bharati Bhawan': ['Patna', 'Bihar', null],
  'Orient Paperbacks': ['New Delhi', 'Delhi', null],
  'Vintage Books': ['London', null, null],
  'Bantam Books': ['New York', null, null],
  'Random House': ['New York', null, null],
  'W. W. Norton': ['New York', null, null],
  'Picador India': ['New Delhi', 'Delhi', null],
  'Jaico Publishing House': ['Mumbai', 'Maharashtra', 'jaicobooks.com'],
  'Living Media India': ['Noida', 'Uttar Pradesh', null],
  'CSIR-NIScPR': ['New Delhi', 'Delhi', null],
  'Delhi Press': ['New Delhi', 'Delhi', null],
  'Asian Educational Services': ['New Delhi', 'Delhi', null],
  'Duckbill Books': ['Chennai', 'Tamil Nadu', null],
  'Little, Brown Books': ['New York', null, null],
  'Vikas Publishing House': ['Noida', 'Uttar Pradesh', null],
};

/*
 * The catalogue. [library, category, type, language, title, authors, publisher,
 * year, copies, price, grades, popularity 1-10, extra]
 *   library   J = Junior (Grades 3-5), M = Main (Grades 6-10 and staff)
 *   grades    '3-5', '6-10', '8-10', 'staff' — who it is pitched at
 *   extra     ref (reference only), subj (subject code), mag, donated, isbn:false
 */
const B = (lib, cat, type, lang, title, authors, publisher, year, copies, price, grades, pop, extra = {}) => ({
  lib, cat, type, lang, title, authors, publisher, year, copies, price, grades, pop, ...extra,
});

const BOOKS = [
  // ── Junior Library ─────────────────────────────────────────────────────────
  B('J', 'COM', 'COM', 'English', 'Krishna', 'Anant Pai', 'Amar Chitra Katha', 1975, 3, 95, '3-5', 7),
  B('J', 'COM', 'COM', 'English', 'Hanuman', 'Anant Pai', 'Amar Chitra Katha', 1971, 3, 95, '3-5', 7),
  B('J', 'COM', 'COM', 'English', 'Tenali Raman', 'Anant Pai', 'Amar Chitra Katha', 1977, 3, 95, '3-5', 8),
  B('J', 'COM', 'COM', 'English', 'Birbal the Wise', 'Anant Pai', 'Amar Chitra Katha', 1976, 3, 95, '3-5', 8),
  B('J', 'COM', 'COM', 'English', 'Shivaji', 'Anant Pai', 'Amar Chitra Katha', 1971, 2, 95, '3-5', 6),
  B('J', 'COM', 'COM', 'English', 'Rani of Jhansi', 'Anant Pai', 'Amar Chitra Katha', 1973, 2, 95, '3-5', 6),
  B('J', 'COM', 'COM', 'English', 'Vikram and Vetal', 'Anant Pai', 'Amar Chitra Katha', 1982, 2, 120, '3-5', 7),
  B('J', 'COM', 'COM', 'English', 'Jataka Tales: The Golden Swan', 'Anant Pai', 'Amar Chitra Katha', 1979, 2, 95, '3-5', 5),
  B('J', 'COM', 'COM', 'English', 'Ganesha', 'Anant Pai', 'Amar Chitra Katha', 1973, 2, 95, '3-5', 6),
  B('J', 'COM', 'COM', 'English', 'Kittur Chennamma', 'Anant Pai', 'Amar Chitra Katha', 1980, 2, 95, '3-5', 5),
  B('J', 'COM', 'COM', 'English', 'Suppandi Collection Vol. 1', 'Tinkle Editorial Team', 'Amar Chitra Katha', 2012, 3, 175, '3-5', 9),
  B('J', 'COM', 'COM', 'English', 'Shikari Shambu Collection', 'Tinkle Editorial Team', 'Amar Chitra Katha', 2014, 2, 175, '3-5', 8),
  B('J', 'COM', 'COM', 'English', 'Tinkle Double Digest No. 12', 'Tinkle Editorial Team', 'Amar Chitra Katha', 2019, 2, 150, '3-5', 8),
  B('J', 'COM', 'COM', 'English', 'Tintin: Destination Moon', 'Hergé', 'Hachette India', 1953, 2, 450, '3-5', 7),
  B('J', 'COM', 'COM', 'English', 'Asterix the Gaul', 'René Goscinny; Albert Uderzo', 'Hachette India', 1961, 2, 450, '3-5', 7),
  B('J', 'FIC', 'GEN', 'English', 'The Blue Umbrella', 'Ruskin Bond', 'Rupa Publications', 1980, 3, 195, '3-5', 7),
  B('J', 'FIC', 'GEN', 'English', "Grandfather's Private Zoo", 'Ruskin Bond', 'Puffin Books', 1967, 2, 199, '3-5', 6),
  B('J', 'FIC', 'GEN', 'English', "Panther's Moon and Other Stories", 'Ruskin Bond', 'Puffin Books', 1991, 2, 250, '3-5', 5),
  B('J', 'FIC', 'GEN', 'English', 'The Cherry Tree', 'Ruskin Bond', 'Puffin Books', 1980, 2, 175, '3-5', 4),
  B('J', 'FIC', 'GEN', 'English', 'Getting Granny\'s Glasses', 'Ruskin Bond', 'Puffin Books', 1985, 2, 150, '3-5', 4),
  B('J', 'FIC', 'GEN', 'English', "Uncle Ken's Rumble in the Jungle", 'Ruskin Bond', 'Puffin Books', 2014, 2, 199, '3-5', 5),
  B('J', 'FIC', 'GEN', 'English', 'How I Taught My Grandmother to Read', 'Sudha Murty', 'Puffin Books', 2004, 3, 250, '3-5', 8),
  B('J', 'FIC', 'GEN', 'English', "Grandma's Bag of Stories", 'Sudha Murty', 'Puffin Books', 2012, 3, 250, '3-5', 9),
  B('J', 'FIC', 'GEN', 'English', 'The Magic Drum and Other Favourite Stories', 'Sudha Murty', 'Puffin Books', 2006, 2, 250, '3-5', 7),
  B('J', 'FIC', 'GEN', 'English', 'The Bird with Golden Wings', 'Sudha Murty', 'Puffin Books', 2009, 2, 199, '3-5', 6),
  B('J', 'FIC', 'GEN', 'English', 'The Magic of the Lost Temple', 'Sudha Murty', 'Puffin Books', 2015, 3, 250, '3-5', 8),
  B('J', 'MYT', 'GEN', 'English', 'How the Onion Got Its Layers', 'Sudha Murty', 'Puffin Books', 2019, 2, 299, '3-5', 6),
  B('J', 'MYT', 'GEN', 'English', 'The Upside-Down King', 'Sudha Murty', 'Puffin Books', 2018, 2, 250, '3-5', 6),
  B('J', 'FIC', 'GEN', 'English', 'Matilda', 'Roald Dahl', 'Puffin Books', 1988, 3, 299, '3-5', 9),
  B('J', 'FIC', 'GEN', 'English', 'Charlie and the Chocolate Factory', 'Roald Dahl', 'Puffin Books', 1964, 3, 299, '3-5', 10),
  B('J', 'FIC', 'GEN', 'English', 'The BFG', 'Roald Dahl', 'Puffin Books', 1982, 2, 299, '3-5', 8),
  B('J', 'FIC', 'GEN', 'English', 'Fantastic Mr Fox', 'Roald Dahl', 'Puffin Books', 1970, 2, 250, '3-5', 7),
  B('J', 'FIC', 'GEN', 'English', "George's Marvellous Medicine", 'Roald Dahl', 'Puffin Books', 1981, 2, 250, '3-5', 7),
  B('J', 'FIC', 'GEN', 'English', 'The Twits', 'Roald Dahl', 'Puffin Books', 1980, 2, 250, '3-5', 7),
  B('J', 'FIC', 'GEN', 'English', 'James and the Giant Peach', 'Roald Dahl', 'Puffin Books', 1961, 2, 299, '3-5', 6),
  B('J', 'FIC', 'GEN', 'English', 'Five on a Treasure Island', 'Enid Blyton', 'Hachette India', 1942, 3, 250, '3-5', 8),
  B('J', 'FIC', 'GEN', 'English', 'Five Go Adventuring Again', 'Enid Blyton', 'Hachette India', 1943, 2, 250, '3-5', 7),
  B('J', 'FIC', 'GEN', 'English', 'The Secret Seven', 'Enid Blyton', 'Hachette India', 1949, 2, 225, '3-5', 7),
  B('J', 'FIC', 'GEN', 'English', 'The Magic Faraway Tree', 'Enid Blyton', 'Hachette India', 1943, 2, 299, '3-5', 8),
  B('J', 'FIC', 'GEN', 'English', 'The Enchanted Wood', 'Enid Blyton', 'Hachette India', 1939, 2, 299, '3-5', 6),
  B('J', 'FIC', 'GEN', 'English', 'First Term at Malory Towers', 'Enid Blyton', 'Hachette India', 1946, 2, 250, '3-5', 6),
  B('J', 'FIC', 'GEN', 'English', 'The Naughtiest Girl in the School', 'Enid Blyton', 'Hachette India', 1940, 2, 250, '3-5', 5),
  B('J', 'FIC', 'GEN', 'English', 'Lost Treasure of the Emerald Eye', 'Geronimo Stilton', 'Scholastic India', 2004, 2, 350, '3-5', 9),
  B('J', 'FIC', 'GEN', 'English', 'The Curse of the Cheese Pyramid', 'Geronimo Stilton', 'Scholastic India', 2004, 2, 350, '3-5', 8),
  B('J', 'FIC', 'GEN', 'English', 'Cat and Mouse in a Haunted House', 'Geronimo Stilton', 'Scholastic India', 2004, 2, 350, '3-5', 8),
  B('J', 'FIC', 'GEN', 'English', 'Diary of a Wimpy Kid', 'Jeff Kinney', 'Puffin Books', 2007, 3, 399, '3-5', 10),
  B('J', 'FIC', 'GEN', 'English', 'Diary of a Wimpy Kid: Rodrick Rules', 'Jeff Kinney', 'Puffin Books', 2008, 2, 399, '3-5', 9),
  B('J', 'FIC', 'GEN', 'English', 'Diary of a Wimpy Kid: The Last Straw', 'Jeff Kinney', 'Puffin Books', 2009, 2, 399, '3-5', 8),
  B('J', 'FIC', 'GEN', 'English', 'Diary of a Wimpy Kid: Dog Days', 'Jeff Kinney', 'Puffin Books', 2009, 2, 399, '3-5', 8),
  B('J', 'FIC', 'GEN', 'English', "Charlotte's Web", 'E. B. White', 'Puffin Books', 1952, 2, 299, '3-5', 6),
  B('J', 'FIC', 'GEN', 'English', 'Stuart Little', 'E. B. White', 'Puffin Books', 1945, 2, 299, '3-5', 5),
  B('J', 'FIC', 'GEN', 'English', 'Swami and Friends', 'R. K. Narayan', 'Indian Thought Publications', 1935, 2, 195, '3-5', 5),
  B('J', 'FIC', 'PIC', 'English', 'The Cat in the Hat', 'Dr. Seuss', 'HarperCollins India', 1957, 2, 350, '3-5', 4),
  B('J', 'FIC', 'PIC', 'English', 'Green Eggs and Ham', 'Dr. Seuss', 'HarperCollins India', 1960, 2, 350, '3-5', 4),
  B('J', 'FIC', 'PIC', 'English', 'Gajapati Kulapati', 'Ashok Rajagopalan', 'Tulika Publishers', 2010, 2, 160, '3-5', 5),
  B('J', 'FIC', 'PIC', 'English', "Ammachi's Amazing Machines", 'Rajiv Eipe', 'Pratham Books', 2016, 2, 65, '3-5', 5),
  B('J', 'FIC', 'PIC', 'English', 'Too Much Noise!', 'Pratham Books Editorial Team', 'Pratham Books', 2014, 2, 50, '3-5', 3),
  B('J', 'FIC', 'GEN', 'English', 'The Adventures of Feluda: The Golden Fortress', 'Satyajit Ray', 'Puffin Books', 1971, 2, 250, '3-5', 5),
  B('J', 'MYT', 'GEN', 'English', 'Panchatantra Tales', 'Vishnu Sharma', 'Om Books International', 2012, 3, 199, '3-5', 7),
  B('J', 'MYT', 'GEN', 'English', '101 Tales of Akbar and Birbal', 'Om Books Editorial Team', 'Om Books International', 2014, 2, 225, '3-5', 7),
  B('J', 'MYT', 'GEN', 'English', 'Tales of Tenali Raman', 'Om Books Editorial Team', 'Om Books International', 2013, 2, 199, '3-5', 7),
  B('J', 'MYT', 'GEN', 'English', 'The Puffin Book of Jataka Tales', 'Ravi Kumar', 'Puffin Books', 2003, 2, 250, '3-5', 4),
  B('J', 'MYT', 'GEN', 'English', 'Folk Tales from Karnataka', 'National Book Trust Editorial Board', 'National Book Trust', 2005, 2, 85, '3-5', 3),
  B('J', 'GK', 'GEN', 'English', 'Tell Me Why: Animals', 'Manorama Editorial Board', 'Malayala Manorama', 2018, 2, 180, '3-5', 6),
  B('J', 'GK', 'GEN', 'English', 'Tell Me Why: Our Earth', 'Manorama Editorial Board', 'Malayala Manorama', 2019, 2, 180, '3-5', 5),
  B('J', 'GK', 'GEN', 'English', '1000 Amazing Facts for Kids', 'Om Books Editorial Team', 'Om Books International', 2017, 2, 299, '3-5', 7),
  B('J', 'SCI', 'REF', 'English', 'My First Encyclopedia of Science', 'Dorling Kindersley', 'Dorling Kindersley', 2019, 1, 899, '3-5', 3, { ref: true, subj: 'EVS' }),
  B('J', 'REF', 'REF', 'English', 'Oxford Junior Illustrated Dictionary', 'Oxford Dictionaries', 'Oxford University Press India', 2018, 2, 495, '3-5', 2, { ref: true, subj: 'ENG' }),
  B('J', 'GK', 'GEN', 'English', 'National Geographic Kids Almanac 2025', 'National Geographic Kids', 'Scholastic India', 2024, 1, 799, '3-5', 6),
  B('J', 'MAG', 'MAG', 'English', 'Tinkle (Monthly) — 2025 bound volume', 'Tinkle Editorial Team', 'Amar Chitra Katha', 2025, 2, 600, '3-5', 7, { mag: true }),
  B('J', 'MAG', 'MAG', 'English', 'Magic Pot (Weekly) — 2025 bound volume', 'Magic Pot Editorial Team', 'Malayala Manorama', 2025, 1, 520, '3-5', 5, { mag: true }),
  B('J', 'MAG', 'MAG', 'Hindi', 'Champak (Hindi) — 2025 bound volume', 'Champak Sampadak Mandal', 'Delhi Press', 2025, 1, 480, '3-5', 4, { mag: true }),
  B('J', 'MAG', 'MAG', 'Kannada', 'Bala Vijnana — 2025 bound volume', 'Karnataka Rajya Vijnana Parishat', 'Karnataka Rajya Vijnana Parishat', 2025, 1, 240, '3-5', 3, { mag: true }),
  B('J', 'MYT', 'GEN', 'Hindi', 'Panchatantra ki Kahaniyan', 'Vishnu Sharma', 'Rajpal & Sons', 2010, 2, 150, '3-5', 5),
  B('J', 'MYT', 'GEN', 'Hindi', 'Akbar Birbal ke Kisse', 'Rajpal Sampadak Mandal', 'Rajpal & Sons', 2012, 2, 150, '3-5', 5),
  B('J', 'MYT', 'GEN', 'Hindi', 'Tenaliram ki Kahaniyan', 'Rajpal Sampadak Mandal', 'Rajpal & Sons', 2013, 2, 150, '3-5', 4),
  B('J', 'FIC', 'GEN', 'Hindi', 'Idgah aur Anya Kahaniyan', 'Premchand', 'Rajkamal Prakashan', 2005, 2, 125, '3-5', 4),
  B('J', 'FIC', 'GEN', 'Hindi', 'Bal Kahaniyan', 'National Book Trust Editorial Board', 'National Book Trust', 2008, 2, 70, '3-5', 3),
  B('J', 'MYT', 'GEN', 'Kannada', 'Panchatantra Kathegalu', 'Vishnu Sharma', 'Navakarnataka Publications', 2009, 2, 120, '3-5', 5),
  B('J', 'MYT', 'GEN', 'Kannada', 'Akbar Birbal Kathegalu', 'Navakarnataka Sampadaka Mandali', 'Navakarnataka Publications', 2011, 2, 110, '3-5', 4),
  B('J', 'MYT', 'GEN', 'Kannada', 'Tenali Ramakrishna Kathegalu', 'Navakarnataka Sampadaka Mandali', 'Navakarnataka Publications', 2011, 2, 110, '3-5', 4),
  B('J', 'POE', 'GEN', 'Kannada', 'Bommanahalliya Kindari Jogi', 'Kuvempu', 'Udayaravi Prakashana', 1936, 2, 60, '3-5', 4),
  B('J', 'MYT', 'GEN', 'Kannada', 'Karnatakada Janapada Kathegalu', 'Navakarnataka Sampadaka Mandali', 'Navakarnataka Publications', 2014, 2, 140, '3-5', 3),
  B('J', 'FIC', 'GEN', 'Kannada', 'Makkala Kathegalu', 'Sudha Murty', 'Sapna Book House', 2016, 2, 150, '3-5', 4),
  B('J', 'TXT', 'TXT', 'English', 'Looking Around — EVS Textbook for Class V', 'NCERT', 'NCERT', 2023, 3, 65, '3-5', 2, { subj: 'EVS' }),
  B('J', 'TXT', 'TXT', 'English', 'Math-Magic — Textbook for Class V', 'NCERT', 'NCERT', 2023, 3, 65, '3-5', 2, { subj: 'MATH' }),
  B('J', 'TXT', 'TXT', 'English', 'Marigold — English Textbook for Class V', 'NCERT', 'NCERT', 2023, 3, 65, '3-5', 2, { subj: 'ENG' }),
  B('J', 'SCI', 'GEN', 'English', 'The Way Things Work (Junior Edition)', 'David Macaulay', 'Dorling Kindersley', 2016, 1, 1150, '3-5', 4, { subj: 'EVS' }),
  B('J', 'FIC', 'GEN', 'English', 'The Very Busy Spider and Other Stories', 'Pratham Books Editorial Team', 'Pratham Books', 2015, 2, 60, '3-5', 3),
  B('J', 'FIC', 'GEN', 'English', 'Simply Nanju', 'Zainab Sulaiman', 'Duckbill Books', 2017, 2, 225, '3-5', 4),

  // ── Main Library ───────────────────────────────────────────────────────────
  B('M', 'BIO', 'GEN', 'English', 'Wings of Fire', 'A. P. J. Abdul Kalam; Arun Tiwari', 'Universities Press', 1999, 4, 350, '6-10', 9),
  B('M', 'BIO', 'GEN', 'English', 'Ignited Minds', 'A. P. J. Abdul Kalam', 'Penguin Random House India', 2002, 2, 299, '8-10', 6),
  B('M', 'BIO', 'GEN', 'English', 'My Journey: Transforming Dreams into Actions', 'A. P. J. Abdul Kalam', 'Rupa Publications', 2013, 2, 250, '6-10', 6),
  B('M', 'BIO', 'GEN', 'English', 'The Story of My Experiments with Truth', 'M. K. Gandhi', 'Navajivan Trust', 1927, 3, 100, '8-10', 5),
  B('M', 'BIO', 'GEN', 'English', 'The Diary of a Young Girl', 'Anne Frank', 'Penguin Random House India', 1947, 2, 250, '8-10', 7),
  B('M', 'BIO', 'GEN', 'English', 'I Am Malala', 'Malala Yousafzai; Christina Lamb', 'Hachette India', 2013, 2, 399, '8-10', 7),
  B('M', 'BIO', 'GEN', 'English', 'Playing It My Way', 'Sachin Tendulkar; Boria Majumdar', 'Hachette India', 2014, 2, 899, '6-10', 8),
  B('M', 'BIO', 'GEN', 'English', 'Long Walk to Freedom', 'Nelson Mandela', 'Little, Brown Books', 1994, 1, 650, 'staff', 4),
  B('M', 'BIO', 'GEN', 'English', 'Steve Jobs', 'Walter Isaacson', 'Little, Brown Books', 2011, 1, 799, 'staff', 5),
  B('M', 'BIO', 'GEN', 'English', 'An Autobiography', 'Jawaharlal Nehru', 'Penguin Random House India', 1936, 1, 499, 'staff', 3),
  B('M', 'FIC', 'GEN', 'English', "Harry Potter and the Philosopher's Stone", 'J. K. Rowling', 'Bloomsbury India', 1997, 4, 499, '6-10', 10),
  B('M', 'FIC', 'GEN', 'English', 'Harry Potter and the Chamber of Secrets', 'J. K. Rowling', 'Bloomsbury India', 1998, 3, 499, '6-10', 10),
  B('M', 'FIC', 'GEN', 'English', 'Harry Potter and the Prisoner of Azkaban', 'J. K. Rowling', 'Bloomsbury India', 1999, 3, 550, '6-10', 9),
  B('M', 'FIC', 'GEN', 'English', 'Harry Potter and the Goblet of Fire', 'J. K. Rowling', 'Bloomsbury India', 2000, 2, 699, '6-10', 9),
  B('M', 'FIC', 'GEN', 'English', 'Harry Potter and the Order of the Phoenix', 'J. K. Rowling', 'Bloomsbury India', 2003, 2, 699, '6-10', 8),
  B('M', 'FIC', 'GEN', 'English', 'Harry Potter and the Half-Blood Prince', 'J. K. Rowling', 'Bloomsbury India', 2005, 2, 650, '6-10', 8),
  B('M', 'FIC', 'GEN', 'English', 'Harry Potter and the Deathly Hallows', 'J. K. Rowling', 'Bloomsbury India', 2007, 2, 699, '6-10', 8),
  B('M', 'FIC', 'GEN', 'English', 'Percy Jackson and the Lightning Thief', 'Rick Riordan', 'Puffin Books', 2005, 3, 399, '6-10', 9),
  B('M', 'FIC', 'GEN', 'English', 'Percy Jackson and the Sea of Monsters', 'Rick Riordan', 'Puffin Books', 2006, 2, 399, '6-10', 8),
  B('M', 'FIC', 'GEN', 'English', "Percy Jackson and the Titan's Curse", 'Rick Riordan', 'Puffin Books', 2007, 2, 399, '6-10', 7),
  B('M', 'FIC', 'GEN', 'English', 'The Hobbit', 'J. R. R. Tolkien', 'HarperCollins India', 1937, 2, 399, '6-10', 7),
  B('M', 'FIC', 'GEN', 'English', 'The Lion, the Witch and the Wardrobe', 'C. S. Lewis', 'HarperCollins India', 1950, 2, 299, '6-10', 7),
  B('M', 'FIC', 'GEN', 'English', 'Wonder', 'R. J. Palacio', 'Penguin Random House India', 2012, 3, 399, '6-10', 9),
  B('M', 'FIC', 'GEN', 'English', 'Holes', 'Louis Sachar', 'Bloomsbury India', 1998, 2, 350, '6-10', 7),
  B('M', 'FIC', 'GEN', 'English', 'The Boy in the Striped Pyjamas', 'John Boyne', 'Penguin Random House India', 2006, 2, 350, '8-10', 7),
  B('M', 'FIC', 'GEN', 'English', 'The Little Prince', 'Antoine de Saint-Exupéry', 'Penguin Random House India', 1943, 2, 199, '6-10', 6),
  B('M', 'FIC', 'GEN', 'English', 'Treasure Island', 'Robert Louis Stevenson', 'Penguin Random House India', 1883, 2, 199, '6-10', 5),
  B('M', 'FIC', 'GEN', 'English', "Gulliver's Travels", 'Jonathan Swift', 'Penguin Random House India', 1726, 2, 199, '6-10', 5),
  B('M', 'FIC', 'GEN', 'English', 'Robinson Crusoe', 'Daniel Defoe', 'Penguin Random House India', 1719, 2, 199, '6-10', 4),
  B('M', 'FIC', 'GEN', 'English', 'Around the World in Eighty Days', 'Jules Verne', 'Penguin Random House India', 1872, 2, 199, '6-10', 6),
  B('M', 'FIC', 'GEN', 'English', 'Twenty Thousand Leagues Under the Sea', 'Jules Verne', 'Penguin Random House India', 1870, 1, 250, '6-10', 4),
  B('M', 'FIC', 'GEN', 'English', 'The Adventures of Tom Sawyer', 'Mark Twain', 'Penguin Random House India', 1876, 2, 199, '6-10', 5),
  B('M', 'FIC', 'GEN', 'English', 'Adventures of Huckleberry Finn', 'Mark Twain', 'Penguin Random House India', 1884, 1, 225, '8-10', 3),
  B('M', 'FIC', 'GEN', 'English', 'Little Women', 'Louisa May Alcott', 'Penguin Random House India', 1868, 2, 250, '6-10', 5),
  B('M', 'FIC', 'GEN', 'English', 'Black Beauty', 'Anna Sewell', 'Penguin Random House India', 1877, 2, 175, '6-10', 4),
  B('M', 'FIC', 'GEN', 'English', 'The Secret Garden', 'Frances Hodgson Burnett', 'Penguin Random House India', 1911, 2, 199, '6-10', 5),
  B('M', 'FIC', 'GEN', 'English', 'Heidi', 'Johanna Spyri', 'Penguin Random House India', 1881, 1, 199, '6-10', 3),
  B('M', 'FIC', 'GEN', 'English', "Alice's Adventures in Wonderland", 'Lewis Carroll', 'Penguin Random House India', 1865, 2, 199, '6-10', 4),
  B('M', 'FIC', 'GEN', 'English', 'The Adventures of Sherlock Holmes', 'Arthur Conan Doyle', 'Penguin Random House India', 1892, 3, 250, '6-10', 8),
  B('M', 'FIC', 'GEN', 'English', 'The Hound of the Baskervilles', 'Arthur Conan Doyle', 'Penguin Random House India', 1902, 2, 199, '6-10', 7),
  B('M', 'FIC', 'GEN', 'English', 'Murder on the Orient Express', 'Agatha Christie', 'HarperCollins India', 1934, 2, 299, '8-10', 7),
  B('M', 'FIC', 'GEN', 'English', 'And Then There Were None', 'Agatha Christie', 'HarperCollins India', 1939, 2, 299, '8-10', 7),
  B('M', 'FIC', 'GEN', 'English', 'Animal Farm', 'George Orwell', 'Penguin Random House India', 1945, 2, 150, '8-10', 6),
  B('M', 'FIC', 'GEN', 'English', 'To Kill a Mockingbird', 'Harper Lee', 'Penguin Random House India', 1960, 2, 399, '8-10', 5),
  B('M', 'FIC', 'GEN', 'English', 'The Old Man and the Sea', 'Ernest Hemingway', 'Penguin Random House India', 1952, 2, 199, '8-10', 4),
  B('M', 'FIC', 'GEN', 'English', 'Oliver Twist', 'Charles Dickens', 'Penguin Random House India', 1838, 2, 225, '6-10', 4),
  B('M', 'FIC', 'GEN', 'English', 'A Christmas Carol', 'Charles Dickens', 'Penguin Random House India', 1843, 1, 175, '6-10', 3),
  B('M', 'FIC', 'GEN', 'English', 'The Jungle Book', 'Rudyard Kipling', 'Penguin Random House India', 1894, 2, 199, '6-10', 5),
  B('M', 'FIC', 'GEN', 'English', 'Kim', 'Rudyard Kipling', 'Penguin Random House India', 1901, 1, 250, '8-10', 2),
  B('M', 'FIC', 'GEN', 'English', 'Malgudi Days', 'R. K. Narayan', 'Indian Thought Publications', 1943, 3, 250, '6-10', 7),
  B('M', 'FIC', 'GEN', 'English', 'The Guide', 'R. K. Narayan', 'Indian Thought Publications', 1958, 1, 225, 'staff', 4),
  B('M', 'FIC', 'GEN', 'English', 'The Room on the Roof', 'Ruskin Bond', 'Penguin Random House India', 1956, 2, 250, '6-10', 6),
  B('M', 'FIC', 'GEN', 'English', 'Rusty, the Boy from the Hills', 'Ruskin Bond', 'Puffin Books', 2002, 2, 225, '6-10', 6),
  B('M', 'FIC', 'GEN', 'English', 'The Night Train at Deoli and Other Stories', 'Ruskin Bond', 'Penguin Random House India', 1988, 2, 299, '6-10', 5),
  B('M', 'FIC', 'GEN', 'English', 'A Flight of Pigeons', 'Ruskin Bond', 'Penguin Random House India', 1978, 1, 199, '8-10', 3),
  B('M', 'FIC', 'GEN', 'English', 'The Village by the Sea', 'Anita Desai', 'Puffin Books', 1982, 2, 250, '6-10', 4),
  B('M', 'FIC', 'GEN', 'English', 'Wild Child and Other Stories', 'Paro Anand', 'Penguin Random House India', 2010, 1, 250, '8-10', 3),
  B('M', 'FIC', 'GEN', 'English', 'The Adventures of Feluda: The Emperor\'s Ring', 'Satyajit Ray', 'Penguin Random House India', 1971, 2, 299, '6-10', 6),
  B('M', 'FIC', 'GEN', 'English', 'The Diary of Professor Shonku', 'Satyajit Ray', 'Puffin Books', 1965, 1, 299, '6-10', 5),
  B('M', 'FIC', 'GEN', 'English', 'Artemis Fowl', 'Eoin Colfer', 'Puffin Books', 2001, 2, 399, '6-10', 7),
  B('M', 'FIC', 'GEN', 'English', 'Anne of Green Gables', 'L. M. Montgomery', 'Penguin Random House India', 1908, 1, 225, '6-10', 3),
  B('M', 'FIC', 'GEN', 'English', 'Stories from Tagore', 'Rabindranath Tagore', 'Pan Macmillan India', 1918, 2, 175, '6-10', 4),
  B('M', 'FIC', 'GEN', 'English', 'Wise and Otherwise', 'Sudha Murty', 'Penguin Random House India', 2002, 2, 250, '8-10', 7),
  B('M', 'FIC', 'GEN', 'English', 'The Old Man and His God', 'Sudha Murty', 'Penguin Random House India', 2006, 2, 250, '8-10', 6),
  B('M', 'FIC', 'GEN', 'English', 'Gently Falls the Bakula', 'Sudha Murty', 'Penguin Random House India', 2008, 1, 199, 'staff', 4),
  B('M', 'FIC', 'GEN', 'English', 'Three Thousand Stitches', 'Sudha Murty', 'Penguin Random House India', 2017, 2, 250, '8-10', 7),
  B('M', 'FIC', 'GEN', 'English', 'Dollar Bahu', 'Sudha Murty', 'Penguin Random House India', 2007, 1, 199, 'staff', 4),
  B('M', 'FIC', 'GEN', 'English', 'The Alchemist', 'Paulo Coelho', 'HarperCollins India', 1988, 2, 350, 'staff', 6),
  B('M', 'FIC', 'GEN', 'English', 'The God of Small Things', 'Arundhati Roy', 'Penguin Random House India', 1997, 1, 450, 'staff', 4),
  B('M', 'FIC', 'GEN', 'English', 'The White Tiger', 'Aravind Adiga', 'HarperCollins India', 2008, 1, 399, 'staff', 4),
  B('M', 'FIC', 'GEN', 'English', 'The Palace of Illusions', 'Chitra Banerjee Divakaruni', 'Pan Macmillan India', 2008, 1, 450, 'staff', 5),
  B('M', 'FIC', 'GEN', 'English', 'The Immortals of Meluha', 'Amish Tripathi', 'Westland Books', 2010, 2, 350, 'staff', 6),
  B('M', 'FIC', 'GEN', 'English', 'Train to Pakistan', 'Khushwant Singh', 'Penguin Random House India', 1956, 1, 299, 'staff', 3),
  B('M', 'FIC', 'GEN', 'English', 'Totto-chan: The Little Girl at the Window', 'Tetsuko Kuroyanagi', 'National Book Trust', 1981, 2, 150, '6-10', 5),
  B('M', 'MYT', 'GEN', 'English', 'Jaya: An Illustrated Retelling of the Mahabharata', 'Devdutt Pattanaik', 'Penguin Random House India', 2010, 2, 499, '8-10', 7),
  B('M', 'MYT', 'GEN', 'English', 'Sita: An Illustrated Retelling of the Ramayana', 'Devdutt Pattanaik', 'Penguin Random House India', 2013, 2, 499, '8-10', 5),
  B('M', 'MYT', 'GEN', 'English', 'My Gita', 'Devdutt Pattanaik', 'Rupa Publications', 2015, 1, 395, 'staff', 4),
  B('M', 'MYT', 'GEN', 'English', 'Mahabharata', 'C. Rajagopalachari', 'Bharatiya Vidya Bhavan', 1951, 2, 250, '6-10', 5),
  B('M', 'MYT', 'GEN', 'English', 'Ramayana', 'C. Rajagopalachari', 'Bharatiya Vidya Bhavan', 1957, 2, 250, '6-10', 5),
  B('M', 'MYT', 'GEN', 'English', 'The Sage with Two Horns', 'Sudha Murty', 'Puffin Books', 2017, 2, 250, '6-10', 6),
  B('M', 'SCI', 'GEN', 'English', 'A Brief History of Time', 'Stephen Hawking', 'Bantam Books', 1988, 2, 499, '8-10', 6, { subj: 'SCI' }),
  B('M', 'SCI', 'GEN', 'English', 'Cosmos', 'Carl Sagan', 'Random House', 1980, 1, 599, '8-10', 4, { subj: 'SCI' }),
  B('M', 'SCI', 'GEN', 'English', "Surely You're Joking, Mr. Feynman!", 'Richard P. Feynman', 'W. W. Norton', 1985, 1, 550, 'staff', 4, { subj: 'SCI' }),
  B('M', 'SCI', 'GEN', 'English', 'Sapiens: A Brief History of Humankind', 'Yuval Noah Harari', 'Vintage Books', 2014, 2, 599, 'staff', 6),
  B('M', 'SCI', 'GEN', 'English', 'Horrible Science: Ugly Bugs', 'Nick Arnold', 'Scholastic India', 1996, 2, 299, '6-10', 7, { subj: 'SCI' }),
  B('M', 'HIS', 'GEN', 'English', 'Horrible Histories: The Rotten Romans', 'Terry Deary', 'Scholastic India', 1994, 2, 299, '6-10', 7, { subj: 'SST' }),
  B('M', 'SCI', 'GEN', 'English', 'Physics for Entertainment', 'Yakov Perelman', 'Pan Macmillan India', 1913, 1, 350, '8-10', 4, { subj: 'SCI' }),
  B('M', 'SCI', 'GEN', 'English', 'Puzzles to Puzzle You', 'Shakuntala Devi', 'Orient Paperbacks', 1976, 2, 150, '6-10', 7, { subj: 'MATH' }),
  B('M', 'SCI', 'GEN', 'English', 'Figuring: The Joy of Numbers', 'Shakuntala Devi', 'Orient Paperbacks', 1977, 1, 175, '8-10', 4, { subj: 'MATH' }),
  B('M', 'BIO', 'GEN', 'English', 'The Man Who Knew Infinity', 'Robert Kanigel', 'Pan Macmillan India', 1991, 1, 499, 'staff', 4, { subj: 'MATH' }),
  B('M', 'SCI', 'GEN', 'English', 'The Way Things Work Now', 'David Macaulay', 'Dorling Kindersley', 2016, 1, 1599, '6-10', 5, { subj: 'SCI' }),
  B('M', 'SCI', 'GEN', 'English', 'Tell Me Why: Science and Inventions', 'Manorama Editorial Board', 'Malayala Manorama', 2020, 2, 180, '6-10', 6, { subj: 'SCI' }),
  B('M', 'HIS', 'GEN', 'English', 'The Discovery of India', 'Jawaharlal Nehru', 'Penguin Random House India', 1946, 2, 499, '8-10', 4, { subj: 'SST' }),
  B('M', 'HIS', 'GEN', 'English', 'Glimpses of World History', 'Jawaharlal Nehru', 'Penguin Random House India', 1934, 1, 699, 'staff', 3, { subj: 'SST' }),
  B('M', 'HIS', 'GEN', 'English', 'Freedom at Midnight', 'Larry Collins; Dominique Lapierre', 'Vikas Publishing House', 1975, 1, 450, 'staff', 4, { subj: 'SST' }),
  B('M', 'HIS', 'GEN', 'English', "India's Struggle for Independence", 'Bipan Chandra', 'Penguin Random House India', 1988, 1, 499, 'staff', 3, { subj: 'SST' }),
  B('M', 'HIS', 'GEN', 'English', 'India After Gandhi', 'Ramachandra Guha', 'Picador India', 2007, 1, 799, 'staff', 3, { subj: 'SST' }),
  B('M', 'HIS', 'REF', 'English', 'Oxford Student Atlas for India', 'Oxford University Press', 'Oxford University Press India', 2023, 3, 425, '6-10', 3, { ref: true, subj: 'SST' }),
  B('M', 'REF', 'REF', 'English', 'Manorama Yearbook 2025', 'Manorama Editorial Board', 'Malayala Manorama', 2025, 2, 350, '6-10', 3, { ref: true, subj: 'GK' }),
  B('M', 'REF', 'REF', 'English', 'Manorama Yearbook 2026', 'Manorama Editorial Board', 'Malayala Manorama', 2026, 2, 375, '6-10', 3, { ref: true, subj: 'GK', since: '2026-01-12' }),
  B('M', 'REF', 'REF', 'English', 'Guinness World Records 2025', 'Guinness World Records', 'Hachette India', 2024, 1, 1499, '6-10', 3, { ref: true }),
  B('M', 'REF', 'REF', 'English', "Oxford Advanced Learner's Dictionary", 'A. S. Hornby', 'Oxford University Press India', 2020, 3, 795, '6-10', 2, { ref: true, subj: 'ENG' }),
  B('M', 'REF', 'REF', 'English', 'The Oxford Hindi-English Dictionary', 'R. S. McGregor', 'Oxford University Press India', 1993, 1, 1450, '6-10', 1, { ref: true, subj: 'HIN' }),
  B('M', 'REF', 'REF', 'Kannada', 'Kannada-English Dictionary', 'Ferdinand Kittel', 'Asian Educational Services', 1894, 1, 1800, '6-10', 1, { ref: true, subj: 'KAN' }),
  B('M', 'REF', 'REF', 'English', "Roget's Thesaurus of English Words and Phrases", 'Peter Mark Roget', 'Penguin Random House India', 1852, 1, 650, '6-10', 1, { ref: true, subj: 'ENG' }),
  B('M', 'REF', 'REF', 'English', "DK Children's Encyclopedia", 'Dorling Kindersley', 'Dorling Kindersley', 2017, 1, 1699, '6-10', 2, { ref: true }),
  B('M', 'REF', 'REF', 'English', "Lucent's General Knowledge", 'Lucent Editorial Board', 'Lucent Publications', 2024, 2, 325, '8-10', 2, { ref: true, subj: 'GK' }),
  B('M', 'TXT', 'TXT', 'English', 'High School English Grammar and Composition', 'P. C. Wren; H. Martin', 'S. Chand Publishing', 1935, 4, 650, '6-10', 4, { subj: 'ENG' }),
  B('M', 'TXT', 'TXT', 'English', 'Curiosity — Textbook of Science for Grade 6', 'NCERT', 'NCERT', 2024, 3, 65, '6-10', 2, { subj: 'SCI' }),
  B('M', 'TXT', 'TXT', 'English', 'Ganita Prakash — Mathematics Textbook for Grade 6', 'NCERT', 'NCERT', 2024, 3, 65, '6-10', 2, { subj: 'MATH' }),
  B('M', 'TXT', 'TXT', 'English', 'Science — Textbook for Class VII', 'NCERT', 'NCERT', 2023, 3, 65, '6-10', 2, { subj: 'SCI' }),
  B('M', 'TXT', 'TXT', 'English', 'Mathematics — Textbook for Class VII', 'NCERT', 'NCERT', 2023, 3, 65, '6-10', 2, { subj: 'MATH' }),
  B('M', 'TXT', 'TXT', 'English', 'Science — Textbook for Class VIII', 'NCERT', 'NCERT', 2023, 3, 65, '6-10', 2, { subj: 'SCI' }),
  B('M', 'TXT', 'TXT', 'English', 'Mathematics — Textbook for Class VIII', 'NCERT', 'NCERT', 2023, 3, 65, '6-10', 2, { subj: 'MATH' }),
  B('M', 'TXT', 'TXT', 'English', 'Science — Textbook for Class IX', 'NCERT', 'NCERT', 2023, 3, 125, '8-10', 3, { subj: 'SCI' }),
  B('M', 'TXT', 'TXT', 'English', 'Mathematics — Textbook for Class IX', 'NCERT', 'NCERT', 2023, 3, 125, '8-10', 3, { subj: 'MATH' }),
  B('M', 'TXT', 'TXT', 'English', 'Science — Textbook for Class X', 'NCERT', 'NCERT', 2023, 3, 125, '8-10', 3, { subj: 'SCI' }),
  B('M', 'TXT', 'TXT', 'English', 'Mathematics — Textbook for Class X', 'NCERT', 'NCERT', 2023, 3, 125, '8-10', 3, { subj: 'MATH' }),
  B('M', 'TXT', 'TXT', 'English', 'Beehive — English Textbook for Class IX', 'NCERT', 'NCERT', 2023, 2, 65, '8-10', 2, { subj: 'ENG' }),
  B('M', 'TXT', 'TXT', 'English', 'First Flight — English Textbook for Class X', 'NCERT', 'NCERT', 2023, 2, 65, '8-10', 2, { subj: 'ENG' }),
  B('M', 'TXT', 'TXT', 'English', 'India and the Contemporary World — I', 'NCERT', 'NCERT', 2023, 2, 125, '8-10', 2, { subj: 'SST' }),
  B('M', 'TXT', 'TXT', 'English', 'Contemporary India — II', 'NCERT', 'NCERT', 2023, 2, 125, '8-10', 2, { subj: 'SST' }),
  B('M', 'TXT', 'TXT', 'English', 'Exemplar Problems — Mathematics Class X', 'NCERT', 'NCERT', 2022, 2, 175, '8-10', 3, { subj: 'MATH' }),
  B('M', 'TXT', 'TXT', 'English', 'Mathematics for Class 10', 'R. D. Sharma', 'Dhanpat Rai Publications', 2024, 3, 725, '8-10', 5, { subj: 'MATH' }),
  B('M', 'TXT', 'TXT', 'English', "Lakhmir Singh's Science for Class 10: Physics", 'Lakhmir Singh; Manjit Kaur', 'S. Chand Publishing', 2024, 2, 495, '8-10', 4, { subj: 'SCI' }),
  B('M', 'TXT', 'TXT', 'English', 'Concepts of Physics, Vol. 1', 'H. C. Verma', 'Bharati Bhawan', 1992, 2, 525, 'staff', 3, { subj: 'SCI' }),
  B('M', 'TXT', 'TXT', 'Hindi', 'Vasant — Hindi Textbook for Class VIII', 'NCERT', 'NCERT', 2023, 2, 65, '6-10', 2, { subj: 'HIN' }),
  B('M', 'TXT', 'TXT', 'Hindi', 'Kshitij — Hindi Textbook for Class X', 'NCERT', 'NCERT', 2023, 2, 95, '8-10', 2, { subj: 'HIN' }),
  B('M', 'TXT', 'TXT', 'Kannada', 'Tili Kannada — Pathyapustaka 9ne Taragati', 'Karnataka Textbook Society', 'Navakarnataka Publications', 2023, 2, 80, '8-10', 2, { subj: 'KAN' }),
  B('M', 'FIC', 'GEN', 'Hindi', 'Godaan', 'Premchand', 'Rajkamal Prakashan', 1936, 2, 295, '8-10', 4),
  B('M', 'FIC', 'GEN', 'Hindi', 'Nirmala', 'Premchand', 'Rajkamal Prakashan', 1927, 2, 175, '8-10', 4),
  B('M', 'FIC', 'GEN', 'Hindi', 'Mansarovar — Bhag 1', 'Premchand', 'Rajkamal Prakashan', 1936, 2, 199, '6-10', 5),
  B('M', 'POE', 'GEN', 'Hindi', 'Madhushala', 'Harivansh Rai Bachchan', 'Rajpal & Sons', 1935, 1, 150, 'staff', 4),
  B('M', 'FIC', 'GEN', 'Hindi', 'Gunahon Ka Devta', 'Dharamvir Bharati', 'Bharatiya Jnanpith', 1949, 1, 299, 'staff', 4),
  B('M', 'FIC', 'GEN', 'Hindi', 'Raag Darbari', 'Shrilal Shukla', 'Rajkamal Prakashan', 1968, 1, 399, 'staff', 3),
  B('M', 'FIC', 'GEN', 'Hindi', 'Tamas', 'Bhisham Sahni', 'Rajkamal Prakashan', 1974, 1, 350, 'staff', 3),
  B('M', 'POE', 'GEN', 'Hindi', 'Kamayani', 'Jaishankar Prasad', 'Lokbharti Prakashan', 1936, 1, 150, '8-10', 2),
  B('M', 'POE', 'GEN', 'Hindi', 'Rashmirathi', 'Ramdhari Singh Dinkar', 'Lokbharti Prakashan', 1952, 2, 125, '8-10', 4),
  B('M', 'FIC', 'GEN', 'Hindi', 'Chandrakanta', 'Devaki Nandan Khatri', 'Rajpal & Sons', 1888, 1, 250, '6-10', 3),
  B('M', 'FIC', 'GEN', 'Kannada', 'Malegalalli Madumagalu', 'Kuvempu', 'Udayaravi Prakashana', 1967, 2, 650, 'staff', 4),
  B('M', 'FIC', 'GEN', 'Kannada', 'Kanooru Heggadithi', 'Kuvempu', 'Udayaravi Prakashana', 1936, 1, 450, 'staff', 3),
  B('M', 'FIC', 'GEN', 'Kannada', 'Parva', 'S. L. Bhyrappa', 'Sahitya Bhandara', 1979, 1, 750, 'staff', 4),
  B('M', 'FIC', 'GEN', 'Kannada', 'Vamshavruksha', 'S. L. Bhyrappa', 'Sahitya Bhandara', 1965, 1, 350, 'staff', 3),
  B('M', 'FIC', 'GEN', 'Kannada', 'Aavarana', 'S. L. Bhyrappa', 'Sahitya Bhandara', 2007, 1, 450, 'staff', 3),
  B('M', 'FIC', 'GEN', 'Kannada', 'Chomana Dudi', 'K. Shivarama Karanth', 'Sapna Book House', 1933, 2, 150, '8-10', 3),
  B('M', 'FIC', 'GEN', 'Kannada', 'Marali Mannige', 'K. Shivarama Karanth', 'Sapna Book House', 1941, 1, 450, 'staff', 2),
  B('M', 'FIC', 'GEN', 'Kannada', 'Bettada Jeeva', 'K. Shivarama Karanth', 'Sapna Book House', 1943, 1, 175, '8-10', 3),
  B('M', 'FIC', 'GEN', 'Kannada', 'Karvalo', 'K. P. Poornachandra Tejasvi', 'Pustaka Prakashana', 1980, 2, 220, '8-10', 6),
  B('M', 'FIC', 'GEN', 'Kannada', 'Jugari Cross', 'K. P. Poornachandra Tejasvi', 'Pustaka Prakashana', 1994, 1, 220, '8-10', 5),
  B('M', 'FIC', 'GEN', 'Kannada', 'Chidambara Rahasya', 'K. P. Poornachandra Tejasvi', 'Pustaka Prakashana', 1985, 1, 240, 'staff', 4),
  B('M', 'FIC', 'GEN', 'Kannada', 'Samskara', 'U. R. Ananthamurthy', 'Akshara Prakashana', 1965, 1, 150, 'staff', 3),
  B('M', 'FIC', 'GEN', 'Kannada', 'Chikkaveera Rajendra', 'Masti Venkatesha Iyengar', 'Sapna Book House', 1956, 1, 250, 'staff', 2),
  B('M', 'POE', 'GEN', 'Kannada', 'Tughlaq', 'Girish Karnad', 'Akshara Prakashana', 1964, 1, 120, '8-10', 3),
  B('M', 'POE', 'GEN', 'Kannada', 'Hayavadana', 'Girish Karnad', 'Akshara Prakashana', 1971, 1, 120, '8-10', 3),
  B('M', 'FIC', 'GEN', 'Kannada', 'Mookajjiya Kanasugalu', 'K. Shivarama Karanth', 'Sapna Book House', 1968, 1, 350, 'staff', 3),
  B('M', 'FIC', 'GEN', 'Kannada', 'Pakshi Kashi Kathegalu', 'Kuvempu', 'Udayaravi Prakashana', 1946, 2, 140, '6-10', 3),
  B('M', 'MYT', 'GEN', 'Sanskrit', 'Hitopadesha (Sanskrit–Hindi)', 'Narayana Pandit', 'Rajpal & Sons', 2008, 1, 175, '6-10', 2),
  B('M', 'TCH', 'GEN', 'English', 'Divaswapna', 'Gijubhai Badheka', 'National Book Trust', 1932, 2, 75, 'staff', 5),
  B('M', 'TCH', 'GEN', 'English', 'How Children Learn', 'John Holt', 'Penguin Random House India', 1967, 1, 399, 'staff', 4),
  B('M', 'TCH', 'GEN', 'English', 'Mindset: The New Psychology of Success', 'Carol S. Dweck', 'Random House', 2006, 1, 499, 'staff', 5),
  B('M', 'TCH', 'GEN', 'English', 'Teach Like a Champion 3.0', 'Doug Lemov', 'Jaico Publishing House', 2021, 1, 899, 'staff', 4),
  B('M', 'TCH', 'GEN', 'English', 'The Courage to Teach', 'Parker J. Palmer', 'Jaico Publishing House', 1998, 1, 599, 'staff', 3),
  B('M', 'TCH', 'GEN', 'English', 'Summerhill', 'A. S. Neill', 'Penguin Random House India', 1960, 1, 450, 'staff', 2),
  B('M', 'TCH', 'GEN', 'English', 'Atomic Habits', 'James Clear', 'Random House', 2018, 2, 599, 'staff', 7),
  B('M', 'TCH', 'GEN', 'English', 'The 7 Habits of Highly Effective People', 'Stephen R. Covey', 'Jaico Publishing House', 1989, 1, 450, 'staff', 4),
  B('M', 'TCH', 'GEN', 'English', 'Ikigai', 'Héctor García; Francesc Miralles', 'Penguin Random House India', 2016, 1, 450, 'staff', 6),
  B('M', 'MAG', 'MAG', 'English', 'Science Reporter — 2025 bound volume', 'CSIR-NIScPR', 'CSIR-NIScPR', 2025, 1, 360, '8-10', 3, { mag: true, subj: 'SCI' }),
  B('M', 'MAG', 'MAG', 'English', 'India Today — 2025 bound volume', 'India Today Editorial Team', 'Living Media India', 2025, 1, 1800, 'staff', 3, { mag: true }),
  B('M', 'MAG', 'MAG', 'English', 'National Geographic Kids India — 2025 bound volume', 'National Geographic Kids', 'Scholastic India', 2025, 1, 900, '6-10', 5, { mag: true }),
  B('M', 'MAG', 'MAG', 'English', 'Competition Success Review — 2025 bound volume', 'CSR Editorial Team', 'Living Media India', 2025, 1, 840, '8-10', 2, { mag: true }),
  B('M', 'COM', 'COM', 'English', 'Asterix and Cleopatra', 'René Goscinny; Albert Uderzo', 'Hachette India', 1965, 2, 450, '6-10', 8),
  B('M', 'COM', 'COM', 'English', 'The Adventures of Tintin: The Blue Lotus', 'Hergé', 'Hachette India', 1936, 2, 450, '6-10', 7),
  B('M', 'COM', 'COM', 'English', 'Tintin in Tibet', 'Hergé', 'Hachette India', 1960, 2, 450, '6-10', 7),
  B('M', 'COM', 'COM', 'English', 'The Essential Calvin and Hobbes', 'Bill Watterson', 'Hachette India', 1988, 2, 899, '6-10', 9),
  B('M', 'COM', 'COM', 'English', 'Amar Chitra Katha: The Mahabharata (3-in-1)', 'Anant Pai', 'Amar Chitra Katha', 2010, 1, 499, '6-10', 6),
  B('M', 'GK', 'GEN', 'English', 'Quiz Book for Young Champions', 'Derek O\'Brien', 'Rupa Publications', 2015, 2, 275, '6-10', 5),
  B('M', 'GK', 'GEN', 'English', 'The Bournvita Book of Knowledge', 'Derek O\'Brien', 'Rupa Publications', 2010, 1, 299, '6-10', 4),
  // Donated on Children's Day 2025 by the Class of 2025 alumni.
  B('M', 'FIC', 'GEN', 'English', 'The Kite Runner', 'Khaled Hosseini', 'Bloomsbury India', 2003, 1, 399, 'staff', 5, { donated: '2025-11-14' }),
  B('M', 'FIC', 'GEN', 'English', 'Percy Jackson and the Battle of the Labyrinth', 'Rick Riordan', 'Puffin Books', 2008, 2, 399, '6-10', 7, { donated: '2025-11-14' }),
  B('M', 'FIC', 'GEN', 'English', 'The Hunger Games', 'Suzanne Collins', 'Scholastic India', 2008, 2, 399, '8-10', 8, { donated: '2025-11-14' }),
  B('J', 'FIC', 'GEN', 'English', 'Diary of a Wimpy Kid: The Ugly Truth', 'Jeff Kinney', 'Puffin Books', 2010, 2, 399, '3-5', 8, { donated: '2025-11-14' }),
  B('J', 'FIC', 'GEN', 'English', 'Geronimo Stilton: The Kingdom of Fantasy', 'Geronimo Stilton', 'Scholastic India', 2009, 1, 650, '3-5', 8, { donated: '2025-11-14' }),
  // Catalogued for the 2026 purchase order — no copies until the goods receipt.
  B('M', 'FIC', 'GEN', 'English', 'The Wild Robot', 'Peter Brown', 'Little, Brown Books', 2016, 0, 450, '6-10', 7, { newTitle: '2026-09-24' }),
  B('M', 'SCI', 'GEN', 'English', 'Rocket Boys and Other Tales of Indian Science', 'Tara Chandran', 'Westland Books', 2025, 0, 350, '8-10', 6, { newTitle: '2026-09-24', subj: 'SCI' }),
];

const DEWEY = {
  FIC: { English: '823', Hindi: '891.43', Kannada: '894.8143', Sanskrit: '891.2' },
  BIO: '920',
  SCI: '500',
  HIS: '954',
  REF: '030',
  TXT: '373.19',
  COM: '741.5',
  MYT: '398.2',
  POE: { English: '821', Hindi: '891.431', Kannada: '894.8141', Sanskrit: '891.21' },
  MAG: '050',
  TCH: '371.102',
  GK: '031',
};

// Racks: [library, code, name, categories it holds]
const LIB_RACKS = [
  ['M', 'R01', 'Rack 1 — Fiction (English) A–L', ['FIC:English:A-L']],
  ['M', 'R02', 'Rack 2 — Fiction (English) M–Z', ['FIC:English:M-Z']],
  ['M', 'R03', 'Rack 3 — Kannada & Hindi Sahitya', ['FIC:Kannada', 'FIC:Hindi', 'POE', 'MYT:Sanskrit']],
  ['M', 'R04', 'Rack 4 — Biography, History & Mythology', ['BIO', 'HIS', 'MYT']],
  ['M', 'R05', 'Rack 5 — Science, Maths & GK', ['SCI', 'GK']],
  ['M', 'R06', 'Rack 6 — Book Bank (Textbooks)', ['TXT']],
  ['M', 'R07', 'Rack 7 — Reference (not for loan)', ['REF']],
  ['M', 'R08', 'Rack 8 — Comics, Magazines & Teacher Resources', ['COM', 'MAG', 'TCH']],
  ['J', 'J01', 'Rack J1 — Comics & Picture Books', ['COM', 'PIC']],
  ['J', 'J02', 'Rack J2 — Story Books A–K', ['FIC:English:A-K']],
  ['J', 'J03', 'Rack J3 — Story Books L–Z', ['FIC:English:L-Z']],
  ['J', 'J04', 'Rack J4 — Kannada & Hindi Kathegalu', ['FIC:Kannada', 'FIC:Hindi', 'MYT:Kannada', 'MYT:Hindi', 'POE', 'MAG']],
  ['J', 'J05', 'Rack J5 — Mythology, GK & Reference', ['MYT', 'GK', 'SCI', 'REF', 'TXT']],
];

function rackFor(book) {
  const surname = (book.authors.split(';')[0].trim().split(' ').pop() ?? 'A').toUpperCase();
  const initial = surname[0];
  const candidates = LIB_RACKS.filter((r) => r[0] === book.lib);
  const tests = (spec) => {
    const [cat, lang, range] = spec.split(':');
    if (cat === 'PIC') return book.type === 'PIC';
    if (cat !== book.cat) return false;
    if (lang && lang !== book.lang) return false;
    if (range) {
      const [a, b] = range.split('-');
      return initial >= a && initial <= b;
    }
    return true;
  };
  for (const r of candidates) if (r[3].some((spec) => spec.includes(':') && tests(spec))) return r[1];
  for (const r of candidates) if (r[3].some((spec) => !spec.includes(':') && tests(spec))) return r[1];
  return candidates[0][1];
}

const MEMBERSHIP_TYPES = {
  junior: { name: 'Student — Junior (Grades 3–5)', max_books: 1, loan_period_days: 14, max_renewals: 1 },
  senior: { name: 'Student — Senior (Grades 6–10)', max_books: 2, loan_period_days: 14, max_renewals: 1 },
  teaching: { name: 'Teaching Staff', max_books: 4, loan_period_days: 30, max_renewals: 2 },
  support: { name: 'Non-Teaching Staff', max_books: 2, loan_period_days: 21, max_renewals: 1 },
};

const FINE = { fine_type: 'per_day', grace_period_days: 3, fine_per_day: 2, maximum_fine: 100, damaged_fixed: 150 };

/** library_fine_for_loan (0210), exactly: grace shifts the due date, capped. */
function fineFor(due, asOf) {
  const late = daysBetween(addDays(due, FINE.grace_period_days), asOf);
  if (late <= 0) return 0;
  return Math.min(FINE.fine_per_day * late, FINE.maximum_fine);
}

const TEACHING_DESIGNATIONS = new Set([
  'Principal', 'Vice Principal', 'Senior Teacher', 'Teacher', 'Pre-Primary Teacher', 'Art Teacher',
  'Music Teacher', 'Physical Education Teacher', 'Sports Coach',
]);
const SUPPORT_MEMBERS = new Set(['Office Manager', 'Counsellor', 'School Nurse', 'Lab Assistant', 'Accountant']);

/* -------------------------------------------------------------------------- */
/* Library: masters                                                            */
/* -------------------------------------------------------------------------- */

async function ensureByKey(table, sid, rows, keyOf, select = '*') {
  const existing = await q(`read ${table}`, () => db.from(table).select(select).eq('school_id', sid));
  const have = new Map(existing.map((r) => [keyOf(r), r]));
  const missing = rows.filter((r) => !have.has(keyOf(r)));
  if (missing.length && !DRY) {
    const inserted = await insertMany(table, missing, { select });
    for (const r of inserted) have.set(keyOf(r), r);
  }
  return have;
}

async function libraryMasters(ctx, P) {
  banner('library — settings & masters');
  const sid = ctx.schoolId;
  const setup = ts(CATALOGUED_ON, '10:00');

  // FIRST: no library notice of any kind for this school. The hourly sweep
  // treats a school with no row as "everything on".
  if (!DRY) {
    await q('notification settings', () =>
      db.from('library_notification_settings').upsert(
        {
          school_id: sid,
          due_reminder_enabled: false,
          due_reminder_lead_days: 1,
          overdue_enabled: false,
          reservation_ready_enabled: false,
          fine_due_enabled: false,
          stock_verification_enabled: false,
          channel_sms: false,
          channel_whatsapp: false,
          channel_email: false,
          created_at: setup,
        },
        { onConflict: 'school_id' },
      ),
    );
  }
  console.log('✓ library notifications: every category and channel OFF');

  const librarian = ctx.staff.find((s) => s.designation === 'Librarian');
  const libs = await ensureByKey(
    'libraries',
    sid,
    LIBRARIES.map((l) => ({
      school_id: sid,
      library_name: l.library_name,
      library_code: l.library_code,
      branch: l.branch,
      librarian_id: librarian?.id ?? null,
      working_days: l.working_days,
      opening_time: l.opening_time,
      closing_time: l.closing_time,
      created_at: setup,
    })),
    (r) => r.library_code,
  );
  const libraryId = Object.fromEntries(LIBRARIES.map((l) => [l.key, libs.get(l.library_code)?.id]));

  const mtypes = await ensureByKey(
    'library_membership_types',
    sid,
    Object.values(MEMBERSHIP_TYPES).map((m) => ({
      school_id: sid,
      ...m,
      renewal_allowed: true,
      reservation_allowed: true,
      fine_applicable: true,
      overdue_restriction: true,
      created_at: setup,
    })),
    (r) => r.name,
  );
  const membershipTypeId = Object.fromEntries(
    Object.entries(MEMBERSHIP_TYPES).map(([k, m]) => [k, mtypes.get(m.name)?.id]),
  );

  const cats = await ensureByKey(
    'library_categories',
    sid,
    LIB_CATEGORIES.map(([code, name, subcategory, description]) => ({
      school_id: sid, code, name, subcategory, description, created_at: setup,
    })),
    (r) => r.name,
  );
  const categoryId = Object.fromEntries(LIB_CATEGORIES.map(([code, name]) => [code, cats.get(name)?.id]));

  const types = await ensureByKey(
    'library_book_types',
    sid,
    LIB_BOOK_TYPES.map(([, name, description]) => ({ school_id: sid, name, description, created_at: setup })),
    (r) => r.name,
  );
  const bookTypeId = Object.fromEntries(LIB_BOOK_TYPES.map(([code, name]) => [code, types.get(name)?.id]));

  const langs = await ensureByKey(
    'library_languages',
    sid,
    LIB_LANGUAGES.map((name) => ({ school_id: sid, name, created_at: setup })),
    (r) => r.name,
  );
  const languageId = Object.fromEntries(LIB_LANGUAGES.map((n) => [n, langs.get(n)?.id]));

  const publisherNames = [...new Set(BOOKS.map((b) => b.publisher))];
  const pubs = await ensureByKey(
    'library_publishers',
    sid,
    publisherNames.map((name) => {
      const [city, state, web] = LIB_PUBLISHERS[name] ?? [null, null, null];
      return {
        school_id: sid,
        name,
        city,
        state,
        country: state ? 'India' : city ? (['London'].includes(city) ? 'United Kingdom' : 'United States') : 'India',
        website: web ? `https://${web}` : null,
        created_at: setup,
      };
    }),
    (r) => r.name,
  );
  const publisherId = Object.fromEntries(publisherNames.map((n) => [n, pubs.get(n)?.id]));

  const authorNames = [...new Set(BOOKS.flatMap((b) => b.authors.split(';').map((a) => a.trim())))];
  const auths = await ensureByKey(
    'library_authors',
    sid,
    authorNames.map((name) => ({ school_id: sid, name, created_at: setup })),
    (r) => r.name,
  );
  const authorId = Object.fromEntries(authorNames.map((n) => [n, auths.get(n)?.id]));

  // Locations: building › floor › room › racks, per library.
  const locRows = [];
  const tree = {
    M: [['building', 'SB', 'Senior Block'], ['floor', 'SB-F1', 'First Floor'], ['room', 'ML', 'Main Library Hall']],
    J: [['building', 'PB', 'Primary Block'], ['floor', 'PB-GF', 'Ground Floor'], ['room', 'JL', 'Junior Library Room']],
  };
  let locs = new Map();
  if (!DRY || libraryId.M) {
    const existing = await q('read locations', () => db.from('library_locations').select('*').eq('school_id', sid));
    locs = new Map(existing.map((l) => [`${l.library_id}|${l.code}`, l]));
    for (const lk of ['M', 'J']) {
      let parent = null;
      for (const [location_type, code, name] of tree[lk]) {
        const key = `${libraryId[lk]}|${code}`;
        if (!locs.has(key) && !DRY) {
          const row = await q(`location ${code}`, () =>
            db.from('library_locations')
              .insert({ school_id: sid, library_id: libraryId[lk], parent_id: parent, location_type, name, code, created_at: setup })
              .select('*')
              .single(),
          );
          locs.set(key, row);
        }
        parent = locs.get(key)?.id ?? null;
      }
      for (const [rl, code, name] of LIB_RACKS.filter((r) => r[0] === lk)) {
        const key = `${libraryId[lk]}|${code}`;
        if (!locs.has(key)) locRows.push({ school_id: sid, library_id: libraryId[rl], parent_id: parent, location_type: 'rack', name, code, capacity: 120, created_at: setup });
      }
    }
    if (locRows.length && !DRY) for (const r of await insertMany('library_locations', locRows, { select: '*' })) locs.set(`${r.library_id}|${r.code}`, r);
  }
  const rackId = (lib, code) => locs.get(`${libraryId[lib]}|${code}`)?.id ?? null;

  if (!DRY) {
    await q('fine settings', () =>
      db.from('library_fine_settings').upsert(
        {
          school_id: sid,
          fine_type: FINE.fine_type,
          grace_period_days: FINE.grace_period_days,
          fine_per_day: FINE.fine_per_day,
          maximum_fine: FINE.maximum_fine,
          lost_book_fine_type: 'replacement_cost',
          damaged_book_fine_type: 'fixed_amount',
          damaged_book_fixed_amount: FINE.damaged_fixed,
          created_at: setup,
        },
        { onConflict: 'school_id' },
      ),
    );
    await q('issue rules', () =>
      db.from('library_issue_rules').upsert(
        {
          school_id: sid,
          default_max_books: 2,
          default_loan_period_days: 14,
          renewal_allowed: true,
          max_renewal_count: 1,
          reservation_allowed: true,
          overdue_restriction: true,
          pending_fine_restriction: true,
          reference_only_restriction: true,
          created_at: setup,
        },
        { onConflict: 'school_id' },
      ),
    );
    await q('barcode settings', () =>
      db.from('library_barcode_settings').upsert(
        {
          school_id: sid,
          barcode_format: 'CODE128',
          qr_enabled: true,
          label_size: 'medium',
          show_school_name: true,
          show_book_title: true,
          show_accession_number: true,
          show_rack_shelf: true,
          created_at: setup,
        },
        { onConflict: 'school_id' },
      ),
    );
  }
  console.log(
    `✓ 2 libraries, ${Object.keys(MEMBERSHIP_TYPES).length} membership types, ${LIB_CATEGORIES.length} categories, ` +
      `${LIB_BOOK_TYPES.length} book types, ${LIB_LANGUAGES.length} languages, ${publisherNames.length} publishers, ` +
      `${authorNames.length} authors, ${locs.size} locations, fine / issue / barcode settings`,
  );

  return { libraryId, membershipTypeId, categoryId, bookTypeId, languageId, publisherId, authorId, rackId, locs };
}

/* -------------------------------------------------------------------------- */
/* Library: catalogue                                                          */
/* -------------------------------------------------------------------------- */

/** Every title's descriptive fields, drawn once and deterministically. */
function bookMeta(code) {
  return BOOKS.map((b) => {
    const r = rng(`${code}-book-${b.title}`);
    const western = ['Bantam Books', 'Random House', 'W. W. Norton', 'Vintage Books', 'Little, Brown Books', 'Dorling Kindersley'].includes(b.publisher);
    const hasIsbn = !b.mag && !(b.lang === 'Kannada' && b.year < 1990 && r.chance(0.4));
    const dewey = typeof DEWEY[b.cat] === 'object' ? DEWEY[b.cat][b.lang] ?? DEWEY[b.cat].English : DEWEY[b.cat];
    const surname = b.authors.split(';')[0].trim().split(' ').pop().replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 3) || 'GEN';
    const editionYear = b.mag ? b.year : Math.max(b.year, b.newTitle ? 2025 : r.int(2012, 2024));
    const pages = b.mag ? r.int(600, 1400) : b.type === 'PIC' ? r.int(24, 48) : b.type === 'COM' ? r.int(32, 96) : b.type === 'REF' ? r.int(600, 1800) : r.int(96, 520);
    return {
      ...b,
      // Well-read titles were bought in more than one copy over the years.
      copies: b.copies + (b.copies > 0 && !b.ref && !b.mag && !b.donated && b.pop >= 7 ? 1 : 0),
      isbn: hasIsbn ? isbn13(western ? '9780' : '97881', r) : null,
      issn: b.mag ? `${r.int(1000, 9999)}-${r.int(100, 999)}${r.int(0, 9)}` : null,
      dewey,
      call: `${dewey} ${surname}`,
      editionYear,
      pages,
      binding: b.type === 'REF' ? 'Hardbound' : b.mag ? 'Bound volume' : r.chance(0.12) ? 'Hardbound' : 'Paperback',
    };
  });
}

/** The pre-system stock and the donations, numbered into the 2025-26 register. */
function plannedCopies(code, meta) {
  const out = [];
  let seq = 0;
  const order = [...meta].sort(
    (a, b) => (a.donated ?? '').localeCompare(b.donated ?? '') || a.lib.localeCompare(b.lib) || a.cat.localeCompare(b.cat) || a.title.localeCompare(b.title),
  );
  for (const b of order) {
    const r = rng(`${code}-copies-${b.title}`);
    for (let c = 0; c < b.copies; c++) {
      seq += 1;
      const acquired = b.donated
        ? b.donated
        : b.since
          ? b.since
          : `${Math.min(2025, Math.max(2012, b.editionYear + r.int(0, 2)))}-${pad(r.int(1, 12), 2)}-${pad(r.int(1, 28), 2)}`;
      const acq = acquired > '2025-03-20' && !b.donated && !b.since ? '2025-03-14' : acquired;
      const age = 2026 - Number(acq.slice(0, 4));
      const condition = b.donated || b.since ? 'good' : age <= 1 ? 'new' : age <= 4 ? (r.chance(0.7) ? 'good' : 'fair') : age <= 8 ? (r.chance(0.5) ? 'good' : 'fair') : r.chance(0.6) ? 'fair' : 'poor';
      const price = money(b.price * (r.chance(0.3) ? 0.9 : 1));
      out.push({
        title: b.title,
        book: b,
        lib: b.lib,
        copy_number: c + 1,
        accession_number: `LIB-2025-26-${pad(seq, 6)}`,
        rack: rackFor(b),
        condition,
        acquisition_date: acq,
        purchase_price: price,
        current_value: money(Math.max(price * 0.2, price * (1 - 0.12 * age))),
        remarks: b.donated ? "Donated by the Class of 2025 alumni on Children's Day." : null,
        created: ts(b.donated ?? b.since ?? CATALOGUED_ON, b.donated ? '15:00' : '12:00'),
      });
    }
  }
  return out;
}

async function libraryCatalogue(ctx, M) {
  banner('library — catalogue');
  const sid = ctx.schoolId;
  const subjectByCode = Object.fromEntries(ctx.subjects.map((s) => [s.code, s.id]));
  const meta = bookMeta(ctx.school.code);
  const planned = plannedCopies(ctx.school.code, meta);

  const titleKey = (t) => t.trim().toLowerCase();
  const existing = DRY ? [] : await q('read books', () => db.from('library_books').select('id, title, book_code').eq('school_id', sid));
  const bookByTitle = new Map(existing.map((b) => [titleKey(b.title), b]));
  const missing = meta.filter((b) => !bookByTitle.has(titleKey(b.title)));
  if (missing.length && !DRY) {
    const rows = missing.map((b) => {
      const catalogued = b.newTitle ?? b.donated ?? b.since ?? CATALOGUED_ON;
      const bilingual = b.title.includes('Sanskrit–Hindi');
      return {
        school_id: sid,
        title: b.title,
        book_type_id: M.bookTypeId[b.type],
        category_id: M.categoryId[b.cat],
        primary_language_id: M.languageId[b.lang],
        additional_language_ids: bilingual ? [M.languageId.Hindi] : [],
        language_type: bilingual ? 'bilingual' : 'original',
        publisher_id: M.publisherId[b.publisher],
        publication_year: b.editionYear,
        original_publication_year: b.year,
        isbn_13: b.isbn,
        issn: b.issn,
        edition: b.mag ? null : b.editionYear > b.year ? `Reprint ${b.editionYear}` : 'First edition',
        number_of_pages: b.pages,
        binding_type: b.binding,
        call_number: b.call,
        dewey_decimal: b.dewey,
        classification_number: b.dewey,
        board: b.cat === 'TXT' && b.publisher === 'NCERT' ? 'CBSE' : null,
        curriculum: b.cat === 'TXT' && b.publisher === 'NCERT' ? 'NCERT' : null,
        genre: { FIC: 'Fiction', BIO: 'Biography', SCI: 'Popular Science', HIS: 'History', MYT: 'Mythology', COM: 'Comics', POE: 'Poetry / Drama', TCH: 'Education', GK: 'General Knowledge' }[b.cat] ?? null,
        can_issue: !b.ref,
        can_renew: !b.ref && !b.mag,
        can_reserve: !b.ref && !b.mag,
        reference_only: !!b.ref,
        acquisition_type: b.donated ? 'donation' : 'purchase',
        donor: b.donated ? 'Alumni Association — Class of 2025' : null,
        donation_date: b.donated ?? null,
        donation_value: b.donated ? b.price * b.copies : null,
        unit_price: b.price,
        funding_source: b.donated ? null : 'Library fund',
        attachments: [],
        digital_available: false,
        librarian_remarks: b.ref ? 'Reference only — not for home lending.' : b.mag ? 'Bound volume; issued for 14 days, not renewable.' : null,
        created_at: ts(catalogued, '11:00'),
      };
    });
    for (const b of await insertMany('library_books', rows, { select: 'id, title, book_code' })) bookByTitle.set(titleKey(b.title), b);
  }
  for (const b of meta) b.id = bookByTitle.get(titleKey(b.title))?.id ?? `dry-book-${b.title}`;

  if (!DRY) {
    const ba = await q('read book authors', () => db.from('library_book_authors').select('book_id, author_id').eq('school_id', sid));
    const haveBA = new Set(ba.map((r) => `${r.book_id}|${r.author_id}`));
    const baRows = [];
    for (const b of meta) {
      b.authors.split(';').map((a) => a.trim()).forEach((name, i) => {
        if (!haveBA.has(`${b.id}|${M.authorId[name]}`)) {
          baRows.push({ school_id: sid, book_id: b.id, author_id: M.authorId[name], role: i === 0 ? 'main_author' : 'co_author', sort_order: i });
        }
      });
    }
    if (baRows.length) await insertMany('library_book_authors', baRows, { select: null });

    const bs = await q('read book subjects', () => db.from('library_book_subjects').select('book_id, subject_id').eq('school_id', sid));
    const haveBS = new Set(bs.map((r) => `${r.book_id}|${r.subject_id}`));
    const bsRows = meta
      .filter((b) => b.subj && subjectByCode[b.subj])
      .map((b) => ({ school_id: sid, book_id: b.id, subject_id: subjectByCode[b.subj] }))
      .filter((r) => !haveBS.has(`${r.book_id}|${r.subject_id}`));
    if (bsRows.length) await insertMany('library_book_subjects', bsRows, { select: null });
  }

  const existingCopies = DRY ? [] : await selectAll('copies', () =>
    db.from('library_book_copies').select('id, accession_number, status, location_id').eq('school_id', sid).order('accession_number'),
  );
  const copyByAcc = new Map(existingCopies.map((c) => [c.accession_number, c]));
  const rows = planned
    .filter((c) => !copyByAcc.has(c.accession_number))
    .map((c) => ({
      school_id: sid,
      book_id: c.book.id,
      library_id: M.libraryId[c.lib],
      copy_number: c.copy_number,
      accession_number: c.accession_number,
      location_id: M.rackId(c.lib, c.rack),
      condition: c.condition,
      status: 'available',
      acquisition_date: c.acquisition_date,
      purchase_price: c.purchase_price,
      current_value: c.current_value,
      remarks: c.remarks,
      created_at: c.created,
    }));
  if (rows.length && !DRY) {
    for (const r of await insertMany('library_book_copies', rows, { select: 'id, accession_number, status, location_id' })) copyByAcc.set(r.accession_number, r);
  }
  for (const c of planned) {
    const row = copyByAcc.get(c.accession_number);
    c.id = row?.id ?? `dry-copy-${c.accession_number}`;
    c.book_id = c.book.id;
    c.location_id = row?.location_id ?? M.rackId(c.lib, c.rack);
  }
  console.log(`✓ ${meta.length} titles, ${planned.length} copies (${rows.length} new this run)`);
  return { meta, copies: planned };
}

/* -------------------------------------------------------------------------- */
/* Library: members                                                            */
/* -------------------------------------------------------------------------- */

function schoolDayOnOrAfter(days, date) {
  return days.find((d) => d >= date) ?? null;
}

/**
 * A card belongs to a student ROW, and a child has one row per year. The app
 * does nothing to a card at promotion: the 2025-26 card keeps pointing at last
 * year's row and the Add Member screen offers the 2026-27 row as not yet a
 * member (0208; the exit flow's booksOutFor looks a card up by the row being
 * exited). So each year has its own cards: 2025-26 cards close with the year,
 * 2026-27 cards are issued in April 2026. Staff rows do not roll, so a staff
 * card spans both years.
 */
function plannedMembers(ctx) {
  const allDays = [...ctx.past.days, ...ctx.current.days];
  const out = [];
  for (const yk of ['past', 'current']) {
    const y = ctx[yk];
    const cardDay = yk === 'past' ? '2025-04-03' : '2026-04-06';
    const yearEnd = yk === 'past' ? '2026-03-31' : null;
    for (const s of [...y.students].sort((a, b) => a.admission_no.localeCompare(b.admission_no))) {
      const g = gradeNo(s.class_name);
      if (g < 3) continue;
      const joined = s.date_of_admission > y.start ? s.date_of_admission : null;
      const issued = joined ? schoolDayOnOrAfter(allDays, addDays(joined, 4)) : schoolDayOnOrAfter(allDays, addDays(cardDay, (g - 3) % 4));
      if (!issued || issued > AS_OF) continue;
      const leftOn = s.inactive_from && s.inactive_from < (yearEnd ?? addDays(AS_OF, 1)) ? s.inactive_from : null;
      if (leftOn && leftOn <= issued) continue;
      out.push({
        year: yk,
        member_type: 'student',
        member_id: s.id,
        name: `${s.first_name} ${s.last_name ?? ''}`.trim(),
        grade: g,
        lib: g <= 5 ? 'J' : 'M',
        kind: g <= 5 ? 'junior' : 'senior',
        section: `${yk}|${s.class_id}|${s.section_id ?? s.section}`,
        issued,
        lastDay: leftOn ? addDays(leftOn, -1) : yk === 'past' ? '2026-03-27' : '2027-03-26',
        deactivateOn: leftOn ?? yearEnd,
        deactivateReason: leftOn ? 'left' : 'year_end',
      });
    }
  }
  for (const st of ctx.staff) {
    const kind = TEACHING_DESIGNATIONS.has(st.designation) ? 'teaching' : SUPPORT_MEMBERS.has(st.designation) ? 'support' : null;
    if (!kind) continue;
    const issued = st.date_of_joining > LIB_FIRST_DAY ? schoolDayOnOrAfter(allDays, addDays(st.date_of_joining, 2)) : LIB_FIRST_DAY;
    if (!issued || issued > AS_OF) continue;
    out.push({
      year: 'both', member_type: 'staff', member_id: st.id, name: `${st.first_name} ${st.last_name}`, grade: 99,
      lib: 'M', kind, section: null, issued, lastDay: '2027-03-26', deactivateOn: null,
    });
  }
  return out;
}

async function libraryMembers(ctx, M) {
  banner('library — members');
  const sid = ctx.schoolId;
  const planned = plannedMembers(ctx);
  const existing = DRY ? [] : await selectAll('members', () =>
    db.from('library_members').select('id, member_type, member_id, status').eq('school_id', sid).order('id'),
  );
  const have = new Map(existing.map((m) => [`${m.member_type}|${m.member_id}`, m]));
  const rows = planned
    .filter((m) => !have.has(`${m.member_type}|${m.member_id}`))
    .map((m) => ({
      school_id: sid,
      member_type: m.member_type,
      member_id: m.member_id,
      membership_type_id: M.membershipTypeId[m.kind],
      status: 'active',
      issued_at: m.issued,
      created_at: ts(m.issued, '09:15'),
    }));
  if (rows.length && !DRY) {
    for (const r of await insertMany('library_members', rows, { select: 'id, member_type, member_id, status' })) have.set(`${r.member_type}|${r.member_id}`, r);
  }
  for (const m of planned) {
    const row = have.get(`${m.member_type}|${m.member_id}`);
    m.id = row?.id ?? `dry-${m.member_type}-${m.member_id}`;
    m.dbStatus = row?.status ?? 'active';
  }
  const by = (y) => planned.filter((m) => m.year === y).length;
  console.log(`✓ members: ${by('past')} student cards 2025-26, ${by('current')} student cards 2026-27, ${by('both')} staff (${rows.length} new)`);
  return planned;
}

/* -------------------------------------------------------------------------- */
/* Library: the circulation plan                                               */
/* -------------------------------------------------------------------------- */

// Children borrow at a fortnightly library period, from the week after the
// school reopens in June to just before the annual examinations. April is for
// cards and orientation: nothing goes home over the summer.
const CIRCULATION = {
  past: { from: '2025-06-09', to: '2026-02-21' },
  current: { from: '2026-06-15', to: AS_OF },
  staff: [['2025-06-02', '2026-03-20'], ['2026-06-08', AS_OF]],
};
const SV = { startDay: '2026-10-19', completeDay: '2026-10-20', decideDay: '2026-10-27', rack: 'J03', otherRack: 'J02', lib: 'J' };
const ACQ = {
  request: '2026-09-28', decide: '2026-09-30', order: '2026-10-05', expected: '2026-10-24', receive: '2026-10-27',
  // [title, ordered, unit price, accepted]
  lines: [
    ['The Wild Robot', 3, 405, 3],
    ['Rocket Boys and Other Tales of Indian Science', 2, 315, 2],
    ["Harry Potter and the Philosopher's Stone", 2, 449, 1],
    ['Wonder', 2, 359, 2],
    ['Percy Jackson and the Lightning Thief', 2, 359, 2],
  ],
};

/**
 * Two years of borrowing as a day-by-day simulation obeying what the RPCs
 * enforce: one borrower per copy; a card's book limit; a returned copy goes to
 * the head of that title's queue and waits for its reserver; nobody with an
 * unsettled charge borrows; a renewal is refused while anyone waits.
 */
function planCirculation(ctx, membersIn, copiesIn, books) {
  const R = rng(`${ctx.school.code}-library-circulation-v2`);
  const mtype = MEMBERSHIP_TYPES;
  const members = membersIn.map((m) => ({ ...m, status: 'active', open: [], readTitles: new Set(), owing: new Set(), clearAt: null, reservation: null }));
  const copies = copiesIn.map((c) => ({ ...c, cond: c.condition }));

  const examDays = new Set();
  for (const h of [...ctx.past.holidays, ...ctx.current.holidays]) {
    if (h.holiday_type === 'exam') for (let d = h.start_date; d <= h.end_date; d = addDays(d, 1)) examDays.add(d);
  }
  const days = [...ctx.past.days, ...ctx.current.days].filter((d) => d >= LIB_FIRST_DAY && d <= AS_OF);
  const dayIdx = new Map(days.map((d, i) => [d, i]));
  const nextSchoolDay = (d, n = 1) => {
    let i = dayIdx.get(d);
    if (i === undefined) i = days.findIndex((x) => x > d) - 1;
    return days[i + n] ?? null;
  };
  const lastSchoolDayBetween = (after, upTo, studentsOnly) =>
    days.filter((d) => d > after && d <= upTo && !(studentsOnly && examDays.has(d))).at(-1) ?? null;

  const PERIOD_TIMES = ['09:30', '10:25', '11:05', '12:25', '13:05', '13:45'];
  const sections = [...new Set(members.filter((m) => m.section).map((m) => m.section))].sort();
  const isoWeek = (d) => Math.floor((new Date(`${d}T00:00:00Z`) - new Date('2025-03-31T00:00:00Z')) / (7 * 86400e3));
  const periodDays = new Map();
  const sectionTime = new Map();
  sections.forEach((s, i) => {
    const r = rng(`${ctx.school.code}-period-${s}`);
    const wd = 1 + (i % 6);
    const parity = Math.floor(i / 6) % 2;
    sectionTime.set(s, PERIOD_TIMES[r.int(0, 5)]);
    const win = CIRCULATION[s.split('|')[0]];
    periodDays.set(s, days.filter((d) => d >= win.from && d <= win.to && !examDays.has(d) && weekday(d) === wd && isoWeek(d) % 2 === parity));
  });
  const nextPeriod = (m, after) => (periodDays.get(m.section) ?? []).find((d) => d > after) ?? null;
  const staffWindow = (d) => CIRCULATION.staff.some(([a, b]) => d >= a && d <= b);

  for (const m of members) {
    const r = rng(`${ctx.school.code}-reader-${m.member_type}-${m.member_id}`);
    const roll = r();
    if (m.member_type === 'staff') m.appetite = roll < 0.18 ? 0.03 : roll < 0.5 ? 0.011 : roll < 0.75 ? 0.004 : 0;
    else m.appetite = roll < 0.1 ? 0.75 : roll < 0.35 ? 0.43 : roll < 0.7 ? 0.2 : roll < 0.85 ? 0.07 : 0;
    m.punctual = r.chance(m.member_type === 'staff' ? 0.9 : 0.78);
    m.renewer = r.chance(0.35);
    m.langPref = r.pick(['English', 'English', 'English', 'English', 'Kannada', 'Hindi']);
  }

  // Two copies on rack J3 that will not be on the shelf at the October check.
  const rackCopies = copies
    .filter((c) => c.lib === SV.lib && c.rack === SV.rack)
    .sort((a, b) => a.book.pop - b.book.pop || a.accession_number.localeCompare(b.accession_number));
  const missingIds = new Set(rackCopies.slice(0, 2).map((c) => c.id));
  const offShelf = (c, date) => missingIds.has(c.id) && date >= '2026-09-01';

  const copyState = new Map(copies.map((c) => [c.id, { status: 'available' }]));
  const copiesByBook = new Map();
  for (const c of copies) {
    if (!copiesByBook.has(c.book_id)) copiesByBook.set(c.book_id, []);
    copiesByBook.get(c.book_id).push(c);
  }
  const gradeFits = (b, m) => {
    if (m.member_type === 'staff') return b.grades === 'staff' ? 3 : b.grades === '8-10' ? 1.2 : b.grades === '6-10' ? 0.5 : 0;
    if (b.grades === 'staff') return 0;
    if (b.grades === '3-5') return m.grade <= 5 ? 1 : 0;
    if (b.grades === '8-10') return m.grade >= 8 ? 1.2 : m.grade >= 7 ? 0.3 : 0;
    return m.grade >= 6 ? 1 : 0;
  };
  const langFit = (b, m) => (b.lang === m.langPref ? 1.6 : b.lang === 'English' ? 1 : 0.3);
  const lendable = books.filter((b) => !b.ref && b.copies > 0);
  const titlesByLib = { J: lendable.filter((b) => b.lib === 'J'), M: lendable.filter((b) => b.lib === 'M') };

  const loans = [];
  const reservations = [];
  const events = [];
  const returnsOn = new Map();
  const tasksOn = new Map();
  const addTask = (date, phase, fn) => {
    if (!date || date > AS_OF) return false;
    if (!tasksOn.has(date)) tasksOn.set(date, []);
    tasksOn.get(date).push({ phase, fn, done: false });
    return true;
  };
  let clockDay = null;
  let clock = 0;
  const at = (date, phaseStart) => {
    if (clockDay !== date) {
      clockDay = date;
      clock = 0;
    }
    clock = Math.max(clock + R.int(20, 55), toSecs(phaseStart));
    return ts(date, hms(clock));
  };
  const plus = (isoTs, secs) => new Date(new Date(isoTs).getTime() + secs * 1000).toISOString();

  const canBorrow = (m, date, nowTs) =>
    m.status === 'active' && date >= m.issued && date <= m.lastDay &&
    m.owing.size === 0 && (!m.clearAt || m.clearAt <= nowTs) && m.open.length < mtype[m.kind].max_books &&
    !m.open.some((k) => loans[k].due < date); // library_issue_book's overdue restriction
  const queuedFor = (bookId) => reservations.find((r) => r.book_id === bookId && (r.state === 'active' || r.state === 'available'));

  const WAIVER_REASONS = [
    'Child was hospitalised with dengue — book returned on recovery.',
    'Family bereavement; book returned late.',
    'Book was locked in the class cupboard during exams — class teacher confirmed.',
    'Child was away for a state-level sports meet.',
    'First late return this year — parent requested a waiver.',
    'Returned late because of the transport strike.',
  ];

  function settle(loan, m, amount, chargedTs, date) {
    loan.charges = (loan.charges ?? 0) + amount;
    m.owing.add(loan.k);
    const cleared = (t) => {
      m.owing.delete(loan.k);
      if (!m.clearAt || m.clearAt < t) m.clearAt = t;
    };
    const yearEndRush = m.year === 'past' && date >= '2026-03-16';
    const roll = R();
    if (roll < (amount <= 12 ? 0.8 : 0.6) && !(yearEndRush && R.chance(0.5))) {
      const payTs = plus(chargedTs, R.int(40, 140));
      loan.payments.push({ ts: payTs, amount });
      events.push({ ts: payTs, kind: 'pay', loan: loan.k, amount });
      cleared(payTs);
      return;
    }
    if (roll < 0.9 && !yearEndRush) {
      const payDay = m.section ? nextPeriod(m, date) : nextSchoolDay(date, R.int(1, 6));
      if (payDay && payDay <= m.lastDay && payDay <= AS_OF) {
        addTask(payDay, 0, () => {
          const payTs = at(payDay, '08:40');
          loan.payments.push({ ts: payTs, amount });
          events.push({ ts: payTs, kind: 'pay', loan: loan.k, amount });
          cleared(payTs);
        });
        return;
      }
      if (m.year !== 'past') return; // still owed today
    }
    const reqTs = plus(chargedTs, R.int(90, 300));
    const reason = yearEndRush ? 'Year-end settlement of library dues — every book has been returned.' : R.pick(WAIVER_REASONS);
    loan.waiver = { reqTs, amount, reason };
    events.push({ ts: reqTs, kind: 'waiveRequest', loan: loan.k, amount, reason });
    const decideDay = nextSchoolDay(date, R.int(1, 3)) ?? null;
    if (decideDay && decideDay <= AS_OF) {
      addTask(decideDay, 0, () => {
        const decTs = at(decideDay, '08:40');
        loan.waiver.decTs = decTs;
        loan.waiver.remark = R.pick(['Approved.', 'Approved — genuine reason.', 'Approved by the Principal.', 'Approved; please return books on time hereafter.']);
        events.push({ ts: decTs, kind: 'waiveDecide', loan: loan.k, remark: loan.waiver.remark });
        cleared(decTs);
      });
    }
  }

  function doReturn(k, date) {
    const loan = loans[k];
    const m = loan.m;
    const cs = copyState.get(loan.copy_id);
    const retTs = at(date, '08:45');
    m.open = m.open.filter((x) => x !== k);
    if (loan.planLost) {
      loan.state = 'lost';
      loan.lostTs = retTs;
      loan.lostCharge = loan.copy.purchase_price;
      cs.status = 'lost';
      events.push({ ts: retTs, kind: 'lost', loan: k, amount: loan.lostCharge });
      settle(loan, m, loan.lostCharge, retTs, date);
      const resolveDay = nextSchoolDay(date, R.int(6, 14));
      const action = date >= '2026-04-01' ? 'replace' : 'write_off';
      if (resolveDay && resolveDay <= AS_OF) {
        addTask(resolveDay, 1, () => {
          const t = at(resolveDay, '08:55');
          loan.resolveTs = t;
          loan.resolveAction = action;
          events.push({ ts: t, kind: 'resolve', copy: loan.copy_id, loan: k, action, note: action === 'replace' ? 'Replacement bought from the lost-book charge.' : 'Lost by the borrower — written off.' });
          cs.status = 'withdrawn';
        });
      }
      return;
    }
    loan.state = 'returned';
    loan.returnTs = retTs;
    loan.returnDate = date;
    const fine = fineFor(loan.due, date);
    let cond = loan.copy.cond;
    if (loan.planDamaged) cond = 'damaged';
    else if (R.chance(0.04)) {
      cond = { new: 'good', good: 'fair', fair: 'poor', poor: 'poor' }[cond] ?? cond;
      loan.copy.cond = cond;
    }
    loan.cond = cond;
    events.push({ ts: retTs, kind: 'return', loan: k, cond, backdate: fine > 0 || cond === 'damaged' });
    if (cond === 'damaged') {
      cs.status = 'damaged';
      const dTs = plus(retTs, 30);
      loan.damagedTs = dTs;
      events.push({ ts: dTs, kind: 'damaged', loan: k, amount: FINE.damaged_fixed });
      settle(loan, m, fine + FINE.damaged_fixed, dTs, date);
      if (loan.planDamaged === 'resolve') {
        const resolveDay = nextSchoolDay(date, R.int(5, 12));
        if (resolveDay && resolveDay <= AS_OF) {
          addTask(resolveDay, 1, () => {
            const t = at(resolveDay, '08:55');
            loan.resolveTs = t;
            loan.resolveAction = 'write_off';
            events.push({ ts: t, kind: 'resolve', copy: loan.copy_id, loan: k, action: 'write_off', note: 'Water-damaged beyond repair.' });
            cs.status = 'withdrawn';
          });
        }
      }
      return;
    }
    const res = reservations.find((r) => r.book_id === loan.book_id && r.state === 'active');
    if (res) {
      cs.status = 'reserved';
      res.state = 'available';
      res.availTs = retTs;
      res.copy_id = loan.copy_id;
      const rm = res.m;
      addTask(date, 2, () => {
        if (res.state !== 'available') return;
        const nowTs = at(date, '10:00');
        if (res.willLapse || !canBorrow(rm, date, nowTs) || offShelf(loan.copy, date)) {
          const lapseDay = nextSchoolDay(date, 3);
          addTask(lapseDay, 1, () => {
            if (res.state !== 'available') return;
            const t = at(lapseDay, '08:50');
            res.state = 'expired';
            res.endTs = t;
            events.push({ ts: t, kind: 'expireRes', res: res.r });
            if (copyState.get(res.copy_id).status === 'reserved') copyState.get(res.copy_id).status = 'available';
            rm.reservation = null;
          });
          return;
        }
        issue(rm, res.book_id, date, nowTs, res);
      });
    } else cs.status = 'available';
    if (fine > 0) settle(loan, m, fine, retTs, date);
  }

  function scheduleReturn(loan, m) {
    const period = mtype[m.kind].loan_period_days;
    const student = m.member_type === 'student';
    let ret;
    if (!student) {
      const hold = m.punctual ? R.int(8, period - 1) : R.chance(0.6) ? R.int(period - 2, period + 5) : R.int(period + 4, period + 25);
      const want = addDays(loan.issueDate, hold);
      ret = schoolDayOnOrAfter(days, want);
      if (ret && daysBetween(want, ret) > 4) ret = lastSchoolDayBetween(loan.issueDate, want, false) ?? ret;
    } else {
      const p1 = nextPeriod(m, addDays(loan.issueDate, 5));
      const roll = R();
      if (R.chance(0.07)) ret = nextSchoolDay(loan.issueDate, R.int(3, 8));
      else if (m.punctual) {
        if (p1 && p1 <= addDays(loan.due, FINE.grace_period_days) && roll > 0.05) {
          ret = p1;
          // A renewer who wants it another fortnight renews at the library period.
          if (m.renewer && R.chance(0.3)) {
            const p2 = nextPeriod(m, p1);
            if (p2) {
              ret = p2;
              loan.wantsRenewalOn = p1;
            }
          }
        }
        else ret = lastSchoolDayBetween(addDays(loan.issueDate, 4), loan.due, true) ?? p1;
      } else {
        ret = p1;
        if (roll < 0.5 && ret) ret = nextPeriod(m, ret) ?? ret;
        if (roll < 0.15 && ret) ret = nextPeriod(m, ret) ?? ret;
      }
      if (!ret) ret = days.find((d) => d >= addDays(loan.issueDate, R.int(9, 18)) && !examDays.has(d) && d <= m.lastDay) ?? null;
    }
    if (m.deactivateOn) {
      if (!ret || ret > m.lastDay) ret = lastSchoolDayBetween(loan.issueDate, m.lastDay, student) ?? lastSchoolDayBetween(loan.issueDate, m.lastDay, false);
    }
    if (ret && student && examDays.has(ret)) ret = days.find((d) => d > ret && !examDays.has(d) && d <= m.lastDay) ?? ret;
    // Now and then a book simply does not come back — still out, and overdue, today.
    if (student && !m.deactivateOn && m.year === 'current' && loan.issueDate >= '2026-07-01' && R.chance(0.02)) ret = null;
    loan.planReturn = ret;

    if (ret && !loan.copy.book.mag && (loan.wantsRenewalOn || (m.renewer && daysBetween(loan.issueDate, ret) > period - 3 && R.chance(0.5)))) {
      const renewDay = loan.wantsRenewalOn && loan.wantsRenewalOn < ret
        ? loan.wantsRenewalOn
        : student
          ? (periodDays.get(m.section) ?? []).find((d) => d > addDays(loan.issueDate, 5) && d <= loan.due && d < ret)
          : days.find((d) => d >= addDays(loan.issueDate, period - 6) && d <= loan.due && d < ret);
      if (renewDay) {
        addTask(renewDay, 3, () => {
          if (loan.state !== 'issued' || m.status !== 'active') return;
          if (queuedFor(loan.book_id) || loan.renewals.length >= mtype[m.kind].max_renewals) return;
          const t = at(renewDay, '10:35');
          loan.due = addDays(renewDay, period);
          loan.renewals.push({ ts: t, due: loan.due });
          events.push({ ts: t, kind: 'renew', loan: loan.k, n: loan.renewals.length });
        });
      }
    }
    if (ret && student && R.chance(0.0045)) loan.planLost = true;
    else if (ret && R.chance(0.003)) loan.planDamaged = R.chance(0.5) ? 'resolve' : 'keep';
    if (ret && ret <= AS_OF) {
      if (!returnsOn.has(ret)) returnsOn.set(ret, []);
      returnsOn.get(ret).push(loan.k);
    }
  }

  function issue(m, bookId, date, nowTs, res = null) {
    const copy = res
      ? copies.find((c) => c.id === res.copy_id)
      : (copiesByBook.get(bookId) ?? []).find((c) => copyState.get(c.id).status === 'available' && c.acquisition_date <= date && !offShelf(c, date));
    if (!copy) return false;
    const k = loans.length;
    const due = addDays(date, mtype[m.kind].loan_period_days);
    const loan = { k, copy_id: copy.id, copy, book_id: bookId, member_id: m.id, m, issueTs: nowTs, issueDate: date, due, renewals: [], payments: [], state: 'issued', res: res?.r ?? null };
    loans.push(loan);
    copyState.get(copy.id).status = 'issued';
    if (res) {
      res.state = 'collected';
      res.endTs = nowTs;
      res.loanK = k;
      m.reservation = null;
    }
    m.open.push(k);
    m.readTitles.add(bookId);
    events.push({ ts: nowTs, kind: 'issue', loan: k, copy: copy.id, member: m.id, res: res?.r ?? null });
    scheduleReturn(loan, m);
    return true;
  }

  function browse(m, date, nowTs) {
    const pool = titlesByLib[m.lib];
    const weights = pool.map(
      (b) => (m.readTitles.has(b.id) ? 0.03 : 1) * gradeFits(b, m) * langFit(b, m) * b.pop ** 1.7 * (b.mag ? 0.5 : 1) * (b.type === 'TXT' ? 0.3 : 1),
    );
    for (let attempt = 0; attempt < 3; attempt++) {
      const total = weights.reduce((a, b) => a + b, 0);
      if (!total) return;
      let x = R() * total;
      let i = 0;
      while ((x -= weights[i]) > 0 && i < weights.length - 1) i++;
      const b = pool[i];
      if (issue(m, b.id, date, nowTs)) return;
      const onShelfEver = (copiesByBook.get(b.id) ?? []).some((c) => c.acquisition_date <= date);
      if (
        onShelfEver && !b.mag && m.reservation === null && !queuedFor(b.id) &&
        !m.open.some((k) => loans[k].book_id === b.id) && b.pop >= 4 && R.chance(0.9) && date <= addDays(m.lastDay, -25)
      ) {
        const r = reservations.length;
        const res = { r, book_id: b.id, member_id: m.id, m, ts: nowTs, state: 'active', willLapse: R.chance(0.15) };
        reservations.push(res);
        m.reservation = r;
        events.push({ ts: nowTs, kind: 'reserve', res: r, book: b.id, member: m.id });
        if (R.chance(0.12)) {
          const cancelDay = nextSchoolDay(date, R.int(2, 6));
          addTask(cancelDay, 1, () => {
            if (res.state !== 'active') return;
            const t = at(cancelDay, '08:52');
            res.state = 'cancelled';
            res.endTs = t;
            m.reservation = null;
            events.push({ ts: t, kind: 'cancelRes', res: r });
          });
        }
        return;
      }
      weights[i] = 0;
    }
  }

  const closing = members.filter((m) => m.deactivateOn && m.deactivateOn <= AS_OF);
  const closeCard = (m, date) => {
    const t = ts(date, m.deactivateReason === 'year_end' ? '17:30' : '08:30');
    if (m.reservation !== null) {
      const res = reservations[m.reservation];
      if (res.state === 'active' || res.state === 'available') {
        const was = res.state;
        res.state = was === 'active' ? 'cancelled' : 'expired';
        res.endTs = plus(t, -60);
        events.push({ ts: res.endTs, kind: was === 'active' ? 'cancelRes' : 'expireRes', res: res.r });
        if (was === 'available' && copyState.get(res.copy_id).status === 'reserved') copyState.get(res.copy_id).status = 'available';
      }
      m.reservation = null;
    }
    events.push({ ts: t, kind: 'memberStatus', member: m.id, status: 'inactive' });
    m.status = 'closed';
  };

  for (const date of days) {
    for (const m of closing.filter((x) => x.deactivateOn === date && x.deactivateReason === 'left')) closeCard(m, date);
    const run = (phase) => {
      for (;;) {
        const t = (tasksOn.get(date) ?? []).find((x) => x.phase === phase && !x.done);
        if (!t) break;
        t.done = true;
        t.fn();
      }
    };
    run(0);
    run(1);
    for (const k of (returnsOn.get(date) ?? []).sort((a, b) => a - b)) if (loans[k].state === 'issued') doReturn(k, date);
    run(2);
    run(3);

    const todays = sections.filter((s) => (periodDays.get(s) ?? []).includes(date)).sort((a, b) => sectionTime.get(a).localeCompare(sectionTime.get(b)));
    for (const s of todays) {
      for (const m of R.shuffle(members.filter((x) => x.section === s))) {
        const nowTs = at(date, sectionTime.get(s));
        if (!canBorrow(m, date, nowTs) || daysBetween(date, m.lastDay) < 12 || !R.chance(m.appetite)) continue;
        browse(m, date, nowTs);
        if (m.kind === 'senior' && canBorrow(m, date, nowTs) && R.chance(m.appetite * 0.2)) browse(m, date, at(date, sectionTime.get(s)));
      }
    }
    if (staffWindow(date)) {
      for (const m of members.filter((x) => x.member_type === 'staff' && x.appetite)) {
        const nowTs = at(date, '15:40');
        if (canBorrow(m, date, nowTs) && R.chance(m.appetite)) browse(m, date, nowTs);
      }
    }
  }
  for (const m of closing) if (m.status === 'active') closeCard(m, m.deactivateOn);

  events.push({ ts: ts(SV.startDay, '10:00'), kind: 'svStart' });
  events.push({ ts: ts(SV.startDay, '10:05'), kind: 'svScan' });
  events.push({ ts: ts(SV.completeDay, '15:10'), kind: 'svComplete' });
  events.push({ ts: ts(SV.decideDay, '08:20'), kind: 'svDecide' });
  events.push({ ts: ts(ACQ.request, '11:10'), kind: 'acqRequest' });
  events.push({ ts: ts(ACQ.decide, '12:40'), kind: 'acqDecide' });
  events.push({ ts: ts(ACQ.order, '12:30'), kind: 'acqOrder' });
  events.push({ ts: ts(ACQ.receive, '12:05'), kind: 'acqReceive' });

  events.sort((a, b) => a.ts.localeCompare(b.ts));
  return { loans, reservations, events, missingIds, members };
}

/**
 * Replays the plan against the RPCs' own rules. Any breach means the plan is
 * wrong and nothing is written: the ledger it would create cannot be deleted.
 */
function validatePlan(plan, copies) {
  const errors = [];
  const memberById = new Map(plan.members.map((m) => [m.id, m]));
  const copyStatus = new Map(copies.map((c) => [c.id, 'available']));
  const copyHeldFor = new Map();
  const open = new Map();
  const loanState = plan.loans.map(() => 'none');
  const resState = plan.reservations.map(() => 'none');
  const paid = new Map();
  const decided = new Map();
  const damagedSeen = new Set();
  const active = new Map(plan.members.map((m) => [m.id, true]));
  const chargeOf = (l) => (loanState[l.k] === 'lost' ? l.lostCharge : fineFor(l.due, l.returnDate) + (l.cond === 'damaged' && damagedSeen.has(l.k) ? FINE.damaged_fixed : 0));
  const memberLoans = new Map();
  for (const l of plan.loans) {
    if (!memberLoans.has(l.member_id)) memberLoans.set(l.member_id, []);
    memberLoans.get(l.member_id).push(l);
  }
  const owed = (mid) => {
    let total = 0;
    for (const l of memberLoans.get(mid) ?? []) {
      if (loanState[l.k] !== 'returned' && loanState[l.k] !== 'lost') continue;
      total += Math.max(0, chargeOf(l) - (paid.get(l.k) ?? 0) - (decided.get(l.k) ?? 0));
    }
    return total;
  };
  let prev = '';
  for (const e of plan.events) {
    if (e.ts < prev) errors.push(`events out of order at ${e.ts}`);
    prev = e.ts;
    if (dayOf(e.ts) > AS_OF) errors.push(`event after AS_OF: ${e.kind} ${e.ts}`);
    const l = e.loan !== undefined ? plan.loans[e.loan] : null;
    switch (e.kind) {
      case 'issue': {
        const m = memberById.get(e.member);
        const st = copyStatus.get(e.copy);
        if (!active.get(e.member)) errors.push(`issue to a closed card, loan ${e.loan}`);
        if (dayOf(e.ts) < m.issued) errors.push(`issue before the card, loan ${e.loan}`);
        if (st === 'reserved') {
          const r = copyHeldFor.get(e.copy);
          if (r === undefined || plan.reservations[r].member_id !== e.member) errors.push(`held copy issued to someone else, loan ${e.loan}`);
          else resState[r] = 'collected';
        } else if (st !== 'available') errors.push(`copy ${st}, loan ${e.loan}`);
        const set = open.get(e.member) ?? new Set();
        if (set.size >= MEMBERSHIP_TYPES[m.kind].max_books) errors.push(`over the card limit, loan ${e.loan}`);
        if ([...set].some((k) => plan.loans[k].due < dayOf(e.ts))) errors.push(`issue while overdue, loan ${e.loan}`);
        const o = owed(e.member);
        if (o > 0) errors.push(`issue with ${o} owed, loan ${e.loan}`);
        set.add(e.loan);
        open.set(e.member, set);
        copyStatus.set(e.copy, 'issued');
        copyHeldFor.delete(e.copy);
        loanState[e.loan] = 'issued';
        break;
      }
      case 'renew':
        if (loanState[e.loan] !== 'issued') errors.push(`renew of a closed loan ${e.loan}`);
        if (plan.reservations.some((r, i) => r.book_id === l.book_id && ['active', 'available'].includes(resState[i]))) errors.push(`renew while reserved, loan ${e.loan}`);
        if (!active.get(l.member_id)) errors.push(`renew on a closed card, loan ${e.loan}`);
        break;
      case 'return': {
        if (loanState[e.loan] !== 'issued') errors.push(`return of a closed loan ${e.loan}`);
        loanState[e.loan] = 'returned';
        open.get(l.member_id)?.delete(e.loan);
        const waiting = plan.reservations.findIndex((r, i) => r.book_id === l.book_id && resState[i] === 'active');
        if (e.cond === 'damaged') copyStatus.set(l.copy_id, 'damaged');
        else if (waiting >= 0) {
          copyStatus.set(l.copy_id, 'reserved');
          copyHeldFor.set(l.copy_id, waiting);
          resState[waiting] = 'available';
          if (plan.reservations[waiting].copy_id !== l.copy_id) errors.push(`reservation ${waiting} would hold another copy`);
        } else copyStatus.set(l.copy_id, 'available');
        break;
      }
      case 'lost':
        if (loanState[e.loan] !== 'issued') errors.push(`lost on a closed loan ${e.loan}`);
        loanState[e.loan] = 'lost';
        open.get(l.member_id)?.delete(e.loan);
        copyStatus.set(l.copy_id, 'lost');
        break;
      case 'damaged':
        if (copyStatus.get(l.copy_id) !== 'damaged') errors.push(`damage report on a copy not returned damaged, loan ${e.loan}`);
        damagedSeen.add(e.loan);
        break;
      case 'pay': {
        const outstanding = Math.max(0, chargeOf(l) - (paid.get(l.k) ?? 0) - (decided.get(l.k) ?? 0));
        if (Math.abs(outstanding - e.amount) > 0.001) errors.push(`pay ${e.amount} but ${outstanding} outstanding, loan ${e.loan}`);
        if (loanState[e.loan] !== 'returned' && loanState[e.loan] !== 'lost') errors.push(`pay on an open loan ${e.loan}`);
        paid.set(e.loan, (paid.get(e.loan) ?? 0) + e.amount);
        break;
      }
      case 'waiveRequest':
        if (loanState[e.loan] !== 'returned' && loanState[e.loan] !== 'lost') errors.push(`waiver on an open loan ${e.loan}`);
        break;
      case 'waiveDecide':
        decided.set(e.loan, l.waiver.amount);
        break;
      case 'reserve':
        if (!active.get(e.member)) errors.push('reservation on a closed card');
        if (plan.reservations.some((r, i) => r.book_id === e.book && r.member_id === e.member && ['active', 'available'].includes(resState[i]))) errors.push('duplicate reservation');
        if ([...(open.get(e.member) ?? [])].some((k) => plan.loans[k].book_id === e.book)) errors.push('reserving a title already held');
        resState[e.res] = 'active';
        break;
      case 'cancelRes':
        if (resState[e.res] !== 'active') errors.push(`cancel of a ${resState[e.res]} reservation`);
        resState[e.res] = 'cancelled';
        break;
      case 'expireRes': {
        if (resState[e.res] !== 'available') errors.push(`expire of a ${resState[e.res]} reservation`);
        resState[e.res] = 'expired';
        const c = plan.reservations[e.res].copy_id;
        if (copyStatus.get(c) === 'reserved') copyStatus.set(c, 'available');
        copyHeldFor.delete(c);
        break;
      }
      case 'resolve':
        if (!['lost', 'damaged', 'missing'].includes(copyStatus.get(e.copy))) errors.push(`resolve of a ${copyStatus.get(e.copy)} copy`);
        copyStatus.set(e.copy, 'withdrawn');
        break;
      case 'memberStatus':
        if ((open.get(e.member)?.size ?? 0) > 0) errors.push(`card closed with books out (${memberById.get(e.member)?.name})`);
        active.set(e.member, false);
        break;
      case 'svStart':
        for (const id of plan.missingIds) if (copyStatus.get(id) !== 'available') errors.push(`stock check: the copy to go missing is ${copyStatus.get(id)}`);
        break;
      default:
        break;
    }
  }
  for (const l of plan.loans) {
    const settled = l.payments.reduce((a, p) => a + p.amount, 0) + (l.waiver?.amount ?? 0);
    if (settled > (l.charges ?? 0) + 0.001) errors.push(`loan ${l.k}: settles ${settled} of ${l.charges ?? 0}`);
  }
  return errors;
}

function planStats(plan) {
  const s = { loans: plan.loans.length, '2025-26': 0, '2026-27': 0, open: 0, overdue: 0, renewed: 0, fined: 0, paid: 0, waived: 0, owedNow: 0, lost: 0, damaged: 0 };
  for (const l of plan.loans) {
    s[l.issueDate < '2026-04-01' ? '2025-26' : '2026-27']++;
    if (l.state === 'issued') {
      s.open++;
      if (l.due < AS_OF) s.overdue++;
    }
    if (l.renewals.length) s.renewed++;
    if (l.state === 'lost') s.lost++;
    if (l.cond === 'damaged') s.damaged++;
    if (l.charges) {
      s.fined++;
      if (l.payments.length) s.paid++;
      if (l.waiver) s.waived++;
      const settled = l.payments.reduce((a, p) => a + p.amount, 0) + (l.waiver?.decTs ? l.waiver.amount : 0);
      if (settled < l.charges - 0.001) s.owedNow++;
    }
  }
  s.reservations = {};
  for (const r of plan.reservations) s.reservations[r.state] = (s.reservations[r.state] ?? 0) + 1;
  s.staffLoans = plan.loans.filter((l) => l.m.member_type === 'staff').length;
  s.borrowers = new Set(plan.loans.map((l) => l.member_id)).size;
  s.events = plan.events.length;
  return s;
}

/* -------------------------------------------------------------------------- */
/* Library: running the plan through the RPCs                                  */
/* -------------------------------------------------------------------------- */

/** What the database already holds, so a re-run picks up exactly where it stopped. */
async function librarySnapshot(sid) {
  const loans = await selectAll('loans', () =>
    db.from('library_loans').select('id, copy_id, member_id, status, renewal_count, returned_at, created_at').eq('school_id', sid).order('created_at').order('id'),
  );
  const reservations = await selectAll('reservations', () =>
    db.from('library_reservations').select('id, book_id, member_id, status, held_copy_id, created_at').eq('school_id', sid).order('created_at').order('id'),
  );
  const txns = await selectAll('txns', () =>
    db.from('library_transactions').select('id, transaction_type, loan_id, copy_id, notes').eq('school_id', sid).in('transaction_type', ['fine_payment', 'damaged', 'stock_adjustment']).order('transaction_no'),
  );
  const waivers = await q('waivers', () => db.from('library_fine_waivers').select('id, loan_id, status').eq('school_id', sid));
  const members = await selectAll('member status', () => db.from('library_members').select('id, status').eq('school_id', sid).order('id'));
  const copies = await selectAll('copy status', () => db.from('library_book_copies').select('id, status').eq('school_id', sid).order('id'));
  return { loans, reservations, txns, waivers, members, copies };
}

/** Pair each planned row with the database row made for it: by (copy, member) or (book, member), in order. */
function matchByPair(planned, dbRows, plannedKey, dbKey, label) {
  const pools = new Map();
  for (const r of dbRows) {
    const k = dbKey(r);
    if (!pools.has(k)) pools.set(k, []);
    pools.get(k).push(r);
  }
  const out = planned.map((p) => pools.get(plannedKey(p))?.shift() ?? null);
  const leftover = [...pools.values()].reduce((n, list) => n + list.length, 0);
  if (leftover) {
    throw new Error(`${leftover} ${label} in the database are not in this plan — the plan has drifted from the run that made them. Stop and compare before re-running.`);
  }
  // A later planned row cannot exist when an earlier one is missing.
  const firstMissing = out.findIndex((x) => !x);
  if (firstMissing >= 0 && out.slice(firstMissing).some(Boolean)) throw new Error(`${label}: a later row exists while an earlier planned one is missing`);
  return out;
}

async function libraryCirculation(ctx, M, cat, members, refs) {
  banner('library — circulation plan');
  const sid = ctx.schoolId;
  const plan = planCirculation(ctx, members, cat.copies, cat.meta);
  const errors = validatePlan(plan, cat.copies);
  if (errors.length) {
    console.error(errors.slice(0, 20).join('\n'));
    throw new Error(`the circulation plan breaks ${errors.length} rule(s); nothing written`);
  }
  const stats = planStats(plan);
  console.log(`✓ plan: ${stats.loans} loans (${stats['2025-26']} in 2025-26, ${stats['2026-27']} in 2026-27), ${stats.open} still out (${stats.overdue} overdue), ` +
    `${stats.renewed} renewed, ${stats.fined} fined (${stats.paid} paid, ${stats.waived} waived, ${stats.owedNow} owed now), ${stats.lost} lost, ${stats.damaged} damaged, ` +
    `reservations ${JSON.stringify(stats.reservations)}, ${stats.events} steps`);
  if (DRY) return { plan, stats };

  const desk = refs.librarianProfile; // the librarian's login, if the school has made one
  const principal = ctx.logins.principal;
  const snap = await librarySnapshot(sid);

  const L = matchByPair(plan.loans, snap.loans, (l) => `${l.copy_id}|${l.member_id}`, (r) => `${r.copy_id}|${r.member_id}`, 'loans');
  const RV = matchByPair(plan.reservations, snap.reservations, (r) => `${r.book_id}|${r.member_id}`, (r) => `${r.book_id}|${r.member_id}`, 'reservations');
  const paidCount = new Map();
  const damagedDone = new Set();
  for (const t of snap.txns) {
    if (t.transaction_type === 'fine_payment') paidCount.set(t.loan_id, (paidCount.get(t.loan_id) ?? 0) + 1);
    if (t.transaction_type === 'damaged') damagedDone.add(t.loan_id);
  }
  const waiverByLoan = new Map(snap.waivers.map((w) => [w.loan_id, w]));
  const memberStatus = new Map(snap.members.map((m) => [m.id, m.status]));
  const copyStatus = new Map(snap.copies.map((c) => [c.id, c.status]));
  const plannedPays = new Map();

  const done = { steps: 0, skipped: 0 };
  const started = Date.now();
  const tick = (e) => {
    done.steps++;
    if (done.steps % 250 === 0) {
      const rate = done.steps / ((Date.now() - started) / 1000);
      console.log(`  · ${done.steps} steps (${done.skipped} already done) — at ${dayOf(e.ts)}, ${rate.toFixed(1)}/s`);
    }
  };

  const rpc = (label, name, args, already) => once(label, () => db.rpc(name, args), already);
  const MAX_STEPS = Number(process.env.MAX_STEPS || Infinity);

  for (const e of plan.events) {
    if (done.steps - done.skipped >= MAX_STEPS) {
      console.log(`· stopped after ${MAX_STEPS} new steps (at ${dayOf(e.ts)}) — run again to continue`);
      return { plan, stats, partial: true };
    }
    const l = e.loan !== undefined ? plan.loans[e.loan] : null;
    const row = e.loan !== undefined ? L[e.loan] : null;
    switch (e.kind) {
      case 'issue': {
        if (row) {
          done.skipped++;
          break;
        }
        const id = await rpc(`issue ${e.loan}`, 'library_issue_book', { p_school_id: sid, p_copy_id: e.copy, p_member_id: e.member, p_performed_by: desk }, async () => {
          const found = await q('find loan', () => db.from('library_loans').select('id').eq('school_id', sid).eq('copy_id', e.copy).eq('member_id', e.member).eq('status', 'issued').maybeSingle());
          return found?.id ?? null;
        });
        L[e.loan] = { id, status: 'issued', renewal_count: 0 };
        copyStatus.set(e.copy, 'issued');
        if (e.res !== null && RV[e.res]) RV[e.res].status = 'collected';
        break;
      }
      case 'renew': {
        if (row.renewal_count >= e.n) {
          done.skipped++;
          break;
        }
        await rpc(`renew ${e.loan}`, 'library_renew_loan', { p_school_id: sid, p_loan_id: row.id, p_performed_by: desk }, async () => {
          const r = await q('reread', () => db.from('library_loans').select('renewal_count').eq('id', row.id).single());
          return r.renewal_count >= e.n;
        });
        row.renewal_count = e.n;
        break;
      }
      case 'return': {
        if (row.status !== 'issued') {
          done.skipped++;
        } else {
          await rpc(`return ${e.loan}`, 'library_return_book', { p_school_id: sid, p_copy_id: l.copy_id, p_condition: e.cond, p_performed_by: desk }, async () => {
            const r = await q('reread', () => db.from('library_loans').select('status').eq('id', row.id).single());
            return r.status !== 'issued';
          });
          row.status = 'returned';
        }
        // A loan that earned a charge carries its real dates from now on, so
        // the fine the view computes is the one about to be collected.
        if (e.backdate && (!row.returned_at || row.returned_at > ts(AS_OF, '23:59'))) {
          await q(`date loan ${e.loan}`, () =>
            db.from('library_loans').update({ issued_at: l.issueTs, due_date: l.due, returned_at: l.returnTs }).eq('id', row.id),
          );
          row.returned_at = l.returnTs;
        }
        break;
      }
      case 'lost': {
        if (row.status === 'lost') {
          done.skipped++;
          break;
        }
        await rpc(`lost ${e.loan}`, 'library_report_lost', { p_school_id: sid, p_loan_id: row.id, p_amount: e.amount, p_notes: 'Borrower reported the book lost; replacement cost charged.', p_performed_by: desk }, async () => {
          const r = await q('reread', () => db.from('library_loans').select('status').eq('id', row.id).single());
          return r.status === 'lost';
        });
        row.status = 'lost';
        break;
      }
      case 'damaged': {
        if (damagedDone.has(row.id)) {
          done.skipped++;
          break;
        }
        await rpc(`damaged ${e.loan}`, 'library_report_damaged', { p_school_id: sid, p_copy_id: l.copy_id, p_loan_id: row.id, p_amount: e.amount, p_notes: 'Returned with water damage and torn pages.', p_performed_by: desk }, async () => {
          const r = await q('reread', () => db.from('library_transactions').select('id').eq('loan_id', row.id).eq('transaction_type', 'damaged'));
          return r.length > 0;
        });
        damagedDone.add(row.id);
        break;
      }
      case 'pay': {
        const nth = (plannedPays.get(e.loan) ?? 0) + 1;
        plannedPays.set(e.loan, nth);
        if ((paidCount.get(row.id) ?? 0) >= nth) {
          done.skipped++;
          break;
        }
        const v = await q(`outstanding ${e.loan}`, () => db.from('vw_library_loans').select('fine_outstanding').eq('id', row.id).single());
        if (Math.abs(Number(v.fine_outstanding) - e.amount) > 0.005) {
          throw new Error(`loan ${e.loan}: the view says ${v.fine_outstanding} is outstanding, the plan says ${e.amount} — stopping before collecting the wrong sum`);
        }
        await rpc(`collect ${e.loan}`, 'library_collect_fine', { p_school_id: sid, p_loan_id: row.id, p_amount: e.amount, p_performed_by: desk }, async () => {
          const r = await q('reread', () => db.from('library_transactions').select('id').eq('loan_id', row.id).eq('transaction_type', 'fine_payment'));
          return r.length >= nth;
        });
        paidCount.set(row.id, nth);
        break;
      }
      case 'waiveRequest': {
        if (waiverByLoan.has(row.id)) {
          done.skipped++;
          break;
        }
        const w = await q(`waiver ${e.loan}`, () =>
          db.from('library_fine_waivers')
            .insert({ school_id: sid, loan_id: row.id, member_id: l.member_id, amount: e.amount, reason: e.reason, status: 'pending', requested_by: desk, requested_at: l.waiver.reqTs, created_at: l.waiver.reqTs })
            .select('id, loan_id, status')
            .single(),
        );
        waiverByLoan.set(row.id, w);
        break;
      }
      case 'waiveDecide': {
        const w = waiverByLoan.get(row.id);
        if (w.status !== 'approved') {
          await q(`decide waiver ${e.loan}`, () =>
            db.from('library_fine_waivers').update({ status: 'approved', decided_by: principal, decision_remark: e.remark }).eq('id', w.id).eq('status', 'pending'),
          );
          w.status = 'approved';
        } else done.skipped++;
        await q(`date waiver ${e.loan}`, () => db.from('library_fine_waivers').update({ decided_at: l.waiver.decTs }).eq('id', w.id));
        break;
      }
      case 'reserve': {
        if (RV[e.res]) {
          done.skipped++;
          break;
        }
        const id = await rpc(`reserve ${e.res}`, 'library_create_reservation', { p_school_id: sid, p_book_id: e.book, p_member_id: e.member, p_performed_by: desk }, async () => {
          const r = await q('find reservation', () => db.from('library_reservations').select('id').eq('book_id', e.book).eq('member_id', e.member).in('status', ['active', 'available']).maybeSingle());
          return r?.id ?? null;
        });
        RV[e.res] = { id, status: 'active' };
        break;
      }
      case 'cancelRes': {
        const r = RV[e.res];
        if (r.status === 'cancelled') {
          done.skipped++;
          break;
        }
        await q(`cancel reservation ${e.res}`, () => db.from('library_reservations').update({ status: 'cancelled' }).eq('id', r.id).in('status', ['active', 'available']));
        r.status = 'cancelled';
        break;
      }
      case 'expireRes': {
        const r = RV[e.res];
        if (r.status === 'expired') {
          done.skipped++;
          break;
        }
        // No sweep in the app lapses a hold; the librarian re-shelves the copy.
        await q(`expire reservation ${e.res}`, () => db.from('library_reservations').update({ status: 'expired' }).eq('id', r.id).eq('status', 'available'));
        const held = plan.reservations[e.res].copy_id;
        await q(`reshelve ${held}`, () => db.from('library_book_copies').update({ status: 'available' }).eq('id', held).eq('status', 'reserved'));
        r.status = 'expired';
        break;
      }
      case 'resolve': {
        if (copyStatus.get(e.copy) === 'withdrawn') {
          done.skipped++;
          break;
        }
        await rpc(`resolve ${e.copy}`, 'library_resolve_lost_damaged_copy', { p_school_id: sid, p_copy_id: e.copy, p_action: e.action, p_notes: e.note, p_performed_by: desk }, async () => {
          const r = await q('reread', () => db.from('library_book_copies').select('status').eq('id', e.copy).single());
          return r.status === 'withdrawn';
        });
        copyStatus.set(e.copy, 'withdrawn');
        break;
      }
      case 'memberStatus': {
        if (memberStatus.get(e.member) === 'inactive') {
          done.skipped++;
          break;
        }
        await q('close card', () => db.from('library_members').update({ status: 'inactive' }).eq('id', e.member));
        memberStatus.set(e.member, 'inactive');
        break;
      }
      case 'svStart':
      case 'svScan':
      case 'svComplete':
      case 'svDecide':
        await stockVerificationStep(ctx, M, plan, e, desk, principal);
        break;
      case 'acqRequest':
      case 'acqDecide':
      case 'acqOrder':
      case 'acqReceive':
        await acquisitionStep(ctx, M, cat, e, refs, desk, principal);
        break;
      default:
        throw new Error(`unknown step ${e.kind}`);
    }
    tick(e);
  }
  console.log(`✓ ran ${done.steps} steps (${done.skipped} were already done) in ${Math.round((Date.now() - started) / 1000)}s`);
  await libraryBackdate(ctx, M, plan, L, RV, desk);
  return { plan, stats };
}

/* ---- the October stock check on Junior Library rack J3 ------------------- */

const svNotes = 'Dasara vacation stock check — Junior Library, Rack J3 (story books L–Z).';

async function stockVerificationStep(ctx, M, plan, e, desk, principal) {
  const sid = ctx.schoolId;
  const rackJ3 = M.rackId('J', SV.rack);
  const rackJ2 = M.rackId('J', SV.otherRack);
  let session = await q('sv session', () =>
    db.from('library_stock_verification_sessions').select('*').eq('school_id', sid).eq('notes', svNotes).maybeSingle(),
  );
  if (e.kind === 'svStart') {
    if (!session) {
      const id = await once('sv start', () => db.rpc('library_start_stock_verification_session', {
        p_school_id: sid, p_library_id: M.libraryId.J, p_location_id: rackJ3, p_notes: svNotes, p_performed_by: desk,
      }), async () => (await q('sv reread', () => db.from('library_stock_verification_sessions').select('id').eq('notes', svNotes).eq('school_id', sid).maybeSingle()))?.id);
      session = { id, status: 'open' };
    }
    await q('sv date', () => db.from('library_stock_verification_sessions').update({ started_at: e.ts, created_at: e.ts }).eq('id', session.id));
    return;
  }
  if (e.kind === 'svScan') {
    if (session.status !== 'open') return;
    const shelf = await selectAll('rack copies', () =>
      db.from('library_book_copies').select('id, barcode, status, location_id').eq('school_id', sid).eq('library_id', M.libraryId.J)
        .in('location_id', [rackJ3, rackJ2]).in('status', ['available', 'reserved', 'repair', 'missing']).order('barcode'),
    );
    const onJ3 = shelf.filter((c) => c.location_id === rackJ3 && !plan.missingIds.has(c.id));
    const stray = shelf.find((c) => c.location_id === rackJ2 && !plan.missingIds.has(c.id));
    const codes = onJ3.map((c) => c.barcode);
    if (stray) codes.splice(Math.floor(codes.length / 2), 0, stray.barcode); // shelved on the wrong rack
    codes.splice(Math.floor(codes.length / 3), 0, 'BC-0O0118'); // a smudged label, mis-keyed
    const scanned = await q('sv scans', () => db.from('library_stock_verification_scans').select('scanned_code').eq('session_id', session.id));
    const seen = new Set(scanned.map((s) => s.scanned_code));
    for (const code of codes) {
      if (seen.has(code)) continue;
      await once(`scan ${code}`, () => db.rpc('library_scan_stock_verification', { p_session_id: session.id, p_school_id: sid, p_code: code, p_performed_by: desk }), async () => {
        const r = await q('rescan', () => db.from('library_stock_verification_scans').select('id').eq('session_id', session.id).eq('scanned_code', code));
        return r.length > 0;
      });
    }
    const all = await q('sv scans', () => db.from('library_stock_verification_scans').select('id, scanned_code').eq('session_id', session.id).order('scanned_at'));
    const order = new Map(codes.map((c, i) => [c, i]));
    const rows = all.map((s) => ({ id: s.id, scanned_at: ts(SV.startDay, hms(toSecs('10:06') + (order.get(s.scanned_code) ?? 0) * 47)) }));
    for (const r of rows) await q('date scan', () => db.from('library_stock_verification_scans').update({ scanned_at: r.scanned_at }).eq('id', r.id));
    return;
  }
  if (e.kind === 'svComplete') {
    if (session.status === 'open') {
      await once('sv complete', () => db.rpc('library_complete_stock_verification_scan', { p_session_id: session.id, p_school_id: sid, p_performed_by: desk }), async () =>
        (await q('sv reread', () => db.from('library_stock_verification_sessions').select('status').eq('id', session.id).single())).status !== 'open');
    }
    await q('sv date', () => db.from('library_stock_verification_sessions').update({ completed_at: e.ts }).eq('id', session.id));
    await q('sv discrepancies date', () => db.from('library_stock_verification_discrepancies').update({ created_at: e.ts }).eq('session_id', session.id));
    return;
  }
  if (e.kind === 'svDecide') {
    if (session.status === 'pending_approval') {
      await once('sv decide', () => db.rpc('library_decide_stock_verification', {
        p_session_id: session.id, p_school_id: sid, p_decision: 'approved', p_performed_by: principal,
        p_remark: 'Approved. Two Junior Library copies marked missing; class teachers asked to check classroom shelves.',
      }), async () => (await q('sv reread', () => db.from('library_stock_verification_sessions').select('status').eq('id', session.id).single())).status !== 'pending_approval');
    }
    await q('sv date', () => db.from('library_stock_verification_sessions').update({ decided_at: e.ts }).eq('id', session.id));
  }
}

/* ---- the library's purchase request → order → goods receipt ------------- */

const ACQ_NOTE = 'New titles requested by the reading club, and extra copies of titles with waiting lists.';

async function acquisitionStep(ctx, M, cat, e, refs, desk, principal) {
  const sid = ctx.schoolId;
  const bookId = (title) => cat.meta.find((b) => b.title === title).id;
  const request = await q('lib request', () => db.from('library_purchase_requests').select('*').eq('school_id', sid).eq('notes', ACQ_NOTE).maybeSingle());
  if (e.kind === 'acqRequest') {
    let id = request?.id;
    if (!id) {
      id = await once('lib request', () => db.rpc('library_create_purchase_request', {
        p_school_id: sid, p_library_id: M.libraryId.M, p_requested_by: desk, p_notes: ACQ_NOTE,
        p_items: ACQ.lines.map(([title, qty]) => ({ book_id: bookId(title), quantity: qty })),
      }), async () => (await q('reread', () => db.from('library_purchase_requests').select('id').eq('school_id', sid).eq('notes', ACQ_NOTE).maybeSingle()))?.id);
    }
    await q('date request', () => db.from('library_purchase_requests').update({ created_at: e.ts }).eq('id', id));
    await q('date request items', () => db.from('library_purchase_request_items').update({ created_at: e.ts }).eq('request_id', id));
    return;
  }
  if (e.kind === 'acqDecide') {
    if (request.status === 'pending') {
      await q('approve lib request', () => db.from('library_purchase_requests').update({
        status: 'approved', decided_by: principal, decided_at: e.ts, decision_remark: 'Approved from the 2026-27 library fund.',
      }).eq('id', request.id));
    }
    return;
  }
  const order = await q('lib order', () => db.from('library_purchase_orders').select('*').eq('school_id', sid).eq('request_id', request.id).maybeSingle());
  if (e.kind === 'acqOrder') {
    let id = order?.id;
    if (!id) {
      id = await once('lib order', () => db.rpc('library_create_purchase_order', {
        p_school_id: sid, p_library_id: M.libraryId.M, p_supplier_id: refs.supplier('BOOKS'), p_request_id: request.id,
        p_expected_delivery_date: ACQ.expected, p_notes: 'Prices net of the 10% school discount. Deliver to the Main Library, Senior Block.',
        p_created_by: ctx.logins.principal,
        p_items: ACQ.lines.map(([title, qty, price]) => ({ book_id: bookId(title), quantity: qty, unit_price: price })),
      }), async () => (await q('reread', () => db.from('library_purchase_orders').select('id').eq('request_id', request.id).maybeSingle()))?.id);
    }
    await q('date order', () => db.from('library_purchase_orders').update({ created_at: e.ts }).eq('id', id));
    await q('date order items', () => db.from('library_purchase_order_items').update({ created_at: e.ts }).eq('purchase_order_id', id));
    return;
  }
  if (e.kind === 'acqReceive') {
    let grn = await q('lib grn', () => db.from('library_purchase_grns').select('*').eq('purchase_order_id', order.id).maybeSingle());
    if (!grn) {
      const items = await q('po items', () => db.from('library_purchase_order_items').select('id, book_id, ordered_quantity, unit_price').eq('purchase_order_id', order.id));
      const id = await once('lib grn', () => db.rpc('library_receive_grn', {
        p_school_id: sid, p_po_id: order.id, p_supplier_challan_number: 'DC/2026-27/1184',
        p_notes: "One copy of Harry Potter and the Philosopher's Stone arrived with a crushed spine — rejected, replacement awaited.",
        p_performed_by: desk,
        p_items: items.map((it) => {
          const line = ACQ.lines.find(([title]) => bookId(title) === it.book_id);
          const accepted = line[3];
          return { purchase_order_item_id: it.id, received_quantity: it.ordered_quantity, accepted_quantity: accepted, rejected_quantity: it.ordered_quantity - accepted, unit_price: it.unit_price };
        }),
      }), async () => (await q('reread', () => db.from('library_purchase_grns').select('id').eq('purchase_order_id', order.id).maybeSingle()))?.id);
      grn = { id };
    }
    await q('date grn', () => db.from('library_purchase_grns').update({ created_at: e.ts }).eq('id', grn.id));
    await q('date grn items', () => db.from('library_purchase_grn_items').update({ created_at: e.ts }).eq('grn_id', grn.id));
    // The copies the receipt created: dated, priced and shelved.
    const fresh = await q('new copies', () => db.from('library_book_copies').select('id, book_id').eq('school_id', sid).eq('library_id', M.libraryId.M).like('accession_number', 'LIB-2026-27-%'));
    const replacements = new Set((await q('replacements', () => db.from('library_book_copies').select('replaced_by_copy_id').eq('school_id', sid).not('replaced_by_copy_id', 'is', null))).map((r) => r.replaced_by_copy_id));
    for (const c of fresh) {
      if (replacements.has(c.id)) continue;
      const b = cat.meta.find((x) => x.id === c.book_id);
      if (!b || !ACQ.lines.some(([title]) => title === b.title)) continue;
      await q('shelve new copy', () => db.from('library_book_copies').update({
        acquisition_date: ACQ.receive, created_at: e.ts, location_id: M.rackId('M', rackFor(b)), condition: 'new',
        remarks: 'Received on GRN against the October 2026 order.',
      }).eq('id', c.id));
    }
  }
}

/* ---- every row the RPCs stamped with today, moved to its planned moment --- */

async function libraryBackdate(ctx, M, plan, L, RV, desk) {
  banner('library — dating the history');
  const sid = ctx.schoolId;
  const loanRows = await selectAll('loans full', () => db.from('library_loans').select('*').eq('school_id', sid).order('created_at').order('id'));
  const byId = new Map(loanRows.map((r) => [r.id, r]));
  const loanOut = [];
  for (const l of plan.loans) {
    const r = byId.get(L[l.k]?.id);
    if (!r) continue;
    loanOut.push({
      ...r,
      issued_at: l.issueTs,
      created_at: l.issueTs,
      due_date: l.due,
      returned_at: l.state === 'returned' ? l.returnTs : null,
      issued_by: r.issued_by ?? desk,
      returned_by: l.state === 'returned' ? r.returned_by ?? desk : r.returned_by,
    });
  }
  await upsertRows('library_loans', loanOut);
  console.log(`✓ ${loanOut.length} loans dated`);

  const txns = await selectAll('txns full', () => db.from('library_transactions').select('*').eq('school_id', sid).order('transaction_no'));
  const loanK = new Map(plan.loans.map((l) => [L[l.k]?.id, l]).filter(([id]) => id));
  const resByDbId = new Map(plan.reservations.map((r) => [RV[r.r]?.id, r]).filter(([id]) => id));
  const seen = new Map();
  const nth = (key) => {
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return n;
  };
  const resolveByCopy = new Map(plan.loans.filter((l) => l.resolveTs).map((l) => [l.copy_id, l.resolveTs]));
  const sv = await q('sv', () => db.from('library_stock_verification_sessions').select('session_number, decided_at').eq('school_id', sid).eq('notes', svNotes).maybeSingle());
  const grn = await q('grn', () => db.from('library_purchase_grns').select('grn_no, created_at').eq('school_id', sid).maybeSingle());
  const out = [];
  let unplaced = 0;
  for (const t of txns) {
    let when = null;
    const l = t.loan_id ? loanK.get(t.loan_id) : null;
    if (l) {
      if (t.transaction_type === 'issue') when = l.issueTs;
      else if (t.transaction_type === 'return') when = l.returnTs;
      else if (t.transaction_type === 'renewal') when = l.renewals[nth(`r${t.loan_id}`)]?.ts;
      else if (t.transaction_type === 'fine_payment') when = l.payments[nth(`p${t.loan_id}`)]?.ts;
      else if (t.transaction_type === 'lost') when = l.lostTs;
      else if (t.transaction_type === 'damaged') when = l.damagedTs;
    } else if (t.transaction_type === 'reservation' && t.reservation_id) when = resByDbId.get(t.reservation_id)?.ts;
    else if (t.transaction_type === 'acquisition' && grn && t.notes?.includes(grn.grn_no)) when = new Date(new Date(ts(ACQ.receive, '12:05')).getTime() + nth('acq') * 20e3).toISOString();
    else if (sv && t.notes?.includes(sv.session_number)) when = new Date(new Date(ts(SV.decideDay, '08:20')).getTime() + nth('sv') * 5e3).toISOString();
    else if (t.transaction_type === 'stock_adjustment' && resolveByCopy.has(t.copy_id)) when = resolveByCopy.get(t.copy_id);
    if (!when) {
      unplaced++;
      continue;
    }
    if (t.occurred_at !== when || (!t.performed_by && desk)) out.push({ ...t, occurred_at: when, performed_by: t.performed_by ?? desk });
  }
  await upsertRows('library_transactions', out);
  console.log(`✓ ${out.length} ledger rows dated${unplaced ? ` (${unplaced} left as they were)` : ''}`);

  const resRows = await selectAll('reservations full', () => db.from('library_reservations').select('*').eq('school_id', sid).order('created_at').order('id'));
  const resOut = [];
  for (const r of resRows) {
    const p = resByDbId.get(r.id);
    if (!p) continue;
    const avail = p.availTs ?? null;
    resOut.push({
      ...r,
      reservation_date: p.ts,
      created_at: p.ts,
      available_date: avail ?? r.available_date,
      expiry_date: avail ? new Date(new Date(avail).getTime() + 2 * 86400e3).toISOString() : r.expiry_date,
    });
  }
  await upsertRows('library_reservations', resOut);

  // Replacement copies bought for lost books.
  const replaced = await q('replaced', () => db.from('library_book_copies').select('id, replaced_by_copy_id, purchase_price').eq('school_id', sid).not('replaced_by_copy_id', 'is', null));
  for (const c of replaced) {
    const when = resolveByCopy.get(c.id);
    if (!when) continue;
    await q('date replacement', () => db.from('library_book_copies').update({
      created_at: when, acquisition_date: dayOf(when), purchase_price: c.purchase_price, current_value: c.purchase_price,
      remarks: 'Replacement for a copy reported lost.',
    }).eq('id', c.replaced_by_copy_id));
  }
  console.log(`✓ ${resOut.length} reservations dated, ${replaced.length} replacement copies dated`);
}

/* ---- e-resources ------------------------------------------------------- */

const DIGITAL = [
  ['NCERT e-Textbooks (ePathshala)', 'ebook', 'https://epathshala.nic.in', 'All NCERT textbooks, Classes 1–12, in English, Hindi and Urdu.', 'all', null],
  ['DIKSHA — Karnataka State Board & CBSE content', 'external_link', 'https://diksha.gov.in', 'Energised textbooks — scan the QR code in your textbook.', 'all', null],
  ['National Digital Library of India', 'reference', 'https://ndl.iitkgp.ac.in', 'Free access for students and teachers after registration with school email.', 'all', null],
  ['StoryWeaver — free picture books', 'ebook', 'https://storyweaver.org.in', 'Thousands of picture books in English, Kannada and Hindi from Pratham Books.', 'class', [3, 4, 5]],
  ['PhET Interactive Simulations', 'external_link', 'https://phet.colorado.edu', 'Physics and chemistry simulations used in the Science lab.', 'class', [8, 9, 10]],
  ['Khan Academy — Class 9 & 10 Mathematics', 'video', 'https://www.khanacademy.org', 'NCERT-aligned video lessons and practice.', 'class', [9, 10]],
  ['Vigyan Prasar — science videos', 'video', 'https://vigyanprasar.gov.in', 'Science documentaries in Hindi and English.', 'class', [6, 7, 8]],
  ['Kannada Sahitya Parishat — e-books', 'ebook', 'https://kasapa.in', 'Classic Kannada literature, free to read online.', 'all', null],
  ['CBSE Sample Papers 2026-27', 'study_material', 'https://cbseacademic.nic.in', 'Board sample papers and marking schemes for Class 10.', 'class', [10]],
  ['Teacher Resource: NISHTHA training modules', 'reference', 'https://itpd.ncert.gov.in', 'NCERT in-service teacher training courses.', 'all', null],
];

async function libraryDigital(ctx) {
  const sid = ctx.schoolId;
  const existing = await q('digital', () => db.from('library_digital_resources').select('title').eq('school_id', sid));
  const have = new Set(existing.map((r) => r.title));
  const classesByGrade = (grades) => ctx.current.classes.filter((c) => grades.includes(gradeNo(c.name))).map((c) => c.id);
  const rows = DIGITAL.filter(([title]) => !have.has(title)).map(([title, type, url, description, scope, grades], i) => ({
    school_id: sid,
    title,
    description,
    resource_type: type,
    external_url: url,
    access_scope: scope,
    class_ids: scope === 'class' ? classesByGrade(grades) : [],
    audience: title.startsWith('Teacher') ? 'staff' : 'all',
    published: true,
    created_by: ctx.logins.principal,
    created_at: ts(i < 6 ? '2025-06-16' : '2026-06-22', '14:00'),
  }));
  if (rows.length && !DRY) await insertMany('library_digital_resources', rows, { select: null });
  console.log(`✓ ${DIGITAL.length} digital resources (${rows.length} new)`);
}

/* ========================================================================== */
/*                       INVENTORY, STORES & PROCUREMENT                       */
/* ========================================================================== */

const INV_GO_LIVE = '2025-04-01';

// [code, name, type, location, in-charge designation]
const STORES = [
  ['MAIN', 'Main Store', 'central', 'Admin Block, Ground Floor', 'Office Manager'],
  ['UNIF', 'Uniform & Books Store', 'departmental', 'Reception Wing, near the Main Gate', 'Accounts Assistant'],
  ['LAB', 'Lab Store', 'departmental', 'Science Block, First Floor', 'Lab Assistant'],
  ['SPRT', 'Sports Room', 'departmental', 'Pavilion, beside the playground', 'Sports Coach'],
];

// [code, name, type, description, store, sub-categories [code, name, reorder level, reorder qty]]
const INV_CATEGORIES = [
  ['STA', 'Stationery & Office Supplies', 'consumable', 'Paper, chalk, markers, files, registers and exam stationery', 'MAIN',
    [['STA-PAP', 'Paper & Registers', 20, 50], ['STA-WRT', 'Board & Writing', 10, 30], ['STA-OFF', 'Files & Office Sundries', 4, 10], ['STA-EXM', 'Examination Stationery', 500, 2000]]],
  ['PRN', 'Printing & Computer Consumables', 'consumable', 'Toner and ink for office printers', 'MAIN', [['PRN-INK', 'Toner & Ink', 2, 4]]],
  ['CLN', 'Housekeeping & Cleaning', 'consumable', 'Cleaning agents, washroom supplies, brooms and mops', 'MAIN',
    [['CLN-FLR', 'Floor & Surface Care', 4, 10], ['CLN-WSH', 'Washroom Supplies', 10, 24], ['CLN-GEN', 'Brooms, Mops & Sundries', 4, 10]]],
  ['ELE', 'Electrical & Maintenance', 'consumable', 'Lamps, batteries and small fittings', 'MAIN', [['ELE-LGT', 'Lighting', 6, 12], ['ELE-FIT', 'Fittings & Batteries', 4, 10]]],
  ['MED', 'First Aid & Medical', 'perishable', 'Medical room consumables — check expiry', 'MAIN', [['MED-FAD', 'First Aid', 2, 6]]],
  ['UNI', 'Uniforms', 'non_consumable', 'School uniform sold to families at the counter', 'UNIF',
    [['UNI-TOP', 'Shirts & Tops', 40, 150], ['UNI-BTM', 'Trousers, Skirts & Pinafores', 30, 120], ['UNI-ACC', 'Ties, Belts, Socks & ID Cards', 30, 100], ['UNI-SPW', 'Sportswear & Shoes', 20, 60], ['UNI-WNT', 'Winterwear', 10, 40]]],
  ['BKS', 'Textbooks & Notebooks', 'consumable', 'Prescribed textbook sets, notebooks and the school diary', 'UNIF',
    [['BKS-TXT', 'Textbook Sets', 3, 30], ['BKS-NBK', 'Notebooks', 200, 1000], ['BKS-DIA', 'School Diaries', 10, 50]]],
  ['LAB', 'Laboratory Chemicals & Consumables', 'consumable', 'Reagents, stains, papers and slides', 'LAB', [['LAB-CHM', 'Chemicals & Reagents', 2, 6], ['LAB-CON', 'Slides, Papers & Stains', 2, 6]]],
  ['LAG', 'Lab Glassware & Apparatus', 'non_consumable', 'Glassware and small apparatus for practicals', 'LAB', [['LAG-GLS', 'Glassware', 6, 24], ['LAG-APP', 'Apparatus', 2, 6]]],
  ['SPT', 'Sports Equipment', 'non_consumable', 'Balls, bats, racquets and indoor games', 'SPRT',
    [['SPT-BAL', 'Balls & Shuttles', 4, 12], ['SPT-GEA', 'Bats, Racquets & Field Gear', 2, 6], ['SPT-IND', 'Indoor Games', 1, 3]]],
];

const SZ_STD = ['22', '24', '26', '28', '30', '32', '34', '36', '38', '40'];
const SZ_SKT = ['22', '24', '26', '28', '30', '32', '34', '36'];
const SZ_PIN = ['18', '20', '22', '24', '26'];
const SZ_TS = ['24', '26', '28', '30', '32', '34', '36', '38', '40'];
const SZ_SHOE = ['10C', '11C', '12C', '13C', '1', '2', '3', '4', '5', '6', '7', '8'];
const SZ_SML = ['S', 'M', 'L'];

// [code, name, sub-category, uom, HSN, GST %, purchase rate, selling price, store, min stock, max stock, supplier, pack, extra]
const I = (code, name, sub, uom, hsn, gst, rate, sell, store, min, max, supplier, pack, extra = {}) => ({
  code, name, sub, uom, hsn, gst, rate, sell, store, min, max, supplier, pack, ...extra,
});
const INV_ITEMS = [
  I('STA-A4', 'A4 Copier Paper, 75 GSM (500 sheets)', 'STA-PAP', 'Ream', '4802', 12, 295, null, 'MAIN', 20, 120, 'STAT', 10),
  I('STA-REG', 'Attendance Register, 200 pages', 'STA-PAP', 'Nos', '4820', 12, 140, null, 'MAIN', 4, 40, 'STAT', 5),
  I('STA-ANS', 'Answer Booklet, 16 pages', 'STA-EXM', 'Nos', '4820', 12, 5.5, null, 'MAIN', 300, 6000, 'STAT', 500),
  I('STA-CHW', 'Dustless Chalk — White (Box of 100)', 'STA-WRT', 'Box', '2509', 5, 45, null, 'MAIN', 20, 200, 'STAT', 10),
  I('STA-CHC', 'Dustless Chalk — Coloured (Box of 100)', 'STA-WRT', 'Box', '2509', 5, 70, null, 'MAIN', 5, 60, 'STAT', 5),
  I('STA-WBM', 'Whiteboard Marker — Assorted (Pack of 10)', 'STA-WRT', 'Pack', '9608', 18, 210, null, 'MAIN', 4, 30, 'STAT', 2),
  I('STA-DST', 'Board Duster', 'STA-WRT', 'Pcs', '9603', 18, 45, null, 'MAIN', 6, 40, 'STAT', 5),
  I('STA-FIL', 'Box File — Foolscap', 'STA-OFF', 'Pcs', '4820', 18, 95, null, 'MAIN', 8, 60, 'STAT', 5),
  I('STA-ENV', 'Envelopes — Brown, 10 x 12 (Pack of 50)', 'STA-OFF', 'Pack', '4817', 18, 180, null, 'MAIN', 2, 15, 'STAT', 2),
  I('STA-STP', 'Stapler Pins No. 10 (Box of 20 packets)', 'STA-OFF', 'Box', '8305', 18, 120, null, 'MAIN', 2, 12, 'STAT', 2),
  I('STA-TAP', 'Cello Tape, 1 inch (Pack of 6)', 'STA-OFF', 'Pack', '3919', 18, 90, null, 'MAIN', 2, 15, 'STAT', 2),
  I('STA-GLU', 'Glue Stick, 15 g (Pack of 10)', 'STA-OFF', 'Pack', '3506', 18, 220, null, 'MAIN', 2, 12, 'STAT', 2),
  I('PRN-TNR', 'Toner Cartridge — HP 88A compatible', 'PRN-INK', 'Pcs', '8443', 18, 1450, null, 'MAIN', 2, 8, 'STAT', 1),
  I('PRN-INK', 'Ink Bottle — Epson 003, Black', 'PRN-INK', 'Pcs', '3215', 18, 330, null, 'MAIN', 2, 10, 'STAT', 2),
  I('CLN-PHN', 'Phenyl — Black (5 Ltr can)', 'CLN-FLR', 'Can', '3808', 18, 220, null, 'MAIN', 6, 40, 'CLEAN', 2),
  I('CLN-FLR', 'Floor Cleaner — Lavender (5 Ltr)', 'CLN-FLR', 'Can', '3402', 18, 520, null, 'MAIN', 3, 20, 'CLEAN', 2),
  I('CLN-TLT', 'Toilet Cleaner (1 Ltr)', 'CLN-WSH', 'Bottle', '3402', 18, 165, null, 'MAIN', 12, 80, 'CLEAN', 6),
  I('CLN-HWS', 'Hand Wash Liquid (5 Ltr refill)', 'CLN-WSH', 'Can', '3401', 18, 480, null, 'MAIN', 3, 20, 'CLEAN', 2),
  I('CLN-GBG', 'Garbage Bags — Large (Roll of 30)', 'CLN-WSH', 'Roll', '3923', 18, 110, null, 'MAIN', 10, 60, 'CLEAN', 5),
  I('CLN-BRM', 'Soft Broom (Phool Jhadu)', 'CLN-GEN', 'Pcs', '9603', 0, 85, null, 'MAIN', 6, 40, 'CLEAN', 5),
  I('CLN-MOP', 'Floor Mop with Refill', 'CLN-GEN', 'Pcs', '9603', 18, 260, null, 'MAIN', 2, 12, 'CLEAN', 2),
  I('CLN-NAP', 'Naphthalene Balls (500 g)', 'CLN-GEN', 'Pack', '2902', 18, 120, null, 'MAIN', 2, 15, 'CLEAN', 2),
  I('ELE-TUB', 'LED Tube Light, 20 W', 'ELE-LGT', 'Pcs', '9405', 12, 210, null, 'MAIN', 6, 40, 'ELEC', 5),
  I('ELE-BLB', 'LED Bulb, 9 W', 'ELE-LGT', 'Pcs', '8539', 12, 85, null, 'MAIN', 6, 50, 'ELEC', 10),
  I('ELE-BAT', 'AA Batteries (Pack of 4)', 'ELE-FIT', 'Pack', '8506', 18, 75, null, 'MAIN', 4, 30, 'ELEC', 5),
  I('ELE-EXT', 'Extension Board — 4 socket, 5 m', 'ELE-FIT', 'Pcs', '8536', 18, 380, null, 'MAIN', 1, 6, 'ELEC', 1),
  I('MED-BND', 'Adhesive Bandages (Box of 100)', 'MED-FAD', 'Box', '3005', 12, 140, null, 'MAIN', 2, 12, 'MEDI', 2),
  I('MED-ANT', 'Antiseptic Liquid (500 ml)', 'MED-FAD', 'Bottle', '3808', 18, 190, null, 'MAIN', 2, 12, 'MEDI', 2, { shelf: 730 }),
  I('MED-CTN', 'Absorbent Cotton Roll (400 g)', 'MED-FAD', 'Roll', '3005', 12, 160, null, 'MAIN', 2, 12, 'MEDI', 2),
  I('MED-ORS', 'ORS Sachets (Pack of 25)', 'MED-FAD', 'Pack', '3004', 12, 420, null, 'MAIN', 1, 8, 'MEDI', 1, { shelf: 540 }),
  I('MED-CRP', 'Crepe Bandage, 10 cm', 'MED-FAD', 'Pcs', '3005', 12, 85, null, 'MAIN', 4, 20, 'MEDI', 4),

  I('UNI-SHT', 'School Shirt — White, Half Sleeve', 'UNI-TOP', 'Pcs', '6205', 5, 290, 380, 'UNIF', 60, 500, 'UNIF', 10, { sizes: SZ_STD, step: 20 }),
  I('UNI-TRS', 'School Trousers — Grey', 'UNI-BTM', 'Pcs', '6203', 5, 390, 520, 'UNIF', 40, 300, 'UNIF', 10, { sizes: SZ_STD, step: 25 }),
  I('UNI-SKT', 'School Skirt — Grey, Box Pleat', 'UNI-BTM', 'Pcs', '6204', 5, 360, 480, 'UNIF', 30, 250, 'UNIF', 10, { sizes: SZ_SKT, step: 20 }),
  I('UNI-PIN', 'Pinafore — Grey Check (Pre-Primary to Grade 2)', 'UNI-BTM', 'Pcs', '6204', 5, 340, 450, 'UNIF', 10, 100, 'UNIF', 10, { sizes: SZ_PIN, step: 15 }),
  I('UNI-HRB', 'House T-Shirt — Ruby', 'UNI-TOP', 'Pcs', '6109', 5, 210, 280, 'UNIF', 15, 120, 'UNIF', 10, { sizes: SZ_TS, step: 10 }),
  I('UNI-HEM', 'House T-Shirt — Emerald', 'UNI-TOP', 'Pcs', '6109', 5, 210, 280, 'UNIF', 15, 120, 'UNIF', 10, { sizes: SZ_TS, step: 10 }),
  I('UNI-HSA', 'House T-Shirt — Sapphire', 'UNI-TOP', 'Pcs', '6109', 5, 210, 280, 'UNIF', 15, 120, 'UNIF', 10, { sizes: SZ_TS, step: 10 }),
  I('UNI-HTO', 'House T-Shirt — Topaz', 'UNI-TOP', 'Pcs', '6109', 5, 210, 280, 'UNIF', 15, 120, 'UNIF', 10, { sizes: SZ_TS, step: 10 }),
  I('UNI-TIE', 'School Tie', 'UNI-ACC', 'Pcs', '6215', 5, 80, 120, 'UNIF', 20, 150, 'UNIF', 10, { attr: ['Type', ['Elastic (up to Grade 4)', 'Knot (Grade 5 onwards)']] }),
  I('UNI-BLT', 'School Belt with Logo Buckle', 'UNI-ACC', 'Pcs', '4203', 12, 110, 150, 'UNIF', 20, 150, 'UNIF', 10, { sizes: SZ_SML, step: 0 }),
  I('UNI-SOK', 'Socks — Grey (Pair)', 'UNI-ACC', 'Pair', '6115', 5, 55, 80, 'UNIF', 50, 400, 'UNIF', 20, { sizes: SZ_SML, step: 0 }),
  I('UNI-IDC', 'Student ID Card with Lanyard', 'UNI-ACC', 'Pcs', '3926', 18, 60, 100, 'UNIF', 20, 450, 'UNIF', 50),
  I('UNI-SHO', 'PT Shoes — White Canvas', 'UNI-SPW', 'Pair', '6404', 12, 360, 450, 'UNIF', 20, 150, 'UNIF', 10, { sizes: SZ_SHOE, step: 0 }),
  I('UNI-SWT', 'Sweater — Navy, V-Neck', 'UNI-WNT', 'Pcs', '6110', 12, 480, 650, 'UNIF', 10, 150, 'UNIF', 10, { sizes: SZ_STD, step: 25 }),
  I('UNI-TRK', 'Track Suit — Navy (Jacket + Pant)', 'UNI-SPW', 'Set', '6112', 12, 720, 950, 'UNIF', 10, 100, 'UNIF', 5, { sizes: SZ_TS, step: 30 }),

  I('TXS-NUR', 'Activity Book Set — Nursery', 'BKS-TXT', 'Set', '4901', 0, 980, 1250, 'UNIF', 2, 40, 'BOOKS', 1, { grade: 'Nursery' }),
  I('TXS-LKG', 'Activity Book Set — LKG', 'BKS-TXT', 'Set', '4901', 0, 1150, 1450, 'UNIF', 2, 40, 'BOOKS', 1, { grade: 'LKG' }),
  I('TXS-UKG', 'Activity Book Set — UKG', 'BKS-TXT', 'Set', '4901', 0, 1250, 1550, 'UNIF', 2, 40, 'BOOKS', 1, { grade: 'UKG' }),
  ...[[1, 1450, 1750], [2, 1500, 1800], [3, 1700, 2050], [4, 1750, 2100], [5, 1800, 2200], [6, 2100, 2550], [7, 2200, 2650], [8, 2300, 2800], [9, 2700, 3250], [10, 2850, 3400]].map(([g, rate, sell]) =>
    I(`TXS-G${pad(g, 2)}`, `Textbook Set — Grade ${g} (NCERT)`, 'BKS-TXT', 'Set', '4901', 0, rate, sell, 'UNIF', 2, 40, 'BOOKS', 1, { grade: `Grade ${g}` })),
  I('NBK-SRL', 'Notebook — Single Ruled, 172 pages', 'BKS-NBK', 'Nos', '4820', 12, 38, 55, 'UNIF', 200, 4000, 'BOOKS', 100),
  I('NBK-4LN', 'Notebook — Four Line, 172 pages', 'BKS-NBK', 'Nos', '4820', 12, 34, 50, 'UNIF', 100, 1500, 'BOOKS', 100),
  I('NBK-SQR', 'Notebook — Square Ruled (Maths), 172 pages', 'BKS-NBK', 'Nos', '4820', 12, 38, 55, 'UNIF', 100, 1500, 'BOOKS', 100),
  I('NBK-DRW', 'Drawing Book — A4, 40 pages', 'BKS-NBK', 'Nos', '4820', 12, 42, 60, 'UNIF', 50, 600, 'BOOKS', 50),
  I('NBK-GRP', 'Graph Book — 64 pages', 'BKS-NBK', 'Nos', '4820', 12, 30, 45, 'UNIF', 30, 400, 'BOOKS', 50),
  I('NBK-LAB', 'Practical Record Book — Science', 'BKS-NBK', 'Nos', '4820', 12, 65, 90, 'UNIF', 20, 200, 'BOOKS', 20),
  I('DIA-2526', 'School Diary 2025-26', 'BKS-DIA', 'Nos', '4820', 12, 85, 120, 'UNIF', 0, 400, 'BOOKS', 10),
  I('DIA-2627', 'School Diary 2026-27', 'BKS-DIA', 'Nos', '4820', 12, 90, 130, 'UNIF', 0, 400, 'BOOKS', 10),

  I('LAB-HCL', 'Hydrochloric Acid, AR (500 ml)', 'LAB-CHM', 'Bottle', '2806', 18, 210, null, 'LAB', 2, 12, 'LABS', 2),
  I('LAB-H2S', 'Sulphuric Acid, AR (500 ml)', 'LAB-CHM', 'Bottle', '2807', 18, 240, null, 'LAB', 2, 12, 'LABS', 2),
  I('LAB-NAO', 'Sodium Hydroxide Pellets (500 g)', 'LAB-CHM', 'Bottle', '2815', 18, 260, null, 'LAB', 2, 10, 'LABS', 2),
  I('LAB-CUS', 'Copper Sulphate Pentahydrate (500 g)', 'LAB-CHM', 'Bottle', '2833', 18, 310, null, 'LAB', 1, 8, 'LABS', 1),
  I('LAB-PHE', 'Phenolphthalein Indicator (125 ml)', 'LAB-CHM', 'Bottle', '2914', 18, 120, null, 'LAB', 2, 10, 'LABS', 2),
  I('LAB-DIS', 'Distilled Water (5 Ltr can)', 'LAB-CHM', 'Can', '2853', 18, 95, null, 'LAB', 2, 12, 'LABS', 2),
  I('LAB-LIT', 'Litmus Paper — Red & Blue (Pack of 10 books)', 'LAB-CON', 'Pack', '4823', 12, 140, null, 'LAB', 1, 8, 'LABS', 1),
  I('LAB-FLT', 'Filter Paper — Grade 1 (Pack of 100)', 'LAB-CON', 'Pack', '4823', 12, 380, null, 'LAB', 1, 6, 'LABS', 1),
  I('LAB-SLD', 'Microscope Glass Slides (Pack of 50)', 'LAB-CON', 'Pack', '7017', 18, 160, null, 'LAB', 1, 8, 'LABS', 1),
  I('LAB-CVS', 'Cover Slips, 18 mm (Pack of 100)', 'LAB-CON', 'Pack', '7017', 18, 90, null, 'LAB', 1, 8, 'LABS', 1),
  I('LAB-MBL', 'Methylene Blue Stain (125 ml)', 'LAB-CON', 'Bottle', '3204', 18, 110, null, 'LAB', 1, 6, 'LABS', 1),
  I('LAB-IOD', 'Iodine Solution (125 ml)', 'LAB-CON', 'Bottle', '2801', 18, 120, null, 'LAB', 1, 6, 'LABS', 1),
  I('LAG-BKR', 'Beaker, Borosilicate, 250 ml', 'LAG-GLS', 'Pcs', '7017', 18, 95, null, 'LAB', 10, 60, 'LABS', 6),
  I('LAG-TTB', 'Test Tubes, 15 x 125 mm (Pack of 12)', 'LAG-GLS', 'Pack', '7017', 18, 150, null, 'LAB', 4, 30, 'LABS', 2),
  I('LAG-FLK', 'Conical Flask, 250 ml', 'LAG-GLS', 'Pcs', '7017', 18, 110, null, 'LAB', 6, 40, 'LABS', 6),
  I('LAG-BUR', 'Burette, 50 ml with Stopcock', 'LAG-GLS', 'Pcs', '7017', 18, 380, null, 'LAB', 4, 20, 'LABS', 2),
  I('LAG-PIP', 'Pipette, 25 ml', 'LAG-GLS', 'Pcs', '7017', 18, 140, null, 'LAB', 4, 20, 'LABS', 2),
  I('LAG-MCY', 'Measuring Cylinder, 100 ml', 'LAG-GLS', 'Pcs', '7017', 18, 180, null, 'LAB', 4, 20, 'LABS', 2),
  I('LAG-SPL', 'Spirit Lamp (Glass)', 'LAG-APP', 'Pcs', '7013', 18, 120, null, 'LAB', 4, 20, 'LABS', 2),
  I('LAG-TTS', 'Test Tube Stand (Wooden, 12 holes)', 'LAG-APP', 'Pcs', '4421', 12, 90, null, 'LAB', 4, 20, 'LABS', 2),
  I('LAG-MAG', 'Bar Magnets (Pair)', 'LAG-APP', 'Pair', '8505', 18, 110, null, 'LAB', 2, 12, 'LABS', 2),
  I('LAG-PRS', 'Glass Prism, Equilateral', 'LAG-APP', 'Pcs', '9001', 18, 120, null, 'LAB', 2, 12, 'LABS', 2),
  I('LAG-LNS', 'Convex Lens, 10 cm focal length', 'LAG-APP', 'Pcs', '9002', 18, 95, null, 'LAB', 2, 12, 'LABS', 2),

  I('SPT-FBL', 'Football — Size 5', 'SPT-BAL', 'Pcs', '9506', 12, 650, null, 'SPRT', 3, 15, 'SPORT', 1),
  I('SPT-VBL', 'Volleyball', 'SPT-BAL', 'Pcs', '9506', 12, 580, null, 'SPRT', 2, 10, 'SPORT', 1),
  I('SPT-BBL', 'Basketball — Size 7', 'SPT-BAL', 'Pcs', '9506', 12, 890, null, 'SPRT', 2, 8, 'SPORT', 1),
  I('SPT-THB', 'Throwball', 'SPT-BAL', 'Pcs', '9506', 12, 520, null, 'SPRT', 2, 8, 'SPORT', 1),
  I('SPT-CBL', 'Cricket Ball — Leather, Red', 'SPT-BAL', 'Pcs', '9506', 12, 420, null, 'SPRT', 4, 24, 'SPORT', 2),
  I('SPT-TBL', 'Tennis Balls for Cricket (Pack of 6)', 'SPT-BAL', 'Pack', '9506', 12, 270, null, 'SPRT', 3, 20, 'SPORT', 2),
  I('SPT-SHT', 'Shuttlecocks — Nylon (Tube of 6)', 'SPT-BAL', 'Tube', '9506', 12, 480, null, 'SPRT', 4, 30, 'SPORT', 2),
  I('SPT-BAT', 'Cricket Bat — Kashmir Willow, Size 6', 'SPT-GEA', 'Pcs', '9506', 12, 1450, null, 'SPRT', 1, 6, 'SPORT', 1),
  I('SPT-RKT', 'Badminton Racquet', 'SPT-GEA', 'Pcs', '9506', 12, 620, null, 'SPRT', 2, 12, 'SPORT', 2),
  I('SPT-SKP', 'Skipping Rope', 'SPT-GEA', 'Pcs', '9506', 12, 85, null, 'SPRT', 5, 30, 'SPORT', 5),
  I('SPT-CON', 'Marker Cones (Set of 10)', 'SPT-GEA', 'Set', '9506', 12, 320, null, 'SPRT', 1, 6, 'SPORT', 1),
  I('SPT-WHS', 'Whistle — Metal', 'SPT-GEA', 'Pcs', '9208', 18, 55, null, 'SPRT', 4, 20, 'SPORT', 5),
  I('SPT-BTN', 'Relay Batons (Set of 4)', 'SPT-GEA', 'Set', '9506', 12, 420, null, 'SPRT', 1, 4, 'SPORT', 1),
  I('SPT-CHS', 'Chess Set — Tournament Board', 'SPT-IND', 'Set', '9504', 18, 340, null, 'SPRT', 2, 12, 'SPORT', 2),
  I('SPT-CRM', 'Carrom Coins & Striker Set', 'SPT-IND', 'Set', '9504', 18, 290, null, 'SPRT', 1, 6, 'SPORT', 1),
];

// key → [company, contact, city/address, GSTIN, PAN, mobile]
const SUPPLIERS = {
  BOOKS: ['Sri Ganesha Book Distributors', 'Ganesh Prabhu', 'No. 112, Avenue Road, Bengaluru 560002', '29AAKFS4417M1Z3', 'AAKFS4417M', '+91 98450 31277'],
  BOOKS2: ['Navarang Educational Books', 'Suma Kulkarni', '14, 2nd Cross, Balepet, Bengaluru 560053', '29ABEPK7720Q1ZM', 'ABEPK7720Q', '+91 99016 48250'],
  UNIF: ['Lakshmi Uniforms & Garments', 'R. Selvaraj', 'SF No. 41, Avinashi Road, Tiruppur 641603', '33AAGFL2291C1ZK', 'AAGFL2291C', '+91 94431 77062'],
  UNIF2: ['Royal School Uniforms', 'Imtiaz Pasha', '22, Commercial Street, Bengaluru 560001', '29AAQPP5512D1Z8', 'AAQPP5512D', '+91 98805 20914'],
  STAT: ['Chickpet Stationery Mart', 'Mahaveer Jain', '78, OTC Road, Chickpet, Bengaluru 560053', '29AAEFC8831G1ZQ', 'AAEFC8831G', '+91 98440 66123'],
  STAT2: ['Vijaya Office Supplies', 'K. Vijayalakshmi', '9, 4th Block, Jayanagar, Bengaluru 560011', '29AKXPV3304H1Z2', 'AKXPV3304H', '+91 97411 58830'],
  CLEAN: ['CleanWell Hygiene Supplies', 'Dinesh Rao', 'Plot 18, Peenya 2nd Stage, Bengaluru 560058', '29AAFCC6519B1ZT', 'AAFCC6519B', '+91 99725 40318'],
  ELEC: ['Sri Sai Electricals', 'Satish Reddy', '45, SP Road, Bengaluru 560002', '29ABKPR9902F1ZD', 'ABKPR9902F', '+91 98861 23045'],
  MEDI: ['Arogya Medicals & Surgicals', 'Dr. Pradeep Shenoy', '210, 9th Main, BTM Layout, Bengaluru 560076', '29AAHFA1408K1Z6', 'AAHFA1408K', '+91 96860 71142'],
  LABS: ['Bangalore Scientific Suppliers', 'Venkatesh Murthy', '31, Mamulpet, Bengaluru 560053', '29AABFB7734N1ZW', 'AABFB7734N', '+91 98453 90271'],
  LABS2: ['Karnataka Lab Glass Works', 'Anand Hegde', '7, Industrial Suburb, Mysuru 570008', '29AAKFK2265P1ZB', 'AAKFK2265P', '+91 94480 25519'],
  SPORT: ['Champion Sports Co.', 'Harpreet Singh', '16, Kempegowda Road, Bengaluru 560009', '29AAFFC3390R1ZL', 'AAFFC3390R', '+91 98450 77731'],
  SPORT2: ['Vinayaka Sports House', 'Ravi Gowda', '102, Gandhi Bazaar, Basavanagudi, Bengaluru 560004', '29ALGPG6621S1ZE', 'ALGPG6621S', '+91 99860 42207'],
  IT: ['Infotech Systems & Services', 'Arun Menon', '3rd Floor, 81 Residency Road, Bengaluru 560025', '29AADCI5583E1Z0', 'AADCI5583E', '+91 98455 61908'],
  FURN: ['Sri Venkateshwara Furniture Works', 'Narayanaswamy', '56, Mysore Road, Bengaluru 560026', '29ACMPN4471J1ZS', 'ACMPN4471J', '+91 98441 30652'],
};

/**
 * The procurement calendar. [supplier, competing quote, store, request, order,
 * receipts, why, items (null = everything this supplier supplies to the store)]
 */
const NOT_WINTER = (c) => !['UNI-SWT', 'UNI-TRK'].includes(c);
const WINTER = (c) => ['UNI-SWT', 'UNI-TRK'].includes(c);
const CHAINS = [
  ['UNIF', 'UNIF2', 'UNIF', '2025-04-07', '2025-04-11', ['2025-04-21'], 'Uniform top-up after the April counter rush', NOT_WINTER],
  ['STAT', 'STAT2', 'MAIN', '2025-05-12', '2025-05-16', ['2025-05-26'], 'Stationery for June to August, Unit Test 1 booklets'],
  ['CLEAN', null, 'MAIN', '2025-05-12', '2025-05-16', ['2025-05-27'], 'Housekeeping supplies before the school reopens'],
  ['ELEC', null, 'MAIN', '2025-05-12', '2025-05-17', ['2025-05-28'], 'Lamps and batteries — pre-reopening maintenance'],
  ['MEDI', null, 'MAIN', '2025-05-12', '2025-05-17', ['2025-05-28'], 'Medical room restock'],
  ['LABS', 'LABS2', 'LAB', '2025-06-16', '2025-06-20', ['2025-07-01'], 'Chemicals and glassware for 2025-26 practicals'],
  ['SPORT', 'SPORT2', 'SPRT', '2025-07-01', '2025-07-04', ['2025-07-15'], 'Games equipment for the 2025-26 season'],
  ['STAT', 'STAT2', 'MAIN', '2025-08-25', '2025-08-28', ['2025-09-05'], 'Stationery and half-yearly answer booklets'],
  ['CLEAN', null, 'MAIN', '2025-08-25', '2025-08-28', ['2025-09-05'], 'Housekeeping supplies, September to November'],
  ['MEDI', null, 'MAIN', '2025-09-01', '2025-09-03', ['2025-09-08'], 'Medical room restock'],
  ['UNIF', 'UNIF2', 'UNIF', '2025-10-08', '2025-10-13', ['2025-10-30'], 'Sweaters for winter and track suits for Sports Day', WINTER],
  ['STAT', 'STAT2', 'MAIN', '2025-11-24', '2025-11-27', ['2025-12-04'], 'Stationery for December to February'],
  ['CLEAN', null, 'MAIN', '2025-11-24', '2025-11-27', ['2025-12-04'], 'Housekeeping supplies, December to February'],
  ['ELEC', null, 'MAIN', '2025-11-24', '2025-11-28', ['2025-12-05'], 'Electrical spares'],
  ['BOOKS', 'BOOKS2', 'UNIF', '2026-01-12', '2026-01-23', ['2026-03-02', '2026-03-16'], 'Textbook sets, notebooks and diaries for 2026-27'],
  ['UNIF', 'UNIF2', 'UNIF', '2026-01-27', '2026-02-06', ['2026-03-16'], 'Uniform stock for 2026-27 admissions', NOT_WINTER],
  ['STAT', 'STAT2', 'MAIN', '2026-02-16', '2026-02-19', ['2026-02-26'], 'Annual examination stationery'],
  ['CLEAN', null, 'MAIN', '2026-02-16', '2026-02-19', ['2026-02-27'], 'Housekeeping supplies, March to May'],
  ['MEDI', null, 'MAIN', '2026-02-16', '2026-02-19', ['2026-02-27'], 'Medical room restock'],
  ['UNIF', 'UNIF2', 'UNIF', '2026-04-13', '2026-04-15', ['2026-04-22'], 'Uniform top-up after the April counter rush', NOT_WINTER],
  ['STAT', 'STAT2', 'MAIN', '2026-05-11', '2026-05-14', ['2026-05-25'], 'Stationery for June to August, Unit Test 1 booklets'],
  ['CLEAN', null, 'MAIN', '2026-05-11', '2026-05-14', ['2026-05-26'], 'Housekeeping supplies before the school reopens'],
  ['ELEC', null, 'MAIN', '2026-05-11', '2026-05-15', ['2026-05-27'], 'Lamps and batteries — pre-reopening maintenance'],
  ['MEDI', null, 'MAIN', '2026-05-11', '2026-05-15', ['2026-05-27'], 'Medical room restock'],
  ['LABS', 'LABS2', 'LAB', '2026-06-15', '2026-06-18', ['2026-06-29'], 'Chemicals and glassware for 2026-27 practicals'],
  ['SPORT', 'SPORT2', 'SPRT', '2026-07-06', '2026-07-08', ['2026-07-17'], 'Games equipment for the 2026-27 season'],
  ['STAT', 'STAT2', 'MAIN', '2026-08-24', '2026-08-27', ['2026-09-04'], 'Stationery and half-yearly answer booklets'],
  ['CLEAN', null, 'MAIN', '2026-08-24', '2026-08-27', ['2026-09-04'], 'Housekeeping supplies, September to November'],
  ['MEDI', null, 'MAIN', '2026-08-24', '2026-08-27', ['2026-09-07'], 'Medical room restock'],
  // Ordered, not yet delivered.
  ['UNIF', 'UNIF2', 'UNIF', '2026-10-05', '2026-10-12', [], 'Sweaters for winter 2026 — delivery promised for 10 November', WINTER, { expected: '2026-11-10', fixed: { 'UNI-SWT': 110, 'UNI-TRK': 30 } }],
];

const ISSUE_TEMPLATES = [
  { key: 'staff', store: 'MAIN', by: 'teacher', reason: 'Monthly classroom supplies', notes: 'Staff room — collected by Deepa Nair for the teachers', lines: [['STA-CHW', 14, 22], ['STA-CHC', 3, 5], ['STA-WBM', 1, 3], ['STA-DST', 3, 6], ['STA-A4', 4, 7], ['STA-GLU', 0, 1], ['STA-TAP', 0, 1]] },
  { key: 'office', store: 'MAIN', by: 'frontdesk', reason: 'Front office & administration', notes: 'Reception and admin office', lines: [['STA-A4', 5, 9], ['STA-ENV', 1, 2], ['STA-FIL', 2, 5], ['STA-STP', 0, 1], ['PRN-INK', 0, 1]] },
  { key: 'accounts', store: 'MAIN', by: 'accounts', reason: 'Accounts office', notes: 'Accounts office — fee receipts printer', lines: [['STA-A4', 2, 4], ['STA-FIL', 1, 3], ['PRN-TNR', 0, 1]] },
  { key: 'house', store: 'MAIN', by: null, reason: 'Housekeeping', notes: 'Issued to Nagamma Hanumaiah (Housekeeping)', lines: [['CLN-PHN', 3, 5], ['CLN-FLR', 1, 2], ['CLN-TLT', 8, 12], ['CLN-HWS', 1, 2], ['CLN-GBG', 5, 9], ['CLN-BRM', 1, 3], ['CLN-MOP', 0, 1], ['CLN-NAP', 1, 2]] },
  { key: 'medical', store: 'MAIN', by: null, every: 2, reason: 'Medical room', notes: 'Issued to Mary Joseph (School Nurse)', lines: [['MED-BND', 1, 1], ['MED-ANT', 1, 1], ['MED-CTN', 1, 1], ['MED-ORS', 0, 1], ['MED-CRP', 1, 2]] },
  { key: 'maint', store: 'MAIN', by: null, reason: 'Maintenance', notes: 'Replacements in classrooms and corridors — Ramappa Lamani', lines: [['ELE-TUB', 1, 3], ['ELE-BLB', 2, 4], ['ELE-BAT', 1, 2]] },
  { key: 'lab', store: 'LAB', by: null, labMonths: true, reason: 'Science practicals', notes: 'Issued to Mahesh Patil (Lab Assistant) for Grade 8–10 practicals', lines: [['LAB-HCL', 0, 1], ['LAB-H2S', 0, 1], ['LAB-NAO', 0, 1], ['LAB-PHE', 0, 1], ['LAB-DIS', 1, 2], ['LAB-FLT', 0, 1], ['LAB-SLD', 0, 1], ['LAB-LIT', 0, 1], ['LAB-CVS', 0, 1], ['LAB-MBL', 0, 1], ['LAB-IOD', 0, 1], ['LAB-CUS', 0, 1], ['LAG-BKR', 0, 2], ['LAG-TTB', 0, 1], ['LAG-FLK', 0, 1]] },
  { key: 'sports', store: 'SPRT', by: null, reason: 'Games periods & inter-house matches', notes: 'Issued to Vinod Kumar (Sports Coach)', lines: [['SPT-SHT', 1, 3], ['SPT-TBL', 1, 2], ['SPT-WHS', 0, 1], ['SPT-SKP', 0, 2], ['SPT-CBL', 0, 1]] },
];

const EXAM_BOOKLETS = [
  ['2025-07-10', 1500, 'Unit Test 1 — answer booklets'],
  ['2025-09-11', 2600, 'Half-yearly examinations — answer booklets'],
  ['2025-12-04', 1500, 'Unit Test 2 — answer booklets'],
  ['2026-02-26', 2700, 'Annual examinations — answer booklets'],
  ['2026-07-09', 1550, 'Unit Test 1 — answer booklets'],
  ['2026-09-11', 2650, 'Half-yearly examinations — answer booklets'],
];

/** The grade a class is, as the kit tables count it: Nursery −2 … UKG 0, Grade n → n. */
const gradeIdx = (cls) => ({ Nursery: -2, LKG: -1, UKG: 0 })[cls] ?? gradeNo(cls);
const bookSetFor = (g) => (g === -2 ? 'TXS-NUR' : g === -1 ? 'TXS-LKG' : g === 0 ? 'TXS-UKG' : `TXS-G${pad(g, 2)}`);
function notebooksFor(g) {
  if (g <= 0) return [['NBK-4LN', 4], ['NBK-DRW', 2]];
  if (g <= 2) return [['NBK-4LN', 6], ['NBK-SQR', 2], ['NBK-DRW', 1]];
  if (g <= 5) return [['NBK-SRL', 8], ['NBK-4LN', 2], ['NBK-SQR', 2], ['NBK-DRW', 1]];
  if (g <= 8) return [['NBK-SRL', 10], ['NBK-SQR', 2], ['NBK-GRP', 1], ['NBK-DRW', 1]];
  return [['NBK-SRL', 12], ['NBK-GRP', 1], ['NBK-LAB', 2]];
}
const HOUSE_TEE = { Ruby: 'UNI-HRB', Emerald: 'UNI-HEM', Sapphire: 'UNI-HSA', Topaz: 'UNI-HTO' };

/* -------------------------------------------------------------------------- */
/* Inventory: masters                                                          */
/* -------------------------------------------------------------------------- */

async function ensureSuppliers(ctx) {
  const sid = ctx.schoolId;
  const existing = await q('suppliers', () => db.from('inventory_suppliers').select('id, supplier_code').eq('school_id', sid));
  const have = new Map(existing.map((s) => [s.supplier_code, s.id]));
  const rows = [];
  Object.entries(SUPPLIERS).forEach(([key, [company, contact, address, gst, pan, mobile]], i) => {
    const code = `SUP-${pad(i + 1, 3)}`;
    if (have.has(code)) return;
    rows.push({
      school_id: sid,
      supplier_code: code,
      company_name: company,
      display_name: company,
      contact_person: contact,
      mobile_no: mobile,
      phone_no: mobile,
      email_id: `sales@${company.toLowerCase().replace(/[^a-z]+/g, '')}.example`,
      head_office_address: address,
      gst_no: gst,
      pan_no: pan,
      name_on_pan_card: company,
      authorized_signatory: contact,
      contract_start_date: '2025-04-01',
      contract_end_date: '2027-03-31',
      status: true,
      created_at: ts('2025-03-24', '11:00'),
    });
  });
  if (rows.length && !DRY) for (const r of await insertMany('inventory_suppliers', rows, { select: 'id, supplier_code' })) have.set(r.supplier_code, r.id);
  const keys = Object.keys(SUPPLIERS);
  return (key) => have.get(`SUP-${pad(keys.indexOf(key) + 1, 3)}`) ?? `dry-sup-${key}`;
}

async function inventoryMasters(ctx, supplier) {
  banner('inventory — stores, categories, items, suppliers');
  const sid = ctx.schoolId;
  const setup = ts('2025-03-25', '10:30');
  const staffBy = (designation) => ctx.staff.find((s) => s.designation === designation)?.id ?? null;

  const stores = await ensureByKey('inventory_stores', sid, STORES.map(([code, name, store_type, location, incharge]) => ({
    school_id: sid, code, name, store_type, location, incharge_staff_id: staffBy(incharge), allow_negative_stock: false, created_at: setup,
  })), (r) => r.code);
  const storeId = (code) => stores.get(code)?.id ?? `dry-store-${code}`;

  const cats = await ensureByKey('inventory_categories', sid, INV_CATEGORIES.map(([code, name, category_type, description]) => ({
    school_id: sid, code, name, category_type, description, created_at: setup,
  })), (r) => r.code);
  const categoryId = (code) => cats.get(code)?.id;
  const subs = await ensureByKey('inventory_sub_categories', sid, INV_CATEGORIES.flatMap(([cat, , , , , list]) => list.map(([code, name, lvl, qty]) => ({
    school_id: sid, category_id: categoryId(cat), code, name, default_reorder_level: lvl, default_reorder_qty: qty, created_at: setup,
  }))), (r) => r.code);
  if (!DRY) {
    const sc = await q('store categories', () => db.from('inventory_store_categories').select('store_id, category_id').eq('school_id', sid));
    const have = new Set(sc.map((r) => `${r.store_id}|${r.category_id}`));
    const rows = INV_CATEGORIES.map(([cat, , , , store]) => ({ school_id: sid, store_id: storeId(store), category_id: categoryId(cat), created_at: setup }))
      .filter((r) => !have.has(`${r.store_id}|${r.category_id}`));
    if (rows.length) await insertMany('inventory_store_categories', rows, { select: null });
  }
  const taxes = await ensureByKey('inventory_tax_rates', sid, [0, 5, 12, 18, 28].map((p) => ({ school_id: sid, name: `GST ${p}%`, percentage: p, created_at: setup })), (r) => r.name);
  const grades = await ensureByKey('inventory_grades', sid, ['Nursery', 'LKG', 'UKG', ...Array.from({ length: 10 }, (_, i) => `Grade ${i + 1}`)].map((name) => ({ school_id: sid, name, created_at: setup })), (r) => r.name);

  const catOfSub = new Map(INV_CATEGORIES.flatMap(([cat, , , , , list]) => list.map(([code]) => [code, cat])));
  const items = await ensureByKey('inventory_items', sid, INV_ITEMS.map((it) => ({
    school_id: sid,
    code: it.code,
    name: it.name,
    category_id: categoryId(catOfSub.get(it.sub)),
    sub_category_id: subs.get(it.sub)?.id ?? null,
    uom: it.uom,
    hsn_sac: it.hsn,
    tax_percent: it.gst,
    tax_applicable: it.gst > 0,
    tax_rate_id: taxes.get(`GST ${it.gst}%`)?.id ?? null,
    item_type: 'general',
    asset_type: it.sell ? 'saleable' : catOfSub.get(it.sub) === 'LAG' || catOfSub.get(it.sub) === 'SPT' ? 'fixed' : 'consumable',
    reorder_level: it.min,
    reorder_qty: Math.max(it.pack, Math.round((it.max - it.min) / 2)),
    min_stock: it.min,
    max_stock: it.max,
    purchase_rate: it.rate,
    selling_price: it.sell,
    is_perishable: !!it.shelf,
    shelf_life_days: it.shelf ?? null,
    grade_id: it.grade ? grades.get(it.grade)?.id ?? null : null,
    show_online: !!it.sell,
    description: it.sizes ? `Sizes ${it.sizes[0]}–${it.sizes.at(-1)}.` : null,
    created_at: setup,
  })), (r) => r.code, 'id, code');
  const itemId = (code) => items.get(code)?.id ?? `dry-item-${code}`;

  // Variants (sizes) and tags.
  if (!DRY) {
    const vars = await q('variants', () => db.from('inventory_item_variants').select('sku').eq('school_id', sid));
    const haveSku = new Set(vars.map((v) => v.sku));
    const vrows = [];
    for (const it of INV_ITEMS) {
      const values = it.sizes ?? it.attr?.[1];
      if (!values) continue;
      values.forEach((v, i) => {
        const sku = `${it.code}-${v.split(' ')[0].replace(/[^A-Za-z0-9]/g, '').toUpperCase()}`;
        if (haveSku.has(sku)) return;
        vrows.push({
          school_id: sid, item_id: itemId(it.code), variant_name: `${it.name} — ${it.attr ? v : `Size ${v}`}`, sku,
          attribute_name: it.attr ? it.attr[0] : 'Size', attribute_value: v, price: it.sell + Math.floor(i / 2) * (it.step ?? 0), stock: 0, created_at: setup,
        });
      });
    }
    if (vrows.length) await insertMany('inventory_item_variants', vrows, { select: null });
    const tags = await q('tags', () => db.from('inventory_item_tags').select('item_id, tag').eq('school_id', sid));
    const haveTag = new Set(tags.map((t) => `${t.item_id}|${t.tag}`));
    const tagRows = [];
    for (const it of INV_ITEMS) {
      const t = it.sell ? ['counter-sale'] : [];
      if (it.code.startsWith('UNI-')) t.push('uniform');
      if (it.code.startsWith('TXS-') || it.code.startsWith('NBK-') || it.code.startsWith('DIA-')) t.push('book-kit');
      if (it.shelf) t.push('check-expiry');
      if (it.code === 'STA-ANS') t.push('exams');
      for (const tag of t) if (!haveTag.has(`${itemId(it.code)}|${tag}`)) tagRows.push({ school_id: sid, item_id: itemId(it.code), tag, created_at: setup });
    }
    if (tagRows.length) await insertMany('inventory_item_tags', tagRows, { select: null });

    // Who supplies what (the winning and the competing supplier).
    const si = await q('supplier items', () => db.from('inventory_supplier_items').select('supplier_id, item_id').eq('school_id', sid));
    const haveSI = new Set(si.map((r) => `${r.supplier_id}|${r.item_id}`));
    const siRows = [];
    for (const it of INV_ITEMS) {
      for (const key of [it.supplier, `${it.supplier}2`]) {
        if (!SUPPLIERS[key]) continue;
        const k = `${supplier(key)}|${itemId(it.code)}`;
        if (!haveSI.has(k)) {
          haveSI.add(k);
          siRows.push({ school_id: sid, supplier_id: supplier(key), item_id: itemId(it.code), created_at: setup });
        }
      }
    }
    if (siRows.length) await insertMany('inventory_supplier_items', siRows, { select: null });

    // Book kits, as the counter sells them.
    const kits = await ensureByKey('inventory_kits', sid, [-2, -1, 0, ...Array.from({ length: 10 }, (_, i) => i + 1)].map((g) => ({
      school_id: sid, code: `KIT-${bookSetFor(g).slice(4)}`, name: `Book Kit — ${g <= 0 ? ['Nursery', 'LKG', 'UKG'][g + 2] : `Grade ${g}`}`,
      description: 'Textbook set, notebooks and the school diary, sold together at the start of the year.', assembly_type: 'de_kit', created_at: setup,
    })), (r) => r.code);
    const ki = await q('kit items', () => db.from('inventory_kit_items').select('kit_id, item_id').eq('school_id', sid));
    const haveKI = new Set(ki.map((r) => `${r.kit_id}|${r.item_id}`));
    const kiRows = [];
    for (const g of [-2, -1, 0, ...Array.from({ length: 10 }, (_, i) => i + 1)]) {
      const kit = kits.get(`KIT-${bookSetFor(g).slice(4)}`);
      for (const [code, qty] of [[bookSetFor(g), 1], ...notebooksFor(g), ['DIA-2627', 1]]) {
        if (!haveKI.has(`${kit.id}|${itemId(code)}`)) kiRows.push({ school_id: sid, kit_id: kit.id, item_id: itemId(code), quantity: qty, created_at: setup });
      }
    }
    if (kiRows.length) await insertMany('inventory_kit_items', kiRows, { select: null });
  }

  console.log(`✓ ${STORES.length} stores, ${INV_CATEGORIES.length} categories, ${subs.size} sub-categories, ${INV_ITEMS.length} items, ${Object.keys(SUPPLIERS).length} suppliers, 5 tax rates, ${grades.size} grades`);
  return { storeId, itemId, categoryId };
}

async function procurementSettings(ctx) {
  const sid = ctx.schoolId;
  if (DRY) return;
  const at = ts('2025-03-25', '15:00');
  await q('purchase config', () => db.from('procurement_purchase_config').upsert({
    school_id: sid, require_purchase_request: true, require_purchase_request_approval: true, require_quotation_request: true,
    require_quotation_request_approval: true, require_purchase_order: true, require_purchase_bill: true, created_at: at,
  }, { onConflict: 'school_id' }));
  await q('transaction dates', () => db.from('procurement_transaction_dates').upsert([
    ['sales', true, 0, 0], ['issue', false, 7, 0], ['grn', false, 30, 0], ['transfer', false, 7, 0],
  ].map(([transaction_type, no_limit, past_days, future_days]) => ({ school_id: sid, transaction_type, no_limit, past_days, future_days, created_at: at })), { onConflict: 'school_id, transaction_type' }));
  await q('auto numbering', () => db.from('procurement_auto_numbering').upsert([
    ['PurchaseOrder', 'PO'], ['GoodsReceiptNote', 'GRN'], ['Purchase', 'PUR'], ['SaleOrder', 'SO'], ['SaleReturn', 'SR'],
    ['Issue', 'ISS'], ['Payment', 'PAY'], ['Adjustment', 'ADJ'], ['Requirement', 'REQ'], ['Quotation', 'QUO'],
  ].map(([entity_type, prefix]) => ({ school_id: sid, entity_type, prefix, starting_number: 1001, number_length: 4, separator: '-', is_system_generated: true, is_active: true, created_at: at })), { onConflict: 'school_id, entity_type' }));
  const existing = await q('approvers', () => db.from('procurement_approvers').select('approval_type, user_id').eq('school_id', sid));
  const have = new Set(existing.map((a) => `${a.approval_type}|${a.user_id}`));
  const rows = [
    ['requirement', ctx.logins.accounts, 0, 25000],
    ['requirement', ctx.logins.principal, 25000, null],
    ['quotation', ctx.logins.principal, 0, null],
    ['purchase_order', ctx.logins.accounts, 0, 50000],
    ['purchase_order', ctx.logins.principal, 50000, null],
    ['issue', ctx.logins.accounts, 0, null],
  ].filter(([type, user]) => user && !have.has(`${type}|${user}`))
    .map(([approval_type, user_id, min_amount, max_amount]) => ({ school_id: sid, approval_type, user_id, min_amount, max_amount, created_at: at }));
  if (rows.length) await insertMany('procurement_approvers', rows, { select: null });
  console.log('✓ procurement settings: workflow, back-dating limits, numbering, approvers');
}

/* -------------------------------------------------------------------------- */
/* Inventory: the plan                                                         */
/* -------------------------------------------------------------------------- */

function planInventory(ctx, houseName) {
  const R = rng(`${ctx.school.code}-inventory-v1`);
  const item = new Map(INV_ITEMS.map((it) => [it.code, it]));
  const gazetted = new Set();
  for (const h of [...ctx.past.holidays, ...ctx.current.holidays]) {
    if (h.holiday_type === 'holiday' && h.closes_school !== false) for (let d = h.start_date; d <= h.end_date; d = addDays(d, 1)) gazetted.add(d);
  }
  const officeDay = (d) => {
    let x = d;
    while (weekday(x) === 0 || gazetted.has(x)) x = addDays(x, 1);
    return x;
  };
  const schoolDays = [...ctx.past.days, ...ctx.current.days];
  const clocks = new Map();
  const at = (date, from) => {
    const c = Math.max((clocks.get(date) ?? 0) + R.int(60, 400), toSecs(from));
    clocks.set(date, c);
    return ts(date, hms(c));
  };

  const demand = []; // { date, code, store, qty }
  const events = [];

  /* ---- counter sales to families ---- */
  const salesFor = (yk) => {
    const y = ctx[yk];
    const start = y.start;
    const rushDays = schoolDays.filter((d) => d >= addDays(start, 1) && d <= addDays(start, 11));
    const reopenDays = schoolDays.filter((d) => d >= (yk === 'past' ? '2025-06-02' : '2026-06-08')).slice(0, 5);
    for (const s of [...y.students].sort((a, b) => a.admission_no.localeCompare(b.admission_no))) {
      const g = gradeIdx(s.class_name);
      const isNew = s.date_of_admission >= start;
      let date;
      const roll = R();
      if (isNew) date = officeDay(s.date_of_admission);
      else if (roll < 0.8) date = R.pick(rushDays);
      else if (roll < 0.95) date = R.pick(reopenDays);
      else continue;
      if (date > AS_OF || (s.inactive_from && s.inactive_from <= date)) continue;
      const lines = [[bookSetFor(g), 1], ...notebooksFor(g), [yk === 'past' ? 'DIA-2526' : 'DIA-2627', 1], ['UNI-IDC', 1]];
      const girl = s.gender === 'F';
      const bottom = girl ? (g <= 2 ? 'UNI-PIN' : 'UNI-SKT') : 'UNI-TRS';
      const tee = HOUSE_TEE[houseName(s.house_id)];
      if (isNew) {
        lines.push(['UNI-SHT', 2], [bottom, 2], ['UNI-SOK', 2], ['UNI-SHO', 1], ['UNI-TIE', 1]);
        if (g >= 1) lines.push(['UNI-BLT', 1]);
        if (tee) lines.push([tee, 1]);
      } else {
        if (R.chance(0.45)) lines.push(['UNI-SHT', 1], [bottom, 1]);
        if (tee && R.chance(0.25)) lines.push([tee, 1]);
        if (R.chance(0.35)) lines.push(['UNI-SOK', 2]);
        if (R.chance(0.12)) lines.push(['UNI-SHO', 1]);
        if (g >= 1 && R.chance(0.08)) lines.push(['UNI-BLT', 1]);
      }
      events.push({ kind: 'sale', date, ts: at(date, '09:10'), student: s, lines });
    }
  };
  salesFor('past');
  salesFor('current');
  // Winter: sweaters in November, track suits before Sports Day (2025 only so far).
  for (const s of ctx.past.students) {
    if (s.inactive_from && s.inactive_from <= '2025-12-01') continue;
    if (R.chance(0.3)) {
      const date = R.pick(schoolDays.filter((d) => d >= '2025-11-03' && d <= '2025-11-28'));
      events.push({ kind: 'sale', date, ts: at(date, '09:10'), student: s, lines: [['UNI-SWT', 1]] });
    }
    if (gradeIdx(s.class_name) >= 1 && R.chance(0.18)) {
      const date = R.pick(schoolDays.filter((d) => d >= '2025-11-17' && d <= '2025-12-06'));
      events.push({ kind: 'sale', date, ts: at(date, '09:10'), student: s, lines: [['UNI-TRK', 1]] });
    }
  }
  // Exchanges: the wrong size comes back and the right one goes out.
  const uniformSales = events.filter((e) => e.kind === 'sale' && e.lines.some(([c]) => ['UNI-SHT', 'UNI-TRS', 'UNI-SKT', 'UNI-SHO', 'UNI-SWT'].includes(c)));
  for (const sale of R.shuffle(uniformSales).slice(0, 12)) {
    const [code] = sale.lines.find(([c]) => ['UNI-SHT', 'UNI-TRS', 'UNI-SKT', 'UNI-SHO', 'UNI-SWT'].includes(c));
    const date = officeDay(addDays(sale.date, R.int(2, 6)));
    if (date > AS_OF) continue;
    events.push({ kind: 'salesReturn', date, ts: at(date, '11:30'), sale, lines: [[code, 1]], reason: R.pick(['Wrong size — exchanged for a bigger size', 'Too tight — exchanged', 'Size exchange at the counter']) });
    events.push({ kind: 'sale', date, ts: at(date, '11:31'), student: sale.student, lines: [[code, 1]], exchange: true });
  }

  /* ---- issues to departments ---- */
  const months = [];
  for (let m = new Date('2025-04-01T00:00:00Z'); m.toISOString().slice(0, 10) <= AS_OF; m.setUTCMonth(m.getUTCMonth() + 1)) months.push(m.toISOString().slice(0, 7));
  months.forEach((ym, mi) => {
    const month = Number(ym.slice(5));
    if (month === 5) return; // summer vacation
    const date = officeDay(`${ym}-0${R.int(2, 5)}`);
    if (date > AS_OF) return;
    for (const t of ISSUE_TEMPLATES) {
      if (t.every && mi % t.every) continue;
      if (t.labMonths && ![7, 8, 9, 10, 11, 12, 1, 2].includes(month)) continue;
      if (t.key === 'sports' && [4, 3].includes(month)) continue;
      const lines = t.lines.map(([c, lo, hi]) => [c, R.int(lo, hi)]).filter(([, n]) => n > 0);
      if (!lines.length) continue;
      const d2 = t.key === 'lab' ? date : date;
      events.push({ kind: 'issue', date: d2, ts: at(d2, '10:15'), store: t.store, by: t.by, reason: t.reason, notes: t.notes, lines });
      if (t.labMonths && R.chance(0.6)) {
        const d3 = officeDay(addDays(date, 14));
        if (d3 <= AS_OF) events.push({ kind: 'issue', date: d3, ts: at(d3, '10:15'), store: t.store, by: t.by, reason: t.reason, notes: t.notes, lines: t.lines.map(([c, lo, hi]) => [c, R.int(lo, hi)]).filter(([, n]) => n > 0) });
      }
    }
  });
  for (const [date, n, reason] of EXAM_BOOKLETS) {
    if (date <= AS_OF) events.push({ kind: 'issue', date, ts: at(date, '11:00'), store: 'MAIN', by: 'principal', reason, notes: 'Examination cell', lines: [['STA-ANS', n]] });
  }
  for (const date of ['2025-04-03', '2026-04-02']) {
    events.push({ kind: 'issue', date, ts: at(date, '11:20'), store: 'MAIN', by: 'principal', reason: 'Attendance registers for the new year', notes: 'One register per section', lines: [['STA-REG', 26]] });
  }
  for (const date of ['2025-07-21', '2026-07-20']) {
    events.push({ kind: 'issue', date, ts: at(date, '12:10'), store: 'SPRT', by: null, reason: 'Season kit for the playground', notes: 'Issued to Prakash Naidu (PE) for the games periods',
      lines: [['SPT-FBL', 2], ['SPT-VBL', 2], ['SPT-BBL', 1], ['SPT-THB', 1], ['SPT-BAT', 1], ['SPT-RKT', 2], ['SPT-CON', 1]] });
  }

  /* ---- adjustments and transfers ---- */
  const ADJ = [
    ['2025-08-21', 'LAB', 'Damage', 'Breakage during Grade 9 practicals', [['LAG-BKR', -4], ['LAG-TTB', -1]]],
    ['2025-12-15', 'MAIN', 'Expiry', 'ORS batch expired (Nov 2025) — destroyed', [['MED-ORS', -1]]],
    ['2026-03-28', 'MAIN', 'Counting Difference', 'Year-end physical stock count', [['STA-DST', -2], ['STA-WBM', 1], ['CLN-BRM', -2]]],
    ['2026-03-28', 'LAB', 'Counting Difference', 'Year-end physical stock count', [['LAG-PIP', -1], ['LAG-SPL', -1]]],
    ['2026-03-28', 'SPRT', 'Counting Difference', 'Year-end physical stock count', [['SPT-WHS', -2], ['SPT-SKP', 1]]],
    ['2026-04-16', 'UNIF', 'Expiry', 'School Diary 2025-26 — previous year, written off', 'DIARY'],
    ['2026-07-28', 'SPRT', 'Damage', 'Footballs punctured on the rocky patch near the gate', [['SPT-FBL', -1]]],
    ['2026-08-20', 'SPRT', 'Loss', 'Cricket balls lost over the boundary wall during practice', [['SPT-CBL', -2]]],
    ['2026-09-30', 'MAIN', 'Found Stock', 'Unopened toner found in the admin cupboard during the audit', [['PRN-TNR', 1]]],
  ];
  for (const [date, store, type, reason, lines] of ADJ) events.push({ kind: 'adjust', date, ts: at(date, '15:30'), store, type, reason, lines });
  const TRANSFERS = [
    ['2025-06-18', 'MAIN', 'LAB', [['CLN-HWS', 1], ['CLN-PHN', 2]], 'Cleaning supplies for the laboratory'],
    ['2025-11-03', 'MAIN', 'UNIF', [['STA-A4', 2]], 'Paper for the counter billing printer'],
    ['2026-06-10', 'MAIN', 'SPRT', [['ELE-BAT', 2]], 'Batteries for stopwatches and the PA megaphone'],
    ['2026-08-05', 'MAIN', 'LAB', [['CLN-HWS', 1]], 'Hand wash for the laboratory sinks'],
  ];
  for (const [date, from, to, lines, notes] of TRANSFERS) events.push({ kind: 'transfer', date, ts: at(date, '12:40'), from, to, lines, notes });

  // Demand on each item's home store, in date order.
  for (const e of events) {
    const sign = e.kind === 'salesReturn' ? 1 : -1;
    if (e.kind === 'sale' || e.kind === 'salesReturn') for (const [c, n] of e.lines) demand.push({ date: e.date, ts: e.ts, code: c, qty: -sign * n });
    if (e.kind === 'issue') for (const [c, n] of e.lines) demand.push({ date: e.date, ts: e.ts, code: c, qty: n });
    if (e.kind === 'transfer') for (const [c, n] of e.lines) demand.push({ date: e.date, ts: e.ts, code: c, qty: n });
    if (e.kind === 'adjust' && Array.isArray(e.lines)) for (const [c, n] of e.lines) if (n < 0) demand.push({ date: e.date, ts: e.ts, code: c, qty: -n });
  }
  // Demand after one day, up to and including another: a delivery arrives after the morning's issues.
  const demandIn = (code, after, upTo) => demand.filter((d) => d.code === code && d.date > after && d.date <= upTo).reduce((a, d) => a + d.qty, 0);
  const roundUp = (n, p) => Math.max(p, Math.ceil(n / p) * p);

  /* ---- what to buy, and when: enough to last to the next delivery ---- */
  const chains = CHAINS.map(([sup, alt, store, pr, po, grns, why, only, extra], i) => ({ i, sup, alt, store, pr, po, grns, why, only: only ?? (() => true), ...(extra ?? {}) }));
  const opening = new Map();
  const orders = new Map(); // chain index -> [{code, qty, lot}]
  for (const it of INV_ITEMS) {
    const mine = chains.filter((c) => c.sup === it.supplier && c.store === it.store && c.grns.length && c.only(it.code));
    const lotDate = (c) => (c.grns.length > 1 && it.code.startsWith('DIA-') ? c.grns[1] : c.grns[0]);
    // An item only for one year is bought for that year only.
    const relevant = mine.filter((c) => !(it.code === 'DIA-2526') && !(it.code === 'DIA-2627' && lotDate(c) < '2026-01-01'));
    const firstGrn = relevant.length ? lotDate(relevant[0]) : AS_OF;
    const open = it.code === 'DIA-2627' ? 0 : demandIn(it.code, '2025-03-31', firstGrn) + (it.code === 'DIA-2526' ? 14 : it.min);
    opening.set(it.code, it.code === 'DIA-2627' ? 0 : roundUp(open + R.int(1, 3) * it.pack, it.pack));
    let stock = opening.get(it.code);
    let cursor = '2025-03-31';
    relevant.forEach((c, k) => {
      const g = lotDate(c);
      stock -= demandIn(it.code, cursor, g);
      cursor = g;
      const next = k + 1 < relevant.length ? lotDate(relevant[k + 1]) : null;
      const until = next ?? AS_OF;
      let need = demandIn(it.code, g, until) + it.min - stock;
      if (!next) need += Math.max(it.pack * R.int(1, 2), Math.round(demandIn(it.code, addDays(AS_OF, -60), AS_OF) / 4)); // a little in hand at the end
      if (need <= 0 && !(it.code === 'DIA-2627')) return;
      const qty = roundUp(Math.max(need, 1), it.pack);
      if (!orders.has(c.i)) orders.set(c.i, []);
      orders.get(c.i).push({ code: it.code, qty, lot: c.grns.indexOf(g) });
      stock += qty;
    });
  }
  for (const c of chains.filter((x) => x.fixed)) orders.set(c.i, Object.entries(c.fixed).map(([code, qty]) => ({ code, qty, lot: -1 })));

  // A few deliveries arrive with damaged goods: rejected, returned, short-closed.
  const rejectOn = new Map([[5, 'LAG-TTB'], [10, 'UNI-SWT'], [24, 'LAG-BKR']]);
  for (const c of chains) {
    const lines = orders.get(c.i);
    if (!lines?.length) continue;
    const year = c.po >= '2026-01-01' ? 2026 : 2025;
    const factor = year === 2026 ? 1.05 : 1;
    for (const l of lines) {
      const it = item.get(l.code);
      l.price = money(it.rate * factor);
      l.gst = it.gst;
      l.rejected = rejectOn.get(c.i) === l.code ? Math.max(1, Math.round(l.qty * 0.05)) : 0;
      l.ordered = l.qty + l.rejected;
    }
    const by = c.store === 'UNIF' ? 'accounts' : c.store === 'LAB' ? 'teacher' : c.store === 'SPRT' ? 'principal' : 'frontdesk';
    events.push({ kind: 'pr', date: officeDay(c.pr), ts: at(officeDay(c.pr), '11:05'), chain: c, by, lines, decision: 'approved', decideDate: officeDay(addDays(c.pr, 1)) });
    events.push({ kind: 'po', date: officeDay(c.po), ts: at(officeDay(c.po), '14:20'), chain: c, lines });
    c.grns.forEach((g, lot) => {
      const lotLines = lines.filter((l) => (c.grns.length > 1 ? l.lot === lot : true));
      if (!lotLines.length) return;
      events.push({ kind: 'grn', date: g, ts: at(g, '12:15'), chain: c, lot, lines: lotLines });
    });
  }
  // Requests that never became orders.
  events.push({ kind: 'pr', date: '2025-10-15', ts: at('2025-10-15', '11:40'), chain: { store: 'SPRT', why: 'Two complete cricket kits (pads, gloves, helmets) for the U-14 team' }, by: 'principal',
    lines: [{ code: 'SPT-BAT', ordered: 2 }, { code: 'SPT-CBL', ordered: 6 }], decision: 'rejected', decideDate: '2025-10-17', decisionNotes: 'Sports budget for 2025-26 is used up — raise again in April with the season plan.' });
  events.push({ kind: 'pr', date: '2026-07-21', ts: at('2026-07-21', '11:40'), chain: { store: 'LAB', why: 'Extra beakers and flasks for the new Grade 9 section' }, by: 'teacher',
    lines: [{ code: 'LAG-BKR', ordered: 24 }, { code: 'LAG-FLK', ordered: 12 }], decision: 'rejected', decideDate: '2026-07-23', decisionNotes: 'Current stock covers both sections — re-check after the half-yearly practicals.' });
  events.push({ kind: 'pr', date: '2026-10-27', ts: at('2026-10-27', '11:40'), chain: { store: 'MAIN', why: 'Chart paper, sketch pens and decoration material for the Science Exhibition (21 Nov)' }, by: 'teacher',
    lines: [{ code: 'STA-A4', ordered: 10 }, { code: 'STA-GLU', ordered: 4 }, { code: 'STA-TAP', ordered: 4 }], decision: 'pending' });

  events.sort((a, b) => a.ts.localeCompare(b.ts));

  // Replay: no store may go below zero at any moment.
  const stock = new Map();
  const key = (code, store) => `${code}|${store}`;
  for (const it of INV_ITEMS) stock.set(key(it.code, it.store), opening.get(it.code));
  const errors = [];
  const move = (code, store, n, why) => {
    const k = key(code, store);
    const v = (stock.get(k) ?? 0) + n;
    if (v < -1e-9) errors.push(`${why}: ${code} at ${store} would go to ${v}`);
    stock.set(k, v);
  };
  for (const e of events) {
    if (e.kind === 'sale') for (const [c, n] of e.lines) move(c, 'UNIF', -n, `sale ${e.date}`);
    if (e.kind === 'salesReturn') for (const [c, n] of e.lines) move(c, 'UNIF', n, `return ${e.date}`);
    if (e.kind === 'issue') for (const [c, n] of e.lines) move(c, e.store, -n, `issue ${e.date}`);
    if (e.kind === 'transfer') for (const [c, n] of e.lines) {
      move(c, e.from, -n, `transfer ${e.date}`);
      move(c, e.to, n, `transfer ${e.date}`);
    }
    if (e.kind === 'grn') for (const l of e.lines) move(l.code, e.chain.store, l.ordered - l.rejected, `grn ${e.date}`);
    if (e.kind === 'adjust') {
      if (e.lines === 'DIARY') {
        const left = stock.get(key('DIA-2526', 'UNIF'));
        e.lines = left > 0 ? [['DIA-2526', -left]] : [];
      }
      for (const [c, n] of e.lines) move(c, e.store, n, `adjust ${e.date}`);
    }
  }
  return { events: events.filter((e) => e.kind !== 'adjust' || e.lines.length), opening, finalStock: stock, errors, officeDay };
}

/* -------------------------------------------------------------------------- */
/* Inventory: running the plan                                                 */
/* -------------------------------------------------------------------------- */

/** This school's inventory history, cleared so a half-finished run can be redone. */
async function wipeInventoryHistory(sid) {
  const ids = async (table) => (await selectAll(`ids ${table}`, () => db.from(table).select('id').eq('school_id', sid).order('id'))).map((r) => r.id);
  const del = async (table, col = 'school_id', values = null) => {
    if (values) {
      for (let i = 0; i < values.length; i += 200) await q(`wipe ${table}`, () => db.from(table).delete().in(col, values.slice(i, i + 200)));
    } else await q(`wipe ${table}`, () => db.from(table).delete().eq('school_id', sid));
  };
  await del('inventory_stock_transactions');
  await del('inventory_sales_order_items');
  await del('inventory_sales_orders');
  await del('inventory_return_items');
  await del('inventory_returns');
  await del('inventory_issue_items');
  await del('inventory_issues');
  await del('inventory_adjustment_items');
  await del('inventory_adjustments');
  await del('inventory_transfer_items');
  await del('inventory_transfers');
  await del('inventory_purchase_return_items', 'return_id', await ids('inventory_purchase_returns'));
  await del('inventory_purchase_returns');
  await del('inventory_purchase_bill_items', 'bill_id', await ids('inventory_purchase_bills'));
  await del('inventory_purchase_bills');
  await del('inventory_purchase_grn_items', 'grn_id', await ids('inventory_purchase_grns'));
  await del('inventory_purchase_grns');
  await del('inventory_purchase_order_items', 'purchase_order_id', await ids('inventory_purchase_orders'));
  await del('inventory_purchase_orders');
  await del('inventory_quotation_items', 'quotation_id', await ids('inventory_quotations'));
  await del('inventory_quotations');
  await del('inventory_purchase_requirement_items', 'requirement_id', await ids('inventory_purchase_requirements'));
  await del('inventory_purchase_requirements');
  await del('inventory_purchase_request_items');
  await del('inventory_purchase_requests');
  for (const t of ['inventory_po_sequences', 'inventory_purchase_request_sequences', 'inventory_transfer_sequences']) await del(t);
}

async function inventoryHistory(ctx, refs, supplier) {
  banner('inventory — two years of stock movement');
  const sid = ctx.schoolId;
  const houses = await q('houses', () => db.from('houses').select('id, name').eq('school_id', sid));
  const houseName = (id) => houses.find((h) => h.id === id)?.name ?? null;
  const plan = planInventory(ctx, houseName);
  const { officeDay } = plan;
  if (plan.errors.length) {
    console.error(plan.errors.slice(0, 15).join('\n'));
    throw new Error(`the inventory plan would take ${plan.errors.length} stock line(s) negative; nothing written`);
  }
  const count = (k) => plan.events.filter((e) => e.kind === k).length;
  console.log(`✓ plan: ${count('sale')} counter sales, ${count('salesReturn')} exchanges, ${count('issue')} issues, ${count('po')} purchase orders, ${count('grn')} goods receipts, ${count('adjust')} adjustments, ${count('transfer')} transfers`);
  if (DRY) return plan;

  // Done already? The last planned document is the pending Science Exhibition request.
  const { count: saleCount } = await db.from('inventory_sales_orders').select('id', { count: 'exact', head: true }).eq('school_id', sid);
  const { count: pendingPr } = await db.from('inventory_purchase_requests').select('id', { count: 'exact', head: true }).eq('school_id', sid).eq('status', 'pending');
  const { count: ledger } = await db.from('inventory_stock_transactions').select('id', { count: 'exact', head: true }).eq('school_id', sid).lt('created_at', ts(addDays(AS_OF, 1), '00:00'));
  const { count: ledgerAll } = await db.from('inventory_stock_transactions').select('id', { count: 'exact', head: true }).eq('school_id', sid);
  if (process.env.REDO_INVENTORY !== '1' && saleCount === count('sale') && pendingPr === 1 && ledger === ledgerAll && ledgerAll > 0) {
    console.log('· inventory history already complete');
    return plan;
  }
  if (saleCount || ledgerAll) {
    console.log('· clearing a half-finished inventory run for this school');
    await wipeInventoryHistory(sid);
  }

  // The store opening stock on go-live day, and its rates.
  const mapping = await q('item stores', () => db.from('inventory_item_stores').select('id, item_id, store_id').eq('school_id', sid));
  const haveMap = new Map(mapping.map((m) => [`${m.item_id}|${m.store_id}`, m]));
  const newMaps = [];
  for (const it of INV_ITEMS) {
    const row = {
      school_id: sid, item_id: refs.itemId(it.code), store_id: refs.storeId(it.store), opening_qty: plan.opening.get(it.code), opening_rate: it.rate,
      reorder_level: it.min, reorder_qty: Math.max(it.pack, Math.round((it.max - it.min) / 2)), is_active: true,
      batch_no: it.shelf ? `B${pad(R2(it.code), 4)}` : null, expiry_date: it.shelf ? addDays(INV_GO_LIVE, it.shelf - 120) : null,
      created_at: ts('2025-03-31', '17:00'),
    };
    const have = haveMap.get(`${row.item_id}|${row.store_id}`);
    if (!have) newMaps.push(row);
    else await q('opening', () => db.from('inventory_item_stores').update({ opening_qty: row.opening_qty, opening_rate: row.opening_rate }).eq('id', have.id));
  }
  if (newMaps.length) await insertMany('inventory_item_stores', newMaps, { select: null });
  // Transfers created mappings in other stores last time; they start from zero.
  for (const it of INV_ITEMS) await q('rate', () => db.from('inventory_items').update({ purchase_rate: it.rate }).eq('id', refs.itemId(it.code)));
  console.log(`✓ opening stock on ${INV_GO_LIVE} for ${INV_ITEMS.length} items`);

  // The Principal is the one login whose role may open Inventory (can_access); the
  // stores in-charges have no login of their own, so store-side work is hers.
  let inv = await signedIn('principal');
  const login = { principal: ctx.logins.principal, accounts: ctx.logins.accounts, frontdesk: ctx.logins.frontdesk, teacher: ctx.logins.teacher };
  const storeUser = login.principal;
  const n = { pr: 2025000, req: 1000, quo: 1000, grn: 1000, bill: 1000, rtv: 1000, iss: 1000, so: 1000, sr: 1000, adj: 1000 };
  const prSeq = { 2025: 0, 2026: 0 };
  const poSeq = { 2025: 0, 2026: 0 };
  const docs = new Map(); // chain index -> { requirement, quotation, po, poItems, grns: [] }
  const refTs = new Map(); // ledger reference id -> timestamp
  const transferReason = new Map(); // the RPC's ledger reason -> { ts, reason with the final number }
  const issuer = (k) => login[k] ?? null;

  // Counter sales go in first, as pending orders; each is processed at its moment below.
  const saleEvents = plan.events.filter((e) => e.kind === 'sale');
  saleEvents.forEach((e) => {
    e.number = `SO-${++n.so}`;
    e.total = money(e.lines.reduce((a, [c, qn]) => a + qn * INV_ITEMS.find((x) => x.code === c).sell, 0));
  });
  const soRows = saleEvents.map((e) => {
    const s = e.student;
    const recent = e.date >= '2026-10-01';
    const partial = recent && e.total > 3000 && R3(e.number) < 0.3;
    return {
      school_id: sid, store_id: refs.storeId('UNIF'), customer_id: null, order_number: e.number, status: 'pending', total_amount: e.total,
      paid_amount: partial ? money(Math.floor(e.total / 2 / 100) * 100) : e.total, payment_status: partial ? 'partial' : 'paid', delivery_status: 'delivered', sales_type: 'offline',
      notes: `${s.first_name} ${s.last_name ?? ''} (${s.admission_no}), ${s.class_name}${s.section ? ` ${s.section}` : ''}${e.exchange ? ' — size exchange' : ''}`,
      created_by: storeUser, created_at: e.ts,
    };
  });
  const insertedSo = await insertMany('inventory_sales_orders', soRows, { select: 'id, order_number' });
  const soId = new Map(insertedSo.map((r) => [r.order_number, r.id]));
  const soItems = [];
  for (const e of saleEvents) {
    e.id = soId.get(e.number);
    for (const [c, qn] of e.lines) {
      const price = INV_ITEMS.find((x) => x.code === c).sell;
      soItems.push({ school_id: sid, order_id: e.id, item_id: refs.itemId(c), quantity: qn, unit_price: price, total_price: money(qn * price), created_at: e.ts });
    }
  }
  await insertMany('inventory_sales_order_items', soItems, { select: null });
  console.log(`✓ ${saleEvents.length} counter sales recorded (${soItems.length} lines)`);

  const call = async (label, fn) => {
    try {
      return await q(label, () => fn(inv));
    } catch (error) {
      if (inv.userId !== login.principal && /permission|row-level|not allowed|denied/i.test(error.message)) {
        console.log(`· the Accountant login may not do "${label}"; continuing as the Principal`);
        inv = await signedIn('principal');
        return q(label, () => fn(inv));
      }
      throw error;
    }
  };

  let steps = 0;
  const started = Date.now();
  for (const e of plan.events) {
    steps++;
    if (steps % 200 === 0) console.log(`  · ${steps}/${plan.events.length} — at ${e.date} (${Math.round((Date.now() - started) / 1000)}s)`);
    const store = (code) => refs.storeId(code);
    if (e.kind === 'sale') {
      await call(`sale ${e.number}`, (c) => c.rpc('inventory_process_sales_order', { p_order_id: e.id }));
      refTs.set(e.id, e.ts);
    } else if (e.kind === 'salesReturn') {
      const total = money(e.lines.reduce((a, [c, qn]) => a + qn * INV_ITEMS.find((x) => x.code === c).sell, 0));
      const ret = await q('return', () => db.from('inventory_returns').insert({
        school_id: sid, store_id: store('UNIF'), original_transaction_id: e.sale.id, original_transaction_type: 'sales_order', return_number: `SR-${++n.sr}`,
        status: 'pending', reason: e.reason, total_amount: total, created_by: storeUser, created_at: e.ts,
      }).select('id').single());
      await q('return items', () => db.from('inventory_return_items').insert(e.lines.map(([c, qn]) => {
        const price = INV_ITEMS.find((x) => x.code === c).sell;
        return { school_id: sid, return_id: ret.id, item_id: refs.itemId(c), quantity: qn, unit_price: price, total_price: money(qn * price), created_at: e.ts };
      })));
      await call('process return', (c) => c.rpc('inventory_process_return', { p_return_id: ret.id }));
      refTs.set(ret.id, e.ts);
    } else if (e.kind === 'issue') {
      const iss = await q('issue', () => db.from('inventory_issues').insert({
        school_id: sid, store_id: store(e.store), requester_id: issuer(e.by), issue_number: `ISS-${++n.iss}`, status: 'pending',
        reason: e.reason, notes: e.notes, created_by: storeUser, created_at: e.ts,
      }).select('id').single());
      await q('issue items', () => db.from('inventory_issue_items').insert(e.lines.map(([c, qn]) => ({ school_id: sid, issue_id: iss.id, item_id: refs.itemId(c), quantity: qn, created_at: e.ts }))));
      await call('process issue', (c) => c.rpc('inventory_process_issue', { p_issue_id: iss.id }));
      refTs.set(iss.id, e.ts);
    } else if (e.kind === 'adjust') {
      const id = await call('adjustment', (c) => c.rpc('inventory_submit_adjustment', {
        p_store_id: store(e.store), p_type: e.type, p_reason: e.reason, p_date: e.date, p_notes: null, p_reference: e.type === 'Counting Difference' ? 'Stock count 2025-26' : null,
        p_items: e.lines.map(([c, qn]) => ({ item_id: refs.itemId(c), quantity: qn })),
      }));
      await q('date adjustment', () => db.from('inventory_adjustments').update({ adjustment_number: `ADJ-${++n.adj}`, created_at: e.ts }).eq('id', id));
      await q('date adjustment items', () => db.from('inventory_adjustment_items').update({ created_at: e.ts }).eq('adjustment_id', id));
      refTs.set(id, e.ts);
    } else if (e.kind === 'transfer') {
      const id = await call('transfer', (c) => c.rpc('inventory_create_item_transfer', {
        p_from_store_id: store(e.from), p_to_store_id: store(e.to), p_transfer_date: e.date, p_priority: 'normal', p_notes: e.notes, p_status: 'pending',
        p_items: e.lines.map(([c, qn]) => ({ item_id: refs.itemId(c), quantity: qn, unit: INV_ITEMS.find((x) => x.code === c).uom })),
      }));
      for (const action of ['approve', 'dispatch', 'complete']) await call(`transfer ${action}`, (c) => c.rpc('inventory_transition_item_transfer', { p_id: id, p_action: action }));
      const t = await q('transfer row', () => db.from('inventory_transfers').select('transfer_number').eq('id', id).single());
      const plus = (m) => new Date(new Date(e.ts).getTime() + m * 60e3).toISOString();
      const year = e.date.slice(0, 4);
      const num = `TRANSFER-${year}-${pad(plan.events.filter((x) => x.kind === 'transfer' && x.date.slice(0, 4) === year && x.ts <= e.ts).length, 5)}`;
      await q('date transfer', () => db.from('inventory_transfers').update({
        transfer_number: num, created_at: e.ts, submitted_at: e.ts, approved_at: plus(25), approved_by: login.principal, in_transit_at: plus(40), completed_at: plus(65),
      }).eq('id', id));
      await q('date transfer items', () => db.from('inventory_transfer_items').update({ created_at: e.ts }).eq('transfer_id', id));
      transferReason.set(`Transfer ${t.transfer_number}`, { ts: plus(65), reason: `Transfer ${num}` });
    } else if (e.kind === 'pr') {
      const year = Number(e.date.slice(0, 4));
      const id = await call('purchase request', (c) => c.rpc('inventory_create_purchase_request', {
        p_store_id: store(e.chain.store), p_notes: e.chain.why, p_items: e.lines.map((l) => ({ item_id: refs.itemId(l.code), quantity: l.ordered })),
      }));
      const code = `PR-${year}-${pad(++prSeq[year], 5)}`;
      await q('date request', () => db.from('inventory_purchase_requests').update({
        code, requested_by: issuer(e.by), created_at: e.ts, status: e.decision,
        decided_by: e.decision === 'pending' ? null : login.principal,
        decided_at: e.decision === 'pending' ? null : ts(e.decideDate, '10:30'),
        decision_notes: e.decision === 'pending' ? null : e.decisionNotes ?? 'Approved — proceed with quotations.',
      }).eq('id', id));
      await q('date request items', () => db.from('inventory_purchase_request_items').update({ created_at: e.ts }).eq('request_id', id));
      if (e.chain.i === undefined) continue;
      // The approved request becomes a requirement, and the requirement goes out for quotes.
      const c = e.chain;
      const d = { grns: [] };
      docs.set(c.i, d);
      const reqDate = officeDay(addDays(e.date, 1));
      d.requirement = await q('requirement', () => db.from('inventory_purchase_requirements').insert({
        school_id: sid, store_id: store(c.store), requirement_number: `REQ-${++n.req}`, requester_id: issuer(e.by), expected_date: c.grns[0] ?? c.expected,
        reason: c.why, status: c.grns.length ? 'fulfilled' : 'approved', created_at: ts(reqDate, '12:00'),
      }).select('id').single());
      await q('requirement items', () => db.from('inventory_purchase_requirement_items').insert(e.lines.map((l) => ({ requirement_id: d.requirement.id, item_id: refs.itemId(l.code), quantity: l.ordered, created_at: ts(reqDate, '12:00') }))));
      const quoteDate = officeDay(addDays(reqDate, 1));
      for (const [key, markup] of [[c.sup, 1], ...(c.alt ? [[c.alt, 1 + (R3(`${c.i}`) * 0.08 + 0.04)]] : [])]) {
        const lines = e.lines.map((l) => {
          const price = money(l.price * markup);
          const pre = l.ordered * price;
          return { item_id: refs.itemId(l.code), quantity: l.ordered, unit_price: price, tax_rate: l.gst, discount_amount: 0, total_price: money(pre * (1 + l.gst / 100)) };
        });
        const subtotal = money(lines.reduce((a, l) => a + l.quantity * l.unit_price, 0));
        const tax = money(lines.reduce((a, l) => a + l.total_price, 0) - subtotal);
        const quo = await q('quotation', () => db.from('inventory_quotations').insert({
          school_id: sid, requirement_id: d.requirement.id, supplier_id: supplier(key), quotation_number: `QUO-${++n.quo}`, valid_until: addDays(quoteDate, 30),
          subtotal, tax, discount: 0, total: money(subtotal + tax), status: key === c.sup ? 'selected' : 'rejected', created_at: ts(quoteDate, '15:00'),
        }).select('id').single());
        await q('quotation items', () => db.from('inventory_quotation_items').insert(lines.map((l) => ({ ...l, quotation_id: quo.id, created_at: ts(quoteDate, '15:00') }))));
        if (key === c.sup) d.quotation = quo;
      }
    } else if (e.kind === 'po') {
      const c = e.chain;
      const d = docs.get(c.i);
      const year = Number(e.date.slice(0, 4));
      const id = await call('purchase order', (cl) => cl.rpc('inventory_create_purchase_order', {
        p_store_id: store(c.store), p_supplier_id: supplier(c.sup), p_quotation_id: d.quotation.id, p_requirement_id: d.requirement.id,
        p_expected_delivery_date: c.grns[0] ?? c.expected, p_payment_terms: '30 days from invoice', p_delivery_terms: `Door delivery to the ${STORES.find((s) => s[0] === c.store)[1]}`,
        p_reference_number: null, p_currency: 'INR', p_notes: c.why,
        p_items: e.lines.map((l) => ({ item_id: refs.itemId(l.code), ordered_quantity: l.ordered, unit_price: l.price, tax_rate: l.gst, discount_amount: 0 })),
        p_shipping: 0,
      }));
      await q('date po', () => db.from('inventory_purchase_orders').update({ order_number: `PO-${year}-${pad(++poSeq[year], 5)}`, status: 'approved', created_by: storeUser, created_at: e.ts }).eq('id', id));
      d.po = { id };
      d.poItems = await q('po items', () => db.from('inventory_purchase_order_items').select('id, item_id, ordered_quantity, unit_price, tax_rate').eq('purchase_order_id', id));
      await q('date po items', () => db.from('inventory_purchase_order_items').update({ created_at: e.ts }).eq('purchase_order_id', id));
    } else if (e.kind === 'grn') {
      const c = e.chain;
      const d = docs.get(c.i);
      const grn = await q('grn', () => db.from('inventory_purchase_grns').insert({
        school_id: sid, store_id: store(c.store), purchase_order_id: d.po.id, supplier_id: supplier(c.sup), grn_number: `GRN-${++n.grn}`,
        received_by: storeUser, supplier_challan_number: `DC/${e.date.slice(2, 4)}/${pad(1000 + n.grn * 7 % 900, 4)}`,
        notes: e.lines.some((l) => l.rejected) ? 'Part of the consignment rejected on inspection — see the purchase return.' : 'Received in full and checked against the order.',
        status: 'draft', created_at: e.ts,
      }).select('id, grn_number').single());
      const gLines = e.lines.map((l) => {
        const poi = d.poItems.find((x) => x.item_id === refs.itemId(l.code));
        return { grn_id: grn.id, item_id: refs.itemId(l.code), purchase_order_item_id: poi.id, received_quantity: l.ordered, accepted_quantity: l.ordered - l.rejected, rejected_quantity: l.rejected, unit_price: l.price, created_at: e.ts };
      });
      const insertedG = await q('grn items', () => db.from('inventory_purchase_grn_items').insert(gLines).select('id, item_id, rejected_quantity, unit_price'));
      await call('process grn', (cl) => cl.rpc('inventory_process_grn', { p_grn_id: grn.id }));
      refTs.set(grn.id, e.ts);
      d.grns.push(grn.id);
      // The bill against this receipt.
      const billDate = officeDay(addDays(e.date, R4(grn.grn_number, 0, 3)));
      const accepted = e.lines.map((l) => ({ code: l.code, qty: l.ordered - l.rejected, price: l.price, gst: l.gst }));
      const subtotal = money(accepted.reduce((a, l) => a + l.qty * l.price, 0));
      const tax = money(accepted.reduce((a, l) => a + (l.qty * l.price * l.gst) / 100, 0));
      const due = addDays(billDate, 30);
      // Older bills are settled; September's are still being paid down.
      const status = due < '2026-10-05' ? 'paid' : billDate >= '2026-09-07' ? 'pending_payment' : 'partially_paid';
      const bill = await q('bill', () => db.from('inventory_purchase_bills').insert({
        school_id: sid, purchase_order_id: d.po.id, grn_id: grn.id, supplier_id: supplier(c.sup), bill_number: `PUR-${++n.bill}`,
        supplier_invoice_number: `${SUPPLIERS[c.sup][0].split(' ').map((w) => w[0]).join('').replace(/[^A-Z]/g, '')}/${billDate.slice(2, 4)}-${pad(Number(billDate.slice(2, 4)) + 1, 2)}/${pad(300 + n.bill * 13 % 700, 4)}`,
        bill_date: billDate, due_date: due, subtotal, tax, discount: 0, additional_charges: 0, total: money(subtotal + tax), status, created_at: ts(billDate, '16:10'),
      }).select('id').single());
      await q('bill items', () => db.from('inventory_purchase_bill_items').insert(accepted.map((l) => ({
        bill_id: bill.id, item_id: refs.itemId(l.code), quantity: l.qty, unit_price: l.price, tax_rate: l.gst, discount_amount: 0, total_price: money(l.qty * l.price * (1 + l.gst / 100)), created_at: ts(billDate, '16:10'),
      }))));
      // Damaged goods go back to the supplier; the order is closed short.
      const rejected = insertedG.filter((g) => Number(g.rejected_quantity) > 0);
      if (rejected.length) {
        const rtv = await q('purchase return', () => db.from('inventory_purchase_returns').insert({
          school_id: sid, store_id: store(c.store), purchase_order_id: d.po.id, grn_id: grn.id, supplier_id: supplier(c.sup), return_number: `RTV-${++n.rtv}`,
          reason: 'Damaged in transit — rejected at the goods receipt inspection.', returned_by: storeUser, status: 'processed', created_at: ts(officeDay(addDays(e.date, 1)), '11:00'),
        }).select('id').single());
        await q('purchase return items', () => db.from('inventory_purchase_return_items').insert(rejected.map((g) => ({
          return_id: rtv.id, item_id: g.item_id, grn_item_id: g.id, returned_quantity: g.rejected_quantity, unit_price: g.unit_price, created_at: ts(officeDay(addDays(e.date, 1)), '11:00'),
        }))));
      }
      const last = c.grns.length - 1 === e.lot || c.grns.length === 1;
      if (last) {
        await q('close po', () => db.from('inventory_purchase_orders').update({
          status: 'completed', ...(rejected.length ? { notes: `${c.why}. Short-closed: damaged units returned to the supplier against a credit note.` } : {}),
        }).eq('id', d.po.id));
      }
      await q('date grn', () => db.from('inventory_purchase_grns').update({ created_at: e.ts }).eq('id', grn.id));
    }
  }

  // The number sequences the RPCs keep, set to where this history leaves them.
  await q('po seq', () => db.from('inventory_po_sequences').delete().eq('school_id', sid));
  await q('pr seq', () => db.from('inventory_purchase_request_sequences').delete().eq('school_id', sid));
  await q('tr seq', () => db.from('inventory_transfer_sequences').delete().eq('school_id', sid));
  const trCount = (y) => plan.events.filter((x) => x.kind === 'transfer' && x.date.startsWith(y)).length;
  await insertMany('inventory_po_sequences', ['2025', '2026'].map((y) => ({ school_id: sid, year_label: y, next_number: poSeq[y] + 1 })), { select: null });
  await insertMany('inventory_purchase_request_sequences', ['2025', '2026'].map((y) => ({ school_id: sid, year_label: y, next_number: prSeq[y] + 1 })), { select: null });
  await insertMany('inventory_transfer_sequences', ['2025', '2026'].map((y) => ({ school_id: sid, year_label: y, next_number: trCount(y) + 1 })), { select: null });

  // Every ledger row to the moment its document happened.
  const rows = await selectAll('ledger', () => db.from('inventory_stock_transactions').select('*').eq('school_id', sid).order('id'));
  const out = [];
  for (const r of rows) {
    let when = r.reference_id ? refTs.get(r.reference_id) : null;
    let reason = r.reason;
    const tr = transferReason.get(r.reason);
    if (tr) {
      when = tr.ts;
      reason = tr.reason;
    }
    if (when) out.push({ ...r, created_at: when, reason });
  }
  await upsertRows('inventory_stock_transactions', out);
  console.log(`✓ ${out.length} of ${rows.length} ledger rows dated`);

  // Barcodes for everything sold at the counter.
  const counter = INV_ITEMS.filter((it) => it.sell).map((it) => refs.itemId(it.code));
  const { data: bc, error: bcErr } = await inv.rpc('inventory_generate_item_barcodes', { p_item_ids: counter, p_force: false });
  if (bcErr) console.log(`· barcodes skipped: ${bcErr.message}`);
  else await q('date barcode events', () => db.from('inventory_barcode_events').update({ created_at: ts('2025-03-29', '12:00') }).eq('school_id', sid));
  void bc;

  // Size-wise stock on the variants, summing to what the ledger holds.
  const finalStock = await q('stock', () => db.from('inventory_current_stock').select('item_id, store_id, quantity').eq('school_id', sid).eq('store_id', refs.storeId('UNIF')));
  for (const it of INV_ITEMS.filter((x) => x.sizes || x.attr)) {
    const values = it.sizes ?? it.attr[1];
    const total = Math.max(0, Math.round(Number(finalStock.find((s) => s.item_id === refs.itemId(it.code))?.quantity ?? 0)));
    const mid = (values.length - 1) / 2;
    const w = values.map((_, i) => Math.exp(-((i - mid) ** 2) / (2 * (values.length / 4) ** 2)));
    const sum = w.reduce((a, b) => a + b, 0);
    const alloc = w.map((x) => Math.floor((total * x) / sum));
    let left = total - alloc.reduce((a, b) => a + b, 0);
    for (let i = Math.floor(mid); left > 0; i = (i + 1) % values.length, left--) alloc[i]++;
    for (let i = 0; i < values.length; i++) {
      const sku = `${it.code}-${values[i].split(' ')[0].replace(/[^A-Za-z0-9]/g, '').toUpperCase()}`;
      await q('variant stock', () => db.from('inventory_item_variants').update({ stock: alloc[i] }).eq('school_id', sid).eq('sku', sku));
    }
  }
  console.log(`✓ inventory history done in ${Math.round((Date.now() - started) / 1000)}s`);
  return plan;
}

// Deterministic small numbers from a string, for the odd detail that needs no RNG stream.
function R3(s) {
  return rng(`r3-${s}`)();
}
function R4(s, lo, hi) {
  return rng(`r4-${s}`).int(lo, hi);
}
function R2(s) {
  return rng(`r2-${s}`).int(1000, 9999);
}

/* ========================================================================== */
/*                               FIXED ASSETS                                  */
/* ========================================================================== */

const ASSET_CATEGORIES = [
  ['IT', 'IT Equipment', 'Computers, printers, network and CCTV', 0.25],
  ['AV', 'Audio-Visual Equipment', 'Interactive panels, projectors, PA systems', 0.2],
  ['VEH', 'Vehicles', 'School buses and van', 0.12],
  ['LAB', 'Laboratory Equipment', 'Microscopes, balances, fume cupboard', 0.12],
  ['FUR', 'Furniture & Fixtures', 'Tables, chairs, racks, almirahs, safes', 0.1],
  ['ELE', 'Electrical Installations', 'Generator, air-conditioners, water purifiers', 0.12],
  ['SPT', 'Sports & Playground Equipment', 'Fixed sports equipment', 0.15],
  ['MUS', 'Musical Instruments', 'Music room and school band', 0.12],
  ['OFF', 'Office Equipment', 'Counting machine, shredder, biometric device', 0.15],
];
const ASSET_LOCATIONS = [
  ["Principal's Office", 'Admin Block, first floor'], ['Administrative Office', 'Admin Block, ground floor'], ['Accounts Office', 'Admin Block, ground floor'],
  ['Front Office', 'Reception'], ['Staff Room', 'Senior Block, ground floor'], ['Server Room', 'Admin Block, first floor'], ['Computer Lab', 'Senior Block, second floor'],
  ['Science Laboratory', 'Science Block, first floor'], ['Main Library', 'Senior Block, first floor'], ['Junior Library', 'Primary Block, ground floor'],
  ['Music & Activity Room', 'Primary Block, first floor'], ['Assembly Hall', 'Ground floor, central'], ['Sports Room', 'Pavilion'], ['Playground', 'Outdoor'],
  ['Medical Room', 'Admin Block, ground floor'], ['Generator Room', 'Behind the Admin Block'], ['Transport Yard', 'Rear gate'],
  ['Classroom — Grade 6 A', 'Senior Block'], ['Classroom — Grade 7 A', 'Senior Block'], ['Classroom — Grade 8 A', 'Senior Block'],
  ['Classroom — Grade 9 A', 'Senior Block'], ['Classroom — Grade 10 A', 'Senior Block'], ['Classroom — Grade 10 B', 'Senior Block'],
  ['School Bus 1', 'KA-05 route — Jayanagar / JP Nagar'], ['School Bus 2', 'KA-05 route — BTM / HSR Layout'], ['School Bus 3', 'Route — Banashankari / Uttarahalli'], ['School Van', 'Route — Bannerghatta Road'],
];

// [category, name, location, purchased, cost, serial prefix|null, custodian, condition, status, count]
const A = (cat, name, location, purchased, cost, serial, custodian = null, condition = 'good', status = 'active', count = 1) => ({ cat, name, location, purchased, cost, serial, custodian, condition, status, count });
const ASSETS = [
  A('VEH', 'School Bus — Tata Starbus 40-seater', 'Transport Yard', '2016-05-20', 2150000, 'MAT448', null, 'fair'),
  A('VEH', 'School Bus — Ashok Leyland Lynx 36-seater', 'Transport Yard', '2019-04-12', 2480000, 'MB1LYN', null, 'good'),
  A('VEH', 'School Bus — Eicher Skyline Pro 40-seater', 'Transport Yard', '2022-05-30', 2950000, 'MC2SKY', null, 'good'),
  A('VEH', 'School Van — Tata Winger 13-seater', 'Transport Yard', '2020-02-14', 1450000, 'MAT624', null, 'good'),
  ...['School Bus 1', 'School Bus 2', 'School Bus 3', 'School Van'].map((l) => A('IT', `GPS Tracker — ${l}`, l, '2023-06-12', 6500, 'GT06N')),
  ...['School Bus 1', 'School Bus 2', 'School Bus 3', 'School Van'].map((l) => A('IT', `In-bus CCTV Camera — ${l}`, l, '2024-05-20', 8900, 'MDVR4')),
  A('IT', 'Desktop Computer — Dell OptiPlex 3000', 'Computer Lab', '2023-05-25', 42500, 'DL3000', null, 'good', 'active', 16),
  A('IT', "Laptop — HP ProBook 440 (Principal)", "Principal's Office", '2024-06-10', 68000, 'HPPB44', 'principal', 'good'),
  A('IT', 'Laptop — Lenovo ThinkPad E14 (Accounts)', 'Accounts Office', '2023-04-18', 58000, 'LNE14', 'accounts', 'good'),
  A('IT', 'Desktop Computer — Front Office', 'Front Office', '2022-07-05', 45000, 'DL7090', 'frontdesk', 'good'),
  A('IT', 'Laser Printer — HP LaserJet Pro M126nw', 'Administrative Office', '2021-08-16', 18500, 'HPM126'),
  A('IT', 'Laser Printer — HP LaserJet Pro M126nw', 'Accounts Office', '2022-01-10', 18500, 'HPM126', 'accounts'),
  A('IT', 'Network Switch & Wi-Fi Router', 'Server Room', '2022-06-01', 24000, 'TPL24G'),
  A('IT', 'CCTV System — 16-channel NVR with 16 cameras', 'Server Room', '2022-03-15', 135000, 'HKNVR16'),
  A('IT', 'Online UPS — 3 kVA with battery bank', 'Server Room', '2021-11-20', 62000, 'APC3K'),
  A('OFF', 'Photocopier — Canon imageRUNNER 2006N', 'Administrative Office', '2021-02-08', 78000, 'CNIR20', null, 'fair'),
  A('OFF', 'Biometric Attendance Terminal', 'Front Office', '2022-06-20', 14500, 'ESSLX9', 'frontdesk'),
  A('OFF', 'Currency Counting Machine', 'Accounts Office', '2020-04-03', 9800, 'GDB100', 'accounts'),
  A('OFF', 'Paper Shredder', 'Accounts Office', '2023-01-12', 8500, 'KBS120', 'accounts'),
  A('AV', 'Interactive Flat Panel 65" — Grade 9 A', 'Classroom — Grade 9 A', '2025-06-18', 185000, 'IFP65'),
  A('AV', 'Interactive Flat Panel 65" — Grade 10 A', 'Classroom — Grade 10 A', '2025-06-18', 185000, 'IFP65'),
  A('AV', 'Interactive Flat Panel 65" — Grade 10 B', 'Classroom — Grade 10 B', '2025-06-18', 185000, 'IFP65'),
  A('AV', 'Interactive Flat Panel 65" — Grade 6 A', 'Classroom — Grade 6 A', '2026-06-16', 179000, 'IFP65', null, 'new'),
  A('AV', 'Interactive Flat Panel 65" — Grade 7 A', 'Classroom — Grade 7 A', '2026-06-16', 179000, 'IFP65', null, 'new'),
  A('AV', 'Interactive Flat Panel 65" — Grade 8 A', 'Classroom — Grade 8 A', '2026-06-16', 179000, 'IFP65', 'teacher', 'new'),
  A('AV', 'Projector — Epson EB-X51', 'Science Laboratory', '2019-07-22', 42000, 'EPX51'),
  A('AV', 'Projector — Epson EB-X51', 'Assembly Hall', '2019-07-22', 42000, 'EPX51'),
  A('AV', 'Public Address System — Ahuja 120 W', 'Assembly Hall', '2018-06-11', 68000, 'AHJ120'),
  A('AV', 'Projector — Epson EB-S41 (old)', 'Assembly Hall', '2014-06-20', 36000, 'EPS41', null, 'poor', 'disposed'),
  A('AV', 'Digital Camera — Canon EOS 1500D', 'Administrative Office', '2019-11-05', 32000, 'CN1500', null, 'good', 'lost'),
  A('LAB', 'Compound Microscope (Monocular)', 'Science Laboratory', '2018-06-25', 9800, 'CMM40', null, 'good', 'active', 6),
  A('LAB', 'Physical Balance with Weight Box', 'Science Laboratory', '2017-07-10', 14500, 'PB250', null, 'good', 'active', 2),
  A('LAB', 'Fume Cupboard', 'Science Laboratory', '2016-05-15', 85000, null, null, 'fair'),
  A('LAB', 'Laboratory Refrigerator — 190 L', 'Science Laboratory', '2020-01-28', 24000, 'GDJ190'),
  A('LAB', 'Water Distillation Unit — Stainless Steel', 'Science Laboratory', '2017-08-04', 32000, 'WDU4L'),
  A('FUR', "Principal's Table and Chair Set", "Principal's Office", '2015-06-01', 45000, null, 'principal', 'fair'),
  A('FUR', 'Staff Room Conference Table (12-seater)', 'Staff Room', '2016-05-20', 38000, null, null, 'fair'),
  A('FUR', 'Steel Almirah — Godrej Storwel', 'Administrative Office', '2014-06-10', 18500, null),
  A('FUR', 'Steel Almirah — Godrej Storwel', 'Accounts Office', '2014-06-10', 18500, null, 'accounts'),
  A('FUR', 'Steel Almirah — Godrej Storwel', 'Staff Room', '2017-06-05', 18500, null),
  A('FUR', 'Steel Almirah — Godrej Storwel', 'Main Library', '2017-06-05', 18500, null),
  A('FUR', 'Library Steel Racks (set of 8)', 'Main Library', '2013-06-15', 96000, null, null, 'fair'),
  A('FUR', 'Junior Library Low Shelves and Reading Tables', 'Junior Library', '2018-05-28', 54000, null),
  A('FUR', 'Laboratory Work Benches (set of 6)', 'Science Laboratory', '2016-05-15', 120000, null, null, 'fair'),
  A('FUR', 'Computer Tables and Chairs (set of 20)', 'Computer Lab', '2023-05-20', 110000, null),
  A('FUR', 'Assembly Hall Chairs (set of 200)', 'Assembly Hall', '2019-01-15', 240000, null),
  A('FUR', 'Fireproof Safe — Godrej', 'Accounts Office', '2015-04-20', 42000, 'GDSAFE', 'accounts'),
  A('ELE', 'Diesel Generator — Kirloskar 25 kVA', 'Generator Room', '2017-04-10', 420000, 'KOEL25'),
  A('ELE', 'RO Water Purifier — 50 LPH', 'Senior Block', '2021-06-14', 28000, 'RO50'),
  A('ELE', 'RO Water Purifier — 50 LPH', 'Primary Block', '2022-06-20', 28000, 'RO50'),
  A('ELE', 'RO Water Purifier — 25 LPH', 'Staff Room', '2024-04-15', 18000, 'RO25'),
  A('ELE', 'Split Air-Conditioner 1.5 T', "Principal's Office", '2020-03-30', 42000, 'VLT15', 'principal'),
  A('ELE', 'Split Air-Conditioner 1.5 T', 'Server Room', '2021-11-22', 42000, 'VLT15'),
  A('ELE', 'Split Air-Conditioner 2 T', 'Computer Lab', '2023-05-24', 56000, 'VLT20'),
  A('SPT', 'Table Tennis Table — Stag', 'Sports Room', '2019-07-08', 32000, null),
  A('SPT', 'Basketball Poles with Backboards (pair)', 'Playground', '2015-07-01', 85000, null, null, 'fair'),
  A('SPT', 'Badminton Net Posts (pair)', 'Playground', '2018-07-02', 12000, null),
  A('MUS', 'Harmonium — Scale Changer', 'Music & Activity Room', '2016-06-20', 16000, null, null, 'fair'),
  A('MUS', 'Tabla Set', 'Music & Activity Room', '2017-06-15', 9500, null),
  A('MUS', 'Keyboard — Yamaha PSR-E373', 'Music & Activity Room', '2022-06-08', 19500, 'YPSR37'),
  A('MUS', 'School Band Drum Set', 'Music & Activity Room', '2018-11-12', 48000, null),
];

// The 2025-26 year-end physical verification and what it found.
const VERIFY_ON = '2026-03-23';
const FINDINGS = {
  'Projector — Epson EB-X51#1': { location: 'Assembly Hall', note: 'Found in the Assembly Hall — moved for the Annual Day rehearsals and not returned.', resolve: 'Moved back to the Science Laboratory on 27 March.' },
  'Laptop — Lenovo ThinkPad E14 (Accounts)#1': { custodian: 'frontdesk', note: 'In use at the front office for admissions.', resolve: null },
  'Compound Microscope (Monocular)#4': { condition: 'damaged', note: 'Objective lens cracked; fine-focus knob loose.', resolve: null },
  'Desktop Computer — Dell OptiPlex 3000#9': { tag: 'DS1/2023/0O19', note: 'Asset label reprinted with a typo.', resolve: 'Correct label printed and fixed on 26 March.' },
  'Online UPS — 3 kVA with battery bank#1': { serial: 'APC3K-RB-22871', note: 'Battery bank replaced under warranty; new serial on the unit.', resolve: 'Register to carry the new serial — vendor replacement note filed.' },
  'Steel Almirah — Godrej Storwel#3': { location: 'Medical Room', note: 'Shifted to the Medical Room for first-aid stock.', resolve: null },
};

async function fixedAssets(ctx) {
  banner('fixed assets');
  const sid = ctx.schoolId;
  const setup = ts('2025-03-27', '11:00');
  const cats = await ensureByKey('asset_categories', sid, ASSET_CATEGORIES.map(([, name, description]) => ({ school_id: sid, name, description, created_at: setup })), (r) => r.name);
  const locs = await ensureByKey('asset_locations', sid, ASSET_LOCATIONS.map(([name, description]) => ({ school_id: sid, name, description, created_at: setup })), (r) => r.name);
  const login = { principal: ctx.logins.principal, accounts: ctx.logins.accounts, frontdesk: ctx.logins.frontdesk, teacher: ctx.logins.teacher };
  const rate = Object.fromEntries(ASSET_CATEGORIES.map(([code, , , r]) => [code, r]));

  const planned = [];
  const seqByCat = {};
  const occurrence = {}; // the n-th unit of a name, across rows — four almirahs are #1..#4
  for (const a of ASSETS) {
    for (let i = 1; i <= a.count; i++) {
      seqByCat[a.cat] = (seqByCat[a.cat] ?? 0) + 1;
      occurrence[a.name] = (occurrence[a.name] ?? 0) + 1;
      const n = seqByCat[a.cat];
      const r = rng(`${ctx.school.code}-asset-${a.name}-${i}`);
      const years = daysBetween(a.purchased, AS_OF) / 365;
      const value = a.status === 'disposed' || a.status === 'lost' ? 0 : money(Math.max(a.cost * 0.05, a.cost * (1 - rate[a.cat] * years)));
      planned.push({
        key: `${a.name}#${occurrence[a.name]}`,
        school_id: sid,
        asset_code: `FA-${a.cat}-${pad(n, 3)}`,
        asset_name: a.count > 1 ? `${a.name} — ${a.location === 'Computer Lab' ? `CL-${pad(i, 2)}` : `#${i}`}` : a.name,
        category_id: cats.get(ASSET_CATEGORIES.find((c) => c[0] === a.cat)[1])?.id ?? null,
        serial_number: a.serial ? `${a.serial}${r.int(100000, 999999)}` : null,
        asset_tag: `DS1/${a.purchased.slice(0, 4)}/${pad(planned.length + 1, 4)}`,
        purchase_date: a.purchased,
        purchase_cost: a.cost,
        current_book_value: value,
        location_id: locs.get(a.location)?.id ?? null,
        custodian_id: a.custodian ? login[a.custodian] : null,
        condition: a.cat === 'IT' && a.name.startsWith('Desktop Computer — Dell') && i === 14 ? 'poor' : a.condition,
        status: a.cat === 'IT' && a.name.startsWith('Desktop Computer — Dell') && i === 14 ? 'under_repair' : a.status,
        created_at: ts(a.purchased < '2025-03-27' ? '2025-03-27' : a.purchased, '16:00'),
      });
    }
  }
  if (DRY) {
    console.log(`✓ plan: ${planned.length} assets`);
    return;
  }
  const { count: verified } = await db.from('asset_verifications').select('id', { count: 'exact', head: true }).eq('school_id', sid);
  const existing = await q('assets', () => db.from('fixed_assets').select('id, asset_code').eq('school_id', sid));
  const toVerify = planned.filter((p) => p.purchase_date < VERIFY_ON && p.status !== 'disposed' && p.status !== 'lost');
  if (process.env.REDO_ASSETS !== '1' && verified && verified >= toVerify.length && existing.length === planned.length) {
    console.log(`· ${planned.length} assets and the year-end verification already in place`);
    return;
  }
  if (existing.length || verified) {
    console.log('· clearing a half-finished asset run for this school');
    const vids = (await q('verifications', () => db.from('asset_verifications').select('id').eq('school_id', sid))).map((v) => v.id);
    for (let i = 0; i < vids.length; i += 200) await q('wipe discrepancies', () => db.from('asset_verification_discrepancies').delete().in('verification_id', vids.slice(i, i + 200)));
    await q('wipe verifications', () => db.from('asset_verifications').delete().eq('school_id', sid));
    await q('wipe assets', () => db.from('fixed_assets').delete().eq('school_id', sid));
  }
  const inserted = await insertMany('fixed_assets', planned.map(({ key, ...row }) => row), { select: 'id, asset_code' });
  const idOf = new Map(inserted.map((r) => [r.asset_code, r.id]));
  console.log(`✓ ${inserted.length} assets on the register`);

  // The year-end physical verification, asset by asset, through the product's RPC.
  const client = await signedIn('principal');
  const order = [...toVerify].sort((a, b) => a.asset_code.localeCompare(b.asset_code));
  let k = 0;
  for (const p of order) {
    const f = FINDINGS[p.key] ?? {};
    const id = await q(`verify ${p.asset_code}`, () => client.rpc('inventory_create_asset_verification', {
      p_fixed_asset_id: idOf.get(p.asset_code),
      p_verification_type: 'annual',
      p_observed_location_id: f.location ? locs.get(f.location).id : p.location_id,
      p_observed_custodian_id: f.custodian ? login[f.custodian] : p.custodian_id,
      p_observed_serial_number: f.serial ?? p.serial_number,
      p_observed_asset_tag: f.tag ?? p.asset_tag,
      p_observed_condition: f.condition ?? p.condition,
      p_notes: f.note ?? 'Verified in place.',
    }));
    const day = addDays(VERIFY_ON, Math.floor(k / 30));
    const when = ts(day, hms(toSecs('10:00') + (k % 30) * 420));
    k++;
    await q('date verification', () => db.from('asset_verifications').update({ verification_date: when, created_at: when }).eq('id', id));
    await q('date discrepancy', () => db.from('asset_verification_discrepancies').update({
      created_at: when,
      description: f.note ?? null,
      ...(f.resolve ? { status: 'resolved', resolved_by: login.principal, resolved_at: ts(addDays(day, 3), '12:30'), resolution_notes: f.resolve } : {}),
    }).eq('verification_id', id));
    // A resolved location goes back where it belongs.
    if (f.resolve && f.location) await q('move back', () => db.from('fixed_assets').update({ location_id: p.location_id }).eq('id', idOf.get(p.asset_code)));
    if (f.resolve && f.tag) await q('relabel', () => db.from('fixed_assets').update({ asset_tag: p.asset_tag }).eq('id', idOf.get(p.asset_code)));
  }
  console.log(`✓ year-end verification ${VERIFY_ON}: ${order.length} assets checked, ${Object.keys(FINDINGS).length} with discrepancies`);
}

/* ========================================================================== */
/*                                  REPORT                                     */
/* ========================================================================== */

async function report(ctx) {
  banner('verification');
  const sid = ctx.schoolId;
  const c = async (table, extra = (x) => x) => {
    const { count, error } = await extra(db.from(table).select('*', { count: 'exact', head: true }).eq('school_id', sid));
    return error ? `ERR ${error.message}` : count;
  };
  const tables = [
    'libraries', 'library_categories', 'library_book_types', 'library_languages', 'library_publishers', 'library_authors', 'library_locations',
    'library_membership_types', 'library_books', 'library_book_authors', 'library_book_subjects', 'library_book_copies', 'library_members',
    'library_loans', 'library_transactions', 'library_reservations', 'library_fine_waivers', 'library_digital_resources',
    'library_purchase_requests', 'library_purchase_orders', 'library_purchase_grns', 'library_stock_verification_sessions',
    'library_stock_verification_scans', 'library_stock_verification_discrepancies', 'library_notification_log',
    'inventory_stores', 'inventory_categories', 'inventory_sub_categories', 'inventory_items', 'inventory_item_variants', 'inventory_suppliers',
    'inventory_item_stores', 'inventory_purchase_requests', 'inventory_purchase_requirements', 'inventory_quotations', 'inventory_purchase_orders',
    'inventory_purchase_grns', 'inventory_purchase_bills', 'inventory_purchase_returns', 'inventory_issues', 'inventory_sales_orders',
    'inventory_returns', 'inventory_adjustments', 'inventory_transfers', 'inventory_stock_transactions', 'inventory_kits',
    'asset_categories', 'asset_locations', 'fixed_assets', 'asset_verifications', 'asset_verification_discrepancies',
    'procurement_approvers', 'procurement_auto_numbering', 'procurement_purchase_config', 'procurement_transaction_dates',
  ];
  for (const t of tables) console.log(`  ${t.padEnd(44)} ${await c(t)}`);
  const y1 = (q2) => q2.lt('issued_at', ts('2026-04-01', '00:00'));
  const y2 = (q2) => q2.gte('issued_at', ts('2026-04-01', '00:00'));
  console.log(`  loans by year: 2025-26 ${await c('library_loans', y1)}, 2026-27 ${await c('library_loans', y2)}; on loan now ${await c('vw_library_loans', (x) => x.eq('status', 'issued'))}, overdue ${await c('vw_library_loans', (x) => x.eq('is_overdue', true))}`);
  const fines = await selectAll('fines', () => db.from('vw_library_loans').select('fine_amount, fine_paid, fine_waived, fine_outstanding').eq('school_id', sid).gt('fine_amount', 0).order('id'));
  const sum = (k) => fines.reduce((a, f) => a + Number(f[k]), 0);
  console.log(`  fines (vw_library_loans): ${fines.length} loans, charged ₹${sum('fine_amount')}, paid ₹${sum('fine_paid')}, waived ₹${sum('fine_waived')}, outstanding ₹${sum('fine_outstanding')}`);
  const after = await c('library_transactions', (x) => x.gt('occurred_at', ts(addDays(AS_OF, 1), '00:00')));
  const loansAfter = await c('library_loans', (x) => x.gt('issued_at', ts(addDays(AS_OF, 1), '00:00')));
  const ledgerAfter = await c('inventory_stock_transactions', (x) => x.gt('created_at', ts(addDays(AS_OF, 1), '00:00')));
  console.log(`  dated after ${AS_OF}: library txns ${after}, loans ${loansAfter}, stock ledger ${ledgerAfter}`);
  const negative = await c('inventory_current_stock', (x) => x.lt('quantity', 0));
  const status = await selectAll('stock status', () => db.from('vw_inventory_stock_status').select('status, stock_value').eq('school_id', sid).order('item_id'));
  const byStatus = {};
  for (const s of status) byStatus[s.status] = (byStatus[s.status] ?? 0) + 1;
  console.log(`  stock: ${status.length} item-store lines ${JSON.stringify(byStatus)}, value ₹${Math.round(status.reduce((a, s) => a + Number(s.stock_value ?? 0), 0))}, negative lines ${negative}`);
  const settings = await q('notif', () => db.from('library_notification_settings').select('*').eq('school_id', sid).maybeSingle());
  const outbox = await c('message_outbox');
  console.log(`  library notifications: ${settings ? Object.entries(settings).filter(([k, v]) => k.endsWith('_enabled') || k.startsWith('channel_')).map(([k, v]) => `${k}=${v}`).join(' ') : 'NO ROW'}`);
  console.log(`  message_outbox rows for this school: ${outbox}; library_notification_log: ${await c('library_notification_log')}`);
}

/* ========================================================================== */

async function main() {
  const ctx = await loadContext();
  console.log(`Library, stores and assets for ${ctx.school.code} (${ctx.school.name}), up to ${AS_OF}${DRY ? ' — DRY RUN' : ''}`);
  const librarian = ctx.staff.find((s) => s.designation === 'Librarian');
  const refs = { librarianProfile: librarian?.profile_id ?? null };
  refs.supplier = DRY ? (k) => `dry-sup-${k}` : await ensureSuppliers(ctx);

  if (wants('library')) {
    const M = await libraryMasters(ctx);
    const cat = await libraryCatalogue(ctx, M);
    const members = await libraryMembers(ctx, M);
    if (!DRY) await libraryDigital(ctx);
    await libraryCirculation(ctx, M, cat, members, refs);
  }
  if (wants('inventory')) {
    await procurementSettings(ctx);
    const inv = await inventoryMasters(ctx, refs.supplier);
    await inventoryHistory(ctx, inv, refs.supplier);
  }
  if (wants('assets')) await fixedAssets(ctx);
  if (!DRY) await report(ctx);
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
