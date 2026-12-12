# Content rating — questionnaire answers

**Play Console → Policy → App content → Content rating.** The questionnaire is
IARC's; one set of answers produces every regional rating at once (ESRB, PEGI,
USK, ClassInd, IARC generic). It is a legal declaration — a wrong answer is
grounds for removal, so each one below says what in the app it is based on.

| Field | Answer |
| --- | --- |
| Email address | `eduorbiqtech@gmail.com` |
| Category | **Utility, Productivity, Communication, or Other** |

Not "Reference, News or Educational": that category is for apps whose content
*is* the subject matter. This is an administration tool for a school's parents
and staff, and the communication questions below are the ones that matter.

## The questions

| Question | Answer | Why |
| --- | --- | --- |
| Violence, blood, sexuality, nudity, profanity, crude humour | **No** to all | None of it exists in the app |
| Controlled substances — drugs, alcohol, tobacco | **No** | — |
| Gambling, simulated gambling, contests | **No** | — |
| Horror / fear themes | **No** | — |
| Does the app allow users to interact or exchange content with other users? | **Yes** | Chat threads: parent↔class teacher, parent↔office, parent↔bus attender; staff reply from the ticket queue |
| Can users share their location with other users? | **No** | No location is read or transmitted — see `data-safety.md` |
| Can users exchange personal information? | **Yes** | A free-text message can contain anything the sender types |
| Does the app allow the purchase of digital goods? | **No** | Payment is for school fees — tuition, transport, a breakage charge — which are real-world services, not digital content. See `declarations.md` |
| Does the app contain user-generated content that is shared publicly? | **No** | A thread is visible only to its two sides, inside one school, under row-level security |
| Is the app a social networking or dating app? | **No** | There is no discovery, no profiles, no feed |
| Miscellaneous — does it provide unmoderated UGC, or link out to it? | **No** | Threads exist only between accounts a school has issued and linked to a pupil |

## The rating this produces

Expect **everyone / 3+** with a **"Users interact"** interactive-element
notice (and "Shares info" where the region's board shows it). That is the
correct outcome for a school app with messaging in it, not something to try to
avoid: an app that answers "no interaction" and ships a chat screen is the
classic misrepresentation takedown.

## If the questionnaire changes under you

IARC revises the wording. If a question appears that is not in the table above,
answer it from the app rather than from this file, then add the row here. The
questionnaire can be re-taken at any time; a changed rating simply republishes.
