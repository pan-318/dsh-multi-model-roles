window.__ModuleLoader__.load({
  id: 'dsh-multi-model-roles',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'model-roles.footer'
    const API = '/model-roles/api'

    const STRINGS = {
      en: {
        title: 'Model roles',
        subtitle: 'Choose the models used by the optional Multi-model roles model, and manage image-generation APIs. It appears in the model list like any other model; normal chats can stay single-model.',
        badge: 'Reuses DSH models + credentials',
        refresh: 'Refresh',
        loading: 'Loading model roles…',
        loadError: 'Could not load model roles.',
        retry: 'Retry',
        saving: 'Saving…',
        refreshing: 'Refreshing…',
        removing: 'Removing…',
        testingConnection: 'Testing…',
        unsavedRoles: 'Unsaved changes',
        saveRoles: 'Save role and task settings',
        savedRoles: 'Role and task settings saved.',
        workerToolUnsupported: 'DSH model metadata says this model does not support tool calling. Choose another execution model.',
        limitsTitle: 'Task orchestration',
        limitsHelp: 'Defaults for batch and mission delegation. A tool call may override concurrency, and a task may override its timeout.',
        concurrencyLabel: 'Parallel tasks',
        concurrencyHelp: 'Number of independent worker tasks that may run at once (1-6).',
        timeoutLabel: 'Task timeout (seconds)',
        timeoutHelp: 'Default timeout for each worker task (10-1800 seconds).',
        usageTitle: 'Usage in this DSH process',
        usageHelp: 'Calls and tokens recorded by this plugin since DSH started. Token counts use provider-reported usage when available; image APIs report calls only.',
        usagePrimary: 'Primary planning / synthesis',
        usageWorker: 'Execution workers',
        usageVision: 'Vision',
        usageImage: 'Image generation',
        usageCalls: '{calls} calls',
        usageTokens: '{tokens} tokens',
        usageTotals: 'Total: {calls} calls, {tokens} tokens',
        dockNoPrimary: 'Multi-model roles is selected, but no primary model is configured. Choose one to start using this mode.',
        dockGoSettings: 'Set primary model',
        dockPrimaryPlaceholder: 'Choose a primary model',
        dockSavePrimary: 'Save primary model',
        dockPrimarySaved: 'Primary model saved.',
        dockResumePrompt: 'This session previously used Multi-model roles. Restore it?',
        dockResume: 'Restore',
        dockDismiss: 'Not now',
        dockCancel: 'Cancel',
        dockLoading: 'Checking multi-model roles...',
        execModeLabel: 'Execution mode',
        execMode_auto: 'Auto',
        execMode_single: 'Single task',
        execMode_batch: 'Batch delegation',
        execMode_mission: 'Mission mode',
        execModeLoading: 'Loading…',
        execMode_autoHelp: 'The primary model chooses delegate_task, delegate_tasks, or run_mission.',
        execMode_singleHelp: 'Only delegate_task is allowed; delegate_tasks and run_mission are rejected.',
        execMode_batchHelp: 'Only delegate_tasks is allowed; list the tasks and depends_on first.',
        execMode_missionHelp: 'Only run_mission is allowed; it plans the DAG internally.',
        testCostNote: 'Sends a real request and may cost a small amount.',
        primaryLabel: 'Primary model',
        primaryHelp: 'Used for planning and acceptance when this chat selects Multi-model roles in the model picker. A primary model is required.',
        workerLabel: 'Execution model',
        workerHelp: 'Used by delegate_task, delegate_tasks, and run_mission when selected. Leave unset to disable delegation. Choose an economical model that supports tool calling; the plugin probes this ability once before the first delegation and reports unsupported models.',
        visionLabel: 'Vision model',
        visionHelp: 'Used by analyze_image when selected. Any configured model can be chosen; if the model does not support image input, the call will fail. Leave unset to disable analyze_image.',
        imageLabel: 'Image model',
        imageHelp: 'Used by generate_image when selected. Leave unset to disable image generation.',
        selectPrimary: 'Select a primary model',
        noWorkerOption: 'No model — the primary model handles the work',
        noVisionOption: 'No model — do not use analyze_image',
        noImageOption: 'No model — do not use generate_image',
        reasoningLabel: 'Thinking effort',
        reasoningDefault: 'Model default',
        reasoningHelp: 'Optional. Leave as Model default to let the chosen model decide.',
        reasoningUnavailable: 'This model does not declare any thinking-effort options.',
        optionalRolesNote: 'Execution, vision, and image models are optional. Unselected roles provide no extra tools; the primary model works directly. With all three unset, only the primary model is used.',
        catalogFailures: '{count} model provider(s) could not be listed. The remaining choices are shown.',
        imageApisTitle: 'Image APIs',
        imageApisHelp: 'Image API types: OpenAI Images appends /images/generations to the Base URL; Custom vendor uses the exact endpoint URL; ComfyUI runs a workflow JSON on a ComfyUI server. Non-ComfyUI APIs can send JSON or multipart requests, use optional async task polling, and accept optional reference images. Responses may use common shapes such as data[0].b64_json, data[0].url, data[0].image, images[0], output arrays, or a direct image body. API keys are stored in DSH’s credential store and are never shown again.',
        testHint: 'Test connection sends one real image-generation request (including async polling or a ComfyUI workflow when configured) and validates the returned image. Nothing is saved, and the request may incur a small charge.',
        testConnection: 'Test connection',
        testSucceeded: 'Connection works: generated {mediaType} image ({bytes} bytes) in {seconds}s. The test image was not saved.',
        testFailed: 'Connection failed ({stage}): {message}',
        stageNetwork: 'network unreachable',
        stageAuth: 'authentication failed',
        stageProtocol: 'endpoint or protocol mismatch',
        stageFormat: 'response format mismatch',
        stageTimeout: 'request timed out',
        stageApi: 'provider returned an error',
        stageConfig: 'incomplete configuration',
        stageDownload: 'image download failed',
        stageUnknown: 'request failed',
        noProviders: 'No image APIs configured.',
        keyReady: 'API key stored',
        keyMissing: 'No API key set',
        edit: 'Edit',
        remove: 'Remove',
        addTitle: 'Add an image API',
        editTitle: 'Edit image API',
        fieldName: 'Display name',
        fieldNamePlaceholder: 'OpenAI Images',
        fieldType: 'API type',
        typeOpenAi: 'OpenAI Images',
        typeCustom: 'Custom vendor',
        typeComfy: 'ComfyUI',
        fieldBaseUrl: 'Base URL',
        fieldBaseUrlPlaceholder: 'https://api.openai.com/v1',
        fieldModel: 'Model name',
        fieldModelPlaceholder: 'gpt-image-1',
        fieldEndpoint: 'Endpoint URL',
        fieldEndpointPlaceholder: 'https://api.example.com/v1/images/generate',
        fieldAuthHeader: 'Auth header name',
        fieldAuthHeaderHelp: 'For example Authorization or X-API-Key.',
        fieldAuthPrefix: 'Key prefix',
        fieldAuthPrefixHelp: 'Text placed before the key, for example “Bearer”. Leave empty to send the key alone.',
        fieldKey: 'API key',
        fieldKeyPlaceholder: 'Enter API key',
        fieldKeyKeep: 'Leave empty to keep the stored key',
        fieldKeyOptional: 'Optional for local endpoints without authentication',
        saveImage: 'Add image API',
        saveImageEdit: 'Save changes',
        cancelEdit: 'Cancel',
        typeOpenAiHelp: 'Uses Base URL + /images/generations. The request format, async polling, and reference image options below apply.',
        typeCustomHelp: 'Uses the exact endpoint URL with the selected request format and auth header.',
        typeComfyHelp: 'Runs the workflow JSON below on a ComfyUI server through its HTTP API.',
        fieldComfyBaseUrl: 'ComfyUI address',
        fieldComfyBaseUrlPlaceholder: 'http://127.0.0.1:8188',
        fieldComfyBaseUrlHelp: 'Root address of the ComfyUI server; the plugin calls /prompt, /history, /view, and /upload/image.',
        fieldRequestFormat: 'Request format',
        requestJson: 'JSON',
        requestMultipart: 'multipart/form-data',
        fieldAsync: 'Async task polling',
        fieldAsyncHelp: 'Treat the submit response as a task id and poll the poll URL until an image is returned or the wait times out.',
        fieldPollUrl: 'Poll URL template',
        fieldPollUrlPlaceholder: 'https://api.example.com/tasks/{taskId}',
        fieldPollUrlHelp: 'Use {taskId} where the task id belongs, for example https://api.example.com/tasks/{taskId}.',
        fieldPollInterval: 'Polling interval (seconds)',
        fieldPollIntervalHelp: 'Time to wait between polls (0.25-300 seconds).',
        fieldPollTimeout: 'Maximum wait (seconds)',
        fieldPollTimeoutHelp: 'Stop waiting after this many seconds (1-3600 seconds).',
        fieldReferenceSupport: 'Support reference images (image-to-image)',
        fieldReferenceSupportHelp: 'When enabled, generate_image accepts reference_image and mask. Multipart sends them as image and mask file fields; JSON sends them as data URLs.',
        fieldComfyWorkflow: 'Workflow JSON',
        fieldComfyWorkflowHelp: 'Paste the ComfyUI workflow in API format (exported with “Save (API Format)”). Use node ids as object keys.',
        fieldComfyWorkflowPlaceholder: '{"6": {"class_type": "CLIPTextEncode", "inputs": {"text": ""}}}',
        fieldPromptPath: 'Prompt injection path',
        fieldPromptPathPlaceholder: '6.inputs.text',
        fieldPromptPathHelp: 'Dotted path to the prompt input, for example 6.inputs.text.',
        fieldNegativePath: 'Negative prompt path (optional)',
        fieldNegativePathHelp: 'Dotted path that receives generate_image.negative_prompt. Leave empty if the workflow has no negative prompt input.',
        fieldOutputNode: 'Output node ID (optional)',
        fieldOutputNodePlaceholder: '9',
        fieldOutputNodeHelp: 'Node whose images are used as the result. Leave empty to use the first output node that returns an image.',
        fieldImagePath: 'Reference image workflow path (optional)',
        fieldImagePathHelp: 'Dotted path that receives the uploaded reference image filename. generate_image then uploads reference_image to /upload/image and injects the name here.',
        fieldMaskPath: 'Mask workflow path (optional)',
        fieldMaskPathHelp: 'Dotted path that receives the uploaded mask filename. generate_image then uploads mask to /upload/image and injects the name here.',
        unavailableOption: 'Unavailable — clear selection',
        savedImage: 'Image API saved.',
        removedImage: 'Image API removed.',
        confirmRemove: 'Remove image API “{name}”? Its stored key will also be removed.',
        errMissingLabel: 'Enter a display name for the image API.',
        errMissingModel: 'Enter a model name.',
        errMissingBaseUrl: 'Enter a Base URL, endpoint URL, or ComfyUI address.',
        errInvalidBaseUrl: 'Enter a valid http(s) URL.',
        errUrlProtocol: 'The URL must use http or https.',
        errUrlCredentials: 'Do not put credentials in the URL. Enter the API key separately.',
        errLabelTooLong: 'The display name is too long.',
        errModelTooLong: 'The model name is too long.',
        errUnsupportedType: 'The selected image API type is not supported.',
        errUnsupportedReasoning: 'The selected thinking effort is not supported by this model. Choose another effort.',
        errUnsupportedToolCalling: 'The selected execution model does not support tool calling. Choose another model.',
        errInvalidLimits: 'Enter a whole number for concurrency (1-6) and timeout (10-1800 seconds).',
        errInvalidAuthHeader: 'The auth header name is invalid. Use a header name such as Authorization or X-API-Key.',
        errInvalidAuthPrefix: 'The key prefix must be at most 40 characters and contain no line breaks.',
        errInvalidKey: 'The API key contains invalid characters.',
        errEmptyKey: 'Enter an API key first.',
        errIncompleteRole: 'Choose both a provider and a model, or clear the role.',
        errModelNotFound: 'That model is no longer in the DSH model catalog. Choose another.',
        errImageIncomplete: 'Choose an image API and save role assignments, or clear the image role.',
        errImageProviderMissing: 'That image API no longer exists. Choose another.',
        errImageStale: 'The image model changed. Choose the image API again.',
        errConfigUnavailable: 'This profile cannot save plugin configuration.',
        errBadJson: 'The request was not valid JSON.',
        errTooLarge: 'The request was too large.',
        errProviderNotFound: 'That image API no longer exists.',
        errTooManyImages: 'At most 30 image APIs can be configured.',
        errMissingWorkflow: 'Paste a ComfyUI workflow JSON.',
        errInvalidWorkflow: 'The workflow JSON is not valid JSON or is not an object keyed by node id.',
        errWorkflowTooLarge: 'The workflow JSON is too large (at most 256 KB).',
        errMissingPromptPath: 'Enter the prompt injection path for the ComfyUI workflow.',
        errInvalidPromptPath: 'The prompt injection path is invalid. Use a dotted path such as 6.inputs.text.',
        errPromptPathNotFound: 'The prompt injection path does not exist in the workflow.',
        errInvalidWorkflowPath: 'The workflow path is invalid. Use a dotted path such as 6.inputs.text.',
        errWorkflowPathNotFound: 'A configured workflow path does not exist in the workflow.',
        errOutputNodeNotFound: 'The output node ID does not exist in the workflow.',
        errUnsupportedRequestFormat: 'The selected request format is not supported.',
        errMissingPollUrl: 'Enter a poll URL template when async polling is enabled.',
        errInvalidPollUrl: 'The poll URL template must be a valid http(s) URL containing {taskId}.',
        errInvalidPollInterval: 'Polling interval must be between 0.25 and 300 seconds.',
        errInvalidPollTimeout: 'Maximum wait must be between 1 and 3600 seconds.',
        errInvalidExecutionMode: 'The selected execution mode is not supported.',
        errExecutionModeStorageFailed: 'Could not save the execution mode. Try again.',
        errMissingSessionId: 'The session id is missing. Reload the page.',
        errBadResponse: 'The plugin returned an unexpected response.',
        errNetwork: 'Could not reach the DSH host.',
        errGeneric: 'The operation failed. Check the plugin logs for details.',
      },
      zh: {
        title: '多模型分工',
        subtitle: '配置可选的「多模型分工」模型所使用的模型，并管理生图 API；它和普通模型一样出现在模型列表中，平时仍可使用单个模型。',
        badge: '复用 DSH 模型与凭证',
        refresh: '刷新',
        loading: '正在加载模型角色…',
        loadError: '无法加载模型角色。',
        retry: '重试',
        saving: '正在保存…',
        refreshing: '正在刷新…',
        removing: '正在移除…',
        testingConnection: '测试中…',
        unsavedRoles: '有未保存的更改',
        saveRoles: '保存角色与任务设置',
        savedRoles: '角色与任务设置已保存。',
        workerToolUnsupported: 'DSH 模型元数据声明该模型不支持工具调用，请更换执行模型。',
        limitsTitle: '任务编排',
        limitsHelp: '批量委派和任务模式的默认值；工具调用可覆盖并发数，单个任务可覆盖超时。',
        concurrencyLabel: '并行任务数',
        concurrencyHelp: '同时运行的无依赖任务数（1-6）。',
        timeoutLabel: '单任务超时（秒）',
        timeoutHelp: '每个执行子任务的默认超时（10-1800 秒）。',
        usageTitle: '本次 DSH 进程的用量',
        usageHelp: '插件自 DSH 启动以来累计的调用次数和 Token；Token 来自服务商用量，生图接口只统计调用次数。',
        usagePrimary: '主力规划 / 汇总',
        usageWorker: '执行子代理',
        usageVision: '识图',
        usageImage: '生图',
        usageCalls: '{calls} 次调用',
        usageTokens: '{tokens} Token',
        usageTotals: '合计：{calls} 次调用，{tokens} Token',
        dockNoPrimary: '当前已选择「多模型分工」，但还没有配置主力模型。选择主力模型后即可使用此模式。',
        dockGoSettings: '去设置主力模型',
        dockPrimaryPlaceholder: '选择主力模型',
        dockSavePrimary: '保存主力模型',
        dockPrimarySaved: '主力模型已保存。',
        dockResumePrompt: '该会话此前使用多模型分工，是否恢复？',
        dockResume: '恢复',
        dockDismiss: '暂不',
        dockCancel: '取消',
        dockLoading: '正在检查多模型分工…',
        execModeLabel: '执行模式',
        execMode_auto: '自动',
        execMode_single: '单任务',
        execMode_batch: '批量委派',
        execMode_mission: '任务模式',
        execModeLoading: '加载中…',
        execMode_autoHelp: '主力模型自行选择 delegate_task、delegate_tasks 或 run_mission。',
        execMode_singleHelp: '只允许 delegate_task；delegate_tasks 和 run_mission 会被拒绝。',
        execMode_batchHelp: '只允许 delegate_tasks；调用前先列出任务列表和 depends_on。',
        execMode_missionHelp: '只允许 run_mission；由它内部规划任务 DAG。',
        testCostNote: '将发送真实请求，可能产生少量费用。',
        primaryLabel: '主力模型',
        primaryHelp: '当对话在模型列表中选择「多模型分工」时，用这个模型规划和验收。必须选择主力模型。',
        workerLabel: '执行模型',
        workerHelp: '选择后供 delegate_task、delegate_tasks 和 run_mission 使用；不选择则不启用委托工具。建议选择支持工具调用的经济型模型；插件会在首次委派前探测一次工具调用能力，不支持时会明确提示。',
        visionLabel: '识图模型',
        visionHelp: '选择后供 analyze_image 使用，可选择任意已配置模型；如果所选模型不支持识图，调用时会失败。不选择则不启用识图工具。',
        imageLabel: '生图模型',
        imageHelp: '选择后供 generate_image 使用；不选择则不启用生图工具。',
        selectPrimary: '选择主力模型',
        noWorkerOption: '不选择模型（由主力模型直接处理）',
        noVisionOption: '不选择模型（不启用识图工具）',
        noImageOption: '不选择模型（不启用生图）',
        reasoningLabel: '思考强度',
        reasoningDefault: '使用模型默认',
        reasoningHelp: '可选。保持「使用模型默认」时由所选模型自行决定。',
        reasoningUnavailable: '该模型未声明思考强度选项。',
        optionalRolesNote: '执行、识图、生图模型都是可选项。不选择时不提供对应工具，由主力模型直接工作；三个都不选时只使用主力模型。',
        catalogFailures: '有 {count} 个模型供应商未能列出，当前显示其余可用选项。',
        imageApisTitle: '生图 API',
        imageApisHelp: '支持三种接口类型：OpenAI Images 会在 Base URL 后追加 /images/generations；自定义厂家直接使用填写的完整接口地址；ComfyUI 在 ComfyUI 服务器上运行工作流 JSON。非 ComfyUI 接口可发送 JSON 或 multipart 请求、使用可选的异步任务轮询，并支持可选的参考图。响应兼容 data[0].b64_json、data[0].url、data[0].image、images[0]、output 数组等常见格式，也支持直接返回图片。API Key 存入 DSH 凭证存储，保存后不再显示。',
        testHint: '「测试连接」会实际发送一次生图请求（配置了异步轮询或 ComfyUI 时也会等待生成完成）并检查返回图片，不会保存到工作区，可能产生少量费用。',
        testConnection: '测试连接',
        testSucceeded: '连接成功：已生成 {mediaType} 图片（{bytes} 字节），耗时 {seconds} 秒。测试图片未保存。',
        testFailed: '连接失败（{stage}）：{message}',
        stageNetwork: '网络不通',
        stageAuth: '鉴权失败',
        stageProtocol: '接口或协议不匹配',
        stageFormat: '返回格式不符',
        stageTimeout: '请求超时',
        stageApi: '服务商返回错误',
        stageConfig: '配置不完整',
        stageDownload: '图片下载失败',
        stageUnknown: '请求失败',
        noProviders: '尚未配置生图 API。',
        keyReady: '已存 API Key',
        keyMissing: '未设置 API Key',
        edit: '编辑',
        remove: '移除',
        addTitle: '添加生图 API',
        editTitle: '编辑生图 API',
        fieldName: '显示名称',
        fieldNamePlaceholder: 'OpenAI Images',
        fieldType: '接口类型',
        typeOpenAi: 'OpenAI Images',
        typeCustom: '自定义厂家',
        typeComfy: 'ComfyUI',
        fieldBaseUrl: 'Base URL',
        fieldBaseUrlPlaceholder: 'https://api.openai.com/v1',
        fieldModel: '模型名',
        fieldModelPlaceholder: 'gpt-image-1',
        fieldEndpoint: '接口地址',
        fieldEndpointPlaceholder: 'https://api.example.com/v1/images/generate',
        fieldAuthHeader: '认证请求头',
        fieldAuthHeaderHelp: '例如 Authorization 或 X-API-Key。',
        fieldAuthPrefix: 'Key 前缀',
        fieldAuthPrefixHelp: '自动加在 Key 前面的文字，例如 Bearer；留空则直接发送 Key。',
        fieldKey: 'API Key',
        fieldKeyPlaceholder: '输入 API Key',
        fieldKeyKeep: '留空则保留已保存的 Key',
        fieldKeyOptional: '本地无鉴权接口可不填',
        saveImage: '添加生图 API',
        saveImageEdit: '保存修改',
        cancelEdit: '取消',
        typeOpenAiHelp: '在 Base URL 后追加 /images/generations；下方的请求格式、异步轮询和参考图选项同样适用。',
        typeCustomHelp: '使用填写的完整接口地址，并采用所选的请求格式和认证请求头。',
        typeComfyHelp: '在 ComfyUI 服务器上通过 HTTP 接口运行下方的工作流 JSON。',
        fieldComfyBaseUrl: 'ComfyUI 地址',
        fieldComfyBaseUrlPlaceholder: 'http://127.0.0.1:8188',
        fieldComfyBaseUrlHelp: 'ComfyUI 服务器的根地址；插件会调用 /prompt、/history、/view 和 /upload/image。',
        fieldRequestFormat: '请求格式',
        requestJson: 'JSON',
        requestMultipart: 'multipart/form-data',
        fieldAsync: '异步任务轮询',
        fieldAsyncHelp: '把提交响应当作任务 id，按轮询地址查询，直到返回图片或等待超时。',
        fieldPollUrl: '轮询地址模板',
        fieldPollUrlPlaceholder: 'https://api.example.com/tasks/{taskId}',
        fieldPollUrlHelp: '在任务 id 的位置写 {taskId}，例如 https://api.example.com/tasks/{taskId}。',
        fieldPollInterval: '轮询间隔（秒）',
        fieldPollIntervalHelp: '两次轮询之间的等待时间（0.25-300 秒）。',
        fieldPollTimeout: '最长等待（秒）',
        fieldPollTimeoutHelp: '超过这个时间后停止等待（1-3600 秒）。',
        fieldReferenceSupport: '支持参考图（图生图）',
        fieldReferenceSupportHelp: '启用后，generate_image 可以接收 reference_image 和 mask。multipart 以 image、mask 文件字段发送；JSON 以 data URL 发送。',
        fieldComfyWorkflow: '工作流 JSON',
        fieldComfyWorkflowHelp: '粘贴 API 格式的 ComfyUI 工作流（用「Save (API Format)」导出），节点 id 作为对象键。',
        fieldComfyWorkflowPlaceholder: '{"6": {"class_type": "CLIPTextEncode", "inputs": {"text": ""}}}',
        fieldPromptPath: '提示词注入路径',
        fieldPromptPathPlaceholder: '6.inputs.text',
        fieldPromptPathHelp: '提示词输入位置的路径，例如 6.inputs.text。',
        fieldNegativePath: '负面提示词路径（可选）',
        fieldNegativePathHelp: '接收 generate_image.negative_prompt 的路径；工作流没有负面提示词输入时留空。',
        fieldOutputNode: '输出节点 ID（可选）',
        fieldOutputNodePlaceholder: '9',
        fieldOutputNodeHelp: '使用该节点输出的图片；留空则使用第一个返回图片的输出节点。',
        fieldImagePath: '参考图工作流路径（可选）',
        fieldImagePathHelp: '接收上传后的参考图文件名的路径；generate_image 会先把 reference_image 上传到 /upload/image，再把文件名写入这里。',
        fieldMaskPath: '蒙版工作流路径（可选）',
        fieldMaskPathHelp: '接收上传后的蒙版文件名的路径；generate_image 会先把 mask 上传到 /upload/image，再把文件名写入这里。',
        unavailableOption: '当前不可用 — 清除选择',
        savedImage: '生图 API 已保存。',
        removedImage: '生图 API 已移除。',
        confirmRemove: '移除生图 API「{name}」？已保存的 Key 也会一并删除。',
        errMissingLabel: '请填写生图 API 的显示名称。',
        errMissingModel: '请填写模型名。',
        errMissingBaseUrl: '请填写 Base URL、生图接口地址或 ComfyUI 地址。',
        errInvalidBaseUrl: '请输入有效的 http(s) 网址。',
        errUrlProtocol: '网址必须使用 http 或 https。',
        errUrlCredentials: '请不要把凭证写进网址，请另行填写 API Key。',
        errLabelTooLong: '显示名称过长。',
        errModelTooLong: '模型名过长。',
        errUnsupportedType: '所选生图接口类型不受支持。',
        errUnsupportedReasoning: '所选思考强度不被该模型支持，请重新选择。',
        errUnsupportedToolCalling: '所选执行模型不支持工具调用，请更换模型。',
        errInvalidLimits: '并发数（1-6）和超时（10-1800 秒）必须为整数。',
        errInvalidAuthHeader: '认证请求头名称无效，请填写 Authorization、X-API-Key 等请求头名称。',
        errInvalidAuthPrefix: 'Key 前缀最多 40 个字符，且不能包含换行。',
        errInvalidKey: 'API Key 包含无效字符。',
        errEmptyKey: '请先输入 API Key。',
        errIncompleteRole: '请同时选择供应商和模型，或清除该角色。',
        errModelNotFound: '该模型已不在 DSH 模型目录中，请重新选择。',
        errImageIncomplete: '请选择生图 API 并保存角色分配，或清除生图角色。',
        errImageProviderMissing: '该生图 API 已不存在，请重新选择。',
        errImageStale: '生图模型已变化，请重新选择生图 API。',
        errConfigUnavailable: '当前 profile 无法保存插件配置。',
        errBadJson: '请求内容不是有效的 JSON。',
        errTooLarge: '请求内容过大。',
        errProviderNotFound: '该生图 API 已不存在。',
        errTooManyImages: '最多只能配置 30 个生图 API。',
        errMissingWorkflow: '请粘贴 ComfyUI 工作流 JSON。',
        errInvalidWorkflow: '工作流不是有效的 JSON，或者不是以节点 id 为键的对象。',
        errWorkflowTooLarge: '工作流 JSON 过大（最多 256 KB）。',
        errMissingPromptPath: '请填写 ComfyUI 工作流的提示词注入路径。',
        errInvalidPromptPath: '提示词注入路径无效，请使用 6.inputs.text 这类路径。',
        errPromptPathNotFound: '工作流中不存在该提示词注入路径。',
        errInvalidWorkflowPath: '工作流路径无效，请使用 6.inputs.text 这类路径。',
        errWorkflowPathNotFound: '工作流中不存在所配置的路径。',
        errOutputNodeNotFound: '工作流中不存在该输出节点 ID。',
        errUnsupportedRequestFormat: '所选请求格式不受支持。',
        errMissingPollUrl: '启用异步轮询时必须填写轮询地址模板。',
        errInvalidPollUrl: '轮询地址模板必须是包含 {taskId} 的有效 http(s) 网址。',
        errInvalidPollInterval: '轮询间隔必须在 0.25-300 秒之间。',
        errInvalidPollTimeout: '最长等待必须在 1-3600 秒之间。',
        errInvalidExecutionMode: '所选执行模式不受支持。',
        errExecutionModeStorageFailed: '执行模式保存失败，请重试。',
        errMissingSessionId: '缺少会话 ID，请刷新页面。',
        errBadResponse: '插件返回了无法识别的响应。',
        errNetwork: '无法连接 DSH Host。',
        errGeneric: '操作失败，请查看插件日志了解详情。',
      },
    }

    const ERROR_KEYS = {
      missing_label: 'errMissingLabel',
      missing_model: 'errMissingModel',
      missing_base_url: 'errMissingBaseUrl',
      invalid_base_url: 'errInvalidBaseUrl',
      unsupported_url_protocol: 'errUrlProtocol',
      base_url_has_credentials: 'errUrlCredentials',
      label_too_long: 'errLabelTooLong',
      model_too_long: 'errModelTooLong',
      unsupported_image_type: 'errUnsupportedType',
      unsupported_reasoning_effort: 'errUnsupportedReasoning',
      unsupported_tool_calling: 'errUnsupportedToolCalling',
      tool_calling_unsupported: 'errUnsupportedToolCalling',
      invalid_limits: 'errInvalidLimits',
      invalid_auth_header: 'errInvalidAuthHeader',
      invalid_auth_prefix: 'errInvalidAuthPrefix',
      invalid_api_key: 'errInvalidKey',
      missing_api_key: 'errEmptyKey',
      incomplete_role: 'errIncompleteRole',
      model_not_in_catalog: 'errModelNotFound',
      image_role_incomplete: 'errImageIncomplete',
      image_provider_missing: 'errImageProviderMissing',
      image_model_stale: 'errImageStale',
      config_unavailable: 'errConfigUnavailable',
      invalid_json: 'errBadJson',
      body_too_large: 'errTooLarge',
      image_provider_not_found: 'errProviderNotFound',
      too_many_image_apis: 'errTooManyImages',
      invalid_response: 'errBadResponse',
      network_error: 'errNetwork',
      missing_workflow: 'errMissingWorkflow',
      invalid_workflow: 'errInvalidWorkflow',
      workflow_too_large: 'errWorkflowTooLarge',
      missing_prompt_path: 'errMissingPromptPath',
      invalid_prompt_path: 'errInvalidPromptPath',
      prompt_path_not_found: 'errPromptPathNotFound',
      invalid_workflow_path: 'errInvalidWorkflowPath',
      workflow_path_not_found: 'errWorkflowPathNotFound',
      output_node_not_found: 'errOutputNodeNotFound',
      unsupported_request_format: 'errUnsupportedRequestFormat',
      missing_poll_url: 'errMissingPollUrl',
      invalid_poll_url: 'errInvalidPollUrl',
      invalid_poll_interval: 'errInvalidPollInterval',
      invalid_poll_timeout: 'errInvalidPollTimeout',
      invalid_execution_mode: 'errInvalidExecutionMode',
      execution_mode_storage_failed: 'errExecutionModeStorageFailed',
      missing_session_id: 'errMissingSessionId',
    }

    const STAGE_KEYS = {
      network: 'stageNetwork',
      auth: 'stageAuth',
      protocol: 'stageProtocol',
      format: 'stageFormat',
      timeout: 'stageTimeout',
      api: 'stageApi',
      config: 'stageConfig',
      download: 'stageDownload',
    }

    function errorText(t, error) {
      console.error(error)
      const code = error && typeof error === 'object' && typeof error.code === 'string' ? error.code : ''
      return ERROR_KEYS[code] ? t(ERROR_KEYS[code]) : t('errGeneric')
    }

    const STYLE = `
      .dsh-mr-root {
        display: flex;
        flex-direction: column;
        gap: 16px;
        margin-top: 20px;
        padding-top: 20px;
        border-top: 1px solid var(--dsw-alias-border-l1);
        color: var(--dsw-alias-label-primary);
        font-size: 13px;
        line-height: 1.5;
      }
      .dsh-mr-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 16px;
      }
      .dsh-mr-title {
        margin: 0;
        font-size: 16px;
        font-weight: 600;
        letter-spacing: -0.01em;
      }
      .dsh-mr-subtitle {
        max-width: 760px;
        margin: 4px 0 0;
        color: var(--dsw-alias-label-secondary);
        font-size: 12.5px;
      }
      .dsh-mr-badge {
        flex: 0 0 auto;
        padding: 3px 9px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 999px;
        background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-secondary);
        font-size: 11px;
        white-space: nowrap;
      }
      .dsh-mr-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
        gap: 12px;
      }
      .dsh-mr-card,
      .dsh-mr-provider,
      .dsh-mr-form {
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 10px;
        background: var(--dsw-alias-bg-layer-1);
      }
      .dsh-mr-card {
        display: flex;
        flex-direction: column;
        min-width: 0;
        padding: 14px;
      }
      .dsh-mr-card-title {
        margin: 0;
        font-size: 13px;
        font-weight: 600;
      }
      .dsh-mr-label {
        display: block;
        margin: 0 0 6px;
        color: var(--dsw-alias-label-secondary);
        font-size: 12px;
        font-weight: 500;
      }
      .dsh-mr-select,
      .dsh-mr-input {
        box-sizing: border-box;
        width: 100%;
        min-height: 36px;
        padding: 7px 10px;
        border: 1px solid var(--dsw-alias-border-l2);
        border-radius: 8px;
        outline: none;
        background: var(--dsw-alias-bg-base);
        color: var(--dsw-alias-label-primary);
        font: inherit;
      }
      .dsh-mr-select:disabled,
      .dsh-mr-input:disabled {
        cursor: not-allowed;
        opacity: 0.6;
      }
      .dsh-mr-textarea {
        box-sizing: border-box;
        width: 100%;
        min-height: 170px;
        padding: 8px 10px;
        border: 1px solid var(--dsw-alias-border-l2);
        border-radius: 8px;
        outline: none;
        background: var(--dsw-alias-bg-base);
        color: var(--dsw-alias-label-primary);
        font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
        font-size: 12px;
        line-height: 1.5;
        resize: vertical;
      }
      .dsh-mr-textarea:disabled {
        cursor: not-allowed;
        opacity: 0.6;
      }
      .dsh-mr-check {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        cursor: pointer;
        color: var(--dsw-alias-label-primary);
        font-size: 13px;
      }
      .dsh-mr-check input {
        flex: 0 0 auto;
        width: 15px;
        height: 15px;
        margin: 2px 0 0;
        accent-color: var(--dsw-alias-brand-primary);
      }
      .dsh-mr-check-help {
        margin: 4px 0 0 23px;
        color: var(--dsw-alias-label-secondary);
        font-size: 12px;
      }
      .dsh-mr-readonly {
        box-sizing: border-box;
        width: 100%;
        min-height: 36px;
        padding: 7px 10px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 8px;
        background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-secondary);
        font: inherit;
      }
      .dsh-mr-dirty {
        color: var(--dsw-alias-state-warn-primary);
        font-size: 12px;
      }
      .dsh-mr-select:focus-visible,
      .dsh-mr-input:focus-visible,
      .dsh-mr-textarea:focus-visible,
      .dsh-mr-button:focus-visible {
        outline: 2px solid var(--dsw-alias-brand-primary);
        outline-offset: 2px;
      }
      .dsh-mr-help {
        margin: 8px 0 0;
        color: var(--dsw-alias-label-secondary);
        font-size: 12px;
      }
      .dsh-mr-subfield {
        margin-top: 12px;
      }
      .dsh-mr-warn {
        margin: 8px 0 0;
        color: var(--dsw-alias-state-warn-primary);
        font-size: 12px;
      }
      .dsh-mr-actions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
      }
      .dsh-mr-button {
        appearance: none;
        min-height: 34px;
        padding: 7px 12px;
        border: 1px solid var(--dsw-alias-border-l2);
        border-radius: 8px;
        background: transparent;
        color: var(--dsw-alias-label-primary);
        font: inherit;
        font-weight: 500;
        cursor: pointer;
      }
      .dsh-mr-button:hover:not(:disabled) {
        background: var(--dsw-alias-bg-layer-2);
      }
      .dsh-mr-button:disabled {
        cursor: not-allowed;
        opacity: 0.55;
      }
      .dsh-mr-button--primary {
        border-color: var(--dsw-alias-button-primary-fill);
        background: var(--dsw-alias-button-primary-fill);
        color: var(--dsw-alias-label-primary-foreground);
        font-weight: 600;
      }
      .dsh-mr-button--primary:hover:not(:disabled) {
        background: var(--dsw-alias-button-primary-hover);
      }
      .dsh-mr-button--danger {
        color: var(--dsw-alias-state-error-primary);
      }
      .dsh-mr-banner {
        padding: 9px 11px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 8px;
        background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-secondary);
      }
      .dsh-mr-banner--error {
        border-color: var(--dsw-alias-state-error-primary);
        color: var(--dsw-alias-state-error-primary);
      }
      .dsh-mr-banner--success {
        border-color: var(--dsw-alias-state-success-primary);
        color: var(--dsw-alias-state-success-primary);
      }
      .dsh-mr-section {
        display: flex;
        flex-direction: column;
        gap: 10px;
        margin-top: 4px;
      }
      .dsh-mr-section-title {
        margin: 0;
        font-size: 14px;
        font-weight: 600;
      }
      .dsh-mr-section-help {
        margin: -4px 0 2px;
        color: var(--dsw-alias-label-secondary);
        font-size: 12px;
      }
      .dsh-mr-provider {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        padding: 12px 14px;
      }
      .dsh-mr-provider-meta {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
      }
      .dsh-mr-provider-name {
        font-weight: 600;
      }
      .dsh-mr-muted {
        color: var(--dsw-alias-label-secondary);
        font-size: 12px;
      }
      .dsh-mr-mono {
        overflow-wrap: anywhere;
        color: var(--dsw-alias-label-secondary);
        font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
        font-size: 11.5px;
      }
      .dsh-mr-key--ok {
        color: var(--dsw-alias-state-success-primary);
      }
      .dsh-mr-key--missing {
        color: var(--dsw-alias-state-warn-primary);
      }
      .dsh-mr-provider-actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        flex: 0 0 auto;
        gap: 6px;
      }
      .dsh-mr-test {
        font-size: 12px;
        overflow-wrap: anywhere;
      }
      .dsh-mr-test--ok {
        color: var(--dsw-alias-state-success-primary);
      }
      .dsh-mr-test--error {
        color: var(--dsw-alias-state-error-primary);
      }
      .dsh-mr-form {
        display: flex;
        flex-direction: column;
        gap: 12px;
        padding: 14px;
      }
      .dsh-mr-form-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 12px;
      }
      .dsh-mr-field {
        min-width: 0;
      }
      .dsh-mr-usage {
        display: grid;
        gap: 6px;
        margin-top: 12px;
      }
      .dsh-mr-usage-row {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 12px;
        color: var(--dsw-alias-label-primary);
        font-size: 12.5px;
      }
      .dsh-mr-usage-total {
        margin-top: 2px;
        padding-top: 6px;
        border-top: 1px solid var(--dsw-alias-border-l1);
        color: var(--dsw-alias-label-secondary);
      }
      .dsh-mr-dock {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px 12px;
        margin-bottom: 8px;
        padding: 10px 12px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 10px;
        background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-primary);
        font-size: 13px;
        line-height: 1.5;
      }
      .dsh-mr-dock--warn {
        border-color: var(--dsw-alias-state-warn-primary);
      }
      .dsh-mr-dock-text {
        flex: 1 1 260px;
        min-width: 0;
      }
      .dsh-mr-dock-row {
        display: flex;
        flex-basis: 100%;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
      }
      .dsh-mr-dock-row .dsh-mr-select {
        flex: 1 1 240px;
      }
      .dsh-mr-dock-row .dsh-mr-label {
        margin: 0;
        white-space: nowrap;
      }
      @media (max-width: 680px) {
        .dsh-mr-head {
          flex-direction: column;
        }
        .dsh-mr-form-grid {
          grid-template-columns: 1fr;
        }
        .dsh-mr-provider {
          flex-direction: column;
        }
      }
    `

    const MENU_STYLE = `
      .dsh-mr-mode-row {
        display: flex;
        align-items: center;
        gap: 6px;
        box-sizing: border-box;
        width: 100%;
        height: 34px;
        padding: 0 8px;
        border: 0;
        border-radius: var(--dsw-radius-md);
        background: transparent;
        color: var(--dsw-alias-label-primary);
        font-family: inherit;
        font-size: 13px;
        font-weight: 400;
        line-height: 20px;
        text-align: start;
        cursor: pointer;
      }
      .dsh-mr-mode-row:disabled {
        opacity: 0.5;
        cursor: default;
      }
      .dsh-mr-mode-row:focus-visible {
        outline: none;
        background: var(--dsw-alias-interactive-bg-hover);
      }
      .dsh-mr-mode-row-label {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
      }
      .dsh-mr-mode-row-state,
      .dsh-mr-mode-chevron {
        flex: none;
        color: var(--dsw-alias-label-tertiary);
      }
      .dsh-mr-mode-chevron {
        font-size: 14px;
        line-height: 1;
      }
      .dsh-mr-mode-pane {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }
      .dsh-mr-mode-option {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        box-sizing: border-box;
        width: 100%;
        min-height: 34px;
        padding: 0 8px;
        border: 0;
        border-radius: var(--dsw-radius-md);
        background: transparent;
        color: var(--dsw-alias-label-primary);
        font-family: inherit;
        font-size: 13px;
        line-height: 20px;
        text-align: start;
        cursor: pointer;
      }
      .dsh-mr-mode-option:disabled {
        opacity: 0.5;
        cursor: default;
      }
      .dsh-mr-mode-option:focus-visible {
        outline: none;
        background: var(--dsw-alias-interactive-bg-hover);
      }
      .dsh-mr-mode-option-label {
        min-width: 0;
        overflow-wrap: anywhere;
      }
      .dsh-mr-mode-option-check {
        flex: none;
        width: 14px;
        text-align: center;
        color: var(--dsw-alias-label-primary);
        font-size: 12px;
      }
      .dsh-mr-mode-description {
        margin: 0;
        padding: 4px 8px;
        color: var(--dsw-alias-label-secondary);
        font-size: 12px;
        line-height: 18px;
        overflow-wrap: anywhere;
      }
      @media (hover: hover) {
        .dsh-mr-mode-row:not(:disabled):hover,
        .dsh-mr-mode-option:not(:disabled):hover {
          background: var(--dsw-alias-interactive-bg-hover);
        }
      }
    `

    async function requestJson(pathname, options) {
      let response
      try {
        response = await fetch(`${API}${pathname}`, {
          cache: 'no-store',
          ...options,
          headers: options?.headers,
        })
      } catch (error) {
        if (error instanceof Error) {
          error.code = 'network_error'
          throw error
        }
        const wrapped = new Error(String(error))
        wrapped.code = 'network_error'
        throw wrapped
      }
      const text = await response.text()
      let body
      try {
        body = text.trim() === '' ? undefined : JSON.parse(text)
      } catch {
        body = undefined
      }
      if (!response.ok) {
        const detail = body && typeof body.error === 'string' ? body.error : `Request failed (HTTP ${response.status}).`
        const error = new Error(detail)
        error.code = body && typeof body.code === 'string' ? body.code : 'request_failed'
        if (body && typeof body.stage === 'string') error.stage = body.stage
        throw error
      }
      if (body === undefined || body === null || typeof body !== 'object') {
        const error = new Error('The plugin returned an unexpected response.')
        error.code = 'invalid_response'
        throw error
      }
      return body
    }

    const EXECUTION_MODE_NAMES = ['auto', 'single', 'batch', 'mission']
    const executionModeCache = new Map()

    function rememberExecutionMode(sessionId, mode) {
      if (sessionId === undefined || sessionId === null) return
      if (typeof mode !== 'string' || !EXECUTION_MODE_NAMES.includes(mode)) return
      executionModeCache.set(String(sessionId), mode)
    }

    function useExecutionMode(sessionId, enabled) {
      const key = sessionId === undefined || sessionId === null ? '' : String(sessionId)
      const [mode, setMode] = React.useState(() => executionModeCache.get(key) ?? 'auto')
      const [loaded, setLoaded] = React.useState(() => executionModeCache.has(key))
      const refresh = React.useCallback(async () => {
        if (!enabled || sessionId === undefined || sessionId === null) return
        try {
          const next = await requestJson(`/session-state?sessionId=${encodeURIComponent(sessionId)}`)
          const nextMode = typeof next.executionMode === 'string' ? next.executionMode : 'auto'
          rememberExecutionMode(sessionId, nextMode)
          setMode(nextMode)
          setLoaded(true)
        } catch {
          setLoaded(true)
        }
      }, [enabled, key, sessionId])
      React.useEffect(() => {
        if (!enabled) return undefined
        void refresh()
        const onChanged = event => {
          const changed = event?.detail?.sessionId
          if (changed !== undefined && changed !== null && String(changed) !== key) return
          void refresh()
        }
        window.addEventListener('dsh-model-roles:mode-changed', onChanged)
        return () => window.removeEventListener('dsh-model-roles:mode-changed', onChanged)
      }, [enabled, key, refresh])
      const applyMode = React.useCallback(nextMode => {
        rememberExecutionMode(key, nextMode)
        setMode(nextMode)
        setLoaded(true)
      }, [key])
      return { mode, loaded, applyMode, refresh }
    }

    function ModeMenuRow(props) {
      const t = props.t
      const sessionId = props.sessionId
      const selection = typeof props.useProjection === 'function'
        ? props.useProjection('modelSelection')
        : undefined
      const current = selection?.next ?? selection?.lastUsed ?? null
      const isVirtual = current !== null
        && current.provider === 'model-roles'
        && current.model === 'multi'
      const addressedChild = typeof props.useSession === 'function'
        ? props.useSession(snapshot => snapshot.subagent !== null)
        : false
      const listedChild = typeof props.useSessions === 'function'
        ? props.useSessions(state => state.byId?.[sessionId]?.origin === 'subagent')
        : false
      const enabled = isVirtual && !addressedChild && !listedChild
      const { mode, loaded } = useExecutionMode(sessionId, enabled)
      if (!enabled) return null
      return h(React.Fragment, null,
        h('style', null, MENU_STYLE),
        h('button', {
          type: 'button',
          role: 'menuitem',
          className: 'dsh-mr-mode-row',
          'data-model-menu-pane': 'model-roles-mode',
          disabled: props.locked === true,
          onClick: () => props.openPane({ key: 'model-roles-mode', title: t('execModeLabel') }),
        },
        h('span', { className: 'dsh-mr-mode-row-label' }, t('execModeLabel')),
        h('span', { className: 'dsh-mr-mode-row-state' }, loaded ? t(`execMode_${mode}`) : t('execModeLoading')),
        h('span', { className: 'dsh-mr-mode-chevron', 'aria-hidden': 'true' }, '›')))
    }

    function ModeMenuPane(props) {
      const t = props.t
      const sessionId = props.sessionId
      const addressedChild = typeof props.useSession === 'function'
        ? props.useSession(snapshot => snapshot.subagent !== null)
        : false
      const listedChild = typeof props.useSessions === 'function'
        ? props.useSessions(state => state.byId?.[sessionId]?.origin === 'subagent')
        : false
      const enabled = !addressedChild && !listedChild
      const { mode, loaded, applyMode } = useExecutionMode(sessionId, enabled)
      const [pending, setPending] = React.useState('')
      if (!enabled) return null
      const choose = nextMode => {
        if (pending !== '' || props.locked === true || nextMode === mode) return
        setPending(nextMode)
        void requestJson('/session-mode', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, mode: nextMode }),
        }).then(result => {
          const saved = typeof result.mode === 'string' ? result.mode : nextMode
          applyMode(saved)
          try {
            window.dispatchEvent(new CustomEvent('dsh-model-roles:mode-changed', {
              detail: { sessionId, mode: saved },
            }))
          } catch {
            // The menu row refreshes from its own request when available.
          }
        }, error => {
          props.reportFailure(errorText(t, error))
        }).finally(() => {
          setPending('')
        })
      }
      return h('div', { className: 'dsh-mr-mode-pane' },
        h('style', null, MENU_STYLE),
        ...EXECUTION_MODE_NAMES.map(name => h('button', {
          key: name,
          type: 'button',
          role: 'menuitemradio',
          'aria-checked': mode === name,
          autoFocus: name === mode && loaded,
          className: `dsh-mr-mode-option${mode === name ? ' dsh-mr-mode-option--selected' : ''}`,
          disabled: props.locked === true || pending !== '' || !loaded,
          onClick: () => choose(name),
        },
        h('span', { className: 'dsh-mr-mode-option-label' }, t(`execMode_${name}`)),
        h('span', { className: 'dsh-mr-mode-option-check', 'aria-hidden': 'true' }, mode === name ? '✓' : ''))),
        h('p', { className: 'dsh-mr-mode-description' }, t(`execMode_${mode}Help`)))
    }

    function routeValue(route) {
      if (!route || !route.provider || !route.model) return ''
      return JSON.stringify([route.provider, route.model])
    }

    function parseRoute(value) {
      if (value === '') return { provider: '', model: '' }
      const parts = JSON.parse(value)
      return { provider: String(parts[0] ?? ''), model: String(parts[1] ?? '') }
    }

    function dotLabel(name, id) {
      return name === id ? name : `${name} (${id})`
    }

    function defaultImageForm() {
      return {
        label: '',
        type: 'openai-images',
        baseURL: '',
        model: '',
        apiKey: '',
        authHeader: 'Authorization',
        authPrefix: 'Bearer',
        requestFormat: 'json',
        async: false,
        pollUrl: '',
        pollIntervalSeconds: 2,
        pollTimeoutSeconds: 300,
        supportsReferenceImage: false,
        workflow: '',
        promptPath: '',
        negativePromptPath: '',
        outputNodeId: '',
        imagePath: '',
        maskPath: '',
      }
    }

    function imageTypeLabel(t, type) {
      if (type === 'custom-images') return t('typeCustom')
      if (type === 'comfyui') return t('typeComfy')
      return t('typeOpenAi')
    }

    function providerName(t, provider) {
      return provider.model === '' ? provider.label : `${provider.label} (${provider.model})`
    }

    function formatNumber(value) {
      const number = Number(value)
      return Number.isFinite(number) ? number.toLocaleString() : '0'
    }

    function DockPanel(props) {
      const t = props.t
      const sessionId = props.sessionId ?? props.session?.sessionId
      const selection = typeof props.useProjection === 'function'
        ? props.useProjection('modelSelection')
        : undefined
      const current = selection?.next ?? selection?.lastUsed ?? null
      const currentKey = current === null
        ? ''
        : `${current.provider}\u0000${current.model}\u0000${current.reasoningEffort ?? ''}`
      const [state, setState] = React.useState(null)
      const [expanded, setExpanded] = React.useState(false)
      const [catalog, setCatalog] = React.useState(null)
      const [roles, setRoles] = React.useState(null)
      const [selectedPrimary, setSelectedPrimary] = React.useState('')
      const [busy, setBusy] = React.useState('')
      const [error, setError] = React.useState('')
      const [notice, setNotice] = React.useState('')

      const loadState = React.useCallback(async () => {
        if (!sessionId) return
        try {
          const next = await requestJson(`/session-state?sessionId=${encodeURIComponent(sessionId)}`)
          if (next && typeof next.executionMode === 'string') {
            rememberExecutionMode(sessionId, next.executionMode)
          }
          setState(next)
        } catch {
          setState(null)
        }
      }, [sessionId])

      React.useEffect(() => {
        void loadState()
      }, [loadState, currentKey])

      React.useEffect(() => {
        const onChanged = () => { void loadState() }
        window.addEventListener('dsh-model-roles:state-changed', onChanged)
        return () => window.removeEventListener('dsh-model-roles:state-changed', onChanged)
      }, [loadState])

      if (!sessionId || props.session?.subagent != null) return null
      const isVirtual = current !== null
        ? current.provider === 'model-roles' && current.model === 'multi'
        : state?.isVirtual === true
      const showNoPrimary = isVirtual && state !== null && state.primaryConfigured === false
      const showResume = !isVirtual && state !== null && state.resumePrompt === true
      if (!showNoPrimary && !showResume) return null

      async function openPrimaryPicker() {
        setExpanded(true)
        setError('')
        setNotice('')
        try {
          const next = await requestJson('/state')
          setCatalog(next.catalog ?? { groups: [] })
          setRoles(next.roles)
          setSelectedPrimary('')
        } catch (err) {
          setError(errorText(t, err))
        }
      }

      async function savePrimary() {
        if (selectedPrimary === '' || busy !== '') return
        setBusy('primary')
        setError('')
        setNotice('')
        try {
          let currentRoles = roles
          if (currentRoles === null) {
            const next = await requestJson('/state')
            currentRoles = next.roles
            setRoles(currentRoles)
          }
          const parts = JSON.parse(selectedPrimary)
          const nextRoles = {
            ...currentRoles,
            primary: { provider: String(parts[0] ?? ''), model: String(parts[1] ?? '') },
          }
          await requestJson('/roles', {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ roles: nextRoles }),
          })
          setNotice(t('dockPrimarySaved'))
          setExpanded(false)
          try {
            window.dispatchEvent(new CustomEvent('dsh-model-roles:state-changed'))
          } catch {
            // The settings panel is optional.
          }
          await loadState()
        } catch (err) {
          setError(errorText(t, err))
        } finally {
          setBusy('')
        }
      }

      async function dismissResume() {
        if (!sessionId) return
        try {
          await requestJson('/session-state/dismiss', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId }),
          })
        } catch {
          // A missed dismissal only means the hint may return after a refresh.
        }
        setState(previous => previous === null ? previous : { ...previous, resumePrompt: false })
      }

      async function restore() {
        if (busy !== '') return
        setBusy('restore')
        setError('')
        try {
          if (typeof props.selectVirtualModel !== 'function') {
            throw new Error('Model selection service is unavailable.')
          }
          const result = await props.selectVirtualModel(sessionId)
          if (result !== undefined && result !== null && result.ok === false) {
            throw new Error(result.error?.message ?? 'Could not select Multi-model roles.')
          }
          await dismissResume()
        } catch (err) {
          setError(errorText(t, err))
        } finally {
          setBusy('')
        }
      }

      const groups = catalog?.groups ?? []
      const primaryButton = 'dsh-mr-button dsh-mr-button--primary'
      return h('div', {
        className: `dsh-mr-dock${showNoPrimary ? ' dsh-mr-dock--warn' : ''}`,
        role: 'region',
        'aria-label': t('title'),
      },
      h('style', null, STYLE),
      h('div', { className: 'dsh-mr-dock-text' }, showNoPrimary ? t('dockNoPrimary') : t('dockResumePrompt')),
      h('div', { className: 'dsh-mr-actions' },
        showNoPrimary
          ? h('button', {
            className: primaryButton,
            type: 'button',
            disabled: busy !== '',
            onClick: expanded
              ? () => { setExpanded(false); setError(''); setNotice('') }
              : openPrimaryPicker,
          }, expanded ? t('dockCancel') : t('dockGoSettings'))
          : [
            h('button', {
              key: 'restore',
              className: primaryButton,
              type: 'button',
              disabled: busy !== '',
              onClick: restore,
            }, busy === 'restore' ? t('saving') : t('dockResume')),
            h('button', {
              key: 'dismiss',
              className: 'dsh-mr-button',
              type: 'button',
              disabled: busy !== '',
              onClick: dismissResume,
            }, t('dockDismiss')),
          ]),
      showNoPrimary && expanded ? h('div', { className: 'dsh-mr-dock-row' },
        h('select', {
          className: 'dsh-mr-select',
          value: selectedPrimary,
          disabled: busy !== '',
          'aria-label': t('dockPrimaryPlaceholder'),
          onChange: event => setSelectedPrimary(event.target.value),
        },
        h('option', { value: '' }, t('dockPrimaryPlaceholder')),
        ...groups.map(group => h('optgroup', { key: group.id, label: group.name },
          ...group.models.map(model => h('option', {
            key: `${group.id}\u0000${model.id}`,
            value: JSON.stringify([group.id, model.id]),
          }, dotLabel(model.name, model.id)))))),
        h('button', {
          className: primaryButton,
          type: 'button',
          disabled: busy !== '' || selectedPrimary === '',
          onClick: savePrimary,
        }, busy === 'primary' ? t('saving') : t('dockSavePrimary'))) : null,
      error ? h('div', { className: 'dsh-mr-warn', role: 'alert' }, error) : null,
      notice ? h('div', { className: 'dsh-mr-help' }, notice) : null)
    }

    function SettingsPanel(props) {
      const t = props.t
      const [data, setData] = React.useState(null)
      const [roles, setRoles] = React.useState(null)
      const [limits, setLimits] = React.useState(null)
      const [loading, setLoading] = React.useState(true)
      const [loadError, setLoadError] = React.useState('')
      const [busy, setBusy] = React.useState('')
      const [notice, setNotice] = React.useState(null)
      const [editingId, setEditingId] = React.useState('')
      const [form, setForm] = React.useState(defaultImageForm)
      const [formError, setFormError] = React.useState('')
      const [testResult, setTestResult] = React.useState(null)

      async function refresh(quiet, resetRoles = false) {
        const hadData = data !== null
        if (!quiet) {
          setLoading(true)
          setLoadError('')
        }
        try {
          const next = await requestJson('/state')
          setData(next)
          if (next.catalog === undefined || next.catalog === null) {
            const error = new Error('The plugin returned no model catalog.')
            error.code = 'invalid_response'
            throw error
          }
          setRoles(previous => {
            if (previous === null || resetRoles) return next.roles
            const merged = { ...previous }
            if (merged.image.providerId) {
              const provider = next.imageProviders.find(candidate => candidate.id === merged.image.providerId)
              merged.image = provider
                ? { providerId: provider.id, model: provider.model }
                : { providerId: '', model: '' }
            }
            return merged
          })
          setLimits(previous => {
            if (previous === null || resetRoles) {
              return next.limits ?? { concurrency: 2, taskTimeoutMs: 180000 }
            }
            return previous
          })
          setLoadError('')
          return next
        } catch (error) {
          const message = errorText(t, error)
          setLoadError(message)
          if (hadData) setNotice({ kind: 'error', text: message })
          return undefined
        } finally {
          if (!quiet) setLoading(false)
        }
      }

      React.useEffect(() => {
        refresh(false, true)
      }, [])

      function chooseModel(role, value) {
        const route = parseRoute(value)
        setRoles(previous => ({
          ...previous,
          [role]: role === 'worker' || role === 'vision' ? { ...route, reasoningEffort: '' } : route,
        }))
        setNotice(null)
      }

      function chooseReasoningEffort(role, value) {
        setRoles(previous => ({
          ...previous,
          [role]: { ...previous[role], reasoningEffort: value },
        }))
        setNotice(null)
      }

      function chooseImage(providerId) {
        const provider = data.imageProviders.find(candidate => candidate.id === providerId)
        setRoles(previous => ({
          ...previous,
          image: provider ? { providerId: provider.id, model: provider.model } : { providerId: '', model: '' },
        }))
        setNotice(null)
      }

      async function saveRoles() {
        if (busy !== '') return
        setBusy('roles')
        setNotice(null)
        try {
          const concurrency = Number(limits?.concurrency)
          const taskTimeoutMs = Number(limits?.taskTimeoutMs)
          if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 6
            || !Number.isInteger(taskTimeoutMs) || taskTimeoutMs < 10000 || taskTimeoutMs > 1800000) {
            throw Object.assign(new Error('Invalid task limits.'), { code: 'invalid_limits' })
          }
          await requestJson('/roles', {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ roles, limits: { concurrency, taskTimeoutMs } }),
          })
          const next = await refresh(true, true)
          if (next) setNotice({ kind: 'success', text: t('savedRoles') })
          try {
            window.dispatchEvent(new CustomEvent('dsh-model-roles:state-changed'))
          } catch {
            // The dock banner is optional; a missing window event target is harmless.
          }
        } catch (error) {
          setNotice({ kind: 'error', text: errorText(t, error) })
        } finally {
          setBusy('')
        }
      }

      async function manualRefresh() {
        if (busy !== '') return
        setBusy('refresh')
        setNotice(null)
        try {
          await refresh(true, false)
        } finally {
          setBusy('')
        }
      }

      function resetForm() {
        setEditingId('')
        setForm(defaultImageForm())
        setFormError('')
        setTestResult(null)
      }

      function editProvider(provider) {
        setEditingId(provider.id)
        const comfy = provider.type === 'comfyui'
        setForm({
          label: provider.label,
          type: provider.type === 'custom-images' ? 'custom-images' : (comfy ? 'comfyui' : 'openai-images'),
          baseURL: provider.baseURL,
          model: comfy ? '' : provider.model,
          apiKey: '',
          authHeader: provider.authHeader || 'Authorization',
          authPrefix: typeof provider.authPrefix === 'string' ? provider.authPrefix : 'Bearer',
          requestFormat: provider.requestFormat === 'multipart' ? 'multipart' : 'json',
          async: provider.async === true,
          pollUrl: provider.pollUrl || '',
          pollIntervalSeconds: Math.max(0.25, Number(provider.pollIntervalMs ?? 2000) / 1000),
          pollTimeoutSeconds: Math.max(1, Number(provider.pollTimeoutMs ?? 300000) / 1000),
          supportsReferenceImage: provider.supportsReferenceImage === true,
          workflow: provider.workflow || '',
          promptPath: provider.promptPath || '',
          negativePromptPath: provider.negativePromptPath || '',
          outputNodeId: provider.outputNodeId || '',
          imagePath: provider.imagePath || '',
          maskPath: provider.maskPath || '',
        })
        setFormError('')
        setNotice(null)
        setTestResult(null)
      }

      async function saveProvider(event) {
        event.preventDefault()
        if (busy !== '') return
        setBusy('image')
        setNotice(null)
        setFormError('')
        const comfy = form.type === 'comfyui'
        const payload = {
          label: form.label,
          type: form.type,
          baseURL: form.baseURL,
          model: comfy ? '' : form.model,
        }
        if (form.type === 'custom-images' || comfy) {
          payload.authHeader = form.authHeader
          payload.authPrefix = form.authPrefix
        }
        if (comfy) {
          payload.workflow = form.workflow
          payload.promptPath = form.promptPath
          payload.negativePromptPath = form.negativePromptPath
          payload.outputNodeId = form.outputNodeId
          payload.imagePath = form.imagePath
          payload.maskPath = form.maskPath
          payload.pollIntervalMs = Math.round(Number(form.pollIntervalSeconds) * 1000)
          payload.pollTimeoutMs = Math.round(Number(form.pollTimeoutSeconds) * 1000)
        } else {
          payload.requestFormat = form.requestFormat === 'multipart' ? 'multipart' : 'json'
          payload.async = form.async === true
          payload.supportsReferenceImage = form.supportsReferenceImage === true
          if (form.async === true) {
            payload.pollUrl = form.pollUrl
            payload.pollIntervalMs = Math.round(Number(form.pollIntervalSeconds) * 1000)
            payload.pollTimeoutMs = Math.round(Number(form.pollTimeoutSeconds) * 1000)
          }
        }
        if (editingId !== '') payload.id = editingId
        if (form.apiKey.trim() !== '') payload.apiKey = form.apiKey
        try {
          await requestJson('/image-providers', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
          resetForm()
          const next = await refresh(true, false)
          if (next) setNotice({ kind: 'success', text: t('savedImage') })
        } catch (error) {
          setFormError(errorText(t, error))
        } finally {
          setBusy('')
        }
      }

      async function removeProvider(provider) {
        if (busy !== '') return
        if (!window.confirm(t('confirmRemove').replace('{name}', provider.label))) return
        setBusy(`remove:${provider.id}`)
        setNotice(null)
        setTestResult(null)
        try {
          await requestJson(`/image-providers/${encodeURIComponent(provider.id)}`, { method: 'DELETE' })
          if (editingId === provider.id) resetForm()
          const next = await refresh(true, false)
          if (next) setNotice({ kind: 'success', text: t('removedImage') })
        } catch (error) {
          setNotice({ kind: 'error', text: errorText(t, error) })
        } finally {
          setBusy('')
        }
      }

      async function testProvider(provider) {
        if (busy !== '') return
        setBusy(`test:${provider.id}`)
        setNotice(null)
        setTestResult(null)
        try {
          const result = await requestJson(`/image-providers/${encodeURIComponent(provider.id)}/test`, { method: 'POST' })
          setTestResult({
            id: provider.id,
            ok: true,
            text: t('testSucceeded')
              .replace('{mediaType}', String(result.mediaType ?? ''))
              .replace('{bytes}', String(result.bytes ?? ''))
              .replace('{seconds}', (Number(result.elapsedMs ?? 0) / 1000).toFixed(2)),
          })
        } catch (error) {
          const message = error && error.code === 'image_connection_failed'
            ? error.message
            : errorText(t, error)
          const stage = error && typeof error.stage === 'string' && STAGE_KEYS[error.stage]
            ? t(STAGE_KEYS[error.stage])
            : t('stageUnknown')
          setTestResult({
            id: provider.id,
            ok: false,
            text: t('testFailed').replace('{stage}', stage).replace('{message}', message),
          })
        } finally {
          setBusy('')
          await refresh(true, false)
        }
      }

      function renderGroupedSelect(role, label, help, groups, emptyLabel) {
        const id = `dsh-mr-role-${role}`
        const route = roles ? roles[role] : { provider: '', model: '' }
        const hasGroups = groups.length > 0
        const value = routeValue(route)
        const inCatalog = groups.some(group =>
          group.id === route.provider && group.models.some(model => model.id === route.model))
        const stale = value !== '' && !inCatalog
        const selectedModel = value === '' || stale
          ? undefined
          : groups.find(group => group.id === route.provider)?.models.find(model => model.id === route.model)
        const effortValue = route.reasoningEffort ?? ''
        const efforts = selectedModel?.reasoning?.efforts ?? []
        const effortStale = effortValue !== '' && !efforts.some(effort => effort.id === effortValue)
        let effortControl = null
        if (role === 'worker' || role === 'vision') {
          if (value !== '' && !stale) {
            if (efforts.length > 0 || effortStale) {
              effortControl = h('div', { className: 'dsh-mr-subfield' },
                h('label', { className: 'dsh-mr-label', htmlFor: `${id}-effort` }, t('reasoningLabel')),
                h('select', {
                  id: `${id}-effort`,
                  className: 'dsh-mr-select',
                  value: effortValue,
                  disabled: busy !== '',
                  onChange: event => chooseReasoningEffort(role, event.target.value),
                },
                h('option', { value: '' }, t('reasoningDefault')),
                effortStale ? h('option', { value: effortValue }, t('unavailableOption')) : null,
                ...efforts.map(effort => h('option', {
                  key: effort.id,
                  value: effort.id,
                }, dotLabel(effort.name, effort.id)))),
                h('p', { className: 'dsh-mr-help' }, t('reasoningHelp')))
            } else {
              effortControl = h('p', { className: 'dsh-mr-help' }, t('reasoningUnavailable'))
            }
          }
        }
        const toolWarning = role === 'worker' && selectedModel?.toolCalling === false
          ? h('p', { className: 'dsh-mr-warn' }, t('workerToolUnsupported'))
          : null
        return h('div', { className: 'dsh-mr-card' },
          h('label', { className: 'dsh-mr-label', htmlFor: id }, label),
          h('select', {
            id,
            className: 'dsh-mr-select',
            value,
            disabled: (!hasGroups && !stale) || busy !== '',
            onChange: event => chooseModel(role, event.target.value),
          },
          h('option', { value: '' }, emptyLabel),
          stale ? h('option', { value }, t('unavailableOption')) : null,
          ...groups.map(group => h('optgroup', { key: group.id, label: group.name },
            ...group.models.map(model => h('option', {
              key: `${group.id}\u0000${model.id}`,
              value: JSON.stringify([group.id, model.id]),
            }, dotLabel(model.name, model.id)))))),
          h('p', { className: 'dsh-mr-help' }, help),
          effortControl,
          toolWarning)
      }

      function renderImageSelect() {
        const image = roles ? roles.image : { providerId: '', model: '' }
        const providers = data.imageProviders
        const selectedExists = providers.some(provider => provider.id === image.providerId)
        const stale = image.providerId !== '' && !selectedExists
        return h('div', { className: 'dsh-mr-card' },
          h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-role-image' }, t('imageLabel')),
          h('select', {
            id: 'dsh-mr-role-image',
            className: 'dsh-mr-select',
            value: image.providerId,
            disabled: (providers.length === 0 && !stale) || busy !== '',
            onChange: event => chooseImage(event.target.value),
          },
          h('option', { value: '' }, t('noImageOption')),
          stale ? h('option', { value: image.providerId }, t('unavailableOption')) : null,
          ...providers.map(provider => h('option', { key: provider.id, value: provider.id },
            providerName(t, provider)))),
          h('p', { className: 'dsh-mr-help' }, t('imageHelp')))
      }

      if (loading && data === null) {
        return h('section', { className: 'dsh-mr-root', 'aria-busy': 'true' },
          h('style', null, STYLE),
          h('div', { className: 'dsh-mr-banner' }, t('loading')))
      }

      if (data === null) {
        return h('section', { className: 'dsh-mr-root' },
          h('style', null, STYLE),
          h('div', { className: 'dsh-mr-banner dsh-mr-banner--error', role: 'alert' },
            h('div', null, t('loadError')),
            loadError ? h('div', { className: 'dsh-mr-muted' }, loadError) : null,
            h('div', { className: 'dsh-mr-actions', style: { marginTop: '8px' } },
              h('button', { className: 'dsh-mr-button', type: 'button', onClick: () => refresh(false, true) }, t('retry')))))
      }

      const failures = Array.isArray(data.catalog?.failures) ? data.catalog.failures.length : 0
      const allGroups = data.catalog?.groups ?? []
      const visionGroups = data.visionGroups ?? []
      const removeBusy = busy.startsWith('remove:')
      const rolesDirty = roles !== null && JSON.stringify(roles) !== JSON.stringify(data.roles)
      const limitsDirty = limits !== null
        && JSON.stringify(limits) !== JSON.stringify(data.limits ?? { concurrency: 2, taskTimeoutMs: 180000 })
      const dirty = rolesDirty || limitsDirty

      return h('section', { className: 'dsh-mr-root', 'aria-labelledby': 'dsh-mr-heading' },
        h('style', null, STYLE),
        h('div', { className: 'dsh-mr-head' },
          h('div', null,
            h('h2', { className: 'dsh-mr-title', id: 'dsh-mr-heading' }, t('title')),
            h('p', { className: 'dsh-mr-subtitle' }, t('subtitle'))),
          h('span', { className: 'dsh-mr-badge' }, t('badge'))),
        notice ? h('div', {
          className: `dsh-mr-banner ${notice.kind === 'error' ? 'dsh-mr-banner--error' : 'dsh-mr-banner--success'}`,
          role: notice.kind === 'error' ? 'alert' : 'status',
          'aria-live': 'polite',
        }, notice.text) : null,
        failures > 0 ? h('div', { className: 'dsh-mr-banner' }, t('catalogFailures').replace('{count}', String(failures))) : null,
        h('div', { className: 'dsh-mr-grid' },
          renderGroupedSelect('primary', t('primaryLabel'), t('primaryHelp'), allGroups, t('selectPrimary')),
          renderGroupedSelect('worker', t('workerLabel'), t('workerHelp'), allGroups, t('noWorkerOption')),
          renderGroupedSelect('vision', t('visionLabel'), t('visionHelp'), visionGroups, t('noVisionOption')),
          renderImageSelect()),
        h('p', { className: 'dsh-mr-help', style: { margin: 0 } }, t('optionalRolesNote')),
        h('div', { className: 'dsh-mr-actions' },
          h('button', {
            className: 'dsh-mr-button dsh-mr-button--primary',
            type: 'button',
            disabled: busy !== '',
            onClick: saveRoles,
          }, busy === 'roles' ? t('saving') : t('saveRoles')),
          h('button', {
            className: 'dsh-mr-button',
            type: 'button',
            disabled: busy !== '',
            onClick: manualRefresh,
          }, busy === 'refresh' ? t('refreshing') : t('refresh')),
          dirty ? h('span', { className: 'dsh-mr-dirty' }, t('unsavedRoles')) : null),
        h('div', { className: 'dsh-mr-section' },
          h('h3', { className: 'dsh-mr-section-title' }, t('limitsTitle')),
          h('p', { className: 'dsh-mr-section-help' }, t('limitsHelp')),
          h('div', { className: 'dsh-mr-form-grid' },
            h('div', { className: 'dsh-mr-field' },
              h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-limit-concurrency' }, t('concurrencyLabel')),
              h('input', {
                id: 'dsh-mr-limit-concurrency',
                className: 'dsh-mr-input',
                type: 'number',
                min: 1,
                max: 6,
                step: 1,
                value: limits === null ? '' : String(limits.concurrency),
                disabled: busy !== '',
                onChange: event => setLimits(previous => ({
                  ...(previous ?? { concurrency: 2, taskTimeoutMs: 180000 }),
                  concurrency: Number(event.target.value),
                })),
              }),
              h('p', { className: 'dsh-mr-help' }, t('concurrencyHelp'))),
            h('div', { className: 'dsh-mr-field' },
              h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-limit-timeout' }, t('timeoutLabel')),
              h('input', {
                id: 'dsh-mr-limit-timeout',
                className: 'dsh-mr-input',
                type: 'number',
                min: 10,
                max: 1800,
                step: 1,
                value: limits === null ? '' : String(Math.round(limits.taskTimeoutMs / 1000)),
                disabled: busy !== '',
                onChange: event => setLimits(previous => ({
                  ...(previous ?? { concurrency: 2, taskTimeoutMs: 180000 }),
                  taskTimeoutMs: Math.round(Number(event.target.value) * 1000),
                })),
              }),
              h('p', { className: 'dsh-mr-help' }, t('timeoutHelp')))),
          h('h3', { className: 'dsh-mr-section-title', style: { marginTop: '16px' } }, t('usageTitle')),
          h('p', { className: 'dsh-mr-section-help' }, t('usageHelp')),
          h('div', { className: 'dsh-mr-usage' },
            ...['primary', 'worker', 'vision', 'image'].map(role => h('div', { className: 'dsh-mr-usage-row', key: role },
              h('span', null, t(role === 'primary' ? 'usagePrimary' : role === 'worker' ? 'usageWorker' : role === 'vision' ? 'usageVision' : 'usageImage')),
              h('span', null, `${t('usageCalls').replace('{calls}', String(data.usage?.[role]?.calls ?? 0))} · ${t('usageTokens').replace('{tokens}', formatNumber(data.usage?.[role]?.totalTokens ?? 0))}`))),
            h('div', { className: 'dsh-mr-usage-row dsh-mr-usage-total' },
              h('span', null, t('usageTotals')
                .replace('{calls}', String(data.usage?.total?.calls ?? 0))
                .replace('{tokens}', formatNumber(data.usage?.total?.totalTokens ?? 0)))))),
        h('div', { className: 'dsh-mr-section' },
          h('h3', { className: 'dsh-mr-section-title' }, t('imageApisTitle')),
          h('p', { className: 'dsh-mr-section-help' }, t('imageApisHelp')),
          data.imageProviders.length > 0
            ? h('p', { className: 'dsh-mr-section-help' }, t('testHint'))
            : null,
          data.imageProviders.length === 0
            ? h('div', { className: 'dsh-mr-banner' }, t('noProviders'))
            : data.imageProviders.map(provider => h('div', { className: 'dsh-mr-provider', key: provider.id },
              h('div', { className: 'dsh-mr-provider-meta' },
                h('span', { className: 'dsh-mr-provider-name' }, provider.label),
                h('span', { className: 'dsh-mr-muted' },
                  [
                    provider.model,
                    imageTypeLabel(t, provider.type),
                    provider.type !== 'comfyui' && provider.type !== undefined && provider.requestFormat === 'multipart'
                      ? t('requestMultipart')
                      : null,
                    provider.async === true ? t('fieldAsync') : null,
                  ].filter(Boolean).join(' · ')),
                h('span', { className: 'dsh-mr-mono' }, provider.baseURL),
                h('span', {
                  className: provider.apiKeyConfigured ? 'dsh-mr-muted dsh-mr-key--ok' : 'dsh-mr-muted',
                }, provider.apiKeyConfigured ? t('keyReady') : t('keyMissing')),
                testResult !== null && testResult.id === provider.id
                  ? h('span', {
                    className: `dsh-mr-test ${testResult.ok ? 'dsh-mr-test--ok' : 'dsh-mr-test--error'}`,
                    role: 'status',
                    'aria-live': 'polite',
                  }, testResult.text)
                  : null),
              h('div', { className: 'dsh-mr-provider-actions' },
                h('button', {
                  className: 'dsh-mr-button',
                  type: 'button',
                  disabled: busy !== '',
                  title: t('testHint'),
                  onClick: () => testProvider(provider),
                  'aria-label': `${t('testConnection')} ${providerName(t, provider)}`,
                }, busy === `test:${provider.id}` ? t('testingConnection') : t('testConnection')),
                h('span', { className: 'dsh-mr-muted' }, t('testCostNote')),
                h('button', {
                  className: 'dsh-mr-button',
                  type: 'button',
                  disabled: busy !== '',
                  onClick: () => editProvider(provider),
                  'aria-label': `${t('edit')} ${providerName(t, provider)}`,
                }, t('edit')),
                h('button', {
                  className: 'dsh-mr-button dsh-mr-button--danger',
                  type: 'button',
                  disabled: busy !== '' || removeBusy,
                  onClick: () => removeProvider(provider),
                  'aria-label': `${t('remove')} ${providerName(t, provider)}`,
                }, busy === `remove:${provider.id}` ? t('removing') : t('remove')))))),
        h('form', { className: 'dsh-mr-form', onSubmit: saveProvider },
          h('h3', { className: 'dsh-mr-section-title', style: { margin: 0 } }, t(editingId === '' ? 'addTitle' : 'editTitle')),
          h('div', { className: 'dsh-mr-form-grid' },
            h('div', { className: 'dsh-mr-field' },
              h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-label' }, t('fieldName')),
              h('input', {
                id: 'dsh-mr-provider-label',
                className: 'dsh-mr-input',
                type: 'text',
                required: true,
                maxLength: 80,
                'aria-invalid': formError !== '' ? true : undefined,
                value: form.label,
                placeholder: t('fieldNamePlaceholder'),
                disabled: busy !== '',
                onChange: event => setForm(previous => ({ ...previous, label: event.target.value })),
              })),
            h('div', { className: 'dsh-mr-field' },
              h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-type' }, t('fieldType')),
              h('select', {
                id: 'dsh-mr-provider-type',
                className: 'dsh-mr-select',
                value: form.type,
                disabled: busy !== '',
                onChange: event => {
                  setForm(previous => ({ ...previous, type: event.target.value }))
                  setFormError('')
                },
              },
              h('option', { value: 'openai-images' }, t('typeOpenAi')),
              h('option', { value: 'custom-images' }, t('typeCustom')),
              h('option', { value: 'comfyui' }, t('typeComfy'))),
              h('p', { className: 'dsh-mr-help' },
                t(form.type === 'custom-images' ? 'typeCustomHelp' : (form.type === 'comfyui' ? 'typeComfyHelp' : 'typeOpenAiHelp')))),
            h('div', { className: 'dsh-mr-field' },
              h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-base' },
                t(form.type === 'custom-images' ? 'fieldEndpoint' : (form.type === 'comfyui' ? 'fieldComfyBaseUrl' : 'fieldBaseUrl'))),
              h('input', {
                id: 'dsh-mr-provider-base',
                className: 'dsh-mr-input',
                type: 'url',
                required: true,
                maxLength: 2048,
                'aria-invalid': formError !== '' ? true : undefined,
                value: form.baseURL,
                placeholder: t(form.type === 'custom-images' ? 'fieldEndpointPlaceholder' : (form.type === 'comfyui' ? 'fieldComfyBaseUrlPlaceholder' : 'fieldBaseUrlPlaceholder')),
                disabled: busy !== '',
                onChange: event => setForm(previous => ({ ...previous, baseURL: event.target.value })),
              }),
              form.type === 'comfyui' ? h('p', { className: 'dsh-mr-help' }, t('fieldComfyBaseUrlHelp')) : null),
            ...(form.type === 'comfyui' ? [] : [
              h('div', { key: 'model', className: 'dsh-mr-field' },
                h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-model' }, t('fieldModel')),
                h('input', {
                  id: 'dsh-mr-provider-model',
                  className: 'dsh-mr-input',
                  type: 'text',
                  required: true,
                  maxLength: 200,
                  'aria-invalid': formError !== '' ? true : undefined,
                  value: form.model,
                  placeholder: t('fieldModelPlaceholder'),
                  disabled: busy !== '',
                  onChange: event => setForm(previous => ({ ...previous, model: event.target.value })),
                })),
            ]),
            ...(form.type === 'custom-images' || form.type === 'comfyui' ? [
              h('div', { key: 'auth-header', className: 'dsh-mr-field' },
                h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-auth-header' }, t('fieldAuthHeader')),
                h('input', {
                  id: 'dsh-mr-provider-auth-header',
                  className: 'dsh-mr-input',
                  type: 'text',
                  maxLength: 100,
                  autoComplete: 'off',
                  'aria-invalid': formError !== '' ? true : undefined,
                  value: form.authHeader,
                  placeholder: 'Authorization',
                  disabled: busy !== '',
                  onChange: event => setForm(previous => ({ ...previous, authHeader: event.target.value })),
                }),
                h('p', { className: 'dsh-mr-help' }, t('fieldAuthHeaderHelp'))),
              h('div', { key: 'auth-prefix', className: 'dsh-mr-field' },
                h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-auth-prefix' }, t('fieldAuthPrefix')),
                h('input', {
                  id: 'dsh-mr-provider-auth-prefix',
                  className: 'dsh-mr-input',
                  type: 'text',
                  maxLength: 40,
                  autoComplete: 'off',
                  'aria-invalid': formError !== '' ? true : undefined,
                  value: form.authPrefix,
                  placeholder: 'Bearer',
                  disabled: busy !== '',
                  onChange: event => setForm(previous => ({ ...previous, authPrefix: event.target.value })),
                }),
                h('p', { className: 'dsh-mr-help' }, t('fieldAuthPrefixHelp'))),
            ] : []),
            ...(form.type === 'comfyui' ? [] : [
              h('div', { key: 'request-format', className: 'dsh-mr-field' },
                h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-request-format' }, t('fieldRequestFormat')),
                h('select', {
                  id: 'dsh-mr-provider-request-format',
                  className: 'dsh-mr-select',
                  value: form.requestFormat,
                  disabled: busy !== '',
                  onChange: event => setForm(previous => ({ ...previous, requestFormat: event.target.value })),
                },
                h('option', { value: 'json' }, t('requestJson')),
                h('option', { value: 'multipart' }, t('requestMultipart')))),
              h('div', { key: 'async', className: 'dsh-mr-field', style: { gridColumn: '1 / -1' } },
                h('label', { className: 'dsh-mr-check' },
                  h('input', {
                    type: 'checkbox',
                    checked: form.async,
                    disabled: busy !== '',
                    onChange: event => setForm(previous => ({ ...previous, async: event.target.checked })),
                  }),
                  h('span', null, t('fieldAsync'))),
                h('p', { className: 'dsh-mr-check-help' }, t('fieldAsyncHelp'))),
              ...(form.async ? [
                h('div', { key: 'poll-url', className: 'dsh-mr-field', style: { gridColumn: '1 / -1' } },
                  h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-poll-url' }, t('fieldPollUrl')),
                  h('input', {
                    id: 'dsh-mr-provider-poll-url',
                    className: 'dsh-mr-input',
                    type: 'text',
                    required: true,
                    maxLength: 2048,
                    autoComplete: 'off',
                    'aria-invalid': formError !== '' ? true : undefined,
                    value: form.pollUrl,
                    placeholder: t('fieldPollUrlPlaceholder'),
                    disabled: busy !== '',
                    onChange: event => setForm(previous => ({ ...previous, pollUrl: event.target.value })),
                  }),
                  h('p', { className: 'dsh-mr-help' }, t('fieldPollUrlHelp'))),
                h('div', { key: 'poll-interval', className: 'dsh-mr-field' },
                  h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-poll-interval' }, t('fieldPollInterval')),
                  h('input', {
                    id: 'dsh-mr-provider-poll-interval',
                    className: 'dsh-mr-input',
                    type: 'number',
                    required: true,
                    min: 0.25,
                    max: 300,
                    step: 0.25,
                    'aria-invalid': formError !== '' ? true : undefined,
                    value: String(form.pollIntervalSeconds),
                    disabled: busy !== '',
                    onChange: event => setForm(previous => ({ ...previous, pollIntervalSeconds: event.target.value })),
                  }),
                  h('p', { className: 'dsh-mr-help' }, t('fieldPollIntervalHelp'))),
                h('div', { key: 'poll-timeout', className: 'dsh-mr-field' },
                  h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-poll-timeout' }, t('fieldPollTimeout')),
                  h('input', {
                    id: 'dsh-mr-provider-poll-timeout',
                    className: 'dsh-mr-input',
                    type: 'number',
                    required: true,
                    min: 1,
                    max: 3600,
                    step: 1,
                    'aria-invalid': formError !== '' ? true : undefined,
                    value: String(form.pollTimeoutSeconds),
                    disabled: busy !== '',
                    onChange: event => setForm(previous => ({ ...previous, pollTimeoutSeconds: event.target.value })),
                  }),
                  h('p', { className: 'dsh-mr-help' }, t('fieldPollTimeoutHelp'))),
              ] : []),
              h('div', { key: 'reference-support', className: 'dsh-mr-field', style: { gridColumn: '1 / -1' } },
                h('label', { className: 'dsh-mr-check' },
                  h('input', {
                    type: 'checkbox',
                    checked: form.supportsReferenceImage,
                    disabled: busy !== '',
                    onChange: event => setForm(previous => ({ ...previous, supportsReferenceImage: event.target.checked })),
                  }),
                  h('span', null, t('fieldReferenceSupport'))),
                h('p', { className: 'dsh-mr-check-help' }, t('fieldReferenceSupportHelp'))),
            ]),
            ...(form.type === 'comfyui' ? [
              h('div', { key: 'workflow', className: 'dsh-mr-field', style: { gridColumn: '1 / -1' } },
                h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-workflow' }, t('fieldComfyWorkflow')),
                h('textarea', {
                  id: 'dsh-mr-provider-workflow',
                  className: 'dsh-mr-textarea',
                  required: true,
                  rows: 10,
                  spellCheck: false,
                  'aria-invalid': formError !== '' ? true : undefined,
                  value: form.workflow,
                  placeholder: t('fieldComfyWorkflowPlaceholder'),
                  disabled: busy !== '',
                  onChange: event => setForm(previous => ({ ...previous, workflow: event.target.value })),
                }),
                h('p', { className: 'dsh-mr-help' }, t('fieldComfyWorkflowHelp'))),
              h('div', { key: 'prompt-path', className: 'dsh-mr-field' },
                h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-prompt-path' }, t('fieldPromptPath')),
                h('input', {
                  id: 'dsh-mr-provider-prompt-path',
                  className: 'dsh-mr-input',
                  type: 'text',
                  required: true,
                  maxLength: 500,
                  autoComplete: 'off',
                  'aria-invalid': formError !== '' ? true : undefined,
                  value: form.promptPath,
                  placeholder: t('fieldPromptPathPlaceholder'),
                  disabled: busy !== '',
                  onChange: event => setForm(previous => ({ ...previous, promptPath: event.target.value })),
                }),
                h('p', { className: 'dsh-mr-help' }, t('fieldPromptPathHelp'))),
              h('div', { key: 'negative-path', className: 'dsh-mr-field' },
                h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-negative-path' }, t('fieldNegativePath')),
                h('input', {
                  id: 'dsh-mr-provider-negative-path',
                  className: 'dsh-mr-input',
                  type: 'text',
                  maxLength: 500,
                  autoComplete: 'off',
                  value: form.negativePromptPath,
                  disabled: busy !== '',
                  onChange: event => setForm(previous => ({ ...previous, negativePromptPath: event.target.value })),
                }),
                h('p', { className: 'dsh-mr-help' }, t('fieldNegativePathHelp'))),
              h('div', { key: 'output-node', className: 'dsh-mr-field' },
                h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-output-node' }, t('fieldOutputNode')),
                h('input', {
                  id: 'dsh-mr-provider-output-node',
                  className: 'dsh-mr-input',
                  type: 'text',
                  maxLength: 100,
                  autoComplete: 'off',
                  value: form.outputNodeId,
                  placeholder: t('fieldOutputNodePlaceholder'),
                  disabled: busy !== '',
                  onChange: event => setForm(previous => ({ ...previous, outputNodeId: event.target.value })),
                }),
                h('p', { className: 'dsh-mr-help' }, t('fieldOutputNodeHelp'))),
              h('div', { key: 'image-path', className: 'dsh-mr-field' },
                h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-image-path' }, t('fieldImagePath')),
                h('input', {
                  id: 'dsh-mr-provider-image-path',
                  className: 'dsh-mr-input',
                  type: 'text',
                  maxLength: 500,
                  autoComplete: 'off',
                  value: form.imagePath,
                  disabled: busy !== '',
                  onChange: event => setForm(previous => ({ ...previous, imagePath: event.target.value })),
                }),
                h('p', { className: 'dsh-mr-help' }, t('fieldImagePathHelp'))),
              h('div', { key: 'mask-path', className: 'dsh-mr-field' },
                h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-mask-path' }, t('fieldMaskPath')),
                h('input', {
                  id: 'dsh-mr-provider-mask-path',
                  className: 'dsh-mr-input',
                  type: 'text',
                  maxLength: 500,
                  autoComplete: 'off',
                  value: form.maskPath,
                  disabled: busy !== '',
                  onChange: event => setForm(previous => ({ ...previous, maskPath: event.target.value })),
                }),
                h('p', { className: 'dsh-mr-help' }, t('fieldMaskPathHelp'))),
              h('div', { key: 'comfy-poll-interval', className: 'dsh-mr-field' },
                h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-comfy-poll-interval' }, t('fieldPollInterval')),
                h('input', {
                  id: 'dsh-mr-provider-comfy-poll-interval',
                  className: 'dsh-mr-input',
                  type: 'number',
                  required: true,
                  min: 0.25,
                  max: 300,
                  step: 0.25,
                  'aria-invalid': formError !== '' ? true : undefined,
                  value: String(form.pollIntervalSeconds),
                  disabled: busy !== '',
                  onChange: event => setForm(previous => ({ ...previous, pollIntervalSeconds: event.target.value })),
                }),
                h('p', { className: 'dsh-mr-help' }, t('fieldPollIntervalHelp'))),
              h('div', { key: 'comfy-poll-timeout', className: 'dsh-mr-field' },
                h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-comfy-poll-timeout' }, t('fieldPollTimeout')),
                h('input', {
                  id: 'dsh-mr-provider-comfy-poll-timeout',
                  className: 'dsh-mr-input',
                  type: 'number',
                  required: true,
                  min: 1,
                  max: 3600,
                  step: 1,
                  'aria-invalid': formError !== '' ? true : undefined,
                  value: String(form.pollTimeoutSeconds),
                  disabled: busy !== '',
                  onChange: event => setForm(previous => ({ ...previous, pollTimeoutSeconds: event.target.value })),
                }),
                h('p', { className: 'dsh-mr-help' }, t('fieldPollTimeoutHelp'))),
            ] : []),
            h('div', { className: 'dsh-mr-field', style: { gridColumn: '1 / -1' } },
              h('label', { className: 'dsh-mr-label', htmlFor: 'dsh-mr-provider-key' }, t('fieldKey')),
              h('input', {
                id: 'dsh-mr-provider-key',
                className: 'dsh-mr-input',
                type: 'password',
                autoComplete: 'off',
                maxLength: 4096,
                'aria-invalid': formError !== '' ? true : undefined,
                value: form.apiKey,
                placeholder: editingId === '' ? t('fieldKeyPlaceholder') : t('fieldKeyKeep'),
                disabled: busy !== '',
                onChange: event => setForm(previous => ({ ...previous, apiKey: event.target.value })),
              }),
              h('p', { className: 'dsh-mr-help' }, editingId === '' ? t('fieldKeyOptional') : t('fieldKeyKeep')))),
          formError ? h('div', {
            id: 'dsh-mr-form-error',
            className: 'dsh-mr-banner dsh-mr-banner--error',
            role: 'alert',
            'aria-live': 'assertive',
          }, formError) : null,
          h('div', { className: 'dsh-mr-actions' },
            h('button', {
              className: 'dsh-mr-button dsh-mr-button--primary',
              type: 'submit',
              disabled: busy !== '',
            }, busy === 'image' ? t('saving') : t(editingId === '' ? 'saveImage' : 'saveImageEdit')),
            editingId === '' ? null : h('button', {
              className: 'dsh-mr-button',
              type: 'button',
              disabled: busy !== '',
              onClick: resetForm,
            }, t('cancelEdit')))))
    }

    return {
      inject: ['slots', 'locale', 'sessions'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, STRINGS))
        const selectVirtualModel = async sessionId => {
          const binding = ctx.sessions?.binding?.(sessionId)
          if (binding?.ctx?.remote?.session?.selectModel !== undefined) {
            return binding.ctx.remote.session.selectModel({
              sessionId,
              provider: 'model-roles',
              model: 'multi',
            })
          }
          const service = ctx.get('modelDirectories')
          if (service !== undefined && typeof service.directoryFor === 'function') {
            return service.directoryFor(sessionId).select({ provider: 'model-roles', model: 'multi' })
          }
          const remote = ctx.get('remote')
          if (remote?.session?.selectModel !== undefined) {
            return remote.session.selectModel({ sessionId, provider: 'model-roles', model: 'multi' })
          }
          throw new Error('Model selection service is unavailable. Choose Multi-model roles from the model picker manually.')
        }
        ctx.slots.inject('settings.models.footer', () => ctx.slots.register({
          name: 'settings.models.footer',
          id: 'model-roles',
          order: 20,
          label: () => t('title'),
          locale: NS,
          inject: () => ({ t }),
        }, SettingsPanel))
        ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock',
          id: 'model-roles',
          order: 15,
          label: () => t('title'),
          locale: NS,
          inject: () => ({ t, selectVirtualModel }),
        }, DockPanel))
        ctx.slots.inject('conversation.input.model.options', () => ctx.slots.register({
          name: 'conversation.input.model.options',
          id: 'model-roles-mode',
          order: 20,
          label: () => t('execModeLabel'),
          locale: NS,
        }, ModeMenuRow))
        ctx.slots.inject('conversation.input.model.pane', () => ctx.slots.register({
          name: 'conversation.input.model.pane',
          key: 'model-roles-mode',
          locale: NS,
        }, ModeMenuPane))
      },
    }
  },
})
