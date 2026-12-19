/**
 * DSH model-roles plugin: role routing over existing DSH models, a vision
 * request path, and an OpenAI-compatible image-generation adapter.
 */
import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'

export const name = 'model-roles'
export const inject = [
  'tools', 'webServer', 'llm', 'attachments', 'subagents', 'credentials', 'agents', 'agentDefaultModel',
]

export const API_PREFIX = '/model-roles/api'
const MAX_BODY_BYTES = 128 * 1024
const MAX_ANALYZE_IMAGE_BYTES = 64 * 1024 * 1024
const MAX_GENERATED_IMAGE_BYTES = 64 * 1024 * 1024
const IMAGE_API_TYPE = 'openai-images'
export const CUSTOM_IMAGE_API_TYPE = 'custom-images'
const IMAGE_API_TYPES = [IMAGE_API_TYPE, CUSTOM_IMAGE_API_TYPE]
const AUTH_HEADER_PATTERN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/
const RESERVED_AUTH_HEADERS = new Set([
  'host', 'content-length', 'content-type', 'accept', 'connection', 'transfer-encoding',
  'upgrade', 'origin', 'referer', 'cookie', 'set-cookie', 'te', 'trailer', 'proxy-authorization',
])
const IMAGE_TIMEOUT_MS = 120_000
const ANALYSIS_CACHE_LIMIT = 24
const ROLE_NAMES = ['primary', 'worker', 'vision']
export const VIRTUAL_PROVIDER = 'model-roles'
export const VIRTUAL_MODEL = 'multi'
const VIRTUAL_PROVIDER_NAME = '分工模式'
const VIRTUAL_MODEL_NAME = '多模型分工'

function httpError(status, message, code = 'request_failed') {
  const error = new Error(message)
  error.status = status
  error.code = code
  return error
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function blankRoute() {
  return { provider: '', model: '' }
}

export function normalizeRoles(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const roles = {}
  for (const role of ROLE_NAMES) {
    const candidate = source[role] && typeof source[role] === 'object' ? source[role] : {}
    roles[role] = { provider: cleanText(candidate.provider), model: cleanText(candidate.model) }
  }
  const image = source.image && typeof source.image === 'object' ? source.image : {}
  roles.image = { providerId: cleanText(image.providerId), model: cleanText(image.model) }
  return roles
}

export function normalizeConfig(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const providers = []
  const seen = new Set()
  for (const candidate of Array.isArray(source.imageProviders) ? source.imageProviders : []) {
    if (candidate === null || typeof candidate !== 'object' || Array.isArray(candidate)) continue
    const id = cleanText(candidate.id)
    const label = cleanText(candidate.label)
    const baseURL = cleanText(candidate.baseURL)
    const model = cleanText(candidate.model)
    const rawType = cleanText(candidate.type)
    const type = IMAGE_API_TYPES.includes(rawType) ? rawType : IMAGE_API_TYPE
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || seen.has(id) || !label || !baseURL || !model) continue
    seen.add(id)
    const provider = { id, label, type, baseURL, model }
    if (type === CUSTOM_IMAGE_API_TYPE) {
      provider.authHeader = cleanText(candidate.authHeader) || 'Authorization'
      provider.authPrefix = typeof candidate.authPrefix === 'string' ? candidate.authPrefix.trim() : 'Bearer'
    }
    providers.push(provider)
  }
  return { roles: normalizeRoles(source.roles), imageProviders: providers }
}

function credentialKey(id) {
  return `model-roles/${id}`
}

async function storedApiKey(credentials, id) {
  const record = await credentials.readRecord(credentialKey(id))
  if (record !== undefined && record.kind === 'api-key' && typeof record.key === 'string' && record.key.trim() !== '') {
    return record.key
  }
  return undefined
}

async function storeApiKey(credentials, id, value) {
  const key = cleanText(value)
  if (key === '') throw httpError(400, 'API key must not be empty.', 'missing_api_key')
  if (/[\r\n]/.test(key)) throw httpError(400, 'API key must not contain line breaks.', 'invalid_api_key')
  await credentials.modifyRecord(credentialKey(id), async () => ({ kind: 'api-key', key }))
}

async function writeConfig(ctx, patch) {
  const editor = ctx.get('configEditor')
  const entry = ctx.fiber?.entry
  if (editor === undefined || entry === undefined) {
    throw httpError(503, 'Plugin configuration cannot be saved in this profile.', 'config_unavailable')
  }
  await editor.edit(entry, current => ({ ...current, ...patch }))
}

function validateBaseURL(raw) {
  let url
  try {
    url = new URL(raw)
  } catch {
    throw httpError(400, 'Base URL must be a valid http(s) URL.', 'invalid_base_url')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw httpError(400, 'Base URL must use http or https.', 'unsupported_url_protocol')
  }
  if (url.username !== '' || url.password !== '') {
    throw httpError(400, 'Base URL must not contain credentials. Enter the API key separately.', 'base_url_has_credentials')
  }
  return url.toString().replace(/\/$/, '')
}

export function imageGenerationEndpoint(baseURL, type = IMAGE_API_TYPE) {
  if (type === CUSTOM_IMAGE_API_TYPE) return baseURL
  const url = new URL(baseURL)
  let pathname = url.pathname.replace(/\/+$/, '')
  if (!pathname.endsWith('/images/generations')) pathname += '/images/generations'
  url.pathname = pathname
  return url.toString()
}

function parseImageProviderInput(raw, existing) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const label = cleanText(source.label)
  const model = cleanText(source.model)
  const baseURLInput = cleanText(source.baseURL)
  const type = cleanText(source.type) || existing?.type || IMAGE_API_TYPE
  if (!label) throw httpError(400, 'Display name is required.', 'missing_label')
  if (!model) throw httpError(400, 'Model name is required.', 'missing_model')
  if (!baseURLInput) throw httpError(400, 'Base URL is required.', 'missing_base_url')
  if (label.length > 80) throw httpError(400, 'Display name must be at most 80 characters.', 'label_too_long')
  if (model.length > 200) throw httpError(400, 'Model name must be at most 200 characters.', 'model_too_long')
  if (!IMAGE_API_TYPES.includes(type)) throw httpError(400, `Unsupported image API type: ${type}.`, 'unsupported_image_type')
  const baseURL = validateBaseURL(baseURLInput)
  const apiKey = typeof source.apiKey === 'string' ? source.apiKey.trim() : ''
  if (/[\r\n]/.test(apiKey)) throw httpError(400, 'API key must not contain line breaks.', 'invalid_api_key')
  const provider = { id: existing?.id ?? '', label, type, baseURL, model }
  if (type === CUSTOM_IMAGE_API_TYPE) {
    const authHeader = cleanText(source.authHeader) || 'Authorization'
    const authPrefix = typeof source.authPrefix === 'string' ? source.authPrefix.trim() : 'Bearer'
    if (authHeader.length > 100 || !AUTH_HEADER_PATTERN.test(authHeader) || RESERVED_AUTH_HEADERS.has(authHeader.toLowerCase())) {
      throw httpError(400, 'The authentication header name is not valid for a custom image vendor.', 'invalid_auth_header')
    }
    if (authPrefix.length > 40 || /[\r\n]/.test(authPrefix)) {
      throw httpError(400, 'The authentication prefix must be at most 40 characters and contain no line breaks.', 'invalid_auth_prefix')
    }
    provider.authHeader = authHeader
    provider.authPrefix = authPrefix
  }
  return {
    provider,
    apiKey,
  }
}

function assertWorkspacePath(cwd, absolutePath) {
  const relative = path.relative(cwd, absolutePath)
  if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw httpError(400, 'The path must resolve to a file inside the current workspace.')
  }
  return relative
}

function resolveWorkspacePath(cwd, inputPath) {
  const raw = cleanText(inputPath).replaceAll('\\', '/')
  if (raw === '') throw httpError(400, 'A workspace-relative file path is required.')
  const absolute = path.resolve(cwd, raw)
  assertWorkspacePath(cwd, absolute)
  return absolute
}

async function workspaceRoot(ctx, agent, signal) {
  if (agent === undefined || agent === null) {
    throw new Error('This tool requires a calling agent so its workspace can be resolved.')
  }
  const workingDirectory = ctx.get('workingDirectory')
  if (workingDirectory === undefined) throw new Error('The working-directory service is unavailable.')
  return workingDirectory.ensure(agent, signal)
}

export function detectImageMediaType(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) return undefined
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif'
  if (bytes.length >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return 'image/webp'
  }
  return undefined
}

function extensionForMediaType(mediaType) {
  switch (mediaType) {
    case 'image/png': return '.png'
    case 'image/jpeg': return '.jpg'
    case 'image/webp': return '.webp'
    case 'image/gif': return '.gif'
    default: return '.png'
  }
}

async function saveGeneratedImage(cwd, requestedPath, bytes, mediaType) {
  let relative
  if (cleanText(requestedPath) === '') {
    const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')
    relative = `generated-images/image-${stamp}-${randomUUID().slice(0, 8)}${extensionForMediaType(mediaType)}`
  } else {
    const raw = cleanText(requestedPath).replaceAll('\\', '/')
    const absolute = path.resolve(cwd, raw)
    assertWorkspacePath(cwd, absolute)
    relative = path.relative(cwd, path.extname(absolute) === '' ? `${absolute}${extensionForMediaType(mediaType)}` : absolute)
  }
  const absolute = path.resolve(cwd, relative)
  assertWorkspacePath(cwd, absolute)
  await fs.mkdir(path.dirname(absolute), { recursive: true })
  try {
    await fs.writeFile(absolute, bytes, { flag: 'wx' })
  } catch (error) {
    if (error && error.code === 'EEXIST') {
      throw httpError(409, `Refusing to overwrite the existing file "${path.relative(cwd, absolute).replaceAll('\\', '/')}". Choose another filename.`)
    }
    throw error
  }
  return relative.replaceAll('\\', '/')
}

function modelRouteLabel(route) {
  return `${route.provider}/${route.model}`
}

async function verifyLlmRoute(ctx, route, roleName, signal) {
  if (!route.provider || !route.model) {
    throw new Error(`No ${roleName} model is configured. Open Settings → Models → Model roles and choose one.`)
  }
  try {
    return await ctx.llm.resolveModelInfo(route.provider, route.model, signal)
  } catch (error) {
    throw new Error(`The configured ${roleName} model "${modelRouteLabel(route)}" is unavailable: ${errorMessage(error)}`)
  }
}

async function readCatalog(ctx) {
  const controller = ctx.get('modelController')
  if (controller === undefined) {
    throw new Error('The DSH model catalog service is unavailable.')
  }
  const raw = await controller.catalog()
  const groups = await Promise.all((raw.groups ?? [])
    .filter(group => group.id !== VIRTUAL_PROVIDER)
    .map(async group => {
      const models = await Promise.all((group.models ?? []).map(async model => {
        let supportsImage = false
        try {
          const info = await ctx.llm.resolveModelInfo(group.id, model.id)
          supportsImage = Array.isArray(info.inputModalities) && info.inputModalities.includes('image')
        } catch {
          supportsImage = false
        }
        return { id: model.id, name: model.name, supportsImage }
      }))
      return { id: group.id, name: group.name, models }
    }))
  return {
    groups,
    // Vision candidates are deliberately unfiltered: the caller may choose any
    // configured model, and analyze_image reports the missing image capability
    // when that model is actually used.
    visionGroups: groups,
    failures: (raw.failures ?? []).filter(failure => failure.id !== VIRTUAL_PROVIDER),
    default: raw.default ?? null,
  }
}

function findCatalogModel(catalog, route) {
  const group = catalog.groups.find(candidate => candidate.id === route.provider)
  return group?.models.find(model => model.id === route.model)
}

async function validateRoles(ctx, input, providers) {
  const roles = normalizeRoles(input)
  const catalog = await readCatalog(ctx)
  for (const roleName of ROLE_NAMES) {
    const route = roles[roleName]
    if (!route.provider && !route.model) continue
    if (!route.provider || !route.model) {
      throw httpError(400, `Select both a provider and a model for the ${roleName} role, or leave both empty.`, 'incomplete_role')
    }
    const found = findCatalogModel(catalog, route)
    if (found === undefined) {
      throw httpError(400, `The selected ${roleName} model "${modelRouteLabel(route)}" is not in the current DSH model catalog.`, 'model_not_in_catalog')
    }
  }
  const image = roles.image
  if (!image.providerId && !image.model) return roles
  if (!image.providerId || !image.model) {
    throw httpError(400, 'Select an image API model, or clear the image role.', 'image_role_incomplete')
  }
  const provider = providers.find(candidate => candidate.id === image.providerId)
  if (provider === undefined) throw httpError(400, 'The selected image API no longer exists.', 'image_provider_missing')
  if (provider.model !== image.model) throw httpError(400, 'The selected image model is stale. Choose it again.', 'image_model_stale')
  return roles
}

async function buildState(ctx, config) {
  const normalized = normalizeConfig(config)
  const imageProviders = await Promise.all(normalized.imageProviders.map(async provider => ({
    ...provider,
    apiKeyConfigured: await storedApiKey(ctx.credentials, provider.id).then(value => value !== undefined),
  })))
  const catalog = await readCatalog(ctx)
  return {
    roles: normalized.roles,
    imageProviders,
    catalog,
    visionGroups: catalog.visionGroups,
  }
}

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += bytes.length
    if (size > MAX_BODY_BYTES) throw httpError(413, 'Request body is too large.', 'body_too_large')
    chunks.push(bytes)
  }
  if (size === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw httpError(400, 'Request body must be valid JSON.', 'invalid_json')
  }
}

function sendJson(res, status, body) {
  if (res.headersSent) return
  const payload = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('content-length', Buffer.byteLength(payload))
  res.end(payload)
}

async function createImageProvider(ctx, config, body) {
  const normalized = normalizeConfig(config)
  const existing = typeof body?.id === 'string' && body.id !== ''
    ? normalized.imageProviders.find(candidate => candidate.id === body.id)
    : undefined
  if (typeof body?.id === 'string' && body.id !== '' && existing === undefined) {
    throw httpError(404, 'The image API being edited no longer exists.', 'image_provider_not_found')
  }
  const parsed = parseImageProviderInput(body, existing)
  if (parsed.provider.id === '') {
    if (normalized.imageProviders.length >= 30) throw httpError(400, 'At most 30 image APIs can be configured.', 'too_many_image_apis')
    let id
    do {
      id = `img-${randomUUID().slice(0, 8)}`
    } while (normalized.imageProviders.some(candidate => candidate.id === id))
    parsed.provider.id = id
  }
  const providers = existing === undefined
    ? [...normalized.imageProviders, parsed.provider]
    : normalized.imageProviders.map(candidate => candidate.id === existing.id ? parsed.provider : candidate)
  const roles = normalized.roles
  if (roles.image.providerId === parsed.provider.id) {
    roles.image = { providerId: parsed.provider.id, model: parsed.provider.model }
  }
  const credentials = ctx.credentials
  await writeConfig(ctx, { imageProviders: providers, roles })
  if (parsed.apiKey !== '') await storeApiKey(credentials, parsed.provider.id, parsed.apiKey)
  return { ok: true, id: parsed.provider.id }
}

async function deleteImageProvider(ctx, config, id) {
  const normalized = normalizeConfig(config)
  const existing = normalized.imageProviders.find(candidate => candidate.id === id)
  if (existing === undefined) throw httpError(404, 'The image API does not exist.', 'image_provider_not_found')
  const providers = normalized.imageProviders.filter(candidate => candidate.id !== id)
  const roles = normalized.roles
  if (roles.image.providerId === id) roles.image = { providerId: '', model: '' }
  const credentials = ctx.credentials
  await writeConfig(ctx, { imageProviders: providers, roles })
  await credentials.deleteRecord(credentialKey(id))
  return { ok: true }
}

const CONNECTION_TEST_PROMPT = 'A small solid blue square centered on a plain white background. A simple test image.'

function redactSecret(message, secret) {
  if (typeof secret !== 'string' || secret === '') return message
  return message.split(secret).join('[REDACTED]')
}

async function testImageProvider(ctx, config, id) {
  const normalized = normalizeConfig(config)
  const provider = normalized.imageProviders.find(candidate => candidate.id === id)
  if (provider === undefined) {
    throw httpError(404, 'The image API does not exist.', 'image_provider_not_found')
  }
  const apiKey = await storedApiKey(ctx.credentials, provider.id)
  const startedAt = Date.now()
  try {
    const generated = await requestGeneratedImage(
      provider,
      apiKey,
      { prompt: CONNECTION_TEST_PROMPT, size: '' },
      new AbortController().signal,
    )
    return {
      ok: true,
      mediaType: generated.mediaType,
      bytes: generated.bytes.length,
      elapsedMs: Math.max(0, Date.now() - startedAt),
    }
  } catch (error) {
    throw httpError(502, redactSecret(errorMessage(error), apiKey), 'image_connection_failed')
  }
}

async function handleApi(ctx, config, req, res) {
  try {
    const url = new URL(req.url ?? '/', 'http://model-roles.local')
    if (!url.pathname.startsWith(API_PREFIX)) throw httpError(404, 'Not found.')
    const suffix = url.pathname.slice(API_PREFIX.length) || '/'
    const method = (req.method ?? 'GET').toUpperCase()

    if (suffix === '/state' && method === 'GET') {
      sendJson(res, 200, await buildState(ctx, config))
      return
    }

    if (suffix === '/roles' && method === 'PUT') {
      const body = await readJson(req)
      const normalized = normalizeConfig(config)
      const roles = await validateRoles(ctx, body.roles, normalized.imageProviders)
      await writeConfig(ctx, { roles })
      sendJson(res, 200, { ok: true })
      return
    }

    if (suffix === '/image-providers' && method === 'POST') {
      sendJson(res, 200, await createImageProvider(ctx, config, await readJson(req)))
      return
    }

    const imagePrefix = '/image-providers/'
    if (suffix.startsWith(imagePrefix)) {
      const rest = suffix.slice(imagePrefix.length)
      const parts = rest.split('/')
      if (parts.length < 1 || parts.length > 2 || parts[0] === '') throw httpError(404, 'Not found.')
      let id
      try {
        id = decodeURIComponent(parts[0])
      } catch {
        throw httpError(400, 'Invalid image API id.')
      }
      if (parts.length === 1 && method === 'DELETE') {
        sendJson(res, 200, await deleteImageProvider(ctx, config, id))
        return
      }
      if (parts.length === 2 && parts[1] === 'test' && method === 'POST') {
        sendJson(res, 200, await testImageProvider(ctx, config, id))
        return
      }
    }

    throw httpError(404, 'Not found.')
  } catch (error) {
    sendJson(res, typeof error?.status === 'number' ? error.status : 500, {
      error: errorMessage(error),
      code: typeof error?.code === 'string' ? error.code : 'request_failed',
    })
  }
}

function requireArgumentObject(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Tool arguments must be an object.')
  }
  return raw
}

function delegateTaskTool(ctx, config) {
  return {
    name: 'delegate_task',
    host: 'independent',
    description:
      'Start a fresh worker subagent on the execution model chosen in Settings → Models → Model roles. '
      + 'A worker has its own context and the normal workspace tools, so give it a brief containing the goal, relevant paths or facts, and acceptance checks. '
      + 'This tool returns immediately with the worker name; its completion arrives as a later message. '
      + 'Use it for bounded mechanical work, then inspect the changes and verify the result yourself. Workers cannot delegate further.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['description', 'prompt'],
      properties: {
        description: {
          type: 'string',
          description: 'A short (3-5 word) label for the delegated task, shown in the UI.',
        },
        prompt: {
          type: 'string',
          description: 'A self-contained task brief: goal, context, relevant file paths, constraints, and what to check before reporting back.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['name'],
        properties: { name: { type: 'string' } },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Started worker ${String(value?.name ?? '')}. Its result will arrive as a later message.`,
      }],
    },
    isConcurrencySafe: () => true,
    async execute(raw, exec) {
      const args = requireArgumentObject(raw)
      const description = cleanText(args.description)
      const prompt = cleanText(args.prompt)
      if (!description || !prompt) throw new Error('delegate_task requires a non-empty description and prompt.')
      const normalized = normalizeConfig(config)
      const worker = normalized.roles.worker
      await verifyLlmRoute(ctx, worker, 'execution', exec.signal)
      const parent = exec.agent
      if (parent === undefined) throw new Error('delegate_task requires a calling agent.')
      const provider = ctx.subagents.getProvider('spawn')
      if (provider === undefined) throw new Error('The in-process subagent provider "spawn" is not installed.')
      if (!provider.capabilities.agentOptions) {
        throw new Error('The "spawn" subagent provider does not support selecting a child model.')
      }
      const configuredMaxDepth = ctx.subagents.resolveMaxDepth()
      const maxDepth = configuredMaxDepth === undefined ? 1 : Math.min(configuredMaxDepth, 1)
      const started = await ctx.subagents.startActivation({
        provider: 'spawn',
        label: description.slice(0, 160),
        prompt: [{ type: 'text', text: prompt }],
        parent,
        agentOptions: { provider: worker.provider, model: worker.model },
        maxDepth,
        signal: exec.signal,
        delivery: 'parent',
      })
      return { name: started.name }
    },
  }
}

async function readAnalysisText(ctx, route, question, image, signal) {
  const deltas = []
  const finalText = new Map()
  let failure
  for await (const chunk of ctx.llm.stream({
    provider: route.provider,
    model: route.model,
    system:
      'You are the dedicated vision worker for another agent. Inspect the supplied image and answer the question. '
      + 'Return a concise, factual textual answer only. Do not claim to have edited files or used tools.',
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: question },
        { type: 'image', attachment: image },
      ],
    }],
    signal,
  })) {
    if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
      deltas.push({ index: chunk.index, text: chunk.text })
    } else if (chunk?.type === 'block-end' && chunk.block?.type === 'text') {
      finalText.set(chunk.index, chunk.block.text)
    } else if (chunk?.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
      failure = chunk.reason.failure
    }
  }
  if (failure !== undefined) {
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('The vision request was aborted.')
    throw new Error(failure.message || 'The vision model reported a failure.')
  }
  const completed = [...finalText.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([, text]) => text)
    .join('\n')
    .trim()
  if (completed !== '') return completed
  const indices = [...new Set(deltas.map(item => item.index))].sort((left, right) => left - right)
  return indices
    .map(index => deltas.filter(item => item.index === index).map(item => item.text).join(''))
    .join('\n')
    .trim()
}

function cacheRead(cache, key) {
  const value = cache.get(key)
  if (value !== undefined) {
    cache.delete(key)
    cache.set(key, value)
  }
  return value
}

function cacheWrite(cache, key, value) {
  if (cache.has(key)) cache.delete(key)
  cache.set(key, value)
  while (cache.size > ANALYSIS_CACHE_LIMIT) cache.delete(cache.keys().next().value)
}

function analyzeImageTool(ctx, config, analysisCache) {
  return {
    name: 'analyze_image',
    description:
      'Ask the vision model chosen in Settings → Models → Model roles about an image file in the current workspace. '
      + 'The image and question go only to that model; this tool returns its textual answer and never returns image bytes. '
      + 'Use it when the main model cannot inspect an image directly. Repeated identical file-content + question + vision-model combinations reuse an in-memory result while the plugin stays loaded.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['image_path', 'question'],
      properties: {
        image_path: {
          type: 'string',
          description: 'Workspace-relative path to a PNG, JPEG, WebP, or GIF image. Absolute paths are accepted only when inside the workspace.',
        },
        question: {
          type: 'string',
          description: 'The specific question to answer from the image.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['text'],
        properties: { text: { type: 'string' } },
      },
      render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
    },
    isConcurrencySafe: () => true,
    async execute(raw, exec) {
      const args = requireArgumentObject(raw)
      const imagePath = cleanText(args.image_path)
      const question = cleanText(args.question)
      if (!imagePath || !question) throw new Error('analyze_image requires a non-empty image_path and question.')
      const normalized = normalizeConfig(config)
      const vision = normalized.roles.vision
      const info = await verifyLlmRoute(ctx, vision, 'vision', exec.signal)
      if (!Array.isArray(info.inputModalities) || !info.inputModalities.includes('image')) {
        throw new Error(`The configured vision model "${modelRouteLabel(vision)}" does not declare image input support, so it cannot analyze images. Choose a vision-capable model, or leave the vision role unset to disable analyze_image.`)
      }
      const cwd = await workspaceRoot(ctx, exec.agent, exec.signal)
      const absolute = resolveWorkspacePath(cwd, imagePath)
      let bytes
      try {
        bytes = await fs.readFile(absolute)
      } catch (error) {
        if (error && error.code === 'ENOENT') throw new Error(`Image file not found in the workspace: "${imagePath}".`)
        throw new Error(`Could not read image "${imagePath}": ${errorMessage(error)}`)
      }
      if (bytes.length > MAX_ANALYZE_IMAGE_BYTES) throw new Error('The image file is larger than the 64 MiB analysis limit.')
      const mediaType = detectImageMediaType(bytes)
      if (mediaType === undefined) throw new Error('Unsupported image file. Expected PNG, JPEG, WebP, or GIF bytes.')
      const cacheKey = createHash('sha256')
        .update(`${vision.provider}\0${vision.model}\0${question}\0`)
        .update(bytes)
        .digest('hex')
      const cached = cacheRead(analysisCache, cacheKey)
      if (cached !== undefined) return { text: cached }
      const image = await ctx.attachments.saveImage({ data: bytes, mediaType, name: path.basename(absolute) })
      let text
      try {
        text = await readAnalysisText(ctx, vision, question, image, exec.signal)
      } catch (error) {
        throw new Error(`Vision model request failed: ${errorMessage(error)}`)
      }
      if (text === '') throw new Error('The vision model returned no textual answer.')
      cacheWrite(analysisCache, cacheKey, text)
      return { text }
    },
  }
}

function extractProviderError(body) {
  try {
    const parsed = JSON.parse(body)
    const message = parsed?.error?.message ?? parsed?.message ?? parsed?.error
    if (typeof message === 'string' && message.trim() !== '') return message.trim().slice(0, 600)
  } catch {
    // Fall back to the bounded raw body.
  }
  return body.trim().slice(0, 600)
}

async function requestGeneratedImage(provider, apiKey, args, signal) {
  const endpoint = imageGenerationEndpoint(provider.baseURL, provider.type)
  const timeoutSignal = AbortSignal.timeout(IMAGE_TIMEOUT_MS)
  const requestSignal = typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
  const requestBody = { model: provider.model, prompt: args.prompt, n: 1 }
  if (args.size !== '') requestBody.size = args.size
  const headers = { 'content-type': 'application/json', accept: 'application/json' }
  if (apiKey !== undefined) {
    if (provider.type === CUSTOM_IMAGE_API_TYPE) {
      const headerName = cleanText(provider.authHeader) || 'Authorization'
      const prefix = typeof provider.authPrefix === 'string' ? provider.authPrefix : 'Bearer'
      headers[headerName.toLowerCase()] = prefix === '' ? apiKey : `${prefix} ${apiKey}`
    } else {
      headers.authorization = `Bearer ${apiKey}`
    }
  }
  let response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody),
      signal: requestSignal,
    })
  } catch (error) {
    if (signal.aborted) throw error
    if (timeoutSignal.aborted) throw new Error(`Image API request timed out after ${IMAGE_TIMEOUT_MS / 1000} seconds.`)
    throw new Error(`Image API request failed: ${errorMessage(error)}`)
  }
  const rawBody = await response.text()
  if (!response.ok) {
    const detail = extractProviderError(rawBody)
    throw new Error(`Image API returned HTTP ${response.status}${detail ? `: ${detail}` : ''}`)
  }
  let payload
  try {
    payload = JSON.parse(rawBody)
  } catch {
    throw new Error('Image API returned a non-JSON response.')
  }
  const first = Array.isArray(payload?.data) ? payload.data[0] : undefined
  if (first === undefined || first === null) throw new Error('Image API returned no image in data[0].')
  let bytes
  if (typeof first.b64_json === 'string' && first.b64_json !== '') {
    const encoded = first.b64_json.replace(/^data:[^,]+,/, '')
    bytes = Buffer.from(encoded, 'base64')
  } else if (typeof first.url === 'string' && first.url !== '') {
    let imageResponse
    try {
      imageResponse = await fetch(first.url, { signal: requestSignal })
    } catch (error) {
      throw new Error(`Could not download the generated image URL: ${errorMessage(error)}`)
    }
    if (!imageResponse.ok) throw new Error(`Generated image URL returned HTTP ${imageResponse.status}.`)
    const length = Number(imageResponse.headers.get('content-length') ?? '0')
    if (Number.isFinite(length) && length > MAX_GENERATED_IMAGE_BYTES) throw new Error('Generated image download exceeds the 64 MiB limit.')
    bytes = Buffer.from(await imageResponse.arrayBuffer())
  } else {
    throw new Error('Image API returned neither b64_json nor url.')
  }
  if (bytes.length === 0) throw new Error('Image API returned empty image data.')
  if (bytes.length > MAX_GENERATED_IMAGE_BYTES) throw new Error('Generated image exceeds the 64 MiB limit.')
  const mediaType = detectImageMediaType(bytes)
  if (mediaType === undefined) throw new Error('Image API returned bytes that are not PNG, JPEG, WebP, or GIF.')
  return { bytes, mediaType }
}

function generateImageTool(ctx, config) {
  return {
    name: 'generate_image',
    description:
      'Generate one image through the image API assigned in Settings → Models → Model roles and save it inside the current workspace. '
      + 'Supports OpenAI Images (POST /images/generations under the Base URL) and custom vendors (the exact configured endpoint). Both require a JSON response containing data[0].b64_json or data[0].url. '
      + 'Returns the saved workspace-relative path, media type, and byte count; it does not return image bytes.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['prompt'],
      properties: {
        prompt: {
          type: 'string',
          description: 'A complete description of the image to generate.',
        },
        filename: {
          type: 'string',
          description: 'Optional workspace-relative output path. Existing files are never overwritten. Omit to create generated-images/image-<timestamp>-<id>.<ext> using the returned image type.',
        },
        size: {
          type: 'string',
          description: 'Optional provider-supported size such as 1024x1024. Omit to use the provider default.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['path', 'mediaType', 'bytes'],
        properties: {
          path: { type: 'string' },
          mediaType: { type: 'string' },
          bytes: { type: 'integer' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Image saved to ${String(value?.path ?? '')} (${String(value?.mediaType ?? '')}, ${String(value?.bytes ?? '')} bytes).`,
      }],
    },
    async execute(raw, exec) {
      const args = requireArgumentObject(raw)
      const prompt = cleanText(args.prompt)
      const filename = cleanText(args.filename)
      const size = cleanText(args.size)
      if (!prompt) throw new Error('generate_image requires a non-empty prompt.')
      if (size.length > 40) throw new Error('size must be at most 40 characters.')
      const normalized = normalizeConfig(config)
      const selected = normalized.roles.image
      if (!selected.providerId || !selected.model) {
        throw new Error('No image model is configured. Open Settings → Models → Model roles and choose or add an image API.')
      }
      const provider = normalized.imageProviders.find(candidate => candidate.id === selected.providerId)
      if (provider === undefined) throw new Error('The selected image API no longer exists. Choose it again in Settings → Models → Model roles.')
      if (selected.model !== provider.model) throw new Error('The selected image model is stale. Choose it again in Settings → Models → Model roles.')
      const cwd = await workspaceRoot(ctx, exec.agent, exec.signal)
      const apiKey = await storedApiKey(ctx.credentials, provider.id)
      const generated = await requestGeneratedImage(provider, apiKey, { prompt, size }, exec.signal)
      const savedPath = await saveGeneratedImage(cwd, filename, generated.bytes, generated.mediaType)
      return { path: savedPath, mediaType: generated.mediaType, bytes: generated.bytes.length }
    },
  }
}

function currentModelSelection(agent) {
  try {
    return agent?.model?.current?.()
  } catch {
    return undefined
  }
}

function isVirtualModelSelection(selection) {
  return selection !== undefined && selection !== null
    && selection.provider === VIRTUAL_PROVIDER && selection.model === VIRTUAL_MODEL
}

function createVirtualAdapter(ctx, config) {
  const getPrimary = () => {
    const primary = normalizeConfig(config).roles.primary
    if (!primary.provider || !primary.model || primary.provider === VIRTUAL_PROVIDER) return undefined
    return primary
  }
  const modelDescription = '使用「设置 → 模型」中的主力模型规划与验收，并按需使用执行、识图和生图工具。'
  const baseInfo = (provider, model) => ({
    provider,
    id: model,
    name: VIRTUAL_MODEL_NAME,
    description: modelDescription,
  })
  const adapter = {
    providerInfo(provider) {
      return { id: provider, name: VIRTUAL_PROVIDER_NAME }
    },
    providerRetryPolicy() {
      const primary = getPrimary()
      if (primary === undefined) return undefined
      try {
        return ctx.llm.providerRetryPolicy(primary.provider)
      } catch {
        return undefined
      }
    },
    imageRequestPricing() {
      const primary = getPrimary()
      if (primary === undefined) return undefined
      try {
        return ctx.llm.imageRequestPricing(primary.provider, primary.model)
      } catch {
        return undefined
      }
    },
    imageRequestTarget(_provider, _model, image) {
      const primary = getPrimary()
      if (primary !== undefined) {
        try {
          return ctx.llm.imageRequestTarget(primary.provider, primary.model, image)
        } catch {
          // Fall through to normalized-image dimensions.
        }
      }
      return { width: image.width, height: image.height, maxImageBytes: image.bytes, imageTargetBytes: image.bytes }
    },
    async listModels(provider) {
      return [{
        provider,
        id: VIRTUAL_MODEL,
        name: VIRTUAL_MODEL_NAME,
        description: modelDescription,
        badge: { text: { en: 'roles', zh: '分工' }, tone: 'info' },
      }]
    },
    async resolveModel(provider, model, signal) {
      if (model !== VIRTUAL_MODEL) throw new Error(`Unknown ${VIRTUAL_PROVIDER_NAME} model "${model}".`)
      const primary = getPrimary()
      if (primary === undefined) {
        return {
          ...baseInfo(provider, model),
          description: '还没有配置主力模型，请先在「设置 → 模型 → 多模型分工」中选择主力模型。',
        }
      }
      try {
        const info = await ctx.llm.resolveModelInfo(primary.provider, primary.model, signal)
        return {
          ...baseInfo(provider, model),
          description: `主力模型：${modelRouteLabel(primary)}。${modelDescription}`,
          ...(info.inputModalities === undefined ? {} : { inputModalities: [...info.inputModalities] }),
          ...(info.context === undefined ? {} : { context: { ...info.context } }),
          ...(info.defaultMaxTokens === undefined ? {} : { defaultMaxTokens: info.defaultMaxTokens }),
          ...(info.reasoning === undefined ? {} : {
            reasoning: {
              efforts: info.reasoning.efforts.map(effort => ({ ...effort })),
              ...(info.reasoning.defaultEffort === undefined ? {} : { defaultEffort: info.reasoning.defaultEffort }),
            },
          }),
          ...(info.systemPromptUpdate === undefined ? {} : { systemPromptUpdate: info.systemPromptUpdate }),
          ...(info.toolUpdate === undefined ? {} : { toolUpdate: info.toolUpdate }),
        }
      } catch (error) {
        return {
          ...baseInfo(provider, model),
          description: `主力模型 ${modelRouteLabel(primary)} 暂时不可用：${errorMessage(error)}`,
        }
      }
    },
    async prepareCall(provider, model, signal) {
      const info = await adapter.resolveModel(provider, model, signal)
      return { model: info, stream: options => adapter.stream(options) }
    },
    async *stream(options) {
      if (options.model !== VIRTUAL_MODEL) {
        yield {
          type: 'finish',
          reason: {
            kind: 'error',
            failure: { message: `Unknown ${VIRTUAL_PROVIDER_NAME} model "${options.model}".`, code: 'UNKNOWN_VIRTUAL_MODEL' },
          },
        }
        return
      }
      const primary = getPrimary()
      if (primary === undefined) {
        yield {
          type: 'finish',
          reason: {
            kind: 'error',
            failure: {
              message: '还没有配置主力模型。请在「设置 → 模型 → 多模型分工」中选择主力模型后再使用多模型分工。',
              code: 'PRIMARY_MODEL_NOT_CONFIGURED',
            },
          },
        }
        return
      }
      yield* ctx.llm.stream({
        ...options,
        provider: primary.provider,
        model: primary.model,
      })
    },
  }
  return adapter
}

/**
 * Mount the Host plugin. Selecting the virtual "多模型分工" model is the
 * per-session opt-in: the same adapter proxies to the configured primary
 * model, while only that selection exposes the three role tools.
 * @param ctx - Cordis Host context.
 * @param config - Role assignments and image-provider metadata from this row's config.
 */
export function apply(ctx, config) {
  const analysisCache = new Map()
  const roles = normalizeConfig(config).roles
  const definitions = []
  if (roles.worker.provider && roles.worker.model) {
    definitions.push(delegateTaskTool(ctx, config))
  }
  if (roles.vision.provider && roles.vision.model) {
    definitions.push(analyzeImageTool(ctx, config, analysisCache))
  }
  if (roles.image.providerId && roles.image.model) {
    definitions.push(generateImageTool(ctx, config))
  }
  const toolNames = definitions.map(definition => definition.name)
  const adapter = createVirtualAdapter(ctx, config)
  const restrictions = new Map()
  const defaultModel = ctx.get('agentDefaultModel')
  let lastSafeDefault

  const rememberSafeDefault = selection => {
    if (selection === undefined || selection === null || isVirtualModelSelection(selection)) return
    if (typeof selection.provider !== 'string' || selection.provider === ''
      || typeof selection.model !== 'string' || selection.model === '') return
    lastSafeDefault = {
      provider: selection.provider,
      model: selection.model,
      ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
    }
  }

  if (defaultModel !== undefined) {
    const initialDefault = defaultModel.currentSelection()
    if (isVirtualModelSelection(initialDefault)) {
      const fallback = ctx.agents.list().map(currentModelSelection)
        .find(selection => selection !== undefined && selection !== null && !isVirtualModelSelection(selection))
      if (fallback !== undefined) {
        rememberSafeDefault(fallback)
        if (lastSafeDefault !== undefined) {
          void defaultModel.saveSelection({ ...lastSafeDefault }).catch(error => {
            ctx.logger?.warn?.(`[model-roles] Could not restore the normal default model: ${errorMessage(error)}`)
          })
        }
      }
    } else {
      rememberSafeDefault(initialDefault)
    }
  }

  const restrictAgent = agent => {
    if (toolNames.length === 0 || restrictions.has(agent.id)) return
    try {
      const dispose = agent.ctx.effect(() => agent.ctx.tools.restrict({ deny: toolNames }))
      restrictions.set(agent.id, dispose)
    } catch (error) {
      ctx.logger?.warn?.(`[model-roles] Could not hide role tools for Session ${agent.id}: ${errorMessage(error)}`)
    }
  }

  const unrestrictAgent = sessionId => {
    const dispose = restrictions.get(sessionId)
    if (dispose === undefined) return
    restrictions.delete(sessionId)
    try {
      dispose()
    } catch {
      // The agent scope may already be unwinding.
    }
  }

  const setToolsEnabled = (agent, enabled) => {
    if (ctx.agents.get(agent.id) !== agent) return
    if (toolNames.length === 0) return
    if (enabled) unrestrictAgent(agent.id)
    else restrictAgent(agent)
  }

  ctx.effect(() => {
    const disposers = definitions.map(definition => ctx.tools.register(definition))
    const disposeAdapter = ctx.llm.registerAdapter([VIRTUAL_PROVIDER], adapter)
    const disposeGuard = toolNames.length === 0 ? () => {} : ctx.tools.guard(execution => {
      if (!toolNames.includes(execution.name)) return undefined
      if (isVirtualModelSelection(currentModelSelection(execution.agent))) return undefined
      return `This tool is available only when this chat uses the "${VIRTUAL_MODEL_NAME}" model. Select it in the model picker first.`
    })
    const disposeRoute = ctx.webServer.register({
      kind: 'prefix',
      path: API_PREFIX,
      handler: (req, res) => handleApi(ctx, config, req, res),
    })
    return () => {
      for (const dispose of disposers.reverse()) {
        try {
          dispose()
        } catch {
          // The tool registry may already be unwinding with the context.
        }
      }
      disposeGuard()
      disposeRoute()
      disposeAdapter()
    }
  })

  ctx.effect(() => () => {
    for (const dispose of restrictions.values()) {
      try {
        dispose()
      } catch {
        // The owning agent may already have disposed its context.
      }
    }
    restrictions.clear()
  })

  for (const agent of ctx.agents.list()) {
    setToolsEnabled(agent, isVirtualModelSelection(currentModelSelection(agent)))
  }
  ctx.on('agent/created', ({ agent }) => {
    setToolsEnabled(agent, isVirtualModelSelection(currentModelSelection(agent)))
  })
  ctx.on('agent/disposed', ({ agent }) => {
    restrictions.delete(agent.id)
  })
  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'model/selection') return
    const selection = event.data
    const agent = ctx.agents.get(session.id)
    if (agent !== undefined) setToolsEnabled(agent, isVirtualModelSelection(selection))
    if (defaultModel === undefined) return
    if (!isVirtualModelSelection(selection)) {
      rememberSafeDefault(selection)
      return
    }
    const currentDefault = defaultModel.currentSelection()
    const safe = !isVirtualModelSelection(currentDefault) ? currentDefault : lastSafeDefault
    if (safe === undefined) return
    rememberSafeDefault(safe)
    const saved = { ...safe }
    queueMicrotask(() => {
      void defaultModel.saveSelection(saved).catch(error => {
        ctx.logger?.warn?.(`[model-roles] Could not keep the normal default model: ${errorMessage(error)}`)
      })
    })
  })
}
