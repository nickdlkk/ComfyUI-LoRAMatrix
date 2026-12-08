# Changelog

## 0.3.0

### 新增

- **LoRA 可搜索选择器**：点击 LoRA 行弹出搜索面板
  - 即时过滤；空格分隔多关键词；可匹配目录名（如 `moss yq`）
  - `↑↓` 移动、`Enter` 确认、`Esc` 关闭
  - 同栈内已使用的 LoRA 标注「已在用」，缺失文件标 ⚠
- 目录名截断修复：`Moss_image/xxx` 之前会算成 `Moss_image/moss-yq_c1-`

### 验证

- DOM stub 单测跑真实代码路径：4 项列表、单关键词 `yq` → 1 项、多关键词 `krea2 turbo` → 1 项、无匹配显示「没有匹配项」、`↓`+`Enter` 选中并关闭

## 0.2.0

### 新增

- **模式开关（LoRA 框页脚）：`批量` / `边跑边发`**
  - 批量：1 个 prompt，跑完所有组合后统一发送
  - 边跑边发：点 Queue 时把当前图拆成 N 个单组合 prompt 依次入队，每张生成完立刻执行发送节点
  - 模式存于节点 `properties.comboMode`，随工作流保存
- `web/split_batch.js`：纯函数拆分模块（不依赖 ComfyUI 运行时，可用 node 直接单测）
- 分批提交时 `SaveImage` 文件名自动加 `_c00`/`_c01`… 后缀，便于对照

### 验证

- `split_batch.js` 单测：6 个组合 → 6 个变体，每个只有 1 模型 + 1 栈，节点数不变
- 端到端：拆出的变体逐个提交真实跑通（21.7s / 9.9s），每次只有 1 个组合、1 次发送

## 0.1.0

首个公开版本。

### 节点

- `UNETRadioLoader` —— UNET 单选加载器（互斥单选），行为对齐核心 `UNETLoader`
- `UNETMultiLoader` —— 多模型加载器（多选），输出 `MODEL` 列表
- `MOSSMultiLoraStackLoader` —— 多 LoRA 栈加载器，输出 模型数 × 栈数 的组合列表
- `MOSSComboBatchLoader` —— 单节点版「模型 × LoRA 组合」批量加载器
- `ImageGridFromList` —— 批次总览拼接（`INPUT_IS_LIST`，一次收全批图像）

### 前端

- 模型下拉选择；**LoRA 可搜索弹窗**（多关键词、目录匹配、键盘 ↑↓/Enter/Esc、已用项标注、缺失标记）
- 支持强度（模型 / CLIP）、备注、缺失文件标记
- 页脚实时显示 `N 模型 × M 组合 = K 张`
- 「拆成单 LoRA」按钮：把多 LoRA 的叠加行一键拆成每条一行
- 叠加多条高强度 LoRA 时栈头橙色 `⚠` 提醒

### 验证

- 与核心 `LoraLoader` 串联的结果**像素级一致**（max diff = 0，单 LoRA / 三 LoRA 均验证）
- 完整两段流程（25 步 + `LatentUpscaleBy` + 第二段 `KSamplerAdvanced`）批量与单张一致
- 示例工作流 1 次 prompt → 4 张 + 1 张总览
