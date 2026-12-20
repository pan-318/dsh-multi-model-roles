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
const MAX_BODY_BYTES = 1024 * 1024
const MAX_ANALYZE_IMAGE_BYTES = 64 * 1024 * 1024
const MAX_GENERATED_IMAGE_BYTES = 64 * 1024 * 1024
const MAX_GENERATED_IMAGE_RESPONSE_BYTES = 128 * 1024 * 1024
const IMAGE_API_TYPE = 'openai-images'
export const CUSTOM_IMAGE_API_TYPE = 'custom-images'
export const COMFYUI_IMAGE_API_TYPE = 'comfyui'
const IMAGE_API_TYPES = [IMAGE_API_TYPE, CUSTOM_IMAGE_API_TYPE, COMFYUI_IMAGE_API_TYPE]
const IMAGE_REQUEST_FORMATS = ['json', 'multipart']
const AUTH_HEADER_PATTERN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/
const RESERVED_AUTH_HEADERS = new Set([
  'host', 'content-length', 'content-type', 'accept', 'connection', 'transfer-encoding',
  'upgrade', 'origin', 'referer', 'cookie', 'set-cookie', 'te', 'trailer', 'proxy-authorization',
])
const IMAGE_TIMEOUT_MS = 120_000
const IMAGE_POLL_MIN_INTERVAL_MS = 250
const IMAGE_POLL_MAX_INTERVAL_MS = 300_000
const IMAGE_POLL_DEFAULT_INTERVAL_MS = 2_000
const IMAGE_POLL_MIN_TIMEOUT_MS = 1_000
const IMAGE_POLL_MAX_TIMEOUT_MS = 3_600_000
const IMAGE_POLL_DEFAULT_TIMEOUT_MS = 300_000
const IMAGE_WORKFLOW_MAX_CHARS = 262_144
const WORKFLOW_FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype'])
const ANALYSIS_CACHE_LIMIT = 24
const ROLE_NAMES = ['primary', 'worker', 'vision']
const EFFORT_ROLES = new Set(['worker', 'vision'])
const TASK_DEFAULT_TIMEOUT_MS = 180_000
const TASK_MIN_TIMEOUT_MS = 10_000
const TASK_MAX_TIMEOUT_MS = 1_800_000
const TASK_MAX_COUNT = 6
const TASK_DEFAULT_CONCURRENCY = 2
const TASK_MAX_CONCURRENCY = 6
const MISSION_DEFAULT_MAX_TASKS = 4
const MISSION_MAX_GOAL_LENGTH = 8_000
const MISSION_TOOL_TIMEOUT_MS = 3_600_000
const PROBE_SUCCESS_TTL_MS = 30 * 60_000
const PROBE_FAILURE_TTL_MS = 2 * 60_000
const PROBE_TOOL_NAME = 'model_roles_tool_probe'
export const VIRTUAL_PROVIDER = 'model-roles'
export const VIRTUAL_MODEL = 'multi'
const VIRTUAL_PROVIDER_NAME = '分工模式'
const VIRTUAL_MODEL_NAME = '多模型分工'
export const EXECUTION_MODES = ['auto', 'single', 'batch', 'mission']
const EXECUTION_MODE_LABELS = { auto: '自动', single: '单任务', batch: '批量委派', mission: '任务模式' }
const DELEGATION_TOOL_NAMES = ['delegate_task', 'delegate_tasks', 'run_mission']
const EXECUTION_MODE_TOOL = {
  auto: undefined,
  single: 'delegate_task',
  batch: 'delegate_tasks',
  mission: 'run_mission',
}
const EXECUTION_MODE_DOMAIN_SPEC = {
  name: 'dsh_multi_model_roles',
  version: 1,
  layout: 'per-record',
  tables: {
    session_modes: {
      valueSchema: {
        parse(value) {
          if (value === null || typeof value !== 'object' || Array.isArray(value)) {
            throw new Error('An execution mode record must be an object.')
          }
          return { mode: normalizeExecutionMode(value.mode) }
        },
      },
    },
  },
}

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
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || seen.has(id) || !label || !baseURL) continue
    if (type !== COMFYUI_IMAGE_API_TYPE && !model) continue
    seen.add(id)
    const provider = { id, label, type, baseURL, model: type === COMFYUI_IMAGE_API_TYPE ? '' : model }
    if (type === CUSTOM_IMAGE_API_TYPE || type === COMFYUI_IMAGE_API_TYPE) {
      provider.authHeader = cleanText(candidate.authHeader) || 'Authorization'
      provider.authPrefix = typeof candidate.authPrefix === 'string' ? candidate.authPrefix.trim() : 'Bearer'
    }
    if (type === COMFYUI_IMAGE_API_TYPE) {
      provider.workflow = typeof candidate.workflow === 'string' ? candidate.workflow : ''
      provider.promptPath = cleanText(candidate.promptPath)
      provider.negativePromptPath = cleanText(candidate.negativePromptPath)
      provider.outputNodeId = cleanText(candidate.outputNodeId)
      provider.imagePath = cleanText(candidate.imagePath)
      provider.maskPath = cleanText(candidate.maskPath)
      provider.pollIntervalMs = normalizeInteger(
        candidate.pollIntervalMs,
        IMAGE_POLL_DEFAULT_INTERVAL_MS,
        IMAGE_POLL_MIN_INTERVAL_MS,
        IMAGE_POLL_MAX_INTERVAL_MS,
      )
      provider.pollTimeoutMs = normalizeInteger(
        candidate.pollTimeoutMs,
        IMAGE_POLL_DEFAULT_TIMEOUT_MS,
        IMAGE_POLL_MIN_TIMEOUT_MS,
        IMAGE_POLL_MAX_TIMEOUT_MS,
      )
    } else {
      provider.requestFormat = IMAGE_REQUEST_FORMATS.includes(cleanText(candidate.requestFormat))
        ? cleanText(candidate.requestFormat)
        : 'json'
      provider.supportsReferenceImage = candidate.supportsReferenceImage === true
      provider.async = candidate.async === true
      provider.pollUrl = cleanText(candidate.pollUrl)
      provider.pollIntervalMs = normalizeInteger(
        candidate.pollIntervalMs,
        IMAGE_POLL_DEFAULT_INTERVAL_MS,
        IMAGE_POLL_MIN_INTERVAL_MS,
        IMAGE_POLL_MAX_INTERVAL_MS,
      )
      provider.pollTimeoutMs = normalizeInteger(
        candidate.pollTimeoutMs,
        IMAGE_POLL_DEFAULT_TIMEOUT_MS,
        IMAGE_POLL_MIN_TIMEOUT_MS,
        IMAGE_POLL_MAX_TIMEOUT_MS,
      )
    }
    providers.push(provider)
  }
  return {
    roles: normalizeRoles(source.roles),
    imageProviders: providers,
    limits: normalizeLimits(source.limits),
  }
}

function normalizeInteger(value, fallback, minimum, maximum) {
  if (value === undefined || value === null || value === '') return fallback
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(maximum, Math.max(minimum, Math.trunc(number)))
}

/**
 * Normalize the user-facing task orchestration limits. The returned object is
 * detached and always within the ranges the tools can safely enforce.
 */
export function normalizeLimits(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const concurrencyInput = source.concurrency ?? source.max_concurrency ?? source.maxConcurrency
  const timeoutInput = source.taskTimeoutMs ?? source.task_timeout_ms ?? source.taskTimeout
  return {
    concurrency: normalizeInteger(concurrencyInput, TASK_DEFAULT_CONCURRENCY, 1, TASK_MAX_CONCURRENCY),
    taskTimeoutMs: normalizeInteger(timeoutInput, TASK_DEFAULT_TIMEOUT_MS, TASK_MIN_TIMEOUT_MS, TASK_MAX_TIMEOUT_MS),
  }
}

function codedError(message, code) {
  const error = new Error(message)
  error.code = code
  return error
}

function readLimitInteger(value, name, minimum, maximum) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < minimum || number > maximum) {
    throw httpError(400, `${name} must be an integer between ${minimum} and ${maximum}.`, 'invalid_limits')
  }
  return number
}

function parseLimitsInput(raw, current) {
  if (raw === undefined) return current
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw httpError(400, 'limits must be an object.', 'invalid_limits')
  }
  const source = raw
  return {
    concurrency: source.concurrency === undefined
      ? current.concurrency
      : readLimitInteger(source.concurrency, 'limits.concurrency', 1, TASK_MAX_CONCURRENCY),
    taskTimeoutMs: source.taskTimeoutMs === undefined && source.task_timeout_ms === undefined
      ? current.taskTimeoutMs
      : readLimitInteger(
        source.taskTimeoutMs ?? source.task_timeout_ms,
        'limits.taskTimeoutMs',
        TASK_MIN_TIMEOUT_MS,
        TASK_MAX_TIMEOUT_MS,
      ),
  }
}

function emptyUsageBucket() {
  return {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
  }
}

/** Create a detached per-role token/accounting tracker. */
export function createUsageStats() {
  return {
    primary: emptyUsageBucket(),
    worker: emptyUsageBucket(),
    vision: emptyUsageBucket(),
    image: emptyUsageBucket(),
    models: {},
  }
}

/**
 * Add one model call or provider-reported usage block to one role bucket.
 * `calls` defaults to one even when the provider reports no token usage.
 */
export function addUsage(stats, role, usage, meta = {}) {
  if (stats === undefined || stats === null) return
  const bucket = stats[role]
  if (bucket === undefined) return
  const calls = meta.calls ?? 1
  bucket.calls += calls
  if (usage !== undefined && usage !== null && typeof usage === 'object') {
    const input = Number(usage.inputTokens)
    const output = Number(usage.outputTokens)
    bucket.inputTokens += Number.isFinite(input) ? input : 0
    bucket.outputTokens += Number.isFinite(output) ? output : 0
    bucket.cacheReadTokens += Number(usage.cacheReadTokens) || 0
    bucket.cacheWriteTokens += Number(usage.cacheWriteTokens) || 0
    bucket.reasoningTokens += Number(usage.reasoningTokens) || 0
    bucket.totalTokens += Number(usage.totalTokens) || ((Number.isFinite(input) ? input : 0) + (Number.isFinite(output) ? output : 0))
  }
  if (typeof meta.provider === 'string' || typeof meta.model === 'string') {
    const key = `${role}\u0000${meta.provider ?? ''}\u0000${meta.model ?? ''}`
    const entry = stats.models[key] ?? (stats.models[key] = {
      role,
      provider: meta.provider ?? '',
      model: meta.model ?? '',
      calls: 0,
    })
    entry.calls += calls
  }
}

/** Fold one tracker into another, including per-model call counts. */
export function mergeUsage(target, source) {
  if (target === undefined || target === null || source === undefined || source === null) return target
  for (const role of ['primary', 'worker', 'vision', 'image']) {
    const from = source[role]
    const to = target[role]
    if (from === undefined || to === undefined) continue
    to.calls += from.calls
    to.inputTokens += from.inputTokens
    to.outputTokens += from.outputTokens
    to.cacheReadTokens += from.cacheReadTokens
    to.cacheWriteTokens += from.cacheWriteTokens
    to.reasoningTokens += from.reasoningTokens
    to.totalTokens += from.totalTokens
  }
  for (const [key, entry] of Object.entries(source.models ?? {})) {
    const existing = target.models[key] ?? (target.models[key] = {
      role: entry.role,
      provider: entry.provider,
      model: entry.model,
      calls: 0,
    })
    existing.calls += entry.calls
  }
  return target
}

function taskUsageSnapshot(stats) {
  const bucket = stats?.worker
  if (bucket === undefined) return undefined
  return {
    calls: bucket.calls,
    inputTokens: bucket.inputTokens,
    outputTokens: bucket.outputTokens,
    totalTokens: bucket.totalTokens,
  }
}

/**
 * Snapshot one tracker for tool output. Image generation calls are counted,
 * but their vendors do not report token usage.
 */
export function snapshotUsage(stats) {
  const roles = {}
  const total = {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
  }
  for (const role of ['primary', 'worker', 'vision', 'image']) {
    const bucket = stats?.[role] ?? emptyUsageBucket()
    roles[role] = {
      calls: bucket.calls,
      inputTokens: bucket.inputTokens,
      outputTokens: bucket.outputTokens,
      cacheReadTokens: bucket.cacheReadTokens,
      cacheWriteTokens: bucket.cacheWriteTokens,
      reasoningTokens: bucket.reasoningTokens,
      totalTokens: bucket.totalTokens,
      ...(role === 'image' ? { note: 'Image-generation APIs do not report token usage.' } : {}),
    }
    total.calls += bucket.calls
    total.inputTokens += bucket.inputTokens
    total.outputTokens += bucket.outputTokens
    total.cacheReadTokens += bucket.cacheReadTokens
    total.cacheWriteTokens += bucket.cacheWriteTokens
    total.reasoningTokens += bucket.reasoningTokens
    total.totalTokens += bucket.totalTokens
  }
  return {
    totalSteps: total.calls,
    roles,
    callsByModel: Object.values(stats?.models ?? {})
      .map(entry => ({ ...entry }))
      .sort((left, right) => right.calls - left.calls || left.role.localeCompare(right.role)),
    total,
    note: 'Token counts use provider-reported usage when available; image-generation APIs do not report token usage.',
  }
}

/**
 * Sum the provider usage of a worker Session's durable assistant messages.
 * Each assistant message is one model step, whether or not usage was reported.
 */
function recordSessionUsage(stats, session) {
  if (stats === undefined || session === undefined || session === null) return
  let events = []
  try {
    if (typeof session.snapshotEvents === 'function') events = session.snapshotEvents()
    else if (typeof session.ownEvents === 'function') events = session.ownEvents()
  } catch {
    events = []
  }
  if (!Array.isArray(events)) return
  for (const event of events) {
    if (event?.type !== 'assistant/message') continue
    const message = event.data?.message
    addUsage(stats, 'worker', event.data?.usage, {
      provider: message?.source?.provider ?? '',
      model: message?.source?.model ?? '',
      calls: 1,
    })
  }
}

const FATAL_FAILURE_CODES = new Set([
  'INVALID_ARGUMENT', 'SCHEMA_INVALID', 'UNSUPPORTED', 'TOOL_CALLING_UNSUPPORTED',
  'TOOL_CALLING_PROBE_FAILED',
  'UNKNOWN_MODEL', 'PRIMARY_MODEL_NOT_CONFIGURED', 'MODEL_NOT_CONFIGURED',
  'INVALID_API_KEY', 'UNAUTHORIZED', 'FORBIDDEN', 'NOT_FOUND',
])
const RETRYABLE_FAILURE_CODES = new Set([
  'RATE_LIMITED', 'TOO_MANY_REQUESTS', 'TIMEOUT', 'NETWORK_ERROR', 'OVERLOADED',
  'ACTIVATION_LIMIT_REACHED', 'PROVIDER_UNAVAILABLE',
])

function classifyFailure(message, { timedOut = false, code } = {}) {
  if (timedOut) return { failureKind: 'retryable', retryable: true }
  if (typeof code === 'string') {
    if (FATAL_FAILURE_CODES.has(code)) return { failureKind: 'fatal', retryable: false }
    if (RETRYABLE_FAILURE_CODES.has(code)) return { failureKind: 'retryable', retryable: true }
  }
  const text = String(message ?? '')
  if (/invalid argument|schema|unsupported|not support|does not support|unknown model|invalid api key|unauthorized|forbidden|permission denied|\b(401|403|404)\b/i.test(text)) {
    return { failureKind: 'fatal', retryable: false }
  }
  if (/429|rate.?limit|too many requests|timeout|timed out|timedout|econnreset|econnrefused|etimedout|enotfound|network|connection|socket|overload|temporarily|\b(500|502|503|504)\b|try again/i.test(text)) {
    return { failureKind: 'retryable', retryable: true }
  }
  return { failureKind: 'fatal', retryable: false }
}

function declaredToolCalling(info) {
  const candidates = [
    info?.capabilities?.tools,
    info?.capabilities?.toolCalling,
    info?.capabilities?.tool_calling,
    info?.toolCalling,
    info?.tool_calling,
    info?.tools,
    info?.supportsTools,
    info?.supportsToolCalling,
    info?.functionCalling,
  ]
  for (const value of candidates) {
    if (typeof value === 'boolean') return value
    if (value !== undefined && value !== null && typeof value === 'object') {
      const nested = value.supported ?? value.supportedTools ?? value.toolCalling
      if (typeof nested === 'boolean') return nested
    }
  }
  return undefined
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

function readBooleanInput(value, fallback) {
  if (value === undefined || value === null) return fallback
  if (typeof value === 'boolean') return value
  if (value === 'true') return true
  if (value === 'false') return false
  return fallback
}

function jsonPathSegments(raw) {
  const text = cleanText(raw)
  if (text === '') throw codedError('The workflow path must not be empty.', 'invalid_workflow_path')
  if (/[[\]]/.test(text.replace(/\[\d+\]/g, ''))) {
    throw codedError(`The workflow path "${text}" contains an unsupported bracket segment.`, 'invalid_workflow_path')
  }
  const segments = text.replace(/\[(\d+)\]/g, '.$1').split('.')
  if (segments.length === 0 || segments.some(segment => segment === '')) {
    throw codedError(`The workflow path "${text}" is not a valid dot or bracket path.`, 'invalid_workflow_path')
  }
  for (const segment of segments) {
    if (WORKFLOW_FORBIDDEN_SEGMENTS.has(segment)) {
      throw codedError(`The workflow path "${text}" contains a reserved segment.`, 'invalid_workflow_path')
    }
  }
  return segments
}

function findWorkflowPath(root, segments) {
  let node = root
  for (const segment of segments) {
    if (node === null || typeof node !== 'object' || !Object.prototype.hasOwnProperty.call(node, segment)) {
      return { found: false }
    }
    node = node[segment]
  }
  return { found: true, value: node }
}

function setWorkflowPath(root, segments, value) {
  let node = root
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index]
    if (node === null || typeof node !== 'object' || !Object.prototype.hasOwnProperty.call(node, segment)) {
      throw codedError('The workflow path does not exist.', 'workflow_path_not_found')
    }
    node = node[segment]
  }
  const last = segments[segments.length - 1]
  if (node === null || typeof node !== 'object' || !Object.prototype.hasOwnProperty.call(node, last)) {
    throw codedError('The workflow path does not exist.', 'workflow_path_not_found')
  }
  node[last] = value
}

function parseWorkflowJson(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw codedError('Workflow JSON is required for a ComfyUI image API.', 'missing_workflow')
  }
  if (raw.length > IMAGE_WORKFLOW_MAX_CHARS) {
    throw codedError(`Workflow JSON must be at most ${IMAGE_WORKFLOW_MAX_CHARS} characters.`, 'workflow_too_large')
  }
  let workflow
  try {
    workflow = JSON.parse(raw)
  } catch (error) {
    throw codedError(`Workflow JSON is not valid JSON: ${errorMessage(error)}`, 'invalid_workflow')
  }
  if (workflow === null || typeof workflow !== 'object' || Array.isArray(workflow)) {
    throw codedError('Workflow JSON must be a JSON object keyed by node id.', 'invalid_workflow')
  }
  return workflow
}

function parsePollIntervalMs(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback
  const number = Number(value)
  if (!Number.isFinite(number) || number < IMAGE_POLL_MIN_INTERVAL_MS || number > IMAGE_POLL_MAX_INTERVAL_MS) {
    throw codedError(
      `Poll interval must be between ${IMAGE_POLL_MIN_INTERVAL_MS / 1000} and ${IMAGE_POLL_MAX_INTERVAL_MS / 1000} seconds.`,
      'invalid_poll_interval',
    )
  }
  return Math.round(number)
}

function parsePollTimeoutMs(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback
  const number = Number(value)
  if (!Number.isFinite(number) || number < IMAGE_POLL_MIN_TIMEOUT_MS || number > IMAGE_POLL_MAX_TIMEOUT_MS) {
    throw codedError(
      `Maximum wait must be between ${IMAGE_POLL_MIN_TIMEOUT_MS / 1000} and ${IMAGE_POLL_MAX_TIMEOUT_MS / 1000} seconds.`,
      'invalid_poll_timeout',
    )
  }
  return Math.round(number)
}

function validatePollUrlTemplate(raw) {
  const text = cleanText(raw)
  if (text === '') throw codedError('A poll URL template is required.', 'missing_poll_url')
  if (!text.includes('{taskId}')) {
    throw codedError('The poll URL template must contain the {taskId} placeholder.', 'invalid_poll_url')
  }
  let url
  try {
    url = new URL(text.replaceAll('{taskId}', '0'))
  } catch {
    throw codedError('The poll URL template must be a valid http(s) URL.', 'invalid_poll_url')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw codedError('The poll URL template must use http or https.', 'invalid_poll_url')
  }
  if (url.username !== '' || url.password !== '') {
    throw codedError('The poll URL template must not contain credentials. Enter the API key separately.', 'invalid_poll_url')
  }
  return text
}

function workflowPathForSave(workflow, raw, label, invalidCode, missingCode) {
  const text = cleanText(raw)
  if (text === '') return ''
  let segments
  try {
    segments = jsonPathSegments(text)
  } catch (error) {
    throw httpError(400, `${label} is invalid: ${errorMessage(error)}`, invalidCode)
  }
  if (!findWorkflowPath(workflow, segments).found) {
    throw httpError(400, `${label} "${text}" does not exist in the workflow.`, missingCode)
  }
  return text
}

function imageInputError(error, fallbackCode) {
  return httpError(400, errorMessage(error), typeof error?.code === 'string' ? error.code : fallbackCode)
}

function parseImageProviderInput(raw, existing) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const pick = key => (source[key] === undefined ? existing?.[key] : source[key])
  const label = cleanText(source.label)
  const baseURLInput = cleanText(source.baseURL)
  const type = cleanText(source.type) || existing?.type || IMAGE_API_TYPE
  if (!IMAGE_API_TYPES.includes(type)) throw httpError(400, `Unsupported image API type: ${type}.`, 'unsupported_image_type')
  const model = type === COMFYUI_IMAGE_API_TYPE ? '' : cleanText(source.model)
  if (!label) throw httpError(400, 'Display name is required.', 'missing_label')
  if (!model && type !== COMFYUI_IMAGE_API_TYPE) throw httpError(400, 'Model name is required.', 'missing_model')
  if (!baseURLInput) throw httpError(400, 'Base URL is required.', 'missing_base_url')
  if (label.length > 80) throw httpError(400, 'Display name must be at most 80 characters.', 'label_too_long')
  if (model.length > 200) throw httpError(400, 'Model name must be at most 200 characters.', 'model_too_long')
  const baseURL = validateBaseURL(baseURLInput)
  const apiKey = typeof source.apiKey === 'string' ? source.apiKey.trim() : ''
  if (/[\r\n]/.test(apiKey)) throw httpError(400, 'API key must not contain line breaks.', 'invalid_api_key')
  const provider = { id: existing?.id ?? '', label, type, baseURL, model }
  if (type === CUSTOM_IMAGE_API_TYPE || type === COMFYUI_IMAGE_API_TYPE) {
    const rawAuthHeader = pick('authHeader')
    const rawAuthPrefix = pick('authPrefix')
    const authHeader = cleanText(rawAuthHeader) || 'Authorization'
    const authPrefix = typeof rawAuthPrefix === 'string' ? rawAuthPrefix.trim() : 'Bearer'
    if (authHeader.length > 100 || !AUTH_HEADER_PATTERN.test(authHeader) || RESERVED_AUTH_HEADERS.has(authHeader.toLowerCase())) {
      throw httpError(400, 'The authentication header name is not valid for this image API.', 'invalid_auth_header')
    }
    if (authPrefix.length > 40 || /[\r\n]/.test(authPrefix)) {
      throw httpError(400, 'The authentication prefix must be at most 40 characters and contain no line breaks.', 'invalid_auth_prefix')
    }
    provider.authHeader = authHeader
    provider.authPrefix = authPrefix
  }
  if (type === COMFYUI_IMAGE_API_TYPE) {
    let workflow
    try {
      workflow = parseWorkflowJson(pick('workflow'))
    } catch (error) {
      throw imageInputError(error, 'invalid_workflow')
    }
    const promptPathRaw = pick('promptPath')
    if (cleanText(promptPathRaw) === '') {
      throw httpError(400, 'Prompt injection path is required for a ComfyUI image API.', 'missing_prompt_path')
    }
    provider.workflow = typeof pick('workflow') === 'string' ? pick('workflow') : JSON.stringify(workflow)
    provider.promptPath = workflowPathForSave(workflow, promptPathRaw, 'Prompt injection path', 'invalid_prompt_path', 'prompt_path_not_found')
    provider.negativePromptPath = workflowPathForSave(
      workflow, pick('negativePromptPath'), 'Negative prompt path', 'invalid_workflow_path', 'workflow_path_not_found',
    )
    provider.imagePath = workflowPathForSave(
      workflow, pick('imagePath'), 'Reference image workflow path', 'invalid_workflow_path', 'workflow_path_not_found',
    )
    provider.maskPath = workflowPathForSave(
      workflow, pick('maskPath'), 'Mask workflow path', 'invalid_workflow_path', 'workflow_path_not_found',
    )
    const outputNodeId = cleanText(pick('outputNodeId'))
    if (outputNodeId !== '' && !Object.prototype.hasOwnProperty.call(workflow, outputNodeId)) {
      throw httpError(400, `Output node "${outputNodeId}" does not exist in the workflow.`, 'output_node_not_found')
    }
    provider.outputNodeId = outputNodeId
    try {
      provider.pollIntervalMs = parsePollIntervalMs(pick('pollIntervalMs'), IMAGE_POLL_DEFAULT_INTERVAL_MS)
      provider.pollTimeoutMs = parsePollTimeoutMs(pick('pollTimeoutMs'), IMAGE_POLL_DEFAULT_TIMEOUT_MS)
    } catch (error) {
      throw imageInputError(error, 'invalid_poll_interval')
    }
  } else {
    const requestFormat = cleanText(pick('requestFormat')) || 'json'
    if (!IMAGE_REQUEST_FORMATS.includes(requestFormat)) {
      throw httpError(400, `Unsupported request format: ${requestFormat}.`, 'unsupported_request_format')
    }
    provider.requestFormat = requestFormat
    provider.supportsReferenceImage = readBooleanInput(pick('supportsReferenceImage'), false)
    provider.async = readBooleanInput(pick('async'), false)
    provider.pollUrl = cleanText(pick('pollUrl'))
    if (provider.async && provider.pollUrl === '') {
      throw httpError(400, 'A poll URL template is required when async polling is enabled.', 'missing_poll_url')
    }
    if (provider.pollUrl !== '') {
      try {
        validatePollUrlTemplate(provider.pollUrl)
      } catch (error) {
        throw imageInputError(error, 'invalid_poll_url')
      }
    }
    try {
      provider.pollIntervalMs = parsePollIntervalMs(pick('pollIntervalMs'), IMAGE_POLL_DEFAULT_INTERVAL_MS)
      provider.pollTimeoutMs = parsePollTimeoutMs(pick('pollTimeoutMs'), IMAGE_POLL_DEFAULT_TIMEOUT_MS)
    } catch (error) {
      throw imageInputError(error, 'invalid_poll_interval')
    }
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
        let toolCalling
        try {
          const info = await ctx.llm.resolveModelInfo(group.id, model.id)
          supportsImage = Array.isArray(info.inputModalities) && info.inputModalities.includes('image')
          toolCalling = declaredToolCalling(info)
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
        return {
          id: model.id,
          name: model.name,
          supportsImage,
          ...(reasoning === undefined ? {} : { reasoning }),
          ...(toolCalling === undefined ? {} : { toolCalling }),
        }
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
    if (roleName === 'worker' && found.toolCalling === false) {
      throw httpError(
        400,
        `The selected execution model "${modelRouteLabel(route)}" declares that it does not support tool calling. Choose another execution model.`,
        'unsupported_tool_calling',
      )
    }
  }
  const image = roles.image
  if (!image.providerId && !image.model) return roles
  if (!image.providerId) {
    throw httpError(400, 'Select an image API model, or clear the image role.', 'image_role_incomplete')
  }
  const provider = providers.find(candidate => candidate.id === image.providerId)
  if (provider === undefined) throw httpError(400, 'The selected image API no longer exists.', 'image_provider_missing')
  if (provider.model !== image.model) throw httpError(400, 'The selected image model is stale. Choose it again.', 'image_model_stale')
  return roles
}

async function buildState(ctx, config, runtime) {
  const normalized = normalizeConfig(config)
  const imageProviders = await Promise.all(normalized.imageProviders.map(async provider => ({
    ...provider,
    apiKeyConfigured: await storedApiKey(ctx.credentials, provider.id).then(value => value !== undefined),
  })))
  const catalog = await readCatalog(ctx)
  return {
    roles: normalized.roles,
    limits: normalized.limits,
    imageProviders,
    catalog,
    visionGroups: catalog.visionGroups,
    ...(runtime === undefined ? {} : { usage: snapshotUsage(runtime.usage) }),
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

async function testImageProvider(ctx, config, id, runtime) {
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
    addRoleUsage(runtime, undefined, 'image', generated.usage, { provider: provider.label, model: provider.model })
    return {
      ok: true,
      mediaType: generated.mediaType,
      bytes: generated.bytes.length,
      elapsedMs: Math.max(0, Date.now() - startedAt),
    }
  } catch (error) {
    addRoleUsage(runtime, undefined, 'image', undefined, { provider: provider.label, model: provider.model })
    const wrapped = httpError(502, redactSecret(errorMessage(error), apiKey), 'image_connection_failed')
    wrapped.stage = typeof error?.stage === 'string' ? error.stage : 'api'
    throw wrapped
  }
}

function sessionModelHistory(session) {
  let events = []
  try {
    if (typeof session?.snapshotEvents === 'function') events = session.snapshotEvents()
    else if (typeof session?.ownEvents === 'function') events = session.ownEvents()
  } catch {
    events = []
  }
  if (!Array.isArray(events)) events = []
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type !== 'model/selection') continue
    const data = event.data
    if (data === null || typeof data !== 'object') continue
    if (typeof data.provider !== 'string' || typeof data.model !== 'string') continue
    const lastSelection = {
      provider: data.provider,
      model: data.model,
      ...(typeof data.reasoningEffort === 'string' ? { reasoningEffort: data.reasoningEffort } : {}),
    }
    return { lastSelection, usedMultiModel: isVirtualModelSelection(lastSelection) }
  }
  return { lastSelection: undefined, usedMultiModel: false }
}

async function handleApi(ctx, config, runtime, req, res) {
  try {
    const url = new URL(req.url ?? '/', 'http://model-roles.local')
    if (!url.pathname.startsWith(API_PREFIX)) throw httpError(404, 'Not found.')
    const suffix = url.pathname.slice(API_PREFIX.length) || '/'
    const method = (req.method ?? 'GET').toUpperCase()

    if (suffix === '/state' && method === 'GET') {
      sendJson(res, 200, await buildState(ctx, config, runtime))
      return
    }

    if (suffix === '/roles' && method === 'PUT') {
      const body = await readJson(req)
      const normalized = normalizeConfig(config)
      const roles = await validateRoles(ctx, body.roles, normalized.imageProviders)
      const limits = parseLimitsInput(body.limits, normalized.limits)
      const previousWorker = normalized.roles.worker
      const workerChanged = previousWorker.provider !== roles.worker.provider
        || previousWorker.model !== roles.worker.model
        || previousWorker.reasoningEffort !== roles.worker.reasoningEffort
      await writeConfig(ctx, { roles, limits })
      if (workerChanged) runtime?.probeCache?.clear()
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
        sendJson(res, 200, await testImageProvider(ctx, config, id, runtime))
        return
      }
    }

    if (suffix === '/session-mode' && method === 'PUT') {
      const body = await readJson(req)
      const sessionId = cleanText(body.sessionId)
      if (sessionId === '') throw httpError(400, 'sessionId is required.', 'missing_session_id')
      const mode = cleanText(body.mode)
      const saved = await saveExecutionMode(ctx, runtime, sessionId, mode)
      sendJson(res, 200, { ok: true, mode: saved })
      return
    }

    if (suffix === '/session-state' && method === 'GET') {
      const sessionId = url.searchParams.get('sessionId') ?? ''
      if (sessionId === '') throw httpError(400, 'sessionId is required.', 'missing_session_id')
      const agent = ctx.agents.get(sessionId)
      const session = agent?.session ?? ctx.get?.('sessions')?.get?.(sessionId)
      const history = sessionModelHistory(session)
      const current = currentModelSelection(agent) ?? history.lastSelection
      const normalized = normalizeConfig(config)
      const primary = normalized.roles.primary
      const primaryConfigured = Boolean(primary.provider && primary.model)
      const isVirtual = isVirtualModelSelection(current)
      const executionMode = await loadExecutionMode(ctx, runtime, sessionId)
      const resumePrompt = primaryConfigured
        && !isVirtual
        && history.usedMultiModel
        && runtime?.resumeCandidates?.has(sessionId) === true
        && runtime?.dismissedResume?.has(sessionId) !== true
      sendJson(res, 200, {
        sessionId,
        currentSelection: current ?? null,
        isVirtual,
        previouslyUsedMultiModel: history.usedMultiModel,
        primaryConfigured,
        primary: { provider: primary.provider, model: primary.model },
        resumePrompt,
        limits: normalized.limits,
        executionMode,
      })
      return
    }

    if (suffix === '/session-state/dismiss' && method === 'POST') {
      const body = await readJson(req)
      const sessionId = cleanText(body.sessionId)
      if (sessionId === '') throw httpError(400, 'sessionId is required.', 'missing_session_id')
      runtime?.resumeCandidates?.delete(sessionId)
      runtime?.dismissedResume?.add(sessionId)
      sendJson(res, 200, { ok: true })
      return
    }

    throw httpError(404, 'Not found.')
  } catch (error) {
    sendJson(res, typeof error?.status === 'number' ? error.status : 500, {
      error: errorMessage(error),
      code: typeof error?.code === 'string' ? error.code : 'request_failed',
      ...(typeof error?.stage === 'string' ? { stage: error.stage } : {}),
    })
  }
}

function requireArgumentObject(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Tool arguments must be an object.')
  }
  return raw
}

const PROBE_TOOL = {
  name: PROBE_TOOL_NAME,
  description: 'Probe whether this model can invoke a tool.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['ok'],
    properties: { ok: { type: 'boolean' } },
  },
}

function recordStreamCallUsage(usage, options, usageBlock) {
  if (usage === undefined || usage === null) return
  const targets = usage.targets ?? [{ stats: usage.stats, role: usage.role }]
  for (const target of targets) {
    if (target?.stats === undefined) continue
    addUsage(target.stats, target.role ?? usage.role ?? 'primary', usageBlock, {
      provider: options.provider,
      model: options.model,
      calls: usage.calls ?? 1,
    })
  }
}

/**
 * First-use capability probe for a worker route. DSH model metadata has no
 * standard tool-calling declaration today; when a future adapter provides one
 * (for example `capabilities.tools`), it is honored before spending a probe.
 */
async function ensureToolCalling(ctx, runtime, route, signal, usage) {
  const info = await verifyLlmRoute(ctx, route, 'execution', signal)
  const declared = declaredToolCalling(info)
  if (declared === false) {
    throw codedError(
      `The configured execution model "${modelRouteLabel(route)}" declares that it does not support tool calling. Choose another execution model in Settings → Models → Model roles.`,
      'TOOL_CALLING_UNSUPPORTED',
    )
  }
  if (declared === true) return
  const cache = runtime?.probeCache
  const key = `${route.provider}\u0000${route.model}\u0000${route.reasoningEffort ?? ''}`
  const cached = cache?.get(key)
  if (cached !== undefined) {
    const ttl = cached.supported ? PROBE_SUCCESS_TTL_MS : PROBE_FAILURE_TTL_MS
    if (Date.now() - cached.at < ttl) {
      if (!cached.supported) throw codedError(cached.message, 'TOOL_CALLING_UNSUPPORTED')
      return
    }
    cache.delete(key)
  }
  let usageBlock
  let failure
  let sawToolCall = false
  try {
    for await (const chunk of ctx.llm.stream({
      provider: route.provider,
      model: route.model,
      ...(route.reasoningEffort === undefined || route.reasoningEffort === ''
        ? {}
        : { reasoningEffort: route.reasoningEffort }),
      system: 'You are connected to a tool-calling interface. Call the provided tool exactly once with {"ok":true}. Do not write any text.',
      messages: [{
        role: 'user',
        content: [{ type: 'text', text: `Call ${PROBE_TOOL_NAME} now.` }],
      }],
      tools: [PROBE_TOOL],
      maxTokens: 256,
      signal,
    })) {
      if (chunk?.type === 'usage') usageBlock = chunk.usage
      else if (chunk?.type === 'tool-call-delta') sawToolCall = true
      else if (chunk?.type === 'block-end' && chunk.block?.type === 'tool-call') sawToolCall = true
      else if (chunk?.type === 'finish') {
        if (chunk.reason?.kind === 'tool-calls') sawToolCall = true
        if (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted') failure = chunk.reason.failure
      }
    }
  } catch (error) {
    if (signal?.aborted) throw abortReason(signal)
    failure = { message: errorMessage(error) }
  }
  recordStreamCallUsage(usage, { provider: route.provider, model: route.model }, usageBlock)
  if (signal?.aborted) throw abortReason(signal)
  if (sawToolCall && failure === undefined) {
    cache?.set(key, { supported: true, at: Date.now() })
    return
  }
  const detail = failure?.message ? ` The provider reported: ${failure.message}` : ''
  const message = `The configured execution model "${modelRouteLabel(route)}" did not call the probe tool, so this plugin cannot verify that it supports tool calling. Choose another execution model in Settings → Models → Model roles.${detail}`
  cache?.set(key, { supported: false, at: Date.now(), message })
  throw codedError(message, failure === undefined ? 'TOOL_CALLING_UNSUPPORTED' : 'TOOL_CALLING_PROBE_FAILED')
}

async function startActivationSerialized(ctx, runtime, spec, parent, tools, usageSink) {
  if (runtime === undefined) return startActivationWithCapacity(ctx, spec)
  const previous = runtime.startLock ?? Promise.resolve()
  let release
  const current = new Promise(resolve => { release = resolve })
  runtime.startLock = previous.then(() => current)
  await previous
  const pending = {
    parentId: parent.id,
    provider: spec.agentOptions?.provider ?? '',
    model: spec.agentOptions?.model ?? '',
    tools: Array.isArray(tools) ? [...tools] : [],
    usageSink,
  }
  runtime.pendingWorkerStarts.push(pending)
  try {
    return await startActivationWithCapacity(ctx, spec)
  } finally {
    const index = runtime.pendingWorkerStarts.indexOf(pending)
    if (index >= 0) runtime.pendingWorkerStarts.splice(index, 1)
    release()
  }
}

function delegateTaskTool(ctx, config, runtime) {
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
        required: ['name', 'mode'],
        properties: {
          name: { type: 'string' },
          mode: { type: 'string', enum: EXECUTION_MODES },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `${executionModeResultPrefix(value?.mode, 'delegate_task')}\nStarted worker ${String(value?.name ?? '')}. Its result will arrive as a later message.`,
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
      const executionMode = await requireExecutionModeAllow(ctx, runtime, parent, 'delegate_task')
      await ensureToolCalling(ctx, runtime, worker, exec.signal, runtime === undefined ? undefined : { stats: runtime.usage, role: 'worker' })
      const provider = ctx.subagents.getProvider('spawn')
      if (provider === undefined) throw new Error('The in-process subagent provider "spawn" is not installed.')
      if (!provider.capabilities.agentOptions) {
        throw new Error('The "spawn" subagent provider does not support selecting a child model.')
      }
      const configuredMaxDepth = ctx.subagents.resolveMaxDepth()
      const maxDepth = configuredMaxDepth === undefined ? 1 : Math.min(configuredMaxDepth, 1)
      const spec = {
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
      }
      const started = await startActivationSerialized(ctx, runtime, spec, parent, [])
      if (runtime !== undefined) runtime.startedChildren.add(started.childId)
      return { name: started.name, mode: executionMode }
    },
  }
}

async function collectStreamText(ctx, options, signal, usage) {
  const deltas = new Map()
  const finalText = new Map()
  let failure
  let usageBlock
  try {
    for await (const chunk of ctx.llm.stream(options)) {
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
        const index = chunk.index ?? 0
        deltas.set(index, `${deltas.get(index) ?? ''}${chunk.text}`)
      } else if (chunk?.type === 'block-end' && chunk.block?.type === 'text') {
        finalText.set(chunk.index ?? 0, chunk.block.text)
      } else if (chunk?.type === 'usage') {
        usageBlock = chunk.usage
      } else if (chunk?.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
        failure = chunk.reason.failure
      }
    }
  } finally {
    recordStreamCallUsage(usage, options, usageBlock)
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

async function readAnalysisText(ctx, route, question, image, signal, usage) {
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
  }, signal, usage)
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

function analysisCacheScope(agent) {
  return String(agent?.session?.header?.parentSession ?? agent?.session?.id ?? '__default__')
}

function analysisCacheFor(runtime, agent) {
  if (runtime === undefined) return new Map()
  const key = analysisCacheScope(agent)
  let cache = runtime.analysisCaches.get(key)
  if (cache === undefined) {
    cache = new Map()
    runtime.analysisCaches.set(key, cache)
  }
  return cache
}

function roleUsageTargets(runtime, agent, role) {
  if (runtime === undefined) return undefined
  const targets = [{ stats: runtime.usage, role }]
  const sink = runtime.agentUsageSinks?.get(agent?.id)
  if (sink !== undefined) targets.push({ stats: sink, role })
  return { role, targets }
}

function addRoleUsage(runtime, agent, role, usage, meta) {
  if (runtime === undefined) return
  const targets = roleUsageTargets(runtime, agent, role)?.targets ?? []
  for (const target of targets) {
    addUsage(target.stats, role, usage, {
      provider: meta?.provider,
      model: meta?.model,
      calls: meta?.calls ?? 1,
    })
  }
}

function analyzeImageTool(ctx, config, runtime) {
  return {
    name: 'analyze_image',
    description:
      'Ask the vision model chosen in Settings → Models → Model roles about an image file in the current workspace. '
      + 'The image and question go only to that model; this tool returns its textual answer and never returns image bytes. '
      + 'Use it when the main model cannot inspect an image directly. Repeated identical file-content + question + vision-model combinations reuse a per-session, image-hash-keyed cache shared by the session and its workers while the plugin stays loaded.',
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
        .update(`${vision.provider}\0${vision.model}\0${vision.reasoningEffort ?? ''}\0${question}\0`)
        .update(bytes)
        .digest('hex')
      const analysisCache = analysisCacheFor(runtime, exec.agent)
      const cached = cacheRead(analysisCache, cacheKey)
      if (cached !== undefined) return { text: cached }
      const image = await ctx.attachments.saveImage({ data: bytes, mediaType, name: path.basename(absolute) })
      let text
      try {
        text = await readAnalysisText(
          ctx,
          vision,
          question,
          image,
          exec.signal,
          roleUsageTargets(runtime, exec.agent, 'vision'),
        )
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
  const text = typeof body === 'string' ? body : ''
  const limit = value => {
    if (typeof value !== 'string') return undefined
    const trimmed = value.trim()
    return trimmed === '' ? undefined : trimmed.slice(0, 2_000)
  }
  try {
    const parsed = JSON.parse(text)
    const candidates = [
      parsed?.error?.message,
      parsed?.error?.detail,
      parsed?.message,
      parsed?.detail,
      parsed?.details,
      parsed?.reason,
      parsed?.fail_reason,
      parsed?.error_message,
      parsed?.msg,
      typeof parsed?.error === 'string' ? parsed.error : undefined,
    ]
    for (const candidate of candidates) {
      const message = limit(candidate)
      if (message !== undefined) return message
    }
    if (parsed?.error !== undefined && parsed?.error !== null && typeof parsed.error === 'object') {
      const message = limit(JSON.stringify(parsed.error))
      if (message !== undefined) return message
    }
  } catch {
    // Fall back to the bounded raw body.
  }
  return limit(text) ?? ''
}

function imageRequestError(stage, message, extra = {}) {
  const error = new Error(message)
  error.stage = stage
  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined) error[key] = value
  }
  return error
}

function describeFetchError(error) {
  const cause = error?.cause
  const code = typeof cause?.code === 'string'
    ? cause.code
    : (typeof error?.code === 'string' ? error.code : '')
  const message = errorMessage(cause ?? error)
  if (message === '' || message === 'fetch failed') {
    return code === '' ? 'fetch failed' : `fetch failed (${code})`
  }
  return code !== '' && !message.includes(code) ? `${message} (${code})` : message
}

function timeoutLabel(timeoutMs) {
  return timeoutMs >= 1000 && timeoutMs % 1000 === 0 ? `${timeoutMs / 1000} seconds` : `${Math.round(timeoutMs)} milliseconds`
}

function combinedImageSignal(signal, timeoutMs = IMAGE_TIMEOUT_MS) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const requestSignal = typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
  return { timeoutSignal, requestSignal }
}

function imageAuthHeaders(provider, apiKey) {
  const headers = {}
  if (apiKey === undefined) return headers
  if (provider.type === CUSTOM_IMAGE_API_TYPE || provider.type === COMFYUI_IMAGE_API_TYPE) {
    const headerName = cleanText(provider.authHeader) || 'Authorization'
    const prefix = typeof provider.authPrefix === 'string' ? provider.authPrefix : 'Bearer'
    headers[headerName.toLowerCase()] = prefix === '' ? apiKey : `${prefix} ${apiKey}`
  } else {
    headers.authorization = `Bearer ${apiKey}`
  }
  return headers
}

function classifyImageHttpError(status, body, label) {
  const detail = extractProviderError(body)
  const suffix = detail === '' ? '' : `: ${detail}`
  if (status === 401 || status === 403) {
    return imageRequestError('auth', `${label} authentication failed (HTTP ${status})${suffix}`)
  }
  if (status === 404 || status === 405 || status === 415) {
    return imageRequestError('protocol', `${label} endpoint or protocol mismatch (HTTP ${status})${suffix}`)
  }
  if (status === 408) {
    return imageRequestError('timeout', `${label} returned HTTP 408${suffix}`, { retryable: true })
  }
  const retryable = status === 425 || status === 429 || status >= 500
  return imageRequestError('api', `${label} returned HTTP ${status}${suffix}`, { retryable })
}

async function fetchImagePayload(url, options, signal, label, timeoutMs = IMAGE_TIMEOUT_MS) {
  const { timeoutSignal, requestSignal } = combinedImageSignal(signal, timeoutMs)
  let response
  try {
    response = await fetch(url, { ...options, signal: requestSignal })
  } catch (error) {
    if (signal?.aborted) throw error
    if (timeoutSignal.aborted) {
      throw imageRequestError('timeout', `${label} request timed out after ${timeoutLabel(timeoutMs)}.`, { retryable: true })
    }
    throw imageRequestError('network', `${label} request failed: ${describeFetchError(error)}`, { retryable: true })
  }
  if (!response.ok) {
    let body = ''
    try {
      body = await response.text()
    } catch {
      body = ''
    }
    throw classifyImageHttpError(response.status, body, label)
  }
  const contentType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  const declaredLength = Number(response.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > MAX_GENERATED_IMAGE_RESPONSE_BYTES) {
    throw imageRequestError('format', `${label} response exceeds the 128 MiB limit.`)
  }
  let buffer
  try {
    buffer = Buffer.from(await response.arrayBuffer())
  } catch (error) {
    if (signal?.aborted) throw error
    if (timeoutSignal.aborted) {
      throw imageRequestError('timeout', `${label} request timed out after ${timeoutLabel(timeoutMs)}.`, { retryable: true })
    }
    throw imageRequestError('network', `${label} response could not be read: ${describeFetchError(error)}`, { retryable: true })
  }
  if (buffer.length > MAX_GENERATED_IMAGE_RESPONSE_BYTES) {
    throw imageRequestError('format', `${label} response exceeds the 128 MiB limit.`)
  }
  const directMediaType = detectImageMediaType(buffer)
  if (directMediaType !== undefined) {
    if (buffer.length > MAX_GENERATED_IMAGE_BYTES) {
      throw imageRequestError('format', `${label} returned an image larger than the 64 MiB limit.`)
    }
    return { bytes: buffer, mediaType: directMediaType }
  }
  const text = buffer.toString('utf8')
  const trimmed = text.trim()
  if (trimmed === '') throw imageRequestError('format', `${label} returned an empty response.`)
  let payload
  try {
    payload = JSON.parse(trimmed)
  } catch {
    const snippet = trimmed.replace(/\s+/g, ' ').slice(0, 500)
    throw imageRequestError(
      'protocol',
      `${label} returned a non-JSON response${contentType === '' ? '' : ` (content-type: ${contentType})`}: ${snippet}`,
    )
  }
  return { payload, text: trimmed }
}

function checkedGeneratedImage(bytes, label) {
  if (bytes.length === 0) throw imageRequestError('format', `${label} returned empty image data.`)
  if (bytes.length > MAX_GENERATED_IMAGE_BYTES) {
    throw imageRequestError('format', `${label} exceeds the 64 MiB limit.`)
  }
  const mediaType = detectImageMediaType(bytes)
  if (mediaType === undefined) {
    throw imageRequestError('format', `${label} returned bytes that are not PNG, JPEG, WebP, or GIF.`)
  }
  return { bytes, mediaType }
}

async function downloadGeneratedImageURL(url, signal) {
  const { timeoutSignal, requestSignal } = combinedImageSignal(signal)
  let response
  try {
    response = await fetch(url, { headers: { accept: 'image/*' }, signal: requestSignal })
  } catch (error) {
    if (signal?.aborted) throw error
    if (timeoutSignal.aborted) {
      throw imageRequestError('timeout', `Downloading the generated image timed out after ${IMAGE_TIMEOUT_MS / 1000} seconds.`, { retryable: true })
    }
    throw imageRequestError('download', `Could not download the generated image URL: ${describeFetchError(error)}`, { retryable: true })
  }
  if (!response.ok) {
    throw imageRequestError('download', `Generated image URL returned HTTP ${response.status}.`)
  }
  const declaredLength = Number(response.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > MAX_GENERATED_IMAGE_BYTES) {
    throw imageRequestError('format', 'Generated image download exceeds the 64 MiB limit.')
  }
  let bytes
  try {
    bytes = Buffer.from(await response.arrayBuffer())
  } catch (error) {
    if (signal?.aborted) throw error
    throw imageRequestError('download', `Could not download the generated image URL: ${describeFetchError(error)}`, { retryable: true })
  }
  return checkedGeneratedImage(bytes, 'Generated image')
}

function payloadUsage(payload) {
  return payload?.usage !== null && typeof payload?.usage === 'object'
    && (Number.isFinite(Number(payload.usage.inputTokens)) || Number.isFinite(Number(payload.usage.outputTokens)))
    ? payload.usage
    : undefined
}

const IMAGE_PAYLOAD_KEYS = [
  'data', 'output', 'outputs', 'result', 'results', 'artifacts', 'files', 'generated_images', 'generatedImages', 'response',
  'b64_json', 'base64', 'image_base64', 'imageBase64', 'images', 'image_urls', 'imageUrls', 'image', 'image_url', 'imageUrl',
  'url', 'urls',
]

function imageCandidateStrings(payload) {
  const out = []
  const seen = new Set()
  const visit = (node, depth) => {
    if (node === null || node === undefined || depth > 8 || out.length >= 32) return
    if (typeof node === 'string') {
      const text = node.trim()
      if (text !== '' && !seen.has(text)) {
        seen.add(text)
        out.push(text)
      }
      return
    }
    if (typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node.slice(0, 16)) visit(item, depth + 1)
      return
    }
    for (const key of IMAGE_PAYLOAD_KEYS) {
      if (Object.prototype.hasOwnProperty.call(node, key)) visit(node[key], depth + 1)
    }
  }
  visit(payload, 0)
  return out
}

function imageFromBase64(text, label = 'Image API') {
  const compact = text.replace(/\s+/g, '')
  if (compact.length < 8) return undefined
  if (compact.length > Math.ceil(MAX_GENERATED_IMAGE_BYTES / 3) * 4 + 16) {
    throw imageRequestError('format', `${label} image data exceeds the 64 MiB limit.`)
  }
  if (!/^[A-Za-z0-9+/=_-]+$/.test(compact)) return undefined
  const bytes = Buffer.from(compact, 'base64')
  if (bytes.length === 0) return undefined
  const mediaType = detectImageMediaType(bytes)
  if (mediaType === undefined) return undefined
  if (bytes.length > MAX_GENERATED_IMAGE_BYTES) {
    throw imageRequestError('format', `${label} image exceeds the 64 MiB limit.`)
  }
  return { bytes, mediaType }
}

async function imageFromCandidate(raw, signal) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (text === '') return undefined
  if (/^data:/i.test(text)) {
    const match = /^data:[^,]*;base64,([\s\S]+)$/i.exec(text)
    return match === null ? undefined : imageFromBase64(match[1])
  }
  if (/^https?:\/\//i.test(text) || text.startsWith('//')) {
    return await downloadGeneratedImageURL(text.startsWith('//') ? `https:${text}` : text, signal)
  }
  return imageFromBase64(text)
}

async function findImageInPayload(payload, signal) {
  const candidates = imageCandidateStrings(payload)
  let lastError
  for (const candidate of candidates) {
    try {
      const image = await imageFromCandidate(candidate, signal)
      if (image !== undefined) return image
    } catch (error) {
      if (signal?.aborted) throw error
      lastError = error
    }
  }
  if (lastError !== undefined) throw lastError
  throw imageRequestError(
    'format',
    'The image API returned JSON but no recognizable image was found. Supported fields include data[0].b64_json, data[0].url, data[0].image, images[0], and image values inside output or result arrays.',
  )
}

function scalarText(value) {
  if (typeof value === 'string' && value.trim() !== '') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return undefined
}

function findFieldDeep(root, keys, maxDepth) {
  const queue = [{ value: root, depth: 0 }]
  let visited = 0
  while (queue.length > 0 && visited < 250) {
    const { value, depth } = queue.shift()
    if (value === null || value === undefined || typeof value !== 'object') continue
    visited += 1
    if (!Array.isArray(value)) {
      for (const key of keys) {
        if (!Object.prototype.hasOwnProperty.call(value, key)) continue
        const found = scalarText(value[key])
        if (found !== undefined) return found
      }
    }
    if (depth >= maxDepth) continue
    const children = Array.isArray(value) ? value.slice(0, 16) : Object.values(value).slice(0, 32)
    for (const child of children) {
      if (child !== null && typeof child === 'object') queue.push({ value: child, depth: depth + 1 })
    }
  }
  return undefined
}

const TASK_ID_KEYS = [
  'task_id', 'taskId', 'taskID', 'job_id', 'jobId', 'request_id', 'requestId',
  'image_id', 'imageId', 'generation_id', 'generationId',
]
const TASK_SUCCESS_STATUSES = new Set(['success', 'succeeded', 'successful', 'complete', 'completed', 'done', 'finished', 'ready', 'ok'])
const TASK_FAILURE_STATUSES = new Set([
  'failure', 'failed', 'fail', 'error', 'errored', 'canceled', 'cancelled', 'rejected', 'expired', 'timeout', 'timed_out', 'timedout',
])
const TASK_PENDING_STATUSES = new Set([
  'pending', 'queued', 'queueing', 'running', 'processing', 'in_progress', 'in-progress', 'starting', 'started',
  'submitted', 'created', 'waiting', 'generating', 'active',
])

function extractTaskId(payload) {
  return findFieldDeep(payload, TASK_ID_KEYS, 4) ?? findFieldDeep(payload, ['id'], 2)
}

function taskStatusInfo(payload) {
  const label = findFieldDeep(payload, ['status', 'state', 'task_status', 'taskStatus', 'phase'], 3)
  if (label === undefined) return { state: 'unknown', label: '' }
  const normalized = label.toLowerCase().replace(/\s+/g, '_')
  if (TASK_SUCCESS_STATUSES.has(normalized)) return { state: 'success', label }
  if (TASK_FAILURE_STATUSES.has(normalized)) return { state: 'failure', label }
  if (TASK_PENDING_STATUSES.has(normalized)) return { state: 'pending', label }
  return { state: 'unknown', label }
}

function imageDataUrl(image) {
  return `data:${image.mediaType};base64,${image.bytes.toString('base64')}`
}

function genericJsonBody(provider, args) {
  const body = { model: provider.model, prompt: args.prompt, n: 1 }
  if (args.size !== '') body.size = args.size
  if (args.reference !== undefined) body.image = imageDataUrl(args.reference)
  if (args.mask !== undefined) body.mask = imageDataUrl(args.mask)
  return body
}

function genericFormBody(provider, args) {
  const form = new FormData()
  form.append('model', provider.model)
  form.append('prompt', args.prompt)
  form.append('n', '1')
  if (args.size !== '') form.append('size', args.size)
  if (args.reference !== undefined) {
    form.append('image', new Blob([args.reference.bytes], { type: args.reference.mediaType }), args.reference.filename)
  }
  if (args.mask !== undefined) {
    form.append('mask', new Blob([args.mask.bytes], { type: args.mask.mediaType }), args.mask.filename)
  }
  return form
}

async function requestGenericImage(provider, apiKey, args, signal) {
  const endpoint = imageGenerationEndpoint(provider.baseURL, provider.type)
  const headers = { accept: 'application/json', ...imageAuthHeaders(provider, apiKey) }
  let body
  if (provider.requestFormat === 'multipart') {
    body = genericFormBody(provider, args)
  } else {
    headers['content-type'] = 'application/json'
    body = JSON.stringify(genericJsonBody(provider, args))
  }
  const response = await fetchImagePayload(endpoint, { method: 'POST', headers, body }, signal, 'Image API')
  if (response.bytes !== undefined) return response
  const payload = response.payload
  if (provider.async !== true) {
    const image = await findImageInPayload(payload, signal)
    const usage = payloadUsage(payload)
    return { ...image, ...(usage === undefined ? {} : { usage }) }
  }
  let submitImage
  let submitError
  try {
    submitImage = await findImageInPayload(payload, signal)
  } catch (error) {
    if (signal?.aborted) throw error
    submitError = error
  }
  if (submitImage !== undefined) {
    const usage = payloadUsage(payload)
    return { ...submitImage, ...(usage === undefined ? {} : { usage }) }
  }
  const taskId = extractTaskId(payload)
  if (taskId === undefined) {
    if (submitError !== undefined) throw submitError
    throw imageRequestError(
      'format',
      'The async image API returned neither an image nor a task id. Use a task_id, taskId, or id field in the submit response.',
    )
  }
  const pollUrl = typeof provider.pollUrl === 'string' && provider.pollUrl !== ''
    ? provider.pollUrl.replaceAll('{taskId}', encodeURIComponent(taskId))
    : ''
  if (pollUrl === '') throw imageRequestError('config', 'No poll URL template is configured for this async image API.')
  const interval = provider.pollIntervalMs ?? IMAGE_POLL_DEFAULT_INTERVAL_MS
  const timeoutMs = provider.pollTimeoutMs ?? IMAGE_POLL_DEFAULT_TIMEOUT_MS
  const deadline = Date.now() + timeoutMs
  let lastStatus = ''
  for (;;) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    await sleep(Math.min(interval, remaining), signal)
    if (Date.now() >= deadline) break
    let pollResponse
    try {
      pollResponse = await fetchImagePayload(pollUrl, {
        method: 'GET',
        headers: { accept: 'application/json', ...imageAuthHeaders(provider, apiKey) },
      }, signal, 'Image API poll', Math.max(1, deadline - Date.now()))
    } catch (error) {
      if (signal?.aborted) throw error
      if (error?.stage === 'network' || error?.stage === 'timeout' || error?.retryable === true) continue
      throw error
    }
    if (pollResponse.bytes !== undefined) return pollResponse
    const pollPayload = pollResponse.payload
    const status = taskStatusInfo(pollPayload)
    if (status.label !== '') lastStatus = status.label
    if (status.state === 'failure') {
      const detail = extractProviderError(JSON.stringify(pollPayload))
      throw imageRequestError(
        'api',
        `The image task ${taskId} failed with status "${status.label}"${detail === '' ? '' : `: ${detail}`}`,
      )
    }
    if (status.state === 'success' || status.state === 'unknown') {
      try {
        const image = await findImageInPayload(pollPayload, signal)
        const usage = payloadUsage(pollPayload)
        return { ...image, ...(usage === undefined ? {} : { usage }) }
      } catch (error) {
        if (signal?.aborted) throw error
        if (status.state === 'success') {
          throw imageRequestError('format', `The image task ${taskId} finished, but its result contained no recognizable image: ${errorMessage(error)}`)
        }
      }
    }
  }
  throw imageRequestError(
    'timeout',
    `The image task ${taskId} did not finish within ${timeoutMs / 1000} seconds${lastStatus === '' ? '' : ` (last status: ${lastStatus})`}.`,
  )
}

function comfyHeaders(provider, apiKey, json) {
  const headers = { accept: 'application/json', ...imageAuthHeaders(provider, apiKey) }
  if (json) headers['content-type'] = 'application/json'
  return headers
}

function comfyWorkflowForRequest(provider) {
  try {
    return parseWorkflowJson(provider.workflow)
  } catch (error) {
    throw imageRequestError('config', errorMessage(error))
  }
}

function workflowPathSegmentsForRequest(workflow, raw, label, required) {
  const text = cleanText(raw)
  if (text === '') {
    if (required) throw imageRequestError('config', `${label} is not configured for this ComfyUI image API.`)
    return undefined
  }
  let segments
  try {
    segments = jsonPathSegments(text)
  } catch (error) {
    throw imageRequestError('config', `${label} is invalid: ${errorMessage(error)}`)
  }
  if (!findWorkflowPath(workflow, segments).found) {
    throw imageRequestError('config', `${label} "${text}" does not exist in the workflow.`)
  }
  return segments
}

async function comfyUploadImage(base, provider, apiKey, image, signal) {
  const form = new FormData()
  form.append('image', new Blob([image.bytes], { type: image.mediaType }), image.filename)
  form.append('overwrite', 'true')
  const result = await fetchImagePayload(`${base}/upload/image`, {
    method: 'POST',
    headers: { accept: 'application/json', ...imageAuthHeaders(provider, apiKey) },
    body: form,
  }, signal, 'ComfyUI upload')
  if (result.bytes !== undefined) {
    throw imageRequestError('format', 'ComfyUI /upload/image returned an image instead of an uploaded file name.')
  }
  const name = scalarText(result.payload?.name)
  if (name === undefined) {
    throw imageRequestError('format', 'ComfyUI /upload/image did not return the uploaded file name.')
  }
  const subfolder = scalarText(result.payload?.subfolder)
  return subfolder === undefined ? name : `${subfolder}/${name}`
}

function comfyImageEntry(nodeOutput) {
  if (nodeOutput === null || nodeOutput === undefined || typeof nodeOutput !== 'object') return undefined
  const images = Array.isArray(nodeOutput.images) ? nodeOutput.images : []
  for (const item of images) {
    if (item === null || item === undefined || typeof item !== 'object') continue
    const filename = scalarText(item.filename)
    if (filename !== undefined) {
      return {
        filename,
        subfolder: scalarText(item.subfolder) ?? '',
        type: scalarText(item.type) ?? 'output',
      }
    }
    const url = scalarText(item.url)
    if (url !== undefined) return { url }
  }
  return undefined
}

function comfyOutputImage(outputs, nodeId) {
  if (outputs === null || outputs === undefined || typeof outputs !== 'object') return undefined
  if (nodeId !== '') return comfyImageEntry(outputs[nodeId])
  for (const nodeOutput of Object.values(outputs)) {
    const image = comfyImageEntry(nodeOutput)
    if (image !== undefined) return image
  }
  return undefined
}

function comfyStatusFailure(status) {
  const messages = Array.isArray(status?.messages) ? status.messages : []
  for (const item of messages) {
    let kind
    let data
    if (Array.isArray(item)) {
      kind = item[0]
      data = item[1]
    } else if (item !== null && item !== undefined && typeof item === 'object') {
      kind = item.type
      data = item.data
    }
    if (kind !== 'execution_error' && kind !== 'execution_interrupted') continue
    const detail = extractProviderError(JSON.stringify(data ?? {}))
    if (detail !== '') return detail
  }
  return 'The workflow reported an execution error.'
}

async function requestComfyImage(provider, apiKey, args, signal) {
  const base = provider.baseURL.replace(/\/+$/, '')
  const workflow = comfyWorkflowForRequest(provider)
  const promptSegments = workflowPathSegmentsForRequest(workflow, provider.promptPath, 'Prompt injection path', true)
  setWorkflowPath(workflow, promptSegments, args.prompt)
  if (args.negativePrompt !== '') {
    const negativeSegments = workflowPathSegmentsForRequest(workflow, provider.negativePromptPath, 'Negative prompt path', true)
    setWorkflowPath(workflow, negativeSegments, args.negativePrompt)
  }
  if (args.reference !== undefined) {
    const imageSegments = workflowPathSegmentsForRequest(workflow, provider.imagePath, 'Reference image workflow path', true)
    const uploaded = await comfyUploadImage(base, provider, apiKey, args.reference, signal)
    setWorkflowPath(workflow, imageSegments, uploaded)
  }
  if (args.mask !== undefined) {
    const maskSegments = workflowPathSegmentsForRequest(workflow, provider.maskPath, 'Mask workflow path', true)
    const uploaded = await comfyUploadImage(base, provider, apiKey, args.mask, signal)
    setWorkflowPath(workflow, maskSegments, uploaded)
  }
  const submit = await fetchImagePayload(`${base}/prompt`, {
    method: 'POST',
    headers: comfyHeaders(provider, apiKey, true),
    body: JSON.stringify({ prompt: workflow, client_id: randomUUID() }),
  }, signal, 'ComfyUI')
  if (submit.bytes !== undefined) return submit
  const promptId = scalarText(submit.payload?.prompt_id)
  if (promptId === undefined) {
    const detail = extractProviderError(JSON.stringify(submit.payload))
    throw imageRequestError('format', `ComfyUI /prompt did not return a prompt_id${detail === '' ? '' : `: ${detail}`}`)
  }
  const interval = provider.pollIntervalMs ?? IMAGE_POLL_DEFAULT_INTERVAL_MS
  const timeoutMs = provider.pollTimeoutMs ?? IMAGE_POLL_DEFAULT_TIMEOUT_MS
  const deadline = Date.now() + timeoutMs
  let lastStatus = ''
  while (Date.now() < deadline) {
    const remaining = deadline - Date.now()
    await sleep(Math.min(interval, remaining), signal)
    if (Date.now() >= deadline) break
    let history
    try {
      history = await fetchImagePayload(`${base}/history/${encodeURIComponent(promptId)}`, {
        method: 'GET',
        headers: comfyHeaders(provider, apiKey, false),
      }, signal, 'ComfyUI history', Math.max(1, deadline - Date.now()))
    } catch (error) {
      if (signal?.aborted) throw error
      if (error?.stage === 'network' || error?.stage === 'timeout' || error?.retryable === true) continue
      throw error
    }
    if (history.bytes !== undefined) {
      throw imageRequestError('format', 'ComfyUI /history returned an image instead of workflow history.')
    }
    const payload = history.payload
    if (payload === null || payload === undefined || typeof payload !== 'object' || Array.isArray(payload)) continue
    const entries = Object.keys(payload)
    const entry = payload[promptId] ?? (entries.length === 1 ? payload[entries[0]] : undefined)
    if (entry === null || entry === undefined || typeof entry !== 'object') continue
    const status = entry.status !== null && typeof entry.status === 'object' ? entry.status : undefined
    if (status !== undefined) {
      if (typeof status.status_str === 'string' && status.status_str !== '') lastStatus = status.status_str
      if (status.status_str === 'error') {
        throw imageRequestError('api', `ComfyUI workflow failed: ${comfyStatusFailure(status)}`)
      }
    }
    const image = comfyOutputImage(entry.outputs, provider.outputNodeId)
    if (image === undefined) {
      if (status?.completed === true) {
        throw imageRequestError(
          'format',
          provider.outputNodeId === ''
            ? 'The ComfyUI workflow completed but produced no image outputs.'
            : `The ComfyUI workflow completed but output node "${provider.outputNodeId}" produced no image.`,
        )
      }
      continue
    }
    if (image.url !== undefined) return await downloadGeneratedImageURL(image.url, signal)
    const params = new URLSearchParams({ filename: image.filename, type: image.type })
    if (image.subfolder !== '') params.set('subfolder', image.subfolder)
    const download = await fetchImagePayload(`${base}/view?${params.toString()}`, {
      method: 'GET',
      headers: { accept: 'image/*', ...imageAuthHeaders(provider, apiKey) },
    }, signal, 'ComfyUI image', Math.max(1, deadline - Date.now()))
    if (download.bytes !== undefined) return download
    throw imageRequestError('format', 'ComfyUI /view did not return an image.')
  }
  throw imageRequestError(
    'timeout',
    `The ComfyUI workflow ${promptId} did not finish within ${timeoutMs / 1000} seconds${lastStatus === '' ? '' : ` (last status: ${lastStatus})`}.`,
  )
}

async function requestGeneratedImage(provider, apiKey, args, signal) {
  const normalized = {
    prompt: args.prompt,
    size: typeof args.size === 'string' ? args.size : '',
    negativePrompt: typeof args.negativePrompt === 'string' ? args.negativePrompt : '',
    reference: args.reference,
    mask: args.mask,
  }
  if (provider.type === COMFYUI_IMAGE_API_TYPE) return requestComfyImage(provider, apiKey, normalized, signal)
  return requestGenericImage(provider, apiKey, normalized, signal)
}

async function readWorkspaceImageFile(cwd, rawPath, argumentName) {
  const absolute = resolveWorkspacePath(cwd, rawPath)
  let stats
  try {
    stats = await fs.stat(absolute)
  } catch {
    throw new Error(`${argumentName} "${rawPath}" could not be read.`)
  }
  if (!stats.isFile()) throw new Error(`${argumentName} "${rawPath}" is not a file.`)
  if (stats.size > MAX_ANALYZE_IMAGE_BYTES) throw new Error(`${argumentName} must be at most 64 MiB.`)
  let bytes
  try {
    bytes = await fs.readFile(absolute)
  } catch {
    throw new Error(`${argumentName} "${rawPath}" could not be read.`)
  }
  const mediaType = detectImageMediaType(bytes)
  if (mediaType === undefined) throw new Error(`${argumentName} must be a PNG, JPEG, WebP, or GIF image.`)
  return { bytes, mediaType, filename: path.basename(absolute) }
}

function generateImageTool(ctx, config, runtime) {
  return {
    name: 'generate_image',
    description:
      'Generate one image through the image API assigned in Settings → Models → Model roles and save it inside the current workspace. '
      + 'Supports OpenAI Images endpoints, custom vendors (exact endpoint with JSON or multipart requests and optional async task polling), and ComfyUI workflow APIs. '
      + 'Accepts common response shapes such as data[0].b64_json, data[0].url, data[0].image, images[0], output arrays, or a direct image response. '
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
        negative_prompt: {
          type: 'string',
          description: 'ComfyUI only: optional negative prompt injected into the configured negative prompt workflow path.',
        },
        reference_image: {
          type: 'string',
          description: 'Optional workspace-relative reference image for image-to-image. The image API must declare reference image support, or configure a ComfyUI reference image workflow path.',
        },
        mask: {
          type: 'string',
          description: 'Optional workspace-relative mask image for inpainting. Requires reference_image and provider support.',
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
      const negativePrompt = cleanText(args.negative_prompt)
      const referenceImage = cleanText(args.reference_image)
      const maskImage = cleanText(args.mask)
      if (!prompt) throw new Error('generate_image requires a non-empty prompt.')
      if (size.length > 40) throw new Error('size must be at most 40 characters.')
      if (negativePrompt.length > 8_000) throw new Error('negative_prompt must be at most 8000 characters.')
      if (maskImage !== '' && referenceImage === '') throw new Error('mask requires reference_image.')
      const normalized = normalizeConfig(config)
      const selected = normalized.roles.image
      if (!selected.providerId) {
        throw new Error('No image model is configured. Open Settings → Models → Model roles and choose or add an image API.')
      }
      const provider = normalized.imageProviders.find(candidate => candidate.id === selected.providerId)
      if (provider === undefined) throw new Error('The selected image API no longer exists. Choose it again in Settings → Models → Model roles.')
      if (selected.model !== provider.model) throw new Error('The selected image model is stale. Choose it again in Settings → Models → Model roles.')
      const isComfy = provider.type === COMFYUI_IMAGE_API_TYPE
      if (negativePrompt !== '') {
        if (!isComfy) throw new Error('negative_prompt is only supported by ComfyUI image APIs.')
        if (cleanText(provider.negativePromptPath) === '') {
          throw new Error('This ComfyUI image API has no negative prompt path configured. Add one in Settings → Models → Model roles.')
        }
      }
      if (isComfy) {
        if (referenceImage !== '' && cleanText(provider.imagePath) === '') {
          throw new Error('This ComfyUI image API has no reference image workflow path configured. Add one in Settings → Models → Model roles.')
        }
        if (maskImage !== '' && cleanText(provider.maskPath) === '') {
          throw new Error('This ComfyUI image API has no mask workflow path configured. Add one in Settings → Models → Model roles.')
        }
      } else if ((referenceImage !== '' || maskImage !== '') && provider.supportsReferenceImage !== true) {
        throw new Error('This image API does not declare reference image support. Enable it in Settings → Models → Model roles.')
      }
      const cwd = await workspaceRoot(ctx, exec.agent, exec.signal)
      const reference = referenceImage === '' ? undefined : await readWorkspaceImageFile(cwd, referenceImage, 'reference_image')
      const mask = maskImage === '' ? undefined : await readWorkspaceImageFile(cwd, maskImage, 'mask')
      const apiKey = await storedApiKey(ctx.credentials, provider.id)
      let generated
      try {
        generated = await requestGeneratedImage(provider, apiKey, { prompt, size, negativePrompt, reference, mask }, exec.signal)
      } catch (error) {
        addRoleUsage(runtime, exec.agent, 'image', undefined, { provider: provider.label, model: provider.model })
        throw error
      }
      addRoleUsage(runtime, exec.agent, 'image', generated.usage, { provider: provider.label, model: provider.model })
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
    'tests', 'confidence', 'blockers', 'structured', 'retryable', 'failureKind',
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
    retryable: { type: 'boolean' },
    failureKind: { type: 'string', enum: ['retryable', 'fatal', 'none'] },
    skipReason: {
      type: 'object',
      additionalProperties: false,
      required: ['dependency', 'status'],
      properties: {
        dependency: { type: 'string' },
        status: { type: 'string' },
      },
    },
    usage: {
      type: 'object',
      additionalProperties: false,
      required: ['calls', 'inputTokens', 'outputTokens', 'totalTokens'],
      properties: {
        calls: { type: 'integer' },
        inputTokens: { type: 'integer' },
        outputTokens: { type: 'integer' },
        totalTokens: { type: 'integer' },
      },
    },
    error: { type: 'string' },
  },
}

const USAGE_BUCKET_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'calls', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens',
    'reasoningTokens', 'totalTokens',
  ],
  properties: {
    calls: { type: 'integer' },
    inputTokens: { type: 'integer' },
    outputTokens: { type: 'integer' },
    cacheReadTokens: { type: 'integer' },
    cacheWriteTokens: { type: 'integer' },
    reasoningTokens: { type: 'integer' },
    totalTokens: { type: 'integer' },
    note: { type: 'string' },
  },
}

const USAGE_SUMMARY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['totalSteps', 'roles', 'callsByModel', 'total', 'note'],
  properties: {
    totalSteps: { type: 'integer' },
    roles: {
      type: 'object',
      additionalProperties: false,
      required: ['primary', 'worker', 'vision', 'image'],
      properties: {
        primary: USAGE_BUCKET_SCHEMA,
        worker: USAGE_BUCKET_SCHEMA,
        vision: USAGE_BUCKET_SCHEMA,
        image: USAGE_BUCKET_SCHEMA,
      },
    },
    callsByModel: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['role', 'provider', 'model', 'calls'],
        properties: {
          role: { type: 'string' },
          provider: { type: 'string' },
          model: { type: 'string' },
          calls: { type: 'integer' },
        },
      },
    },
    total: USAGE_BUCKET_SCHEMA,
    note: { type: 'string' },
  },
}

const BATCH_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['mode', 'summary', 'results', 'retryableTasks', 'usage'],
  properties: {
    mode: { type: 'string', enum: EXECUTION_MODES },
    summary: { type: 'string' },
    results: { type: 'array', items: BATCH_TASK_RESULT_SCHEMA },
    retryableTasks: { type: 'array', items: { type: 'string' } },
    usage: USAGE_SUMMARY_SCHEMA,
  },
}

const MISSION_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['mode', 'status', 'answer', 'results', 'usage'],
  properties: {
    mode: { type: 'string', enum: EXECUTION_MODES },
    status: { type: 'string', enum: ['completed', 'partial', 'failed'] },
    answer: { type: 'string' },
    results: { type: 'array', items: BATCH_TASK_RESULT_SCHEMA },
    usage: USAGE_SUMMARY_SCHEMA,
  },
}

function readIntegerArgument(value, name, fallback, minimum, maximum) {
  if (value === undefined || value === null) return fallback
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}.`)
  }
  return value
}

function readTaskTimeout(raw, fallback = TASK_DEFAULT_TIMEOUT_MS) {
  const value = raw?.timeout_ms ?? raw?.timeoutMs
  if (value === undefined || value === null) return fallback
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

function normalizeTaskSpec(raw, index, defaultTimeout = TASK_DEFAULT_TIMEOUT_MS) {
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
    timeout_ms: readTaskTimeout(raw, defaultTimeout),
    needs_vision: raw.needs_vision === true || raw.needsVision === true,
    needs_image_gen: raw.needs_image_gen === true || raw.needsImageGen === true,
  }
}

function validateTaskGraph(rawTasks, maxTasks = TASK_MAX_COUNT, defaultTimeout = TASK_DEFAULT_TIMEOUT_MS) {
  if (!Array.isArray(rawTasks) || rawTasks.length === 0) throw new Error('At least one task is required.')
  if (rawTasks.length > maxTasks) throw new Error(`At most ${maxTasks} tasks can be planned for one delegation.`)
  const tasks = rawTasks.map((task, index) => normalizeTaskSpec(task, index, defaultTimeout))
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

function taskConcurrency(ctx, parent, requested, fallback = TASK_DEFAULT_CONCURRENCY) {
  const preferred = requested ?? fallback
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
    retryable: fields.retryable === true,
    failureKind: fields.failureKind ?? 'none',
    ...(fields.skipReason === undefined ? {} : { skipReason: fields.skipReason }),
    ...(fields.usage === undefined ? {} : { usage: fields.usage }),
    ...(fields.error === undefined ? {} : { error: fields.error }),
  }
}

function failedTaskResult(task, status, message, options = {}) {
  const summary = message.slice(0, 4_000)
  const classified = classifyFailure(summary, { timedOut: status === 'timed_out', code: options.code })
  return taskResultObject(task, {
    status,
    summary,
    blockers: [summary],
    confidence: 'low',
    structured: false,
    retryable: classified.retryable,
    failureKind: classified.failureKind,
    error: summary,
  })
}

function skippedTaskResult(task, failedDependency, dependencyResult) {
  const dependencyStatus = dependencyResult?.status ?? 'failed'
  const reason = dependencyResult?.failureKind === 'retryable' ? 'retryable failure' : 'failure'
  const message = `Skipped because prerequisite task "${failedDependency}" ended with status "${dependencyStatus}" (${reason}) and did not complete successfully.`
  return taskResultObject(task, {
    status: 'skipped',
    summary: message,
    blockers: [message],
    confidence: 'low',
    structured: false,
    retryable: dependencyResult?.retryable === true,
    failureKind: dependencyResult?.retryable === true ? 'retryable' : 'fatal',
    skipReason: { dependency: failedDependency, status: dependencyStatus },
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
    retryable: false,
    failureKind: 'none',
  })
}

function buildWorkerPrompt(task, dependencies) {
  const dependencyBlock = dependencies.length === 0
    ? ''
    : `## Results from prerequisite tasks\n${dependencies.map(result => `### ${result.id} (${result.description})\n${JSON.stringify({ status: result.status, summary: result.summary, findings: result.findings, changedFiles: result.changedFiles, tests: result.tests, confidence: result.confidence, blockers: result.blockers }, null, 2)}`).join('\n\n')}`
  const toolNotes = []
  if (task.needs_vision) {
    toolNotes.push('- You may call `analyze_image` with a workspace image path and a question when you need to inspect an image. Use it only for images and report only its textual findings.')
  }
  if (task.needs_image_gen) {
    toolNotes.push('- You may call `generate_image` when the task needs a new image; it saves the generated file inside the workspace. The resulting path is the authoritative output.')
  }
  return [
    'You are a fresh worker subagent for another agent in the current workspace. Complete this task using your available tools. You do not see the parent conversation.',
    `# Task: ${task.description} (id: ${task.id})`,
    task.prompt,
    dependencyBlock,
    `## Working rules\n- Work only on this task. Do not delegate further.\n- Respect existing project conventions and verify your work when possible.\n${toolNotes.join('\n')}${toolNotes.length > 0 ? '\n' : ''}- Return a single JSON object matching the required output schema: summary, findings, changedFiles, tests, confidence, blockers. Use empty arrays when a field does not apply and do not wrap the JSON in prose.`,
  ].filter(Boolean).join('\n\n')
}

async function runWorkerTask(ctx, parent, worker, task, dependencies, signal, runtime, runUsage) {
  if (signal.aborted) throw abortReason(signal)
  const taskUsage = createUsageStats()
  let outcome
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
    const requestedTools = []
    if (task.needs_vision) requestedTools.push('analyze_image')
    if (task.needs_image_gen) requestedTools.push('generate_image')
    const tools = runtime?.toolNames === undefined
      ? requestedTools
      : requestedTools.filter(name => runtime.toolNames.includes(name))
    activation = await startActivationSerialized(ctx, runtime, {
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
    }, parent, tools, runUsage)
    if (runtime !== undefined) {
      runtime.startedChildren.add(activation.childId)
      runtime.deferredUsageChildren.add(activation.childId)
    }
    let result
    try {
      result = await activation.result
    } catch (error) {
      if (signal.aborted) throw abortReason(signal)
      if (timedOut) outcome = failedTaskResult(task, 'timed_out', `Task "${task.id}" timed out after ${Math.round(task.timeout_ms / 1000)} seconds.`)
      else outcome = failedTaskResult(task, 'failed', errorMessage(error), { code: error?.code })
      return outcome
    }
    if (signal.aborted) throw abortReason(signal)
    if (timedOut) {
      outcome = failedTaskResult(task, 'timed_out', `Task "${task.id}" timed out after ${Math.round(task.timeout_ms / 1000)} seconds.`)
      return outcome
    }
    if (result.stopReason !== 'completed') {
      outcome = failedTaskResult(task, 'failed', result.diagnostic || `Worker stopped with reason "${result.stopReason}".`)
      return outcome
    }
    outcome = completedTaskResult(task, result)
    return outcome
  } catch (error) {
    if (signal.aborted) throw abortReason(signal)
    outcome = timedOut
      ? failedTaskResult(task, 'timed_out', `Task "${task.id}" timed out after ${Math.round(task.timeout_ms / 1000)} seconds.`)
      : failedTaskResult(task, 'failed', errorMessage(error), { code: error?.code })
    return outcome
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onAbort)
    if (activation !== undefined) {
      try {
        const session = ctx.get?.('sessions')?.get?.(activation.childId)
        if (session !== undefined) {
          recordSessionUsage(taskUsage, session)
          mergeUsage(runUsage, taskUsage)
          mergeUsage(runtime?.usage, taskUsage)
          runtime?.countedChildren?.add(activation.childId)
        }
      } catch {
        // Usage accounting is best-effort; task outcomes stay authoritative.
      }
      runtime?.deferredUsageChildren?.delete(activation.childId)
      const usageSnapshot = taskUsage.worker.calls > 0 ? taskUsageSnapshot(taskUsage) : undefined
      if (outcome !== undefined && usageSnapshot !== undefined) outcome.usage = usageSnapshot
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
          results.set(task.id, skippedTaskResult(task, failedDependency, results.get(failedDependency)))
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
  const retryable = results.filter(result => result.retryable === true && result.status !== 'completed').length
  return `Completed ${counts.completed}/${results.length} tasks`
    + (counts.failed ? `, failed ${counts.failed}` : '')
    + (counts.timed_out ? `, timed out ${counts.timed_out}` : '')
    + (counts.skipped ? `, skipped ${counts.skipped}` : '')
    + (retryable ? `, retryable ${retryable}` : '')
    + '.'
}

function validateTaskCapabilities(tasks, runtime) {
  if (runtime?.toolNames === undefined) return
  for (const task of tasks) {
    if (task.needs_vision && !runtime.toolNames.includes('analyze_image')) {
      throw new Error(`Task "${task.id}" has needs_vision=true, but no vision model is configured. Configure a vision model in Settings → Models → Model roles, or remove needs_vision from this task.`)
    }
    if (task.needs_image_gen && !runtime.toolNames.includes('generate_image')) {
      throw new Error(`Task "${task.id}" has needs_image_gen=true, but no image API is configured. Configure an image API in Settings → Models → Model roles, or remove needs_image_gen from this task.`)
    }
  }
}

function boundedJsonText(value, limit = 24_000) {
  const text = JSON.stringify(value, null, 2)
  return text.length > limit ? `${text.slice(0, limit)}\n... [truncated]` : text
}

function renderBatchValue(value) {
  return [{
    type: 'text',
    text: `${executionModeResultPrefix(value?.mode, 'delegate_tasks')}\n${boundedJsonText(value)}`,
  }]
}

function delegateTasksTool(ctx, config, runtime) {
  return {
    name: 'delegate_tasks',
    timeoutMs: MISSION_TOOL_TIMEOUT_MS,
    description:
      'Start a batch of fresh worker subagents on the configured execution model, wait for them, and return their structured results together. '
      + 'Tasks may list IDs in depends_on; the plugin respects the dependency graph, runs independent tasks concurrently, passes prerequisite results into dependent task prompts, and skips tasks whose prerequisite failed. '
      + 'Each worker has its own context and normal workspace tools, not this conversation. A task may set needs_vision or needs_image_gen to whitelist analyze_image or generate_image for that worker only. '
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
              depends_on: { type: 'array', items: { type: 'string' }, description: 'Task ids that must complete successfully before this task starts; use an empty array when there are no dependencies. In batch delegation mode, list depends_on for every task before calling this tool.' },
              timeout_ms: { type: 'integer', description: `Per-task timeout in ms; defaults to the configured task timeout. Clamped to ${TASK_MIN_TIMEOUT_MS}-${TASK_MAX_TIMEOUT_MS}.` },
              needs_vision: { type: 'boolean', description: 'When true, this worker may call analyze_image. Requires a configured vision model.' },
              needs_image_gen: { type: 'boolean', description: 'When true, this worker may call generate_image. Requires a configured image API.' },
            },
          },
        },
        concurrency: { type: 'integer', description: `Optional number of independent tasks to run at once (1-${TASK_MAX_CONCURRENCY}; defaults to the configured concurrency).` },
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
      const executionMode = await requireExecutionModeAllow(ctx, runtime, parent, 'delegate_tasks')
      const normalized = normalizeConfig(config)
      const worker = normalized.roles.worker
      const limits = normalized.limits
      await verifyLlmRoute(ctx, worker, 'execution', exec.signal)
      const tasks = validateTaskGraph(args.tasks, TASK_MAX_COUNT, limits.taskTimeoutMs)
      validateTaskCapabilities(tasks, runtime)
      const runUsage = createUsageStats()
      await ensureToolCalling(ctx, runtime, worker, exec.signal, {
        role: 'worker',
        targets: [
          { stats: runUsage, role: 'worker' },
          ...(runtime === undefined ? [] : [{ stats: runtime.usage, role: 'worker' }]),
        ],
      })
      const concurrency = taskConcurrency(
        ctx,
        parent,
        readIntegerArgument(args.concurrency, 'concurrency', limits.concurrency, 1, TASK_MAX_CONCURRENCY),
      )
      const resultsMap = await runTaskGraph(
        tasks,
        (task, dependencies, signal) => runWorkerTask(ctx, parent, worker, task, dependencies, signal, runtime, runUsage),
        { signal: exec.signal, concurrency },
      )
      const results = tasks.map(task => resultsMap.get(task.id))
      return {
        mode: executionMode,
        summary: summarizeTaskResults(results),
        results,
        retryableTasks: results
          .filter(result => result.retryable === true && result.status !== 'completed')
          .map(result => result.id),
        usage: snapshotUsage(runUsage),
      }
    },
  }
}

function missionPlannerSystem(maxTasks, limits, capabilities) {
  return `You are the planning stage of the "多模型分工" (Multi-model roles) feature in DeepSeek Harness.
Break the user's goal into the smallest useful set of tasks for fresh worker subagents. Each worker has normal workspace tools (read/write files, search, run commands and tests) but does not see the user conversation.
Available optional worker tools: vision (analyze_image) = ${capabilities?.vision === true ? 'available' : 'unavailable'}; image generation (generate_image) = ${capabilities?.image === true ? 'available' : 'unavailable'}.
Return ONLY one JSON object with this exact shape:
{"summary":"short plan summary","tasks":[{"id":"short-unique-id","description":"short label","prompt":"self-contained task brief","depends_on":["optional task id"],"timeout_ms":${limits.taskTimeoutMs},"needs_vision":false,"needs_image_gen":false}]}
Rules:
- Plan 1 to ${maxTasks} tasks. Keep the plan small and concrete.
- Set depends_on only for real data dependencies: a task that needs another task's findings must list that task id.
- Independent read-only investigations should not depend on each other.
- Avoid two parallel tasks editing the same files. Prefer one writer task when correctness requires serial changes.
- Set needs_vision to true only when the task needs analyze_image and the vision tool is available. Set needs_image_gen to true only when the task needs generate_image and the image-generation tool is available.
- Every task prompt must include goal, context, relevant paths or discovery instructions, constraints, and what to verify before reporting back.
- Leave timeout_ms out unless a task needs a different timeout; the configured default is ${limits.taskTimeoutMs} ms. Workers respond with the structured output schema automatically.
- Do not include markdown fences or any text outside the JSON object.`
}

async function createMissionPlan(ctx, route, reasoningEffort, goal, maxTasks, signal, options = {}) {
  const limits = options.limits ?? normalizeLimits({})
  const capabilities = {
    vision: options.runtime?.toolNames?.includes('analyze_image') === true,
    image: options.runtime?.toolNames?.includes('generate_image') === true,
  }
  const system = missionPlannerSystem(maxTasks, limits, capabilities)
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
    }, signal, options.usage)
    try {
      const payload = parseJsonObject(text)
      const tasks = validateTaskGraph(payload.tasks, maxTasks, limits.taskTimeoutMs)
      validateTaskCapabilities(tasks, options.runtime)
      return tasks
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

async function synthesizeMission(ctx, route, reasoningEffort, goal, results, signal, usage) {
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
  }, signal, usage)
}

function runMissionTool(ctx, config, runtime) {
  return {
    name: 'run_mission',
    timeoutMs: MISSION_TOOL_TIMEOUT_MS,
    description:
      'Automatically decompose a goal with the configured primary model, run the resulting task DAG with the configured execution model and thinking effort, and synthesize the results with the primary model. '
      + 'Workers have normal workspace tools; the planner may set needs_vision or needs_image_gen on a task to whitelist analyze_image or generate_image for that worker. '
      + 'This waits for planning, all workers, and synthesis before returning the final answer plus per-task results. Prefer delegate_tasks when you want to make the plan yourself.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['goal'],
      properties: {
        goal: { type: 'string', description: 'The user goal to plan, delegate, and summarize.' },
        max_tasks: { type: 'integer', description: 'Maximum number of tasks the planner may create (1-6, default 4).' },
        concurrency: { type: 'integer', description: `Optional number of independent tasks to run at once (1-${TASK_MAX_CONCURRENCY}; defaults to the configured concurrency).` },
      },
    },
    output: {
      schema: MISSION_OUTPUT_SCHEMA,
      render: (_args, value) => {
        const tail = boundedJsonText(value.results, 24_000)
        const usage = value.usage !== undefined && value.usage !== null
          ? `\n\nUsage: ${value.usage.totalSteps} model steps, ${value.usage.total.totalTokens} tokens total (${value.usage.roles.primary.calls} primary calls, ${value.usage.roles.worker.calls} worker calls, ${value.usage.roles.vision.calls} vision calls, ${value.usage.roles.image.calls} image calls).`
          : ''
        return [{
          type: 'text',
          text: `${executionModeResultPrefix(value?.mode, 'run_mission')}\n${String(value.answer ?? '')}${usage}\n\n---\nTask results:\n${tail}`.slice(0, 36_000),
        }]
      },
    },
    async execute(raw, exec) {
      const args = requireArgumentObject(raw)
      const parent = exec.agent
      if (parent === undefined) throw new Error('run_mission requires a calling agent.')
      const executionMode = await requireExecutionModeAllow(ctx, runtime, parent, 'run_mission')
      const goal = cleanText(args.goal)
      if (goal === '') throw new Error('run_mission requires a non-empty goal.')
      if (goal.length > MISSION_MAX_GOAL_LENGTH) throw new Error(`run_mission goal is limited to ${MISSION_MAX_GOAL_LENGTH} characters.`)
      const normalized = normalizeConfig(config)
      const primary = normalized.roles.primary
      const worker = normalized.roles.worker
      const limits = normalized.limits
      await verifyLlmRoute(ctx, primary, 'primary', exec.signal)
      await verifyLlmRoute(ctx, worker, 'execution', exec.signal)
      const maxTasks = readIntegerArgument(args.max_tasks, 'max_tasks', MISSION_DEFAULT_MAX_TASKS, 1, TASK_MAX_COUNT)
      const runUsage = createUsageStats()
      await ensureToolCalling(ctx, runtime, worker, exec.signal, {
        role: 'worker',
        targets: [
          { stats: runUsage, role: 'worker' },
          ...(runtime === undefined ? [] : [{ stats: runtime.usage, role: 'worker' }]),
        ],
      })
      const concurrency = taskConcurrency(
        ctx,
        parent,
        readIntegerArgument(args.concurrency, 'concurrency', limits.concurrency, 1, TASK_MAX_CONCURRENCY),
        limits.concurrency,
      )
      const primaryEffort = selectedPrimaryReasoningEffort(parent)
      const primaryUsage = {
        role: 'primary',
        targets: [
          { stats: runUsage, role: 'primary' },
          ...(runtime === undefined ? [] : [{ stats: runtime.usage, role: 'primary' }]),
        ],
      }
      const tasks = await createMissionPlan(ctx, primary, primaryEffort, goal, maxTasks, exec.signal, {
        limits,
        usage: primaryUsage,
        runtime,
      })
      const resultsMap = await runTaskGraph(
        tasks,
        (task, dependencies, signal) => runWorkerTask(ctx, parent, worker, task, dependencies, signal, runtime, runUsage),
        { signal: exec.signal, concurrency },
      )
      const results = tasks.map(task => resultsMap.get(task.id))
      const status = results.every(result => result.status === 'completed' && result.blockers.length === 0 && result.confidence !== 'low')
        ? 'completed'
        : results.some(result => result.status === 'completed') ? 'partial' : 'failed'
      let answer
      try {
        answer = await synthesizeMission(ctx, primary, primaryEffort, goal, results, exec.signal, primaryUsage)
      } catch (error) {
        if (exec.signal.aborted) throw abortReason(exec.signal)
        answer = `${fallbackMissionAnswer(goal, results)}\n\nFinal synthesis failed: ${errorMessage(error)}`
      }
      if (!answer.trim()) answer = fallbackMissionAnswer(goal, results)
      return { mode: executionMode, status, answer: answer.slice(0, 16_000), results, usage: snapshotUsage(runUsage) }
    },
  }
}

function executionModeLabel(mode) {
  return EXECUTION_MODE_LABELS[mode] ?? EXECUTION_MODE_LABELS.auto
}

function normalizeExecutionMode(value) {
  return EXECUTION_MODES.includes(value) ? value : 'auto'
}

function executionModeRecordKey(sessionId) {
  return Buffer.from(String(sessionId)).toString('base64url')
}

function cachedExecutionMode(runtime, sessionId) {
  if (sessionId === undefined || sessionId === null) return 'auto'
  const mode = runtime?.executionModes?.get(String(sessionId))
  return mode === undefined ? 'auto' : normalizeExecutionMode(mode)
}

function executionModeAllows(mode, toolName) {
  const required = EXECUTION_MODE_TOOL[normalizeExecutionMode(mode)]
  return required === undefined || required === toolName
}

function executionModeDenialMessage(mode, toolName) {
  const normalized = normalizeExecutionMode(mode)
  const required = EXECUTION_MODE_TOOL[normalized]
  if (required === undefined) return ''
  return `当前执行模式为「${executionModeLabel(normalized)}」，只允许使用 ${required}；${toolName} 已被拒绝。请改用 ${required}，或让用户在输入框上方切换执行模式。`
}

async function executionModeDomain(ctx, runtime) {
  if (runtime === undefined) return undefined
  if (runtime.modeDomain !== undefined) return runtime.modeDomain
  if (runtime.modeDomainPromise !== undefined) return await runtime.modeDomainPromise
  const facility = ctx.get?.('storageDomain')
  if (facility === undefined || typeof facility.open !== 'function') return undefined
  runtime.modeDomainPromise = Promise.resolve()
    .then(() => facility.open(EXECUTION_MODE_DOMAIN_SPEC))
    .then(domain => {
      runtime.modeDomain = domain
      return domain
    })
    .catch(error => {
      ctx.logger?.warn?.(`[model-roles] Could not open execution mode storage: ${errorMessage(error)}`)
      runtime.modeDomainPromise = undefined
      return undefined
    })
  return await runtime.modeDomainPromise
}

async function loadExecutionMode(ctx, runtime, sessionId) {
  if (runtime === undefined || sessionId === undefined || sessionId === null || sessionId === '') return 'auto'
  const key = String(sessionId)
  if (runtime.executionModes.has(key)) return runtime.executionModes.get(key)
  if (runtime.executionModeLoads.has(key)) return await runtime.executionModeLoads.get(key)
  const task = (async () => {
    const domain = await executionModeDomain(ctx, runtime)
    if (domain === undefined) return 'auto'
    let mode = 'auto'
    try {
      const record = domain.table('session_modes').get(executionModeRecordKey(key))
      if (record !== undefined && record !== null) mode = normalizeExecutionMode(record.mode)
    } catch (error) {
      ctx.logger?.warn?.(`[model-roles] Could not read the saved execution mode: ${errorMessage(error)}`)
    }
    runtime.executionModes.set(key, mode)
    return mode
  })()
  runtime.executionModeLoads.set(key, task)
  try {
    return await task
  } finally {
    runtime.executionModeLoads.delete(key)
  }
}

async function saveExecutionMode(ctx, runtime, sessionId, mode) {
  if (!EXECUTION_MODES.includes(mode)) {
    throw httpError(400, `Unsupported execution mode: ${String(mode)}.`, 'invalid_execution_mode')
  }
  const normalized = normalizeExecutionMode(mode)
  const domain = await executionModeDomain(ctx, runtime)
  if (domain !== undefined) {
    try {
      await domain.table('session_modes').put(executionModeRecordKey(sessionId), { mode: normalized })
    } catch (error) {
      throw httpError(503, `Could not save the execution mode: ${errorMessage(error)}`, 'execution_mode_storage_failed')
    }
  }
  runtime.executionModes.set(String(sessionId), normalized)
  return normalized
}

async function requireExecutionModeAllow(ctx, runtime, agent, toolName) {
  const mode = await loadExecutionMode(ctx, runtime, agent?.id)
  if (!executionModeAllows(mode, toolName)) {
    throw new Error(executionModeDenialMessage(mode, toolName))
  }
  return mode
}

function executionModeSystemPrompt(mode) {
  const normalized = normalizeExecutionMode(mode)
  const label = executionModeLabel(normalized)
  if (normalized === 'single') {
    return `[多模型分工执行模式]\n本会话当前执行模式：${label}（持续生效，直到用户切换）。\n后续每次委派都必须使用 delegate_task；不得调用 delegate_tasks 或 run_mission，它们会被拒绝。切换模式前已经开始的委派不会被打断。`
  }
  if (normalized === 'batch') {
    return `[多模型分工执行模式]\n本会话当前执行模式：${label}（持续生效，直到用户切换）。\n后续每次委派都必须使用 delegate_tasks；调用前先列出任务列表和每个任务的 depends_on（没有依赖时为空数组），再调用该工具。不得调用 delegate_task 或 run_mission，它们会被拒绝。`
  }
  if (normalized === 'mission') {
    return `[多模型分工执行模式]\n本会话当前执行模式：${label}（持续生效，直到用户切换）。\n后续每次委派都必须使用 run_mission，由它内部规划 DAG；不得拆成 delegate_task 或 delegate_tasks，它们会被拒绝。`
  }
  return `[多模型分工执行模式]\n本会话当前执行模式：自动（持续生效，直到用户切换）。\n你可以根据任务自行选择 delegate_task、delegate_tasks 或 run_mission。每次委派结果开头会回显本次模式；自动模式还会回显实际使用的工具。`
}

function annotateExecutionModeTool(tool, mode) {
  if (tool === null || tool === undefined || !DELEGATION_TOOL_NAMES.includes(tool.name)) return tool
  const normalized = normalizeExecutionMode(mode)
  const label = executionModeLabel(normalized)
  const required = EXECUTION_MODE_TOOL[normalized]
  let note
  if (normalized === 'auto') note = '当前为自动模式：本工具可自由选择。'
  else if (required === tool.name) {
    note = normalized === 'batch'
      ? `当前模式「${label}」允许调用本工具；调用前先列出任务列表和每个任务的 depends_on（没有依赖时为空数组）。`
      : `当前模式「${label}」允许调用本工具。`
  }
  else note = `当前模式「${label}」不允许调用本工具；请改用 ${required}，否则调用会被拒绝。`
  return { ...tool, description: `${tool.description}\n\n[当前执行模式：${label}。${note}]` }
}

function appendExecutionModePrompt(system, mode) {
  const extra = executionModeSystemPrompt(mode)
  return typeof system === 'string' && system !== '' ? `${system}\n\n${extra}` : extra
}

function executionModeResultPrefix(mode, toolName) {
  const normalized = normalizeExecutionMode(mode)
  return normalized === 'auto'
    ? `本次模式：${executionModeLabel(normalized)}（实际工具：${toolName}）`
    : `本次模式：${executionModeLabel(normalized)}`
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

function createVirtualAdapter(ctx, config, runtime) {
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
      let usageBlock
      let executionMode = 'auto'
      if (options.sessionId !== undefined && options.sessionId !== null) {
        try {
          executionMode = await loadExecutionMode(ctx, runtime, options.sessionId)
        } catch (error) {
          ctx.logger?.warn?.(`[model-roles] Could not resolve the execution mode: ${errorMessage(error)}`)
        }
      }
      const upstreamOptions = {
        ...options,
        provider: primary.provider,
        model: primary.model,
        system: appendExecutionModePrompt(options.system, executionMode),
      }
      if (Array.isArray(options.tools)) {
        upstreamOptions.tools = options.tools.map(tool => annotateExecutionModeTool(tool, executionMode))
      }
      try {
        for await (const chunk of ctx.llm.stream(upstreamOptions)) {
          if (chunk?.type === 'usage') usageBlock = chunk.usage
          yield chunk
        }
      } finally {
        recordStreamCallUsage(
          runtime === undefined ? undefined : { stats: runtime.usage, role: 'primary' },
          { provider: primary.provider, model: primary.model },
          usageBlock,
        )
      }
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
  const runtime = {
    usage: createUsageStats(),
    probeCache: new Map(),
    analysisCaches: new Map(),
    agentUsageSinks: new Map(),
    workerAllowances: new Map(),
    pendingWorkerStarts: [],
    startLock: Promise.resolve(),
    resumeCandidates: new Set(),
    dismissedResume: new Set(),
    startedChildren: new Set(),
    deferredUsageChildren: new Set(),
    countedChildren: new Set(),
    toolNames: [],
    executionModes: new Map(),
    executionModeLoads: new Map(),
    modeDomain: undefined,
    modeDomainPromise: undefined,
  }
  const normalizedConfig = normalizeConfig(config)
  const roles = normalizedConfig.roles
  const definitions = []
  if (roles.worker.provider && roles.worker.model) {
    definitions.push(delegateTaskTool(ctx, config, runtime))
    definitions.push(delegateTasksTool(ctx, config, runtime))
    definitions.push(runMissionTool(ctx, config, runtime))
  }
  if (roles.vision.provider && roles.vision.model) {
    definitions.push(analyzeImageTool(ctx, config, runtime))
  }
  const imageProvider = normalizedConfig.imageProviders
    .find(provider => provider.id === roles.image.providerId)
  if (imageProvider !== undefined && imageProvider.model === roles.image.model) {
    definitions.push(generateImageTool(ctx, config, runtime))
  }
  const toolNames = definitions.map(definition => definition.name)
  runtime.toolNames = [...toolNames]
  const adapter = createVirtualAdapter(ctx, config, runtime)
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
      const allowed = runtime.workerAllowances.get(execution.agent?.id)
      if (allowed?.has(execution.name)) return undefined
      if (!isVirtualModelSelection(currentModelSelection(execution.agent))) {
        return `This tool is available only when this chat uses the "${VIRTUAL_MODEL_NAME}" model. Select it in the model picker first.`
      }
      if (DELEGATION_TOOL_NAMES.includes(execution.name)) {
        const mode = cachedExecutionMode(runtime, execution.agent?.id)
        if (!executionModeAllows(mode, execution.name)) {
          return executionModeDenialMessage(mode, execution.name)
        }
      }
      return undefined
    })
    const disposeRoute = ctx.webServer.register({
      kind: 'prefix',
      path: API_PREFIX,
      handler: (req, res) => handleApi(ctx, config, runtime, req, res),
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
    runtime.workerAllowances.clear()
    runtime.agentUsageSinks.clear()
    runtime.pendingWorkerStarts.length = 0
    runtime.startedChildren.clear()
    runtime.deferredUsageChildren.clear()
    runtime.countedChildren.clear()
    const modeDomainPromise = runtime.modeDomainPromise
    if (modeDomainPromise !== undefined) {
      void modeDomainPromise.then(domain => domain?.close?.()).catch(() => {})
    }
  })

  for (const agent of ctx.agents.list()) {
    setToolsEnabled(agent, isVirtualModelSelection(currentModelSelection(agent)))
    if (agent?.session?.header?.parentSession === undefined) {
      void loadExecutionMode(ctx, runtime, agent.id).catch(error => {
        ctx.logger?.warn?.(`[model-roles] Could not load the execution mode: ${errorMessage(error)}`)
      })
    }
  }
  ctx.on('agent/created', ({ agent, source }) => {
    const parentSession = agent?.session?.header?.parentSession
    const selection = currentModelSelection(agent)
    const pendingIndex = parentSession === undefined
      ? -1
      : runtime.pendingWorkerStarts.findIndex(pending =>
        pending.parentId === parentSession
        && pending.provider === (selection?.provider ?? '')
        && pending.model === (selection?.model ?? ''))
    if (pendingIndex >= 0) {
      const [pending] = runtime.pendingWorkerStarts.splice(pendingIndex, 1)
      runtime.workerAllowances.set(agent.id, new Set(pending.tools))
      if (pending.usageSink !== undefined) runtime.agentUsageSinks.set(agent.id, pending.usageSink)
      const denied = toolNames.filter(name => !pending.tools.includes(name))
      if (denied.length > 0) {
        try {
          const dispose = agent.ctx.effect(() => agent.ctx.tools.restrict({ deny: denied }))
          restrictions.set(agent.id, dispose)
        } catch (error) {
          ctx.logger?.warn?.(`[model-roles] Could not restrict worker tools for Session ${agent.id}: ${errorMessage(error)}`)
        }
      }
    } else {
      setToolsEnabled(agent, isVirtualModelSelection(selection))
    }
    if (parentSession === undefined) {
      void loadExecutionMode(ctx, runtime, agent.id).catch(error => {
        ctx.logger?.warn?.(`[model-roles] Could not load the execution mode: ${errorMessage(error)}`)
      })
    }
    if (source === 'resume' && parentSession === undefined) runtime.resumeCandidates.add(agent.id)
  })
  ctx.on('agent/disposed', ({ agent }) => {
    restrictions.delete(agent.id)
    runtime.workerAllowances.delete(agent.id)
    runtime.agentUsageSinks.delete(agent.id)
    runtime.resumeCandidates.delete(agent.id)
    runtime.dismissedResume.delete(agent.id)
    runtime.startedChildren.delete(agent.id)
    runtime.deferredUsageChildren.delete(agent.id)
    runtime.countedChildren.delete(agent.id)
  })
  ctx.on('session/disposed', session => {
    runtime.analysisCaches.delete(String(session.id))
  })
  ctx.on('subagent/end', info => {
    const childId = info?.id
    if (childId === undefined || !runtime.startedChildren.has(childId)) return
    runtime.startedChildren.delete(childId)
    if (runtime.deferredUsageChildren.has(childId) || runtime.countedChildren.has(childId)) return
    try {
      const session = ctx.get?.('sessions')?.get?.(childId) ?? ctx.agents?.get?.(childId)?.session
      if (session !== undefined) {
        recordSessionUsage(runtime.usage, session)
        runtime.countedChildren.add(childId)
      }
    } catch {
      // Usage accounting is best-effort; worker execution is unaffected.
    }
  })
  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'model/selection') return
    const selection = event.data
    const agent = ctx.agents.get(session.id)
    if (agent !== undefined) setToolsEnabled(agent, isVirtualModelSelection(selection))
    if (isVirtualModelSelection(selection)) {
      runtime.resumeCandidates.delete(session.id)
      runtime.dismissedResume.delete(session.id)
      void loadExecutionMode(ctx, runtime, session.id).catch(error => {
        ctx.logger?.warn?.(`[model-roles] Could not load the execution mode: ${errorMessage(error)}`)
      })
    }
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
  ensureToolCalling,
  classifyFailure,
  normalizeLimits,
  createUsageStats,
  addUsage,
  snapshotUsage,
  recordSessionUsage,
  sessionModelHistory,
}
