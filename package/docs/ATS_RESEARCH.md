# ATS Research Notes (December 2026)

Summary of how applicant tracking systems actually read and rank resumes, and what that means for this app. Sources are listed at the bottom. Read this before building the ATS module.

## 1. Two layers screen a resume

1. **Parsing.** The ATS turns the uploaded file into plain text and structured fields (name, contact, titles, employers, dates, skills, education). Anything it cannot extract does not exist for the rest of the pipeline. Formatting is thrown away, which is also why hidden white text shows up in plain view to recruiters.
2. **Matching and ranking.** Keyword search and rules run on the parsed text, and most large vendors now add an AI layer that sorts candidates into tiers. Recruiters then filter and search (by job title, skills, location, education).

## 2. What the big vendors do

| Vendor | Parsing | Ranking |
|---|---|---|
| Workday | Strict parser; recruiters report it as the weakest at reading formatted resumes. | HiredScore AI grades candidates (A to D style) against job requirements; recruiters sort by grade and filter by qualifications met, distance and years of experience. |
| Greenhouse | Handles uploads cleanly. | Talent Matching (Real Talent add on): recruiters set weighted calibration criteria; AI extracts skills, titles, years, dates and employers and puts candidates in tiers such as Strong, Good, Partial, Limited. Assistive only: it never auto rejects. |
| Lever | Similar to Greenhouse; builds a searchable talent database. | Composite "fit" indicator; knockout rules attached to application questions. |
| iCIMS | Most forgiving, ML based semantic parser. | Match Score against recruiter defined criteria, used to rank. |
| Taleo, SuccessFactors | Legacy, strict parsing. | Exact keywords matter more. |

Key point: no major enterprise ATS uses a single 0 to 100 percentage to auto reject. They use grades, tiers or criteria checks, plus knockout questions (graduation date, work authorization, location) that can auto advance or eliminate.

You can often tell the vendor from the apply URL: myworkdayjobs.com (Workday), boards.greenhouse.io (Greenhouse), jobs.lever.co (Lever), icims.com (iCIMS), taleo.net (Taleo), jobs.ashbyhq.com (Ashby), apply.workable.com (Workable).

## 3. What matching tools (Jobscan, Big Interview) measure

- **Jobscan** match rate priorities, in order: hard skills, education level (only when an advanced degree is required), job title, soft skills, other keywords. It counts frequency, recommends aiming for 75% (65% often works), and reports a much higher interview rate when the exact job title appears.
- **Big Interview ResumeAI** scores Readability, Credibility (action, results, skill and competency words), Format (fonts, spacing, margins, consistency) and ATS Fit. ATS Fit uses an LLM and is broken into: Job Title Match, Education Match, Experience Level Match, Keyword Matching (aim for at least 50% of top keywords), Skills Match, Competency Match, Location Matching.

These tools approximate the recruiter side. The app should reproduce their categories so a candidate can compare their scores with what they see in Big Interview, while staying honest about the fact that real employers use tiers, not one number.

## 4. Keyword stuffing and hidden text backfire

Parsers strip formatting, so white or tiny text becomes visible to recruiters. Greenhouse found about 1% of resumes contain white text messages and ManpowerGroup detects hidden text in about 10% of scanned resumes. Modern systems down weight isolated repeated keywords and reward keywords in context. The app therefore caps repetition and never adds hidden text.

## 5. LaTeX specific parsing traps (important for this template)

LaTeX resumes usually parse well (real text layer, embedded fonts, single column). Two traps matter:

1. **Ligatures.** "fi" and "fl" can be stored as one glyph and break keyword search. The template already uses `\input{glyphtounicode}` and `\pdfgentounicode=1` with T1 fonts, which maps glyphs back to Unicode. The parse check must still confirm no U+FB01 / U+FB02 characters appear in extracted text.
2. **Icon fonts.** FontAwesome icons extract as junk characters. The fictional sample PDF can extract its header as `* Lakeview, OR • (541) 555-0142 • # jordan.lee@example.com` and `ï www.linkedin.com/...`, so the icons become `*`, `#`, `ï`, `§`. The text itself is still readable, but a strict parser may attach the junk to the city or URL. The app keeps the locked header exactly as designed for human readers and also exports an **ATS safe** variant with the icon commands removed, for Workday and Taleo applications.

Other format facts the template already satisfies: single column, standard section headings, no text in images, no tables for layout of body text (the tabular rows only hold titles and dates on one line, which parsers handle).

## 6. Local compile and reference parity

The original parity check compared the extracted text with an Overleaf build. The bundled sample reference was compiled locally with MiKTeX pdfLaTeX. Overleaf compiles with latexmk and pdflatex by default on a selectable TeX Live version. To get identical PDFs locally on Windows, install TeX Live (install-tl-windows.exe, which includes Perl for latexmk) and run `latexmk -pdf`. The PDF is vector, the same quality as Overleaf. Low quality previews come only from rasterizing the PDF at low resolution; the app must render with pdf.js at the device pixel ratio.

## 7. Calling the two CLIs headlessly

- **Claude Code:** `claude -p` runs non interactively; `--output-format json` returns the result plus session metadata; `--json-schema` constrains the output to a JSON Schema; prompts can be piped through stdin; `--allowedTools` / `--disallowedTools` limit tools.
- **Codex CLI:** `codex exec` runs non interactively, prints progress to stderr and only the final message to stdout; `--json` emits JSON Lines events; `--output-schema <file>` constrains the final answer; `-o <file>` writes the final message to a file; `codex exec resume` continues a session.

Flags change between versions. The app must run `--help` for both CLIs at startup (the "Doctor" screen) and adapt.

## Sources

- How Applicant Tracking Systems Actually Work in 2026 (Huntr): https://huntr.co/blog/how-applicant-tracking-systems-work
- The Truth About ATS Scores (HireCarta): https://hirecarta.com/blog/the-truth-about-ats-scores
- ATS Screener, open source simulator of 6 enterprise ATS: https://github.com/sunnypatell/ats-screener
- Applicant Tracking Systems List (RankID): https://www.rankid.dev/blog/applicant-tracking-systems-list
- How Workday, Taleo, Greenhouse and iCIMS Parse Your Resume (jd2cv): https://jd2cv.uk/blog/how-workday-taleo-greenhouse-icims-parse-resumes
- Workday HiredScore candidate grading: https://blog.workday.com/en-us/screen-candidates-50-faster-workday-recruiting.html
- HiredScore Recruiter Productivity filters: https://doc.workday.com/hiredscore/en-us/workday-hiredscore/recruiter-productivity-/concept--spotlight-filters.html
- Greenhouse Talent Matching: https://support.greenhouse.io/hc/en-us/articles/41131886674075 and https://support.greenhouse.io/hc/en-us/articles/41131616864283-Talent-Matching-Data-Processing-FAQ
- Jobscan match rate: https://jobscan.co/ and https://jobscan.co/jobscan-tutorial
- Big Interview Resume AI: https://biginterview.com/resume-ai
- Hidden text and stuffing: https://builtin.com/articles/hidden-ai-prompts-in-resume and https://blog.theinterviewguys.com/?p=8508
- LaTeX resume ATS traps: https://atsverification.com/blog/latex-resume-ats-friendly/
- Overleaf compile: https://www.overleaf.com/help/216-how-does-overleaf-compile-my-project and https://docs.overleaf.com/getting-started/recompiling-your-project/selecting-a-tex-live-version-and-latex-compiler
- TeX Live on Windows: https://ftp.math.utah.edu/pub/tex/historic/systems/texlive/2025/web/windows.html
- Claude Code headless mode: https://code.claude.com/docs/en/headless
- Codex non interactive mode: https://developers.openai.com/codex/noninteractive
