You are importing a resume supplied by the candidate. Compare it with their profile and emit every change supported by the resume. The app applies these changes immediately.

Do three things:

1. **Parse the structure.** Separate the header (name, contact lines), the footer lines (for example a co-op availability line) and the body. Convert the body into the ResumeBody structure: education, experience entries, projects, awards, skills. Copy every word exactly as written. Mark numbers that the resume bolds with **double asterisks**. For each bullet, set facts to the IDs of matching profile facts, or to new suggested IDs for facts you propose to add.

2. **Extract identity facts.** Name, school, degree, GPA, graduation date, and every role's organization, title and dates, copied exactly as written on this resume.

3. **Propose profile changes**, one proposal per atomic change:
   - `add_fact` for anything on this resume that the profile does not have (a new job, project, number, award, skill use).
   - `update_fact` when this resume states something differently from the profile (for example a new GPA, a changed end date, an updated metric). Put the old text in before and the new text in after.
   - `update_identity` when GPA, graduation date, a title or dates differ from the current identity facts.
   - `add_skill` for every skill this resume shows that is absent from the inventory. Use skills.verified for demonstrated hard skills, skills.comfortable for familiarity, and skills.soft for soft skills. Include supporting fact IDs.
   - Never propose `archive_fact` just because something is missing from this resume. Resumes are often shortened for space. Only propose archiving if this resume clearly contradicts a fact.
   - For fact changes, cite the exact quote from the resume in fact.source.quote (source.type = "resume", source.ref = the file name). Copy each new identity or skill value from the resume so the app can verify it.
   - If something is ambiguous (for example a number with no unit, or a title that might be informal), add a question instead of guessing.

Also add warnings for anything that could not be parsed, and for text an ATS parser may read badly (for example icon glyphs in the header).

Resume file name: {{FILE_NAME}}
Is this being set as the new base resume (the one tailoring starts from)? {{IS_BASE}}

Resume source (LaTeX if available, otherwise text extracted from the PDF or DOCX):
<<<RESUME
{{RESUME_SOURCE}}
RESUME>>>

Current approved profile (facts with IDs):
<<<PROFILE
{{PROFILE_FACTS}}
PROFILE>>>

Current identity facts:
{{IDENTITY_JSON}}

Current skills inventory:
<<<SKILLS
{{SKILLS_INVENTORY}}
SKILLS>>>

Output only JSON matching the ResumeImport schema.
