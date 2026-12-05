export const TARGET_FORMATS_APPENDIX = [
  'App notes for proposal targets.',
  'Use exact plain text for text values and compact JSON text as returned by JSON.stringify for structured values.',
  'For an absent value use null. For a JSON null value use the string "null".',
  'Facts: fact:new or fact:<ID>. For additions use null before, and for updates use the exact current fact text. After equals fact.text. To archive, use the current fact text before and null after.',
  'Identity: identity.name, identity.education.gpa|graduation|school|degree, identity.contact.email|phone, or identity.roles[org=<Org>].title|dates. An index also works and distinguishes roles at the same organization. Use identity.roles with null before and JSON {org,title,dates} after to add a role.',
  'Skills: skills.verified|comfortable|soft with null before and a name or JSON entry after to add, or the exact name before and null after to remove. To move use skill:<name> with the source and destination list names.',
  'Rules: rules.<key> for JSON. Use rules.md, style_rules.md or ats_rules.md with an exact unique excerpt before, or null before to append a line.',
  'ATS checks: checks.<id>.weight|threshold|visible with JSON values. Settings: settings.<dot path> with JSON values.',
  'Run bullets: run.<id>.<body path>, for example run.<id>.experience[0].bullets[2]. Use the exact bullet text or JSON {text,facts} for edits. Pin and unpin use JSON booleans.',
  'Template: knob:<name> or run.<id>.knob:<name> with JSON numbers. Names are line_spacing, bullet_gap_pt, entry_gap_pt, section_spacing_pt, margins_in.left, margins_in.right, margins_in.top, margins_in.bottom. A missing run override has null before.',
  'Base: resume:<id> with the current base ID or null before, and the selected resume ID after.',
  'Start run: run:new with null before and JSON {jobDescription,applyUrl?} after. Rerun: run.<id>.step:<step> with null before and the step name after. Steps are extract, baseline_ats, draft, review, agreement, compile, layout, final_ats, export. Use the same format for rerun_from. Pause, resume or continue: run.<id> with null before and after. To send a directive, use run.<id> with null before and the exact instruction text after. The directive also continues the run.',
  'Answer missing skills: answer_gaps, target run.<id>, null before, and a JSON array of exact terms from match.gaps after. Use [] to leave them all out.',
  'Use finish_run when the user asks to stop the debate or finish now. Target run.<id> with null before and after. This ends the debate and continues to export the best version.',
  'QR code: template.qr_code_link with null before and JSON {"url":"https://example.com"} after.'
].join('\n')
