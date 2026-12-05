# Proposal targets

Use exact plain text for text fields. Use compact JSON text (the output of JSON.stringify) for structured values. A JSON null is the string "null", while an absent value is an actual null. An empty identity field uses null. Each approval compares its before against the workspace state at that point in the batch.

| Action | Target and values |
| --- | --- |
| add_fact | fact:new or fact:<ID>. Before is null. After equals fact.text. The engine keeps a free upper case ID or assigns the next free number for the prefix. |
| update_fact, archive_fact | fact:<ID>. Before is the current active fact text. Update after equals fact.text. Archive after is null. |
| update_identity | identity.name, identity.education.school, identity.education.degree, identity.education.gpa, identity.education.graduation, identity.contact.email, or identity.contact.phone. Use plain text. |
| update_identity (role) | identity.roles[org=<Org>].title or .dates. An array index also works. Use an index if there are several roles at one organization. For a new role use identity.roles with null before and after containing JSON {org,title,dates}. |
| add_skill, remove_skill | skills.verified, skills.comfortable, skills.soft. Add with null before and a skill name or JSON entry as after. Remove with the existing name as before and null after. |
| move_skill | skill:<name>. Before and after are the source and destination list names. |
| update_rule | rules.<json key> with compact JSON values. For markdown use rules.md and set before to a unique exact excerpt, or to null to append a line. |
| update_style_rule, update_ats_rules | style_rules.md, ats_rules.md. Same excerpt or append semantics. The aliases style_rules and ats_rules are accepted. |
| update_check_weight | checks.<id>.weight, .threshold, or .visible. Before and after are JSON values. An unset field has null before. |
| update_setting | settings.<dot path>. Before and after are compact JSON values. |
| edit_run_bullet | run.<runId>.<body path>, for example run.2026-12-04_Demo_Engineer.experience[0].bullets[2]. After is plain replacement text or a compact JSON bullet with text and facts. Before uses the same format. |
| pin_bullet, unpin_bullet | Same target as an edit. Use JSON booleans or null to represent unpinned. For compatibility, pin can use null then the exact bullet text, and unpin can use the exact bullet text then null. The run stores these canonical body paths in run.json.pinned. |
| update_template_knob | knob:<name> or run.<runId>.knob:<name>. Use JSON numbers for line_spacing, bullet_gap_pt, entry_gap_pt, section_spacing_pt, or margins_in.left/right/top/bottom. The global value is the configured default. A missing run override has null before; null after removes an override. Overrides are stored in run.json.knobs. |
| set_base_resume | resume:<id>. Before is the current base resume ID, ID@versionId, or null. After is the selected ID, optionally followed by @<versionId> to approve a particular upload. A version in before also checks for a newer approved version of the same resume. |
| start_run | run:new with null before and after containing JSON {jobDescription, applyUrl?}. |
| rerun_step | run.<runId>.step:<step> with null before and the step name as after. Steps are extract, baseline_ats, draft, review, agreement, compile, layout, final_ats, export. |
| answer_gaps | run.<runId> with null before and a JSON array of selected gap terms after. Use [] to leave all missing terms out. |

An intent-only approval is recorded in proposal history and returned to the app. Git commits contain the workspace files changed by the approval. Undo applies to Git commits.
