/**
 * 模型×LoRA 组合批量加载器 — 前端 UI
 *
 * 每行 = 一个组合：底模 + 该行的 LoRA 栈（按序号顺序叠加）。
 * 左侧方块是多选开关：勾中的行会在一次运行里逐个跑完。
 *
 * 设计与 UNET 单选加载器保持一致：原生控件全部隐藏、DOM 自绘、
 * 高度按行数精确计算、备注弹窗编辑、主题变量取色。
 */

import { app } from "../../scripts/app.js";

const NODE_NAME = "MOSSComboBatchLoader";
const ROW_H = 26;
const FOOT_H = 28;
const PAD_TOP = 6;
const MISSING_MARK = "  ⚠ 缺失";
const MIN_W = 520;

let MODEL_CACHE = null;
let LORA_CACHE = null;

async function getModels() {
  if (MODEL_CACHE) return MODEL_CACHE;
  try {
    const res = await fetch("/object_info/UNETLoader");
    const data = await res.json();
    MODEL_CACHE = data?.UNETLoader?.input?.required?.unet_name?.[0] || [];
  } catch (err) {
    console.warn("[ComboBatch] 读取 diffusion_models 列表失败", err);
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
    console.warn("[ComboBatch] 读取 loras 列表失败", err);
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

function parseRows(raw) {
  let arr = [];
  try {
    arr = JSON.parse(raw || "[]");
  } catch (e) {
    arr = [];
  }
  if (!Array.isArray(arr)) arr = [];
  return arr
    .filter((r) => r && typeof r.model === "string" && r.model.trim())
    .map((r) => {
      const loras = Array.isArray(r.loras) ? r.loras : [];
      return {
        on: !!r.on,
        model: r.model,
        note: typeof r.note === "string" ? r.note : "",
        loras: loras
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
          })),
      };
    });
}

const serialize = (rows) =>
  JSON.stringify(
    rows.map((r) => ({
      on: !!r.on,
      model: r.model,
      note: r.note || "",
      loras: (r.loras || []).map((l) => ({
        on: l.on !== false,
        lora: l.lora,
        strength: Number(l.strength),
        strength_clip: Number(l.strength_clip),
      })),
    }))
  );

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
  ta.placeholder = "例如：文字强 / 光感更暗 / 只用来测 LoRA";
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

/* ---------------- LoRA 栈弹窗 ---------------- */

function openLoraEditor(row, allLoras, onSave) {
  const { overlay, box } = modalShell(560);

  // 应用顺序 = draft 的顺序；未勾选的不在 draft 里
  const draft = (row.loras || [])
    .filter((l) => l.on !== false)
    .map((l) => ({ lora: l.lora, strength: Number(l.strength), strength_clip: Number(l.strength_clip) }));

  const findIdx = (name) => draft.findIndex((d) => d.lora === name);

  const title = document.createElement("div");
  title.textContent = "编辑 LoRA 栈（按序号叠加）";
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

  const search = document.createElement("input");
  search.type = "text";
  search.placeholder = "搜索 LoRA（不区分大小写）…";
  css(search, {
    width: "100%",
    height: "26px",
    boxSizing: "border-box",
    marginBottom: "8px",
    padding: "0 8px",
    background: "var(--comfy-input-bg, #1b1b1b)",
    color: "var(--input-text, #ddd)",
    border: "1px solid var(--border-color, #444)",
    borderRadius: "4px",
    fontSize: "12px",
    outline: "none",
  });

  const list = document.createElement("div");
  css(list, {
    flex: "1 1 auto",
    minHeight: "120px",
    maxHeight: "48vh",
    overflowY: "auto",
    border: "1px solid var(--border-color, #3a3a3a)",
    borderRadius: "6px",
    padding: "4px",
    background: "var(--comfy-input-bg, #1b1b1b)",
  });

  const bar = document.createElement("div");
  css(bar, {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    marginTop: "10px",
  });

  const hint = document.createElement("span");
  css(hint, {
    flex: "1 1 auto",
    fontSize: "11px",
    color: "var(--descrip-text, #999)",
  });

  const clear = mkBtn("清空", false);
  const cancel = mkBtn("取消", false);
  const ok = mkBtn("保存", true);
  bar.append(hint, clear, cancel, ok);

  const refreshHint = () => {
    hint.textContent = `已选 ${draft.length} 个（序号即叠加顺序）`;
  };

  const renderList = () => {
    const kw = search.value.trim().toLowerCase();
    list.innerHTML = "";

    // 缺失的（配置里有但磁盘上没了）先列出来，方便用户去掉
    const missing = draft.filter((d) => !allLoras.includes(d.lora));
    const shown = allLoras.filter((n) => !kw || n.toLowerCase().includes(kw));
    const ordered = [];
    for (const d of draft) {
      if (allLoras.includes(d.lora)) ordered.push(d.lora);
    }
    const orderedSet = new Set(ordered);
    for (const n of shown) {
      if (orderedSet.has(n)) continue;
      ordered.push(n);
    }

    const makeItem = (name, isMissing) => {
      const idx = findIdx(name);
      const checked = idx >= 0;

      const item = document.createElement("div");
      css(item, {
        display: "flex",
        alignItems: "center",
        gap: "6px",
        height: "26px",
        padding: "0 4px",
        borderRadius: "4px",
        background: checked ? "rgba(74,108,247,0.12)" : "transparent",
      });

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = checked;
      cb.style.margin = "0";
      cb.style.cursor = "pointer";

      const badge = document.createElement("span");
      badge.textContent = checked ? String(idx + 1) : "";
      css(badge, {
        flex: "0 0 16px",
        textAlign: "center",
        fontSize: "10px",
        color: "#6fcf97",
      });

      const label = document.createElement("span");
      label.textContent = (isMissing ? "⚠ " : "") + baseName(name);
      label.title = name;
      css(label, {
        flex: "1 1 auto",
        minWidth: "0",
        fontSize: "11px",
        color: isMissing ? "#e07a7a" : "var(--input-text, #ddd)",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      });

      const strength = document.createElement("input");
      strength.type = "number";
      strength.step = "0.05";
      strength.min = "-100";
      strength.max = "100";
      strength.value = checked ? String(draft[idx].strength) : "1";
      strength.disabled = !checked;
      css(strength, {
        flex: "0 0 58px",
        height: "20px",
        fontSize: "11px",
        padding: "0 3px",
        background: "var(--comfy-input-bg, #1e1e1e)",
        color: checked ? "var(--input-text, #ddd)" : "var(--descrip-text, #777)",
        border: "1px solid var(--border-color, #3a3a3a)",
        borderRadius: "4px",
        outline: "none",
      });
      strength.title = "强度（对 MODEL 与 CLIP 同时生效）";

      cb.addEventListener("change", () => {
        const cur = findIdx(name);
        if (cb.checked && cur < 0) draft.push({ lora: name, strength: 1, strength_clip: 1 });
        else if (!cb.checked && cur >= 0) draft.splice(cur, 1);
        renderList();
      });

      strength.addEventListener("change", () => {
        const cur = findIdx(name);
        if (cur < 0) return;
        const v = Number(strength.value);
        const val = Number.isFinite(v) ? v : 1;
        draft[cur].strength = val;
        draft[cur].strength_clip = val;
        refreshHint();
      });
      strength.addEventListener("keydown", (e) => e.stopPropagation());

      item.append(cb, badge, label, strength);
      return item;
    };

    for (const d of missing) list.appendChild(makeItem(d.lora, true));
    if (!ordered.length && !missing.length) {
      const empty = document.createElement("div");
      empty.textContent = "没有匹配的 LoRA";
      css(empty, { padding: "10px", fontSize: "11px", color: "var(--descrip-text, #888)" });
      list.appendChild(empty);
    }
    for (const n of ordered) list.appendChild(makeItem(n, false));

    hint.textContent = kw
      ? `匹配 ${shown.length} 个 / 已选 ${draft.length} 个`
      : `共 ${allLoras.length} 个 / 已选 ${draft.length} 个（序号即叠加顺序）`;
  };

  const close = () => overlay.remove();
  const save = () => {
    row.loras = draft.map((d) => ({
      on: true,
      lora: d.lora,
      strength: Number(d.strength),
      strength_clip: Number(d.strength_clip),
    }));
    onSave();
    close();
  };

  search.addEventListener("input", renderList);
  search.addEventListener("keydown", (e) => e.stopPropagation());
  clear.addEventListener("click", () => {
    draft.length = 0;
    renderList();
  });
  cancel.addEventListener("click", close);
  ok.addEventListener("click", save);
  overlay.addEventListener("mousedown", (e) => {
    if (e.target === overlay) close();
  });
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save();
  });

  box.append(title, sub, search, list, bar);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  renderList();
  refreshHint();
  requestAnimationFrame(() => search.focus());
}

/* ---------------- 节点 ---------------- */

function initNode(node) {
  const cfg = node.widgets?.find((w) => w.name === "config");
  const dtypeW = node.widgets?.find((w) => w.name === "weight_dtype");
  if (!cfg) return;
  hideWidget(cfg);
  if (dtypeW) hideWidget(dtypeW);

  const state = { rows: parseRows(cfg.value) };
  if (!state.rows.length) state.rows = [{ on: true, model: "", note: "", loras: [] }];
  if (!state.rows.some((r) => r.on)) state.rows[0].on = true;

  const root = document.createElement("div");
  css(root, {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    boxSizing: "border-box",
    padding: `${PAD_TOP}px 4px 0 4px`,
    pointerEvents: "auto",
    fontFamily: "system-ui, sans-serif",
    overflow: "hidden",
  });

  const dom = node.addDOMWidget("combo_ui", "combo_ui", root, {
    serialize: false,
    hideOnZoom: false,
    getValue: () => serialize(state.rows),
    setValue: (v) => {
      state.rows = parseRows(v);
      render();
    },
  });
  dom.computeSize = function (width) {
    return [width, PAD_TOP + state.rows.length * ROW_H + FOOT_H];
  };

  const persist = () => {
    cfg.value = serialize(state.rows);
    cfg.callback?.(cfg.value);
    app.graph.setDirtyCanvas(true, true);
  };

  const relayout = () => {
    requestAnimationFrame(() => {
      const want = PAD_TOP + state.rows.length * ROW_H + FOOT_H;
      const w = Math.max(MIN_W, node.size?.[0] || MIN_W);
      const total = node.computeSize();
      node.setSize([Math.max(w, total[0]), Math.max(want + 36, total[1])]);
      app.graph.setDirtyCanvas(true, true);
    });
  };

  const toggleRow = (idx) => {
    const row = state.rows[idx];
    if (row.on && state.rows.filter((r) => r.on).length <= 1) {
      // 至少留一个勾选，避免执行期报错
      return;
    }
    row.on = !row.on;
    persist();
    render();
  };

  const makeCheckbox = (on) => {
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
      transition: "background 0.12s",
      position: "relative",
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
    b.title = on ? "已勾选：本次会跑这个组合" : "点击勾选，本次一起跑";
    return b;
  };

  const makeSelect = (models, value, onPick) => {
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

    if (value && !models.includes(value)) addOpt(sel, value, baseName(value) + MISSING_MARK);

    const groups = new Map();
    for (const m of models) {
      const g = groupOf(m);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(m);
    }
    for (const [g, items] of groups) {
      if (g) {
        const og = document.createElement("optgroup");
        og.label = g;
        items.forEach((m) => addOpt(og, m, m.slice(g.length + 1)));
        sel.appendChild(og);
      } else {
        items.forEach((m) => addOpt(sel, m, m));
      }
    }

    sel.addEventListener("change", () => onPick(sel.value));
    sel.addEventListener("pointerdown", (e) => e.stopPropagation());
    sel.title = value || "选择底模";
    return sel;
  };

  const makeChip = (text, title, active) => {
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
  };

  const makeDel = () => {
    const b = document.createElement("div");
    b.textContent = "✕";
    b.title = "删除这个组合";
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
  };

  const render = async () => {
    const [models, allLoras] = await Promise.all([getModels(), getLoras()]);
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
      cb.addEventListener("click", () => toggleRow(i));
      line.appendChild(cb);

      const sel = makeSelect(models, row.model, (val) => {
        row.model = val;
        if (!row.on) row.on = true;
        persist();
        render();
      });
      line.appendChild(sel);

      const nLora = (row.loras || []).filter((l) => l.on !== false).length;
      const loraChip = makeChip(
        nLora ? `LoRA ${nLora}` : "LoRA",
        nLora
          ? (row.loras || [])
              .filter((l) => l.on !== false)
              .map((l, k) => `${k + 1}. ${baseName(l.lora)} @${l.strength}`)
              .join("\n")
          : "点击配置这个组合的 LoRA 栈",
        nLora > 0
      );
      loraChip.addEventListener("click", () =>
        openLoraEditor(row, allLoras, () => {
          persist();
          render();
        })
      );
      line.appendChild(loraChip);

      const noteChip = makeChip(
        row.note || "备注",
        row.note ? `${row.note}\n（点击编辑）` : "点击添加备注",
        !!row.note
      );
      css(noteChip, {
        flex: "1 1 auto",
        minWidth: "0",
        maxWidth: "180px",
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

      const del = makeDel();
      del.addEventListener("click", () => {
        state.rows.splice(i, 1);
        if (!state.rows.length) state.rows.push({ on: true, model: "", note: "", loras: [] });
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
    add.textContent = "+ 组合";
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
      const prev = state.rows[state.rows.length - 1];
      state.rows.push({
        on: false,
        model: def,
        note: "",
        loras: prev ? JSON.parse(JSON.stringify(prev.loras || [])) : [],
      });
      persist();
      render();
    });
    footer.appendChild(add);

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
      dt.title = "weight_dtype（对本次所有底模生效）";
      dt.addEventListener("change", () => {
        dtypeW.value = dt.value;
        dtypeW.callback?.(dt.value);
        app.graph.setDirtyCanvas(true, true);
      });
      footer.appendChild(dt);
    }

    const n = state.rows.filter((r) => r.on).length;
    const hint = document.createElement("span");
    hint.textContent = n ? `将跑 ${n} 遍` : "未勾选";
    css(hint, {
      flex: "1 1 auto",
      minWidth: "0",
      fontSize: "10px",
      color: n ? "#6fcf97" : "#e07a7a",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      textAlign: "right",
    });
    footer.appendChild(hint);

    root.appendChild(footer);
    relayout();
  };

  node.__comboBatch = { state, render };
  render();
}

app.registerExtension({
  name: "nick.moss-combo-batch-loader",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData?.name !== NODE_NAME) return;

    const origCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const res = origCreated ? origCreated.apply(this, arguments) : undefined;
      initNode(this);
      return res;
    };

    const origConfigure = nodeType.prototype.onConfigure;
    nodeType.prototype.onConfigure = function () {
      const res = origConfigure ? origConfigure.apply(this, arguments) : undefined;
      const st = this.__comboBatch;
      if (st) {
        const cfg = this.widgets?.find((w) => w.name === "config");
        const rows = parseRows(cfg?.value);
        if (rows.length) st.state.rows = rows;
        st.render();
      }
      return res;
    };
  },
});
