"""
UNET 单选加载器 (Radio) + 模型×LoRA 组合批量加载器 (Batch)

- UNETRadioLoader：多个扩散模型(UNET)集中在一个节点，逐行开关、单选互斥。
- MOSSComboBatchLoader：每行 = 一个「模型 + LoRA 栈」组合，可多行同时启用；
  一次运行把启用的组合逐个跑完，靠 ComfyUI 的列表广播让下游整条链路各跑一遍，
  预览/保存节点自动把 N 张图累加在一起。

作者: Hermes (ops)
"""

import json
import logging
import re

import torch
import folder_paths
import comfy.sd
import comfy.utils

logger = logging.getLogger(__name__)

WEIGHT_DTYPES = ["default", "fp8_e4m3fn", "fp8_e4m3fn_fast", "fp8_e5m2"]

CATEGORY = "loaders/model"


def _model_options(weight_dtype):
    """把节点上的 weight_dtype 选项翻译成 load_diffusion_model 的 model_options。"""
    model_options = {}
    if weight_dtype == "fp8_e4m3fn":
        model_options["dtype"] = torch.float8_e4m3fn
    elif weight_dtype == "fp8_e4m3fn_fast":
        model_options["dtype"] = torch.float8_e4m3fn
        model_options["fp8_optimizations"] = True
    elif weight_dtype == "fp8_e5m2":
        model_options["dtype"] = torch.float8_e5m2
    return model_options


def _stem(path):
    return str(path or "").replace("\\", "/").split("/")[-1]


_UNSAFE = re.compile(r'[\\/:*?"<>|\s]+')


def _safe_token(text):
    """文件名安全：去掉路径分隔符/空白，保留中文与大小写。"""
    return _UNSAFE.sub("_", str(text or "")).strip("_") or "model"


class UNETRadioLoader:
    """把一个或多个 UNET/扩散模型放在同一节点，每次只启用其中一个。"""

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "weight_dtype": (WEIGHT_DTYPES, {"default": "default", "advanced": True}),
                # 行数据由前端 GUI 维护： [{"on": true, "model": "...", "note": "..."}]
                "config": ("STRING", {"default": "[]", "multiline": False}),
            }
        }

    RETURN_TYPES = ("MODEL", "STRING")
    RETURN_NAMES = ("MODEL", "model_name")
    FUNCTION = "load"
    CATEGORY = CATEGORY
    DESCRIPTION = (
        "多个 UNet 模型放在一个节点里，逐行开关、单选互斥。"
        "点亮某一行会把其它行自动关闭，只加载被选中的那个模型。"
    )

    @staticmethod
    def _parse_rows(config):
        try:
            data = json.loads(config or "[]")
        except Exception as exc:  # noqa: BLE001
            raise ValueError(f"UNET 单选加载器：config 不是合法 JSON ({exc})") from exc
        if not isinstance(data, list):
            raise ValueError("UNET 单选加载器：config 必须是 JSON 数组。")
        rows = []
        for item in data:
            if isinstance(item, dict):
                model = item.get("model")
                if isinstance(model, str) and model.strip():
                    rows.append({"on": bool(item.get("on")), "model": model.strip()})
        return rows

    def load(self, weight_dtype, config):
        rows = self._parse_rows(config)
        if not rows:
            raise ValueError("UNET 单选加载器：节点里还没有任何模型，请先点『+ 添加模型』。")

        active = [r for r in rows if r["on"]]
        if not active:
            raise ValueError("UNET 单选加载器：没有任何一项被启用，请点亮其中一个开关。")
        if len(active) > 1:
            names = ", ".join(r["model"] for r in active)
            logger.warning(
                "[UNETRadioLoader] 检测到 %d 项同时启用 (%s)，只使用第一项: %s",
                len(active),
                names,
                active[0]["model"],
            )

        unet_name = active[0]["model"]

        unet_path = folder_paths.get_full_path_or_raise("diffusion_models", unet_name)
        logger.info("[UNETRadioLoader] 加载模型 %s (weight_dtype=%s)", unet_name, weight_dtype)
        model = comfy.sd.load_diffusion_model(
            unet_path, model_options=_model_options(weight_dtype)
        )
        return (model, unet_name)


class MOSSComboBatchLoader:
    """模型 × LoRA 组合批量加载器：一次运行逐个跑完所有启用的组合。

    每个启用的行 = 一个组合（底模 + 该行挂的 LoRA 列表，按列表顺序叠加）。
    输出 MODEL 是列表，ComfyUI 执行器的列表广播会让下游整条链路
    （LoRA/采样/解码/预览/保存）按组合各跑一遍，预览节点自动累加显示。
    """

    MAX_ROWS = 12          # 硬上限，防止误勾几十个把机器跑死
    WARN_ROWS = 6          # 超过就告警

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "weight_dtype": (WEIGHT_DTYPES, {"default": "default", "advanced": True}),
                # 由前端维护：
                # [{"on": true, "model": "...",
                #   "loras": [{"on": true, "lora": "...", "strength": 1.0, "strength_clip": 1.0}],
                #   "note": "..."}]
                "config": ("STRING", {"default": "[]", "multiline": False}),
            }
        }

    RETURN_TYPES = ("MODEL", "STRING", "STRING")
    RETURN_NAMES = ("MODEL", "combo_name", "model_name")
    OUTPUT_IS_LIST = (True, True, True)
    FUNCTION = "load"
    CATEGORY = CATEGORY
    DESCRIPTION = (
        "每行是一个「底模 + LoRA 栈」组合，可多行同时勾选。"
        "一次运行把所有勾选的组合逐个跑完，图片累加到同一个预览里。"
    )

    @staticmethod
    def _parse_rows(config):
        try:
            data = json.loads(config or "[]")
        except Exception as exc:  # noqa: BLE001
            raise ValueError(f"模型×LoRA 批量加载器：config 不是合法 JSON ({exc})") from exc
        if isinstance(data, dict):
            data = data.get("rows", [])
        if not isinstance(data, list):
            raise ValueError("模型×LoRA 批量加载器：config 必须是 JSON 数组。")

        rows = []
        for idx, item in enumerate(data, 1):
            if not isinstance(item, dict):
                continue
            model = item.get("model")
            if not (isinstance(model, str) and model.strip()):
                continue
            loras = []
            for entry in item.get("loras") or []:
                if not isinstance(entry, dict):
                    continue
                lora = entry.get("lora")
                if not (isinstance(lora, str) and lora.strip()):
                    continue
                try:
                    strength = float(entry.get("strength", 1.0))
                except (TypeError, ValueError):
                    strength = 1.0
                try:
                    strength_clip = float(entry.get("strength_clip", strength))
                except (TypeError, ValueError):
                    strength_clip = strength
                loras.append(
                    {
                        "on": entry.get("on", True) is not False,
                        "lora": lora.strip(),
                        "strength": strength,
                        "strength_clip": strength_clip,
                    }
                )
            rows.append(
                {
                    "on": bool(item.get("on")),
                    "model": model.strip(),
                    "loras": loras,
                    "note": item.get("note") if isinstance(item.get("note"), str) else "",
                }
            )
        return rows

    @staticmethod
    def _combo_label(index, model, tags):
        stem = _stem(model)
        if stem.lower().endswith(".safetensors"):
            stem = stem[: -len(".safetensors")]
        elif "." in stem:
            stem = stem.rsplit(".", 1)[0]
        parts = [f"{index:02d}", _safe_token(stem)]
        if tags:
            parts.append("__" + "_".join(tags))
        return "_".join(parts)[:150]

    def load(self, weight_dtype, config):
        rows = self._parse_rows(config)
        if not rows:
            raise ValueError(
                "模型×LoRA 批量加载器：节点里还没有任何组合，请先点『+ 组合』并选择底模。"
            )

        active = [r for r in rows if r["on"]]
        if not active:
            raise ValueError("模型×LoRA 批量加载器：没有任何组合被勾选，请至少勾选一个。")
        if len(active) > self.MAX_ROWS:
            raise ValueError(
                f"模型×LoRA 批量加载器：一次最多 {self.MAX_ROWS} 个组合"
                f"（当前勾选 {len(active)} 个），请分批运行。"
            )
        if len(active) > self.WARN_ROWS:
            logger.warning(
                "[MOSSComboBatch] 本次将串行执行 %d 个组合，显存/内存与耗时都会明显上升",
                len(active),
            )

        model_options = _model_options(weight_dtype)
        base_model = None
        base_name = None
        lora_cache = {}

        models, combo_names, model_names = [], [], []

        for index, row in enumerate(active, 1):
            name = row["model"]
            if name != base_name:
                try:
                    unet_path = folder_paths.get_full_path_or_raise("diffusion_models", name)
                except Exception as exc:  # noqa: BLE001
                    raise ValueError(
                        f"模型×LoRA 批量加载器：第 {index} 个组合的底模找不到（{name}）：{exc}"
                    ) from exc
                logger.info(
                    "[MOSSComboBatch] %d/%d 加载底模 %s (weight_dtype=%s)",
                    index,
                    len(active),
                    name,
                    weight_dtype,
                )
                base_model = comfy.sd.load_diffusion_model(
                    unet_path, model_options=model_options
                )
                base_name = name
                logger.info("[MOSSComboBatch] 底模就绪 %s", _stem(name))

            model = base_model
            tags = []
            for pos, entry in enumerate(row["loras"], 1):
                if not entry["on"]:
                    continue
                lora_name = entry["lora"]
                try:
                    lora_path = folder_paths.get_full_path_or_raise("loras", lora_name)
                except Exception as exc:  # noqa: BLE001
                    raise ValueError(
                        f"模型×LoRA 批量加载器：第 {index} 个组合的第 {pos} 个 LoRA 找不到"
                        f"（{lora_name}）：{exc}"
                    ) from exc
                if lora_path not in lora_cache:
                    lora_cache[lora_path] = comfy.utils.load_torch_file(
                        lora_path, safe_load=True
                    )
                logger.info(
                    "[MOSSComboBatch] 应用 LoRA %s (model=%s clip=%s)",
                    lora_name,
                    entry["strength"],
                    entry["strength_clip"],
                )
                model, _ = comfy.sd.load_lora_for_models(
                    model,
                    None,
                    lora_cache[lora_path],
                    entry["strength"],
                    entry["strength_clip"],
                )
                tags.append(f"{_safe_token(_stem(lora_name).rsplit('.', 1)[0])}@{entry['strength']:g}")

            models.append(model)
            model_names.append(name)
            combo_names.append(self._combo_label(index, name, tags))

        logger.info(
            "[MOSSComboBatch] 组合就绪 %d 个：%s",
            len(models),
            ", ".join(combo_names),
        )
        return (models, combo_names, model_names)


class UNETMultiLoader:
    """多模型加载器：勾几行就输出几个 MODEL（列表广播）。

    与 UNETRadioLoader 的区别：单选 → 多选，输出由单个 MODEL 变成 MODEL 列表，
    下游整条链路会按模型各跑一遍。
    """

    MAX_ROWS = 12
    WARN_ROWS = 6

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "weight_dtype": (WEIGHT_DTYPES, {"default": "default", "advanced": True}),
                # [{"on": true, "model": "...", "note": "..."}]
                "config": ("STRING", {"default": "[]", "multiline": False}),
            }
        }

    RETURN_TYPES = ("MODEL", "STRING")
    RETURN_NAMES = ("MODEL", "model_name")
    OUTPUT_IS_LIST = (True, True)
    FUNCTION = "load"
    CATEGORY = CATEGORY
    DESCRIPTION = (
        "多个 UNet 模型放在一个节点，勾中的行全部输出（列表）。"
        "接到『多 LoRA 栈加载器』就是模型 × LoRA 组合，直接接采样器就是多模型对比。"
    )

    @staticmethod
    def _parse_rows(config):
        try:
            data = json.loads(config or "[]")
        except Exception as exc:  # noqa: BLE001
            raise ValueError(f"多模型加载器：config 不是合法 JSON ({exc})") from exc
        if not isinstance(data, list):
            raise ValueError("多模型加载器：config 必须是 JSON 数组。")
        rows = []
        for item in data:
            if not isinstance(item, dict):
                continue
            model = item.get("model")
            if isinstance(model, str) and model.strip():
                rows.append(
                    {
                        "on": bool(item.get("on")),
                        "model": model.strip(),
                        "note": item.get("note") if isinstance(item.get("note"), str) else "",
                    }
                )
        return rows

    def load(self, weight_dtype, config):
        rows = self._parse_rows(config)
        if not rows:
            raise ValueError("多模型加载器：节点里还没有任何模型，请先点『+ 模型』。")
        active = [r for r in rows if r["on"]]
        if not active:
            raise ValueError("多模型加载器：没有任何模型被勾选，请至少勾选一个。")
        if len(active) > self.MAX_ROWS:
            raise ValueError(
                f"多模型加载器：一次最多 {self.MAX_ROWS} 个模型（当前 {len(active)} 个），请分批。"
            )
        if len(active) > self.WARN_ROWS:
            logger.warning("[UNETMultiLoader] 本次将串行跑 %d 个模型，注意显存与耗时", len(active))

        model_options = _model_options(weight_dtype)
        models, names = [], []
        for index, row in enumerate(active, 1):
            name = row["model"]
            try:
                unet_path = folder_paths.get_full_path_or_raise("diffusion_models", name)
            except Exception as exc:  # noqa: BLE001
                raise ValueError(
                    f"多模型加载器：第 {index} 个模型找不到（{name}）：{exc}"
                ) from exc
            logger.info(
                "[UNETMultiLoader] %d/%d 加载 %s (weight_dtype=%s)",
                index,
                len(active),
                name,
                weight_dtype,
            )
            models.append(
                comfy.sd.load_diffusion_model(unet_path, model_options=model_options)
            )
            names.append(name)
        logger.info("[UNETMultiLoader] 就绪 %d 个模型", len(models))
        return (models, names)


class MOSSMultiLoraStackLoader:
    """多 LoRA 栈加载器：每行是一整套 LoRA（按序号叠加），勾中的行全部输出。

    输入 MODEL（可以是列表），每个栈都会应用到每个输入模型上，
    输出 = 模型数 × 栈数 的 MODEL 列表，实现「模型 × LoRA 组合」。
    """

    MAX_ROWS = 12
    WARN_ROWS = 6

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "model": ("MODEL", {"tooltip": "来自多模型加载器（可以是列表）"}),
                # [{"on": true, "name": "", "loras": [{"on": true, "lora": "...", "strength": 1.0, "strength_clip": 1.0}]}]
                "config": ("STRING", {"default": "[]", "multiline": False}),
            },
            "optional": {
                # 保持在前：已保存的工作流里 model_name 是第 3 个输入位
                "model_name": ("STRING", {"default": "", "forceInput": True}),
                # 与原 LoraLoader 一致：接上 CLIP 时 LoRA 的文本编码器权重也会生效
                "clip": ("CLIP", {"tooltip": "可选：接上后 strength_clip 才会作用于文本编码器"}),
            },
        }

    RETURN_TYPES = ("MODEL", "STRING", "CLIP")
    RETURN_NAMES = ("MODEL", "combo_name", "CLIP")
    OUTPUT_IS_LIST = (True, True, True)
    FUNCTION = "load"
    CATEGORY = CATEGORY
    DESCRIPTION = (
        "每个勾选的行是一整套 LoRA 栈。接到多模型加载器后面，"
        "就会把每个模型 × 每个栈都跑一遍，combo_name 可直接当文件名前缀。"
    )

    @staticmethod
    def _parse_rows(config):
        try:
            data = json.loads(config or "[]")
        except Exception as exc:  # noqa: BLE001
            raise ValueError(f"多 LoRA 栈加载器：config 不是合法 JSON ({exc})") from exc
        if not isinstance(data, list):
            raise ValueError("多 LoRA 栈加载器：config 必须是 JSON 数组。")
        rows = []
        for item in data:
            if not isinstance(item, dict):
                continue
            loras = []
            for entry in item.get("loras") or []:
                if not isinstance(entry, dict):
                    continue
                lora = entry.get("lora")
                if not (isinstance(lora, str) and lora.strip()):
                    continue
                try:
                    strength = float(entry.get("strength", 1.0))
                except (TypeError, ValueError):
                    strength = 1.0
                try:
                    strength_clip = float(entry.get("strength_clip", strength))
                except (TypeError, ValueError):
                    strength_clip = strength
                loras.append(
                    {
                        "on": entry.get("on", True) is not False,
                        "lora": lora.strip(),
                        "strength": strength,
                        "strength_clip": strength_clip,
                    }
                )
            if not loras:
                continue  # 空栈没有意义，直接跳过
            rows.append(
                {
                    "on": bool(item.get("on")),
                    "name": item.get("name") if isinstance(item.get("name"), str) else "",
                    "note": item.get("note") if isinstance(item.get("note"), str) else "",
                    "loras": loras,
                }
            )
        return rows

    @staticmethod
    def _stack_label(stack):
        loras = [l for l in stack["loras"] if l["on"]]
        if not loras:
            return "no_lora"
        tags = []
        for l in loras:
            stem = _stem(l["lora"])
            if stem.lower().endswith(".safetensors"):
                stem = stem[: -len(".safetensors")]
            tags.append(f"{_safe_token(stem)}@{l['strength']:g}")
        return "+".join(tags)[:90]

    def load(self, model, config, model_name="", clip=None):
        rows = self._parse_rows(config)
        if not rows:
            raise ValueError(
                "多 LoRA 栈加载器：还没有任何栈，请先点『+ 栈』并添加 LoRA（不需要 LoRA 就绕过本节点）。"
            )
        active = [r for r in rows if r["on"]]
        if not active:
            raise ValueError("多 LoRA 栈加载器：没有任何栈被勾选，请至少勾选一个。")
        if len(active) > self.MAX_ROWS:
            raise ValueError(
                f"多 LoRA 栈加载器：一次最多 {self.MAX_ROWS} 个栈（当前 {len(active)} 个），请分批。"
            )
        if len(active) > self.WARN_ROWS:
            logger.warning("[MultiLoraStack] 本次将展开 %d 个 LoRA 栈", len(active))

        lora_cache = {}
        base_label = _safe_token(
            (_stem(model_name) or "model").rsplit(".safetensors", 1)[0]
        )

        out_models, out_names, out_clips = [], [], []
        for index, stack in enumerate(active, 1):
            current = model
            current_clip = clip
            for pos, entry in enumerate(stack["loras"], 1):
                if not entry["on"]:
                    continue
                lora_name = entry["lora"]
                try:
                    lora_path = folder_paths.get_full_path_or_raise("loras", lora_name)
                except Exception as exc:  # noqa: BLE001
                    hint = f"（当前模型 {model_name}）" if model_name else ""
                    raise ValueError(
                        f"多 LoRA 栈加载器：第 {index} 个栈的第 {pos} 个 LoRA 找不到"
                        f"（{lora_name}）{hint}：{exc}"
                    ) from exc
                if lora_path not in lora_cache:
                    lora_cache[lora_path] = comfy.utils.load_torch_file(
                        lora_path, safe_load=True
                    )
                logger.info(
                    "[MultiLoraStack] 栈%d 应用 %s (model=%s clip=%s)",
                    index,
                    lora_name,
                    entry["strength"],
                    entry["strength_clip"],
                )
                current, current_clip = comfy.sd.load_lora_for_models(
                    current,
                    current_clip,
                    lora_cache[lora_path],
                    entry["strength"],
                    entry["strength_clip"],
                )
            out_models.append(current)
            out_clips.append(current_clip)
            label = stack.get("name") or self._stack_label(stack)
            out_names.append(_safe_token(f"{base_label}__{label}")[:150])

        logger.info(
            "[MultiLoraStack] 输入模型 %s → 输出 %d 个（%d 栈）",
            model_name or "-",
            len(out_models),
            len(active),
        )
        return (out_models, out_names, out_clips)


class ImageGridFromList:
    """把列表广播产生的 N 张图拼成一张总览大图（批处理预览）。

    现有网格节点（ImageGrid / CR Image Grid Panel …）都没有 INPUT_IS_LIST，
    拿到列表会被执行器逐张跑一遍、各自拼成 1 格，无法总览。
    本节点声明 INPUT_IS_LIST=True，一次收全表，按列数拼格子。
    """

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "images": ("IMAGE", {"tooltip": "列表广播产生的多张图"}),
                "columns": ("INT", {"default": 3, "min": 1, "max": 16, "step": 1}),
                "padding": ("INT", {"default": 8, "min": 0, "max": 200, "step": 1}),
                "cell_scale": ("FLOAT", {"default": 1.0, "min": 0.1, "max": 4.0, "step": 0.05}),
                "background": ("STRING", {"default": "#101010"}),
            }
        }

    RETURN_TYPES = ("IMAGE", "INT")
    RETURN_NAMES = ("grid", "count")
    INPUT_IS_LIST = True
    FUNCTION = "compose"
    CATEGORY = "image/batch"
    DESCRIPTION = (
        "收集整批图片拼成一张大图（便于一次看完全部组合）。"
        "先接 AddLabel 之类打标签的节点，格子里就自带组合名。"
    )

    @staticmethod
    def _one(value, default):
        if isinstance(value, list) or isinstance(value, tuple):
            return value[0] if len(value) else default
        return value

    @staticmethod
    def _parse_color(text):
        s = str(text or "#101010").strip().lstrip("#")
        if len(s) == 3:
            s = "".join(ch * 2 for ch in s)
        try:
            return tuple(int(s[i : i + 2], 16) / 255.0 for i in (0, 2, 4))
        except Exception:  # noqa: BLE001
            return (0.06, 0.06, 0.06)

    def compose(self, images, columns, padding, cell_scale, background):
        tiles = []
        for item in images if isinstance(images, list) else [images]:
            if item is None:
                continue
            t = item
            if t.ndim == 4:
                for i in range(t.shape[0]):
                    tiles.append(t[i])
            elif t.ndim == 3:
                tiles.append(t)
        if not tiles:
            raise ValueError("总览拼接：没有收到任何图片。")

        cols = max(1, int(self._one(columns, 3)))
        pad = max(0, int(self._one(padding, 8)))
        scale = float(self._one(cell_scale, 1.0))
        cols = min(cols, len(tiles))

        # 以最大尺寸为统一单元格，避免小图被放大失真
        cell_w = max(int(t.shape[1]) for t in tiles)
        cell_h = max(int(t.shape[0]) for t in tiles)
        cell_w = max(1, int(round(cell_w * scale)))
        cell_h = max(1, int(round(cell_h * scale)))

        rows = (len(tiles) + cols - 1) // cols
        width = cols * cell_w + (cols + 1) * pad
        height = rows * cell_h + (rows + 1) * pad

        bg = self._parse_color(self._one(background, "#101010"))
        canvas = torch.zeros((height, width, 3), dtype=torch.float32)
        canvas[:, :, 0] = bg[0]
        canvas[:, :, 1] = bg[1]
        canvas[:, :, 2] = bg[2]

        for idx, tile in enumerate(tiles):
            r, c = divmod(idx, cols)
            t = tile[..., :3].float()
            if t.shape[1] != cell_w or t.shape[0] != cell_h:
                t = torch.nn.functional.interpolate(
                    t.permute(2, 0, 1).unsqueeze(0),
                    size=(cell_h, cell_w),
                    mode="bilinear",
                    align_corners=False,
                )[0].permute(1, 2, 0)
            x = pad + c * (cell_w + pad)
            y = pad + r * (cell_h + pad)
            canvas[y : y + cell_h, x : x + cell_w, :] = t[:cell_h, :cell_w, :]

        logger.info(
            "[ImageGridFromList] 拼图 %d 张 → %d×%d 格, %dx%d",
            len(tiles),
            cols,
            rows,
            width,
            height,
        )
        return (canvas.unsqueeze(0), len(tiles))


NODE_CLASS_MAPPINGS = {
    "UNETRadioLoader": UNETRadioLoader,
    "MOSSComboBatchLoader": MOSSComboBatchLoader,
    "UNETMultiLoader": UNETMultiLoader,
    "MOSSMultiLoraStackLoader": MOSSMultiLoraStackLoader,
    "ImageGridFromList": ImageGridFromList,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "UNETRadioLoader": "UNET 单选加载器 (Radio)",
    "MOSSComboBatchLoader": "模型×LoRA 组合批量加载器（单框）",
    "UNETMultiLoader": "多模型加载器（多选）",
    "MOSSMultiLoraStackLoader": "多 LoRA 栈加载器",
    "ImageGridFromList": "批次总览拼接（列表）",
}

WEB_DIRECTORY = "./web"

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
