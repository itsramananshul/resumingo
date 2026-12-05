import type { ResumeBody, ResumeBullet } from '../../shared/types'

// Escape LaTeX special characters in plain text.
export function esc(s: string) {
  return String(s)
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}")
    .replace(/\|/g, "\\textbar{}");
}

// **bold** markers -> \textbf{...}. Everything else escaped.
export function rich(s: string) {
  return String(s)
    .split(/(\*\*[^*]+\*\*)/g)
    .map((p) => (p.startsWith("**") && p.endsWith("**") ? `\\textbf{${esc(p.slice(2, -2))}}` : esc(p)))
    .join("");
}

const item = (b: ResumeBullet, indent: string) => `${indent}\\resumeItem{${rich(b.text)}}`;

export function renderBody(body: ResumeBody): string {
  const out: string[] = [];

  if (body.summary && body.summary.text) {
    out.push("%-----------SUMMARY-----------");
    out.push("\\vspace{-4pt}");
    out.push(`{\\small ${rich(body.summary.text)}}`);
    out.push("\\vspace{-4pt}");
    out.push("");
  }

  const e = body.education;
  if ([e.school, e.location, e.degree_line, e.date].some((value) => value.trim()) || e.bullets?.length) {
    out.push("%-----------EDUCATION-----------");
    out.push("\\section{Education}");
    out.push("  \\resumeSubHeadingListStart");
    out.push("    \\resumeSubheading");
    out.push(`      {${esc(e.school)}}{${esc(e.location)}}`);
    out.push(`      {${esc(e.degree_line)}}{${esc(e.date)}}`);
    if (e.bullets?.length) {
      out.push("      \\resumeItemListStart");
      e.bullets.forEach((b) => out.push(item(b, "        ")));
      out.push("      \\resumeItemListEnd");
    }
    out.push("  \\resumeSubHeadingListEnd");
    out.push("");
  }

  if (body.experience.length) {
    out.push("%-----------EXPERIENCE-----------");
    out.push("\\section{Experience}");
    out.push("  \\resumeSubHeadingListStart");
    out.push("");
    for (const x of body.experience) {
      out.push(`    %-----------${x.org.replace(/[^A-Za-z0-9 ]/g, "")}-----------`);
      out.push("    \\resumeSubheading");
      out.push(`      {${esc(x.org)}}{${esc(x.location)}}`);
      out.push(`      {${esc(x.title)}}{${esc(x.dates)}}`);
      if (x.bullets.length) {
        out.push("      \\resumeItemListStart");
        x.bullets.forEach((b) => out.push(item(b, "        ")));
        out.push("      \\resumeItemListEnd");
      }
      out.push("");
    }
    out.push("  \\resumeSubHeadingListEnd");
    out.push("");
  }

  if (body.projects?.length) {
    out.push("%-----------PROJECTS-----------");
    out.push("\\vspace{-6pt}");
    out.push("\\section{Projects}");
    out.push("    \\resumeSubHeadingListStart");
    out.push("");
    body.projects.forEach((p) => {
      out.push("      \\item");
      out.push("      \\begin{tabular*}{1.0\\textwidth}{l@{\\extracolsep{\\fill}}r}");
      out.push(`        \\textbf{${esc(p.name)}} & \\textbf{\\small ${esc(p.date)}}\\\\`);
      out.push("      \\end{tabular*}\\\\[-1pt]");
      out.push(`      {\\small\\emph{${esc(p.subtitle)}}}\\vspace{-7pt}`);
      if (p.bullets.length) {
        out.push("          \\resumeItemListStart");
        p.bullets.forEach((b) => out.push(item(b, "            ")));
        out.push("          \\resumeItemListEnd");
      }
      out.push("");
    });
    out.push("    \\resumeSubHeadingListEnd");
    out.push("");
  }

  const kv = (rows: ({ label: string; text: string } | { label: string; items: string })[]) => {
    out.push(" \\begin{itemize}[leftmargin=0.15in, label={}]");
    out.push("    \\small{\\item{");
    rows.forEach((r) => out.push(`     \\textbf{${esc(r.label)}}{: ${esc("text" in r ? r.text : r.items)}} \\\\`));
    out.push("    }}");
    out.push(" \\end{itemize}");
  };

  if (body.awards?.length) {
    out.push("%-----------AWARDS-----------");
    out.push("\\vspace{-6pt}");
    out.push("\\section{Awards \\& Honors}");
    kv(body.awards);
    out.push(" \\vspace{-10pt}");
    out.push("");
  }

  if (body.skills.length) {
    out.push("%-----------TECHNICAL SKILLS-----------");
    out.push("\\section{Technical Skills}");
    kv(body.skills);
    out.push(" \\vspace{-2pt}");
    out.push("");
  }
  return out.join("\n") + "\n";
}
