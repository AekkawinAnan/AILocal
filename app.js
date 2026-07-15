import {
  pipeline,
  TextStreamer,
  env,
} from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.0";

env.allowLocalModels = false;
env.useBrowserCache = true;

const chatEl = document.getElementById("chat");
const inputEl = document.getElementById("input");
const sendBtn = document.getElementById("send-btn");
const loadBtn = document.getElementById("load-btn");
const modelSelect = document.getElementById("model-select");
const statusEl = document.getElementById("status");

let generator = null;
let currentModel = null;
let currentTask = null;
let busy = false;

const messages = [
  { role: "system", content: "You are a helpful AI assistant. Reply concisely and in the same language the user writes in." },
];

const PENDING_MODEL_KEY = "aichat.pendingModel";
const CHAT_HISTORY_KEY = "aichat.history";

function addMessage(role, text = "") {
  const wrap = document.createElement("div");
  wrap.className = `msg ${role}`;
  const roleEl = document.createElement("div");
  roleEl.className = "role";
  roleEl.textContent = role === "user" ? "คุณ" : "AI";
  const body = document.createElement("div");
  body.className = "body";
  body.textContent = text;
  wrap.appendChild(roleEl);
  wrap.appendChild(body);
  chatEl.appendChild(wrap);
  chatEl.scrollTop = chatEl.scrollHeight;
  return body;
}

function setStatus(text) {
  statusEl.textContent = text;
}

function setBusy(state) {
  busy = state;
  sendBtn.disabled = state;
  inputEl.disabled = state;
  loadBtn.disabled = state;
}

inputEl.addEventListener("input", () => {
  inputEl.style.height = "auto";
  inputEl.style.height = Math.min(inputEl.scrollHeight, 160) + "px";
});

inputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    send();
  }
});

sendBtn.addEventListener("click", send);
loadBtn.addEventListener("click", loadModel);

async function loadModel() {
  const modelId = modelSelect.value;
  const task = modelSelect.selectedOptions[0]?.dataset.task || "text-generation";
  const dtype = modelSelect.selectedOptions[0]?.dataset.dtype || null;
  if (currentModel === modelId && generator) return;

  // Switching to a different model: reload the page so the WebGPU device is
  // recreated cleanly. In this transformers.js version, disposing a model does
  // not reliably free GPU memory, so a second model fails to allocate buffers.
  if (currentModel && currentModel !== modelId) {
    sessionStorage.setItem(PENDING_MODEL_KEY, modelId);
    sessionStorage.setItem(CHAT_HISTORY_KEY, JSON.stringify(messages));
    location.reload();
    return;
  }

  if (generator) {
    try {
      if (typeof generator.dispose === "function") {
        await generator.dispose();
      } else if (generator.model && typeof generator.model.dispose === "function") {
        await generator.model.dispose();
      }
      if (generator.processor && typeof generator.processor.dispose === "function") {
        await generator.processor.dispose();
      }
    } catch (e) {
      console.warn("ปลดโมเดลเก่าไม่สำเร็จ:", e);
    }
    generator = null;
    currentModel = null;
    currentTask = null;
  }

  loadBtn.disabled = true;
  setStatus("กำลังโหลดโมเดล...");
  const progressEl = addMessage("bot", `⏳ กำลังโหลดโมเดล ${modelId}\n(ครั้งแรกอาจใช้เวลาตามขนาดโมเดล จากนั้นจะถูกเก็บในแคชสำหรับใช้งานออฟไลน์)`);

  try {
    const pipeOpts = {
      device: "webgpu",
      progress_callback: (p) => {
        if (p.status === "progress" && p.file) {
          const pct = ((p.loaded / p.total) * 100).toFixed(0);
          progressEl.textContent = `⏳ กำลังโหลด ${p.file}: ${pct}%`;
        }
      },
    };
    if (task === "text-generation" && dtype) pipeOpts.dtype = dtype;
    else if (task === "text-generation") pipeOpts.dtype = "q4f16";

    generator = await pipeline(task, modelId, pipeOpts);
    currentModel = modelId;
    currentTask = task;
    progressEl.textContent =
      task === "translation"
        ? `✅ โหลดโมเดลแปลเสร็จแล้ว พิมพ์ข้อความภาษาไทยเพื่อแปลเป็นอังกฤษ`
        : `✅ โหลดโมเดลเสร็จแล้ว พิมพ์คุยได้เลย`;
    setStatus("พร้อมใช้งาน (ออฟไลน์ได้)");
    sendBtn.disabled = false;
  } catch (err) {
    console.error(err);
    progressEl.textContent = `❌ โหลดไม่สำเร็จ: ${err.message}\nลองโมเดลอื่น หรือตรวจสอบการเชื่อมต่ออินเทอร์เน็ตครั้งแรก`;
    setStatus("โหลดไม่สำเร็จ");
  } finally {
    loadBtn.disabled = false;
  }
}

async function send() {
  const text = inputEl.value.trim();
  if (!text || busy) return;
  if (!generator) {
    setStatus("กรุณากด 'โหลดโมเดล' ก่อน");
    return;
  }

  inputEl.value = "";
  inputEl.style.height = "auto";

  addMessage("user", text);
  messages.push({ role: "user", content: text });

  const botBody = addMessage("bot", "");
  setBusy(true);
  setStatus("กำลังคิด...");

  try {
    let reply;
    if (currentTask === "translation") {
      const out = await generator(text, { max_new_tokens: 1024 });
      const first = Array.isArray(out) ? out[0] : out;
      reply = (first.translation_text ?? "").trim();
    } else {
      let acc = "";
      let promptText = "";
      const streamer = new TextStreamer(generator.tokenizer, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: (t) => {
          acc += t;
          const shown = acc.startsWith(promptText) ? acc.slice(promptText.length) : acc;
          botBody.textContent = shown;
          chatEl.scrollTop = chatEl.scrollHeight;
        },
      });

      promptText = generator.tokenizer.apply_chat_template(messages, {
        add_generation_prompt: true,
        tokenize: false,
      });

      const output = await generator(messages, {
        max_new_tokens: 1024,
        do_sample: true,
        temperature: 0.6,
        top_p: 0.9,
        repetition_penalty: 1.2,
        streamer,
      });

      const raw = output[0].generated_text;
      reply =
        (Array.isArray(raw) ? raw.at(-1).content : raw.slice(promptText.length)).trim() ||
        acc.trim();
    }

    botBody.textContent = reply;
    messages.push({ role: "assistant", content: reply });
  } catch (err) {
    console.error(err);
    botBody.textContent = `❌ เกิดข้อผิดพลาด: ${err.message}`;
  } finally {
    setBusy(false);
    setStatus("พร้อมใช้งาน (ออฟไลน์ได้)");
    inputEl.focus();
  }
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  });
}

function restorePendingModel() {
  const pending = sessionStorage.getItem(PENDING_MODEL_KEY);
  if (!pending) return;
  sessionStorage.removeItem(PENDING_MODEL_KEY);

  const history = JSON.parse(sessionStorage.getItem(CHAT_HISTORY_KEY) || "[]");
  sessionStorage.removeItem(CHAT_HISTORY_KEY);

  messages.length = 0;
  for (const m of history) {
    messages.push(m);
    if (m.role !== "system") addMessage(m.role, m.content);
  }

  modelSelect.value = pending;
  loadModel();
}

restorePendingModel();
