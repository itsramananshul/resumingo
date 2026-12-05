The agreed resume body compiled, but the layout check failed. Fix it with the smallest possible changes.

Problems found by the app:
{{LAYOUT_PROBLEMS_JSON}}
(Examples: "pages: 2, overflow about 4 lines"; "experience[0].bullets[1] last line holds 1 word"; "page 1 has 6 empty lines at the bottom".)

Rules, in priority order:
1. Cut words, not facts. First remove filler and redundant phrases. Then shorten lists inside a bullet. Only then drop a lower priority fact, and list every fact you drop in removed_facts.
2. Fix lines that end with one or two words by trimming that bullet a little, or by adding a short real detail from the approved profile if there is spare space.
3. If there is spare space at the bottom, you may restore details from the approved profile that fit inside half empty last lines.
4. Layout knobs may change only within these limits and only after word changes are exhausted: {{KNOB_LIMITS_JSON}}. Never reduce font size.
5. All style rules and honesty rules still apply. Never drop a qualifier that keeps a number honest.

For every change, give location, before, after, and an estimate of lines saved.

Current body:
{{DRAFT_BODY_JSON}}

Approved profile (facts with IDs):
<<<PROFILE
{{PROFILE_FACTS}}
PROFILE>>>

Identity facts (from the current base resume):
{{IDENTITY_JSON}}

My Rules:
<<<RULES
{{MY_RULES}}
RULES>>>

Style rules:
<<<STYLE
{{STYLE_RULES}}
STYLE>>>

Output only JSON matching the PageFit schema.
