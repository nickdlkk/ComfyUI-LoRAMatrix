# Changelog

## 0.1.0

首个公开版本。

### 节点

- `UNETRadioLoader` —— UNET 单选加载器（互斥单选），行为对齐核心 `UNETLoader`
- `UNETMultiLoader` —— 多模型加载器（多选），输出 `MODEL` 列表
- `MOSSMultiLoraStackLoader` —— 多 LoRA 栈加载器，输出 模型数 × 栈数 的组合列表
- `MOSSComboBatchLoader` —— 单节点版「模型 × LoRA 组合」批量加载器
- `ImageGridFromList` —— 批次总览拼接（`INPUT_IS_LIST`，一次收全批图像）

### 前端

- 模型 / LoRA 均为下拉选择，支持强度（模型 / CLIP）、备注、缺失文件标记
- 页脚实时显示 `N 模型 × M 组合 = K 张`
- 「拆成单 LoRA」按钮：把多 LoRA 的叠加行一键拆成每条一行
- 叠加多条高强度 LoRA 时栈头橙色 `⚠` 提醒

### 验证

- 与核心 `LoraLoader` 串联的结果**像素级一致**（max diff = 0，单 LoRA / 三 LoRA 均验证）
- 完整两段流程（25 步 + `LatentUpscaleBy` + 第二段 `KSamplerAdvanced`）批量与单张一致
- 示例工作流 1 次 prompt → 4 张 + 1 张总览
