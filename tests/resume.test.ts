import { describe, expect, it } from 'vitest'
import type { ResumeBody } from '../src/shared/types'
import { templateFromResume } from '../src/core/import/base'
import { parseBody } from '../src/core/resume/parse'
import { renderBody } from '../src/core/resume/render'
import { applyKnobs, assembleTemplate, splitTemplate } from '../src/core/resume/template'
import { loadDefaultSettings } from '../src/core/workspace/settings'
import { baselineBody, fixtureText, packageDir } from './fixtures'

function withoutFacts(body: ResumeBody): ResumeBody {
  return JSON.parse(JSON.stringify({ ...body, notes: '' }, (key, value) => key === 'facts' ? [] : value))
}

describe('resume rendering and parsing', () => {
  it('reproduces the LF golden body byte for byte', async () => {
    const [body, expected] = await Promise.all([baselineBody(), fixtureText('body_baseline.tex')])
    expect(expected).not.toContain('\r')
    expect(Buffer.compare(Buffer.from(renderBody(body), 'utf8'), Buffer.from(expected, 'utf8'))).toBe(0)
  })

  it('reproduces the complete baseline except for the template annotations', async () => {
    const [template, body, settings, reference] = await Promise.all([
      fixtureText('resume_template.tex'), baselineBody(), loadDefaultSettings(packageDir),
      fixtureText('resume_baseline_full.tex')
    ])
    expect(applyKnobs(template, settings.layout_knobs)).toBe(template)
    const result = assembleTemplate(template, renderBody(body), settings.layout_knobs)
    const withoutAnnotations = result.tex.replace(/[ \t]+% @knob:[a-z_]+/g, '')
      .replace(/^%[^\n]*(?:BEGIN|END) TAILORED BODY[^\n]*\n/gm, '')
    expect(withoutAnnotations).toBe(reference)
    expect(result.tex.split('\n')[result.bodyLines.startLine - 1]).toBe('%-----------EDUCATION-----------')
  })

  it('clamps each tagged knob without adjusting the locked font size', async () => {
    const template = await fixtureText('resume_template.tex')
    const { layout_knobs } = await loadDefaultSettings(packageDir)
    const configured = applyKnobs(template, {
      ...layout_knobs, margins_in: { ...layout_knobs.margins_in, max_any: 0.75 }
    }, {
      line_spacing: 100, section_spacing_pt: -1, bullet_gap_pt: 100, entry_gap_pt: -100,
      margins_in: { top: 0, left: 1 }
    })
    expect(configured.match(/\\linespread\{0\.95\}/g)).toHaveLength(2)
    expect(configured).toContain('\\titlespacing*{\\section}{0pt}{4pt}{4pt}')
    expect(configured).toContain('[itemsep=2pt]')
    expect(configured).toContain('\\vspace{-5pt}}  % @knob:entry_gap')
    expect(configured).toContain('left=0.75in,right=0.5in,top=0.25in,bottom=0.3in')
    expect(configured).toContain('\\documentclass[letterpaper,11pt]{article}')
  })

  it('parses the golden body with empty fact IDs and handles marked and unmarked full documents', async () => {
    const [body, source, full, template, defaults] = await Promise.all([
      baselineBody(), fixtureText('body_baseline.tex'), fixtureText('resume_baseline_full.tex'),
      fixtureText('resume_template.tex'), loadDefaultSettings(packageDir)
    ])
    const expected = withoutFacts(body)
    expect(parseBody(source)).toEqual(expected)
    for (const tex of [full, assembleTemplate(template, source, defaults.layout_knobs).tex]) {
      const split = splitTemplate(tex)
      expect(split.header + split.body + split.footer).toBe(tex)
      expect(split.header).toContain('\\begin{document}')
      expect(split.footer).toContain('CO-OP AVAILABILITY')
      expect(parseBody(split.body)).toEqual(expected)
    }
  })

  it('round trips an optional summary and nested escapes in bold', async () => {
    const body = await baselineBody()
    body.summary = { text: 'Summary **100% & {ready} | $1** and ~^#_. A\\B', facts: ['sample'] }
    body.projects = []
    body.awards = []
    expect(parseBody(renderBody(body).replace(/\n/g, '\r\n'))).toEqual(withoutFacts(body))
  })

  it('omits empty sections and leaves entries without bullets outside nested lists', async () => {
    const body = await baselineBody()
    body.education = { school: '', location: '', degree_line: '', date: '', bullets: [] }
    body.experience = []
    body.projects = []
    body.skills = []
    body.awards = []
    expect(renderBody(body).trim()).toBe('')

    const base = await baselineBody()
    body.education = { ...base.education, bullets: [] }
    body.experience = [{ ...base.experience[0], bullets: [] }]
    body.projects = [{ ...base.projects[0], bullets: [] }]
    const tex = renderBody(body)
    for (const heading of ['Education', 'Experience', 'Projects']) expect(tex).toContain('\\section{' + heading + '}')
    expect(tex).not.toMatch(/\\resumeItemList(?:Start|End)|\\begin\{itemize\}/)
    expect(tex.match(/\\resumeSubheading\b/g)).toHaveLength(2)
    expect(tex.match(/\\item\b/g)).toHaveLength(1)
  })

  it('finds the locked ranges in a template saved from an imported Base', async () => {
    const original = (await fixtureText('resume_baseline_full.tex')).replace(/\r?\n/g, '\r\n')
    const template = templateFromResume(original)
    const { header, body, footer } = splitTemplate(template)
    expect(header + body + footer).toBe(template)
    expect(header).toContain('\\begin{document}')
    expect(body).toBe('%%RESUME_BODY%%\r\n')
    expect(footer).toContain('CO-OP AVAILABILITY')
  })
})
