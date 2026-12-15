import type { Option } from '@/components/shared/form-fields';

/**
 * Curated pick-lists for tenant configuration.
 *
 * Deliberately short rather than exhaustive: the full IANA database is 600
 * entries and a school administrator scrolling for their own timezone is a
 * worse experience than a list covering the regions this product ships to.
 * Anything missing is a one-line addition here.
 */

export const TIMEZONE_OPTIONS: Option[] = [
  { value: 'Asia/Kolkata', label: 'India — Asia/Kolkata (GMT+5:30)' },
  { value: 'Asia/Dubai', label: 'UAE — Asia/Dubai (GMT+4)' },
  { value: 'Asia/Karachi', label: 'Pakistan — Asia/Karachi (GMT+5)' },
  { value: 'Asia/Dhaka', label: 'Bangladesh — Asia/Dhaka (GMT+6)' },
  { value: 'Asia/Kathmandu', label: 'Nepal — Asia/Kathmandu (GMT+5:45)' },
  { value: 'Asia/Colombo', label: 'Sri Lanka — Asia/Colombo (GMT+5:30)' },
  { value: 'Asia/Singapore', label: 'Singapore — Asia/Singapore (GMT+8)' },
  { value: 'Africa/Nairobi', label: 'Kenya — Africa/Nairobi (GMT+3)' },
  { value: 'Europe/London', label: 'UK — Europe/London (GMT+0/+1)' },
  { value: 'America/New_York', label: 'US East — America/New_York' },
  { value: 'UTC', label: 'UTC' },
];

export const LOCALE_OPTIONS: Option[] = [
  { value: 'en-IN', label: 'English (India)' },
  { value: 'en-GB', label: 'English (UK)' },
  { value: 'en-US', label: 'English (US)' },
  { value: 'hi-IN', label: 'हिन्दी (India)' },
  { value: 'mr-IN', label: 'मराठी (India)' },
  { value: 'ta-IN', label: 'தமிழ் (India)' },
  { value: 'te-IN', label: 'తెలుగు (India)' },
  { value: 'kn-IN', label: 'ಕನ್ನಡ (India)' },
  { value: 'gu-IN', label: 'ગુજરાતી (India)' },
  { value: 'bn-IN', label: 'বাংলা (India)' },
  { value: 'ar-AE', label: 'العربية (UAE)' },
];

export const CURRENCY_OPTIONS: Option[] = [
  { value: 'INR', label: 'Indian Rupee (₹)' },
  { value: 'AED', label: 'UAE Dirham (د.إ)' },
  { value: 'PKR', label: 'Pakistani Rupee (₨)' },
  { value: 'BDT', label: 'Bangladeshi Taka (৳)' },
  { value: 'NPR', label: 'Nepalese Rupee (रू)' },
  { value: 'LKR', label: 'Sri Lankan Rupee (රු)' },
  { value: 'USD', label: 'US Dollar ($)' },
  { value: 'GBP', label: 'Pound Sterling (£)' },
  { value: 'EUR', label: 'Euro (€)' },
];

/** Symbol applied automatically when the currency changes. */
export const CURRENCY_SYMBOLS: Record<string, string> = {
  INR: '₹',
  AED: 'د.إ',
  PKR: '₨',
  BDT: '৳',
  NPR: 'रू',
  LKR: 'රු',
  USD: '$',
  GBP: '£',
  EUR: '€',
};

export const DATE_FORMAT_OPTIONS: Option[] = [
  { value: 'dd/MM/yyyy', label: '31/07/2026 — dd/MM/yyyy' },
  { value: 'dd-MM-yyyy', label: '31-07-2026 — dd-MM-yyyy' },
  { value: 'MM/dd/yyyy', label: '07/31/2026 — MM/dd/yyyy' },
  { value: 'yyyy-MM-dd', label: '2026-07-31 — yyyy-MM-dd' },
  { value: 'dd MMM yyyy', label: '31 Jul 2026 — dd MMM yyyy' },
];

export const WEEK_START_OPTIONS: Option[] = [
  { value: '1', label: 'Monday' },
  { value: '0', label: 'Sunday' },
  { value: '6', label: 'Saturday' },
];

export const MONTH_OPTIONS: Option[] = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
].map((label, index) => ({ value: String(index + 1), label }));

/**
 * Optional modules moved to `features/settings/modules.ts`.
 *
 * `FEATURE_TOGGLES` was a key, a label and a sentence — which is everything
 * needed to draw a switch and nothing at all needed to act on one. The
 * catalogue that replaced it carries each module's PAGES, which is the missing
 * relationship that had left these switches saving a column nobody read.
 */

/**
 * Theme presets offered alongside the free-form colour picker.
 *
 * VisionBitz leads because it is the shell's own `--primary` to the hex — a
 * school that never opens this screen should not be running colours the
 * application around it has stopped using. The old navy default is saved as
 * "no choice" (see PREVIOUS_DEFAULT_PRIMARIES), so the navy offered here is the
 * VisionBitz frame navy instead.
 */
export const THEME_PRESETS: { label: string; primary: string; accent: string }[] = [
  { label: 'VisionBitz', primary: '#1b76b8', accent: '#2971c6' },
  { label: 'Navy', primary: '#0c3558', accent: '#2971c6' },
  { label: 'Emerald', primary: '#007f53', accent: '#2971c6' },
  { label: 'Indigo', primary: '#4f46e5', accent: '#0ea5e9' },
  { label: 'Rose', primary: '#e11d48', accent: '#f97316' },
  { label: 'Violet', primary: '#7c3aed', accent: '#d946ef' },
  { label: 'Slate', primary: '#334155', accent: '#0891b2' },
  { label: 'Amber', primary: '#d97706', accent: '#ca8a04' },
];
