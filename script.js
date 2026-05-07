const state = {
  title: "",
  deckUrl: "",
  transcript: "",
  deckFileName: "",
  audioFileName: "",
  alignment: [],
  videoUrl: "",
  projectId: "",
  renderJobId: "",
};

const API_BASE = location.protocol === "file:" ? "http://localhost:8787" : "";

const lessonTitle = document.querySelector("#lessonTitle");
const deckUrl = document.querySelector("#deckUrl");
const deckFile = document.querySelector("#deckFile");
const fileName = document.querySelector("#fileName");
const audioFile = document.querySelector("#audioFile");
const audioFileName = document.querySelector("#audioFileName");
const transcript = document.querySelector("#transcript");
const recordButton = document.querySelector("#recordButton");
const polishTranscript = document.querySelector("#polishTranscript");
const buildAlignment = document.querySelector("#buildAlignment");
const downloadTranscript = document.querySelector("#downloadTranscript");
const renderVideo = document.querySelector("#renderVideo");
const copySummary = document.querySelector("#copySummary");
const saveProject = document.querySelector("#saveProject");
const voiceMode = document.querySelector("#voiceMode");
const videoFormat = document.querySelector("#videoFormat");
const videoLength = document.querySelector("#videoLength");
const videoUrl = document.querySelector("#videoUrl");
const alignmentTable = document.querySelector("#alignmentTable");
const toast = document.querySelector("#toast");

const slideStatus = document.querySelector("#slideStatus");
const transcriptStatus = document.querySelector("#transcriptStatus");
const voiceStatus = document.querySelector("#voiceStatus");
const videoStatus = document.querySelector("#videoStatus");
const previewTitle = document.querySelector("#previewTitle");
const previewSubtitle = document.querySelector("#previewSubtitle");

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition;
let isRecording = false;

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("is-visible");
  window.setTimeout(() => toast.classList.remove("is-visible"), 2600);
}

async function apiPost(path, payload) {
  const response = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`API request failed: ${response.status}`);
  }
  return response.json();
}

async function apiGet(path) {
  const response = await fetch(`${API_BASE}${path}`);
  if (!response.ok) {
    throw new Error(`API request failed: ${response.status}`);
  }
  return response.json();
}

function updateStatus() {
  state.title = lessonTitle.value.trim();
  state.deckUrl = deckUrl.value.trim();
  state.deckFileName = deckFile.files[0]?.name || state.deckFileName || "";
  state.audioFileName = audioFile.files[0]?.name || state.audioFileName || "";
  state.transcript = transcript.value.trim();
  state.videoUrl = videoUrl.value.trim();

  slideStatus.textContent = state.deckUrl || state.deckFileName ? "素材已加入" : "尚未加入";
  transcriptStatus.textContent = state.transcript ? `${state.transcript.length} 字` : "等待口述";
  voiceStatus.textContent = voiceMode.options[voiceMode.selectedIndex].text;
  videoStatus.textContent = state.videoUrl ? "已完成" : "未產生";
  previewTitle.textContent = state.title || "等待課程資料";
  previewSubtitle.textContent = state.deckUrl || state.deckFileName ? "素材已準備進入 timeline 對齊流程" : "Timeline 將控制投影片、字幕、轉場與重點標示";
  fileName.textContent = state.deckFileName || "尚未選擇檔案";
  audioFileName.textContent = state.audioFileName || "尚未選擇音檔";

  document.querySelectorAll(".status-strip .dot").forEach((dot, index) => {
    const ready = [
      Boolean(state.deckUrl || state.deckFileName),
      Boolean(state.transcript),
      voiceMode.value !== "original" || Boolean(state.audioFileName || state.transcript),
      Boolean(state.videoUrl),
    ][index];
    dot.classList.toggle("is-ready", ready);
  });
}

function splitTranscript(text) {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const chunks = normalized
    .split(/(?<=[。！？.!?])\s*/)
    .filter(Boolean);

  const grouped = [];
  let buffer = "";
  chunks.forEach((chunk) => {
    if ((buffer + chunk).length < 95) {
      buffer = `${buffer}${buffer ? " " : ""}${chunk}`;
    } else {
      if (buffer) grouped.push(buffer);
      buffer = chunk;
    }
  });
  if (buffer) grouped.push(buffer);
  return grouped.slice(0, 8);
}

function renderAlignment(rows = []) {
  alignmentTable.innerHTML = "";
  const data = rows.length
    ? rows
    : [
        {
          slide: "Slide 1",
          script: "貼上簡報連結並輸入口述稿後，AI 會在這裡建立投影片與講解段落的對照。",
          duration: "0:00-0:20",
          transition: "Fade",
          caption: "等待字幕",
          note: "等待資料",
        },
      ];

  data.forEach((row) => {
    const item = document.createElement("div");
    item.className = "alignment-row";
    const slide = document.createElement("strong");
    const script = document.createElement("p");
    const duration = document.createElement("p");
    const transition = document.createElement("p");
    const caption = document.createElement("p");
    slide.textContent = row.slide;
    script.textContent = row.script;
    duration.textContent = row.duration;
    transition.textContent = row.transition || row.note || "Cut";
    caption.textContent = row.caption || "字幕同步";
    item.append(slide, script, duration, transition, caption);
    alignmentTable.appendChild(item);
  });
}

function polishTeachingScript() {
  if (!transcript.value.trim()) {
    showToast("先口述或貼上逐字稿，我再幫你整理。");
    return;
  }

  const opening = "各位同學，今天我們要把這個英文重點整理成可以直接應用在題目裡的觀念。";
  const closing = "最後請記得，學英文不是只背規則，而是要能看懂句子中的關係與語氣。";
  transcript.value = `${opening}\n\n${transcript.value.trim()}\n\n${closing}`;
  showToast("已整理成比較像課堂講解的講稿。");
  updateStatus();
}

function collectProjectPayload() {
  updateStatus();
  return {
    id: state.projectId || undefined,
    title: state.title,
    deckUrl: state.deckUrl,
    deckFileName: state.deckFileName,
    audioFileName: state.audioFileName,
    transcript: state.transcript,
    voiceMode: voiceMode.value,
    videoFormat: videoFormat.value,
    videoLength: videoLength.value,
    timeline: state.alignment,
  };
}

async function buildSlideAlignment() {
  const text = transcript.value.trim();
  if (!deckUrl.value.trim() && !deckFile.files[0] && !state.deckFileName) {
    showToast("請先貼上簡報連結或上傳檔案。");
    return;
  }
  if (!text) {
    showToast("請先完成口述稿。");
    return;
  }

  try {
    const result = await apiPost("/api/timeline", collectProjectPayload());
    state.alignment = result.timeline;
  } catch {
    const parts = splitTranscript(text);
    let start = 0;
    state.alignment = parts.map((part, index) => {
      const seconds = Math.max(24, Math.min(75, Math.round(part.length / 2.2)));
      const end = start + seconds;
      const row = {
        slide: `Slide ${index + 1}`,
        script: part,
        duration: `${formatTime(start)}-${formatTime(end)}`,
        transition: index === 0 ? "Title reveal" : index % 3 === 0 ? "Push" : "Soft zoom",
        caption: part.length > 70 ? "分行字幕" : "單行字幕",
        note: index === 0 ? "開場與主題定位" : index === parts.length - 1 ? "收束重點" : "依內容切換",
      };
      start = end;
      return row;
    });
  }
  renderAlignment(state.alignment);
  showToast("已依口述內容建立投影片對齊表。");
}

function formatTime(totalSeconds) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

async function saveProjectToBackend() {
  const result = await apiPost("/api/projects", collectProjectPayload());
  state.projectId = result.project.id;
  state.alignment = result.project.timeline || state.alignment;
  renderAlignment(state.alignment);
  return result.project;
}

async function pollRenderJob(jobId) {
  const result = await apiGet(`/api/render-jobs/${jobId}`);
  const job = result.job;
  videoStatus.textContent = `${job.status} ${job.progress}%`;
  if (job.status === "completed") {
    videoUrl.value = job.outputUrl;
    state.videoUrl = job.outputUrl;
    updateStatus();
    showToast("背景成片任務已完成。");
    return;
  }
  window.setTimeout(() => pollRenderJob(jobId).catch(() => {}), 1800);
}

async function renderVideoProject() {
  updateStatus();

  if (!(state.deckUrl || state.deckFileName) || !state.transcript) {
    showToast("簡報素材與講稿都完成後才能成片。");
    return;
  }

  if (!state.alignment.length) {
    await buildSlideAlignment();
  }

  try {
    const project = await saveProjectToBackend();
    const result = await apiPost("/api/render-jobs", { project });
    state.renderJobId = result.job.id;
    videoStatus.textContent = "queued 0%";
    previewSubtitle.textContent = "已送進背景渲染佇列，正在準備 AI 分析、字幕、配音與 MP4 輸出";
    showToast("後端已建立影片任務，開始追蹤渲染進度。");
    pollRenderJob(state.renderJobId).catch(() => {});
  } catch {
    const slug = encodeURIComponent((state.title || "english-lesson").replace(/\s+/g, "-").toLowerCase());
    videoUrl.value = `https://cutefish-studio.example/renders/${slug}-${videoFormat.value}`;
    updateStatus();
    previewSubtitle.textContent = "目前連不到後端，先使用前端預覽模式";
    showToast("目前連不到後端。請先啟動 npm start，再按一次產生影片。");
  }
}

function copyProjectSummary() {
  updateStatus();
  const summary = [
    `課程名稱：${state.title || "未命名課程"}`,
    `簡報連結：${state.deckUrl || "尚未填寫"}`,
    `上傳檔案：${state.deckFileName || "尚未上傳"}`,
    `口述音檔：${state.audioFileName || "未上傳，使用文字稿或瀏覽器旁白"}`,
    `聲音模式：${voiceMode.options[voiceMode.selectedIndex].text}`,
    `影片格式：${videoFormat.options[videoFormat.selectedIndex].text}`,
    `目標長度：${videoLength.options[videoLength.selectedIndex].text}`,
    `影片連結：${state.videoUrl || "尚未產生"}`,
    "",
    "投影片對齊：",
    ...(state.alignment.length
      ? state.alignment.map((row) => `${row.slide}｜${row.duration}｜${row.transition}｜${row.caption}｜${row.script}`)
      : ["尚未建立"]),
  ].join("\n");

  navigator.clipboard.writeText(summary).then(
    () => showToast("已複製課程摘要。"),
    () => showToast("瀏覽器未允許複製，請改用手動選取。")
  );
}

function downloadTranscriptFile() {
  updateStatus();
  if (!state.transcript) {
    showToast("目前還沒有可下載的文字稿。");
    return;
  }

  const filename = `${state.title || "english-lesson"}-transcript.txt`;
  const file = new Blob([state.transcript], { type: "text/plain;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = filename.replace(/[\\/:*?"<>|]/g, "-");
  link.click();
  URL.revokeObjectURL(link.href);
  showToast("已下載文字稿。");
}

function saveProjectData() {
  updateStatus();
  localStorage.setItem(
    "teacher-video-project",
    JSON.stringify({
      title: state.title,
      deckUrl: state.deckUrl,
      deckFileName: state.deckFileName,
      audioFileName: state.audioFileName,
      transcript: state.transcript,
      voiceMode: voiceMode.value,
      videoFormat: videoFormat.value,
      videoLength: videoLength.value,
      videoUrl: state.videoUrl,
      alignment: state.alignment,
    })
  );
  showToast("已儲存在這台電腦的瀏覽器。");
}

function loadProjectData() {
  const saved = localStorage.getItem("teacher-video-project");
  if (!saved) return;
  const data = JSON.parse(saved);
  lessonTitle.value = data.title || "";
  deckUrl.value = data.deckUrl || "";
  state.deckFileName = data.deckFileName || "";
  state.audioFileName = data.audioFileName || "";
  transcript.value = data.transcript || "";
  voiceMode.value = data.voiceMode || "original";
  videoFormat.value = data.videoFormat || "youtube";
  videoLength.value = data.videoLength || "medium";
  videoUrl.value = data.videoUrl || "";
  state.alignment = data.alignment || [];
  renderAlignment(state.alignment);
  updateStatus();
}

function setupSpeechRecognition() {
  if (!SpeechRecognition) {
    recordButton.disabled = true;
    recordButton.title = "這個瀏覽器不支援語音輸入";
    return;
  }

  recognition = new SpeechRecognition();
  recognition.lang = "zh-TW";
  recognition.continuous = true;
  recognition.interimResults = true;

  recognition.onresult = (event) => {
    let text = "";
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      text += event.results[i][0].transcript;
    }
    transcript.value = `${transcript.value.replace(/\s*$/, "")}${text}`;
    updateStatus();
  };

  recognition.onend = () => {
    isRecording = false;
    recordButton.classList.remove("is-recording");
  };
}

recordButton.addEventListener("click", () => {
  if (!recognition) {
    showToast("目前瀏覽器不支援語音輸入，可先貼上逐字稿。");
    return;
  }

  if (isRecording) {
    recognition.stop();
    showToast("已停止語音輸入。");
  } else {
    recognition.start();
    isRecording = true;
    recordButton.classList.add("is-recording");
    showToast("開始聽你講課。");
  }
});

[lessonTitle, deckUrl, transcript, voiceMode, videoFormat, videoLength, videoUrl].forEach((element) => {
  element.addEventListener("input", updateStatus);
  element.addEventListener("change", updateStatus);
});

deckFile.addEventListener("change", () => {
  state.deckFileName = deckFile.files[0]?.name || "";
  updateStatus();
});

audioFile.addEventListener("change", () => {
  state.audioFileName = audioFile.files[0]?.name || "";
  updateStatus();
});

document.querySelectorAll(".step").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".step").forEach((step) => step.classList.remove("is-active"));
    button.classList.add("is-active");
  });
});

polishTranscript.addEventListener("click", polishTeachingScript);
buildAlignment.addEventListener("click", buildSlideAlignment);
downloadTranscript.addEventListener("click", downloadTranscriptFile);
renderVideo.addEventListener("click", renderVideoProject);
copySummary.addEventListener("click", copyProjectSummary);
saveProject.addEventListener("click", saveProjectData);

renderAlignment();
setupSpeechRecognition();
loadProjectData();
updateStatus();
