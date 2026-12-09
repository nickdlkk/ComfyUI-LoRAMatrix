/**
 * 多模型加载器 / 多 LoRA 栈加载器 — 前端 UI
 *
 * 模型框（多选） → 线 → LoRA 框（多栈，每栈多条 LoRA，下拉选择 + 双强度）
 * 执行器做列表广播，输出 模型数 × 栈数 个组合。
 *
 * 交互沿用「UNET 单选加载器」：原生控件隐藏、DOM 自绘、行高精确计算、
 * 主题变量取色。LoRA 行直接下拉选择，不藏在弹窗里。
 */

import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { MODE_BATCH, MODE_SPLIT, buildSplitPrompts } from "./split_batch.js";

const ROW_H = 26;
const FOOT_H = 28;
const PAD_TOP = 6;
/** 自动增长时最多一次性长到多少行（用户手动拖拽不受此限制） */
const MAX_VISIBLE_ROWS = 16;
/** 节点标题栏 + 内边距占用的高度 */
const NODE_CHROME_H = 30;
/** 内容区最小高度（3 行 + 页脚） */
const MIN_BODY_H = PAD_TOP + 3 * ROW_H + FOOT_H;
const MISSING_MARK = "  ⚠ 缺失";

let MODEL_CACHE = null;
let LORA_CACHE = null;

async function getModels() {
  if (MODEL_CACHE) return MODEL_CACHE;
  try {
    const res = await fetch("/object_info/UNETLoader");
    const data = await res.json();
    MODEL_CACHE = data?.UNETLoader?.input?.required?.unet_name?.[0] || [];
  } catch (err) {
    console.warn("[MultiNodes] 读取 diffusion_models 失败", err);
    MODEL_CACHE = [];
  }
  return MODEL_CACHE;
}

async function getLoras() {
  if (LORA_CACHE) return LORA_CACHE;
  try {
    const res = await fetch("/object_info/LoraLoader");
    const data = await res.json();
    LORA_CACHE = data?.LoraLoader?.input?.required?.lora_name?.[0] || [];
  } catch (err) {
    console.warn("[MultiNodes] 读取 loras 失败", err);
    LORA_CACHE = [];
  }
  return LORA_CACHE;
}

const baseName = (p) => String(p || "").replace(/\\/g, "/").split("/").pop();
const groupOf = (p) => {
  const s = String(p || "").replace(/\\/g, "/");
  const i = s.lastIndexOf("/");
  return i > 0 ? s.slice(0, i) : "";
};
const css = (el, obj) => Object.assign(el.style, obj);

function hideWidget(w) {
  w.type = "hidden";
  w.hidden = true;
  w.computeSize = () => [0, -4];
  w.draw = () => {};
}

function mkBtn(text, primary) {
  const b = document.createElement("button");
  b.textContent = text;
  css(b, {
    minWidth: "64px",
    height: "28px",
    borderRadius: "6px",
    border: "1px solid var(--border-color, #4a4a4a)",
    background: primary ? "var(--p-primary-color, #4a6cf7)" : "var(--comfy-input-bg, #2c2c2c)",
    color: "#fff",
    cursor: "pointer",
    fontSize: "12px",
  });
  return b;
}

function modalShell(width) {
  const overlay = document.createElement("div");
  css(overlay, {
    position: "fixed",
    inset: "0",
    background: "rgba(0,0,0,0.55)",
    zIndex: "100000",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    pointerEvents: "auto",
  });
  const box = document.createElement("div");
  css(box, {
    width: `${width}px`,
    maxWidth: "92vw",
    maxHeight: "82vh",
    display: "flex",
    flexDirection: "column",
    background: "var(--comfy-menu-bg, #232323)",
    border: "1px solid var(--border-color, #4a4a4a)",
    borderRadius: "8px",
    padding: "14px 16px",
    boxShadow: "0 12px 32px rgba(0,0,0,0.5)",
    color: "var(--input-text, #ddd)",
    fontFamily: "system-ui, sans-serif",
    fontSize: "12px",
    boxSizing: "border-box",
  });
  return { overlay, box };
}

/* ---------------- 备注弹窗 ---------------- */

function openNoteEditor(row, onSave) {
  const { overlay, box } = modalShell(440);
  const title = document.createElement("div");
  title.textContent = "编辑备注";
  css(title, { fontWeight: "600", marginBottom: "4px" });

  const sub = document.createElement("div");
  sub.textContent = baseName(row.model) || "（未选择模型）";
  sub.title = row.model;
  css(sub, {
    fontSize: "11px",
    color: "var(--descrip-text, #999)",
    marginBottom: "8px",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  });

  const ta = document.createElement("textarea");
  ta.value = row.note || "";
  ta.placeholder = "例如：文字强 / 光感更暗";
  css(ta, {
    width: "100%",
    height: "92px",
    boxSizing: "border-box",
    background: "var(--comfy-input-bg, #1b1b1b)",
    color: "var(--input-text, #ddd)",
    border: "1px solid var(--border-color, #444)",
    borderRadius: "4px",
    padding: "8px",
    fontSize: "12px",
    lineHeight: "1.5",
    resize: "vertical",
    outline: "none",
  });

  const bar = document.createElement("div");
  css(bar, { display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "10px" });

  const close = () => overlay.remove();
  const save = () => {
    row.note = ta.value.trim();
    onSave();
    close();
  };
  const cancel = mkBtn("取消", false);
  const ok = mkBtn("保存", true);
  cancel.addEventListener("click", close);
  ok.addEventListener("click", save);
  bar.append(cancel, ok);
  overlay.addEventListener("mousedown", (e) => {
    if (e.target === overlay) close();
  });
  ta.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") close();
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save();
  });

  box.append(title, sub, ta, bar);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  requestAnimationFrame(() => ta.focus());
}

/* ---------------- 公共小组件 ---------------- */

function makeCheckbox(on, title) {
  const b = document.createElement("div");
  css(b, {
    width: "15px",
    height: "15px",
    flex: "0 0 15px",
    borderRadius: "3px",
    border: on ? "1px solid #57d98b" : "1px solid #6d6d6d",
    background: on ? "#2ecc71" : "transparent",
    boxShadow: on ? "0 0 5px rgba(46,204,113,0.65)" : "none",
    cursor: "pointer",
    boxSizing: "border-box",
    position: "relative",
    transition: "background 0.12s",
  });
  if (on) {
    const tick = document.createElement("span");
    tick.textContent = "✓";
    css(tick, {
      position: "absolute",
      inset: "0",
      lineHeight: "13px",
      textAlign: "center",
      fontSize: "11px",
      color: "#0d2b16",
    });
    b.appendChild(tick);
  }
  b.title = title || (on ? "已勾选：本次会跑" : "点击勾选，本次一起跑");
  return b;
}

function makeDel(title) {
  const b = document.createElement("div");
  b.textContent = "✕";
  b.title = title;
  css(b, {
    width: "16px",
    flex: "0 0 16px",
    height: "16px",
    lineHeight: "14px",
    textAlign: "center",
    fontSize: "10px",
    borderRadius: "4px",
    color: "var(--descrip-text, #999)",
    cursor: "pointer",
    userSelect: "none",
  });
  b.addEventListener("mouseenter", () => (b.style.color = "#ff7b7b"));
  b.addEventListener("mouseleave", () => (b.style.color = "var(--descrip-text, #999)"));
  b.addEventListener("pointerdown", (e) => e.stopPropagation());
  return b;
}

function makeChip(text, title, active) {
  const chip = document.createElement("div");
  chip.textContent = text;
  chip.title = title;
  css(chip, {
    flex: "0 0 auto",
    height: "19px",
    lineHeight: "17px",
    boxSizing: "border-box",
    padding: "0 6px",
    fontSize: "10px",
    borderRadius: "4px",
    border: "1px dashed " + (active ? "transparent" : "var(--border-color, #555)"),
    background: active ? "var(--comfy-input-bg, #2a2a2a)" : "transparent",
    color: active ? "var(--input-text, #ccc)" : "var(--descrip-text, #888)",
    cursor: "pointer",
    whiteSpace: "nowrap",
  });
  chip.addEventListener("pointerdown", (e) => e.stopPropagation());
  return chip;
}

function makeSelect(items, value, onPick, placeholder) {
  const sel = document.createElement("select");
  css(sel, {
    flex: "1 1 auto",
    minWidth: "0",
    height: "21px",
    fontSize: "11px",
    color: "var(--input-text, #ddd)",
    background: "var(--comfy-input-bg, #1e1e1e)",
    border: "1px solid var(--border-color, #4a4a4a)",
    borderRadius: "4px",
    padding: "0 2px",
    outline: "none",
  });

  const addOpt = (parent, val, label) => {
    const o = document.createElement("option");
    o.value = val;
    o.textContent = label ?? val;
    if (val === value) o.selected = true;
    parent.appendChild(o);
  };

  if (value && !items.includes(value)) addOpt(sel, value, baseName(value) + MISSING_MARK);

  const groups = new Map();
  for (const m of items) {
    const g = groupOf(m);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(m);
  }
  for (const [g, group] of groups) {
    if (g) {
      const og = document.createElement("optgroup");
      og.label = g;
      group.forEach((m) => addOpt(og, m, m.slice(g.length + 1)));
      sel.appendChild(og);
    } else {
      group.forEach((m) => addOpt(sel, m, m));
    }
  }

  sel.addEventListener("change", () => onPick(sel.value));
  sel.addEventListener("pointerdown", (e) => e.stopPropagation());
  sel.title = value || placeholder || "选择";
  return sel;
}

/* ---------------- 可搜索的选择器（LoRA 用，161 个原生下拉太难找） ---------------- */

function groupedLabel(full) {
  const noExt = String(full || "").replace(/\.safetensors$/i, "");
  const idx = noExt.lastIndexOf("/");
  return idx >= 0
    ? { name: noExt.slice(idx + 1), dir: noExt.slice(0, idx) }
    : { name: noExt, dir: "" };
}

function openSearchPicker({ items, value, onPick, title, used }) {
  const { overlay, box } = modalShell(560);
  css(box, { padding: "12px 14px", overflow: "hidden" });

  const head = document.createElement("div");
  head.textContent = `${title}（共 ${items.length} 个）`;
  css(head, { fontWeight: "600", marginBottom: "8px", fontSize: "12px" });

  const input = document.createElement("input");
  input.type = "text";
  input.placeholder = "搜索：空格分隔多个关键词，可匹配目录名（如 moss yq）";
  css(input, {
    width: "100%",
    height: "30px",
    boxSizing: "border-box",
    padding: "0 8px",
    fontSize: "12px",
    color: "var(--input-text, #ddd)",
    background: "var(--comfy-input-bg, #1b1b1b)",
    border: "1px solid var(--border-color, #4a4a4a)",
    borderRadius: "6px",
    outline: "none",
  });

  const list = document.createElement("div");
  css(list, {
    marginTop: "8px",
    flex: "1 1 auto",
    minHeight: "160px",
    overflowY: "auto",
    border: "1px solid var(--border-color, #3a3a3a)",
    borderRadius: "6px",
  });

  const foot = document.createElement("div");
  foot.textContent = "↑↓ 选择 · Enter 确认 · Esc 关闭";
  css(foot, { marginTop: "8px", fontSize: "10px", color: "var(--descrip-text, #888)" });

  let matches = [];
  let cursor = 0;
  let rows = [];

  const paint = () => {
    rows.forEach((r, i) => {
      r.style.background = i === cursor ? "var(--p-primary-color, #4a6cf7)" : "transparent";
      r.style.color = i === cursor ? "#fff" : "var(--input-text, #ddd)";
    });
    rows[cursor]?.scrollIntoView({ block: "nearest" });
  };

  const pick = (val) => {
    onPick(val);
    overlay.remove();
  };

  const renderList = () => {
    const q = input.value.trim().toLowerCase();
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    matches = items.filter((it) => {
      const full = it.toLowerCase();
      return terms.every((t) => full.includes(t));
    });
    // 无搜索词时把当前值钉在最上面（有搜索词就严格按匹配结果）
    if (!terms.length && value && !matches.includes(value)) matches = [value, ...matches];
    cursor = Math.min(cursor, Math.max(0, matches.length - 1));

    list.innerHTML = "";
    rows = [];
    if (!matches.length) {
      const empty = document.createElement("div");
      empty.textContent = "没有匹配项";
      css(empty, { padding: "14px", fontSize: "11px", color: "var(--descrip-text, #888)", textAlign: "center" });
      list.appendChild(empty);
      return;
    }

    for (const [idx, it] of matches.slice(0, 400).entries()) {
      const { name, dir } = groupedLabel(it);
      const r = document.createElement("div");
      css(r, {
        display: "flex",
        alignItems: "center",
        gap: "6px",
        padding: "0 8px",
        height: "24px",
        cursor: "pointer",
        fontSize: "11px",
        whiteSpace: "nowrap",
        overflow: "hidden",
      });

      const dup = used && used.has(it) && it !== value;
      const nm = document.createElement("span");
      nm.textContent = (it === value ? "✓ " : "") + name;
      nm.title = it;
      css(nm, {
        flex: "0 1 auto",
        overflow: "hidden",
        textOverflow: "ellipsis",
        opacity: dup ? "0.45" : "1",
      });

      const dr = document.createElement("span");
      dr.textContent = dup ? "已在用" : dir;
      css(dr, {
        flex: "1 1 auto",
        minWidth: "0",
        textAlign: "right",
        fontSize: "10px",
        color: dup ? "#e0a24a" : "var(--descrip-text, #888)",
        overflow: "hidden",
        textOverflow: "ellipsis",
      });

      r.append(nm, dr);
      r.addEventListener("mouseenter", () => {
        cursor = idx;
        paint();
      });
      r.addEventListener("click", () => pick(it));
      list.appendChild(r);
      rows.push(r);
    }
    cursor = Math.min(cursor, rows.length - 1);
    paint();
  };

  input.addEventListener("input", () => {
    cursor = 0;
    renderList();
  });
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      overlay.remove();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      cursor = Math.min(cursor + 1, rows.length - 1);
      paint();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      cursor = Math.max(cursor - 1, 0);
      paint();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (matches[cursor]) pick(matches[cursor]);
    }
  });
  overlay.addEventListener("mousedown", (e) => {
    if (e.target === overlay) overlay.remove();
  });

  box.append(head, input, list, foot);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  renderList();
  requestAnimationFrame(() => input.focus());
}

function makeSearchPicker(items, value, onPick, opts = {}) {
  const wrap = document.createElement("div");
  const missing = value && !items.includes(value);
  css(wrap, {
    flex: "1 1 auto",
    minWidth: "0",
    height: "21px",
    boxSizing: "border-box",
    display: "flex",
    alignItems: "center",
    gap: "4px",
    padding: "0 4px",
    fontSize: "11px",
    color: "var(--input-text, #ddd)",
    background: "var(--comfy-input-bg, #1e1e1e)",
    border: "1px solid var(--border-color, #4a4a4a)",
    borderRadius: "4px",
    cursor: "pointer",
    overflow: "hidden",
  });

  const label = document.createElement("span");
  label.textContent = value
    ? baseName(value) + (missing ? MISSING_MARK : "")
    : opts.placeholder || "点击搜索选择…";
  label.title = `${value || ""}\n点击打开搜索选择`;
  css(label, {
    flex: "1 1 auto",
    minWidth: "0",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    opacity: value ? "1" : "0.6",
  });

  const icon = document.createElement("span");
  icon.textContent = "⌕";
  css(icon, { flex: "0 0 auto", fontSize: "11px", opacity: "0.6" });

  wrap.append(label, icon);
  wrap.addEventListener("pointerdown", (e) => e.stopPropagation());
  wrap.addEventListener("click", (e) => {
    e.stopPropagation();
    openSearchPicker({
      items,
      value,
      onPick,
      title: opts.title || "选择 LoRA",
      used: opts.used,
    });
  });
  return wrap;
}

function makeNum(value, title, onCommit) {
  const inp = document.createElement("input");
  inp.type = "number";
  inp.step = "0.05";
  inp.min = "-100";
  inp.max = "100";
  inp.value = String(value);
  css(inp, {
    flex: "0 0 52px",
    width: "52px",
    height: "20px",
    fontSize: "11px",
    padding: "0 3px",
    background: "var(--comfy-input-bg, #1e1e1e)",
    color: "var(--input-text, #ddd)",
    border: "1px solid var(--border-color, #3a3a3a)",
    borderRadius: "4px",
    outline: "none",
  });
  inp.title = title;
  const commit = () => {
    const v = Number(inp.value);
    onCommit(Number.isFinite(v) ? v : 0);
  };
  inp.addEventListener("change", commit);
  inp.addEventListener("blur", commit);
  inp.addEventListener("pointerdown", (e) => e.stopPropagation());
  inp.addEventListener("keydown", (e) => e.stopPropagation());
  return inp;
}

function baseNodeSetup(node, domName) {
  const cfg = node.widgets?.find((w) => w.name === "config");
  const dtypeW = node.widgets?.find((w) => w.name === "weight_dtype");
  if (!cfg) return null;
  hideWidget(cfg);
  if (dtypeW) hideWidget(dtypeW);
  const nameW = node.widgets?.find((w) => w.name === "model_name");
  if (nameW) hideWidget(nameW);

  const wrap = document.createElement("div");
  css(wrap, {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    height: "100%",
    maxWidth: "100%",
    maxHeight: "100%",
    boxSizing: "border-box",
    pointerEvents: "auto",
    fontFamily: "system-ui, sans-serif",
    overflow: "hidden",
  });

  const root = document.createElement("div");
  css(root, {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    boxSizing: "border-box",
    padding: `${PAD_TOP}px 4px 0 4px`,
    flex: "1 1 auto",
    minHeight: "0",
    overflowY: "auto",
    overflowX: "hidden",
    scrollbarWidth: "thin",
  });
  wrap.appendChild(root);

  /**
   * 参考 vnccs_prompt_designer.js：不覆盖 computeSize（覆盖它会让节点和布局互相喂高度，
   * 一拖就无限拉长），只给 getMinHeight，然后把 DOM 元素的宽高「绝对值」赋成 node.size。
   * 因为每次都是 set 而不是 +=，反馈环会立刻收敛。
   */
  const dom = node.addDOMWidget(domName, domName, wrap, {
    serialize: false,
    hideOnZoom: false,
    getMinHeight: () => MIN_BODY_H,
    getValue: () => "",
    setValue: () => {},
  });

  node.__wrap = wrap;
  node.__root = root;
  /**
   * 元素尺寸完全交给 ComfyUI：DOM widget 本身的 class 是 `size-full`
   * （`.size-full{width:100%;height:100%}`），会填满节点里的插槽。
   * 所以这里只做「最小高度」保护，绝不要写像素宽高 —— 写了就会盖掉 100%，
   * 一旦算错余量就整段内容溢出到节点边框外。
   */
  const origResize = node.onResize;
  node.onResize = function (size) {
    const minH = MIN_BODY_H + NODE_CHROME_H;
    if (size && size[1] < minH) size[1] = minH;
    if (this.size && this.size[1] < minH) this.size[1] = minH; // 拖不动的下限
    const res = origResize ? origResize.apply(this, arguments) : undefined;
    app.graph.setDirtyCanvas(true, true);
    return res;
  };
  return { cfg, dtypeW, root, wrap, dom };
}

/** 页脚固定在节点底部（不跟着行一起滚） */
/** 记住全选之前的勾选状态，取消全选时还原（而不是粗暴地只留第一行） */
const SELECT_ALL_PREV = new WeakMap();

/** 「全选 / 取消全选」按钮（后端要求至少启用 1 项，无历史状态时保留第一行） */
function makeSelectAllBtn(rows, persist, render) {
  const el = document.createElement("div");
  const total = rows.length;
  const enabled = rows.filter((r) => r.on).length;
  const allOn = total > 0 && enabled === total;
  el.textContent = allOn ? "取消全选" : "全选";
  css(el, {
    flex: "0 0 auto",
    height: "19px",
    lineHeight: "17px",
    padding: "0 8px",
    fontSize: "10px",
    borderRadius: "10px",
    border: "1px solid " + (allOn ? "#8a6420" : "var(--border-color, #4a4a4a)"),
    background: allOn ? "rgba(224,162,74,0.18)" : "transparent",
    color: allOn ? "#e0a24a" : "var(--input-text, #ddd)",
    cursor: "pointer",
    whiteSpace: "nowrap",
    userSelect: "none",
  });
  el.title = allOn
    ? `已全选 ${total} 项，点击取消（至少保留第一项）`
    : `点击勾选全部 ${total} 项`;
  el.addEventListener("pointerdown", (e) => e.stopPropagation());
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    if (allOn) {
      const prev = SELECT_ALL_PREV.get(rows);
      rows.forEach((r, i) => (r.on = prev ? !!prev[i] : i === 0));
      SELECT_ALL_PREV.delete(rows);
    } else {
      SELECT_ALL_PREV.set(rows, rows.map((r) => !!r.on));
      rows.forEach((r) => (r.on = true));
    }
    persist();
    render();
  });
  return el;
}

/** 「全部展开 / 全部收缩」按钮（只管 LoRA 栈的 open 状态，不改勾选） */
function makeExpandAllBtn(rows, persist, render) {
  const el = document.createElement("div");
  const total = rows.length;
  const allOpen = total > 0 && rows.every((r) => r.open !== false);
  el.textContent = allOpen ? "全部收缩" : "全部展开";
  css(el, {
    flex: "0 0 auto",
    height: "19px",
    lineHeight: "17px",
    padding: "0 8px",
    fontSize: "10px",
    borderRadius: "10px",
    border: "1px solid var(--border-color, #4a4a4a)",
    color: "var(--input-text, #ddd)",
    cursor: "pointer",
    whiteSpace: "nowrap",
    userSelect: "none",
  });
  el.title = allOpen
    ? `把 ${total} 个栈全部折叠（只显示栈头，不影响勾选）`
    : `展开全部 ${total} 个栈，显示每条 LoRA（不影响勾选）`;
  el.addEventListener("pointerdown", (e) => e.stopPropagation());
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    const next = !allOpen;
    rows.forEach((r) => (r.open = next));
    persist();
    render();
  });
  return el;
}

/** 栈拖拽排序：抓左边的 ⠿ 手柄，拖到目标栈头上半=插到它前面，下半=后面 */
const STACK_DRAG = new WeakMap();          // root → {from}，同一节点的所有栈头共享拖拽源
function installStackDrag(head, grip, index, root, onMove) {
  let ctx = STACK_DRAG.get(root);
  if (!ctx) { ctx = { from: null }; STACK_DRAG.set(root, ctx); }
  const clearMark = () => {
    head.style.borderTop = head.style.borderBottom = "";
    head.__dropAfter = false;
  };
  grip.setAttribute("draggable", "true");
  grip.title = "按住拖动排序（拖到目标栈上半=放到前面，下半=放到后面）";
  grip.addEventListener("pointerdown", (e) => e.stopPropagation()); // 别让画布把节点拖走
  grip.addEventListener("dragstart", (e) => {
    e.stopPropagation();
    ctx.from = index;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "move";
      try { e.dataTransfer.setData("text/plain", String(index)); } catch (_) {}
    }
    head.style.opacity = "0.45";
  });
  grip.addEventListener("dragend", (e) => {
    e.stopPropagation();
    ctx.from = null;
    head.style.opacity = "";
    clearMark();
  });
  head.addEventListener("dragover", (e) => {
    if (ctx.from === null) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    const r = head.getBoundingClientRect();
    const after = typeof e.clientY === "number" && r.height > 0 && e.clientY > r.top + r.height / 2;
    head.__dropAfter = after;
    head.style.borderTop = after ? "" : "2px solid #6fcf97";
    head.style.borderBottom = after ? "2px solid #6fcf97" : "";
  });
  head.addEventListener("dragleave", () => clearMark());
  head.addEventListener("drop", (e) => {
    if (ctx.from === null) return;
    e.preventDefault();
    e.stopPropagation();
    const src = ctx.from;
    ctx.from = null;
    let to = index + (head.__dropAfter ? 1 : 0);
    if (src < to) to--;                    // 移除源项后目标下标前移
    clearMark();
    if (src !== to) onMove(src, to);
  });
}

function mountFooter(wrap, footer) {
  if (!wrap) return;
  if (wrap.__footer && wrap.__footer !== footer) wrap.__footer.remove();
  wrap.__footer = footer;
  wrap.appendChild(footer);
}

function relayout(node, units, minW) {
  requestAnimationFrame(() => {
    const shown = Math.min(units, MAX_VISIBLE_ROWS);
    const autoWant = PAD_TOP + shown * ROW_H + FOOT_H + NODE_CHROME_H;
    const w = Math.max(minW, node.size?.[0] || minW);
    // 首次布局按内容定高；之后只涨不缩（保留用户拖出来的尺寸）
    const h = node.__laidOut ? Math.max(autoWant, node.size?.[1] || 0) : autoWant;
    node.__laidOut = true;
    node.setSize([w, h]);
    app.graph.setDirtyCanvas(true, true);
  });
}

function bindLifecycle(nodeType, init) {
  const origCreated = nodeType.prototype.onNodeCreated;
  nodeType.prototype.onNodeCreated = function () {
    const res = origCreated ? origCreated.apply(this, arguments) : undefined;
    init(this);
    return res;
  };
  const origConfigure = nodeType.prototype.onConfigure;
  nodeType.prototype.onConfigure = function () {
    const res = origConfigure ? origConfigure.apply(this, arguments) : undefined;
    const st = this.__multiState;
    if (st) {
      const cfg = this.widgets?.find((w) => w.name === "config");
      const rows = st.parse(cfg?.value);
      if (rows.length) st.state.rows = rows;
      st.render();
    }
    return res;
  };
}

/** 顺着 model 输入往上找「多模型加载器」，拿到它勾选的数量 */
function upstreamModelCount(node) {
  try {
    const inp = (node.inputs || []).find((i) => i.name === "model");
    if (!inp || inp.link == null) return 1;
    const link = app.graph.links?.[inp.link];
    if (!link) return 1;
    const src = app.graph.getNodeById?.(link.origin_id);
    const rows = src?.__multiState?.state?.rows;
    if (Array.isArray(rows)) {
      const on = rows.filter((r) => r.on && r.model).length;
      return on || 1;
    }
  } catch (e) {
    /* ignore */
  }
  return 1;
}

/* ================= 多模型加载器 ================= */

const MULTI_MODEL = "UNETMultiLoader";
const MULTI_LORA = "MOSSMultiLoraStackLoader";

const parseModelRows = (raw) => {
  let arr = [];
  try {
    arr = JSON.parse(raw || "[]");
  } catch (e) {
    arr = [];
  }
  if (!Array.isArray(arr)) arr = [];
  return arr
    .filter((r) => r && typeof r.model === "string" && r.model.trim())
    .map((r) => ({
      on: !!r.on,
      model: r.model,
      note: typeof r.note === "string" ? r.note : "",
    }));
};

const serializeModelRows = (rows) =>
  JSON.stringify(rows.map((r) => ({ on: !!r.on, model: r.model, note: r.note || "" })));

function initMultiModel(node) {
  const base = baseNodeSetup(node, "multi_model_ui");
  if (!base) return;
  const { cfg, dtypeW, root, wrap } = base;

  const state = { rows: parseModelRows(cfg.value) };
  if (!state.rows.length) state.rows = [{ on: true, model: "", note: "" }];
  if (!state.rows.some((r) => r.on)) state.rows[0].on = true;

  const persist = () => {
    cfg.value = serializeModelRows(state.rows);
    cfg.callback?.(cfg.value);
    app.graph.setDirtyCanvas(true, true);
  };

  const render = async () => {
    const models = await getModels();
    node.__units = state.rows.length;
    const keepScroll = root.scrollTop || 0;   // 重建 DOM 会清零滚动条
    root.innerHTML = "";

    state.rows.forEach((row, i) => {
      const line = document.createElement("div");
      css(line, {
        display: "flex",
        alignItems: "center",
        gap: "5px",
        height: `${ROW_H}px`,
        width: "100%",
        boxSizing: "border-box",
      });

      const cb = makeCheckbox(row.on);
      cb.addEventListener("click", () => {
        if (row.on && state.rows.filter((r) => r.on).length <= 1) return;
        row.on = !row.on;
        persist();
        render();
      });
      line.appendChild(cb);

      const sel = makeSelect(models, row.model, (val) => {
        row.model = val;
        if (!row.on) row.on = true;
        persist();
        render();
      }, "选择模型");
      line.appendChild(sel);

      const noteChip = makeChip(
        row.note || "备注",
        row.note ? `${row.note}\n（点击编辑）` : "点击添加备注",
        !!row.note
      );
      css(noteChip, {
        flex: "0 0 92px",
        width: "92px",
        overflow: "hidden",
        textOverflow: "ellipsis",
        textAlign: "center",
      });
      noteChip.addEventListener("click", () =>
        openNoteEditor(row, () => {
          persist();
          render();
        })
      );
      line.appendChild(noteChip);

      const del = makeDel("删除这一行");
      del.addEventListener("click", () => {
        state.rows.splice(i, 1);
        if (!state.rows.length) state.rows.push({ on: true, model: "", note: "" });
        if (!state.rows.some((r) => r.on)) state.rows[0].on = true;
        persist();
        render();
      });
      line.appendChild(del);
      root.appendChild(line);
    });

    const footer = document.createElement("div");
    css(footer, {
      display: "flex",
      alignItems: "center",
      gap: "6px",
      height: `${FOOT_H}px`,
      width: "100%",
      marginTop: "2px",
      borderTop: "1px solid var(--border-color, #3a3a3a)",
      paddingTop: "4px",
      boxSizing: "border-box",
      overflow: "hidden",
    });

    const add = document.createElement("div");
    add.textContent = "+ 模型";
    css(add, {
      flex: "0 0 auto",
      height: "19px",
      lineHeight: "17px",
      padding: "0 8px",
      fontSize: "10px",
      borderRadius: "10px",
      border: "1px solid var(--border-color, #4a4a4a)",
      color: "var(--input-text, #ddd)",
      cursor: "pointer",
      userSelect: "none",
    });
    add.addEventListener("click", () => {
      const used = new Set(state.rows.map((r) => r.model));
      const def = models.find((m) => !used.has(m)) || models[0] || "";
      state.rows.push({ on: false, model: def, note: "" });
      persist();
      render();
    });
    footer.appendChild(add);
    footer.appendChild(makeSelectAllBtn(state.rows, persist, render));

    if (dtypeW) {
      const dt = document.createElement("select");
      css(dt, {
        flex: "0 0 auto",
        height: "19px",
        width: "86px",
        fontSize: "10px",
        color: "var(--descrip-text, #aaa)",
        background: "var(--comfy-input-bg, #1e1e1e)",
        border: "1px solid var(--border-color, #3a3a3a)",
        borderRadius: "4px",
        outline: "none",
      });
      for (const v of dtypeW.options?.values || ["default"]) {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = v;
        if (v === dtypeW.value) o.selected = true;
        dt.appendChild(o);
      }
      dt.title = "weight_dtype（对本次所有模型生效）";
      dt.addEventListener("change", () => {
        dtypeW.value = dt.value;
        dtypeW.callback?.(dt.value);
        app.graph.setDirtyCanvas(true, true);
      });
      footer.appendChild(dt);
    }

    const n = state.rows.filter((r) => r.on).length;
    const hint = document.createElement("span");
    hint.textContent = `${n} 个模型`;
    css(hint, {
      flex: "1 1 auto",
      minWidth: "0",
      fontSize: "10px",
      color: n ? "#6fcf97" : "#e07a7a",
      textAlign: "right",
      whiteSpace: "nowrap",
    });
    footer.appendChild(hint);
    mountFooter(wrap, footer);
    root.scrollTop = keepScroll;              // 重建 DOM 会清零滚动条，勾选后保持原位
    relayout(node, state.rows.length, 430);
  };

  node.__multiState = { state, parse: parseModelRows, render };
  render();
}

/* ================= 多 LoRA 栈加载器 ================= */

const parseStackRows = (raw) => {
  let arr = [];
  try {
    arr = JSON.parse(raw || "[]");
  } catch (e) {
    arr = [];
  }
  if (!Array.isArray(arr)) arr = [];
  return arr
    .map((r) => {
      if (!r || typeof r !== "object") return null;
      const loras = (Array.isArray(r.loras) ? r.loras : [])
        .filter((l) => l && typeof l.lora === "string" && l.lora.trim())
        .map((l) => ({
          on: l.on !== false,
          lora: l.lora,
          strength: Number.isFinite(Number(l.strength)) ? Number(l.strength) : 1,
          strength_clip: Number.isFinite(Number(l.strength_clip))
            ? Number(l.strength_clip)
            : Number.isFinite(Number(l.strength))
            ? Number(l.strength)
            : 1,
        }));
      if (!loras.length) return null;
      return {
        on: !!r.on,
        name: typeof r.name === "string" ? r.name : "",
        open: r.open !== false,
        loras,
      };
    })
    .filter(Boolean);
};

const serializeStackRows = (rows) =>
  JSON.stringify(
    rows.map((r) => ({
      on: !!r.on,
      name: r.name || "",
      open: r.open !== false,
      loras: r.loras.map((l) => ({
        on: l.on !== false,
        lora: l.lora,
        strength: Number(l.strength),
        strength_clip: Number(l.strength_clip),
      })),
    }))
  );

function initMultiLora(node) {
  const base = baseNodeSetup(node, "multi_lora_ui");
  if (!base) return;
  const { cfg, root, wrap } = base;

  const state = { rows: parseStackRows(cfg.value) };
  if (!state.rows.length) state.rows = [{ on: true, name: "", open: true, loras: [] }];

  const persist = () => {
    cfg.value = serializeStackRows(state.rows);
    cfg.callback?.(cfg.value);
    app.graph.setDirtyCanvas(true, true);
  };

  /** 折叠的栈只占一行，展开的栈头 + 每条 LoRA 各占一行 */
  const unitsOf = () =>
    state.rows.reduce((n, r) => n + 1 + (r.open === false ? 0 : r.loras.length), 0);

  const render = async () => {
    const allLoras = await getLoras();
    node.__units = unitsOf();
    const keepScroll = root.scrollTop || 0;   // 重建 DOM 会清零滚动条
    root.innerHTML = "";

    state.rows.forEach((stack, i) => {
      /* ---------- 栈头 ---------- */
      const head = document.createElement("div");
      css(head, {
        display: "flex",
        alignItems: "center",
        gap: "5px",
        height: `${ROW_H}px`,
        width: "100%",
        boxSizing: "border-box",
        borderTop: i ? "1px solid var(--border-color, #2f2f2f)" : "none",
      });

      // 拖拽手柄：只用它抓，避免和栈名输入框/勾选框冲突
      const grip = document.createElement("div");
      grip.textContent = "⠿";
      css(grip, {
        flex: "0 0 14px", height: "18px", lineHeight: "18px", textAlign: "center",
        fontSize: "11px", color: "#888", cursor: "grab", userSelect: "none",
      });
      head.appendChild(grip);
      installStackDrag(head, grip, i, root, (src, to) => {
        const [moved] = state.rows.splice(src, 1);
        state.rows.splice(to, 0, moved);
        persist();
        render();
      });

      const cb = makeCheckbox(stack.on, stack.on ? "已勾选：本次会跑这个栈" : "勾选后本次一起跑");
      cb.addEventListener("click", () => {
        if (stack.on && state.rows.filter((r) => r.on).length <= 1) return;
        stack.on = !stack.on;
        persist();
        render();
      });
      head.appendChild(cb);

      const caret = document.createElement("div");
      const nLora = stack.loras.length;
      const enabledLoras = stack.loras.filter((l) => l.on !== false);
      // 一个栈里叠多个高强度的 LoRA 很容易崩画面，给出提示
      const risky =
        enabledLoras.length >= 3 ||
        (enabledLoras.length >= 2 && enabledLoras.every((l) => Math.abs(Number(l.strength)) >= 0.9));
      caret.textContent = (stack.open === false ? "▸" : "▾") + (nLora ? ` ${nLora}` : "") + (risky ? "⚠" : "");
      css(caret, {
        flex: "0 0 26px",
        height: "18px",
        lineHeight: "16px",
        textAlign: "center",
        fontSize: "10px",
        color: risky ? "#e0a24a" : "var(--descrip-text, #aaa)",
        cursor: "pointer",
        userSelect: "none",
        borderRadius: "4px",
        border: "1px solid " + (risky ? "#8a6420" : "var(--border-color, #3a3a3a)"),
      });
      caret.title =
        (stack.open === false ? "展开这组 LoRA" : "折叠这组 LoRA") +
        (risky ? `\n⚠ 这个栈同时叠了 ${enabledLoras.length} 个 LoRA，都是高强度，画面容易崩` : "");
      caret.addEventListener("click", () => {
        stack.open = stack.open === false;
        persist();
        render();
      });
      head.appendChild(caret);

      const nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.value = stack.name || "";
      nameInput.placeholder = nLora
        ? stack.loras
            .filter((l) => l.on !== false)
            .map((l) => baseName(l.lora).replace(/\.safetensors$/, ""))
            .join("+")
        : "栈名（可选，会进文件名）";
      css(nameInput, {
        flex: "1 1 auto",
        minWidth: "0",
        height: "20px",
        fontSize: "11px",
        padding: "0 5px",
        background: "var(--comfy-input-bg, #1e1e1e)",
        color: "var(--input-text, #ddd)",
        border: "1px solid var(--border-color, #3a3a3a)",
        borderRadius: "4px",
        outline: "none",
      });
      nameInput.title = "这个栈的名字（留空则用 LoRA 文件名拼接），会出现在图片文件名里";
      nameInput.addEventListener("input", () => {
        stack.name = nameInput.value;
      });
      nameInput.addEventListener("change", () => {
        stack.name = nameInput.value.trim();
        persist();
      });
      nameInput.addEventListener("pointerdown", (e) => e.stopPropagation());
      nameInput.addEventListener("keydown", (e) => e.stopPropagation());
      head.appendChild(nameInput);

      const addLora = document.createElement("div");
      addLora.textContent = "＋LoRA";
      css(addLora, {
        flex: "0 0 auto",
        height: "18px",
        lineHeight: "16px",
        padding: "0 6px",
        fontSize: "10px",
        borderRadius: "9px",
        border: "1px solid var(--border-color, #4a4a4a)",
        color: "var(--input-text, #ddd)",
        cursor: "pointer",
        userSelect: "none",
      });
      addLora.title = "给这个栈再加一条 LoRA";
      addLora.addEventListener("click", () => {
        const used = new Set(stack.loras.map((l) => l.lora));
        const def = allLoras.find((l) => !used.has(l)) || allLoras[0] || "";
        stack.loras.push({ on: true, lora: def, strength: 1, strength_clip: 1 });
        stack.open = true;
        persist();
        render();
      });
      head.appendChild(addLora);

      const delStack = makeDel("删除这个栈");
      delStack.addEventListener("click", () => {
        state.rows.splice(i, 1);
        if (!state.rows.length) state.rows.push({ on: true, name: "", open: true, loras: [] });
        if (!state.rows.some((r) => r.on)) state.rows[0].on = true;
        persist();
        render();
      });
      head.appendChild(delStack);
      root.appendChild(head);

      /* ---------- 栈内的 LoRA 行 ---------- */
      if (stack.open === false) return;

      stack.loras.forEach((entry, j) => {
        const line = document.createElement("div");
        css(line, {
          display: "flex",
          alignItems: "center",
          gap: "5px",
          height: `${ROW_H}px`,
          width: "100%",
          boxSizing: "border-box",
          paddingLeft: "14px",
        });

        const lcb = makeCheckbox(entry.on !== false, "这条 LoRA 是否生效");
        lcb.addEventListener("click", () => {
          entry.on = entry.on === false;
          persist();
          render();
        });
        line.appendChild(lcb);

        const sel = makeSearchPicker(allLoras, entry.lora, (val) => {
          entry.lora = val;
          persist();
          render();
        }, {
          title: "选择 LoRA",
          placeholder: "点击搜索选择 LoRA…",
          used: new Set(stack.loras.filter((x) => x !== entry).map((x) => x.lora)),
        });
        line.appendChild(sel);

        line.appendChild(
          makeNum(entry.strength, "模型强度 strength_model", (v) => {
            entry.strength = v;
            persist();
          })
        );
        line.appendChild(
          makeNum(entry.strength_clip, "CLIP 强度 strength_clip", (v) => {
            entry.strength_clip = v;
            persist();
          })
        );

        const del = makeDel("删除这条 LoRA");
        del.addEventListener("click", () => {
          stack.loras.splice(j, 1);
          persist();
          render();
        });
        line.appendChild(del);
        root.appendChild(line);
      });
    });

    /* ---------- 页脚 ---------- */
    const footer = document.createElement("div");
    css(footer, {
      display: "flex",
      alignItems: "center",
      gap: "6px",
      height: `${FOOT_H}px`,
      width: "100%",
      marginTop: "2px",
      borderTop: "1px solid var(--border-color, #3a3a3a)",
      paddingTop: "4px",
      boxSizing: "border-box",
      overflow: "hidden",
    });

    /* ---------- 模式切换：批量 / 分批（边跑边发） ---------- */
    const mode = node.properties?.comboMode === MODE_SPLIT ? MODE_SPLIT : MODE_BATCH;
    const seg = document.createElement("div");
    css(seg, {
      flex: "0 0 auto",
      display: "flex",
      height: "19px",
      borderRadius: "10px",
      border: "1px solid var(--border-color, #4a4a4a)",
      overflow: "hidden",
      userSelect: "none",
    });
    const mkSeg = (label, value, title) => {
      const el = document.createElement("div");
      const active = mode === value;
      el.textContent = label;
      css(el, {
        height: "100%",
        lineHeight: "17px",
        padding: "0 7px",
        fontSize: "10px",
        cursor: "pointer",
        color: active ? "#0d0d0d" : "var(--input-text, #ddd)",
        background: active ? (value === MODE_SPLIT ? "#e0a24a" : "#6fcf97") : "transparent",
        whiteSpace: "nowrap",
      });
      el.title = title;
      el.addEventListener("click", () => {
        if ((node.properties?.comboMode || MODE_BATCH) === value) return;
        node.properties = node.properties || {};
        node.properties.comboMode = value;
        app.graph.setDirtyCanvas(true, true);
        render();
      });
      return el;
    };
    seg.appendChild(
      mkSeg("批量", MODE_BATCH, "一次 Run 跑完全部组合，发送节点在最后统一执行（结果会累加在一个预览里）")
    );
    seg.appendChild(
      mkSeg(
        "边跑边发",
        MODE_SPLIT,
        "点 Queue 时按组合拆成 N 个单组合任务依次入队：每张生成完立刻执行发送，不用等全部跑完"
      )
    );
    footer.appendChild(seg);
    footer.appendChild(makeSelectAllBtn(state.rows, persist, render));
    footer.appendChild(makeExpandAllBtn(state.rows, persist, render));

    const add = document.createElement("div");
    add.textContent = "+ 栈";
    css(add, {
      flex: "0 0 auto",
      height: "19px",
      lineHeight: "17px",
      padding: "0 8px",
      fontSize: "10px",
      borderRadius: "10px",
      border: "1px solid var(--border-color, #4a4a4a)",
      color: "var(--input-text, #ddd)",
      cursor: "pointer",
      userSelect: "none",
    });
    add.title = "新增一个栈（一个栈就是一个组合）";
    add.addEventListener("click", () => {
      const prev = state.rows[state.rows.length - 1];
      state.rows.push({
        on: false,
        name: "",
        open: true,
        loras: prev ? JSON.parse(JSON.stringify(prev.loras)) : [],
      });
      persist();
      render();
    });
    footer.appendChild(add);

    // 一键把“一个栈里叠了多条 LoRA”拆成“每条 LoRA 一个栈”（做对比矩阵用）
    const multi = state.rows.filter((r) => r.loras.filter((l) => l.on !== false).length > 1);
    const explode = document.createElement("div");
    explode.textContent = "拆成单 LoRA";
    css(explode, {
      flex: "0 0 auto",
      height: "19px",
      lineHeight: "17px",
      padding: "0 8px",
      fontSize: "10px",
      borderRadius: "10px",
      border: "1px solid " + (multi.length ? "var(--border-color, #4a4a4a)" : "transparent"),
      color: multi.length ? "var(--input-text, #ddd)" : "var(--descrip-text, #666)",
      cursor: multi.length ? "pointer" : "default",
      userSelect: "none",
    });
    explode.title = multi.length
      ? `把 ${multi.length} 个“多条 LoRA 叠加”的栈拆成每条 LoRA 一个栈（栈内叠加 → 各自成组）`
      : "当前没有叠加多条 LoRA 的栈";
    explode.addEventListener("click", () => {
      if (!multi.length) return;
      const total = multi.reduce((n, r) => n + r.loras.filter((l) => l.on !== false).length, 0);
      if (!window.confirm(`将把 ${multi.length} 个叠加栈拆成 ${total} 个“单 LoRA 栈”，原叠加配置会被替换，继续？`)) return;
      const next = [];
      for (const s of state.rows) {
        const enabled = s.loras.filter((l) => l.on !== false);
        if (enabled.length <= 1) {
          next.push(s);
          continue;
        }
        enabled.forEach((l) => {
          next.push({
            on: s.on,
            name: "",
            open: false,
            loras: [{ on: true, lora: l.lora, strength: l.strength, strength_clip: l.strength_clip }],
          });
        });
      }
      state.rows = next;
      persist();
      render();
    });
    footer.appendChild(explode);

    const m = state.rows.filter((r) => r.on).length;
    const n = upstreamModelCount(node);
    const total = n * m;
    const riskyStacks = state.rows.filter((r) => {
      if (!r.on) return false;
      const e = r.loras.filter((l) => l.on !== false);
      return e.length >= 3 || (e.length >= 2 && e.every((l) => Math.abs(Number(l.strength)) >= 0.9));
    }).length;
    const hint = document.createElement("span");
    const splitOn = (node.properties?.comboMode || MODE_BATCH) === MODE_SPLIT;
    hint.textContent = m
      ? `${n} 模型 × ${m} 组合 = ${total} ${splitOn ? "个任务·边跑边发" : "张"}` +
        (riskyStacks ? `  ⚠${riskyStacks} 叠加` : "")
      : "没有启用任何组合";
    css(hint, {
      flex: "1 1 auto",
      minWidth: "0",
      fontSize: "10px",
      color: m ? (riskyStacks ? "#e0a24a" : "#6fcf97") : "#e07a7a",
      textAlign: "right",
      whiteSpace: "nowrap",
    });
    hint.title =
      `上游勾选 ${n} 个模型，本节点勾选 ${m} 个组合（每行=1个组合），共 ${total} 张\n` +
      "同一行里勾了多条 LoRA 时，它们是叠加生效、只出 1 张；" +
      "想让每条 LoRA 各出一张，用「拆成单 LoRA」" +
      (riskyStacks ? `\n⚠ ${riskyStacks} 个组合里同时叠了多个高强度 LoRA，容易出崩坏图` : "");
    footer.appendChild(hint);
    mountFooter(wrap, footer);
    root.scrollTop = keepScroll;              // 重建 DOM 会清零滚动条，勾选后保持原位
    relayout(node, unitsOf(), 520);
  };

  node.__multiState = { state, parse: parseStackRows, render };
  render();
}

/* ---------------- 分批提交（边跑边发）：拦截 Queue ----------------
 * ComfyUI 是节点级调度：批量跑时发送节点必须等上游 N 项全部算完。
 * 打开「边跑边发」后，Queue 被接管：把当前图拆成 N 个单组合 prompt 依次入队，
 * 每个任务生成完立刻执行自己的发送节点。
 */
let queueHookInstalled = false;

function splitModeNodes() {
  return (app.graph?._nodes || []).filter(
    (n) => n?.type === MULTI_LORA && n?.properties?.comboMode === MODE_SPLIT
  );
}

function installQueueHook() {
  if (queueHookInstalled || !api || typeof api.queuePrompt !== "function") return;
  queueHookInstalled = true;
  const orig = api.queuePrompt.bind(api);

  api.queuePrompt = async function (number, wf, opts) {
    let nodes = [];
    try {
      nodes = splitModeNodes();
    } catch (e) {
      nodes = [];
    }
    if (!nodes.length || !wf || !wf.output) return orig(number, wf, opts);

    const variants = buildSplitPrompts(wf.output);
    if (variants.length <= 1) return orig(number, wf, opts);

    const ids = [];
    for (let i = 0; i < variants.length; i++) {
      const v = variants[i];
      const body = {
        client_id: api.clientId ?? "",
        prompt: v.prompt,
        extra_data: {
          comfy_usage_source: "comfyui-frontend",
          extra_pnginfo: { workflow: wf.workflow },
        },
      };
      const resp = await api.fetchApi("/prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const text = await resp.text();
      if (resp.status !== 200) {
        throw new Error(`分批提交失败（第 ${i + 1}/${variants.length} 个，${resp.status}）：${String(text).slice(0, 300)}`);
      }
      let pid = null;
      try {
        pid = JSON.parse(text).prompt_id;
      } catch (e) {
        pid = null;
      }
      ids.push(pid);
    }
    for (const n of nodes) {
      n.__splitCount = ids.length;
      app.graph.setDirtyCanvas(true, true);
    }
    console.log(`[MultiNodes] 已分批入队 ${ids.length} 个任务（每张生成完立刻发送）`, ids);
    return { prompt_id: ids[0], number: 0, node_errors: {} };
  };
  console.log("[MultiNodes] 已接管 Queue：边跑边发模式可用");
}

app.registerExtension({
  name: "nick.multi-model-loader",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData?.name === MULTI_MODEL) bindLifecycle(nodeType, initMultiModel);
    if (nodeData?.name === MULTI_LORA) bindLifecycle(nodeType, initMultiLora);
    if (nodeData?.name === MULTI_LORA) installQueueHook();
  },
});
