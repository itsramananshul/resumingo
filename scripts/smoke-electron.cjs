const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { channel } = require('node:diagnostics_channel')
const fs = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

const root = resolve(__dirname, '..')
const baseline = join(root, 'package', 'templates', 'resume_baseline_full.tex')
const fixture = join(root, 'mock', 'fixtures', 'tql_job_description.txt')
const screenshots = process.env.RT_SCREENSHOTS && resolve(process.env.RT_SCREENSHOTS)
const licenseOnly = process.argv.includes('--license') || process.env.RT_SMOKE_LICENSE === '1'

async function launch(scenario = 'normal') {
  const sandbox = await fs.mkdtemp(join(tmpdir(), 'rt-electron-smoke-'))
  try {
    const modelDir = join(sandbox, 'user-data', 'models')
    const scratch = join(sandbox, 'temp')
    await Promise.all([fs.mkdir(modelDir, { recursive: true }), fs.mkdir(scratch)])
    await fs.copyFile(join(root, 'resources', 'whisper', 'dev-models', 'ggml-base.en.bin'), join(modelDir, 'ggml-base.en.bin'))
    const env = { ...process.env, ELECTRON_RENDERER_URL: '', RESUME_TAILOR_MOCK: '1', RESUME_TAILOR_FAKE_AUDIO: '1',
      RT_MOCK_SCENARIO: scenario, RT_MOCK_DELAY_MS: screenshots && !licenseOnly ? '2200' : '0',
      RT_SMOKE_LICENSE: licenseOnly ? '1' : '0',
      RESUME_TAILOR_WORKSPACE: join(sandbox, 'workspace'), RESUME_TAILOR_MODEL_DIR: modelDir,
      TEMP: scratch, TMP: scratch, TMPDIR: scratch }
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawn(require('electron'), [__filename, sandbox], {
      cwd: root, stdio: 'inherit', env
    })
    const timer = setTimeout(() => child.kill(), screenshots ? 360_000 : 240_000)
    try {
      const code = await new Promise((done, reject) => {
        child.once('error', reject)
        child.once('exit', done)
      })
      assert.equal(code, 0, 'Electron smoke test failed.')
    } finally {
      clearTimeout(timer)
    }
  } finally {
    await fs.rm(sandbox, { force: true, recursive: true, maxRetries: 10, retryDelay: 300 })
  }
}

async function checkApp() {
  const { app, net } = require('electron')
  const sandbox = process.argv[2]
  const deadlock = process.env.RT_MOCK_SCENARIO === 'deadlock'
  const userData = join(sandbox, 'user-data')
  app.setPath('userData', userData)
  app.setAppPath(root)

  const requests = { renderer: [], main: [] }
  const rendererErrors = []
  const isNetwork = (url) => /^(https?|wss?):/i.test(url)
  channel('http.client.request.start').subscribe(({ request }) => requests.main.push('Node HTTP ' + request.host + request.path))
  channel('undici:request:create').subscribe(({ request }) => requests.main.push('Node fetch ' + request.origin + request.path))
  for (const method of ['request', 'fetch']) {
    const original = net[method].bind(net)
    net[method] = (input, ...args) => {
      requests.main.push('Electron net.' + method + ' ' + String(input?.url ?? input))
      return original(input, ...args)
    }
  }

  let observedRendererRequests = 0
  app.on('web-contents-created', (_event, contents) => {
    // Observe the application's actual webRequest listener and keep its security rules in place.
    const webRequest = contents.session.webRequest
    const original = webRequest.onBeforeRequest.bind(webRequest)
    webRequest.onBeforeRequest = (listener) => original((details, callback) => {
      observedRendererRequests += 1
      if (isNetwork(details.url)) requests.renderer.push(details.url)
      listener(details, callback)
    })
    contents.on('console-message', ({ level, message }) => {
      if (level === 'error') rendererErrors.push(message)
    })
  })

  const windowReady = new Promise((done) => app.once('browser-window-created', (_event, window) => {
    window.webContents.once('did-finish-load', () => done(window))
  }))
  require(join(root, 'out', 'main', 'index.js'))
  const window = await windowReady
  const contents = window.webContents
  window.setSize(1400, 860)
  const evaluate = (source) => contents.executeJavaScript(source)
  const invoke = (name, args) => evaluate('window.api.invoke(' + JSON.stringify(name) + ', ' + JSON.stringify(args) + ')')

  async function waitFor(label, test, timeout = 30_000) {
    const end = Date.now() + timeout
    while (Date.now() < end) {
      const value = await test()
      if (value) return value
      await delay(100)
    }
    const details = await evaluate('document.body.innerText.slice(-2400)')
    throw new Error(label + ' timed out.\n' + details + '\n' + rendererErrors.join('\n'))
  }

  const ready = (source, label = source) => waitFor(label, () => evaluate(source))
  const navigate = (route) => evaluate('location.hash = ' + JSON.stringify(route))
  const button = (name, scope = 'body') => '[' +
    '...document.querySelectorAll(' + JSON.stringify(scope + ' button') + ')' +
    '].find((button) => button.getClientRects().length && !button.disabled && ' +
    '(button.textContent.trim() === ' + JSON.stringify(name) +
    ' || button.getAttribute("aria-label") === ' + JSON.stringify(name) + '))'
  const click = (name, scope) => ready('(() => {const target = ' + button(name, scope) +
    '; if (!target) return false; target.click(); return true})()', 'Click ' + name)

  const input = (selector, value) => evaluate('(() => { ' +
    'const target = document.querySelector(' + JSON.stringify(selector) + ');' +
    'Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), "value").set.call(target, ' + JSON.stringify(value) + ');' +
    'target.dispatchEvent(new Event("input", { bubbles: true })); })()')
  const key = (name, selector = 'body') => evaluate('document.querySelector(' + JSON.stringify(selector) +
    ').dispatchEvent(new KeyboardEvent("keydown", {key: ' + JSON.stringify(name) + ', bubbles: true, cancelable: true}))')
  const dialogOpen = '!!document.querySelector("[role=dialog]")'
  const heading = (title, tag = 'h1') => ready(
    '[...document.querySelectorAll(' + JSON.stringify(tag) + ')].some((node) => node.getClientRects().length && node.textContent.trim() === ' + JSON.stringify(title) + ')',
    title + ' heading')
  const scrollTo = (title, selector = 'h2') => ready(`(() => {
    const target = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.getClientRects().length && node.textContent.trim().startsWith(${JSON.stringify(title)}));
    if (!target) return false;
    target.scrollIntoView({ block: 'start' });
    return true;
  })()`, 'Scroll to ' + title)
  const open = (route, title) => navigate(route).then(() => heading(title))
  const nativeKey = (keyCode, modifiers = [], type = 'keyDown') => contents.sendInputEvent({ type, keyCode, modifiers })
  const press = (keyCode, modifiers) => { nativeKey(keyCode, modifiers); nativeKey(keyCode, modifiers, 'keyUp') }
  const pdfReady = 'Boolean(document.querySelector("[aria-label=\\"Resume PDF\\"]:not([hidden]) canvas")?.getClientRects().length)'

  async function capture(name, prepare) {
    if (!screenshots || (deadlock && name !== 'run-deadlock')) return
    if (name !== 'keyboard-focus') {
      await evaluate(`(() => {
        document.querySelectorAll('button[aria-label="Dismiss notification"]').forEach((button) => button.click());
        if (!document.querySelector('[role=dialog]') && !document.activeElement.closest('[aria-label="Assistant chat"]')) document.activeElement.blur();
      })()`)
    }
    for (const [width, height] of licenseOnly ? [[1280, 800]] : [[1280, 800], [1024, 700]]) {
      window.setContentSize(width, height)
      await ready(`innerWidth === ${width} && innerHeight === ${height}`, 'Viewport ' + width)
      for (const theme of licenseOnly ? ['dark'] : ['dark', 'light']) {
        if (await evaluate('document.documentElement.dataset.theme') !== theme) await click('Switch to ' + theme + ' theme')
        if (prepare) await prepare()
        await evaluate('document.fonts.ready.then(() => new Promise(requestAnimationFrame)).then(() => new Promise(requestAnimationFrame))')
        await delay(55)
        const directory = join(screenshots, theme + '-' + width + 'x' + height)
        await fs.mkdir(directory, { recursive: true })
        await fs.writeFile(join(directory, name + '.png'), (await contents.capturePage()).toPNG())
      }
    }
    window.setContentSize(1280, 800)
    if (await evaluate('document.documentElement.dataset.theme') !== 'dark') await click('Switch to dark theme')
    console.log('Captured ' + name + (licenseOnly ? ' (dark, 1280x800)' : ' (both sizes and themes)'))
  }

  await heading('Runs')
  await ready('!!(' + button('Import seed profile') + ')')
  if (licenseOnly) {
    const about = await invoke('app:about')
    assert.equal(about.licenseText, await fs.readFile(join(root, 'LICENSE'), 'utf8'))
    assert.equal(about.commercialMarkdown, await fs.readFile(join(root, 'COMMERCIAL.md'), 'utf8'))
    const licenseLink = 'document.querySelector(\'a[href="#settings/license"]\')'
    await ready('Boolean(' + licenseLink + ')', 'Welcome license link')
    await evaluate(licenseLink + '.click()')
    await heading('License text', 'h2')
    await navigate('runs')
    await click('Dismiss license notice')
    await waitFor('License notice dismissal saved', async () => (await invoke('settings:get')).license_notice_dismissed)
    await ready('!(' + licenseLink + ')', 'License notice dismissed')
    const reloaded = new Promise((done) => contents.once('did-finish-load', done))
    contents.reload()
    await reloaded
    await heading('Runs')
    await ready('!!(' + button('Import seed profile') + ')')
    assert.equal(await evaluate('Boolean(' + licenseLink + ')'), false)

    await click('Keyboard shortcuts')
    await ready(dialogOpen)
    await evaluate('Promise.all(document.querySelector("[role=dialog]").getAnimations().map((animation) => animation.finished))')
    await capture('about')
    await evaluate(licenseLink + '.click()')
    await heading('About Resumingo', 'h2')
    await ready('!' + dialogOpen)
    assert.equal(await evaluate('document.querySelector(\'[aria-labelledby="license-text-heading"]\').textContent'), about.licenseText)
    await capture('license')
    console.log('License screen and notice smoke test passed.')
    return
  }
  await capture('welcome')

  await click('Import seed profile')
  await click('Approve all high confidence', '[role=dialog]')
  const seed = await waitFor('Seed approval', async () => {
    const profile = await invoke('profile:get')
    return profile.facts.length > 0 && (await invoke('proposals:pending')).length === 0 && profile
  })
  assert.ok(seed.bulletLibrary.length)
  await key('Escape', '[role=dialog]')
  await ready('!' + dialogOpen)

  await capture('runs-empty')

  await navigate('resumes')
  await ready('!!(' + button('Upload resume') + ')')
  await capture('resumes-empty')
  // Take a real, disk-backed File from Chromium and dispatch the same drop event as the shell.
  contents.debugger.attach('1.3')
  try {
    await evaluate('const smokeInput = document.createElement("input"); smokeInput.type = "file"; smokeInput.id = "smoke-drop"; document.body.append(smokeInput)')
    const { root: document } = await contents.debugger.sendCommand('DOM.getDocument')
    const { nodeId } = await contents.debugger.sendCommand('DOM.querySelector', { nodeId: document.nodeId, selector: '#smoke-drop' })
    await contents.debugger.sendCommand('DOM.setFileInputFiles', { nodeId, files: [baseline] })
    assert.equal(await evaluate('window.api.getPathForFile(smokeInput.files[0])'), baseline)
    await evaluate('(() => { const transfer = new DataTransfer(); transfer.items.add(smokeInput.files[0]);' +
      'document.querySelector("main h1").parentElement.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true })); smokeInput.remove() })()')
  } finally {
    contents.debugger.detach()
  }
  const resume = await waitFor('Dropped resume upload', async () => (await invoke('resumes:list'))[0])
  await click('Set as Base')
  const base = await waitFor('Base proposal', async () =>
    (await invoke('proposals:pending')).find(({ action }) => action === 'set_base_resume'))
  assert.equal(base.target, 'resume:' + resume.id)
  await evaluate('document.querySelector("button[title=\\"Pending changes\\"]").click()')
  await ready(dialogOpen)
  await capture('pending-changes')
  await click('Approve all high confidence', '[role=dialog]')
  await waitFor('Base approved and compiled', async () => (await invoke('resumes:lastBaseCheck'))?.onePage)
  await key('Escape', '[role=dialog]')
  await ready('!' + dialogOpen)
  await capture('resumes-library')
  if (!deadlock) {
    await navigate('resumes/' + resume.id + '/import')
    await ready(pdfReady, 'Import preview PDF')
    await capture('resume-import-pdf', () => ready(pdfReady))
    await click('Text')
    await ready('document.body.innerText.includes("\\\\begin{document}")', 'Import source text')
    await capture('resume-import-text')
    // The normal import fixture has no questions. Seed one on this disposable version to exercise its review form.
    const version = resume.versions.at(-1).id
    const importFile = join(sandbox, 'workspace', 'resumes', resume.id, 'versions', version, 'import.json')
    const imported = JSON.parse(await fs.readFile(importFile, 'utf8'))
    const question = 'Does this need additional context?'
    const answer = 'Use the source as written.'
    await fs.writeFile(importFile, JSON.stringify({ ...imported, questions: [question] }))
    await navigate('resumes')
    await ready('!!(' + button('Upload resume') + ')')
    await navigate('resumes/' + resume.id + '/import')
    await ready('!!document.querySelector("textarea[name=import-answer]")', 'Import answer field')
    await click('Text')
    await capture('resume-import-questions', () => scrollTo('Questions from the model', 'h3'))
    await input('textarea[name=import-answer]', answer)
    await click('Submit answer')
    await ready('!document.querySelector("textarea[name=import-answer]")', 'Completed import review of answer')
    const refreshed = (await invoke('resumes:get', { id: resume.id, version })).import
    assert.deepEqual(refreshed.answers, [{ question, answer }])
    assert.deepEqual(refreshed.base_body, imported.base_body)
    console.log('Welcome seed approval, native resume drop, Base approval, resume review, and answer submission passed.')
  }

  window.focus()
  contents.focus()
  press('N', ['control', 'shift'])
  await ready('!!document.querySelector("#job-description")')
  await capture('new-run-empty')
  await input('#job-description', await fs.readFile(fixture, 'utf8'))
  await capture('new-run')
  await click('Analyze resume')
  await ready('document.querySelector("main h1")?.textContent.includes("Extracting") || !!(' + button('Cancel') + ')', 'Analyze progress')
  await capture('run-analyzing')
  const run = await waitFor('Analyze', async () => {
    const [result] = await invoke('runs:list')
    if (result?.status === 'failed') throw new Error(JSON.stringify(await invoke('runs:get', { id: result.id })))
    return result?.status === 'analyzed' && result
  })
  await capture('run-analyzed')
  await click('Tailor')
  await ready('!!(' + button('Pause') + ')')
  await capture('run-debate-in-progress', () => ready('document.body.innerText.includes("Round 1")'))
  if (deadlock) {
    await waitFor('Debate deadlock', async () => (await invoke('runs:get', { id: run.id })).status === 'deadlock')
    await ready('document.body.innerText.includes("Needs your input")')
    await capture('run-deadlock')
    await click('Diff')
    await click('Edit bullet education.bullets[0]')
    await ready('!!document.querySelector("textarea[name=bullet-text]")')
    await click('Cancel edit')
    return
  }
  await waitFor('Draft ready to pause', async () => {
    const current = await invoke('runs:get', { id: run.id })
    return current.status === 'tailoring' && current.body
  })
  await click('Pause')
  await ready('document.body.innerText.includes("Paused: edit or pin bullets, then Resume.")', 'Paused guidance')
  await click('Open Diff')
  await ready('!!(' + button('Edit bullet education.bullets[0]') + ')')
  await capture('run-paused')
  await click('Pin bullet education.bullets[0]')
  await waitFor('Pin while paused', async () => (await invoke('runs:get', { id: run.id })).pinned.includes('education.bullets[0]'))
  await click('Resume')
  const completed = await waitFor('Tailor', async () => {
    const state = await invoke('runs:get', { id: run.id })
    if (state.status === 'failed' || state.status === 'deadlock') {
      throw new Error('Tailor stopped: ' + JSON.stringify({ error: state.error, lint: state.lint, steps: state.steps, layout: state.layout }))
    }
    return state.status === 'completed' && state
  }, 90_000)
  for (const file of ['resume.pdf', 'resume_ats_safe.pdf', 'resume.tex', 'extracted_text.txt', 'diff.json']) {
    assert.ok(completed.files.includes(file), file + ' missing')
  }
  assert.doesNotMatch(await invoke('runs:readText', { id: run.id, file: 'resume.tex' }), /[\u2013\u2014]/)
  await click('Debate')
  await ready('document.body.innerText.includes("Issues across rounds") || document.body.innerText.includes("Round 1")', 'Debate contents')
  await capture('run-debate-completed')
  await click('Diff')
  await ready('document.body.innerText.includes("Bullet changes")', 'Diff contents')
  await capture('run-diff')

  const bulletPath = 'education.bullets[0]'
  const pinLabel = 'Pin bullet ' + bulletPath
  const bulletRow = '[data-bullet-path=' + JSON.stringify(bulletPath) + ']'
  const bulletEditor = 'textarea[name=bullet-text]'
  const readBullet = async () => (await invoke('runs:get', { id: run.id })).body.education.bullets[0]
  const originalBullet = await readBullet()
  await ready(`(${button(pinLabel)})?.getAttribute('aria-pressed') === 'true'`, 'Pin survives resuming the run')
  const firstFact = (await invoke('profile:get')).facts.find(({ id }) => id === originalBullet.facts[0])
  await evaluate(`document.querySelector(${JSON.stringify(bulletRow + ' span[tabindex="0"]')}).focus()`)
  await ready(`document.querySelector('[role=tooltip]')?.textContent === ${JSON.stringify(firstFact.text)}`, 'Fact chip is keyboard readable')
  await click(pinLabel)
  await ready(`(${button(pinLabel)})?.getAttribute('aria-pressed') === 'false'`, 'Unpin is shown')
  await click(pinLabel)
  await click('Edit bullet ' + bulletPath)
  await ready('!!document.querySelector(' + JSON.stringify(bulletEditor) + ')')
  const rejected = originalBullet.text + ' C#'
  await input(bulletEditor, rejected)
  await click('Save bullet')
  await ready(`document.querySelector(${JSON.stringify(bulletRow)}).innerText.includes('never_claim_skill')`, 'Inline C# lint')
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(bulletEditor)}).value`), rejected)
  assert.deepEqual(await readBullet(), originalBullet)
  await capture('run-bullet-rejected', () => evaluate('document.querySelector(".run-view").scrollTop = 0'))
  const revised = originalBullet.text.replace(' and Lakeview Access Scholarship', ' plus Lakeview Access Scholarship')
  assert.notEqual(revised, originalBullet.text)
  await input(bulletEditor, revised)
  const fact = originalBullet.facts.at(-1)
  await click('Remove fact ' + fact)
  assert.equal(await evaluate('Boolean(' + button('Remove fact ' + fact) + ')'), false)
  await click('Add fact ID')
  await input('input[name=bullet-fact-search]', fact)
  await ready(`(() => {
    const match = [...document.querySelectorAll('[aria-label="Fact picker"] button')].find((candidate) =>
      candidate.querySelector('code')?.textContent === ${JSON.stringify(fact)});
    if (!match) return false;
    match.click();
    return true;
  })()`, 'Select the searched fact ID')
  await ready('Boolean(' + button('Remove fact ' + fact) + ')')
  await click('Save bullet')
  await ready('document.body.innerText.includes("The PDF needs a rebuild.") && !document.querySelector(' + JSON.stringify(bulletEditor) + ')')
  assert.deepEqual(await readBullet(), { ...originalBullet, text: revised })
  await capture('run-bullet-saved', () => evaluate('document.querySelector(".run-view").scrollTop = 0'))
  await click('Rebuild PDF')
  const rebuilt = await waitFor('Rebuild edited PDF', async () => {
    const current = await invoke('runs:get', { id: run.id })
    if (current.status === 'failed') throw new Error(current.error)
    return current.status === 'completed' && current.steps.export.status === 'done' && current
  }, 90_000)
  assert.notEqual(rebuilt.steps.export.endedAt, completed.steps.export.endedAt)
  assert.match(await invoke('runs:readText', { id: run.id, file: 'resume.tex' }), /plus Lakeview Access Scholarship/)
  assert.match(await invoke('runs:readText', { id: run.id, file: 'extracted_text.txt' }), /plus\s+Lakeview Access Scholarship/)
  await ready('!document.body.innerText.includes("The PDF needs a rebuild.")')
  console.log('Pause and Resume, pin and unpin, rejected C# edit, searchable fact picker, applied bullet edit, and PDF rebuild passed.')

  await click('LaTeX')
  await ready('Boolean(document.querySelector(".monaco-editor .view-lines"))', 'LaTeX editor')
  await capture('run-latex')
  await click('ATS Report')
  await ready('document.body.innerText.includes("The job title you need to match for is: Software Development Intern")', 'ATS job title')
  await ready('document.body.innerText.includes("Eligibility warning") && document.body.innerText.includes("June 2029")', 'ATS eligibility warning')
  const categories = '[aria-label="ATS categories"]'
  const selectCategory = (label) => ready(`(() => {
    const target = [...document.querySelectorAll(${JSON.stringify(categories + ' button')})].find((node) => node.textContent.trim().startsWith(${JSON.stringify(label)}));
    if (!target) return false;
    target.scrollIntoView({ block: 'nearest' });
    target.click();
    return true;
  })()`, 'Select ' + label)
  await click('Before')
  await ready('document.querySelector("[aria-label=\\"Report version\\"] [aria-pressed=true]").textContent === "Before"')
  const beforeFit = await evaluate('document.querySelector(".ats-report header p").textContent')
  await capture('ats-before-job-title')
  await click('After')
  await ready('document.querySelector("[aria-label=\\"Report version\\"] [aria-pressed=true]").textContent === "After"')
  assert.notEqual(await evaluate('document.querySelector(".ats-report header p").textContent'), beforeFit)
  for (const [label, slug] of [
    ['Job Title Match', 'job-title'], ['Education Match', 'education'], ['Experience Level Match', 'experience'],
    ['Keyword Matching', 'keywords'], ['Skills Match', 'skills'], ['Competency Match', 'competency'],
    ['Location Matching', 'location'], ['Action items', 'action-items']
  ]) {
    await selectCategory(label)
    await capture('ats-after-' + slug)
    if (slug === 'keywords') {
      await ready('document.body.innerText.includes("Keywords Not Matched") && document.body.innerText.includes("Keywords Matched")')
      await click('Show All')
      await ready('!!(' + button('Show Less') + ')')
      await capture('ats-after-keywords-expanded', () => scrollTo('Keywords Not Matched', 'h3'))
    }
    if (slug === 'skills') {
      await ready('document.body.innerText.includes("Skills Not Matched") && document.body.innerText.includes("Skills Matched")')
      await capture('ats-after-skills-lists', () => scrollTo('Skills Not Matched', 'h3'))
    }
  }
  await click('PDF preview')
  await click('Normal')
  await ready(pdfReady, 'Normal PDF')
  await capture('run-pdf-normal', () => ready(pdfReady))
  contents.debugger.attach('1.3')
  try {
    await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false })
    await ready(`(() => {
      const canvas = document.querySelector('[aria-label="Resume PDF"]:not([hidden]) canvas');
      return devicePixelRatio === 2 && canvas && Math.abs(canvas.width / canvas.getBoundingClientRect().width - 2) < 0.01;
    })()`, 'PDF renders at 2x device pixel ratio')
  } finally {
    await contents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride')
    contents.debugger.detach()
  }
  await click('ATS safe')
  await ready(pdfReady, 'ATS safe PDF')
  await capture('run-pdf-ats-safe', () => ready(pdfReady))
  await click('What the ATS sees')
  await ready('[...document.querySelectorAll("pre")].some((node) => /education/i.test(node.innerText))', 'ATS text')
  await capture('run-pdf-ats-text')
  console.log('Mock Analyze and Tailor completed. Debate, Diff, LaTeX, ATS Report, and all PDF views passed.')

  await open('runs', 'Runs')
  await ready('document.body.innerText.includes("Software Development Intern")')
  await capture('runs-populated')
  {
    await open('profile', 'Profile')
    await heading('Jordan Lee', 'h2')
    await capture('profile-identity')
    await capture('profile-skills', () => scrollTo('Skills'))
    await capture('profile-bullets', () => scrollTo('Bullet library'))
    await capture('profile-facts', () => scrollTo('Facts'))
    await click('Add fact')
    await click('Save fact', '[role=dialog]')
    await ready('document.activeElement.name === "fact-section" && document.body.innerText.includes("Enter a section.")')
    await capture('profile-add-fact-validation')
    await input('[name=fact-section]', 'Smoke verification')
    const factText = 'Built a keyboard accessible verification form.'
    await input('[name=fact-text]', factText)
    await capture('profile-add-fact')
    await click('Save fact', '[role=dialog]')
    await ready('!' + dialogOpen)
    const added = (await invoke('profile:get')).facts.find(({ text }) => text === factText)
    assert.equal(added.section, 'Smoke verification')
    assert.equal(added.sources[0].type, 'manual')
    await click('Add fact to Smoke verification')
    await ready('document.activeElement.name === "fact-text" && document.querySelector("[name=fact-section]").value === "Smoke verification"')
    await click('Cancel', '[role=dialog]')

    // Import a disposable revision with a supported change from the existing model fixture.
    const changedResume = join(sandbox, 'resume-source-smoke.tex')
    const originalResume = await fs.readFile(baseline, 'utf8')
    const revisedResume = originalResume.replace('24\\%', '29\\%')
    assert.notEqual(revisedResume, originalResume)
    await fs.writeFile(changedResume, revisedResume)
    const importedResume = await invoke('resumes:upload', { filePath: changedResume })
    const proposal = await waitFor('Resume fact proposal', async () => (await invoke('proposals:pending'))
      .find(({ action, target }) => action === 'update_fact' && target === 'fact:O12'))
    assert.equal((await invoke('proposals:approve', { ids: [proposal.id] })).applied.length, 1)

    await open('notes', 'Notes')
    await capture('notes-empty')
    await click('New note')
    await ready('!!document.querySelector("textarea[name=note-text]")')
    await input('[name=note-title]', 'Project notes')
    await input('[name=note-text]', await fs.readFile(join(root, 'mock', 'fixtures', 'brain_dump_note.md'), 'utf8'))
    await capture('notes-editor')
    await click('Extract')
    await heading('Extraction review', 'h2')
    await capture('notes-extraction', () => scrollTo('Extraction review'))
    await ready('!!document.querySelector("[name=note-answer]")')
    await capture('notes-questions', () => evaluate('document.querySelector("[name=note-answer]").closest("form").scrollIntoView({ block: "center" })'))
    await click('Approve', '.notes-container')
    const noteFact = await waitFor('Note fact approved', async () => (await invoke('profile:get')).facts
      .find(({ sources }) => sources.some(({ type }) => type === 'brain_dump')))

    await click('New note')
    await ready('document.querySelector("[name=note-title]")?.value === "Untitled"')
    await input('[name=note-title]', 'Unrelated note')
    await input('[name=note-text]', 'This note discusses keyboard navigation.')
    await click('Extract')
    const droppedNote = '.notes-container details'
    await ready(`document.querySelector('${droppedNote} summary')?.textContent.includes('Not proposed') && !document.querySelector('${droppedNote}').open`)
    await evaluate(`document.querySelector('${droppedNote} summary').click()`)
    await ready(`document.querySelector('${droppedNote}').innerText.includes('Quote not found in this note.') && !document.querySelector('${droppedNote} button')`)
    await capture('notes-dropped-proposal', () => evaluate(`document.querySelector('${droppedNote}').scrollIntoView({ block: 'center' })`))

    // The assistant fixture has no chat fact proposals. Seed a historical chat source and drop in the disposable workspace.
    const sourceSession = 'smoke-chat-source'
    const sourceMessage = 'smoke-source-message'
    const sourceQuote = 'The verification form accepts keyboard input.'
    const ts = new Date().toISOString()
    const dropped = { proposal: JSON.parse(await fs.readFile(join(root, 'mock', 'fixtures', 'brain_dump.json'), 'utf8')).proposals[0],
      reason: 'Quote not found in your messages.' }
    const chatFile = join(sandbox, 'workspace', 'chat', sourceSession + '.jsonl')
    const chatMessage = { id: sourceMessage, role: 'user', text: sourceQuote, input_mode: 'text', ts, proposalIds: [] }
    const chatHistory = [chatMessage, { ...chatMessage, id: 'smoke-source-answer', role: 'assistant', text: 'Review the source.', dropped: [dropped] }]
    for (let index = 0; index < 16; index++) chatHistory.push({ ...chatMessage, id: 'smoke-followup-' + index, text: 'A later message.' })
    await fs.writeFile(chatFile, chatHistory.map((item) => JSON.stringify(item)).join('\n') + '\n')
    const profileFile = join(sandbox, 'workspace', 'profile', 'profile.json')
    const savedProfile = JSON.parse(await fs.readFile(profileFile, 'utf8'))
    savedProfile.facts.find(({ id }) => id === added.id).sources.push({ type: 'chat', ref: sourceMessage, quote: sourceQuote })
    await fs.writeFile(profileFile, JSON.stringify(savedProfile))

    const sourceLink = (prefix) => ready(`(() => {
      const link = document.querySelector(${JSON.stringify('main a[href^="#' + prefix + '"]')});
      if (!link) return false;
      link.click();
      return true;
    })()`, 'Open profile source ' + prefix)
    const highlighted = 'mark[data-source-quote]'
    await open('profile', 'Profile')
    await sourceLink('resumes/source?')
    await heading(importedResume.meta.name)
    await ready(`document.querySelector('${highlighted}')?.textContent.includes('29')`, 'Resume line is highlighted')
    await capture('source-resume', () => evaluate(`document.querySelector('${highlighted}').scrollIntoView({ block: 'center' })`))
    await open('profile', 'Profile')
    const noteSource = noteFact.sources.find(({ type }) => type === 'brain_dump')
    await sourceLink('notes/' + encodeURIComponent(noteSource.ref) + '?')
    await ready(`document.querySelector('[name=note-title]')?.value === 'Project notes' && document.querySelector('${highlighted}')?.textContent === ${JSON.stringify(noteSource.quote)}`, 'Older note and quote are selected')
    await capture('source-note', () => evaluate(`document.querySelector('${highlighted}').scrollIntoView({ block: 'center' })`))
    await open('profile', 'Profile')
    await sourceLink('chat?')
    await heading('Assistant')
    await ready(`(() => {
      const message = document.activeElement;
      if (document.querySelector('[name=chat-session]')?.value !== '${sourceSession}' || message.dataset.sourceMessage !== '${sourceMessage}') return false;
      return message.getBoundingClientRect().top >= message.closest('.overflow-auto').getBoundingClientRect().top;
    })()`, 'Chat source message is focused and scrolled into view')
    await capture('source-chat')
    const droppedChat = 'section[aria-label="Assistant chat"] details'
    await ready(`document.querySelector(${JSON.stringify(droppedChat + ' summary')})?.textContent.includes('Not proposed') && !document.querySelector(${JSON.stringify(droppedChat)}).open`)
    await evaluate(`document.querySelector(${JSON.stringify(droppedChat + ' summary')}).click()`)
    await ready(`document.querySelector(${JSON.stringify(droppedChat)}).innerText.includes('Quote not found in your messages.') && !document.querySelector(${JSON.stringify(droppedChat + ' button')})`)
    await capture('chat-dropped-proposal', () => evaluate(`document.querySelector(${JSON.stringify(droppedChat)}).scrollIntoView({ block: 'nearest' })`))
    await click('New conversation')
    await ready(`document.querySelector('[name=chat-session]')?.value !== '${sourceSession}'`)
    await click('Close chat')
    await heading('Profile')
    console.log('Global and section Add fact, resume, note and chat source jumps, and read-only dropped proposal cards passed.')
  }

  if (screenshots) {
    await open('history', 'History')
    await ready('!!document.querySelector("[aria-label=\\"Workspace commits\\"] button")')
    await evaluate('document.querySelector("[aria-label=\\"Workspace commits\\"] button").click()')
    await ready('!!document.querySelector("main pre")', 'History diff loaded')
    await capture('history-diff')

    await open('settings', 'Settings')
    for (const [tab, sections] of [
      ['Tools and models', ['CLI paths', 'Models', 'Model roles']],
      ['Voice', ['Voice input']],
      ['Debate and layout', ['Debate', 'Layout knob limits', 'Margins (in)']],
      ['Rules and checks', ['ATS Rules', 'Fixed ATS checks', 'My Rules Markdown', 'My Rules JSON', 'Style rules']],
      ['Template and workspace', ['LaTeX template', 'Seed profile', 'Workspace archive']]
    ]) {
      const target = button(tab, '[aria-label="Settings sections"]')
      await ready(`(() => { const tab = ${target}; if (!tab) return false; tab.focus(); return true; })()`, 'Focus ' + tab)
      press('Enter')
      await ready(`(${target})?.getAttribute('aria-selected') === 'true'`, 'Select ' + tab)
      for (const section of sections) {
        await capture('settings-' + section.toLowerCase().replace(/[^a-z]+/g, '-').replace(/-$/, ''),
          () => scrollTo(section, 'h2, legend'))
      }
    }

    await open('doctor', 'Doctor')
    const checks = await invoke('doctor:run')
    await ready('!!document.querySelector("main h3")')
    console.log('Doctor checks: ' + checks.checks.map(({ label, ok }) => label + ' ' + (ok ? 'passed' : 'needs attention')).join(', '))
    await capture('doctor-checks')
    await capture('doctor-speech', () => scrollTo('Detected CLI flags'))
    await click('Install speech model')
    await heading('Set up voice input', '[role=dialog] h2')
    await capture('speech-setup')
    press('Escape')
    await ready('!' + dialogOpen)
  }

  await open('runs', 'Runs')
  await evaluate('document.querySelector("#app-main").focus()')
  press('Tab')
  await ready('document.activeElement.matches(":focus-visible") && getComputedStyle(document.activeElement).outlineStyle !== "none"', 'Visible keyboard focus')
  await capture('keyboard-focus')
  press('P', ['control', 'shift'])
  await ready(dialogOpen, 'Ctrl+Shift+P opens Pending changes')
  press('Escape')
  await ready('!' + dialogOpen, 'Escape closes Pending changes')
  press('/', ['shift'])
  await heading('Keyboard shortcuts', '[role=dialog] h2')
  await capture('keyboard-shortcuts')
  press('Escape')
  await ready('!' + dialogOpen, 'Escape closes keyboard shortcuts')
  press('J', ['control'])
  await ready('!!document.querySelector("section[aria-label=\\"Assistant chat\\"]:not([hidden])")', 'Ctrl+J opens chat')
  await capture('chat-docked', () => ready(`(() => {
    const runs = document.querySelector('.runs-table-container');
    return runs && runs.scrollWidth <= runs.clientWidth;
  })()`, 'Runs table fits with chat open'))
  press('J', ['control'])
  await ready('!document.querySelector("section[aria-label=\\"Assistant chat\\"]:not([hidden])")', 'Ctrl+J closes chat')
  press('J', ['control'])
  await click('Open full page chat')
  await heading('Assistant')
  await capture('chat-full-page')

  const composer = 'textarea[name=chat-message]'
  await ready('Boolean(document.querySelector(' + JSON.stringify(composer) + '))')
  const value = () => evaluate('document.querySelector(' + JSON.stringify(composer) + ').value')
  const session = await evaluate('document.querySelector("select[name=chat-session]").value')
  const transcript = /\bupdat\w*\b.*\b(?:gpa|g\s+p\s+a)\b/i
  assert.ok((await invoke('speech:status')).ready)
  assert.equal((await invoke('settings:get')).voice.auto_send, false)
  assert.ok(observedRendererRequests > 0, 'The renderer request observer did not receive any traffic.')
  const startCounts = { renderer: requests.renderer.length, main: requests.main.length }
  nativeKey('Space', ['control'])
  await waitFor('Live partial transcript', async () => {
    const recording = await evaluate('!!(' + button('Stop recording') + ')')
    const text = await value()
    return recording && transcript.test(text) && text
  }, 35_000)
  await capture('voice-recording')
  assert.deepEqual(await invoke('chat:messages', { session }), [])
  nativeKey('Space', ['control'], 'keyUp')
  await ready('!document.querySelector(' + JSON.stringify(composer) + ').readOnly', 'Editable final transcript')
  const final = await value()
  assert.match(final, transcript)
  assert.deepEqual(await invoke('chat:messages', { session }), [])
  const noAudio = async () => {
    const entries = await fs.readdir(sandbox, { recursive: true })
    return !entries.some((name) => /\.wav$/i.test(name) || /resume-tailor-speech-/.test(name))
  }
  await waitFor('Temporary audio cleaned up after transcription', noAudio)

  await key('Enter', composer)
  await waitFor('Chat sends the voice draft only after Enter', async () => {
    const messages = await invoke('chat:messages', { session })
    return messages.some((message) => message.role === 'user' && message.input_mode === 'voice' && message.text === final) &&
      messages.some((message) => message.role === 'assistant')
  })
  await capture('chat-conversation')
  await click('New conversation')
  const canceledSession = await waitFor('New chat for cancellation check', async () => {
    const next = await evaluate('document.querySelector("select[name=chat-session]").value')
    return next !== session && next
  })

  await input(composer, 'Keep this draft.')
  nativeKey('Space', ['control'])
  await waitFor('Partial before cancellation', async () => transcript.test(await value()), 35_000)
  press('Escape')
  nativeKey('Space', ['control'], 'keyUp')
  await ready('!!(' + button('Start recording') + ')')
  assert.equal(await value(), 'Keep this draft.')
  assert.deepEqual(await invoke('chat:messages', { session: canceledSession }), [])
  await waitFor('Temporary audio cleaned up after Escape', noAudio)
  const observed = {
    renderer: requests.renderer.slice(startCounts.renderer),
    main: requests.main.slice(startCounts.main)
  }
  console.log('Network attempts during microphone capture, transcription, and Escape:', JSON.stringify(observed))
  assert.deepEqual(observed, { renderer: [], main: [] })

  console.log('Local Whisper partial and final transcript, review before send, and Escape cleanup passed.')
  console.log('Ctrl+Shift+N, Ctrl+Shift+P, Ctrl+J, Ctrl+Space press/release, Escape, ?, and visible keyboard focus passed.')
}

if (process.type === 'browser') {
  checkApp().then(() => require('electron').app.exit(0), (error) => {
    console.error(error)
    require('electron').app.exit(1)
  })
} else {
  launch().then(() => screenshots && !licenseOnly && launch('deadlock')).catch((error) => { console.error(error); process.exitCode = 1 })
}
