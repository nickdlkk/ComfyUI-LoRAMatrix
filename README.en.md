# ComfyUI-LoRAMatrix

Run **multiple models × multiple LoRA combinations** in a single queue run. All results accumulate in the same preview node, and optionally get stitched into one overview grid.

> 中文: [README.md](README.md)

---

## The problem

ComfyUI loads one diffusion model at a time. Comparing "model A + LoRA X", "model A + LoRA Y", "model B + LoRA X"… normally means editing and queueing three times.

This pack turns loaders into **list-producing** nodes and leans on ComfyUI's native **list broadcast**:

- a loader outputs a `MODEL` **list**, and the whole downstream chain (LoRA → sampler → decode → preview → save) runs **once per item automatically**
- one `/prompt` → N combinations → N images
- `PreviewImage` accumulates all of them in a single node (native behaviour, no extra node needed)

No custom sampler loop, no patch to core nodes, no extra preview node.

---

## Nodes

| Node | Class | What it does |
|---|---|---|
| **UNET Radio Loader** | `UNETRadioLoader` | Many models in one node, exactly one enabled at a time. Same behaviour as core `UNETLoader` |
| **Multi Model Loader** | `UNETMultiLoader` | Tick N models → emits N `MODEL` items (list broadcast) |
| **Multi LoRA Stack Loader** | `MOSSMultiLoraStackLoader` | Each row is **one whole LoRA stack (stacked inside the row)**. Wire it after a model loader and it emits **models × stacks** items — the Cartesian product |
| **Model × LoRA Combo Loader (single node)** | `MOSSComboBatchLoader` | Single-node variant: each row = one model plus its own LoRA stack |
| **Batch Grid (list)** | `ImageGridFromList` | The only grid node declaring `INPUT_IS_LIST`: takes the whole batch at once and stitches one overview image |

### Outputs

| Node | Outputs |
|---|---|
| `UNETRadioLoader` | `MODEL`, `model_name` |
| `UNETMultiLoader` | `MODEL` (list), `model_name` (list) |
| `MOSSMultiLoraStackLoader` | `MODEL` (list), `combo_name` (list), `CLIP` (list) |
| `MOSSComboBatchLoader` | `MODEL` (list), `combo_name` (list), `model_name` (list) |
| `ImageGridFromList` | `grid` (single image), `count` (INT) |

Feed `combo_name` into `SaveImage.filename_prefix` and every output file is labelled:

```
01_Moss-Photographic_sftInt810_int8-25步★★★___moss-yq_c1-st6000@0.8_00001_.png
02_Moss-Photographic_sftInt810_int8-25步★★★___moss-cnn_c1-st7000@0.8_00001_.png
```

---

## Install

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/nickdlkk/ComfyUI-LoRAMatrix.git
```

Restart ComfyUI and hard-refresh the browser (**Ctrl+F5**) — the front-end JS is cached.

- No extra pip dependencies; only ComfyUI's built-in `folder_paths` / `comfy.sd`
- Also works with ComfyUI-Manager → *Install via Git URL*

---

## Quick start: models × LoRAs

```
UNETMultiLoader ──MODEL──► MOSSMultiLoraStackLoader ──MODEL──► KSampler ─► VAEDecode ─┬─► SaveImage
        └──model_name──────────────┘                                                      └─► ImageGridFromList ─► SaveImage / PreviewImage
                            └──combo_name──► SaveImage.filename_prefix
```

1. **Multi Model Loader**: tick 2 models → footer shows `2 models`
2. **Multi LoRA Stack Loader**: create 2 rows, one LoRA each → footer shows `2 models × 2 combos = 4 images`
   - The LoRA picker is a **searchable dialog**: type to filter, space-separated multi-keyword, matches folder names too (`moss yq`); `↑↓` move, `Enter` confirm, `Esc` close; LoRAs already used in the same stack are marked "已在用"
   - Footer buttons: `Select all / Deselect all` (deselect restores the previous selection), `Expand all / Collapse all` (changes only the open state, never the ticks)
   - Each stack header has a `⠿` drag handle: **drop on the upper half of another header = insert before it, lower half = after it**. The order is saved with the workflow and sets the execution / naming order of combos
   - Drag the bottom-right corner to resize; long lists scroll internally and clicking a tick never jumps back to the top
3. One run → 4 images + one 2×2 overview

Ready-to-run example: `examples/api_two_models_two_stacks.json` (API format, verified — 1 prompt → 4 images + 1 grid in 40 s).

```bash
curl -X POST http://127.0.0.1:8188/prompt \
  -H 'Content-Type: application/json' \
  -d "{\"prompt\": $(cat examples/api_two_models_two_stacks.json)}"
```

---

## Two run modes: Batch / Send-as-you-go

The LoRA node footer has a mode switch (`批量` green / `边跑边发` orange), saved with the workflow.

| Mode | What one Queue press does | When the sender node runs |
|---|---|---|
| **Batch** (default) | One prompt; the chain is list-broadcast N times | Only after *all* images exist (N sends, concurrent) |
| **Send-as-you-go** | Split into **N single-combination prompts** queued in order | Right after each task finishes generating |

Why batch mode cannot send "one by one": ComfyUI schedules **nodes**, not combination items. An upstream node must produce all N items and merge them into an N-length list before the next node is scheduled — so the sender is always after every sampling pass.

With "send-as-you-go" enabled:

- one Queue press queues N tasks (the remaining ones can be cancelled)
- each task runs 1 model + 1 combination; filenames get `_c00`, `_c01`… suffixes
- previews are spread across N tasks (no single overview) — switch back to batch for an overview
- front-end only (`web/multi_nodes.js` + `web/split_batch.js`): no core changes, no changes to the sender plugin

> Note: the third-party `ComfyUI-Telegram-Sender` has a **global 4-slot upload cap**. In batch mode, more than 4 combinations raise `UploadCapacityError` on the 5th image and fail the whole prompt. Use "send-as-you-go", or raise its `_image_slots = threading.BoundedSemaphore(4)`.

---

## ⚠️ The one semantic that matters

**One row (one stack) = one combination. Multiple LoRAs inside the same row are applied *stacked* and produce a single image.**

- Compare 3 LoRAs → create **3 rows**, one LoRA each → 3 combinations
- Stack them (character + style) → put them in the **same row**
- The UI has a **"Split into single LoRA"** button that expands multi-LoRA rows into one row per LoRA
- A row with ≥3 LoRAs, or ≥2 all at ≥0.9, shows an orange `⚠` — stacking several subject LoRAs at full strength very easily destroys the image

> Measured: same base model, same seed, same 25 steps — each LoRA alone is clean; two stacked start to ghost; three at 1.0 collapse structurally. This is **not** caused by this pack: chaining three core `LoraLoader` nodes gives a **pixel-identical** result (max diff = 0).

---

## Scale and cost

- Max **12 rows** per node (hard cap), warning above 6
- Execution is **serial**: total ≈ combinations × single-image time (model load/unload included)
- Side-effecting nodes (Telegram, webhooks, disk writes) run N times
- VRAM: only one model resident at a time; `easy cleanGpuUsed`-style nodes work but slow things down

---

## Compatibility

- Tested on ComfyUI **0.46.0** (front-end 1.59.15), Python 3.13, PyTorch 2.13.0+cu130
- Model-family agnostic: anything listed by `folder_paths.get_filename_list("diffusion_models")` works; LoRAs go through `comfy.sd.load_lora_for_models`, and `strength_clip` only applies when the optional `clip` input is wired
- Node/class names are stable, so saved workflows keep working; `UNETRadioLoader`'s `config` format stays backward compatible

---

## Known limits

- `ImageGridFromList` is the **only** grid that can build an overview: community grid nodes (`ImageGrid`, `CR Image Grid Panel`, …) don't declare `INPUT_IS_LIST`, so the executor runs them once per image and each grid ends up with a single tile
- `combo_name` is truncated at 150 characters
- The single-node combo loader overlaps with the two-node setup; the two-node one is more flexible

---

## Layout

```
ComfyUI-LoRAMatrix/
├── __init__.py            # 5 nodes + list-broadcast logic
├── web/
│   ├── model_radio.js     # radio loader UI (hand-drawn DOM)
│   ├── multi_nodes.js     # multi-model / multi-LoRA-stack UI
│   └── combo_batch.js     # single-node combo UI
├── examples/
│   └── api_two_models_two_stacks.json
└── README.md / README.en.md
```

---

## License

MIT © Nick
