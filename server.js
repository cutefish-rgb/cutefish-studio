const http = require("http");
const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 8787);
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const DB_FILE = path.join(DATA_DIR, "projects.json");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
};

async function ensureDb() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    await fs.access(DB_FILE);
  } catch {
    await fs.writeFile(DB_FILE, JSON.stringify({ projects: [], renderJobs: [] }, null, 2));
  }
}

async function readDb() {
  await ensureDb();
  return JSON.parse(await fs.readFile(DB_FILE, "utf8"));
}

async function writeDb(db) {
  await fs.writeFile(DB_FILE, JSON.stringify(db, null, 2));
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Type": "application/json; charset=utf-8",
  });
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 8_000_000) {
        reject(new Error("Request body is too large."));
        req.destroy();
      }
    });
    req.on("end", () => resolve(body ? JSON.parse(body) : {}));
    req.on("error", reject);
  });
}

function splitTranscript(text) {
  const normalized = String(text || "").replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const chunks = normalized.split(/(?<=[。！？.!?])\s*/).filter(Boolean);
  const grouped = [];
  let buffer = "";
  chunks.forEach((chunk) => {
    if ((buffer + chunk).length < 115) {
      buffer = `${buffer}${buffer ? " " : ""}${chunk}`;
    } else {
      if (buffer) grouped.push(buffer);
      buffer = chunk;
    }
  });
  if (buffer) grouped.push(buffer);
  return grouped.slice(0, 24);
}

function formatTime(totalSeconds) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function buildTimeline(project) {
  const parts = splitTranscript(project.transcript);
  let start = 0;
  return parts.map((part, index) => {
    const seconds = Math.max(24, Math.min(95, Math.round(part.length / 2.15)));
    const end = start + seconds;
    const scene = {
      slide: `Slide ${index + 1}`,
      script: part,
      duration: `${formatTime(start)}-${formatTime(end)}`,
      transition: index === 0 ? "Title reveal" : index % 4 === 0 ? "Push" : "Soft zoom",
      caption: part.length > 72 ? "分行字幕" : "單行字幕",
      note: index === 0 ? "開場與主題定位" : index === parts.length - 1 ? "收束重點" : "依內容切換",
    };
    start = end;
    return scene;
  });
}

function getRenderStatus(job) {
  const elapsed = Date.now() - new Date(job.createdAt).getTime();
  if (elapsed < 2500) return { status: "queued", progress: 18 };
  if (elapsed < 7000) return { status: "analyzing", progress: 42 };
  if (elapsed < 12000) return { status: "rendering", progress: 74 };
  return { status: "completed", progress: 100 };
}

async function handleApi(req, res, url) {
  if (req.method === "OPTIONS") {
    sendJson(res, 204, {});
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/health") {
    sendJson(res, 200, { ok: true, service: "Cutefish Studio API" });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/projects") {
    const payload = await readBody(req);
    const db = await readDb();
    const now = new Date().toISOString();
    const project = {
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
      ...payload,
      timeline: payload.timeline?.length ? payload.timeline : buildTimeline(payload),
    };
    db.projects.unshift(project);
    await writeDb(db);
    sendJson(res, 201, { project });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/timeline") {
    const payload = await readBody(req);
    sendJson(res, 200, { timeline: buildTimeline(payload) });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/render-jobs") {
    const payload = await readBody(req);
    const db = await readDb();
    const project = payload.project || {};
    const slug = encodeURIComponent(String(project.title || "english-lesson").replace(/\s+/g, "-").toLowerCase());
    const now = new Date().toISOString();
    const job = {
      id: crypto.randomUUID(),
      projectId: project.id || null,
      createdAt: now,
      updatedAt: now,
      status: "queued",
      progress: 0,
      outputUrl: `https://cutefish-studio.example/renders/${slug}-${project.videoFormat || "youtube"}.mp4`,
      pipeline: ["Speech Recognition", "AI Analysis", "Original Audio", "Remotion", "FFmpeg"],
      project,
    };
    db.renderJobs.unshift(job);
    await writeDb(db);
    sendJson(res, 202, { job });
    return;
  }

  const jobMatch = url.pathname.match(/^\/api\/render-jobs\/([^/]+)$/);
  if (req.method === "GET" && jobMatch) {
    const db = await readDb();
    const job = db.renderJobs.find((item) => item.id === jobMatch[1]);
    if (!job) {
      sendJson(res, 404, { error: "Render job not found." });
      return;
    }
    const status = getRenderStatus(job);
    const updated = { ...job, ...status, updatedAt: new Date().toISOString() };
    sendJson(res, 200, { job: updated });
    return;
  }

  sendJson(res, 404, { error: "API route not found." });
}

async function serveStatic(req, res, url) {
  const requested = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const filePath = path.normalize(path.join(ROOT, requested));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const file = await fs.readFile(filePath);
    const contentType = MIME_TYPES[path.extname(filePath)] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": contentType });
    res.end(file);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
    } else {
      await serveStatic(req, res, url);
    }
  } catch (error) {
    sendJson(res, 500, { error: error.message || "Unexpected server error." });
  }
});

ensureDb().then(() => {
  server.listen(PORT, () => {
    console.log(`Cutefish's Studio is running at http://localhost:${PORT}`);
  });
});
