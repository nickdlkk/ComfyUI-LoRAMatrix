# ComfyUI-LoRAMatrix

一次运行跑完 **多个模型 × 多个 LoRA 组合**，结果自动累加到同一个预览、并可选拼成一张总览大图。

> English: [README.en.md](README.en.md)

---

## 它解决什么问题

ComfyUI 默认一次只能加载一个底模。想对比「A 模型 + 甲 LoRA」「A 模型 + 乙 LoRA」「B 模型 + 甲 LoRA」……

通常要手动改 3 次、跑 3 次。本插件把加载器改造成**输出列表**，利用 ComfyUI 执行器原生的 **列表广播（list broadcast）**：

- 加载器输出 `MODEL` 列表 → 下游 LoRA / 采样 / 解码 / 预览 / 保存**整条链自动逐项执行**
- 一次 `/prompt`，N 个组合，N 张图
- `PreviewImage` 会在同一个节点里累加显示全部结果（原生行为，无需额外节点）

**不需要**改采样器，**不需要**在节点里循环采样，**不需要**写自定义预览节点。

---

## 节点

| 节点 | 类名 | 作用 |
|---|---|---|
| **UNET 单选加载器 (Radio)** | `UNETRadioLoader` | 一个节点里放多个模型，每次只启用一个（互斥单选）。行为等价原生 `UNETLoader` |
| **多模型加载器（多选）** | `UNETMultiLoader` | 勾几个模型就输出几个 `MODEL`（列表广播） |
| **多 LoRA 栈加载器** | `MOSSMultiLoraStackLoader` | 每行 = **一整套 LoRA（栈内叠加）**；接在模型加载器后面，输出 **模型数 × 栈数** 的 `MODEL` 列表，即笛卡尔积 |
| **模型×LoRA 组合批量加载器（单框）** | `MOSSComboBatchLoader` | 单节点版本：每行 = 一个模型 + 它自己的 LoRA 栈。不想串两个节点时用 |
| **批次总览拼接（列表）** | `ImageGridFromList` | 唯一声明 `INPUT_IS_LIST` 的网格节点：一次收全批图像，拼成一张总览大图 |

### 输出

| 节点 | 输出 |
|---|---|
| `UNETRadioLoader` | `MODEL`, `model_name` |
| `UNETMultiLoader` | `MODEL`(列表), `model_name`(列表) |
| `MOSSMultiLoraStackLoader` | `MODEL`(列表), `combo_name`(列表), `CLIP`(列表) |
| `MOSSComboBatchLoader` | `MODEL`(列表), `combo_name`(列表), `model_name`(列表) |
| `ImageGridFromList` | `grid`(单张), `count`(INT) |

把 `combo_name` 接到 `SaveImage.filename_prefix`，文件名就自动带组合名：

```
01_Moss-Photographic_sftInt810_int8-25步★★★___moss-yq_c1-st6000@0.8_00001_.png
02_Moss-Photographic_sftInt810_int8-25步★★★___moss-cnn_c1-st7000@0.8_00001_.png
...
```

---

## 安装

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/nickdlkk/ComfyUI-LoRAMatrix.git
```

重启 ComfyUI，浏览器 **Ctrl+F5 强刷**（前端 JS 有缓存）。

- 无额外 pip 依赖，只用到 ComfyUI 内置的 `folder_paths` / `comfy.sd`
- 也支持 ComfyUI-Manager → *Install via Git URL*

---

## 快速开始：模型 × LoRA 组合

```
UNETMultiLoader ──MODEL──► MOSSMultiLoraStackLoader ──MODEL──► KSampler ─► VAEDecode ─┬─► SaveImage
        └──model_name──────────────┘                                                      └─► ImageGridFromList ─► SaveImage / PreviewImage
                            └──combo_name──► SaveImage.filename_prefix
```

1. **多模型加载器**：勾 2 个底模 → 页脚显示 `2 模型`
2. **多 LoRA 栈加载器**：建 2 行，每行挂 1 条 LoRA → 页脚显示 `2 模型 × 2 组合 = 4 张`
   - LoRA 选择器是**可搜索弹窗**：输入关键词即时过滤，空格分隔可多关键词，也能匹配目录名（如 `moss yq`）；`↑↓` 选择、`Enter` 确认、`Esc` 关闭；同栈中已用过的 LoRA 会标注「已在用」
   - 页脚按钮：`全选 / 取消全选`（取消会还原之前的勾选组合）、`全部展开 / 全部收缩`（只改展开状态，不影响勾选）
   - 每个栈头左侧有 `⠿` 拖拽手柄：**拖到目标栈头上半 = 插到它前面，下半 = 插到它后面**；顺序随工作流保存，也决定组合的执行与命名顺序
   - 节点可拖右下角伸缩；内容多时列表内部滚动，勾选/展开不会跳回顶部
3. 跑一次 = 4 张图 + 1 张 2×2 总览

可直接导入 `examples/api_two_models_two_stacks.json`（API 格式，已实测跑通：1 次 prompt → 4 张 + 1 张总览，40 秒）。

```bash
curl -X POST http://127.0.0.1:8188/prompt \
  -H 'Content-Type: application/json' \
  -d "{\"prompt\": $(cat examples/api_two_models_two_stacks.json)}"
```

---

## 两种运行模式：批量 / 边跑边发

LoRA 框页脚有模式开关（`批量` 绿 / `边跑边发` 橙），保存在工作流里。

| 模式 | 一次 Queue 发生了什么 | 发送节点什么时候跑 |
|---|---|---|
| **批量**（默认） | 1 个 prompt，模型/LoRA/采样按列表广播跑 N 次 | 全部图片生成完，才统一执行一次（N 张并发发送） |
| **边跑边发** | 拆成 **N 个单组合 prompt** 依次入队 | 每个任务生成完**立刻**执行自己的发送节点 |

为什么批量模式做不到"生成一张发一张"：ComfyUI 的调度单位是**节点**，不是组合项。上游节点必须把 N 项全部产出、合并成 N 长列表，下游节点才会被调度——所以发送节点必然排在所有采样之后。

打开「边跑边发」后的行为：

- 点一次 Queue → 队列里出现 N 个任务（可随时取消剩余任务）
- 每个任务只跑 1 个模型 + 1 个组合，文件名自动加 `_c00`、`_c01`… 后缀
- 预览分散在 N 个任务里（不再是一张总览）；想要总览就切回批量模式跑一次
- 只改前端（`web/multi_nodes.js` + `web/split_batch.js`），不修改 ComfyUI 核心，也不改发送插件

> 顺带：第三方 `ComfyUI-Telegram-Sender` 内部有个**全局 4 张的并发上传槽位**，批量模式下组合数 >4 会在第 5 张直接抛 `UploadCapacityError` 并让整个 prompt 失败。组合数较多时建议要么用「边跑边发」，要么把它的 `_image_slots = threading.BoundedSemaphore(4)` 调大。

---

## ⚠️ 最重要的一个语义
**一行（一个栈）= 一个组合。同一行里勾多条 LoRA 是「叠加生效」，只出 1 张图。**

- 想对比 3 条 LoRA → 建 **3 行**，每行 1 条 → 3 个组合
- 想叠加（角色 + 风格）→ 放在**同一行**里
- 界面上有「**拆成单 LoRA**」按钮，一键把多 LoRA 的行拆成每条一行
- 一个行里叠 ≥3 条、或 ≥2 条且都 ≥0.9 时，栈头会显示橙色 `⚠`，因为**多主体 LoRA 各 1.0 叠加极易崩图**

> 实测：同一个底模 + 同 seed + 同 25 步，单条 LoRA 各自正常；两条叠加开始出现重影；三条各 1.0 直接结构性崩坏（重影/拼贴）。这与本插件无关 —— 用官方 `LoraLoader` 串联三个的结果**像素级完全相同**（max diff = 0）。

---

## 批量规模与成本

- 每个框最多 **12 行**（硬上限，防止误勾），超过 6 行会告警
- **串行执行**，总耗时 ≈ 组合数 × 单张耗时（含模型反复加载/卸载）
- 有副作用的节点（Telegram 发送、webhook、写盘）会执行 N 次
- 显存：相当于一次只有一个模型在场；`easy cleanGpuUsed` 之类会进一步拖慢，可选

---

## 兼容性

- 实测环境：ComfyUI **0.46.0**（前端 1.59.15）、Python 3.13、PyTorch 2.13.0+cu130
- 不依赖特定模型家族：任何走 `folder_paths.get_filename_list("diffusion_models")` 的 UNET 都能用；LoRA 走 `comfy.sd.load_lora_for_models`，`strength_clip` 仅在接了 `clip` 输入时生效
- 节点名/类名稳定，工作流可复用；`UNETRadioLoader` 的 `config` 格式与早期版本兼容

---

## 已知限制

- `ImageGridFromList` 是**唯一**能总览的网格节点：社区网格节点（`ImageGrid`、`CR Image Grid Panel` 等）没有声明 `INPUT_IS_LIST`，拿到列表会被执行器逐张跑、各自只拼 1 格
- 打包后的 `combo_name` 最长 150 字符（超出截断）
- 单框版（`MOSSComboBatchLoader`）与双节点版（模型框 + LoRA 框）功能重叠，双节点版更灵活（模型和 LoRA 各自维护）

---

## 文件结构

```
ComfyUI-LoRAMatrix/
├── __init__.py            # 5 个节点 + 列表广播逻辑
├── web/
│   ├── model_radio.js     # 单选加载器前端（DOM 自绘）
│   ├── multi_nodes.js     # 多模型 / 多 LoRA 栈前端
│   └── combo_batch.js     # 单框批量版前端
├── examples/
│   └── api_two_models_two_stacks.json
└── README.md / README.en.md
```

---

## License

MIT © Nick
