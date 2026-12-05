const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { channel } = require('node:diagnostics_channel')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { isAbsolute, join, relative, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

const root = resolve(__dirname, '..')
const baseline = join(root, 'package', 'templates', 'resume_baseline_full.tex')
const fixture = join(root, 'mock', 'fixtures', 'tql_job_description.txt')
const screenshots = process.env.RT_SCREENSHOTS && resolve(process.env.RT_SCREENSHOTS)
const licenseOnly = process.argv.includes('--license') || process.env.RT_SMOKE_LICENSE === '1'
const legalOnly = process.argv.includes('--legal') || process.env.RT_SMOKE_LEGAL === '1'
const pendingOnly = process.argv.includes('--pending') || process.env.RT_SMOKE_PENDING === '1'
const controlsOnly = process.argv.includes('--controls') || process.env.RT_SMOKE_CONTROLS === '1'
const deadlockOnly = process.argv.includes('--deadlock')
const importsOnly = process.argv.includes('--imports') || process.env.RT_SMOKE_IMPORTS === '1'
const templatesOnly = process.argv.includes('--templates') || process.env.RT_SMOKE_TEMPLATES === '1'
const workspaceCopy = process.env.RT_SMOKE_WORKSPACE_COPY

async function launch(scenario = 'normal') {
  const sandbox = await fs.mkdtemp(join(tmpdir(), 'rt-electron-smoke-'))
  try {
    const modelDir = join(sandbox, 'user-data', 'models')
    const scratch = join(sandbox, 'temp')
    await Promise.all([fs.mkdir(modelDir, { recursive: true }), fs.mkdir(scratch)])
    if (scenario === 'private') {
      const source = await fs.realpath(workspaceCopy)
      const fromTemp = relative(await fs.realpath(tmpdir()), source)
      assert.ok(fromTemp && !fromTemp.startsWith('..') && !isAbsolute(fromTemp), 'Use a workspace copy inside the OS temp folder.')
      await fs.cp(source, join(sandbox, 'workspace'), { recursive: true })
    }
    if (legalOnly && scenario !== 'private') {
      const profile = join(sandbox, 'workspace', 'profile')
      await fs.mkdir(profile, { recursive: true })
      await fs.copyFile(join(root, 'package', 'data', 'seed', 'identity.json'), join(profile, 'identity.json'))
    } else {
      await fs.copyFile(join(root, 'resources', 'whisper', 'dev-models', 'ggml-base.en.bin'), join(modelDir, 'ggml-base.en.bin'))
    }
    const privateScreenshots = scenario === 'private' ? await fs.mkdtemp(join(tmpdir(), 'resumingo-pending-screenshots-')) : ''
    const env = { ...process.env, ELECTRON_RENDERER_URL: '', RESUME_TAILOR_MOCK: '1', RESUME_TAILOR_FAKE_AUDIO: '1',
      RT_MOCK_SCENARIO: scenario === 'private' ? 'normal' : scenario, RT_MOCK_DELAY_MS: screenshots ? '2200' : '950',
      RT_SMOKE_LICENSE: licenseOnly ? '1' : '0',
      RT_SMOKE_LEGAL: legalOnly ? '1' : '0',
      RT_SMOKE_PENDING: pendingOnly ? '1' : '0',
      RT_SMOKE_CONTROLS: controlsOnly ? '1' : '0',
      RT_SMOKE_IMPORTS: importsOnly ? '1' : '0',
      RT_SMOKE_TEMPLATES: templatesOnly ? '1' : '0',
      RT_SMOKE_PRIVATE_SCREENSHOTS: privateScreenshots,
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
      if (privateScreenshots) console.log('Private Pending changes screenshots saved to ' + privateScreenshots)
    } finally {
      clearTimeout(timer)
    }
  } finally {
    await fs.rm(sandbox, { force: true, recursive: true, maxRetries: 10, retryDelay: 300 })
  }
}

async function checkApp() {
  const { app, dialog, ipcMain, net, shell } = require('electron')
  const sandbox = process.argv[2]
  const deadlock = process.env.RT_MOCK_SCENARIO === 'deadlock'
  const privateScreenshots = process.env.RT_SMOKE_PRIVATE_SCREENSHOTS
  const userData = join(sandbox, 'user-data')
  app.setPath('userData', userData)
  app.setAppPath(root)
  const nativeDialogs = new Map()
  const openedPaths = []
  const openedLegalLinks = []
  const acceptanceRequests = []
  if (legalOnly) {
    shell.openExternal = async (url) => { openedLegalLinks.push(url) }
    const register = ipcMain.handle.bind(ipcMain)
    ipcMain.handle = (name, handler) => register(name, (event, request) => {
      if (name === 'app:acceptLegal') acceptanceRequests.push(request)
      return handler(event, request)
    })
  }
  dialog.showOpenDialog = async (_window, options) => {
    const path = nativeDialogs.get(options.title)
    nativeDialogs.delete(options.title)
    return { canceled: !path, filePaths: path ? [path] : [] }
  }
  dialog.showSaveDialog = async (_window, options) => {
    const path = nativeDialogs.get(options.title)
    nativeDialogs.delete(options.title)
    return { canceled: !path, filePath: path }
  }
  shell.openPath = async (path) => { openedPaths.push(path); return '' }

  const requests = { renderer: [], main: [] }
  const rendererErrors = []
  const mainErrors = []
  const unhandled = []
  const logError = console.error.bind(console)
  console.error = (...args) => {
    const message = args.map(String).join(' ')
    if (message.includes("'workspace:get'") && message.includes('Accept the Privacy Policy and Terms')) return
    mainErrors.push(message)
    if (!privateScreenshots) logError(...args)
  }
  process.on('unhandledRejection', (error) => unhandled.push(error))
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
    if (legalOnly) {
      window.show = () => {}
      window.webContents.setBackgroundThrottling(false)
    }
    window.webContents.once('did-finish-load', () => done(window))
  }))
  require(join(root, 'out', 'main', 'index.js'))
  const window = await windowReady
  const contents = window.webContents
  contents.setBackgroundThrottling(false)
  window.setSize(1400, 860)
  const evaluate = (source) => contents.executeJavaScript(source)
  const observeWindow = () => evaluate('(() => { window.addEventListener("unhandledrejection", () => { document.documentElement.dataset.smokeUnhandled = "true" }); window.confirm = () => true })()')
  await observeWindow()
  const invoke = (name, args) => evaluate('window.api.invoke(' + JSON.stringify(name) + ', ' + JSON.stringify(args) + ')')

  async function waitFor(label, test, timeout = 30_000) {
    const end = Date.now() + timeout
    while (Date.now() < end) {
      const value = await test()
      if (value) return value
      await delay(100)
    }
    if (privateScreenshots) throw new Error('A private workspace smoke assertion timed out.')
    const details = await evaluate('document.body.innerText.slice(0, 1200) + "\\n…\\n" + document.body.innerText.slice(-1600)')
    const pdfState = await evaluate('(() => { const pages = document.querySelector("[role=img][aria-label=\\"Resume PDF\\"]");' +
      'return pages ? JSON.stringify({ visibility: document.visibilityState, width: pages.parentElement.clientWidth, canvases: pages.children.length }) : ""; })()')
    throw new Error(label + ' timed out.\n' + details + '\n' + pdfState + '\n' + rendererErrors.join('\n'))
  }

  const ready = (source, label = source) => waitFor(label, () => evaluate(source))
  const navigate = (route) => evaluate('location.hash = ' + JSON.stringify(route))
  const button = (name, scope = 'body') => '[' +
    '...document.querySelectorAll(' + JSON.stringify(scope + ' button') + ')' +
    '].find((button) => button.getClientRects().length && !button.disabled && ' +
    '(button.textContent.trim() === ' + JSON.stringify(name) +
    ' || button.getAttribute("aria-label") === ' + JSON.stringify(name) + '))'
  const click = (name, scope) => ready('(() => {const target = ' + button(name, scope) +
    '; if (!target) return false; if (target.matches(\'[role="tab"]\')) target.dispatchEvent(new MouseEvent("mousedown", {bubbles:true,button:0}));' +
    'target.click(); return true})()', 'Click ' + name)

  const input = (selector, value) => evaluate('(() => { ' +
    'const target = document.querySelector(' + JSON.stringify(selector) + ');' +
    'Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), "value").set.call(target, ' + JSON.stringify(value) + ');' +
    'target.dispatchEvent(new Event("input", { bubbles: true })); })()')
  const choose = (selector, value) => evaluate('(() => {' +
    'const target = document.querySelector(' + JSON.stringify(selector) + ');' +
    'target.value = ' + JSON.stringify(value) + '; target.dispatchEvent(new Event("change", { bubbles: true })); })()')
  const link = (selector) => ready('(() => { const target = document.querySelector(' + JSON.stringify(selector) +
    '); if (!target?.getClientRects().length) return false; target.click(); return true })()', 'Follow app link')
  const sidebar = (route, title) => link('nav[aria-label="Workspace"] a[href="#' + route + '"]').then(() => heading(title))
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
  const tray = '[role=dialog]'
  const proposalScope = ({ id }) => tray + ' [data-proposal-id=' + JSON.stringify(id) + ']'
  const proposalCheckbox = ({ id }) => tray + ' div:has(> [data-proposal-id=' + JSON.stringify(id) + ']) input[name=selected-proposal]'
  const openTray = () => evaluate('document.querySelector(\'button[title="Pending changes"]\').click()').then(() => heading('Pending changes', tray + ' h2'))
  const closeTray = async () => { await click('Close', tray); await ready('!' + dialogOpen) }
  async function checkImport(title, message, undo = false, expectedPending = []) {
    const control = '(() => { const toast = [...document.querySelectorAll("li[data-state=open]")]' +
      '.find((item) => item.textContent.includes(' + JSON.stringify(title) + '));' +
      'return toast && [...toast.querySelectorAll("button")].find((button) => button.textContent.trim() === "Undo"); })()'
    await ready('Boolean(' + control + ')', title + ' Undo toast')
    const [entry] = await invoke('history:log', { limit: 1 })
    assert.match(entry.message, message)
    assert.deepEqual(await invoke('proposals:pending'), expectedPending)
    if (undo) {
      await evaluate('(' + control + ').click()')
      await waitFor('Import was undone', async () => (await invoke('history:log', { limit: 1 }))[0].message === 'Undo: ' + entry.message)
    }
  }

  async function checkSeedFolder(undo = false) {
    const expectedPending = await invoke('proposals:pending')
    const seedFolder = join(sandbox, 'seed-import')
    await fs.cp(join(root, 'package', 'data', 'seed'), seedFolder, { recursive: true })
    const seedIdentity = join(seedFolder, 'identity.json')
    const seedData = JSON.parse(await fs.readFile(seedIdentity, 'utf8'))
    await fs.writeFile(seedIdentity, JSON.stringify({ ...seedData, name: 'Smoke Seed Name' }))
    nativeDialogs.set('Select a seed folder', seedFolder)
    await click('Import seed from a folder\u2026')
    await waitFor('Seed folder updated the identity', async () => (await invoke('profile:get')).identity.name === 'Smoke Seed Name')
    await checkImport('Seed profile imported', /^Imported seed-import:/, undo, expectedPending)
  }

  async function checkResumeRevision(undo = false) {
    await sidebar('resumes', 'Resumes')
    const changedResume = join(sandbox, 'resume-source-smoke.tex')
    const originalResume = await fs.readFile(baseline, 'utf8')
    const revisedResume = originalResume.replace('24\\%', '29\\%')
    assert.notEqual(revisedResume, originalResume)
    await fs.writeFile(changedResume, revisedResume)
    nativeDialogs.set('Choose a resume', changedResume)
    await click('Upload resume')
    const meta = await waitFor('Revised upload saved', async () => (await invoke('resumes:list'))
      .find(({ name }) => name === 'resume-source-smoke.tex'))
    await checkImport('Imported resume-source-smoke.tex', /^Imported resume-source-smoke\.tex: 1 facts, identity, 0 skills$/, undo)
    const fact = (await invoke('profile:get')).facts.find(({ id }) => id === 'O12')
    assert.match(fact.text, undo ? /24%/ : /29%/)
    await open('resumes/' + meta.id + '/import', meta.name)
    await heading('Import details', 'h2')
    assert.equal(await evaluate('Boolean(document.querySelector("main [data-proposal-id]"))'), false)
    return { meta }
  }

  async function checkChatRunAction() {
    await sidebar('runs', 'Runs')
    await click('Toggle assistant chat')
    const chat = 'section[aria-label="Assistant chat"]'
    await ready('!!document.querySelector("textarea[name=chat-message]")')
    await click('New conversation', chat)
    const session = await evaluate('document.querySelector("[name=chat-session]").value')
    await input('[name=chat-message]', 'Start a run for the smoke test.')
    await click('Send message', chat)
    const turn = await waitFor('Chat ran the action', async () => (await invoke('chat:messages', { session }))
      .find(({ role, actionResults }) => role === 'assistant' && actionResults?.some(({ message }) => message.startsWith('Started '))))
    assert.deepEqual(turn.proposalIds, [])
    assert.deepEqual(await invoke('proposals:pending'), [])
    assert.ok((await invoke('runs:list')).some(({ status }) => status === 'analyzing' || status === 'analyzed'))
    await ready('document.querySelector(' + JSON.stringify(chat) + ').innerText.includes("Started the ")', 'Chat result chip')
    console.log('Direct resume and seed imports, Undo, History, and chat run action passed.')
  }

  const proposalStatus = async (record) => (await invoke('proposals:history', { limit: 10000 })).find(({ id }) => id === record.id)
  const assertClean = async () => {
    assert.ok(rendererErrors.length === 0, privateScreenshots ? 'Private workspace logged a renderer error.' : rendererErrors.join('\n'))
    assert.ok(mainErrors.length === 0, privateScreenshots ? 'Private workspace logged a main process error.' : mainErrors.join('\n'))
    assert.ok(unhandled.length === 0, privateScreenshots ? 'Private workspace had an unhandled rejection.' : unhandled.map(String).join('\n'))
    assert.notEqual(await evaluate('document.documentElement.dataset.smokeUnhandled'), 'true', 'Unhandled renderer rejection.')
  }

  async function exercisePendingTray(records) {
    const stale = records.find(({ target }) => target === 'identity.name')
    const invalid = records.find(({ action }) => action === 'add_fact')
    assert.ok(stale && invalid)
    const staleCard = proposalScope(stale)
    const invalidCard = proposalScope(invalid)
    const visible = (scope, phrase) => ready('document.querySelector(' + JSON.stringify(scope) + ')?.innerText.includes(' + JSON.stringify(phrase) + ')', 'Review ' + phrase)
    const savePrivate = async (name) => {
      if (privateScreenshots) {
        await evaluate('document.fonts.ready.then(() => new Promise(requestAnimationFrame))')
        await fs.writeFile(join(privateScreenshots, name + '.png'), (await contents.capturePage()).toPNG())
      }
    }
    const hasDisabledReason = (scope, name) => ready('(() => {' +
      'const target = [...document.querySelectorAll(' + JSON.stringify(scope + ' button') + ')]' +
      '.find((item) => item.textContent.trim() === ' + JSON.stringify(name) + ');' +
      'return target?.disabled && Boolean(target.parentElement.dataset.disabledReason);})()', 'Disabled reason for ' + name)
    await openTray()
    await visible(staleCard, 'Current value')
    await hasDisabledReason(staleCard, 'Approve')
    assert.ok(await evaluate('Boolean(document.querySelector(' + JSON.stringify(proposalCheckbox(stale) + ':disabled') + ')?.closest("[data-disabled-reason]"))'))
    await savePrivate('pending-current-value')

    if (stale.questions.length) {
      await input(staleCard + ' [name=proposal-answer]', 'Use the name in title case.')
      await click('Save answer', staleCard)
      await waitFor('Answer persisted', async () => (await proposalStatus(stale))?.answers?.[stale.questions[0]] === 'Use the name in title case.')
    }
    await click('Refresh', staleCard)
    await visible(staleCard, 'Already applied')
    await savePrivate('pending-already-applied')

    const useCapitalization = stale.after.toLowerCase().replace(/(^|[\s\p{Pd}'’])(\p{L})/gu, (_, prefix, letter) => prefix + letter.toUpperCase())
    await click('Use ' + useCapitalization + ' style capitalization', staleCard)
    await waitFor('Capitalization edit saved', async () => (await proposalStatus(stale))?.after === useCapitalization)
    await visible(staleCard, 'Ready to approve')
    await click('Approve', staleCard)
    await waitFor('Edited name approved', async () => (await proposalStatus(stale))?.status === 'edited_and_approved')
    assert.ok((await invoke('profile:get')).identity.name === useCapitalization)

    await click('Refresh all stale', tray)
    const duplicates = await waitFor('Bulk refresh classified duplicates', async () => {
      const items = (await invoke('proposals:pending')).filter(({ status }) => status === 'already_applied')
      return items.length && items
    })
    const duplicate = duplicates.find((item) => item.id !== stale.id)
    await click('Dismiss', proposalScope(duplicate))
    await waitFor('Already applied record dismissed', async () => (await proposalStatus(duplicate))?.dismissedAt)

    if (privateScreenshots) {
      await evaluate('document.querySelector(' + JSON.stringify(invalidCard) + ')?.scrollIntoView({block:"center"})')
    }
    await visible(invalidCard, 'The source quote does not contain these numbers')
    await click('Edit', invalidCard)
    await hasDisabledReason(invalidCard, 'Save edit')
    const revised = invalid.fact.source.quote
    await input(invalidCard + ' [name=proposal-value]', revised)
    await visible(invalidCard, 'Ready to save')
    await click('Save edit', invalidCard)
    await visible(invalidCard, 'Ready to approve')
    const select = proposalCheckbox(invalid)
    await ready('Boolean(document.querySelector(' + JSON.stringify(select + ':enabled') + '))')
    await evaluate('document.querySelector(' + JSON.stringify(select) + ').click()')
    await click('Approve selected (1)', tray)
    await waitFor('Batch selection approved', async () => (await proposalStatus(invalid))?.status === 'edited_and_approved')
    assert.ok((await proposalStatus(invalid)).fact.text === revised)

    const reject = records.find(({ action }) => action === 'add_skill')
    await click('Reject', proposalScope(reject))
    await input(proposalScope(reject) + ' [name=rejection-reason]', 'Leave this one out.')
    await click('Reject proposal', proposalScope(reject))
    await waitFor('Rejection persisted', async () => (await proposalStatus(reject))?.status === 'rejected')
    const high = await invoke('proposals:pending')
    const eligibleHigh = []
    for (const record of high.filter(({ status, confidence }) => status === 'pending' && confidence === 'high')) {
      if ((await invoke('proposals:validate', { id: record.id })).ok) eligibleHigh.push(record)
    }
    if (eligibleHigh.length) {
      await click('Approve all high confidence', tray)
      await waitFor('Ready high-confidence proposals approved', async () => {
        const history = await invoke('proposals:history', { limit: 10000 })
        return eligibleHigh.every(({ id }) => history.some((item) => item.id === id && item.status.includes('approved')))
      })
    }
    await click('Clear', tray)
    await click('Cancel', tray)
    assert.ok((await invoke('proposals:pending')).length > 0)
    await click('Clear', tray)
    await click('Clear changes', tray)
    await ready('document.querySelector("[role=dialog]")?.innerText.includes("No pending changes")')
    assert.deepEqual(await invoke('proposals:pending'), [])
    await closeTray()
    console.log('Pending changes refresh, capitalization, answers, dismiss, live fact edit, select, approve, reject, and clear passed.')
  }

  async function seedPendingSmoke() {
    const identity = (await invoke('profile:get')).identity
    await invoke('edit:manual', { target: 'identity.name', after: 'SAMPLE EXAMPLE' })
    const source = { type: 'chat', ref: 'fixture', quote: 'Tested 7 cases.' }
    const chat = { id: source.ref, role: 'user', text: source.quote, input_mode: 'text', proposalIds: [], ts: new Date().toISOString() }
    await fs.writeFile(join(sandbox, 'workspace', 'chat', 'smoke-proposals.jsonl'), JSON.stringify(chat) + '\n')
    const records = [
      { action: 'update_identity', target: 'identity.name', before: '', after: 'SAMPLE EXAMPLE', questions: ['How should the name be capitalized?'] },
      { action: 'update_identity', target: 'identity.education.school', before: 'Old school', after: identity.education.school },
      { action: 'add_fact', target: 'fact:new', before: null, after: 'Tested 9 cases.',
        fact: { source, text: 'Tested 9 cases.', section: 'Smoke', numbers: ['9'], id_suggestion: 'SM1' } },
      { action: 'add_skill', target: 'skills.verified', before: null, after: 'Smoke rejected skill' },
      { action: 'add_skill', target: 'skills.verified', before: null, after: 'Smoke bulk skill' },
      { action: 'add_skill', target: 'skills.verified', before: null, after: 'Smoke cleared skill', confidence: 'medium' }
    ].map((record) => ({
      id: randomUUID(), fact: null, questions: [], reason: 'Mock smoke fixture.', confidence: 'high',
      summary: 'Review ' + record.target, origin: { type: 'chat', ref: source.ref }, status: 'pending',
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...record
    }))
    await fs.appendFile(join(sandbox, 'workspace', 'proposals', 'history.jsonl'), records.map((item) => JSON.stringify(item) + '\n').join(''))
    return records
  }

  async function exerciseProfileAndHistory() {
    await sidebar('profile', 'Profile')
    const original = (await invoke('profile:get')).identity.name
    await click('Edit identity')
    const name = '[name="identity.name"]'
    await input(name, 'Smoke Profile Name')
    await click('Save', 'form:has(' + name + ')')
    await waitFor('Identity edit saved', async () => (await invoke('profile:get')).identity.name === 'Smoke Profile Name')
    await heading('Smoke Profile Name', 'h2')
    await click('Close identity editor')
    await sidebar('history', 'History')
    const commits = 'nav[aria-label="Workspace commits"]'
    await ready('Boolean(document.querySelector(' + JSON.stringify(commits + ' button') + ')?.textContent.includes("Edit Name"))', 'Identity commit listed')
    await evaluate('document.querySelector(' + JSON.stringify(commits + ' button') + ').click()')
    await ready('Boolean(document.querySelector("main pre")?.innerText.includes("Smoke Profile Name"))', 'Identity diff shown')
    await capture('history-diff')
    await click('Undo')
    await heading('Undo this commit?', tray + ' h2')
    await click('Undo commit', tray)
    await waitFor('History undo restored identity', async () => (await invoke('profile:get')).identity.name === original)
    await ready('!' + dialogOpen)

    await sidebar('profile', 'Profile')
    await click('Add fact')
    await input('[name=fact-section]', 'Smoke')
    await input('[name=fact-text]', 'Checked 7 screens.')
    await click('Save fact', tray)
    const fact = await waitFor('Profile fact added', async () => (await invoke('profile:get')).facts
      .find(({ text }) => text === 'Checked 7 screens.'))
    const editor = 'textarea[aria-label=' + JSON.stringify('Edit ' + fact.id) + ']'
    await click('Edit fact ' + fact.id)
    await input(editor, 'Checked 8 screens.')
    await click('Save', 'li:has(' + editor + ')')
    const getFact = async () => (await invoke('profile:get')).facts.find(({ id }) => id === fact.id)
    await waitFor('Fact edit saved', async () => (await getFact()).text === 'Checked 8 screens.')
    await click('Archive fact ' + fact.id)
    await waitFor('Fact archived', async () => (await getFact()).status === 'archived')
    await click('Restore fact ' + fact.id)
    await waitFor('Fact restored', async () => (await getFact()).status === 'active')
    assert.equal((await getFact()).text, 'Checked 8 screens.')
    await input('[aria-label="Search facts"]', 'Checked 8 screens.')
    await ready('document.querySelector("main").innerText.includes("Checked 8 screens.")')

    const { skills } = await invoke('profile:get')
    const skill = skills.verified[0]?.skill
    if (skill) {
      const move = (title) => evaluate('(() => {' +
        'const chip = [...document.querySelectorAll("main [draggable=true]")].find((node) => node.textContent.trim() === ' + JSON.stringify(skill) + ');' +
        'const header = [...document.querySelectorAll("main span")].find((node) => node.textContent.trim() === ' + JSON.stringify(title) + ');' +
        'const dataTransfer = new DataTransfer();' +
        'chip.dispatchEvent(new DragEvent("dragstart", {bubbles:true,dataTransfer}));' +
        'header.parentElement.dispatchEvent(new DragEvent("drop", {bubbles:true,cancelable:true,dataTransfer}));})()')
      await move('Comfortable')
      await waitFor('Skill moved by drag and drop', async () => (await invoke('profile:get')).skills.comfortable.some((entry) => entry.skill === skill))
      await move('Verified')
      await waitFor('Skill moved back', async () => (await invoke('profile:get')).skills.verified.some((entry) => entry.skill === skill))
    }
    assert.ok(await evaluate('[...document.querySelectorAll("main h2")].some((node) => node.textContent.includes("Bullet library"))'))
    console.log('Sidebar, profile identity save, fact add/edit/archive/restore, skills drag, bullet library, and history undo passed.')
  }

  async function exerciseSettingsAndDoctor() {
    await sidebar('settings', 'Settings')
    const settingsTabs = '[aria-label="Settings sections"]'
    const tab = async (name) => {
      const target = button(name, settingsTabs)
      await ready('(() => {const item = ' + target + '; if (!item) return false; item.focus(); return true})()', 'Focus settings tab ' + name)
      press('Enter')
      await ready('(' + target + ')?.getAttribute("aria-selected") === "true"', 'Open settings tab ' + name)
    }
    const saveSetting = async (target, value, read) => {
      const field = '[name=' + JSON.stringify(target) + ']'
      await ready('Boolean(document.querySelector(' + JSON.stringify(field) + '))')
      await input(field, String(value))
      await click('Save', 'form:has(' + field + ')')
      await waitFor('Save ' + target, async () => await read() === value)
    }
    await tab('Tools and models')
    await saveSetting('settings.models.codex_model', 'smoke-fixture', async () => (await invoke('settings:get')).models.codex_model)
    await capture('settings-cli-paths')
    await tab('Voice')
    await click('Refresh microphone list')
    const oldVoice = (await invoke('settings:get')).voice.max_recording_minutes
    await saveSetting('settings.voice.max_recording_minutes', oldVoice + 1, async () => (await invoke('settings:get')).voice.max_recording_minutes)
    await capture('settings-voice-input')
    await tab('Debate and layout')
    const target = (await invoke('settings:get')).resume.ats_target
    await saveSetting('settings.resume.ats_target', target === 85 ? 86 : 85, async () => (await invoke('settings:get')).resume.ats_target)
    assert.equal((await invoke('settings:get')).debate.max_rounds, 12)
    await saveSetting('settings.debate.max_rounds', 0, async () => (await invoke('settings:get')).debate.max_rounds)
    await capture('settings-debate')
    await tab('Rules and checks')
    const firstCheck = (await invoke('rules:get')).atsChecks.checks[0]
    await saveSetting('checks.' + firstCheck.id + '.weight', firstCheck.weight + 1, async () => (await invoke('rules:get')).atsChecks.checks[0].weight)
    await capture('settings-fixed-ats-checks')
    const replaceRule = async (name, value) => {
      const save = 'Save ' + name
      contents.focus()
      await ready('(() => {' +
        'const button = [...document.querySelectorAll("main button")].find((item) => item.textContent.trim() === ' + JSON.stringify(save) + ');' +
        'const editor = button?.parentElement.parentElement.parentElement.querySelector(".monaco-editor textarea, .monaco-editor [contenteditable=true]");' +
        'if (!editor) return false; editor.focus(); return document.activeElement === editor; })()', 'Focus ' + name)
      press('A', ['control'])
      await evaluate('(() => { const clipboardData = new DataTransfer(); clipboardData.setData("text/plain", ' +
        JSON.stringify(value) + '); document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true })); })()')
      await click(save, 'main')
    }
    const rules = await invoke('rules:get')
    const line = '\n\nSmoke verification rule.\n'
    await replaceRule('ATS Rules', rules.atsRules.trimEnd() + line)
    await waitFor('ATS Rules saved', async () => (await invoke('rules:get')).atsRules.includes('Smoke verification rule.'))
    await click('Reset to default')
    await click('Save ATS Rules')
    await waitFor('ATS Rules reset saved', async () => (await invoke('rules:get')).atsRules === rules.atsRulesDefault)
    await replaceRule('My Rules Markdown', rules.myRulesMd.trimEnd() + line)
    await waitFor('My Rules Markdown saved', async () => (await invoke('rules:get')).myRulesMd.includes('Smoke verification rule.'))
    const json = JSON.parse(rules.myRulesJson)
    json.max_keyword_repeats += 1
    await replaceRule('My Rules JSON', JSON.stringify(json, null, 2))
    await waitFor('My Rules JSON saved', async () => JSON.parse((await invoke('rules:get')).myRulesJson).max_keyword_repeats === json.max_keyword_repeats)
    await replaceRule('Style rules', rules.styleRules.trimEnd() + line)
    await waitFor('Style rules saved', async () => (await invoke('rules:get')).styleRules.includes('Smoke verification rule.'))
    await tab('Template and workspace')
    await heading('LaTeX template', 'h2')
    await checkSeedFolder()
    await capture('settings-seed-profile')
    const archive = join(sandbox, 'Resumingo.zip')
    nativeDialogs.set('Export workspace', archive)
    await click('Export ZIP')
    await ready('document.querySelector("main").innerText.includes("Exported to")')
    assert.ok((await fs.stat(archive)).size)
    const before = await invoke('workspace:get')
    nativeDialogs.set('Import workspace', archive)
    await click('Import ZIP')
    await waitFor('Imported ZIP opened', async () => (await invoke('workspace:get')).path !== before.path)
    assert.equal((await invoke('settings:get')).models.codex_model, 'smoke-fixture')
    await capture('settings-workspace-archive')
    await tab('License')
    await heading('License text', 'h2')
    await capture('license')

    await link('a[aria-label^="Doctor,"]')
    await heading('Doctor')
    await click('Run checks')
    await ready('!!document.querySelector("main h3") && !!(' + button('Run checks') + ')')
    await capture('doctor-checks')
    await click('Test speech')
    await ready('document.querySelector("main").innerText.includes("Transcribed in")', 'Doctor transcribed the local test audio')
    await capture('doctor-speech')
    await click('Install speech model')
    await heading('Set up voice input', tray + ' h2')
    await choose('select[name=speech-model]', 'base.en')
    await ready('document.querySelector("select[name=speech-model]")?.value === "base.en"')
    await capture('speech-setup')
    const beforeDownload = requests.main.length
    await click('Download model', tray)
    await ready('document.querySelector("[role=dialog]")?.innerText.includes("Model installed.")')
    assert.equal(requests.main.length, beforeDownload, 'Reusing the local speech model should be offline.')
    await click('Done', tray)
    await ready('!' + dialogOpen)
    console.log('Settings tabs and saved fields, seed-folder import, ZIP round trip, license, and Doctor controls passed.')
  }

  async function exerciseCopiedWorkspace() {
    await sidebar('resumes', 'Resumes')
    const originals = await invoke('resumes:list')
    const resume = originals.find(({ is_base }) => is_base) ?? originals[0]
    await link('main a[href=' + JSON.stringify('#resumes/' + resume.id + '/import') + ']')
    await ready('Boolean(document.querySelector("main h1"))')
    await click('Text')
    await ready('Boolean(document.querySelector("main pre")?.textContent.trim())', 'Stored resume text rendered')
    if (resume.versions.at(-1).format === 'pdf') {
      await click('Preview')
      await ready(pdfReady, 'Stored resume PDF rendered')
      await click('Zoom in')
      await click('Fit width')
    }

    await sidebar('notes', 'Notes')
    await click('New note')
    await ready('document.querySelector("[name=note-title]")?.value === "Untitled"')
    const notesText = await fs.readFile(join(root, 'mock', 'fixtures', 'brain_dump_note.md'), 'utf8')
    await input('[name=note-title]', 'Smoke copy note')
    await input('[name=note-text]', notesText)
    const note = await waitFor('Copied workspace note autosaved', async () => (await invoke('notes:list'))
      .find(({ title, text }) => title === 'Smoke copy note' && text.trim() === notesText.trim()))
    await click('Extract')
    await heading('Extraction review', 'h2')
    await ready('Boolean(document.querySelector("[name=note-answer]"))')
    await input('[name=note-answer]', 'Use the evidence in the note.')
    await click('Answer and extract')
    await waitFor('Copied workspace note answer saved', async () => (await invoke('notes:get', { id: note.id })).entry.text.includes('Use the evidence in the note.'))

    await sidebar('new-run', 'New Run')
    await input('#job-description', await fs.readFile(fixture, 'utf8'))
    await click('Analyze resume')
    await click('Pause')
    const paused = await waitFor('Copied workspace run paused', async () => (await invoke('runs:list')).find(({ status }) => status === 'paused'))
    await click('Resume')
    await click('Cancel')
    await waitFor('Copied workspace run canceled', async () => (await invoke('runs:get', { id: paused.id })).status === 'cancelled')
    await sidebar('runs', 'Runs')

    await click('Toggle assistant chat')
    await click('Open full page chat')
    await heading('Assistant')
    await click('New conversation')
    await ready('Boolean(document.querySelector("[name=chat-message]:not([readonly])"))')
    const session = await evaluate('document.querySelector("[name=chat-session]").value')
    await input('[name=chat-message]', 'Check the mock chat.')
    await click('Send message')
    await waitFor('Copied workspace mock chat answered', async () => (await invoke('chat:messages', { session }))
      .some(({ role }) => role === 'assistant'))
    await click('Start recording')
    await click('Stop recording')
    await ready('!!(' + button('Start recording') + ')')
    await click('Dock chat')
    await click('Close chat')
    await click('Switch to light theme')
    await ready('document.documentElement.dataset.theme === "light"')
    await click('Switch to dark theme')
    await ready('document.documentElement.dataset.theme === "dark"')
    console.log('Copied workspace resume preview, notes, run pause/resume/cancel, mock chat, microphone and theme passed.')
  }

  async function capture(name, prepare) {
    if (privateScreenshots || !screenshots || (deadlock && name !== 'run-deadlock') ||
      (templatesOnly && !name.startsWith('template-'))) return
    if (name !== 'keyboard-focus') {
      await evaluate(`(() => {
        document.querySelectorAll('button[aria-label="Dismiss notification"]').forEach((button) => button.click());
        if (!document.querySelector('[role=dialog]') && !document.activeElement.closest('[aria-label="Assistant chat"]')) document.activeElement.blur();
      })()`)
    }
    const darkOnly = legalOnly || licenseOnly || templatesOnly
    for (const [width, height] of darkOnly ? [[1280, 800]] : [[1280, 800], [1024, 700]]) {
      window.setContentSize(width, height)
      await ready(`innerWidth === ${width} && innerHeight === ${height}`, 'Viewport ' + width)
      for (const theme of darkOnly ? ['dark'] : ['dark', 'light']) {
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
    console.log('Captured ' + name + (darkOnly ? ' (dark, 1280x800)' : ' (both sizes and themes)'))
  }

  const checkbox = 'document.querySelector(\'input[name="agree-to-legal"]\')'
  const agreeEnabled = '!!(' + button('Agree and continue', '[role=dialog]') + ')'
  async function assertGateStillOpen() {
    assert.equal(await evaluate(dialogOpen), true)
    assert.equal(await evaluate('Boolean(document.querySelector("main"))'), false)
    assert.deepEqual(acceptanceRequests, [], 'Reviewing legal documents must not invoke acceptance.')
    assert.equal((await invoke('app:legal')).accepted, false)
    await assert.rejects(fs.access(join(userData, 'app-config.json')), { code: 'ENOENT' })
  }
  async function reviewLegalTab(name) {
    await click(name, '[role=dialog]')
    await heading('Resumingo ' + name, 'h2')
    await assertGateStillOpen()
    const links = await evaluate(`(() => {
      const panel = document.querySelector('[role="dialog"] [role="tabpanel"]:not([hidden])');
      panel.click();
      panel.scrollTop = panel.scrollHeight;
      return [...panel.querySelectorAll('a')].map((link) => {
        link.scrollIntoView({ block: 'nearest' });
        link.click();
        return link.href;
      });
    })()`)
    assert.ok(links.length > 0)
    await waitFor(name + ' links opened', () => links.every((url) => openedLegalLinks.includes(url)))
    await assertGateStillOpen()
  }

  await ready('[...document.querySelectorAll("h1")].some((item) => ["Before you start", "Runs"].includes(item.textContent.trim()))', 'App initialized')
  const gateShown = await evaluate('document.querySelector("h1")?.textContent.trim() === "Before you start"')
  if (legalOnly) assert.equal(gateShown, true, 'The legal smoke test must start without acceptance.')
  if (gateShown) {
    await heading('Resumingo Privacy Policy', 'h2')
    assert.equal(await evaluate(agreeEnabled), false)
    await assert.rejects(invoke('workspace:get'), /Accept the Privacy Policy and Terms/)
    if (legalOnly && !privateScreenshots) {
      await assert.rejects(fs.access(join(sandbox, 'workspace', 'settings.json')), { code: 'ENOENT' })
      await capture('legal-gate')
    }
    if (legalOnly) {
      await reviewLegalTab('Terms of Use')
      await reviewLegalTab('Privacy Policy')
      await evaluate(checkbox + '.click()')
      await ready(agreeEnabled, 'Agree enabled by checkbox')
      await click('Terms of Use', '[role=dialog]')
      await assertGateStillOpen()
      await evaluate(checkbox + '.click()')
      assert.equal(await evaluate(agreeEnabled), false)
      await assertGateStillOpen()
      await assert.rejects(invoke('workspace:get'), /Accept the Privacy Policy and Terms/)
    }
    await evaluate(checkbox + '.click()')
    await click('Agree and continue', '[role=dialog]')
  }
  await heading('Runs')
  if (legalOnly) {
    const legal = await invoke('app:legal')
    assert.equal(legal.accepted, true)
    assert.deepEqual(acceptanceRequests, [{ version: legal.version, agreed: true }])
    const saved = JSON.parse(await fs.readFile(join(userData, 'app-config.json'), 'utf8'))
    assert.equal(saved.legalAcceptance.version, legal.version)
    assert.ok(Number.isFinite(Date.parse(saved.legalAcceptance.acceptedAt)))
    await open('settings/license', 'Settings')
    await heading('Resumingo Privacy Policy', 'h2')
    await click('Terms of Use', 'main')
    await heading('Resumingo Terms of Use', 'h2')
    const reloaded = new Promise((done) => contents.once('did-finish-load', done))
    contents.reload()
    await reloaded
    await open('settings/license', 'Settings')
    await heading('Resumingo Privacy Policy', 'h2')
    assert.equal(await evaluate(dialogOpen), false)
    console.log('Legal gate, IPC enforcement, acceptance on reload, and Settings documents passed.')
    await assertClean()
    return
  }
  if (privateScreenshots) {
    const initial = await invoke('proposals:pending')
    const results = await Promise.all(initial.map(async (record) => ({ record,
      checked: await invoke('proposals:validate', { id: record.id }) })))
    const records = [
      ...results.filter(({ checked }) => checked.stale).map(({ record }) => record),
      ...results.filter(({ checked, record }) => !checked.ok && !checked.stale && record.action === 'add_fact').map(({ record }) => record),
      ...initial.filter(({ action }) => action === 'add_skill')
    ]
    await exercisePendingTray(records.length ? records : await seedPendingSmoke())
    if (!pendingOnly) {
      await exerciseCopiedWorkspace()
      await exerciseProfileAndHistory()
      await exerciseSettingsAndDoctor()
    }
    await assertClean()
    return
  }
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
    await observeWindow()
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
    await assertClean()
    return
  }
  await capture('welcome')
  await link('a[href="#resumes"]:not([title])')
  await heading('Resumes')
  await sidebar('runs', 'Runs')

  await click('Import seed profile')
  const seed = await waitFor('Seed import', async () => {
    const profile = await invoke('profile:get')
    return profile.facts.length > 0 && (await invoke('proposals:pending')).length === 0 && profile
  })
  assert.ok(seed.bulletLibrary.length)
  await checkImport('Sample profile imported', /^Imported sample profile:/)
  if (pendingOnly) {
    await exercisePendingTray(await seedPendingSmoke())
    await assertClean()
    return
  }
  if (controlsOnly) {
    await exerciseProfileAndHistory()
    await exerciseSettingsAndDoctor()
    await assertClean()
    return
  }
  if (templatesOnly) {
    await sidebar('resumes', 'Resumes')
    const uploaded = await invoke('resumes:upload', { filePath: join(root, 'package', 'templates', 'resume_baseline_reference.pdf') })
    const card = '[data-resume-id=' + JSON.stringify(uploaded.meta.id) + ']'
    await click('Set as Base', card)
    await ready('document.querySelectorAll("[role=dialog] img").length === 3', 'Template thumbnails loaded')
    await capture('template-picker')
    await click('Preview template', tray)
    const comparisonReady = 'document.querySelectorAll("[role=dialog] canvas:not([hidden])").length === 2'
    await ready(comparisonReady, 'Original and generated PDF comparison')
    await capture('template-comparison', () => ready(comparisonReady))
    await click('Accept template', tray)
    await waitFor('Base and template saved', async () => (await invoke('resumes:lastBaseCheck'))?.onePage)
    assert.equal((await invoke('template:list')).choice, 'keep')
    await sidebar('settings', 'Settings')
    await click('Template and workspace')
    await click('Choose or customize template')
    await click('Preview template', tray)
    await ready('!!document.querySelector("[role=dialog] input[name=template-qr-url]")', 'Template adjustments')
    await ready('document.querySelectorAll("[role=dialog] canvas:not([hidden])").length === 1', 'Current PDF renders in Settings')
    await ready(`(() => {
      const label = [...document.querySelectorAll('[role=dialog] label')].find((element) => element.textContent.trim() === 'Show footer');
      const checkbox = label?.querySelector('input');
      if (!checkbox?.checked) return false;
      checkbox.click();
      return true;
    })()`, 'Turn off footer')
    await click('Save template', tray)
    await ready('!' + dialogOpen, 'Save adjusted template')
    assert.equal((await invoke('settings:get')).template.footer_enabled, false)
    assert.doesNotMatch((await invoke('template:get')).tex, /Available for Co-op/)
    const [saved] = await invoke('history:log', { limit: 1 })
    await invoke('history:undo', { sha: saved.sha })
    assert.match((await invoke('template:get')).tex, /Available for Co-op/)
    await assertClean()
    return
  }

  await capture('runs-empty')
  await click('Start a run')
  await heading('New Run')
  await link('main a[href="#runs"]')
  await heading('Runs')

  await sidebar('resumes', 'Resumes')
  await ready('!!(' + button('Upload resume') + ')')
  await capture('resumes-empty')
  const [beforeDrop] = await invoke('history:log', { limit: 1 })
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
  await ready('!!(' + button('Upload resume') + ')', 'Finished the dropped upload')
  assert.deepEqual(await invoke('proposals:pending'), [])
  assert.equal((await invoke('history:log', { limit: 1 }))[0].sha, beforeDrop.sha)
  await click('Set as Base')
  await click('Preview template', tray)
  await click('Accept template', tray)
  await waitFor('Base selected and compiled', async () => (await invoke('resumes:lastBaseCheck'))?.onePage)
  await checkImport('Base resume and template saved', /^Imported resume_baseline_full\.tex:/)
  await capture('resumes-library')
  if (importsOnly) {
    await checkResumeRevision(true)
    await sidebar('settings', 'Settings')
    await click('Template and workspace')
    await heading('LaTeX template', 'h2')
    await checkSeedFolder(true)
    await checkChatRunAction()
    await assertClean()
    return
  }
  if (!deadlock) {
    nativeDialogs.set('Choose a resume', baseline)
    await click('Upload resume')
    const uploaded = await waitFor('Picker uploaded a resume', async () => (await invoke('resumes:list')).find(({ id }) => id !== resume.id))
    const uploadCard = '[data-resume-id=' + JSON.stringify(uploaded.id) + ']'
    await click('Rename', uploadCard)
    await input('input[aria-label="Resume name"]', 'Smoke Versioned Resume')
    await click('Save', uploadCard)
    await waitFor('Resume name saved', async () => (await invoke('resumes:list')).find(({ id }) => id === uploaded.id)?.name === 'Smoke Versioned Resume')
    const versionFile = join(sandbox, 'version-2.tex')
    await fs.writeFile(versionFile, (await fs.readFile(baseline, 'utf8')) + '\n% smoke version comparison\n')
    const second = await invoke('resumes:upload', { resumeId: uploaded.id, filePath: versionFile, name: 'Smoke Versioned Resume' })
    await sidebar('runs', 'Runs')
    await sidebar('resumes', 'Resumes')
    await click('Versions', uploadCard)
    const versionCard = uploadCard
    await ready('document.querySelector(' + JSON.stringify(versionCard + ' pre') + ')?.innerText.includes("smoke version comparison")', 'Version diff shown')
    await choose(versionCard + ' select', second.version.id)
    await ready('!!document.querySelector(' + JSON.stringify(versionCard + ' pre') + ') && !document.querySelector(' +
      JSON.stringify(versionCard + ' pre') + ').innerText.includes("smoke version comparison")', 'Version diff updates when changed')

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
    await capture('resume-import-questions', () => scrollTo('Optional import questions', 'h3'))
    await input('textarea[name=import-answer]', answer)
    await click('Submit answer')
    await ready('!document.querySelector("textarea[name=import-answer]")', 'Completed import review of answer')
    const refreshed = (await invoke('resumes:get', { id: resume.id, version })).import
    assert.deepEqual(refreshed.answers, [{ question, answer }])
    assert.deepEqual(refreshed.base_body, imported.base_body)
    console.log('Welcome seed import, native resume drop, direct Base selection, resume preview, and answer submission passed.')

    await sidebar('runs', 'Runs')
    await click('New Run')
    await heading('New Run')
    await input('#job-description', await fs.readFile(fixture, 'utf8'))
    await input('#apply-url', 'https://example.test/apply')
    await choose('#job-title-rule', 'summary_line')
    await input('#projects-to-show', '2')
    assert.equal(await evaluate('Boolean(document.querySelector("#max-rounds"))'), false)
    await click('Analyze resume')
    await click('Cancel')
    const canceled = await waitFor('Run canceled', async () => (await invoke('runs:list')).find(({ status }) => status === 'cancelled'))
    assert.match(await invoke('runs:readText', { id: canceled.id, file: 'job_description.txt' }), /intern/i)
    const canceledState = await invoke('runs:get', { id: canceled.id })
    assert.equal(canceledState.applyUrl, 'https://example.test/apply')
    assert.equal(canceledState.options.projectsToShow, 2)
    assert.equal(canceledState.options.maxRounds, undefined)
    await sidebar('runs', 'Runs')
  }

  window.focus()
  contents.focus()
  press('N', ['control', 'shift'])
  await ready('!!document.querySelector("#job-description")')
  await capture('new-run-empty')
  const smokePosting = (await fs.readFile(fixture, 'utf8')).trimEnd() + '\n\nMinimum cumulative GPA of 3.8.\n'
  await input('#job-description', smokePosting)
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
  const requirementCard = '[aria-label="Job requirements"]'
  await heading('Job requirements', requirementCard + ' h2')
  const analyzed = await invoke('runs:get', { id: run.id })
  assert.equal(analyzed.requirements.find(({ kind }) => kind === 'gpa').answer, undefined)
  assert.equal(analyzed.requirements.find(({ kind }) => kind === 'graduation').answer.choice, 'job')
  await ready('Array.from(document.querySelectorAll("main button")).some((control) => control.textContent.trim() === "Tailor" && control.disabled)')
  await ready(`(() => {
    const field = Array.from(document.querySelectorAll(${JSON.stringify(requirementCard + ' fieldset')}))
      .find((entry) => entry.querySelector('legend')?.textContent.includes('minimum GPA'));
    const choice = field?.querySelector('[value="job"]');
    if (!choice || choice.disabled) return false;
    choice.click();
    return true;
  })()`, 'Choose the posting GPA')
  await waitFor('GPA answer persisted', async () =>
    (await invoke('runs:get', { id: run.id })).requirements.find(({ kind }) => kind === 'gpa').answer?.value === '3.8')
  assert.equal((await invoke('profile:get')).identity.education.gpa, seed.identity.education.gpa)
  if (deadlock) await click('Leave them out', '[aria-label="Missing job keywords"]')

  await click('Tailor')
  await ready('!!(' + button('Pause') + ')')
  await ready('document.querySelector(".run-view")?.innerText.includes("strategy")', 'Tailoring strategy shown')
  await capture('run-debate-in-progress', () => ready('document.body.innerText.includes("Round 1")'))
  if (deadlock) {
    const waiting = await waitFor('Debate stall', async () => {
      const state = await invoke('runs:get', { id: run.id })
      if (state.status === 'failed') throw new Error(state.error)
      return state.status === 'deadlock' && state.deadlock && state
    }, 60_000)
    assert.equal(waiting.deadlock.versions.length, 2)
    await ready('document.body.innerText.includes("Needs your input")')
    await capture('run-deadlock')
    await click('Edit a bullet by hand')
    await click('Edit bullet education.bullets[0]')
    await ready('!!document.querySelector("textarea[name=bullet-text]")')
    await click('Cancel edit')
    await click('Debate')
    await input('#directive', 'Keep the supplied facts.')
    await click('Send directive')
    const resumed = await waitFor('Stalled debate resumed with a directive', async () => {
      const state = await invoke('runs:get', { id: run.id })
      if (state.status === 'failed') throw new Error(state.error)
      return state.status === 'completed' && state
    }, 90_000)
    assert.ok(resumed.rounds.some(({ directive }) => directive === 'Keep the supplied facts.'))
    assert.ok(resumed.rounds.length > waiting.rounds.length)
    assert.match(await invoke('runs:readText', { id: run.id, file: 'transcript.md' }), /Keep the supplied facts/)
    await assertClean()
    console.log('Debate stall, manual edit, directive, and continuation passed.')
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
  const waitingForGaps = await waitFor('ATS gaps prompt with a draft', async () => {
    const state = await invoke('runs:get', { id: run.id })
    if (state.status === 'failed') throw new Error(state.error)
    return state.waitingForGaps && state
  }, 90_000)
  assert.equal(waitingForGaps.status, 'deadlock')
  assert.ok(waitingForGaps.match.best < waitingForGaps.match.target)
  assert.ok(waitingForGaps.files.includes('resume.pdf'))
  assert.ok(waitingForGaps.match.gaps.some(({ term }) => term === 'C#'))
  const gapCard = '[aria-label="Missing job keywords"]'
  await ready(`(() => {
    const label = Array.from(document.querySelectorAll(${JSON.stringify(gapCard + ' label')}))
      .find((item) => item.textContent.trim().startsWith('C# '));
    const control = label?.querySelector('input');
    if (!control || control.disabled) return false;
    control.click();
    return true;
  })()`, 'Select one missing job keyword')
  await click('Include selected', gapCard)
  await waitFor('Selected keyword applied and tailoring resumed', async () => {
    const state = await invoke('runs:get', { id: run.id })
    return state.gapChoices?.includes('C#') && !state.waitingForGaps
  })
  const completed = await waitFor('Tailor', async () => {
    const state = await invoke('runs:get', { id: run.id })
    if (state.status === 'failed' || state.status === 'deadlock') {
      throw new Error('Tailor stopped: ' + JSON.stringify({ error: state.error, lint: state.lint, steps: state.steps, layout: state.layout }))
    }
    return state.status === 'completed' && state
  }, 90_000)
  assert.deepEqual(completed.gapChoices, ['C#'])
  assert.ok(completed.match.rate > waitingForGaps.match.rate)
  assert.ok(completed.match.best >= waitingForGaps.match.best)
  assert.deepEqual(completed.finalAts.addedAtRequest, ['C#'])
  assert.equal(completed.pages, 1)
  const fit = completed.pageFit.find(({ kind }) => kind === 'readability')
  assert.ok(fit?.attempts.length === 2, 'Both models must review the rendered one-page layout.')
  assert.ok(completed.layout.bulletLines.length > 0)
  await click('Layout')
  await heading('Page fit history', '.run-view h2')
  await ready('document.querySelector(".run-view")?.innerText.includes("Candidate ATS match")')
  for (const file of ['resume.pdf', 'resume_ats_safe.pdf', 'resume.tex', 'extracted_text.txt', 'diff.json', 'transcript.md']) {
    assert.ok(completed.files.includes(file), file + ' missing')
  }
  assert.doesNotMatch(await invoke('runs:readText', { id: run.id, file: 'resume.tex' }), /[\u2013\u2014]/)
  await click('Debate')
  await ready('document.body.innerText.includes("Round 1") && document.body.innerText.includes("approved")', 'Debate contents')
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
  const rejected = originalBullet.text + ' 90001'
  await input(bulletEditor, rejected)
  await click('Save bullet')
  await ready(`document.querySelector(${JSON.stringify(bulletRow)}).innerText.includes('unknown_number')`, 'Inline unsupported number lint')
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
  console.log('Strategy, GPA answer, ATS gap inclusion, cooperative layout review, Pause and Resume, pinning, rejected number, and PDF rebuild passed.')

  await click('LaTeX')
  await ready('Boolean(document.querySelector(".monaco-editor .view-lines"))', 'LaTeX editor')
  await capture('run-latex')
  await click('ATS Report')
  await ready('document.body.innerText.includes("The job title you need to match for is: Software Development Intern")', 'ATS job title')
  await ready('document.querySelector(".run-workspace header")?.innerText.includes("Graduation date overridden for this run: Expected May 2028")', 'Effective graduation override')
  await ready('document.querySelector(".ats-report")?.innerText.includes("Added at your request.")', 'ATS keyword override marker')
  assert.ok(!(await evaluate('document.querySelector(".ats-report")?.innerText.includes("Graduation window mismatch")')))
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
  const pdfWidth = () => evaluate('document.querySelector(\'[aria-label="Resume PDF"]:not([hidden]) canvas\')?.getBoundingClientRect().width')
  const fitted = await pdfWidth()
  await click('Zoom in')
  const enlarged = await waitFor('PDF zoomed in', async () => {
    const width = await pdfWidth()
    return width > fitted && width
  })
  await click('Zoom out')
  await waitFor('PDF zoomed out', async () => await pdfWidth() < enlarged)
  await click('Fit width')
  await ready('(' + button('Fit width') + ')?.getAttribute("aria-pressed") === "true"')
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
  const exportDir = join(sandbox, 'run-export')
  await fs.mkdir(exportDir)
  nativeDialogs.set('Choose export folder', exportDir)
  await click('Export to folder')
  await waitFor('Run files exported', async () => (await fs.readdir(exportDir)).includes('resume.pdf'))
  await click('Open exports')
  await waitFor('Run folder handed to the OS', async () => openedPaths.some((path) => path === join(sandbox, 'workspace', 'runs', run.id)))
  await ready('(() => {const item = document.querySelector(".run-pipeline button[aria-expanded]"); if (!item) return false; item.click(); return true})()', 'Open pipeline log')
  await ready('document.querySelector(".run-pipeline button[aria-expanded]")?.getAttribute("aria-expanded") === "true"')
  for (const [step, label] of [['compile', 'Compile'], ['layout', 'Layout'], ['final_ats', 'Final ATS'], ['export', 'Export']]) {
    const before = (await invoke('runs:get', { id: run.id })).steps[step].endedAt
    await click('Rerun ' + label)
    await waitFor('Stepper reran ' + label, async () => {
      const state = await invoke('runs:get', { id: run.id })
      if (state.status === 'failed') throw new Error(state.error)
      return state.status === 'completed' && state.steps[step].status === 'done' && state.steps[step].endedAt !== before
    }, 90_000)
  }
  console.log('Mock Analyze and Tailor completed. Debate, Diff, LaTeX, ATS Report, and all PDF views passed.')

  await sidebar('runs', 'Runs')
  await ready('document.body.innerText.includes("Software Development Intern")')
  await capture('runs-populated')
  await input('[aria-label="Search runs"]', 'no-matching-fixture')
  await ready('document.body.innerText.includes("No runs match")')
  await input('[aria-label="Search runs"]', run.title)
  await ready('Boolean(document.querySelector("main tbody tr"))')
  await evaluate('document.querySelector("main tbody tr").click()')
  await ready('location.hash.startsWith("#run/")')
  await sidebar('runs', 'Runs')
  await exercisePendingTray(await seedPendingSmoke())
  await invoke('edit:manual', { target: 'identity.name', after: seed.identity.name })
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

    const importedResume = await checkResumeRevision()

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
    const activeNote = (await invoke('notes:list')).find(({ title }) => title === 'Project notes')
    await input('[name=note-answer]', 'Use the note text as evidence.')
    await click('Answer and extract')
    await waitFor('Note answer saved', async () => (await invoke('notes:get', { id: activeNote.id })).entry.text.includes('Use the note text as evidence.'))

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
    await sourceLink('chat?message=' + encodeURIComponent(sourceMessage))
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
    console.log('Global and section Add fact, resume review edit, note answer, resume/note/chat source jumps, and dropped proposals passed.')
  }

  await exerciseProfileAndHistory()
  await exerciseSettingsAndDoctor()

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
      ['Debate and layout', ['Tailoring', 'Layout knob limits', 'Margins (in)']],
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

  await click('Start recording')
  await click('Stop recording')
  await ready('!!(' + button('Start recording') + ')', 'Microphone button stopped recording')
  await waitFor('Microphone click flow cleaned up audio', noAudio)

  await input(composer, 'Stop this mock response.')
  await click('Send message')
  await click('Stop', 'section[aria-label="Assistant chat"]')
  await ready('Boolean(document.querySelector(\'button[aria-label="Send message"]\'))', 'Chat exits the working state')
  const stopped = await invoke('chat:messages', { session: canceledSession })
  assert.ok(!stopped.some(({ role }) => role === 'assistant'))
  assert.ok(await evaluate('!document.querySelector(\'section[aria-label="Assistant chat"] [role=alert]\')'))
  await choose('[name=chat-session]', session)
  await ready('document.querySelector(\'[name="chat-session"]\')?.value === ' + JSON.stringify(session))
  await click('Dock chat')
  await ready('!!(' + button('Open full page chat') + ')')
  await click('Toggle assistant chat')
  await ready('document.querySelector(\'button[aria-label="Toggle assistant chat"]\')?.getAttribute("aria-pressed") === "false"')
  await click('Switch to light theme')
  await ready('document.documentElement.dataset.theme === "light"')
  await click('Switch to dark theme')
  await ready('document.documentElement.dataset.theme === "dark"')

  console.log('Local Whisper partial and final transcript, review before send, and Escape cleanup passed.')
  console.log('Ctrl+Shift+N, Ctrl+Shift+P, Ctrl+J, Ctrl+Space press/release, Escape, ?, and visible keyboard focus passed.')
  await assertClean()
}

if (process.type === 'browser') {
  checkApp().then(() => require('electron').app.exit(0), (error) => {
    console.error(process.env.RT_SMOKE_PRIVATE_SCREENSHOTS ? 'Private workspace smoke failed: ' + error.name : error)
    require('electron').app.exit(1)
  })
} else {
  const scenario = workspaceCopy ? 'private' : deadlockOnly ? 'deadlock' : 'normal'
  launch(scenario).then(() => scenario === 'normal' && !licenseOnly && !legalOnly && !pendingOnly && !controlsOnly && !importsOnly && launch('deadlock'))
    .catch((error) => { console.error(error); process.exitCode = 1 })
}
