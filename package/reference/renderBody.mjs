// Reference renderer: ResumeBody JSON -> LaTeX body for templates/resume_template.tex.
// The app must port this to TypeScript (or import it as is) and keep the golden test passing:
//   node reference/renderBody.mjs templates/body_baseline.json > /tmp/body.tex
//   then compile template + body and compare extracted text with templates/body_baseline.tex.
// Agents never write LaTeX. They write JSON; this renderer is the only thing that writes LaTeX,
// so escaping, bolding and layout stay identical to the candidate's template every time.

import fs from "node:fs";

// Escape LaTeX special characters in plain text.
export function esc(s) {
  return String(s)
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}")
    .replace(/\|/g, "\\textbar{}");
}

// **bold** markers -> \textbf{...}. Everything else escaped.
export function rich(s) {
  return String(s)
    .split(/(\*\*[^*]+\*\*)/g)
    .map((p) => (p.startsWith("**") && p.endsWith("**") ? `\\textbf{${esc(p.slice(2, -2))}}` : esc(p)))
    .join("");
}

const item = (b, indent) => `${indent}\\resumeItem{${rich(b.text)}}`;

export function renderBody(body) {
  const out = [];

  if (body.summary && body.summary.text) {
    out.push("%-----------SUMMARY-----------");
    out.push("\\vspace{-4pt}");
    out.push(`{\\small ${rich(body.summary.text)}}`);
    out.push("\\vspace{-4pt}");
    out.push("");
  }

  const e = body.education;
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

  out.push("%-----------EXPERIENCE-----------");
  out.push("\\section{Experience}");
  out.push("  \\resumeSubHeadingListStart");
  out.push("");
  for (const x of body.experience) {
    out.push(`    %-----------${x.org.replace(/[^A-Za-z0-9 ]/g, "")}-----------`);
    out.push("    \\resumeSubheading");
    out.push(`      {${esc(x.org)}}{${esc(x.location)}}`);
    out.push(`      {${esc(x.title)}}{${esc(x.dates)}}`);
    out.push("      \\resumeItemListStart");
    x.bullets.forEach((b) => out.push(item(b, "        ")));
    out.push("      \\resumeItemListEnd");
    out.push("");
  }
  out.push("  \\resumeSubHeadingListEnd");
  out.push("");

  if (body.projects?.length) {
    out.push("%-----------PROJECTS-----------");
    out.push("\\vspace{-6pt}");
    out.push("\\section{Projects}");
    out.push("    \\resumeSubHeadingListStart");
    out.push("");
    body.projects.forEach((p, i) => {
      out.push("      \\item");
      out.push("      \\begin{tabular*}{1.0\\textwidth}{l@{\\extracolsep{\\fill}}r}");
      out.push(`        \\textbf{${esc(p.name)}} & \\textbf{\\small ${esc(p.date)}}\\\\`);
      out.push("      \\end{tabular*}\\\\[-1pt]");
      out.push(`      {\\small\\emph{${esc(p.subtitle)}}}\\vspace{-7pt}`);
      out.push("          \\resumeItemListStart");
      p.bullets.forEach((b) => out.push(item(b, "            ")));
      out.push("          \\resumeItemListEnd");
      out.push("");
    });
    out.push("    \\resumeSubHeadingListEnd");
    out.push("");
  }

  const kv = (rows) => {
    out.push(" \\begin{itemize}[leftmargin=0.15in, label={}]");
    out.push("    \\small{\\item{");
    rows.forEach((r) => out.push(`     \\textbf{${esc(r.label)}}{: ${esc(r.text ?? r.items)}} \\\\`));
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

  out.push("%-----------TECHNICAL SKILLS-----------");
  out.push("\\section{Technical Skills}");
  kv(body.skills);
  out.push(" \\vspace{-2pt}");
  out.push("");
  return out.join("\n") + "\n";
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const body = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  process.stdout.write(renderBody(body));
}
