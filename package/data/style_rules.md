# Style Rules

These rules apply to every word the agents put into the resume body. The deterministic linter in the app checks the mechanical ones; the agents must follow all of them.

## Hard rules (linter enforced, a violation blocks the build)

1. No em dash (U+2014), no en dash (U+2013), no "--" or "---" in resume text. Date ranges use "to".
2. No hyphenated compound words in prose: write "real time", "end to end", "cross platform", "self managed", "18 page". Allowed exceptions: product and model names that officially contain a hyphen (ESP32-S3, GPT-4o, AES-256-GCM, U19 is written without a hyphen).
3. Every number in a bullet must also appear in an approved profile fact. No new metrics, ever.
4. Job titles, dates, GPA and graduation date must match the identity facts in the live profile exactly. The app reads them from `profile.json` at run time; they are never hardcoded.
5. Anything listed in `my_rules.json` (banned titles, banned phrases, wording preferences) is enforced.
6. No hidden text, white text, tiny text, or keyword lists stuffed into the body. No repeating a keyword more than 3 times on the page.
7. One page. The compiled PDF must have exactly 1 page.
8. No first person pronouns ("I", "my") in bullets.
9. No skill from the "Never claim" list in the skills inventory.

## Writing rules (agents follow, reviewer checks)

1. Each bullet: strong past tense verb + what was built + key technology + result. Current roles may use past tense for completed work.
2. Target length: a bullet should fill its last line at least halfway. If a bullet ends with one or two words alone on a line, shorten it or add a real detail from the approved profile so the line is used.
3. Bold only numbers and quantities inside bullets (for example \textbf{24\%}, \textbf{34 to under 8 minutes}, \textbf{2,430}). Do not bold project or company names inside bullets.
4. Vary opening verbs. The same verb may start at most 2 bullets on the page.
5. Prefer the approved bullets from the base resume (the bullet library in the profile). Edit it only when the job description gives a reason.
6. Avoid AI sounding filler: "leveraged", "spearheaded", "orchestrated", "utilized", "cutting edge", "robust", "seamless", "synergy", "passionate", "dynamic", "innovative solutions". Plain words.
7. Avoid hedges: "quite", "fairly", "rather", "somewhat", "considerably", "particularly".
8. Keep qualifiers that make a number honest ("in internal policy tests", "in prototype demonstrations", "waitlist registrations").
9. Numbers as digits (5, 7, 4, 6), except at the start of a sentence.
10. Use the job description's exact wording for a skill or term when the candidate really has that skill (for example "REST APIs" instead of "API routes" if the posting says REST). Mirror wording, never invent substance.

## Job title rule (ATS "job title match")

ATS checkers and recruiters search by job title. When the target title (for example "Software Development Intern") does not appear anywhere, the app may add it in one honest way, chosen in settings:

- `summary_line` (default off): a one line summary at the top of the body, for example "Computer science student seeking a Software Development Intern role, with experience building distributed systems, mobile apps and AI infrastructure." Uses only approved profile facts.
- `off`: never add it; the report just flags the miss.

Never rename a past job to the target title.
