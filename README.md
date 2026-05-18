<div align="center">

# 🎨 Visual Feedback — Chrome Extension

### 标记页面元素，贴上参考图，一键复制给 Claude Code

纯标注工具，零 AI 集成。你标注，你复制，你粘贴。

</div>

---

## ✨ 功能

- 🖱 **悬停检视** — 元素 box model 可视化（margin/padding/border）
- 📌 **点击注解** — 用自然语言描述想修改什么
- 📷 **图片上传** — 贴设计稿/参考图（文件选择、粘贴、拖拽）
- 📋 **一键复制** — Markdown 或 JSON 格式，粘贴给 Claude Code
- 📂 **侧边栏** — 管理所有注解，点击图片预览大图
- 💾 **本地存储** — 所有数据存浏览器本地，不上传任何服务器

---

## 🚀 安装（3步）

**1. 下载项目**
```bash
git clone https://gitee.com/mr-seal/visual-feedback-extension.git
```

**2. 加载扩展**
- 打开 Chrome → 地址栏输入 `chrome://extensions/`
- 开启右上角 "开发者模式"
- 点击 "加载已解压的扩展程序"
- 选择 `visual-feedback-extension` 文件夹

**3. 开始使用**
- 打开任何网页
- 点击浏览器工具栏的 Visual Feedback 图标
- 打开开关 → 开始标注

---

## 🎮 使用方式

### 标注流程

```
1. 点击插件图标 → 开启
2. 悬停页面元素 → 看到 box model 高亮
3. 点击想修改的元素 → 弹出注解窗口
4. 输入修改描述 → 可选上传参考图
5. 保存注解 → 元素上出现 📌 标记
6. 重复标注更多元素...
7. 点击 "📋 复制为 Markdown" → 粘贴到 Claude Code
```

### 快捷键

| 快捷键 | 功能 |
|--------|------|
| `Ctrl+Shift+D` | 切换标注模式开/关 |
| `Ctrl+V` / `Cmd+V` | 粘贴图片到注解 |
| `Esc` | 关闭注解弹窗 |

### 复制到 Claude Code 的内容示例

```markdown
# Visual Feedback Annotations
Page: http://localhost:3000/

## Annotation 1
- **Element:** `div.hero > h1.title`
- **Tag:** h1 | **Classes:** title
- **Current styles:** font-size: 24px, color: rgb(51, 51, 51)
- **Size:** 800×48px at (100, 200)
- **Feedback:** 字体改大到 48px，加粗，颜色改深蓝
- **Reference images:** 1 attached
```

---

## 📁 项目结构

```
visual-feedback-extension/
├── manifest.json           # Chrome Extension Manifest V3
├── icons/                  # 扩展图标
├── popup/                  # 点击图标弹出的面板
│   ├── popup.html
│   └── popup.js
├── content/                # 注入页面的内容脚本
│   ├── overlay.js          # 核心：悬停检视 + 点击注解 + 图片上传
│   └── overlay.css         # 样式（暗色主题）
├── sidepanel/              # 侧边栏：注解管理
│   ├── panel.html
│   └── panel.js
├── background/
│   └── service-worker.js   # 后台：消息传递 + 存储
└── utils/
    └── export.js           # 导出格式化（Markdown / JSON）
```

---

## 🔒 隐私

- ❌ 不上传任何数据到外部服务器
- ❌ 不联网
- ✅ 所有注解数据存在浏览器 `chrome.storage.local`
- ✅ 图片以 base64 形式存在本地
- ✅ 完全离线工作

---

## 🤝 配合 Claude Code 使用

1. 在浏览器中标注好所有要修改的元素
2. 点击 "📋 复制为 Markdown"
3. 打开 Claude Code（或其他 AI 编码助手）
4. 粘贴标注内容
5. 告诉 Claude："按照这些标注修改我的代码"

就是这么简单。标注在浏览器里做，AI 在终端里用。

---

## ⚙️ 技术栈

- Chrome Extension Manifest V3
- 零外部依赖
- 纯 Vanilla JS
- 无构建步骤

## 📄 License

MIT
