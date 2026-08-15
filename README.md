# MinerU to Zotero

将 Zotero 中的 PDF 解析为 Markdown，并把 PDF 高亮按原文位置和颜色同步到 Markdown。插件支持 MinerU 及多种本地/云端解析后端，也可以按自定义目录规则完整导出 Markdown、仅高亮笔记和图片。

## 主要功能

- **PDF 转 Markdown**：选中文献条目或 PDF 附件，右键点击 **将PDF解析为Markdown文件**。选择文献条目时，插件会自动找到其中的 PDF。外部导出根目录留空时，结果保存为 Zotero 附件；设置外部目录后，正文 Markdown、可选的高亮 Markdown 和图片只保存到外部目录，不在 Zotero 条目下重复创建 Markdown。
- **将 PDF 高亮同步到正文 Markdown**：插件会在解析后的原文位置标出 PDF 高亮，并尽量保持与 PDF 高亮一致的颜色。Parsed Markdown 只同步高亮范围和颜色，不写入高亮注释。新增、删除或修改 PDF 高亮后，再次执行右键命令即可更新现有 Markdown，不会重复解析 PDF，也不会把高亮内容额外堆叠在文末。
- **生成带大纲的高亮 Markdown**：启用“额外导出仅高亮的内容”后，插件会生成独立的 `Highlight - {论文名}.md`。该文件只保留 PDF 中的高亮内容，同时保留 PDF 的章节大纲，并把每条高亮放到对应章节标题下；高亮带有注释时，注释原文会直接显示在该条高亮的下一行，不添加标签或额外格式。

## 系统要求

- Zotero 7、8 或 9 桌面版。
- 使用云端后端时需要网络连接及对应服务凭据。
- 使用 markitdown 或 docling 时，需要先在本机安装相应命令行工具。

本插件已在 macOS 上使用 Zotero 9.0.6 完成实际安装与端到端验证。

## 安装

1. 打开仓库的 [Releases](https://github.com/Jiahaohong/mineru-to-zotero/releases) 页面，下载最新版 `mineru-to-zotero.xpi`。
2. 在 Zotero 中打开 **工具 → 插件**。
3. 点击插件管理页右上角的齿轮，选择 **Install Add-on From File… / 从文件安装插件…**。
4. 选择下载的 XPI 文件并按提示完成安装。

## 配置

安装后打开 **Zotero 设置 → Document Parser**。设置会自动保存，也可以点击底部的 **保存设置** 手动确认。

### 解析后端

#### MinerU

- API Token 非空时使用 Precision API，可获取解析结果中的图片和分页信息。
- Token 为空时默认使用免费 Agent API；可以关闭“无 Token 时使用免费接口”。
- 可分别设置 OCR、公式识别、表格识别和语言提示。
- MinerU Token 可在 [MinerU API 管理页面](https://mineru.net/apiManage/token) 获取。

#### markitdown

```bash
pip install 'markitdown[all]'
```

设置中的命令可以填写 `markitdown`，也可以填写可执行文件的完整路径。本地 CLI 不提取图片。

#### docling

```bash
pip install docling
```

设置中的命令可以填写 `docling`，也可以填写可执行文件的完整路径。默认 PDF 后端失败时，插件会使用 `pypdfium2` 重试。

#### 其他云端后端

- Vision LLM OCR：填写 OpenAI-compatible Base URL、API Key、视觉模型和提示词。
- 百度 OCR：填写 API Key 与 Secret Key。
- TextIn：填写 App ID 与 Secret Code。
- Doc2X：填写 API Key。

配置后可点击 **测试当前后端** 检查连通性，或点击 **检测配置** 查看当前设置是否完整。

### 文件名和导出路径

- **MinerU 解析 Markdown 文件名前缀**：默认为 `Parsed - `，例如 `Parsed - Paper.md`。
- **高亮 Markdown 文件名前缀**：默认为 `Highlight - `，例如 `Highlight - Paper.md`。
- **额外导出仅高亮的内容**：启用后额外创建高亮 Markdown，保留 PDF 大纲结构，不使用引用块格式。
- **外部导出根目录**：留空时保存为 Zotero 附件；填写绝对路径后切换为外部唯一存储，Markdown 与图片只写入外部目录，不再创建 Zotero Markdown 附件。
- **Markdown 保存文件夹**：支持 `{filename}` 和 `{date}`。
- **图片附件保存文件夹**：支持 `{filename}`、`{date}` 和 `{noteName}`。
- **图片附件重命名**：支持保留原名、`{noteName}-{序号}`、`{date}-{序号}` 或自定义模板；自定义模板支持 `{noteName}`、`{index}`、`{date}` 和 `{ext}`。

## 使用方法

1. 在 Zotero 文献库中选中一个包含 PDF 的文献条目，或直接选中一个 PDF 附件。
2. 右键点击 **将PDF解析为Markdown文件**。
3. 首次处理时等待解析完成。未设置外部根目录时，插件在 Zotero 条目下创建结果；设置外部根目录后，结果只写入指定目录。
4. 如果启用了“额外导出仅高亮的内容”，插件还会在相同 Markdown 文件夹中创建独立的高亮 Markdown。
5. 后续新增、删除或修改 PDF 高亮后，再次执行同一菜单命令即可增量更新，无需重新调用解析服务。

当条目已有解析结果时，插件会执行以下流程：

1. 根据保存模式识别 Zotero 附件或外部目录中的正文 Markdown。
2. 外部唯一存储模式会通过轻量状态索引定位上一次结果；如果前缀或路径变化，会生成当前设置对应的新文件，旧外部文件保持不变。
3. 清理旧的插件高亮及 `0.1.21` 生成的脚注，再按当前 PDF 注释在正文原位重建带颜色的高亮；Parsed Markdown 不保留注释文本。
4. 更新仅高亮 Markdown 的大纲、高亮和紧随其后的注释原文。
5. 外部正文及其引用图片存在时不会重新调用解析服务；作为唯一副本的外部正文或图片被删除后，下一次右键处理会重新解析 PDF。

## 生成内容

以 `Paper.pdf` 为例，外部根目录留空时会在 Zotero 条目下形成：

```text
Paper（文献条目）
├── Paper.pdf
├── Parsed - Paper.md
│   └── 同一附件存储目录：图片、mineru-pages.json
└── Highlight - Paper.md（启用“额外导出仅高亮的内容”后）
```

- `Parsed - Paper.md`：完整解析正文，PDF 高亮直接标记在对应原文上，不包含高亮注释。
- `Highlight - Paper.md`：仅包含 PDF 高亮，并按 PDF 大纲组织；注释原文直接放在对应高亮的下一行。
- `mineru-pages.json`：MinerU 分页索引，只保存在 Zotero 内部，不导出到外部目录。
- 图片：与正文 Markdown 保存在同一个 Zotero attachment storage 目录，Markdown 中使用裸文件名引用。

设置外部根目录后，Zotero 条目下只保留原 PDF，外部目录成为唯一内容来源：

```text
Paper（文献条目）
└── Paper.pdf

外部目录
├── Parsed - Paper.md
├── Highlight - Paper.md（可选）
└── Paper-1.png、Paper-2.png …
```

插件仅在 Zotero 配置目录中保存轻量的 `state.json` 和固定名 `mineru-pages.json`，用于定位外部文件和按页匹配高亮；其中不包含 Markdown 正文或图片副本。切换到外部唯一存储后，已有 Zotero Markdown 附件不会被自动删除，但插件会将其迁移到外部目录并停止更新内部副本，避免未经确认删除用户数据。

## 从源码构建

```bash
git clone https://github.com/Jiahaohong/mineru-to-zotero.git
cd mineru-to-zotero
npm test
npm run check
npm run build
```

项目测试使用 Node.js 内置测试框架，无需安装第三方 npm 依赖。`npm run build` 会生成 `mineru-to-zotero-<version>.xpi`。

## 项目结构

- `bootstrap.js`：Zotero 插件生命周期及偏好页注册。
- `document-parser.js`：右键菜单、PDF 查找、解析后端、附件保存、外部导出和高亮同步。
- `core.js`：Markdown、图片链接、分页匹配和高亮匹配的可测试核心逻辑。
- `preferences.*`：设置界面与自动保存逻辑。
- `tests/`：Node 单元测试及 Zotero 集成测试脚本。

## 许可证

本项目使用 [MIT License](LICENSE)。

## 致谢

特别感谢 [mineru-to-obsidian](https://github.com/luffysolution-svg/mineru-to-obsidian) 项目。本插件的多后端解析、路径模板和附件重命名设计均受其启发，并在此基础上适配了 Zotero 的条目、附件、高亮和大纲工作流。
