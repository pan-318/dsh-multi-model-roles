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
const EFFORT_ROLES = new Set(['worker', 'vision'])
const TASK_DEFAULT_TIMEOUT_MS = 180_000
const TASK_MIN_TIMEOUT_MS = 5_000
const TASK_MAX_TIMEOUT_MS = 300_000
const TASK_MAX_COUNT = 6
const TASK_DEFAULT_CONCURRENCY = 2
const TASK_MAX_CONCURRENCY = 3
const MISSION_DEFAULT_MAX_TASKS = 4
const MISSION_MAX_GOAL_LENGTH = 8_000
const MISSION_TOOL_TIMEOUT_MS = 1_200_000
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

function abortReason(signal) {
  if (signal?.reason instanceof Error) return signal.reason
  const error = new Error('The operation was aborted.')
  error.name = 'AbortError'
  return error
}

function blankRoute() {
  return { provider: '', model: '' }
}

export function normalizeRoles(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const roles = {}
  for (const role of ROLE_NAMES) {
    const candidate = source[role] && typeof source[role] === 'object' ? source[role] : {}
    roles[role] = {
      provider: cleanText(candidate.provider),
      model: cleanText(candidate.model),
      ...(EFFORT_ROLES.has(role) ? { reasoningEffort: cleanText(candidate.reasoningEffort) } : {}),
    }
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
        let reasoning
        try {
          const info = await ctx.llm.resolveModelInfo(group.id, model.id)
          supportsImage = Array.isArray(info.inputModalities) && info.inputModalities.includes('image')
          if (info.reasoning !== undefined) {
            reasoning = {
              efforts: info.reasoning.efforts.map(effort => ({
                id: effort.id,
                name: effort.name,
                ...(effort.description === undefined ? {} : { description: effort.description }),
              })),
              ...(info.reasoning.defaultEffort === undefined ? {} : { defaultEffort: info.reasoning.defaultEffort }),
            }
          }
        } catch {
          supportsImage = false
        }
        return { id: model.id, name: model.name, supportsImage, ...(reasoning === undefined ? {} : { reasoning }) }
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
    if (EFFORT_ROLES.has(roleName) && route.reasoningEffort !== '') {
      const efforts = found.reasoning?.efforts ?? []
      if (!efforts.some(effort => effort.id === route.reasoningEffort)) {
        throw httpError(
          400,
          `The selected ${roleName} model "${modelRouteLabel(route)}" does not support reasoning effort "${route.reasoningEffort}".`,
          'unsupported_reasoning_effort',
        )
      }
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
        agentOptions: {
          provider: worker.provider,
          model: worker.model,
          ...(worker.reasoningEffort === '' ? {} : { reasoningEffort: worker.reasoningEffort }),
        },
        maxDepth,
        signal: exec.signal,
        delivery: 'parent',
      })
      return { name: started.name }
    },
  }
}

async function collectStreamText(ctx, options, signal) {
  const deltas = new Map()
  const finalText = new Map()
  let failure
  for await (const chunk of ctx.llm.stream(options)) {
    if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
      const index = chunk.index ?? 0
      deltas.set(index, `${deltas.get(index) ?? ''}${chunk.text}`)
    } else if (chunk?.type === 'block-end' && chunk.block?.type === 'text') {
      finalText.set(chunk.index ?? 0, chunk.block.text)
    } else if (chunk?.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
      failure = chunk.reason.failure
    }
  }
  if (failure !== undefined) {
    if (signal?.aborted) throw abortReason(signal)
    throw new Error(failure.message || 'The model reported a failure.')
  }
  const completed = [...finalText.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([, text]) => text)
    .join('\n')
    .trim()
  if (completed !== '') return completed
  return [...deltas.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([, text]) => text)
    .join('\n')
    .trim()
}

async function readAnalysisText(ctx, route, question, image, signal) {
  return collectStreamText(ctx, {
    provider: route.provider,
    model: route.model,
    ...(route.reasoningEffort === undefined || route.reasoningEffort === ''
      ? {}
      : { reasoningEffort: route.reasoningEffort }),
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
  }, signal)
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

const WORKER_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'findings', 'changedFiles', 'tests', 'confidence', 'blockers'],
  properties: {
    summary: { type: 'string' },
    findings: { type: 'array', items: { type: 'string' } },
    changedFiles: { type: 'array', items: { type: 'string' } },
    tests: { type: 'array', items: { type: 'string' } },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    blockers: { type: 'array', items: { type: 'string' } },
  },
}

const BATCH_TASK_RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'id', 'description', 'status', 'summary', 'findings', 'changedFiles',
    'tests', 'confidence', 'blockers', 'structured',
  ],
  properties: {
    id: { type: 'string' },
    description: { type: 'string' },
    status: { type: 'string', enum: ['completed', 'failed', 'skipped', 'timed_out'] },
    summary: { type: 'string' },
    findings: { type: 'array', items: { type: 'string' } },
    changedFiles: { type: 'array', items: { type: 'string' } },
    tests: { type: 'array', items: { type: 'string' } },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    blockers: { type: 'array', items: { type: 'string' } },
    structured: { type: 'boolean' },
    error: { type: 'string' },
  },
}

const BATCH_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'results'],
  properties: {
    summary: { type: 'string' },
    results: { type: 'array', items: BATCH_TASK_RESULT_SCHEMA },
  },
}

const MISSION_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['status', 'answer', 'results'],
  properties: {
    status: { type: 'string', enum: ['completed', 'partial', 'failed'] },
    answer: { type: 'string' },
    results: { type: 'array', items: BATCH_TASK_RESULT_SCHEMA },
  },
}

function readIntegerArgument(value, name, fallback, minimum, maximum) {
  if (value === undefined || value === null) return fallback
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}.`)
  }
  return value
}

function readTaskTimeout(raw) {
  const value = raw?.timeout_ms ?? raw?.timeoutMs
  if (value === undefined || value === null) return TASK_DEFAULT_TIMEOUT_MS
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error('Task timeout_ms must be a positive number.')
  }
  return Math.min(TASK_MAX_TIMEOUT_MS, Math.max(TASK_MIN_TIMEOUT_MS, Math.trunc(value)))
}

function taskStringList(value) {
  if (!Array.isArray(value)) return []
  return [...new Set(value
    .filter(item => typeof item === 'string' && item.trim() !== '')
    .map(item => item.trim()))]
}

function normalizeTaskSpec(raw, index) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`Task ${index + 1} must be an object.`)
  }
  const id = cleanText(raw.id)
  if (id === '' || id.length > 80) throw new Error(`Task ${index + 1} needs an id of at most 80 characters.`)
  const description = (cleanText(raw.description) || id).slice(0, 200)
  const prompt = cleanText(raw.prompt)
  if (prompt === '') throw new Error(`Task "${id}" needs a non-empty prompt.`)
  if (prompt.length > 20_000) throw new Error(`Task "${id}" prompt is longer than 20,000 characters.`)
  return {
    id,
    description,
    prompt,
    depends_on: taskStringList(raw.depends_on ?? raw.dependsOn),
    timeout_ms: readTaskTimeout(raw),
  }
}

function validateTaskGraph(rawTasks, maxTasks = TASK_MAX_COUNT) {
  if (!Array.isArray(rawTasks) || rawTasks.length === 0) throw new Error('At least one task is required.')
  if (rawTasks.length > maxTasks) throw new Error(`At most ${maxTasks} tasks can be planned for one delegation.`)
  const tasks = rawTasks.map(normalizeTaskSpec)
  const byId = new Map()
  for (const task of tasks) {
    if (byId.has(task.id)) throw new Error(`Duplicate task id "${task.id}".`)
    byId.set(task.id, task)
  }
  for (const task of tasks) {
    for (const dependency of task.depends_on) {
      if (dependency === task.id) throw new Error(`Task "${task.id}" cannot depend on itself.`)
      if (!byId.has(dependency)) throw new Error(`Task "${task.id}" depends on unknown task "${dependency}".`)
    }
  }
  const status = new Map()
  const visit = (id, path) => {
    const current = status.get(id)
    if (current === 'done') return
    if (current === 'visiting') throw new Error(`Task dependencies contain a cycle: ${[...path, id].join(' -> ')}.`)
    status.set(id, 'visiting')
    for (const dependency of byId.get(id).depends_on) visit(dependency, [...path, id])
    status.set(id, 'done')
  }
  for (const task of tasks) visit(task.id, [])
  return tasks
}

function taskConcurrency(ctx, parent, requested) {
  const preferred = requested ?? TASK_DEFAULT_CONCURRENCY
  let available = TASK_MAX_CONCURRENCY
  try {
    const capacity = ctx.subagents.capacityOf(parent)
    available = Math.max(1, (capacity.limit ?? TASK_MAX_CONCURRENCY) - (capacity.running ?? 0))
  } catch {
    // Use the configured cap when capacity observation is unavailable.
  }
  return Math.max(1, Math.min(TASK_MAX_CONCURRENCY, preferred, available))
}

function delegationMaxDepth(ctx) {
  const configured = ctx.subagents.resolveMaxDepth()
  return configured === undefined ? 1 : Math.min(configured, 1)
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortReason(signal))
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      reject(abortReason(signal))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function startActivationWithCapacity(ctx, spec) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await ctx.subagents.startActivation(spec)
    } catch (error) {
      const code = error?.code ?? error?.cause?.code
      if (code === 'ACTIVATION_LIMIT_REACHED' && attempt < 20 && !spec.signal.aborted) {
        await sleep(250, spec.signal)
        continue
      }
      throw error
    }
  }
}

function textFromContentBlocks(blocks) {
  if (!Array.isArray(blocks)) return ''
  return blocks
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim()
}

function parseJsonObject(text) {
  const raw = cleanText(text)
  if (raw === '') throw new Error('Expected a JSON object, but the response was empty.')
  const candidates = [raw]
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced?.[1] !== undefined) candidates.push(fenced[1].trim())
  const first = raw.indexOf('{')
  const last = raw.lastIndexOf('}')
  if (first >= 0 && last > first) candidates.push(raw.slice(first, last + 1))
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate)
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch {
      // Try the next candidate.
    }
  }
  throw new Error('Expected a JSON object in the model response.')
}

function boundedStringList(value, maxItems = 20, maxLength = 1_000) {
  if (!Array.isArray(value)) return []
  return value
    .filter(item => typeof item === 'string' && item.trim() !== '')
    .map(item => item.trim().slice(0, maxLength))
    .slice(0, maxItems)
}

function normalizedWorkerPayload(payload, fallbackText) {
  const object = payload !== null && typeof payload === 'object' && !Array.isArray(payload) ? payload : {}
  const summary = cleanText(object.summary) || cleanText(fallbackText).slice(0, 2_000) || '(worker returned no text)'
  return {
    summary: summary.slice(0, 4_000),
    findings: boundedStringList(object.findings),
    changedFiles: boundedStringList(object.changedFiles, 50, 500),
    tests: boundedStringList(object.tests),
    confidence: ['high', 'medium', 'low'].includes(object.confidence) ? object.confidence : 'low',
    blockers: boundedStringList(object.blockers),
  }
}

function taskResultObject(task, fields) {
  return {
    id: task.id,
    description: task.description,
    status: fields.status,
    summary: fields.summary,
    findings: fields.findings ?? [],
    changedFiles: fields.changedFiles ?? [],
    tests: fields.tests ?? [],
    confidence: fields.confidence ?? 'low',
    blockers: fields.blockers ?? [],
    structured: fields.structured === true,
    ...(fields.error === undefined ? {} : { error: fields.error }),
  }
}

function failedTaskResult(task, status, message) {
  const summary = message.slice(0, 4_000)
  return taskResultObject(task, {
    status,
    summary,
    blockers: [summary],
    confidence: 'low',
    structured: false,
    error: summary,
  })
}

function skippedTaskResult(task, failedDependency) {
  const message = `Skipped because prerequisite task "${failedDependency}" did not complete successfully.`
  return taskResultObject(task, {
    status: 'skipped',
    summary: message,
    blockers: [message],
    confidence: 'low',
    structured: false,
  })
}

function completedTaskResult(task, result) {
  const fallbackText = textFromContentBlocks(result.output)
  let payload = result.structured
  let structured = payload !== undefined
  if (!structured) {
    try {
      payload = parseJsonObject(fallbackText)
      structured = true
    } catch {
      payload = undefined
    }
  }
  return taskResultObject(task, {
    status: 'completed',
    ...normalizedWorkerPayload(payload, fallbackText),
    structured,
  })
}

function buildWorkerPrompt(task, dependencies) {
  const dependencyBlock = dependencies.length === 0
    ? ''
    : `## Results from prerequisite tasks\n${dependencies.map(result => `### ${result.id} (${result.description})\n${JSON.stringify({ summary: result.summary, findings: result.findings, changedFiles: result.changedFiles, tests: result.tests, confidence: result.confidence, blockers: result.blockers }, null, 2)}`).join('\n\n')}`
  return [
    'You are a fresh worker subagent for another agent in the current workspace. Complete this task using your available tools. You do not see the parent conversation.',
    `# Task: ${task.description} (id: ${task.id})`,
    task.prompt,
    dependencyBlock,
    '## Working rules\n- Work only on this task. Do not delegate further.\n- Respect existing project conventions and verify your work when possible.\n- Return a single JSON object matching the required output schema: summary, findings, changedFiles, tests, confidence, blockers. Use empty arrays when a field does not apply and do not wrap the JSON in prose.',
  ].filter(Boolean).join('\n\n')
}

async function runWorkerTask(ctx, parent, worker, task, dependencies, signal) {
  if (signal.aborted) throw abortReason(signal)
  const controller = new AbortController()
  let timedOut = false
  const onAbort = () => controller.abort(abortReason(signal))
  signal.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    const error = new Error(`Task "${task.id}" timed out after ${Math.round(task.timeout_ms / 1000)} seconds.`)
    error.name = 'TimeoutError'
    controller.abort(error)
  }, task.timeout_ms)
  let activation
  try {
    activation = await startActivationWithCapacity(ctx, {
      provider: 'spawn',
      label: task.description.slice(0, 160),
      prompt: [{ type: 'text', text: buildWorkerPrompt(task, dependencies) }],
      parent,
      agentOptions: {
        provider: worker.provider,
        model: worker.model,
        ...(worker.reasoningEffort === '' ? {} : { reasoningEffort: worker.reasoningEffort }),
      },
      outputSchema: WORKER_OUTPUT_SCHEMA,
      maxDepth: delegationMaxDepth(ctx),
      signal: controller.signal,
      delivery: 'caller',
    })
    let result
    try {
      result = await activation.result
    } catch (error) {
      if (signal.aborted) throw abortReason(signal)
      if (timedOut) return failedTaskResult(task, 'timed_out', `Task "${task.id}" timed out after ${Math.round(task.timeout_ms / 1000)} seconds.`)
      return failedTaskResult(task, 'failed', errorMessage(error))
    }
    if (signal.aborted) throw abortReason(signal)
    if (timedOut) return failedTaskResult(task, 'timed_out', `Task "${task.id}" timed out after ${Math.round(task.timeout_ms / 1000)} seconds.`)
    if (result.stopReason !== 'completed') {
      return failedTaskResult(task, 'failed', result.diagnostic || `Worker stopped with reason "${result.stopReason}".`)
    }
    return completedTaskResult(task, result)
  } catch (error) {
    if (signal.aborted) throw abortReason(signal)
    if (timedOut) return failedTaskResult(task, 'timed_out', `Task "${task.id}" timed out after ${Math.round(task.timeout_ms / 1000)} seconds.`)
    return failedTaskResult(task, 'failed', errorMessage(error))
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onAbort)
    if (activation !== undefined) {
      try {
        await activation.dispose()
      } catch {
        // Cleanup is best-effort after the result has settled.
      }
    }
  }
}

async function runTaskGraph(tasks, runTask, { signal, concurrency }) {
  if (signal.aborted) throw abortReason(signal)
  const results = new Map()
  const running = new Map()
  const graph = new AbortController()
  let fatal
  let rejectAbort
  const abortPromise = new Promise((_, reject) => { rejectAbort = reject })
  void abortPromise.catch(() => {})
  const onAbort = () => {
    const reason = abortReason(signal)
    graph.abort(reason)
    rejectAbort(reason)
  }
  if (signal.aborted) onAbort()
  else signal.addEventListener('abort', onAbort, { once: true })
  try {
    while (results.size < tasks.length) {
      if (graph.signal.aborted) throw abortReason(graph.signal)
      if (fatal !== undefined) throw fatal
      let launched = 0
      for (const task of tasks) {
        if (results.has(task.id) || running.has(task.id)) continue
        if (!task.depends_on.every(dependency => results.has(dependency))) continue
        const failedDependency = task.depends_on.find(dependency => results.get(dependency).status !== 'completed')
        if (failedDependency !== undefined) {
          results.set(task.id, skippedTaskResult(task, failedDependency))
          launched += 1
          continue
        }
        if (running.size >= concurrency) continue
        const dependencies = task.depends_on.map(dependency => results.get(dependency))
        const promise = Promise.resolve()
          .then(() => runTask(task, dependencies, graph.signal))
          .then(
            result => { results.set(task.id, result) },
            error => { if (fatal === undefined) fatal = error },
          )
          .finally(() => { running.delete(task.id) })
        running.set(task.id, promise)
        launched += 1
      }
      if (running.size === 0) {
        if (results.size === tasks.length) break
        if (launched === 0) throw new Error('No runnable tasks remain; check task dependencies for cycles.')
      }
      await Promise.race([...running.values(), abortPromise])
      if (fatal !== undefined) throw fatal
    }
    return results
  } catch (error) {
    graph.abort(error instanceof Error ? error : new Error(String(error)))
    await Promise.allSettled([...running.values()])
    throw error
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

function summarizeTaskResults(results) {
  const counts = { completed: 0, failed: 0, skipped: 0, timed_out: 0 }
  for (const result of results) counts[result.status] += 1
  return `Completed ${counts.completed}/${results.length} tasks`
    + (counts.failed ? `, failed ${counts.failed}` : '')
    + (counts.timed_out ? `, timed out ${counts.timed_out}` : '')
    + (counts.skipped ? `, skipped ${counts.skipped}` : '')
    + '.'
}

function boundedJsonText(value, limit = 24_000) {
  const text = JSON.stringify(value, null, 2)
  return text.length > limit ? `${text.slice(0, limit)}\n... [truncated]` : text
}

function renderBatchValue(value) {
  return [{ type: 'text', text: boundedJsonText(value) }]
}

function delegateTasksTool(ctx, config) {
  return {
    name: 'delegate_tasks',
    timeoutMs: MISSION_TOOL_TIMEOUT_MS,
    description:
      'Start a batch of fresh worker subagents on the configured execution model, wait for them, and return their structured results together. '
      + 'Tasks may list IDs in depends_on; the plugin respects the dependency graph, runs independent tasks concurrently, passes prerequisite results into dependent task prompts, and skips tasks whose prerequisite failed. '
      + 'Each worker has its own context and normal workspace tools, not this conversation or the vision/image role tools. '
      + 'Use this when you already know the small set of tasks to delegate; use delegate_task for one asynchronous worker or run_mission for automatic planning.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['tasks'],
      properties: {
        tasks: {
          type: 'array',
          description: 'One to six tasks. IDs must be unique; depends_on references other task IDs.',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['id', 'description', 'prompt'],
            properties: {
              id: { type: 'string', description: 'Short unique task id used by depends_on and in results.' },
              description: { type: 'string', description: 'Short label for the task.' },
              prompt: { type: 'string', description: 'Self-contained task brief with goal, context, relevant paths, constraints, and verification.' },
              depends_on: { type: 'array', items: { type: 'string' }, description: 'Task ids that must complete successfully before this task starts.' },
              timeout_ms: { type: 'integer', description: `Per-task timeout in ms; defaults to ${TASK_DEFAULT_TIMEOUT_MS}. Clamped to ${TASK_MIN_TIMEOUT_MS}-${TASK_MAX_TIMEOUT_MS}.` },
            },
          },
        },
        concurrency: { type: 'integer', description: 'Optional number of independent tasks to run at once (1-3, default 2).' },
      },
    },
    output: {
      schema: BATCH_OUTPUT_SCHEMA,
      render: (_args, value) => renderBatchValue(value),
    },
    async execute(raw, exec) {
      const args = requireArgumentObject(raw)
      const parent = exec.agent
      if (parent === undefined) throw new Error('delegate_tasks requires a calling agent.')
      const worker = normalizeConfig(config).roles.worker
      await verifyLlmRoute(ctx, worker, 'execution', exec.signal)
      const tasks = validateTaskGraph(args.tasks)
      const concurrency = taskConcurrency(
        ctx,
        parent,
        readIntegerArgument(args.concurrency, 'concurrency', TASK_DEFAULT_CONCURRENCY, 1, TASK_MAX_CONCURRENCY),
      )
      const resultsMap = await runTaskGraph(
        tasks,
        (task, dependencies, signal) => runWorkerTask(ctx, parent, worker, task, dependencies, signal),
        { signal: exec.signal, concurrency },
      )
      const results = tasks.map(task => resultsMap.get(task.id))
      return { summary: summarizeTaskResults(results), results }
    },
  }
}

function missionPlannerSystem(maxTasks) {
  return `You are the planning stage of the "多模型分工" (Multi-model roles) feature in DeepSeek Harness.
Break the user's goal into the smallest useful set of tasks for fresh worker subagents. Each worker has normal workspace tools (read/write files, search, run commands and tests) but does not see the user conversation.
Return ONLY one JSON object with this exact shape:
{"summary":"short plan summary","tasks":[{"id":"short-unique-id","description":"short label","prompt":"self-contained task brief","depends_on":["optional task id"],"timeout_ms":180000}]}
Rules:
- Plan 1 to ${maxTasks} tasks. Keep the plan small and concrete.
- Set depends_on only for real data dependencies: a task that needs another task's findings must list that task id.
- Independent read-only investigations should not depend on each other.
- Avoid two parallel tasks editing the same files. Prefer one writer task when correctness requires serial changes.
- Every task prompt must include goal, context, relevant paths or discovery instructions, constraints, and what to verify before reporting back.
- Use timeout_ms only when helpful; it is optional. Workers respond with the structured output schema automatically.
- Do not include markdown fences or any text outside the JSON object.`
}

async function createMissionPlan(ctx, route, reasoningEffort, goal, maxTasks, signal) {
  const system = missionPlannerSystem(maxTasks)
  const baseRequest = `Goal:\n${goal}\n\nCreate the task plan now. Return only the JSON object.`
  let prompt = baseRequest
  let lastError
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const text = await collectStreamText(ctx, {
      provider: route.provider,
      model: route.model,
      ...(reasoningEffort === undefined || reasoningEffort === '' ? {} : { reasoningEffort }),
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
      signal,
    }, signal)
    try {
      const payload = parseJsonObject(text)
      return validateTaskGraph(payload.tasks, maxTasks)
    } catch (error) {
      lastError = error
      prompt = `${baseRequest}\n\nYour previous response was invalid: ${errorMessage(error)}. Return a corrected JSON object only.`
    }
  }
  throw new Error(`Planner did not return a valid task plan: ${errorMessage(lastError)}`)
}

function selectedPrimaryReasoningEffort(agent) {
  const selection = currentModelSelection(agent)
  if (!isVirtualModelSelection(selection)) return undefined
  return typeof selection.reasoningEffort === 'string' && selection.reasoningEffort !== ''
    ? selection.reasoningEffort
    : undefined
}

function fallbackMissionAnswer(goal, results) {
  const lines = [`Task plan for "${goal.slice(0, 200)}" finished with these results:`]
  for (const result of results) {
    lines.push(`- ${result.id} (${result.status}): ${result.summary}`)
    if (result.blockers.length > 0) lines.push(`  Blockers: ${result.blockers.join('; ')}`)
  }
  return lines.join('\n').slice(0, 12_000)
}

async function synthesizeMission(ctx, route, reasoningEffort, goal, results, signal) {
  const system = 'You are the final synthesis stage of the "多模型分工" (Multi-model roles) feature in DeepSeek Harness. '
    + 'Use only the task results provided. Do not invent files, tests, or findings. '
    + 'Answer the original goal clearly in the user’s language, keeping the response concise. '
    + 'Mention changed files, tests, confidence, blockers, and failed or skipped tasks when they matter.'
  const resultsJson = boundedJsonText(results, 30_000)
  const goalText = goal.slice(0, MISSION_MAX_GOAL_LENGTH)
  return collectStreamText(ctx, {
    provider: route.provider,
    model: route.model,
    ...(reasoningEffort === undefined || reasoningEffort === '' ? {} : { reasoningEffort }),
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text: `Original goal:\n${goalText}\n\nTask results:\n${resultsJson}\n\nSynthesize the final answer now.` }] }],
    signal,
  }, signal)
}

function runMissionTool(ctx, config) {
  return {
    name: 'run_mission',
    timeoutMs: MISSION_TOOL_TIMEOUT_MS,
    description:
      'Automatically decompose a goal with the configured primary model, run the resulting task DAG with the configured execution model and thinking effort, and synthesize the results with the primary model. '
      + 'Workers have normal workspace tools but not the vision or image role tools; use analyze_image or generate_image directly for those. '
      + 'This waits for planning, all workers, and synthesis before returning the final answer plus per-task results. Prefer delegate_tasks when you want to make the plan yourself.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['goal'],
      properties: {
        goal: { type: 'string', description: 'The user goal to plan, delegate, and summarize.' },
        max_tasks: { type: 'integer', description: 'Maximum number of tasks the planner may create (1-6, default 4).' },
        concurrency: { type: 'integer', description: 'Optional number of independent tasks to run at once (1-3, default 2).' },
      },
    },
    output: {
      schema: MISSION_OUTPUT_SCHEMA,
      render: (_args, value) => {
        const tail = boundedJsonText(value.results, 24_000)
        return [{
          type: 'text',
          text: `${String(value.answer ?? '')}\n\n---\nTask results:\n${tail}`.slice(0, 36_000),
        }]
      },
    },
    async execute(raw, exec) {
      const args = requireArgumentObject(raw)
      const parent = exec.agent
      if (parent === undefined) throw new Error('run_mission requires a calling agent.')
      const goal = cleanText(args.goal)
      if (goal === '') throw new Error('run_mission requires a non-empty goal.')
      if (goal.length > MISSION_MAX_GOAL_LENGTH) throw new Error(`run_mission goal is limited to ${MISSION_MAX_GOAL_LENGTH} characters.`)
      const normalized = normalizeConfig(config)
      const primary = normalized.roles.primary
      const worker = normalized.roles.worker
      await verifyLlmRoute(ctx, primary, 'primary', exec.signal)
      await verifyLlmRoute(ctx, worker, 'execution', exec.signal)
      const maxTasks = readIntegerArgument(args.max_tasks, 'max_tasks', MISSION_DEFAULT_MAX_TASKS, 1, TASK_MAX_COUNT)
      const concurrency = taskConcurrency(
        ctx,
        parent,
        readIntegerArgument(args.concurrency, 'concurrency', TASK_DEFAULT_CONCURRENCY, 1, TASK_MAX_CONCURRENCY),
      )
      const primaryEffort = selectedPrimaryReasoningEffort(parent)
      const tasks = await createMissionPlan(ctx, primary, primaryEffort, goal, maxTasks, exec.signal)
      const resultsMap = await runTaskGraph(
        tasks,
        (task, dependencies, signal) => runWorkerTask(ctx, parent, worker, task, dependencies, signal),
        { signal: exec.signal, concurrency },
      )
      const results = tasks.map(task => resultsMap.get(task.id))
      const status = results.every(result => result.status === 'completed' && result.blockers.length === 0 && result.confidence !== 'low')
        ? 'completed'
        : results.some(result => result.status === 'completed') ? 'partial' : 'failed'
      let answer
      try {
        answer = await synthesizeMission(ctx, primary, primaryEffort, goal, results, exec.signal)
      } catch (error) {
        if (exec.signal.aborted) throw abortReason(exec.signal)
        answer = `${fallbackMissionAnswer(goal, results)}\n\nFinal synthesis failed: ${errorMessage(error)}`
      }
      if (!answer.trim()) answer = fallbackMissionAnswer(goal, results)
      return { status, answer: answer.slice(0, 16_000), results }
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
    definitions.push(delegateTasksTool(ctx, config))
    definitions.push(runMissionTool(ctx, config))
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

export const __testing = {
  runWorkerTask,
  runTaskGraph,
  validateTaskGraph,
  createMissionPlan,
  collectStreamText,
}
