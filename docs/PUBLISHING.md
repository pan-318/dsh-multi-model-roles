# 发布清单

这个发布副本使用公开包名 `dsh-multi-model-roles`、版本 `0.7.0`、MIT 许可证。`package.json`、`cordis.patch.yml` 和 `client.js` 中的包 id 已同步改好，`private` 已移除。

## 1. 创建公开 GitHub 仓库

在 GitHub 新建公开仓库 `dsh-multi-model-roles`，并为仓库添加 `dsh-plugin` topic。仓库必须至少创建满 1 天才能提交到公开目录。

`package.json` 已按这个仓库地址写好 `repository`、`homepage` 和 `bugs` 字段：

```json
"repository": {
  "type": "git",
  "url": "git+https://github.com/pan-318/dsh-multi-model-roles.git"
},
"homepage": "https://github.com/pan-318/dsh-multi-model-roles#readme",
"bugs": {
  "url": "https://github.com/pan-318/dsh-multi-model-roles/issues"
}
```

这台机器目前没有可用的 `git` 命令。安装 Git for Windows 或 GitHub Desktop 后，在本目录执行：

```powershell
git init -b main
git add .
git commit -m "Release dsh-multi-model-roles 0.7.0"
git remote add origin https://github.com/pan-318/dsh-multi-model-roles.git
git push -u origin main
```

## 2. 登录 npm 并发布

当前 npm 没有登录。PowerShell 禁止运行 `npm.ps1`，请使用 `npm.cmd`：

```powershell
npm.cmd login
npm.cmd whoami
npm.cmd pack --dry-run
npm.cmd publish --access public
```

不要上传 API Key 或个人配置；这个包只包含插件代码、文案、文档和测试。

刚发布 24 小时内的版本，在 DSH 中安装时请明确写版本：

```text
dsh-multi-model-roles@0.7.0
```

## 3. 提交到 DSH 社区插件目录

对 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 提 PR，只新增一个文件 `data/plugins/pan-318__dsh-multi-model-roles.yml`，不要修改生成的 README：

```yaml
url: https://github.com/pan-318/dsh-multi-model-roles
name: pan-318/dsh-multi-model-roles
category: model
description:
  en: Adds an optional Multi-model roles entry to the DSH model picker. A primary model plans and verifies while optional execution, vision, and image-generation roles are used only when selected, reusing DSH model settings and credentials.
  zh: 在 DeepSeek Harness 的模型选择器中增加可选的「多模型分工」模型。主力模型负责规划和验收，执行、识图和生图角色按需可选，并复用 DSH 的模型配置与凭据。
```

`description.en` 必须是单行且以句号结尾；如含英文冒号加空格需要给值加引号。分类 `model` 是按功能选择的最接近项，维护者可能调整分类。

## 发布前检查

```powershell
node --check index.js
node --check client.js
node --test
npm.cmd pack --dry-run
```

16 项测试通过；`npm pack --dry-run` 应只包含运行文件、文案、图标、README 和 docs，不包含测试、缓存或 `.git`.
