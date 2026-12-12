"""The SchoolRadar sales-desk deck, as data.

One list of slides, rendered twice — once to HTML (which Chrome prints to PDF)
and once to PowerPoint. Keeping the words in one place is what stops the two
files drifting apart after the first edit.

The copy is deliberately plain. A head teacher reads it once, in a meeting,
without a glossary: short sentences, no "seamless", no "empower", and every
number on it is one somebody could check.
"""

BRAND = {
    "ink": "0C241C",        # near-black with the brand hue in it
    "deep": "0B5F46",       # the dark green of the app's hero band
    "brand": "0F9D6E",      # emerald — the product's own primary
    "brand_dk": "0A7B55",
    "lime": "7BD63C",       # the bright half of the logo gradient
    "blue": "1565C0",       # the cool half of the logo gradient
    "amber": "E8940C",
    "rose": "D1495B",
    "paper": "FFFFFF",
    "wash": "F3F8F5",       # page background
    "wash2": "E7F1EC",
    "line": "D6E5DD",
    "muted": "526F63",
}

FOOT = "EduOrbiq  ·  www.schoolradar.in  ·  info@schoolradar.in"

SLIDES = [
    # ── 1 ────────────────────────────────────────────────────────────────────
    {
        "type": "cover",
        "kicker": "School management platform",
        "title": "One place to run\nyour whole school",
        "sub": "Admissions, attendance, fees, exams, transport and payroll — all in one "
               "system. And an app that gives every parent their own window into it.",
        "chips": ["Your data stays yours", "Parent app included", "Set up in days, not months"],
        "shot": "win-overview.png",
    },

    # ── 2 ────────────────────────────────────────────────────────────────────
    {
        "type": "cards",
        "kicker": "The problem",
        "title": "How most schools run today",
        "mascot": 150,
        "lead": "Nothing here is anybody's fault. It is what happens when the school's "
                "record lives in six different places.",
        "cards": [
            {"tag": "01", "tone": "rose", "title": "Registers and spreadsheets",
             "body": "Attendance in a book. Fees in one sheet. Marks in another. "
                     "When two of them disagree, somebody has to decide which is right."},
            {"tag": "02", "tone": "amber", "title": "The office phone never stops",
             "body": "What is the fee? When does the bus come? What did my child score? "
                     "Every answer costs a clerk ten minutes."},
            {"tag": "03", "tone": "blue", "title": "Dues are chased by hand",
             "body": "Somebody writes out the defaulter list each month. Some families "
                     "get called twice and some are never called at all."},
            {"tag": "04", "tone": "brand", "title": "Nobody knows what was sent",
             "body": "A notice goes out on WhatsApp. There is no record of who received "
                     "it, who read it, or who never got it."},
        ],
    },

    # ── 3 ────────────────────────────────────────────────────────────────────
    {
        "type": "statement",
        "kicker": "What SchoolRadar is",
        "title": "One record. Everybody looking\nat the same thing.",
        "mascot": 168,
        "body": [
            "Your office, your teachers and your parents all work on the same record.",
            "A teacher marks a child absent at 9 am and the parent knows by 9.05. "
            "The counter takes a fee and the receipt is already on the parent's phone. "
            "Nobody re-types anything, so nothing disagrees.",
        ],
        "flow": ["A teacher marks the register", "The office sees it", "The parent is told",
                 "It lands on the report card"],
        "pillars": [
            {"title": "For the office", "body": "Admissions, fees, staff, payroll, stores and reports — on screens built for the work, not spreadsheets with a login."},
            {"title": "For teachers", "body": "Mark the register, enter marks, approve leave. From a computer or from a phone, in under a minute."},
            {"title": "For parents", "body": "Attendance, fees, results, the bus and a line to the class teacher. In their own app, free."},
        ],
    },

    # ── 4 ────────────────────────────────────────────────────────────────────
    {
        "type": "proof",
        "kicker": "In numbers",
        "title": "What you are buying",
        "mascot": 172,
        "figures": [
            {"value": "16", "label": "Modules",
             "note": "From admissions to payroll. One login opens all of them."},
            {"value": "550+", "label": "Working screens",
             "note": "Real screens your staff work in — not reports bolted onto a spreadsheet."},
            {"value": "1", "label": "App, two workspaces",
             "note": "Parents and staff use the same app. Each sees only their own side."},
            {"value": "100%", "label": "Your own data",
             "note": "No other school on SchoolRadar can read a single row of yours."},
        ],
    },

    # ── 5 ────────────────────────────────────────────────────────────────────
    {
        "type": "hero",
        "kicker": "The School Overview",
        "title": "The whole school on one screen",
        "shot": "win-overview-top.png",
        "points": [
            "Students on the roll, staff, fees collected and fees still due — live, not last month's report.",
            "Forty-three panels from every module. Drag them, resize them, switch off the ones you do not want.",
            "Each head teacher arranges it their own way and it stays that way.",
        ],
    },

    # ── 6 ────────────────────────────────────────────────────────────────────
    {
        "type": "grid",
        "kicker": "The menu",
        "title": "Everything the school does, in one place",
        "lead": "One login opens every one of these. What a person can open is decided by their role.",
        "modules": [
            ("admission", "Admission Desk", "Enquiry to joined student"),
            ("students", "Student Hub", "Every student and their family"),
            ("attendance", "Attendance Register", "Children and staff, daily"),
            ("fees", "Fee Counter", "Bills, receipts, dues, online pay"),
            ("exams", "Examinations", "Marks, grades and report cards"),
            ("transport", "Transport Yard", "Buses, routes, stops, fares"),
            ("communication", "SMS & Notices", "SMS, email, app and WhatsApp"),
            ("chat", "Chat Room", "Office, teachers and parents"),
            ("staff", "Staff Room", "Records, leave and logins"),
            ("payroll", "Payroll Office", "Salary, runs and payslips"),
            ("front-office", "Front Desk", "Visitors, calls and gate passes"),
            ("library", "Library", "Books, issues and fines"),
            ("inventory", "Inventory Store", "Stock and who has what"),
            ("purchases", "Purchases", "Requests, orders and bills"),
            ("transactions", "Transactions", "Money in and money out"),
            ("health", "Health & Medical", "Clinic visits and conditions"),
        ],
    },

    # ── 7-15: the module tour ────────────────────────────────────────────────
    {
        "type": "feature",
        "kicker": "Admission Desk",
        "title": "From the first enquiry\nto a joined student",
        "lead": "Every enquiry for the year on one list, each showing the step it has reached. "
                "Your staff work one step at a time instead of searching a register.",
        "points": [
            "Four steps — enquiry, application, test, confirmed — each with its own count",
            "An online admission form on your own web address — you choose the dates it is open",
            "Tells you if the applicant already has a brother or sister in the school",
            "Application fee, documents and entrance test all on the same row",
        ],
        "shot": "win-admission.png",
    },
    {
        "type": "feature",
        "kicker": "Student Hub",
        "title": "Every student, and\neverything kept about them",
        "lead": "One list for the year. Filter it by class, section or status. Open a student "
                "and you have their family, documents and full history.",
        "points": [
            "Brothers and sisters, ID cards, letters and transfer certificates",
            "Upload many students at once, and move the whole school up a class each year",
            "When a student leaves, they stop appearing in the registers",
            "A photo view, for when a face is quicker than a name",
        ],
        "shot": "win-students.png",
        "flip": True,
    },
    {
        "type": "feature",
        "kicker": "Attendance Register",
        "title": "A register a teacher can\nfinish before the bell",
        "lead": "Everyone starts marked present. The teacher taps only the children who are "
                "away, then saves. Those parents are told the same morning.",
        "points": [
            "Mark quickly, or in detail for late, leave and a remark",
            "Staff attendance and fingerprint machines on the same register",
            "Today's leave requests shown beside the class, approved or still waiting",
            "A monthly register, and the percentage that goes on the report card",
        ],
        "shot": "win-attendance.png",
    },
    {
        "type": "feature",
        "kicker": "Fee Counter",
        "title": "Find the student, take\nthe money, print a receipt",
        "lead": "The counter is one search box. Type a name, an admission number or a "
                "parent's name. Open the student and every fee they owe is on the screen.",
        "points": [
            "Part payments, discounts, cancelled amounts and old dues carried from last year",
            "One receipt can take cash, card and cheque together",
            "Parents can pay online, and it lands on the same fee account",
            "A receipt is never deleted — it is cancelled, and both names are kept",
        ],
        "shot": "win-collect.png",
        "flip": True,
    },
    {
        "type": "feature",
        "kicker": "Fees, the whole picture",
        "title": "What came in, from whom,\nand what is still owed",
        "lead": "Twenty-seven panels over the year's collection, and thirty-two reports "
                "behind them — from the day book to a full dues register.",
        "points": [
            "Collected today, last month, average receipt, late fees — each one live",
            "Challans awaiting payment and challans the bank will no longer accept",
            "Refunds, waivers and cancellations wait for a signature before they happen",
            "Every figure opens the list of receipts behind it",
        ],
        "shot": "win-fees.png",
    },
    {
        "type": "feature",
        "kicker": "Examinations",
        "title": "From setting an exam to\nhanding out report cards",
        "lead": "Each exam shows its term, the classes sitting it, what it is worth, how many "
                "marks are entered and the step it has reached — all on one row.",
        "points": [
            "Enter marks subject by subject, with approval before they are final",
            "Set your own grades, rank rules and pass rules per class and per exam",
            "Report cards you design yourself, down to the subject columns",
            "Publish to the parent app in one click, instead of emailing a PDF",
        ],
        "shot": "win-exams.png",
        "flip": True,
    },
    {
        "type": "feature",
        "kicker": "Transport Yard",
        "title": "Buses, stops and drivers —\nwith the fare on the fee bill",
        "lead": "Each stop has its own fare. Put a child on a stop and the fare is added to "
                "their fee bill. Change the stop later and only the payments still to come move.",
        "points": [
            "Buses, drivers and attenders, set per trip where they change",
            "Stop fares split across the instalments still to come",
            "Fuel and service records kept for every bus",
            "A fare a family has already paid cannot be changed quietly",
        ],
        "shot": "win-transport.png",
    },
    {
        "type": "feature",
        "kicker": "SMS & Notices",
        "title": "What the school sent,\nand whether it arrived",
        "lead": "Send notices to parents, students and staff. Each message shows how it went, "
                "who received it, and the result — delivered, read, or failed with the reason.",
        "points": [
            "Choose SMS, email, the app or WhatsApp for each message",
            "Ask for approval before a message goes out, if you want that",
            "Automatic alerts for an absence, a payment or a new result",
            "Email goes from your school's own address, not a shared one",
        ],
        "shot": "win-notices.png",
        "flip": True,
    },
    {
        "type": "feature",
        "kicker": "Library",
        "title": "Books out, fines, and what\nis overdue right now",
        "lead": "The book list, who has what, and what they owe. Overdue books and their "
                "fines sit at the top, so nobody has to run a report to find them.",
        "points": [
            "Books issued and returned, day by day across the last thirty days",
            "Fines building on books still out, and owed on books already back",
            "Books reserved and waiting to be collected",
            "Every copy accounted for, by where it is",
        ],
        "shot": "win-library.png",
    },

    # ── 16 ───────────────────────────────────────────────────────────────────
    {
        "type": "twoup",
        "kicker": "And the rest of the office",
        "title": "Payroll and the front desk",
        "panels": [
            {"title": "Payroll Office", "shot": "win-payroll.png",
             "body": "Monthly runs, salary structures and payslips. Attendance and approved "
                     "unpaid leave feed the day count on their own. A draft run can be "
                     "re-run as often as you like; locking freezes the figures."},
            {"title": "Front Desk", "shot": "win-frontdesk.png",
             "body": "Visitors, gate passes, phone calls and enquiries as they come in. "
                     "The desk knows who is on campus right now, who is past the time they "
                     "said they would leave, and who was refused entry before."},
        ],
    },

    # ── 17 ───────────────────────────────────────────────────────────────────
    {
        "type": "feature",
        "kicker": "The parent portal",
        "title": "The answer, before they\nring the office",
        "lead": "Every parent gets their own login. It shows their children and nobody "
                "else's — even if they have children in two schools that both use SchoolRadar.",
        "points": [
            "This month's attendance, exactly as the class teacher marked it",
            "Fees due and paid, with receipts that print",
            "Exam results and the report card, the minute the school publishes them",
            "The bus, its route and the stop — and a thread to the class teacher",
        ],
        "shot": "win-parent-home.png",
        "flip": True,
    },

    # ── the app ──────────────────────────────────────────────────────────────
    {
        "type": "app",
        "kicker": "The app",
        "title": "One app — parents on one side,\nstaff on the other",
        "lead": "Free on Android. The school issues the login; nobody signs themselves up.",
        "banner": "app-banner.png",
        "points": [
            "A parent sees their own children — fees, attendance, results, the bus, notices and a thread to the class teacher",
            "A member of staff marks the register, enters marks, works the approvals queue and takes a fee at the desk",
            "A teacher who is also a parent uses one login for both, and switches side without signing out",
            "Replies, results and alerts arrive as notifications, so the office does not have to ring round",
            "Chat carries photos, files and voice notes; a leave application carries its certificate",
            "Several logins live on one phone, and sign-in survives a dropped network",
        ],
        "facts": [
            ("Free", "For every parent and every member of staff. Not a paid add-on."),
            ("On Android", "On Google Play. One install, whichever side you are on."),
            ("No sign-up", "Accounts are created by the school, never by the public."),
            ("Demo mode", "Tap \u201cExplore with demo data\u201d and look before you sign in."),
        ],
    },

    # ── 18 ───────────────────────────────────────────────────────────────────
    {
        "type": "phones",
        "kicker": "The parent app",
        "title": "The school, in a parent's pocket",
        "lead": "Free on Android. The school issues the login — there is nothing for a "
                "parent to set up, and more than one child switches without signing out.",
        "shots": [
            ("ph-parent-home.png", "Home"),
            ("ph-parent-fees.png", "Fees — and pay online"),
            ("ph-parent-results.png", "Results"),
            ("ph-parent-attendance.png", "Attendance"),
            ("ph-parent-transport.png", "The bus"),
            ("ph-parent-chat.png", "Message the school"),
        ],
    },

    # ── 19 ───────────────────────────────────────────────────────────────────
    {
        "type": "phones",
        "kicker": "The staff app",
        "title": "And the same app for your staff",
        "lead": "A teacher who is also a parent uses one login for both. They pick a "
                "workspace after signing in, and both stay signed in on the phone.",
        "shots": [
            ("ph-staff-home.png", "What they can open"),
            ("ph-staff-attendance.png", "Mark the register"),
            ("ph-staff-counter.png", "Take a fee at the desk"),
            ("ph-staff-approvals.png", "Approvals waiting"),
        ],
        "wide": True,
    },

    # ── 20 ───────────────────────────────────────────────────────────────────
    {
        "type": "cards",
        "kicker": "Your data",
        "title": "One school cannot see another",
        "shot": "win-roles.png",
        "lead": "This is not a setting somebody can forget to switch on. It is how the "
                "database itself is built, and it is checked again on every page.",
        "cards": [
            {"tag": "01", "tone": "brand", "title": "Locked at the data itself",
             "body": "Every row carries the school it belongs to. A request that does not "
                     "say which school it is for gets nothing back — never another school's students."},
            {"tag": "02", "tone": "blue", "title": "Checked on every page",
             "body": "Each page checks your role on the server before it loads. If you are "
                     "not allowed in, the page is refused — not simply hidden from the menu."},
            {"tag": "03", "tone": "amber", "title": "Parents see only their children",
             "body": "A parent login shows that parent's own children and no one else's. "
                     "Pupil, parent and staff data is stored in India."},
        ],
        "foot": "The school owns its records. We hold them on the school's instruction, do not "
                "sell them, and never use them for advertising.",
    },

    # ── 21 ───────────────────────────────────────────────────────────────────
    {
        "type": "steps",
        "kicker": "Getting started",
        "title": "From signature to first register",
        "shot": "win-bulkupload.png",
        "lead": "We do the setting up. Your staff learn the screens they actually use, not all 550.",
        "steps": [
            {"n": "1", "title": "A walkthrough", "body": "Forty minutes on a call or at your school. You see the real system with real data — not slides."},
            {"n": "2", "title": "Your school is created", "body": "Classes, sections, subjects and the academic year. Your logo, your colours, your own web address."},
            {"n": "3", "title": "Your records come across", "body": "Students, staff and fee structures loaded from whatever you have now — a spreadsheet is enough."},
            {"n": "4", "title": "Logins go out", "body": "Staff accounts are minted in bulk. Parent logins are created by relation — one phone number, one login."},
            {"n": "5", "title": "Training, by role", "body": "The counter clerk learns the counter. The class teacher learns the register. An hour each."},
            {"n": "6", "title": "You go live", "body": "We stay on the phone through your first fee cycle and your first exam."},
        ],
    },

    # ── 22 ───────────────────────────────────────────────────────────────────
    {
        "type": "compare",
        "kicker": "Why schools choose us",
        "title": "What is different about SchoolRadar",
        "shot": "win-parent-home.png",
        "rows": [
            ("The parent app is included", "Not a paid add-on, not a cut-down version. Every parent in the school, free."),
            ("Email from your own address", "Notices leave from your school's address, which you verify. No shared sender, no spam folder."),
            ("The modules actually connect", "A stop fare lands on the fee bill. Unpaid leave lands on the payslip. Attendance lands on the report card."),
            ("Nothing is deleted quietly", "Receipts are cancelled, not removed. Approvals are signed. Every money decision keeps who did it and when."),
            ("Built for Indian schools", "Rupee formatting, Indian academic years, GST on the invoice, data stored in India."),
            ("You talk to the people who built it", "Two founders. The person who shows you the demo is the person you call afterwards."),
        ],
    },

    # ── 23 ───────────────────────────────────────────────────────────────────
    {
        "type": "pricing",
        "kicker": "Commercials",
        "title": "You pay for the children on the roll",
        "mascot": 150,
        "lead": "One simple basis. No module licences, no per-user charge, and the parent "
                "app costs nothing extra.",
        "terms": [
            {"title": "A rate per student", "body": "One agreed rate for each child on the roll. Every module, every screen and the app are inside it."},
            {"title": "A minimum roll", "body": "A floor we agree together, so a small school is quoted fairly and a growing one is not re-negotiated every term."},
            {"title": "You choose the cycle", "body": "Billed monthly, half-yearly or yearly — whichever suits how your school handles money."},
        ],
        "formula": "What you are invoiced  =  the larger of (children on the roll, the agreed minimum)  ×  the agreed rate",
        "notes": [
            "The roll is counted on the invoice date, so a child who left is not billed for.",
            "Terms are agreed once, written into the order, and then locked — the rate cannot drift.",
            "Invoices carry GST and your HSN/SAC. Payment terms are on the order.",
            "Setting up, loading your records and training your staff are part of going live.",
        ],
    },

    # ── 24 ───────────────────────────────────────────────────────────────────
    {
        "type": "close",
        "kicker": "Next step",
        "title": "See it with your own\nschool's data",
        "body": "Give us a class list and a fee structure. We will load it and show you your "
                "own school on the screen — not a demo of somebody else's.",
        "actions": [
            {"title": "Book a walkthrough", "body": "Forty minutes. On a call, or at your school."},
            {"title": "Try the app first", "body": "Install SchoolRadar and tap “Explore with demo data” — no login needed."},
        ],
        "contact": [
            ("Website", "www.schoolradar.in"),
            ("Email", "info@schoolradar.in"),
            ("Made by", "EduOrbiq"),
        ],
    },
]

TONE_COLOR = {
    "brand": BRAND["brand"],
    "blue": BRAND["blue"],
    "amber": BRAND["amber"],
    "rose": BRAND["rose"],
    "lime": BRAND["lime"],
}
