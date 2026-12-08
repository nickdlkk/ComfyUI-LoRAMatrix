/**
 * 分批提交（边跑边发）—— 纯函数实现，不依赖 ComfyUI 运行时，可直接用 node 单测。
 *
 * 背景：ComfyUI 是节点级调度，挂在批量链末尾的发送节点必须等上游 N 项全部算完
 * 才会执行。想「生成一张发一张」，只能把一次 Run 拆成 N 个单组合 prompt 依次入队，
 * 每个 prompt 生成完立刻执行发送节点。
 */

export const MODE_BATCH = "batch";
export const MODE_SPLIT = "split";

export function parseRows(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const v = JSON.parse(raw);
      return Array.isArray(v) ? v : [];
    } catch (e) {
      return [];
    }
  }
  return [];
}

const baseName = (p) =>
  String(p || "")
    .split("/")
    .pop()
    .replace(/\.(safetensors|ckpt|pt|bin)$/i, "");

export function comboLabel(modelRow, stackRow) {
  const m = modelRow && modelRow.model ? baseName(modelRow.model) : "默认模型";
  const loras = (stackRow?.loras || []).filter((l) => l.on !== false);
  const stackName =
    (stackRow && stackRow.name) ||
    loras.map((l) => `${baseName(l.lora)}@${l.strength}`).join("+") ||
    "无LoRA";
  return `${m}__${stackName}`;
}

function findIds(output, classType) {
  return Object.keys(output || {}).filter(
    (id) => output[id] && output[id].class_type === classType
  );
}

/**
 * 从 API 格式 prompt 里按「启用的模型 × 启用的组合行」展开成 N 个单组合 prompt。
 * @param {object} output  API 格式 prompt（{id: {class_type, inputs}}）
 * @param {object} opts    { prefixIndex?: boolean, max?: number, modelIds?: string[], loraIds?: string[] }
 * @returns {{label: string, prompt: object}[]}
 */
export function buildSplitPrompts(output, opts = {}) {
  const prefixIndex = opts.prefixIndex !== false;
  const modelIds = opts.modelIds || findIds(output, "UNETMultiLoader");
  const loraIds = opts.loraIds || findIds(output, "MOSSMultiLoraStackLoader");

  if (!modelIds.length && !loraIds.length) return [];

  const modelNode = modelIds.length ? output[modelIds[0]] : null;
  const loraNode = loraIds.length ? output[loraIds[0]] : null;

  let models = modelNode ? parseRows(modelNode.inputs.config).filter((r) => r.on) : [];
  let stacks = loraNode ? parseRows(loraNode.inputs.config).filter((r) => r.on) : [];
  if (!models.length) models = [{ on: true, model: null, note: "" }];
  if (!stacks.length) return [];

  const variants = [];
  for (const m of models) {
    for (const s of stacks) {
      const prompt = JSON.parse(JSON.stringify(output));
      if (modelNode) {
        const singleModel = JSON.parse(JSON.stringify(m));
        singleModel.on = true;
        prompt[modelIds[0]].inputs.config = JSON.stringify([singleModel]);
      }
      const singleStack = JSON.parse(JSON.stringify(s));
      singleStack.on = true;
      prompt[loraIds[0]].inputs.config = JSON.stringify([singleStack]);

      if (prefixIndex) {
        for (const nd of Object.values(prompt)) {
          if (nd.class_type === "SaveImage" && typeof nd.inputs?.filename_prefix === "string") {
            nd.inputs.filename_prefix = `${nd.inputs.filename_prefix}_c${String(variants.length).padStart(2, "0")}`;
          }
        }
      }
      variants.push({ label: comboLabel(m, s), prompt });
      if (opts.max && variants.length >= opts.max) return variants;
    }
  }
  return variants;
}

export default { MODE_BATCH, MODE_SPLIT, buildSplitPrompts, comboLabel, parseRows };
