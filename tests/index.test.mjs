import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'

import {
  __testing,
  apply,
  CUSTOM_IMAGE_API_TYPE,
  detectImageMediaType,
  imageGenerationEndpoint,
  normalizeConfig,
  VIRTUAL_MODEL,
  VIRTUAL_PROVIDER,
} from '../index.js'

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex',
)

function createHarness(config, overrides = {}) {
  const definitions = new Map()
  const routes = []
  const records = new Map()
  const edits = []
  const activations = []
  const streamCalls = []
  const guards = []
  const adapters = []
  const savedDefaults = []
  const eventListeners = new Map()
  const agents = []
  let modelSelection = overrides.modelSelection ?? { provider: 'p', model: 'text' }
  let defaultSelection = overrides.defaultSelection ?? { ...modelSelection }
  const services = {}
  const makeAgent = id => {
    const record = { restricted: false, deny: [] }
    const agent = {
      id,
      record,
      model: {
        current() {
          return { ...modelSelection }
        },
      },
      setModel(next) {
        modelSelection = { ...next }
      },
      ctx: {
        effect(fn) {
          const dispose = fn()
          return () => {
            if (typeof dispose === 'function') dispose()
          }
        },
        tools: {
          restrict(filter) {
            record.restricted = true
            record.deny = [...(filter.deny ?? [])]
            return () => {
              record.restricted = false
              record.deny = []
            }
          },
        },
      },
    }
    agents.push(agent)
    return agent
  }
  const lead = makeAgent('lead-1')
  const emit = (event, ...args) => {
    for (const listener of eventListeners.get(event) ?? []) {
      const result = listener(...args)
      if (result && typeof result.catch === 'function') result.catch(() => {})
    }
  }
  const catalog = overrides.catalog ?? {
    default: { provider: 'p', model: 'text', reasoningEffort: undefined },
    routableProviders: ['p'],
    groups: [{
      id: 'p',
      name: 'Provider',
      models: [
        { id: 'text', name: 'Text model' },
        { id: 'picture', name: 'Picture model' },
      ],
    }],
    failures: [],
  }
  const resolveInfo = overrides.resolveInfo ?? (async (provider, model) => ({
    provider,
    id: model,
    name: model,
    inputModalities: model === 'picture' ? ['text', 'image'] : ['text'],
  }))
  const stream = overrides.stream ?? (async function* (options) {
    if (options?.tools?.some(tool => tool.name === 'model_roles_tool_probe')) {
      yield {
        type: 'block-end',
        index: 0,
        block: { type: 'tool-call', id: 'probe-call', name: 'model_roles_tool_probe', arguments: '{"ok":true}' },
      }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    yield { type: 'text-delta', index: 0, text: 'A tiny square.' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'A tiny square.' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const ctx = {
    effect(fn) {
      return fn()
    },
    fiber: { entry: { id: 'model-roles' } },
    tools: {
      register(definition) {
        definitions.set(definition.name, definition)
        return () => definitions.delete(definition.name)
      },
      guard(guard) {
        guards.push(guard)
        return () => {
          const index = guards.indexOf(guard)
          if (index >= 0) guards.splice(index, 1)
        }
      },
    },
    agents: {
      list() {
        return [...agents]
      },
      get(id) {
        return agents.find(agent => agent.id === id)
      },
    },
    on(event, listener) {
      const listeners = eventListeners.get(event) ?? []
      listeners.push(listener)
      eventListeners.set(event, listeners)
      return () => {}
    },
    webServer: {
      register(route) {
        routes.push(route)
        return () => {}
      },
    },
    credentials: {
      async readRecord(key) {
        return records.get(key)
      },
      async modifyRecord(key, mutate) {
        const next = await mutate(records.get(key))
        if (next !== undefined) records.set(key, next)
        return records.get(key)
      },
      async deleteRecord(key) {
        records.delete(key)
      },
    },
    attachments: {
      async saveImage(input) {
        return {
          attachmentId: `att-${input.data.length}`,
          mediaType: input.mediaType,
          bytes: input.data.length,
          width: 1,
          height: 1,
          name: input.name,
        }
      },
    },
    subagents: {
      getProvider(name) {
        if (name !== 'spawn') return undefined
        return { name: 'spawn', capabilities: { agentOptions: true } }
      },
      resolveMaxDepth() {
        return overrides.hostMaxDepth ?? 3
      },
      capacityOf() {
        return overrides.capacity ?? { running: 0, limit: 4 }
      },
      async startActivation(request) {
        activations.push(request)
        if (overrides.startActivation !== undefined) return overrides.startActivation(request, activations.length - 1)
        const name = `worker-${activations.length}`
        return {
          name,
          childId: `child-${activations.length}`,
          result: Promise.resolve({
            stopReason: 'completed',
            output: [{ type: 'text', text: 'done' }],
            structured: {
              summary: 'done',
              findings: [],
              changedFiles: [],
              tests: [],
              confidence: 'high',
              blockers: [],
            },
          }),
          dispose: async () => {},
        }
      },
    },
    llm: {
      registerAdapter(providers, adapter) {
        adapters.push({ providers: [...providers], adapter })
        const dispose = () => {}
        dispose.replace = () => {}
        return dispose
      },
      providerRetryPolicy() {
        return undefined
      },
      imageRequestPricing() {
        return undefined
      },
      imageRequestTarget(_provider, _model, image) {
        return {
          width: image.width,
          height: image.height,
          maxImageBytes: image.bytes,
          imageTargetBytes: image.bytes,
        }
      },
      async resolveModelInfo(provider, model, signal) {
        return resolveInfo(provider, model, signal)
      },
      stream(options) {
        streamCalls.push(options)
        return stream(options)
      },
    },
    get(name) {
      return services[name]
    },
  }
  services.modelController = { async catalog() { return catalog } }
  services.workingDirectory = {
    async ensure() {
      return overrides.cwd
    },
  }
  services.configEditor = {
    async edit(entry, change) {
      const next = change({ ...config })
      edits.push(next)
      overrides.afterEdit?.(next)
    },
  }
  if (overrides.storage !== undefined) services.storage = overrides.storage
  if (overrides.sessions !== undefined) services.sessions = overrides.sessions
  services.agentDefaultModel = {
    currentSelection() {
      return { ...defaultSelection }
    },
    async saveSelection(next) {
      savedDefaults.push({ ...next })
      defaultSelection = { ...next }
    },
  }
  apply(ctx, config)
  return {
    definitions, routes, records, edits, activations, streamCalls, guards, agents, lead, emit, ctx,
    adapters, savedDefaults,
  }
}

async function callRoute(route, method, pathname, body) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.method = method
  req.url = pathname
  return await new Promise((resolve, reject) => {
    const res = {
      headersSent: false,
      statusCode: 0,
      headers: {},
      setHeader(name, value) {
        this.headers[name.toLowerCase()] = value
      },
      end(payload) {
        this.headersSent = true
        resolve({ status: this.statusCode, headers: this.headers, body: JSON.parse(payload) })
      },
    }
    Promise.resolve(route.handler(req, res)).catch(reject)
  })
}

function signal() {
  return new AbortController().signal
}

test('normalizes role config and image endpoints', () => {
  const normalized = normalizeConfig({
    roles: {
      primary: { provider: '  deepseek ', model: ' planner ' },
      worker: { provider: 'cheap', model: '' },
      vision: null,
      image: { providerId: 'img-1', model: ' image-model ' },
    },
    imageProviders: [
      { id: 'img-1', label: ' Images ', type: 'openai-images', baseURL: ' https://x.test/v1 ', model: ' image-model ' },
      { id: 'bad id', label: 'Nope', baseURL: 'https://x.test', model: 'x' },
    ],
  })
  assert.deepEqual(normalized.roles.primary, { provider: 'deepseek', model: 'planner' })
  assert.deepEqual(normalized.roles.vision, { provider: '', model: '', reasoningEffort: '' })
  assert.equal(normalized.imageProviders.length, 1)
  assert.equal(normalized.imageProviders[0].label, 'Images')
  assert.deepEqual(normalized.limits, { concurrency: 2, taskTimeoutMs: 180000 })
  assert.equal(imageGenerationEndpoint('https://api.openai.com/v1/'), 'https://api.openai.com/v1/images/generations')
  assert.equal(imageGenerationEndpoint('https://x.test/v1/images/generations'), 'https://x.test/v1/images/generations')
})

test('detects the four supported raster formats from magic bytes', () => {
  assert.equal(detectImageMediaType(PNG), 'image/png')
  assert.equal(detectImageMediaType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg')
  assert.equal(detectImageMediaType(Buffer.from('GIF89a')), 'image/gif')
  assert.equal(detectImageMediaType(Buffer.from('RIFF0000WEBP')), 'image/webp')
  assert.equal(detectImageMediaType(Buffer.from('not an image')), undefined)
})

test('delegate_task starts a fresh worker on the configured execution route', async () => {
  const config = {
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: 'cheap', model: 'worker-model', reasoningEffort: 'high' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
    imageProviders: [],
  }
  const harness = createHarness(config)
  const tool = harness.definitions.get('delegate_task')
  assert.ok(tool)
  assert.equal(tool.host, 'independent')
  const result = await tool.execute({
    description: 'Fix parser bug',
    prompt: 'Fix the parser bug in src/parser.js and run npm test.',
  }, { agent: { id: 'lead' }, signal: signal() })
  assert.deepEqual(result, { name: 'worker-1' })
  assert.equal(harness.activations.length, 1)
  const request = harness.activations[0]
  assert.equal(request.provider, 'spawn')
  assert.deepEqual(request.agentOptions, { provider: 'cheap', model: 'worker-model', reasoningEffort: 'high' })
  assert.equal(request.maxDepth, 1)
  assert.deepEqual(request.prompt, [{ type: 'text', text: 'Fix the parser bug in src/parser.js and run npm test.' }])
})

test('unselected roles provide no extra tools while the virtual model still uses the primary model', async () => {
  const harness = createHarness({
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: '', model: '' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
    imageProviders: [],
  })
  assert.deepEqual([...harness.definitions.keys()], [])
  assert.equal(harness.guards.length, 0)
  assert.equal(harness.lead.record.restricted, false)
  const adapter = harness.adapters[0].adapter
  const chunks = []
  for await (const chunk of adapter.stream({ provider: VIRTUAL_PROVIDER, model: VIRTUAL_MODEL, messages: [] })) {
    chunks.push(chunk)
  }
  assert.ok(chunks.some(chunk => chunk.type === 'block-end' && chunk.block?.text === 'A tiny square.'))
  assert.ok(harness.streamCalls.some(call => call.provider === 'p' && call.model === 'text'))
  assert.equal(harness.activations.length, 0)
})

test('each selected role registers only its own role tools', () => {
  const config = {
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: 'p', model: 'text' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
    imageProviders: [],
  }
  const harness = createHarness(config)
  assert.deepEqual([...harness.definitions.keys()], ['delegate_task', 'delegate_tasks', 'run_mission'])
  assert.deepEqual(harness.lead.record.deny, ['delegate_task', 'delegate_tasks', 'run_mission'])
  assert.equal(harness.guards[0]({ name: 'analyze_image', agent: harness.lead }), undefined)
})

test('analyze_image returns text and reuses the in-memory result for an identical request', async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'dsh-model-roles-analyze-'))
  try {
    await writeFile(path.join(cwd, 'pixel.png'), PNG)
    const config = {
      roles: {
        primary: { provider: '', model: '' },
        worker: { provider: '', model: '' },
        vision: { provider: 'p', model: 'picture', reasoningEffort: 'medium' },
        image: { providerId: '', model: '' },
      },
      imageProviders: [],
    }
    const harness = createHarness(config, { cwd })
    const tool = harness.definitions.get('analyze_image')
    const args = { image_path: 'pixel.png', question: 'What is in this image?' }
    const first = await tool.execute(args, { agent: { id: 'lead' }, signal: signal() })
    const second = await tool.execute(args, { agent: { id: 'lead' }, signal: signal() })
    assert.deepEqual(first, { text: 'A tiny square.' })
    assert.deepEqual(second, first)
    assert.equal(harness.streamCalls.length, 1)
    const sent = harness.streamCalls[0]
    assert.equal(sent.provider, 'p')
    assert.equal(sent.model, 'picture')
    assert.equal(sent.reasoningEffort, 'medium')
    assert.equal(sent.messages[0].content[1].type, 'image')
    assert.equal(sent.messages[0].content[1].attachment.mediaType, 'image/png')
    assert.equal('attachment' in sent.messages[0].content[0], false)
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

test('generate_image calls an OpenAI-compatible endpoint and writes inside the workspace', async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'dsh-model-roles-generate-'))
  let received
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    received = {
      method: req.method,
      url: req.url,
      authorization: req.headers.authorization,
      body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }))
  })
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const config = {
      roles: {
        primary: { provider: '', model: '' },
        worker: { provider: '', model: '' },
        vision: { provider: '', model: '' },
        image: { providerId: 'img-test', model: 'image-model' },
      },
      imageProviders: [{
        id: 'img-test',
        label: 'Test Images',
        type: 'openai-images',
        baseURL: `http://127.0.0.1:${address.port}/v1`,
        model: 'image-model',
      }],
    }
    const harness = createHarness(config, { cwd })
    harness.records.set('model-roles/img-test', { kind: 'api-key', key: 'secret-test-key' })
    const tool = harness.definitions.get('generate_image')
    const result = await tool.execute({
      prompt: 'A one-pixel test image',
      filename: 'out/pixel.png',
      size: '1024x1024',
    }, { agent: { id: 'lead' }, signal: signal() })
    assert.deepEqual(result, { path: 'out/pixel.png', mediaType: 'image/png', bytes: PNG.length })
    assert.equal(received.method, 'POST')
    assert.equal(received.url, '/v1/images/generations')
    assert.equal(received.authorization, 'Bearer secret-test-key')
    assert.deepEqual(received.body, { model: 'image-model', prompt: 'A one-pixel test image', n: 1, size: '1024x1024' })
    assert.deepEqual(await readFile(path.join(cwd, 'out', 'pixel.png')), PNG)
    await assert.rejects(
      tool.execute({ prompt: 'Again', filename: 'out/pixel.png' }, { agent: { id: 'lead' }, signal: signal() }),
      /Refusing to overwrite/,
    )
  } finally {
    await new Promise(resolve => server.close(resolve))
    await rm(cwd, { recursive: true, force: true })
  }
})

test('state route keeps all models selectable for vision, including models without image input', async () => {
  const harness = createHarness({ roles: {}, imageProviders: [] })
  const route = harness.routes[0]
  assert.equal(route.kind, 'prefix')
  assert.equal(route.path, '/model-roles/api')

  const state = await callRoute(route, 'GET', '/model-roles/api/state')
  assert.equal(state.status, 200)
  assert.deepEqual(state.body.visionGroups[0].models.map(model => model.id), ['text', 'picture'])
  assert.equal(state.body.catalog.groups[0].models[0].supportsImage, false)
  assert.equal(state.body.catalog.groups[0].models[1].supportsImage, true)
  assert.deepEqual(state.body.limits, { concurrency: 2, taskTimeoutMs: 180000 })
  assert.equal(state.body.usage.totalSteps, 0)

  const accepted = await callRoute(route, 'PUT', '/model-roles/api/roles', {
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: '', model: '' },
      vision: { provider: 'p', model: 'text' },
      image: { providerId: '', model: '' },
    },
  })
  assert.equal(accepted.status, 200)
  assert.equal(harness.edits.length, 1)
  assert.equal(harness.edits[0].roles.vision.model, 'text')
})

test('state exposes model reasoning efforts and role saving validates the selected effort', async () => {
  const harness = createHarness({ roles: {}, imageProviders: [] }, {
    resolveInfo: async (provider, model) => ({
      provider,
      id: model,
      name: model,
      inputModalities: model === 'picture' ? ['text', 'image'] : ['text'],
      ...(model === 'text' ? {
        reasoning: {
          efforts: [
            { id: 'low', name: 'Low' },
            { id: 'high', name: 'High' },
          ],
          defaultEffort: 'high',
        },
      } : {}),
    }),
  })
  const route = harness.routes[0]
  const state = await callRoute(route, 'GET', '/model-roles/api/state')
  const textModel = state.body.catalog.groups[0].models.find(model => model.id === 'text')
  assert.deepEqual(textModel.reasoning.efforts.map(effort => effort.id), ['low', 'high'])
  assert.equal(textModel.reasoning.defaultEffort, 'high')

  const rejected = await callRoute(route, 'PUT', '/model-roles/api/roles', {
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: 'p', model: 'text', reasoningEffort: 'ultra' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
  })
  assert.equal(rejected.status, 400)
  assert.equal(rejected.body.code, 'unsupported_reasoning_effort')
  assert.equal(harness.edits.length, 0)

  const accepted = await callRoute(route, 'PUT', '/model-roles/api/roles', {
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: 'p', model: 'text', reasoningEffort: 'high' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
  })
  assert.equal(accepted.status, 200)
  assert.equal(harness.edits[0].roles.worker.reasoningEffort, 'high')
})

test('analyze_image fails explicitly when the chosen vision model lacks image input', async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'dsh-model-roles-vision-fail-'))
  try {
    await writeFile(path.join(cwd, 'pixel.png'), PNG)
    const harness = createHarness({
      roles: {
        primary: { provider: 'p', model: 'text' },
        worker: { provider: '', model: '' },
        vision: { provider: 'p', model: 'text' },
        image: { providerId: '', model: '' },
      },
      imageProviders: [],
    }, { cwd })
    assert.deepEqual([...harness.definitions.keys()], ['analyze_image'])
    const tool = harness.definitions.get('analyze_image')
    await assert.rejects(
      tool.execute({ image_path: 'pixel.png', question: 'What is this?' }, { agent: { id: 'lead' }, signal: signal() }),
      /does not declare image input support.*cannot analyze images/,
    )
    assert.equal(harness.streamCalls.length, 0)
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

test('virtual model is listed, excluded from role choices, and forwards to the primary model', async () => {
  const harness = createHarness({
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: '', model: '' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
    imageProviders: [],
  })
  assert.equal(harness.adapters.length, 1)
  const registration = harness.adapters[0]
  assert.deepEqual(registration.providers, [VIRTUAL_PROVIDER])
  const adapter = registration.adapter
  const models = await adapter.listModels(VIRTUAL_PROVIDER)
  assert.equal(models.length, 1)
  assert.equal(models[0].id, VIRTUAL_MODEL)
  assert.equal(models[0].name, '多模型分工')

  const info = await adapter.resolveModel(VIRTUAL_PROVIDER, VIRTUAL_MODEL)
  assert.equal(info.name, '多模型分工')
  assert.ok(info.description.includes('p/text'))
  assert.deepEqual(info.inputModalities, ['text'])

  const chunks = []
  for await (const chunk of adapter.stream({ provider: VIRTUAL_PROVIDER, model: VIRTUAL_MODEL, messages: [] })) {
    chunks.push(chunk)
  }
  assert.ok(chunks.some(chunk => chunk.type === 'block-end' && chunk.block?.text === 'A tiny square.'))
  assert.ok(harness.streamCalls.some(call => call.provider === 'p' && call.model === 'text'))

  const state = await callRoute(harness.routes[0], 'GET', '/model-roles/api/state')
  assert.equal(state.body.catalog.groups.some(group => group.id === VIRTUAL_PROVIDER), false)
})

test('role tools follow the selected virtual model', () => {
  const harness = createHarness({
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: 'p', model: 'text' },
      vision: { provider: 'p', model: 'picture' },
      image: { providerId: 'img-1', model: 'image-model' },
    },
    imageProviders: [{
      id: 'img-1',
      label: 'Images',
      type: 'openai-images',
      baseURL: 'http://127.0.0.1:1/v1',
      model: 'image-model',
    }],
  })
  const virtual = { provider: VIRTUAL_PROVIDER, model: VIRTUAL_MODEL }
  assert.equal(harness.lead.record.restricted, true)
  assert.deepEqual(harness.lead.record.deny, ['delegate_task', 'delegate_tasks', 'run_mission', 'analyze_image', 'generate_image'])
  assert.match(harness.guards[0]({ name: 'delegate_task', agent: harness.lead }), /only when this chat uses/)
  assert.equal(harness.guards[0]({ name: 'read', agent: harness.lead }), undefined)

  harness.lead.setModel(virtual)
  harness.emit('session/event', { id: 'lead-1' }, { type: 'model/selection', data: virtual })
  assert.equal(harness.lead.record.restricted, false)
  assert.equal(harness.guards[0]({ name: 'delegate_task', agent: harness.lead }), undefined)

  const normal = { provider: 'p', model: 'text' }
  harness.lead.setModel(normal)
  harness.emit('session/event', { id: 'lead-1' }, { type: 'model/selection', data: normal })
  assert.equal(harness.lead.record.restricted, true)
  assert.match(harness.guards[0]({ name: 'analyze_image', agent: harness.lead }), /only when this chat uses/)
})

test('selecting the virtual model keeps the normal model as the saved default', async () => {
  const harness = createHarness(normalizeConfig({}))
  const defaultModel = harness.ctx.get('agentDefaultModel')
  const virtual = { provider: VIRTUAL_PROVIDER, model: VIRTUAL_MODEL }
  harness.lead.setModel(virtual)
  harness.emit('session/event', { id: 'lead-1' }, { type: 'model/selection', data: virtual })
  // Session selection normally triggers this save immediately after the event.
  await defaultModel.saveSelection(virtual)
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(harness.savedDefaults.at(-1), { provider: 'p', model: 'text' })
  assert.equal(defaultModel.currentSelection().provider, 'p')
})

test('custom image vendor keeps the exact endpoint and auth settings', () => {
  const normalized = normalizeConfig({
    roles: {},
    imageProviders: [{
      id: 'custom-1',
      label: 'Vendor',
      type: CUSTOM_IMAGE_API_TYPE,
      baseURL: 'https://vendor.test/api/generate',
      model: 'vendor-image',
      authHeader: 'X-API-Key',
      authPrefix: '',
    }],
  })
  assert.equal(normalized.imageProviders.length, 1)
  assert.deepEqual(normalized.imageProviders[0], {
    id: 'custom-1',
    label: 'Vendor',
    type: 'custom-images',
    baseURL: 'https://vendor.test/api/generate',
    model: 'vendor-image',
    authHeader: 'X-API-Key',
    authPrefix: '',
  })
  assert.equal(
    imageGenerationEndpoint('https://vendor.test/api/generate', CUSTOM_IMAGE_API_TYPE),
    'https://vendor.test/api/generate',
  )
})

test('image-provider route saves custom vendor settings and rejects reserved auth headers', async () => {
  const harness = createHarness({ roles: {}, imageProviders: [] })
  const route = harness.routes[0]
  const created = await callRoute(route, 'POST', '/model-roles/api/image-providers', {
    label: 'Vendor',
    type: CUSTOM_IMAGE_API_TYPE,
    baseURL: 'https://vendor.test/api/generate',
    model: 'vendor-image',
    authHeader: 'x-api-key',
    authPrefix: '',
    apiKey: 'vendor-secret',
  })
  assert.equal(created.status, 200)
  const saved = harness.edits.at(-1).imageProviders.find(provider => provider.id === created.body.id)
  assert.equal(saved.type, 'custom-images')
  assert.equal(saved.authHeader, 'x-api-key')
  assert.equal(saved.authPrefix, '')
  assert.equal(harness.records.get(`model-roles/${created.body.id}`).key, 'vendor-secret')

  const rejected = await callRoute(route, 'POST', '/model-roles/api/image-providers', {
    label: 'Bad Vendor',
    type: CUSTOM_IMAGE_API_TYPE,
    baseURL: 'https://vendor.test/api/generate',
    model: 'vendor-image',
    authHeader: 'Content-Type',
    authPrefix: 'Bearer',
  })
  assert.equal(rejected.status, 400)
  assert.equal(rejected.body.code, 'invalid_auth_header')
  assert.equal(harness.edits.length, 1)
})

test('custom vendor generation posts to the exact URL with the configured auth header', async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'dsh-model-roles-custom-'))
  const received = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    received.push({
      method: req.method,
      url: req.url,
      apiKeyHeader: req.headers['x-api-key'],
      authorization: req.headers.authorization,
      body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
    })
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }))
  })
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const config = {
      roles: {
        primary: { provider: '', model: '' },
        worker: { provider: '', model: '' },
        vision: { provider: '', model: '' },
        image: { providerId: 'img-custom', model: 'vendor-image' },
      },
      imageProviders: [{
        id: 'img-custom',
        label: 'Vendor',
        type: CUSTOM_IMAGE_API_TYPE,
        baseURL: `http://127.0.0.1:${address.port}/custom/generate`,
        model: 'vendor-image',
        authHeader: 'x-api-key',
        authPrefix: '',
      }],
    }
    const harness = createHarness(config, { cwd })
    harness.records.set('model-roles/img-custom', { kind: 'api-key', key: 'raw-vendor-key' })
    const tool = harness.definitions.get('generate_image')
    const result = await tool.execute({ prompt: 'A tiny square' }, { agent: { id: 'lead' }, signal: signal() })
    assert.equal(result.mediaType, 'image/png')
    assert.equal(result.bytes, PNG.length)
    assert.equal(result.path.startsWith('generated-images/'), true)
    assert.equal(received.length, 1)
    assert.equal(received[0].method, 'POST')
    assert.equal(received[0].url, '/custom/generate')
    assert.equal(received[0].apiKeyHeader, 'raw-vendor-key')
    assert.equal(received[0].authorization, undefined)
    assert.deepEqual(received[0].body, { model: 'vendor-image', prompt: 'A tiny square', n: 1 })
    assert.deepEqual(await readFile(path.join(cwd, result.path)), PNG)
  } finally {
    await new Promise(resolve => server.close(resolve))
    await rm(cwd, { recursive: true, force: true })
  }
})

test('image API test endpoint sends a real request, reports success, and redacts failed keys', async () => {
  const received = []
  let shouldFail = false
  const secret = 'test-secret-key-0123456789'
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    received.push({ authorization: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) })
    if (shouldFail) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: `invalid key ${req.headers.authorization}` } }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }))
  })
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const config = {
      roles: {
        primary: { provider: '', model: '' },
        worker: { provider: '', model: '' },
        vision: { provider: '', model: '' },
        image: { providerId: 'img-test', model: 'image-model' },
      },
      imageProviders: [{
        id: 'img-test',
        label: 'Test Images',
        type: 'openai-images',
        baseURL: `http://127.0.0.1:${address.port}/v1`,
        model: 'image-model',
      }],
    }
    const harness = createHarness(config)
    harness.records.set('model-roles/img-test', { kind: 'api-key', key: secret })
    const route = harness.routes[0]
    const success = await callRoute(route, 'POST', '/model-roles/api/image-providers/img-test/test')
    assert.equal(success.status, 200)
    assert.equal(success.body.ok, true)
    assert.equal(success.body.mediaType, 'image/png')
    assert.equal(success.body.bytes, PNG.length)
    assert.equal(Number.isInteger(success.body.elapsedMs), true)
    assert.equal(success.body.elapsedMs >= 0, true)
    assert.equal(received.length, 1)
    assert.equal(received[0].authorization, `Bearer ${secret}`)
    assert.equal(received[0].body.model, 'image-model')
    assert.equal(received[0].body.n, 1)
    assert.equal(typeof received[0].body.prompt, 'string')
    assert.equal(received[0].body.prompt.length > 0, true)

    shouldFail = true
    const failure = await callRoute(route, 'POST', '/model-roles/api/image-providers/img-test/test')
    assert.equal(failure.status, 502)
    assert.equal(failure.body.code, 'image_connection_failed')
    assert.match(failure.body.error, /401/)
    assert.match(failure.body.error, /bad|invalid key/i)
    assert.equal(failure.body.error.includes(secret), false)
    assert.match(failure.body.error, /\[REDACTED\]/)
    assert.equal(received.length, 2)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

test('task graph validation rejects duplicate ids, unknown dependencies, self-dependencies, and cycles', () => {
  const task = (id, depends_on = []) => ({ id, description: id, prompt: `Do ${id}`, depends_on })
  assert.throws(
    () => __testing.validateTaskGraph([task('a'), task('a')]),
    /Duplicate task id/,
  )
  assert.throws(
    () => __testing.validateTaskGraph([task('a', ['missing'])]),
    /unknown task/,
  )
  assert.throws(
    () => __testing.validateTaskGraph([task('a', ['a'])]),
    /cannot depend on itself/,
  )
  assert.throws(
    () => __testing.validateTaskGraph([task('a', ['b']), task('b', ['a'])]),
    /cycle/,
  )
  assert.throws(
    () => __testing.validateTaskGraph([task('a'), task('b'), task('c'), task('d')], 3),
    /At most 3 tasks/,
  )
})

test('delegate_tasks runs independent workers in parallel, respects dependencies, and collects structured results', async () => {
  const config = {
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: 'p', model: 'text', reasoningEffort: 'high' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
    imageProviders: [],
  }
  const events = []
  const descriptionToId = { A: 'a', B: 'b', C: 'c' }
  let running = 0
  let maximumRunning = 0
  let disposed = 0
  const harness = createHarness(config, {
    capacity: { running: 0, limit: 4 },
    startActivation: async (request) => {
      const description = request.label
      const id = descriptionToId[description] ?? description
      events.push(`start:${description}`)
      running += 1
      maximumRunning = Math.max(maximumRunning, running)
      return {
        name: `worker-${id}`,
        childId: `child-${id}`,
        result: new Promise(resolve => setTimeout(() => {
          running -= 1
          events.push(`end:${description}`)
          resolve({
            stopReason: 'completed',
            output: [],
            structured: {
              summary: `done ${description}`,
              findings: [`finding ${description}`],
              changedFiles: [`file-${id}.js`],
              tests: ['unit'],
              confidence: 'high',
              blockers: [],
            },
          })
        }, 20)),
        dispose: async () => { disposed += 1 },
      }
    },
  })
  const tool = harness.definitions.get('delegate_tasks')
  const result = await tool.execute({
    tasks: [
      { id: 'a', description: 'A', prompt: 'Do A' },
      { id: 'b', description: 'B', prompt: 'Do B' },
      { id: 'c', description: 'C', prompt: 'Do C', depends_on: ['a', 'b'] },
    ],
  }, { agent: harness.lead, signal: signal() })
  const start = label => events.indexOf(`start:${label}`)
  const end = label => events.indexOf(`end:${label}`)
  assert.equal(maximumRunning, 2)
  assert.ok(start('C') > end('A'))
  assert.ok(start('C') > end('B'))
  assert.equal(result.summary, 'Completed 3/3 tasks.')
  assert.deepEqual(result.results.map(item => item.id), ['a', 'b', 'c'])
  assert.ok(result.results.every(item => item.status === 'completed' && item.structured === true))
  assert.deepEqual(result.results[2].findings, ['finding C'])
  assert.deepEqual(result.results[2].changedFiles, ['file-c.js'])
  const taskC = harness.activations.find(activation => activation.label === 'C')
  assert.match(taskC.prompt[0].text, /done A/)
  assert.match(taskC.prompt[0].text, /done B/)
  assert.ok(harness.activations.every(activation => activation.delivery === 'caller'))
  assert.ok(harness.activations.every(activation => activation.agentOptions.reasoningEffort === 'high'))
  assert.ok(harness.activations.every(activation => activation.outputSchema !== undefined))
  assert.equal(disposed, 3)
})

test('delegate_tasks marks failures, skips dependent tasks, and continues independent work', async () => {
  const config = {
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: 'p', model: 'text' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
    imageProviders: [],
  }
  const started = []
  const harness = createHarness(config, {
    startActivation: async (request) => {
      started.push(request.label)
      if (request.label === 'A') {
        return {
          name: 'worker-a',
          result: Promise.resolve({ stopReason: 'error', output: [], diagnostic: 'boom' }),
          dispose: async () => {},
        }
      }
      return {
        name: 'worker-ok',
        result: Promise.resolve({
          stopReason: 'completed',
          output: [],
          structured: {
            summary: 'done',
            findings: [],
            changedFiles: [],
            tests: [],
            confidence: 'high',
            blockers: [],
          },
        }),
        dispose: async () => {},
      }
    },
  })
  const result = await harness.definitions.get('delegate_tasks').execute({
    tasks: [
      { id: 'a', description: 'A', prompt: 'Do A' },
      { id: 'b', description: 'B', prompt: 'Needs A', depends_on: ['a'] },
      { id: 'c', description: 'C', prompt: 'Do C' },
    ],
  }, { agent: harness.lead, signal: signal() })
  const byId = Object.fromEntries(result.results.map(item => [item.id, item]))
  assert.equal(byId.a.status, 'failed')
  assert.equal(byId.a.structured, false)
  assert.equal(byId.a.failureKind, 'fatal')
  assert.equal(byId.a.retryable, false)
  assert.match(byId.a.error, /boom/)
  assert.equal(byId.b.status, 'skipped')
  assert.match(byId.b.summary, /prerequisite task "a"/)
  assert.deepEqual(byId.b.skipReason, { dependency: 'a', status: 'failed' })
  assert.equal(byId.c.status, 'completed')
  assert.equal(byId.c.failureKind, 'none')
  assert.deepEqual(started.sort(), ['A', 'C'])
  assert.equal(harness.activations.some(activation => activation.label === 'B'), false)
  assert.equal(result.summary, 'Completed 1/3 tasks, failed 1, skipped 1.')
})

test('run_worker_task times out and disposes its activation', async () => {
  let disposed = 0
  const ctx = {
    subagents: {
      resolveMaxDepth: () => 1,
      startActivation: async spec => ({
        name: 'slow-worker',
        result: new Promise(resolve => {
          spec.signal.addEventListener('abort', () => resolve({
            stopReason: 'aborted',
            output: [],
            diagnostic: 'aborted',
          }), { once: true })
        }),
        dispose: async () => { disposed += 1 },
      }),
    },
  }
  const task = { id: 'slow', description: 'Slow', prompt: 'Wait', depends_on: [], timeout_ms: 20 }
  const result = await __testing.runWorkerTask(
    ctx,
    { id: 'lead' },
    { provider: 'p', model: 'text', reasoningEffort: '' },
    task,
    [],
    signal(),
  )
  assert.equal(result.status, 'timed_out')
  assert.equal(result.failureKind, 'retryable')
  assert.equal(result.retryable, true)
  assert.match(result.error, /timed out/)
  assert.equal(disposed, 1)
})

test('delegate_tasks cancellation stops running work, starts no further task, and disposes workers', async () => {
  const controller = new AbortController()
  let started = 0
  let disposed = 0
  let markFirstStarted
  const firstStarted = new Promise(resolve => { markFirstStarted = resolve })
  const harness = createHarness({
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: 'p', model: 'text' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
    imageProviders: [],
  }, {
    startActivation: async (request) => {
      started += 1
      if (started === 1) markFirstStarted()
      return {
        name: `worker-${started}`,
        result: new Promise(resolve => {
          request.signal.addEventListener('abort', () => resolve({
            stopReason: 'aborted',
            output: [],
            diagnostic: 'aborted',
          }), { once: true })
        }),
        dispose: async () => { disposed += 1 },
      }
    },
  })
  const execution = harness.definitions.get('delegate_tasks').execute({
    tasks: [
      { id: 'a', description: 'A', prompt: 'Do A' },
      { id: 'b', description: 'B', prompt: 'Do B' },
    ],
    concurrency: 1,
  }, { agent: harness.lead, signal: controller.signal })
  await firstStarted
  controller.abort(new Error('cancelled by test'))
  await assert.rejects(execution, /cancelled by test/)
  assert.equal(started, 1)
  assert.equal(disposed, 1)
})

test('run_mission plans with the primary model, delegates a DAG, and synthesizes the results', async () => {
  let plannerCalls = 0
  let synthesisCalls = 0
  const plan = {
    summary: 'Research then verify',
    tasks: [
      { id: 'research', description: 'Research', prompt: 'Inspect the repository for the bug.', depends_on: [] },
      { id: 'verify', description: 'Verify', prompt: 'Review the research and verify the fix.', depends_on: ['research'] },
    ],
  }
  const missionStream = async function* (options) {
    if (options?.tools?.some(tool => tool.name === 'model_roles_tool_probe')) {
      yield {
        type: 'block-end',
        index: 0,
        block: { type: 'tool-call', id: 'probe-call', name: 'model_roles_tool_probe', arguments: '{"ok":true}' },
      }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    } else if (options.system?.includes('planning stage')) {
      plannerCalls += 1
      const text = `\`\`\`json\n${JSON.stringify(plan)}\n\`\`\``
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } else if (options.system?.includes('final synthesis stage')) {
      synthesisCalls += 1
      yield { type: 'text-delta', index: 0, text: 'Synthesized final answer.' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Synthesized final answer.' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } else {
      throw new Error('Unexpected one-shot model call.')
    }
  }
  const harness = createHarness({
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: 'p', model: 'text', reasoningEffort: 'high' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
    imageProviders: [],
  }, {
    stream: missionStream,
    startActivation: async (request) => ({
      name: `worker-${request.label}`,
      result: Promise.resolve({
        stopReason: 'completed',
        output: [],
        structured: {
          summary: `done ${request.label}`,
          findings: [],
          changedFiles: [],
          tests: [],
          confidence: 'high',
          blockers: [],
        },
      }),
      dispose: async () => {},
    }),
  })
  harness.lead.setModel({
    provider: VIRTUAL_PROVIDER,
    model: VIRTUAL_MODEL,
    reasoningEffort: 'medium',
  })
  const tool = harness.definitions.get('run_mission')
  const result = await tool.execute({ goal: 'Find and fix the bug' }, { agent: harness.lead, signal: signal() })
  assert.equal(result.status, 'completed')
  assert.equal(result.answer, 'Synthesized final answer.')
  assert.equal(result.results.length, 2)
  assert.ok(result.results.every(item => item.status === 'completed'))
  assert.equal(result.usage.roles.primary.calls, 2)
  assert.equal(result.usage.roles.worker.calls, 1)
  assert.equal(result.usage.totalSteps, 3)
  assert.equal(plannerCalls, 1)
  assert.equal(synthesisCalls, 1)
  const plannerCall = harness.streamCalls.find(call => call.system?.includes('planning stage'))
  const synthesisCall = harness.streamCalls.find(call => call.system?.includes('final synthesis stage'))
  assert.equal(plannerCall.provider, 'p')
  assert.equal(plannerCall.model, 'text')
  assert.equal(plannerCall.reasoningEffort, 'medium')
  assert.equal(synthesisCall.reasoningEffort, 'medium')
  assert.ok(harness.activations.every(activation => activation.agentOptions.reasoningEffort === 'high'))
  assert.match(
    harness.activations.find(activation => activation.label === 'Verify').prompt[0].text,
    /done Research/,
  )
})

test('role saves persist task limits and reject out-of-range limits', async () => {
  const harness = createHarness({ roles: {}, imageProviders: [] })
  const route = harness.routes[0]
  const roles = {
    primary: { provider: 'p', model: 'text' },
    worker: { provider: 'p', model: 'text' },
    vision: { provider: '', model: '' },
    image: { providerId: '', model: '' },
  }
  const saved = await callRoute(route, 'PUT', '/model-roles/api/roles', {
    roles,
    limits: { concurrency: 4, taskTimeoutMs: 300000 },
  })
  assert.equal(saved.status, 200)
  assert.deepEqual(harness.edits.at(-1).limits, { concurrency: 4, taskTimeoutMs: 300000 })

  const invalid = await callRoute(route, 'PUT', '/model-roles/api/roles', {
    roles,
    limits: { concurrency: 99, taskTimeoutMs: 300000 },
  })
  assert.equal(invalid.status, 400)
  assert.equal(invalid.body.code, 'invalid_limits')
})

test('execution route is rejected when model metadata declares no tool calling', async () => {
  const harness = createHarness({ roles: {}, imageProviders: [] }, {
    resolveInfo: async (provider, model) => ({
      provider,
      id: model,
      name: model,
      inputModalities: ['text'],
      capabilities: { tools: model !== 'text' },
    }),
  })
  const state = await callRoute(harness.routes[0], 'GET', '/model-roles/api/state')
  const textModel = state.body.catalog.groups[0].models.find(model => model.id === 'text')
  assert.equal(textModel.toolCalling, false)

  const saved = await callRoute(harness.routes[0], 'PUT', '/model-roles/api/roles', {
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: 'p', model: 'text' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
  })
  assert.equal(saved.status, 400)
  assert.equal(saved.body.code, 'unsupported_tool_calling')
})

test('first delegation probes tool calling, reports unsupported models clearly, and caches the failure', async () => {
  let probeCalls = 0
  const harness = createHarness({
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: 'p', model: 'text' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
    imageProviders: [],
  }, {
    stream: async function* (options) {
      if (options?.tools?.some(tool => tool.name === 'model_roles_tool_probe')) {
        probeCalls += 1
        yield { type: 'block-end', index: 0, block: { type: 'text', text: 'I cannot call tools.' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'unexpected' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const tool = harness.definitions.get('delegate_task')
  await assert.rejects(
    tool.execute({ description: 'Probe', prompt: 'Do it' }, { agent: { id: 'lead' }, signal: signal() }),
    /did not call the probe tool/,
  )
  assert.equal(probeCalls, 1)
  assert.equal(harness.activations.length, 0)
  await assert.rejects(
    tool.execute({ description: 'Probe', prompt: 'Do it' }, { agent: { id: 'lead' }, signal: signal() }),
    /did not call the probe tool/,
  )
  assert.equal(probeCalls, 1)
})

test('a successful tool-calling probe is cached across delegations', async () => {
  const harness = createHarness({
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: 'p', model: 'text' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
    imageProviders: [],
  })
  const tool = harness.definitions.get('delegate_task')
  await tool.execute({ description: 'One', prompt: 'First' }, { agent: harness.lead, signal: signal() })
  await tool.execute({ description: 'Two', prompt: 'Second' }, { agent: harness.lead, signal: signal() })
  const probes = harness.streamCalls.filter(call =>
    call.tools?.some(tool => tool.name === 'model_roles_tool_probe'))
  assert.equal(probes.length, 1)
  assert.equal(harness.activations.length, 2)
})

test('single delegate_task worker usage is captured when its subagent settles', async () => {
  const childSession = {
    snapshotEvents: () => [{
      type: 'assistant/message',
      data: {
        message: { source: { provider: 'p', model: 'text' } },
        usage: { inputTokens: 12, outputTokens: 4 },
      },
    }],
  }
  const harness = createHarness({
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: 'p', model: 'text' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
    imageProviders: [],
  }, {
    sessions: { get: id => id === 'child-1' ? childSession : undefined },
  })
  await harness.definitions.get('delegate_task').execute({
    description: 'Single',
    prompt: 'Do it',
  }, { agent: harness.lead, signal: signal() })
  harness.emit('subagent/end', { id: 'child-1', stopReason: 'completed' })
  const state = await callRoute(harness.routes[0], 'GET', '/model-roles/api/state')
  assert.equal(state.body.usage.roles.worker.calls, 2)
  assert.equal(state.body.usage.roles.worker.totalTokens, 16)
})

test('batch failures distinguish retryable and fatal outcomes and explain skips', async () => {
  const diagnostics = {
    A: 'HTTP 429 rate limit exceeded, retry later',
    B: 'invalid argument: bad schema',
  }
  const harness = createHarness({
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: 'p', model: 'text' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
    imageProviders: [],
  }, {
    startActivation: async (request) => ({
      name: `worker-${request.label}`,
      childId: `child-${request.label}`,
      result: Promise.resolve(diagnostics[request.label]
        ? { stopReason: 'error', output: [], diagnostic: diagnostics[request.label] }
        : {
          stopReason: 'completed',
          output: [],
          structured: {
            summary: 'done',
            findings: [],
            changedFiles: [],
            tests: [],
            confidence: 'high',
            blockers: [],
          },
        }),
      dispose: async () => {},
    }),
  })
  const result = await harness.definitions.get('delegate_tasks').execute({
    tasks: [
      { id: 'a', description: 'A', prompt: 'Do A' },
      { id: 'b', description: 'B', prompt: 'Do B' },
      { id: 'c', description: 'C', prompt: 'Needs A', depends_on: ['a'] },
    ],
  }, { agent: harness.lead, signal: signal() })
  const byId = Object.fromEntries(result.results.map(item => [item.id, item]))
  assert.equal(byId.a.failureKind, 'retryable')
  assert.equal(byId.a.retryable, true)
  assert.match(byId.a.error, /429/)
  assert.equal(byId.b.failureKind, 'fatal')
  assert.equal(byId.b.retryable, false)
  assert.equal(byId.c.status, 'skipped')
  assert.deepEqual(byId.c.skipReason, { dependency: 'a', status: 'failed' })
  assert.equal(byId.c.retryable, true)
  assert.deepEqual(result.retryableTasks, ['a', 'c'])
  assert.match(result.summary, /retryable 2/)
})

test('usage snapshots separate primary, worker, vision, and image accounting', () => {
  const stats = __testing.createUsageStats()
  __testing.addUsage(stats, 'primary', { inputTokens: 100, outputTokens: 50 }, { provider: 'p', model: 'text' })
  __testing.addUsage(stats, 'worker', { inputTokens: 20, outputTokens: 10 }, { provider: 'c', model: 'cheap' })
  __testing.addUsage(stats, 'vision', { inputTokens: 5, outputTokens: 7 }, { provider: 'v', model: 'picture' })
  __testing.addUsage(stats, 'image', undefined, { provider: 'Images', model: 'image-model' })
  const snapshot = __testing.snapshotUsage(stats)
  assert.equal(snapshot.roles.primary.totalTokens, 150)
  assert.equal(snapshot.roles.worker.totalTokens, 30)
  assert.equal(snapshot.roles.vision.totalTokens, 12)
  assert.equal(snapshot.roles.image.calls, 1)
  assert.equal(snapshot.roles.image.totalTokens, 0)
  assert.equal(snapshot.total.totalTokens, 192)
  assert.equal(snapshot.totalSteps, 4)
  assert.ok(snapshot.callsByModel.some(entry =>
    entry.role === 'vision' && entry.provider === 'v' && entry.model === 'picture' && entry.calls === 1))
})

test('worker session token usage is folded into task and batch summaries', async () => {
  const childSession = {
    snapshotEvents: () => [
      {
        type: 'assistant/message',
        data: {
          message: { source: { provider: 'cheap', model: 'worker-model' } },
          usage: { inputTokens: 10, outputTokens: 5 },
        },
      },
      {
        type: 'assistant/message',
        data: {
          message: { source: { provider: 'cheap', model: 'worker-model' } },
          usage: { inputTokens: 20, outputTokens: 10 },
        },
      },
    ],
  }
  const harness = createHarness({
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: 'cheap', model: 'worker-model' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
    imageProviders: [],
  }, {
    sessions: { get: id => id === 'worker-1' ? childSession : undefined },
    startActivation: async () => ({
      name: 'worker-1',
      childId: 'worker-1',
      result: Promise.resolve({
        stopReason: 'completed',
        output: [],
        structured: {
          summary: 'done',
          findings: [],
          changedFiles: [],
          tests: [],
          confidence: 'high',
          blockers: [],
        },
      }),
      dispose: async () => {},
    }),
  })
  const result = await harness.definitions.get('delegate_tasks').execute({
    tasks: [{ id: 't', description: 'T', prompt: 'Do T' }],
  }, { agent: harness.lead, signal: signal() })
  assert.equal(result.results[0].usage.calls, 2)
  assert.equal(result.results[0].usage.totalTokens, 45)
  assert.equal(result.usage.roles.worker.calls, 3)
  assert.equal(result.usage.roles.worker.totalTokens, 45)
  assert.ok(result.usage.callsByModel.some(entry =>
    entry.role === 'worker' && entry.provider === 'cheap' && entry.model === 'worker-model' && entry.calls === 3))
  const state = await callRoute(harness.routes[0], 'GET', '/model-roles/api/state')
  assert.equal(state.body.usage.roles.worker.calls, 3)
  assert.equal(state.body.usage.roles.worker.totalTokens, 45)
})

test('task flags whitelist only the requested role tool for that worker', async () => {
  const children = new Map()
  let harness
  const makeChild = (id, selection) => {
    const record = { denied: [] }
    const child = {
      id,
      record,
      session: { header: { id, parentSession: 'lead-1' } },
      model: { current: () => ({ ...selection }) },
      ctx: {
        effect(fn) {
          return fn()
        },
        tools: {
          restrict(filter) {
            record.denied = [...(filter.deny ?? [])]
            return () => {}
          },
        },
      },
    }
    children.set(id, child)
    return child
  }
  harness = createHarness({
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: 'p', model: 'text' },
      vision: { provider: 'p', model: 'picture' },
      image: { providerId: 'img-1', model: 'image-model' },
    },
    imageProviders: [{
      id: 'img-1',
      label: 'Images',
      type: 'openai-images',
      baseURL: 'http://127.0.0.1:1/v1',
      model: 'image-model',
    }],
  }, {
    startActivation: async (request) => {
      const id = request.label === 'Vision task' ? 'child-vision' : 'child-image'
      const child = makeChild(id, { provider: 'p', model: 'text' })
      harness.emit('agent/created', { agent: child, source: 'startup' })
      return {
        name: id,
        childId: id,
        result: Promise.resolve({
          stopReason: 'completed',
          output: [],
          structured: {
            summary: 'done',
            findings: [],
            changedFiles: [],
            tests: [],
            confidence: 'high',
            blockers: [],
          },
        }),
        dispose: async () => {},
      }
    },
  })
  const result = await harness.definitions.get('delegate_tasks').execute({
    tasks: [
      { id: 'v', description: 'Vision task', prompt: 'Inspect', needs_vision: true },
      { id: 'i', description: 'Image task', prompt: 'Generate', needs_image_gen: true },
    ],
  }, { agent: harness.lead, signal: signal() })
  assert.ok(result.results.every(item => item.status === 'completed'))
  const visionChild = children.get('child-vision')
  const imageChild = children.get('child-image')
  assert.deepEqual(visionChild.record.denied, ['delegate_task', 'delegate_tasks', 'run_mission', 'generate_image'])
  assert.deepEqual(imageChild.record.denied, ['delegate_task', 'delegate_tasks', 'run_mission', 'analyze_image'])
  assert.equal(harness.guards[0]({ name: 'analyze_image', agent: visionChild }), undefined)
  assert.match(harness.guards[0]({ name: 'generate_image', agent: visionChild }), /only when this chat uses/)
  assert.equal(harness.guards[0]({ name: 'generate_image', agent: imageChild }), undefined)
  assert.match(harness.guards[0]({ name: 'analyze_image', agent: imageChild }), /only when this chat uses/)
})

test('vision cache is scoped to the session tree and shared with workers', async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'dsh-model-roles-vision-scope-'))
  try {
    await writeFile(path.join(cwd, 'pixel.png'), PNG)
    const harness = createHarness({
      roles: {
        primary: { provider: '', model: '' },
        worker: { provider: '', model: '' },
        vision: { provider: 'p', model: 'picture' },
        image: { providerId: '', model: '' },
      },
      imageProviders: [],
    }, { cwd })
    const tool = harness.definitions.get('analyze_image')
    const args = { image_path: 'pixel.png', question: 'What is this?' }
    const root1 = { id: 'root-1', session: { id: 'root-1', header: { id: 'root-1' } } }
    const worker1 = { id: 'worker-1', session: { id: 'worker-1', header: { id: 'worker-1', parentSession: 'root-1' } } }
    const root2 = { id: 'root-2', session: { id: 'root-2', header: { id: 'root-2' } } }
    await tool.execute(args, { agent: root1, signal: signal() })
    await tool.execute(args, { agent: worker1, signal: signal() })
    assert.equal(harness.streamCalls.length, 1)
    await tool.execute(args, { agent: root2, signal: signal() })
    assert.equal(harness.streamCalls.length, 2)
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

test('session state reports a resume hint when a restored session lost the virtual model', async () => {
  const harness = createHarness({
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: '', model: '' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
    imageProviders: [],
  })
  harness.lead.session = {
    id: 'lead-1',
    header: { id: 'lead-1' },
    snapshotEvents: () => [
      { type: 'model/selection', data: { provider: VIRTUAL_PROVIDER, model: VIRTUAL_MODEL } },
    ],
  }
  harness.emit('agent/created', { agent: harness.lead, source: 'resume' })
  const route = harness.routes[0]
  const state = await callRoute(route, 'GET', '/model-roles/api/session-state?sessionId=lead-1')
  assert.equal(state.status, 200)
  assert.equal(state.body.previouslyUsedMultiModel, true)
  assert.equal(state.body.resumePrompt, true)
  assert.equal(state.body.currentSelection.provider, 'p')

  const dismissed = await callRoute(route, 'POST', '/model-roles/api/session-state/dismiss', { sessionId: 'lead-1' })
  assert.equal(dismissed.status, 200)
  const after = await callRoute(route, 'GET', '/model-roles/api/session-state?sessionId=lead-1')
  assert.equal(after.body.resumePrompt, false)
})

test('session state reports a missing primary model while the virtual model is selected', async () => {
  const harness = createHarness({
    roles: {
      primary: { provider: '', model: '' },
      worker: { provider: '', model: '' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
    imageProviders: [],
  }, {
    modelSelection: { provider: VIRTUAL_PROVIDER, model: VIRTUAL_MODEL },
  })
  const state = await callRoute(harness.routes[0], 'GET', '/model-roles/api/session-state?sessionId=lead-1')
  assert.equal(state.status, 200)
  assert.equal(state.body.isVirtual, true)
  assert.equal(state.body.primaryConfigured, false)
})

test('session state does not offer a resume hint when the latest recorded selection is already ordinary', async () => {
  const harness = createHarness({
    roles: {
      primary: { provider: 'p', model: 'text' },
      worker: { provider: '', model: '' },
      vision: { provider: '', model: '' },
      image: { providerId: '', model: '' },
    },
    imageProviders: [],
  })
  harness.lead.session = {
    id: 'lead-1',
    header: { id: 'lead-1' },
    snapshotEvents: () => [
      { type: 'model/selection', data: { provider: VIRTUAL_PROVIDER, model: VIRTUAL_MODEL } },
      { type: 'model/selection', data: { provider: 'p', model: 'text' } },
    ],
  }
  harness.emit('agent/created', { agent: harness.lead, source: 'resume' })
  const state = await callRoute(harness.routes[0], 'GET', '/model-roles/api/session-state?sessionId=lead-1')
  assert.equal(state.body.previouslyUsedMultiModel, false)
  assert.equal(state.body.resumePrompt, false)
})
