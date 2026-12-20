# 发布与维护

当前发布状态：

- npm 包：`dsh-multi-model-roles@0.9.1`
- GitHub：<https://github.com/pan-318/dsh-multi-model-roles>
- 许可证：MIT
- 当前 DSH profile 使用 npm 版 `dsh-multi-model-roles`
- 本目录 `E:\ds插件\插件1\dsh-model-roles` 是后续唯一开发源
- 待发布版本：`0.10.1`（会话级执行模式；已打包到 `release/dsh-multi-model-roles-0.10.1.tgz`，发布后把 npm 包一行改为该版本）

`package.json`、`cordis.patch.yml` 和 `client.js` 中的包名 / 模块 id 已统一为 `dsh-multi-model-roles`，`repository`、`homepage` 和 `bugs` 字段已指向 GitHub 仓库。

## 后续更新流程

1. 直接在这个目录修改代码、测试和文档。
2. 提升版本号，例如：

   ```powershell
   npm.cmd version patch --no-git-tag-version
   ```

3. 运行检查：

   ```powershell
   node --check index.js
   node --check client.js
   node --test
   npm.cmd pack --dry-run
   ```

4. 发布新版本。当前 npm 已登录时可以直接发布；未登录时先 `npm.cmd login`：

   ```powershell
   npm.cmd publish --access public
   ```

   也可以在 npm 网站的 **Access Tokens** 页面临时生成一个 Granular Token：权限选 **Read and write (publish and stage)**，包范围选 **All packages**，并勾选 **Bypass two-factor authentication (2FA)**。发布后立即撤销令牌。

5. 更新 GitHub 仓库。本机没有内置 `git` 命令；可以安装 Git for Windows 或 GitHub Desktop 后提交推送，也可以在 GitHub 网页上上传被修改的文件并覆盖旧文件：

   ```powershell
   git add .
   git commit -m "Release dsh-multi-model-roles <version>"
   git push
   ```

6. 回到 DSH 的「插件」页面更新已安装的 npm 版，或通过 `plugin_manager` 安装/更新到新版本。刚发布 24 小时内必要时明确写版本号：

   ```text
   dsh-multi-model-roles@<version>
   ```

不要提交任何 API Key、Token 或本地配置。插件运行文件、文案、图标、README 和 docs 会进入 npm 包；`tests` 只保留在 GitHub 仓库和开发目录中。

## 提交到 DSH 社区目录

GitHub 仓库公开满 1 天后，向 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 提 PR，只新增文件 `data/plugins/pan-318__dsh-multi-model-roles.yml`，不要修改自动生成的 README：

```yaml
url: https://github.com/pan-318/dsh-multi-model-roles
name: pan-318/dsh-multi-model-roles
category: model
description:
  en: Adds an optional Multi-model roles entry to the DSH model picker. A primary model plans and verifies while optional execution, vision, and image-generation roles are used only when selected, reusing DSH model settings and credentials.
  zh: 在 DeepSeek Harness 的模型选择器中增加可选的「多模型分工」模型。主力模型负责规划和验收，执行、识图和生图角色按需可选，并复用 DSH 的模型配置与凭据。
```

`description.en` 必须是单行且以句号结尾。分类 `model` 是按功能选择的最接近项，维护者可能调整分类。
