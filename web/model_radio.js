/**
 * UNET 单选加载器 (Radio) — 前端 UI v2
 *
 * 设计要点：
 * - 原生控件 weight_dtype / config 全部隐藏，界面完全由 DOM 绘制
 * - 节点高度 = 行数 × 行高 + 页脚（精确计算，不依赖 offsetHeight）
 * - 备注：点击弹出编辑框（textarea + 保存/取消），chip 截断 + hover 完整提示
 * - 颜色沿用 ComfyUI 主题变量，跟深色主题一致
 */

import { app } from "../../scripts/app.js";

const NODE_NAME = "UNETRadioLoader";
const ROW_H = 26;
const FOOT_H = 28;
const PAD_TOP = 6;
const MISSING_MARK = "  ⚠ 缺失";
const NOTE_DEFAULT_W = 66; // 备注 chip 默认宽度
const NOTE_MIN_W = 36; // 最窄
const NOTE_MAX_RESERVE = 190; // 行内留给圆点/下拉/删除的最小空间
const PROP_NOTE_W = "radio_note_width";

let MODEL_CACHE = null;

async function getModels() {
  if (MODEL_CACHE) return MODEL_CACHE;
  try {
    const res = await fetch("/object_info/UNETLoader");
    const data = await res.json();
    MODEL_CACHE = data?.UNETLoader?.input?.required?.unet_name?.[0] || [];
  } catch (err) {
    console.warn("[UNETRadio] 读取 diffusion_models 列表失败", err);
    MODEL_CACHE = [];
  }
  return MODEL_CACHE;
}

const baseName = (p) => String(p || "").replace(/\\/g, "/").split("/").pop();
const groupOf = (p) => {
  const s = String(p || "").replace(/\\/g, "/");
  const i = s.lastIndexOf("/");
  return i > 0 ? s.slice(0, i) : "";
};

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
    .map((r) => ({
      on: !!r.on,
      model: r.model,
      note: typeof r.note === "string" ? r.note : "",
    }));
}

const serialize = (rows) =>
  JSON.stringify(rows.map((r) => ({ on: !!r.on, model: r.model, note: r.note || "" })));

const css = (el, obj) => Object.assign(el.style, obj);

function hideWidget(w) {
  w.type = "hidden";
  w.hidden = true;
  w.computeSize = () => [0, -4];
  w.draw = () => {};
}

/* ---------------- 备注编辑弹窗 ---------------- */

function openNoteEditor(node, row, onSave) {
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
    width: "440px",
    maxWidth: "90vw",
    background: "var(--comfy-menu-bg, #232323)",
    border: "1px solid var(--border-color, #4a4a4a)",
    borderRadius: "8px",
    padding: "14px 16px",
    boxShadow: "0 12px 32px rgba(0,0,0,0.5)",
    color: "var(--input-text, #ddd)",
    fontFamily: "system-ui, sans-serif",
    fontSize: "12px",
  });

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
    height: "96px",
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
  css(bar, {
    display: "flex",
    justifyContent: "flex-end",
    gap: "8px",
    marginTop: "10px",
  });

  const mkBtn = (text, primary) => {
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
  };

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
  bar.appendChild(cancel);
  bar.appendChild(ok);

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

/* ---------------- 节点初始化 ---------------- */

function initNode(node) {
  const cfg = node.widgets?.find((w) => w.name === "config");
  const dtypeW = node.widgets?.find((w) => w.name === "weight_dtype");
  if (!cfg) return;
  hideWidget(cfg);
  if (dtypeW) hideWidget(dtypeW);

  const state = { rows: parseRows(cfg.value) };
  if (!state.rows.length) state.rows = [{ on: true, model: "", note: "" }];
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

  const dom = node.addDOMWidget("radio_ui", "radio_ui", root, {
    serialize: false,
    hideOnZoom: false,
    getValue: () => serialize(state.rows),
    setValue: (v) => {
      state.rows = parseRows(v);
      render();
    },
  });
  // 高度按行数精确计算，避免创建瞬间 offsetHeight 为 0 导致节点过矮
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
      const w = Math.max(430, node.size?.[0] || 430);
      const total = node.computeSize();
      node.setSize([Math.max(w, total[0]), Math.max(want + 36, total[1])]);
      app.graph.setDirtyCanvas(true, true);
    });
  };

  const selectRow = (idx) => {
    if (state.rows[idx].on) return;
    state.rows.forEach((r, i) => (r.on = i === idx));
    persist();
    render();
  };

  /* ---- 模型 / 备注 之间的可拖拽分隔条 ---- */
  node.properties = node.properties || {};
  let noteW = Number(node.properties[PROP_NOTE_W]) || NOTE_DEFAULT_W;
  const chipEls = [];

  const applyNoteWidth = () => {
    for (const el of chipEls) {
      el.style.width = `${noteW}px`;
      el.style.flex = `0 0 ${noteW}px`;
    }
  };

  const makeSplitter = () => {
    const h = document.createElement("div");
    css(h, {
      width: "5px",
      flex: "0 0 5px",
      height: "16px",
      borderRadius: "2px",
      cursor: "col-resize",
      background: "rgba(255,255,255,0.10)",
      transition: "background 0.12s",
      touchAction: "none",
    });
    h.title = "拖动调整备注宽度（双击恢复默认）";
    h.addEventListener("mouseenter", () => (h.style.background = "var(--border-color, #666)"));
    h.addEventListener("mouseleave", () => {
      if (!h.__dragging) h.style.background = "rgba(255,255,255,0.10)";
    });
    h.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      noteW = NOTE_DEFAULT_W;
      node.properties[PROP_NOTE_W] = noteW;
      applyNoteWidth();
      app.graph.setDirtyCanvas(true, true);
    });
    h.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      h.__dragging = true;
      h.style.background = "var(--p-primary-color, #4a6cf7)";
      try {
        h.setPointerCapture(e.pointerId);
      } catch (_) {}

      const startX = e.clientX;
      const startW = noteW;
      const rowW = root.clientWidth || 430;
      const maxW = Math.max(NOTE_MIN_W + 20, rowW - NOTE_MAX_RESERVE);

      const move = (ev) => {
        noteW = Math.min(maxW, Math.max(NOTE_MIN_W, startW + (startX - ev.clientX)));
        applyNoteWidth();
      };
      const up = (ev) => {
        h.__dragging = false;
        h.style.background = "rgba(255,255,255,0.10)";
        try {
          h.releasePointerCapture(ev.pointerId);
        } catch (_) {}
        h.removeEventListener("pointermove", move);
        h.removeEventListener("pointerup", up);
        h.removeEventListener("pointercancel", up);
        node.properties[PROP_NOTE_W] = Math.round(noteW);
        app.graph.setDirtyCanvas(true, true);
      };
      h.addEventListener("pointermove", move);
      h.addEventListener("pointerup", up);
      h.addEventListener("pointercancel", up);
    });
    return h;
  };

  const makeToggle = (on) => {
    const b = document.createElement("div");
    css(b, {
      width: "15px",
      height: "15px",
      flex: "0 0 15px",
      borderRadius: "50%",
      border: on ? "1px solid #57d98b" : "1px solid #6d6d6d",
      background: on ? "#2ecc71" : "transparent",
      boxShadow: on ? "0 0 5px rgba(46,204,113,0.8)" : "none",
      cursor: "pointer",
      boxSizing: "border-box",
      transition: "background 0.12s",
    });
    b.title = on ? "当前启用" : "点击启用（其它行会自动关闭）";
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
    sel.title = value || "选择模型";
    return sel;
  };

  const makeNoteChip = (row) => {
    const chip = document.createElement("div");
    chip.textContent = row.note || "备注";
    chip.title = row.note ? `${row.note}\n（点击编辑）` : "点击添加备注";
    css(chip, {
      width: `${noteW}px`,
      flex: `0 0 ${noteW}px`,
      height: "19px",
      lineHeight: "17px",
      boxSizing: "border-box",
      padding: "0 5px",
      fontSize: "10px",
      borderRadius: "4px",
      border: "1px dashed " + (row.note ? "transparent" : "var(--border-color, #555)"),
      background: row.note ? "var(--comfy-input-bg, #2a2a2a)" : "transparent",
      color: row.note ? "var(--input-text, #ccc)" : "var(--descrip-text, #888)",
      cursor: "pointer",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      textAlign: "center",
    });
    chipEls.push(chip);
    chip.addEventListener("click", () =>
      openNoteEditor(node, row, () => {
        persist();
        render();
      })
    );
    return chip;
  };

  const makeDel = () => {
    const b = document.createElement("div");
    b.textContent = "✕";
    b.title = "删除这一行";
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
    return b;
  };

  const render = async () => {
    const models = await getModels();
    chipEls.length = 0;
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

      const tog = makeToggle(row.on);
      tog.addEventListener("click", () => selectRow(i));
      line.appendChild(tog);

      const sel = makeSelect(models, row.model, (val) => {
        row.model = val;
        if (!row.on) selectRow(i);
        else {
          persist();
          render();
        }
      });
      line.appendChild(sel);
      line.appendChild(makeSplitter());
      line.appendChild(makeNoteChip(row));

      const del = makeDel();
      del.addEventListener("click", () => {
        const wasOn = row.on;
        state.rows.splice(i, 1);
        if (!state.rows.length) state.rows.push({ on: true, model: "", note: "" });
        else if (wasOn || !state.rows.some((r) => r.on)) state.rows.forEach((r, j) => (r.on = j === 0));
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
    add.textContent = "+ 添加模型";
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

    // dtype（原 weight_dtype 原生控件已隐藏，这里用紧凑下拉代替）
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
      dt.title = "weight_dtype（对选中模型生效）";
      dt.addEventListener("change", () => {
        dtypeW.value = dt.value;
        dtypeW.callback?.(dt.value);
        app.graph.setDirtyCanvas(true, true);
      });
      footer.appendChild(dt);
    }

    const active = state.rows.find((r) => r.on);
    const hint = document.createElement("span");
    hint.textContent = active?.model ? "启用: " + baseName(active.model) : "未选择模型";
    hint.title = active?.model || "";
    css(hint, {
      flex: "1 1 auto",
      minWidth: "0",
      fontSize: "10px",
      color: active?.model ? "#6fcf97" : "#e07a7a",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      textAlign: "right",
    });
    footer.appendChild(hint);

    root.appendChild(footer);
    relayout();
  };

  const syncNoteWidth = () => {
    const w = Number(node.properties?.[PROP_NOTE_W]);
    if (Number.isFinite(w) && w > 0) {
      noteW = w;
      applyNoteWidth();
    }
  };

  node.__unetRadio = { state, render, syncNoteWidth };
  render();
}

app.registerExtension({
  name: "nick.unet-radio-loader",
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
      const st = this.__unetRadio;
      if (st) {
        const cfg = this.widgets?.find((w) => w.name === "config");
        const rows = parseRows(cfg?.value);
        if (rows.length) st.state.rows = rows;
        st.syncNoteWidth?.();
        st.render();
      }
      return res;
    };
  },
});
