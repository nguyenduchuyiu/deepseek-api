import { createServer } from "node:http";
import { DeepSeekSession, buildSessionOptions } from "./deepseek-session.mjs";

const DEFAULT_PORT = 8787;
let session = null;
let sessionKey = "";
let requestQueue = Promise.resolve();

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error("Request body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function writeJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload, null, 2));
}

function getSessionConfig(payload = {}) {
  const options = buildSessionOptions({
    chat: typeof payload.chat === "string" ? payload.chat : "",
    mode: typeof payload.mode === "string" ? payload.mode : "Expert",
    profileDirectory: typeof payload.profileDirectory === "string" ? payload.profileDirectory : "Default",
    userDataDir: typeof payload.userDataDir === "string" ? payload.userDataDir : undefined,
    executablePath: typeof payload.executablePath === "string" ? payload.executablePath : undefined,
    pauseForLoginMs: typeof payload.pauseForLoginMs === "number" ? payload.pauseForLoginMs : undefined,
    turnDelayMs: typeof payload.turnDelayMs === "number" ? payload.turnDelayMs : undefined,
    timeoutMs: typeof payload.timeoutMs === "number" ? payload.timeoutMs : undefined,
    debugDir: typeof payload.debugDir === "string" ? payload.debugDir : "",
    cloneUserDataDir: payload.cloneUserDataDir !== false,
    keepTempProfile: payload.keepTempProfile === true
  });
  return options;
}

function stableStringify(value) {
  return JSON.stringify(value, Object.keys(value).sort());
}

async function ensureSession(payload = {}) {
  const config = getSessionConfig(payload);
  const nextKey = stableStringify({
    chat: config.chat,
    mode: config.mode,
    executablePath: config.executablePath,
    userDataDir: config.userDataDir,
    profileDirectory: config.profileDirectory,
    cloneUserDataDir: config.cloneUserDataDir,
    keepTempProfile: config.keepTempProfile
  });

  if (session && sessionKey === nextKey) {
    return session;
  }

  if (session) {
    await session.close();
  }

  session = new DeepSeekSession(config);
  sessionKey = nextKey;
  await session.init();
  return session;
}

function enqueue(task) {
  const next = requestQueue.then(task, task);
  requestQueue = next.catch(() => {});
  return next;
}

const server = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    const snapshot = session ? await session.snapshot() : { initialized: false };
    writeJson(res, 200, { ok: true, session: snapshot });
    return;
  }

  if (req.method === "POST" && req.url === "/chat") {
    try {
      const payload = await readJsonBody(req);
      const prompts = Array.isArray(payload.prompts) ? payload.prompts.filter(Boolean) : [];
      if (!prompts.length) {
        writeJson(res, 400, { ok: false, error: "prompts must be a non-empty array" });
        return;
      }

      const result = await enqueue(async () => {
        const activeSession = await ensureSession(payload);
        return activeSession.chat(prompts, payload);
      });
      writeJson(res, 200, { ok: true, stateful: true, result });
    } catch (error) {
      writeJson(res, 500, {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      });
    }
    return;
  }

  if (req.method === "POST" && req.url === "/reset") {
    try {
      await enqueue(async () => {
        if (session) {
          await session.close();
        }
        session = null;
        sessionKey = "";
      });
      writeJson(res, 200, { ok: true, reset: true });
    } catch (error) {
      writeJson(res, 500, {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      });
    }
    return;
  }

  writeJson(res, 404, { ok: false, error: "Not found" });
});

server.listen(DEFAULT_PORT, "127.0.0.1", () => {
  console.log(`DeepSeek API listening on http://127.0.0.1:${DEFAULT_PORT}`);
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.log(`Shutting down (${signal})...`);
  try {
    await enqueue(async () => {
      if (session) {
        await session.close();
      }
      session = null;
      sessionKey = "";
    });
  } finally {
    server.close(() => {
      process.exit(0);
    });
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
