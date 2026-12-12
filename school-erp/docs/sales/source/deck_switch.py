"""The sales-desk deck for a school that ALREADY runs an ERP.

A different sale from the greenfield one. That school is not choosing between
paper and a system — it has one, it signed for it, and somebody on the
staff championed it. Listing features at them argues a case they already agree
with, so this deck argues the one they do not: that the platform was never the
problem. Support was. Adoption was. Being one school among a vendor's thousand
was.

The structure is the one the sales desk already pitches — twelve reasons, each
the same shape: a frustration they will recognise, what it costs them, and what
we do instead. Claims and their qualifiers are carried over verbatim from
`Final Demo - Existing.pptx`; the service promises are the desk's to make, not
this file's to invent.

Shares BRAND, FOOT and the renderers with `deck.py` — one design system, two
arguments.
"""

from deck import BRAND, FOOT  # noqa: F401  (re-exported for the renderers)

TITLE = "SchoolRadar — Already using an ERP?"

SLIDES = [
    # ── 1 ────────────────────────────────────────────────────────────────────
    {
        "type": "cover",
        "kicker": "A better ERP experience",
        "title": "Already using an ERP?\nYou can expect more.",
        "sub": "The system itself is rarely what schools complain about. It is the help "
               "afterwards — who answers, how fast, and whether anybody ever checks "
               "that your staff are actually using what you pay for.",
        "chips": ["A support person who knows you", "Visits, not just calls",
                  "Your brand, not ours"],
        "shot": "win-overview.png",
    },

    # ── 2 ────────────────────────────────────────────────────────────────────
    {
        "type": "statement",
        "kicker": "Who is behind SchoolRadar",
        "title": "Meet EduOrbiq.",
        "mascot": 168,
        "body": [
            "World-class technology. Within everyone's reach.",
            "Schools of every size deserve reliable digital tools, a strong identity, "
            "and a team that stays involved long after the system goes live. That last "
            "part is the one most schools find missing.",
        ],
        "flow": ["We build the platform", "We set your school up",
                 "We train your staff", "We keep visiting"],
        "pillars": [
            {"title": "Quality", "body": "Advanced features, made approachable. A clerk should not need training to use a screen twice."},
            {"title": "Access", "body": "Technology within reach of more schools, priced on the children you actually have."},
            {"title": "Service", "body": "People who stay involved — the person who demonstrates it is the person you call afterwards."},
        ],
    },

    # ── 3 ────────────────────────────────────────────────────────────────────
    {
        "type": "hero",
        "kicker": "The platform",
        "title": "One connected school workspace",
        "shot": "win-overview-top.png",
        "points": [
            "Not another collection of screens — admin, academics and operations on one record that agrees with itself.",
            "Students on the roll, staff, fees collected and fees still due, live rather than as last month's report.",
            "Role-based: what a person can open is decided by their job, and refused on the server if it is not theirs.",
        ],
    },

    # ── 4 ────────────────────────────────────────────────────────────────────
    {
        "type": "grid",
        "kicker": "What is already available",
        "title": "Sixteen modules. One system.",
        "lead": "Built for the work school teams do every day. No module is a separate "
                "licence, and one login opens all of them.",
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

    # ── 5 ────────────────────────────────────────────────────────────────────
    {
        "type": "cards",
        "kicker": "The real question",
        "title": "Your ERP is running. Is it working for you?",
        "shot": "win-overview.png",
        "lead": "Changing ERP should settle everyday frustrations, not create a new set. "
                "Three questions worth asking before you renew.",
        "cards": [
            {"tag": "01", "tone": "rose", "title": "Support after go-live",
             "body": "When something breaks in the middle of a fee day, can your team "
                     "reach somebody who already knows your school — or do they open a "
                     "ticket and start from the beginning?"},
            {"tag": "02", "tone": "amber", "title": "Real everyday adoption",
             "body": "Are your teams using the modules you are already paying for? "
                     "Most schools buy twelve and work in four, and nobody from the "
                     "vendor ever notices."},
            {"tag": "03", "tone": "blue", "title": "Your school's identity",
             "body": "Does your ERP strengthen your school's name with parents — or "
                     "does every school on it look and feel exactly the same?"},
        ],
        "foot": "A better experience begins after the login screen, not at it.",
    },

    # ── 6-17: the twelve reasons ─────────────────────────────────────────────
    {
        "type": "reason", "n": "01", "eyebrow": "Dedicated support", "shot": "win-helpdesk.png",
        "title": "A real support person who\nknows your school",
        "frustration": "New ticket. New agent. Explain the whole thing again.",
        "result": "Time lost repeating the same background, every single time.",
        "approach": "One named support contact follows your school's questions, "
                    "priorities and open issues — so the second call starts where "
                    "the first one ended.",
        "chips": ["One familiar person", "Issues · Questions · Follow-ups",
                  "Knows your fee cycle and your exam calendar"],
        "note": "From anonymous tickets to an ongoing working relationship.",
    },
    {
        "type": "reason", "n": "02", "eyebrow": "Clear communication", "mascot": 176,
        "title": "Support your team can\nactually understand",
        "frustration": "Language barriers and technical answers make simple things hard.",
        "result": "Confusion, hesitation, and staff quietly going back to the register.",
        "approach": "Clear, practical walkthroughs in the language your team works in, "
                    "arranged around how they prefer to be helped.",
        "chips": ["Plain language", "Guided demos", "Team confidence"],
        "note": "Communication preferences are agreed during onboarding.",
    },
    {
        "type": "reason", "n": "03", "eyebrow": "Field support", "mascot": 176,
        "title": "Sometimes the best answer\nis a school visit",
        "frustration": "A screenshare does not show you how the office actually works.",
        "result": "On-the-ground problems stay unresolved far longer than they should.",
        "approach": "Offline visits are included when they are needed, so a problem can "
                    "be understood at the counter where it happens.",
        "chips": ["On-site, at your school", "The real desk, the real queue",
                  "Planned around the issue"],
        "note": "Visit scheduling and scope are agreed in the service plan.",
    },
    {
        "type": "reason", "n": "04", "eyebrow": "Proactive service", "mascot": 176,
        "title": "We visit even when\nnothing is broken",
        "frustration": "If no complaint is raised, some schools never see their ERP team again.",
        "result": "Adoption gaps stay hidden until renewal, when it is too late to fix them.",
        "approach": "One planned review visit is included even when there is nothing "
                    "wrong — for prevention and improvement, not only repair.",
        "chips": ["A planned check-in", "Even when everything is running well",
                  "Prevention, not just fixes"],
        "note": "Visit timing is agreed with each school.",
    },
    {
        "type": "reason", "n": "05", "eyebrow": "Usage reviews", "shot": "win-overview.png",
        "title": "Making sure the platform\nis actually being used",
        "frustration": "Schools pay for modules that some teams rarely open.",
        "result": "Features sit idle, and the value you signed for is quietly missed.",
        "approach": "On each visit we go through module usage, where staff are "
                    "struggling, and what would get a screen used — and leave you "
                    "with an action list.",
        "chips": ["Review usage", "Identify the gaps", "Agree next actions"],
        "note": "A school visit should end with a clear action list, not a thank-you.",
    },
    {
        "type": "reason", "n": "06", "eyebrow": "Switchover help", "shot": "win-bulkupload.png",
        "title": "Move from your existing\nERP with a plan",
        "frustration": "Changing vendor can mean messy records, retraining and uncertainty.",
        "result": "The office fears a disruptive change, so a bad fit gets renewed instead.",
        "approach": "We guide the data review, the configuration, a feasible migration, "
                    "the checks and the staff training, end to end — phased around your "
                    "school calendar.",
        "chips": ["01 Review", "02 Map", "03 Verify", "04 Train"],
        "note": "Data transfer depends on export access from your current system and on compatibility.",
    },
    {
        "type": "reason", "n": "07", "eyebrow": "Report card design",
        "title": "Stop chasing your vendor\nbefore every results day",
        "frustration": "Every exam means an email to the vendor and a week of waiting — "
                       "and a folder holding \u201cGrade 1 RC\u201d, \u201cGrade 1 RC Final\u201d "
                       "and \u201cGrade 1 RC Final Final\u201d.",
        "result": "Nobody is sure which file is the real one, and the card still gets "
                  "corrected by hand on the morning it goes out.",
        "approach": "We rebuild the exact report card format you already use. Our team "
                    "is beside you through your first one. After that you change it "
                    "yourself — drag the blocks, and the card is built for you.",
        "shot": "win-rc-designer.png",
        "note": "Your school\u2019s grading, format and identity matter more than ours.",
    },
    {
        "type": "feature",
        "kicker": "Report cards, start to finish",
        "title": "Design it once.\nPrint it every term.",
        "lead": "Four steps on one screen, and the school owns all four. No ticket, no "
                "vendor in the middle, no version of the file nobody trusts.",
        "points": [
            "Design the card — drag blocks onto it: school header, child\u2019s details, marks table, subject bars, grade key, remarks, signatures",
            "Say who uses it — which classes, which terms, which assessments; the most specific card wins",
            "Build the cards — a whole class laid out from the marks already entered",
            "Release to families — parents read it in the app the moment you publish",
        ],
        "shot": "win-rc-builder.png",
        "flip": True,
    },
    {
        "type": "reason", "n": "08", "eyebrow": "Website care", "mascot": 176,
        "title": "Your school website should\nnot become a burden",
        "frustration": "Every small website change means a vendor follow-up, or another bill.",
        "result": "Out-of-date pages, and announcements that go up a week late.",
        "approach": "Website maintenance at no additional cost, with unlimited routine "
                    "content updates — admissions, events, notices and achievements "
                    "kept current.",
        "chips": ["Admissions", "Events & news", "Notices", "Achievements"],
        "note": "Within the agreed website service scope.",
    },
    {
        "type": "reason", "n": "09", "eyebrow": "Branded mobile app",
        "title": "Your school's own app —\nwithout a separate app fee",
        "frustration": "A custom school app is usually quoted separately, at ₹50,000 or more.",
        "result": "The school gives up on a branded app and settles for the vendor's.",
        "approach": "A custom-branded school app is part of our offer, so your name and "
                    "your logo sit on the family's home screen rather than ours.",
        "shot": "app-banner.png",
        "note": "Subject to the agreed app scope. ₹50K+ is an indicative comparison; vendor quotes vary.",
    },
    {
        "type": "reason", "n": "10", "eyebrow": "School reputation", "shot": "win-schoolprofile.png",
        "title": "Your brand should shine,\nnot the ERP vendor's",
        "frustration": "A generic system makes every school's digital experience look alike.",
        "result": "Nothing about the parent's screen says which school it belongs to.",
        "approach": "A school-branded app and website mean families recognise your "
                    "institution at every point they touch it.",
        "chips": ["Your identity on the app", "Your identity on the web",
                  "Recognised at every touchpoint"],
        "note": "A professional digital presence supports school trust and visibility.",
    },
    {
        "type": "reason", "n": "11", "eyebrow": "Admissions visibility",
        "title": "Technology can also\nsupport your growth",
        "frustration": "An ERP alone does nothing to build awareness beyond enrolled parents.",
        "result": "Your admissions outreach stays disconnected from your systems.",
        "approach": "Optional digital marketing improves discovery and visibility, and "
                    "the enquiries it raises land straight on the Admission Desk.",
        "shot": "win-admission.png",
        "note": "Digital marketing is an additional paid service; admissions are not guaranteed.",
    },
    {
        "type": "reason", "n": "12", "eyebrow": "One partner", "mascot": 176,
        "title": "One relationship across\nschool technology",
        "frustration": "ERP, app, website and support handled by unrelated teams leaves gaps.",
        "result": "More vendors to chase, and each one blaming the other.",
        "approach": "EduOrbiq coordinates the ERP, the branded digital services, the "
                    "implementation and the ongoing support — one partnership, one "
                    "person answerable for the whole thing.",
        "chips": ["ERP", "Website", "App", "Support"],
        "note": "Fewer handoffs, and more ownership of the overall school experience.",
    },

    # ── 18 ───────────────────────────────────────────────────────────────────
    {
        "type": "steps",
        "kicker": "Switching without disruption",
        "title": "A practical transition, not a risky overnight switch",
        "shot": "win-rc-builder.png",
        "lead": "The rollout is planned around your data, your staff routines and your "
                "school calendar — not around our delivery schedule.",
        "steps": [
            {"n": "1", "title": "Understand", "body": "We go through your current ERP, what hurts, and what must not change."},
            {"n": "2", "title": "Prepare", "body": "Confirm what data can be exported, map it across, and set roles and configuration."},
            {"n": "3", "title": "Validate", "body": "Check the migrated records and the workflows that matter, together, before anybody relies on them."},
            {"n": "4", "title": "Train", "body": "Office staff, teachers and administrators, each on the screens they will actually use."},
            {"n": "5", "title": "Go live", "body": "In phases, between terms where possible, with follow-up support through the first fee cycle."},
            {"n": "6", "title": "Stay with you", "body": "Your support contact, the planned visit and the usage review all start from here."},
        ],
    },

    # ── 19 ───────────────────────────────────────────────────────────────────
    {
        "type": "compare",
        "kicker": "The SchoolRadar difference",
        "title": "More than a change of system",
        "shot": "win-helpdesk.png",
        "rows": [
            ("A dedicated contact", "One familiar support person, not a ticket queue and a new agent each time."),
            ("Planned field visits", "On-site help when it is needed, plus a proactive check-in when nothing is wrong."),
            ("Usage discussions", "We follow up on real adoption, module by module, and leave an action list."),
            ("Transition support", "Configuration and a feasible data migration, phased around your calendar."),
            ("Brand-led services", "Website, a custom-branded app and report card design built to your format."),
            ("Growth options", "Optional paid digital marketing, with enquiries landing on the Admission Desk."),
        ],
    },

    # ── 20 ───────────────────────────────────────────────────────────────────
    {
        "type": "steps",
        "kicker": "Let us show, not just tell",
        "title": "Let's review your current ERP together",
        "shot": "win-collect.png",
        "lead": "A demonstration worth your time starts with your school's actual "
                "processes, not with our feature list.",
        "steps": [
            {"n": "1", "title": "Show us the gaps", "body": "Tell us what is difficult today — support, reports, training, adoption, or anything else."},
            {"n": "2", "title": "See the flow live", "body": "We work the matching SchoolRadar screens in front of you, on realistic records."},
            {"n": "3", "title": "Agree the path", "body": "You get a school-specific switch, support and service proposal — with the commercials on it."},
        ],
    },

    # ── 21 ───────────────────────────────────────────────────────────────────
    {
        "type": "close",
        "kicker": "EduOrbiq  ·  SchoolRadar",
        "title": "Don't just change systems.\nUpgrade the experience.",
        "body": "A responsive team. A connected platform. And a digital presence that "
                "looks and feels like your school, not like your vendor.",
        "actions": [
            {"title": "Book a school-specific demo", "body": "We open your current process, not our slide deck."},
            {"title": "Ask for a switch plan", "body": "What moves, what cannot, and when — written down before you commit."},
        ],
        "contact": [
            ("Website", "www.schoolradar.in"),
            ("Email", "info@schoolradar.in"),
            ("Made by", "EduOrbiq"),
        ],
    },
]
