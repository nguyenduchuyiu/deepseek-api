import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

export const DEFAULT_USER_DATA_DIR = path.join(os.homedir(), ".config", "thorium");
export const DEFAULT_EXECUTABLE = "/usr/bin/thorium-browser";
export const DEFAULT_URL = "https://chat.deepseek.com/";

export function buildSessionOptions(overrides = {}) {
  const options = {
    chat: "",
    mode: "Expert",
    executablePath: DEFAULT_EXECUTABLE,
    userDataDir: DEFAULT_USER_DATA_DIR,
    profileDirectory: "Default",
    cloneUserDataDir: true,
    keepTempProfile: false,
    debugDir: "",
    timeoutMs: 120000,
    pauseForLoginMs: 30000,
    turnDelayMs: 12000
  };

  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) {
      options[key] = value;
    }
  }

  return options;
}

function assertPaths(options) {
  if (!fs.existsSync(options.executablePath)) {
    throw new Error(`Browser executable not found: ${options.executablePath}`);
  }
  if (!fs.existsSync(options.userDataDir)) {
    throw new Error(`User data dir not found: ${options.userDataDir}`);
  }
}

function cloneUserDataDir(sourceDir) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-playwright-"));
  fs.cpSync(sourceDir, tempRoot, {
    recursive: true,
    filter: (source) => {
      const base = path.basename(source);
      const ignoreList = [
        "SingletonCookie",
        "SingletonLock",
        "SingletonSocket",
        "LOCK",
        "lockfile",
        "Cache",
        "Code Cache",
        "GPUCache",
        "Service Worker"
      ];
      return !ignoreList.includes(base);
    }
  });
  return tempRoot;
}

async function clickByText(page, targetText) {
  const exactLocator = page.getByText(targetText, { exact: true }).first();
  if (await exactLocator.count()) {
    await exactLocator.click({ timeout: 5000 });
    return true;
  }

  const partialLocator = page.getByText(targetText, { exact: false }).first();
  if (await partialLocator.count()) {
    await partialLocator.click({ timeout: 5000 });
    return true;
  }

  return page.evaluate((target) => {
    const normalized = target.trim().toLowerCase();
    const elements = Array.from(
      document.querySelectorAll("button, [role='button'], div, span, li, a")
    );
    const candidate = elements.find((element) => {
      const text = element.textContent?.replace(/\s+/g, " ").trim().toLowerCase();
      return text && (text === normalized || text.includes(normalized));
    });
    if (!candidate) {
      return false;
    }
    candidate.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    return true;
  }, targetText);
}

async function maybeSelectChat(page, chatTitle, timeoutMs) {
  if (!chatTitle) {
    return false;
  }

  const clicked = await clickByText(page, chatTitle);
  if (clicked) {
    await page.waitForLoadState("networkidle", { timeout: Math.min(timeoutMs, 15000) }).catch(() => {});
    await page.waitForTimeout(1500);
  }
  return clicked;
}

async function maybeSelectMode(page, mode) {
  if (!mode) {
    return false;
  }
  const clicked = await clickByText(page, mode);
  if (clicked) {
    await page.waitForTimeout(1000);
  }
  return clicked;
}

async function isComposerReady(page) {
  return page.evaluate(() => {
    const hasStopButton = !!document.querySelector(
      "button[aria-label*='Stop'], button[aria-label*='stop'], [aria-label*='Stop Generating']"
    );
    const hasBusyState = !!document.querySelector(
      "[aria-busy='true'], [data-loading='true'], .ds-loading, .loading"
    );
    const input = document.querySelector("textarea, div[contenteditable='true']");
    return !hasStopButton && !hasBusyState && !!input;
  });
}

async function waitForPromptVisible(page, prompt, timeoutMs = 15000) {
  const normalizedPrompt = normalizeMessageText(prompt);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const messages = await extractMessages(page);
    const seen = messages.some(
      (message) => message.role === "user" && normalizeMessageText(message.text) === normalizedPrompt
    );
    if (seen) {
      return true;
    }
    await page.waitForTimeout(300);
  }
  return false;
}

async function sendPrompt(page, prompt) {
  const ready = await page
    .waitForFunction(() => {
      const hasStopButton = !!document.querySelector(
        "button[aria-label*='Stop'], button[aria-label*='stop'], [aria-label*='Stop Generating']"
      );
      const hasBusyState = !!document.querySelector(
        "[aria-busy='true'], [data-loading='true'], .ds-loading, .loading"
      );
      const input = document.querySelector("textarea, div[contenteditable='true']");
      return !hasStopButton && !hasBusyState && !!input;
    }, { timeout: 60000 })
    .then(() => true)
    .catch(() => false);
  if (!ready) {
    return false;
  }

  const input = page.locator("textarea, div[contenteditable='true']").first();
  await input.waitFor({ timeout: 15000 });
  await input.click({ timeout: 5000 });

  const tagName = await input.evaluate((node) => node.tagName.toLowerCase());
  if (tagName === "textarea") {
    await input.fill(prompt);
  } else {
    await input.evaluate((node, value) => {
      node.textContent = value;
      node.dispatchEvent(new InputEvent("input", { bubbles: true, data: value, inputType: "insertText" }));
    }, prompt);
  }

  await page.waitForTimeout(500);

  const sendSelectors = [
    "button[type='submit']",
    "button[aria-label*='Send']",
    "button[aria-label*='send']"
  ];

  for (const selector of sendSelectors) {
    const button = page.locator(selector).first();
    if (await button.count()) {
      await button.click({ timeout: 5000 });
      if (await waitForPromptVisible(page, prompt, 10000)) {
        return true;
      }
      break;
    }
  }

  await input.press("Enter").catch(() => {});
  if (await waitForPromptVisible(page, prompt, 10000)) {
    return true;
  }

  if (!(await isComposerReady(page))) {
    return false;
  }

  for (const selector of sendSelectors) {
    const button = page.locator(selector).first();
    if (await button.count()) {
      await button.click({ timeout: 5000 }).catch(() => {});
      if (await waitForPromptVisible(page, prompt, 10000)) {
        return true;
      }
    }
  }

  return false;
}

async function extractMessages(page) {
  return page.evaluate(() => {
    const normalize = (value) => value?.replace(/\s+/g, " ").trim() || "";
    const seen = new Set();
    const messages = [];

    const listItems = document.querySelectorAll(
      ".ds-virtual-list-visible-items > [data-virtual-list-item-key]"
    );

    for (const item of listItems) {
      const assistantNode = item.querySelector(".ds-message .ds-markdown");
      const userNode = item.querySelector(".ds-message .fbb737a4, .ds-message textarea, .ds-message");
      const node = assistantNode || userNode;
      const text = normalize(node?.textContent);
      if (!text || seen.has(text)) {
        continue;
      }
      seen.add(text);
      messages.push({
        selector: assistantNode ? ".ds-message .ds-markdown" : ".ds-message",
        role: assistantNode ? "assistant" : "user",
        text
      });
    }

    return messages;
  });
}

function normalizeMessageText(value) {
  return value?.replace(/\s+/g, " ").trim() || "";
}

function getMessageSignature(message) {
  return `${message.role}:${normalizeMessageText(message.text)}`;
}

function getNewAssistantMessage(messages, previousSignatures) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const candidate = messages[i];
    if (candidate.role !== "assistant") {
      continue;
    }

    const text = normalizeMessageText(candidate.text);
    if (!text) {
      continue;
    }

    const signature = getMessageSignature(candidate);
    if (!previousSignatures.has(signature)) {
      return text;
    }
  }

  return null;
}

async function writeDebugArtifacts(page, debugDir, label) {
  if (!debugDir) {
    return;
  }
  fs.mkdirSync(debugDir, { recursive: true });
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]+/g, "-");
  fs.writeFileSync(path.join(debugDir, `${safeLabel}.html`), await page.content());
  fs.writeFileSync(
    path.join(debugDir, `${safeLabel}.txt`),
    await page.evaluate(() => document.body.innerText || "")
  );
}

async function waitForTurnCompletion(page, prompt, previousMessages, timeoutMs, turnDelayMs) {
  const deadline = Date.now() + timeoutMs;
  const previousSignatures = new Set(previousMessages.map(getMessageSignature));
  const normalizedPrompt = normalizeMessageText(prompt);
  const pollIntervalMs = 500;
  const stableWindowMs = Math.max(8000, Math.min(turnDelayMs, 15000));
  const retryCount = 3;
  const retryDelayMs = Math.max(1000, Math.min(turnDelayMs, 3000));
  let lastCandidate = null;
  let lastCandidateChangedAt = 0;

  const inspect = async () => {
    const messages = await extractMessages(page);
    const promptSeen = messages.some((message) => {
      return message.role === "user" && normalizeMessageText(message.text) === normalizedPrompt;
    });
    const response = getNewAssistantMessage(messages, previousSignatures);
    return { messages, promptSeen, response };
  };

  const isGenerating = async () => {
    return page.evaluate(() => {
      const hasStopButton = !!document.querySelector(
        "button[aria-label*='Stop'], button[aria-label*='stop'], [aria-label*='Stop Generating']"
      );
      const hasBusyState = !!document.querySelector(
        "[aria-busy='true'], [data-loading='true'], .ds-loading, .loading"
      );
      const hasDisabledSubmit = !!document.querySelector(
        "button[type='submit'][disabled], button[type='submit'][aria-disabled='true']"
      );
      const hasVisibleSubmit = !!document.querySelector("button[type='submit']");
      return hasStopButton || hasBusyState || (hasVisibleSubmit && hasDisabledSubmit);
    });
  };

  let started = false;
  while (Date.now() < deadline && !started) {
    const snapshot = await inspect();
    const generating = await isGenerating();
    if (generating || snapshot.response) {
      started = true;
      break;
    }
    await page.waitForTimeout(500);
  }

  while (Date.now() < deadline) {
    const generating = await isGenerating();
    const snapshot = await inspect();
    if (snapshot.response) {
      if (snapshot.response === lastCandidate) {
        const stableDurationMs = Date.now() - lastCandidateChangedAt;
        const composerReady = await isComposerReady(page);
        if (!generating && composerReady && stableDurationMs >= stableWindowMs) {
          return {
            completed: true,
            promptSeen: snapshot.promptSeen,
            response: snapshot.response,
            messages: snapshot.messages,
            status: "completed"
          };
        }
      } else {
        lastCandidate = snapshot.response;
        lastCandidateChangedAt = Date.now();
      }
    } else {
      lastCandidate = null;
      lastCandidateChangedAt = 0;
    }
    await page.waitForTimeout(pollIntervalMs);
  }

  for (let attempt = 1; attempt <= retryCount; attempt += 1) {
    await page.waitForTimeout(retryDelayMs);
    const snapshot = await inspect();
    if (snapshot.promptSeen && snapshot.response) {
      return {
        completed: true,
        promptSeen: true,
        response: snapshot.response,
        messages: snapshot.messages,
        status: attempt === 1 ? "completed_after_timeout" : "completed_after_retry"
      };
    }
  }

  const finalSnapshot = await inspect();
  return {
    completed: false,
    promptSeen: finalSnapshot.promptSeen,
    response: finalSnapshot.response,
    messages: finalSnapshot.messages,
    status: finalSnapshot.promptSeen ? "assistant_response_not_detected" : "prompt_not_detected"
  };
}

export class DeepSeekSession {
  constructor(options = {}) {
    this.options = buildSessionOptions(options);
    this.context = null;
    this.page = null;
    this.launchUserDataDir = null;
    this.startedAt = null;
    this.initialized = false;
    this.chatTitle = this.options.chat || null;
    this.mode = this.options.mode || null;
  }

  async init() {
    if (this.initialized) {
      return;
    }

    assertPaths(this.options);
    this.launchUserDataDir = this.options.cloneUserDataDir
      ? cloneUserDataDir(this.options.userDataDir)
      : this.options.userDataDir;

    this.context = await chromium.launchPersistentContext(this.launchUserDataDir, {
      executablePath: this.options.executablePath,
      headless: false,
      viewport: null,
      args: [
        `--profile-directory=${this.options.profileDirectory}`,
        "--disable-blink-features=AutomationControlled"
      ]
    });

    this.page = this.context.pages()[0] ?? (await this.context.newPage());
    await this.page.goto(DEFAULT_URL, {
      waitUntil: "domcontentloaded",
      timeout: this.options.timeoutMs
    });
    await this.page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
    await this.page.waitForTimeout(this.options.pauseForLoginMs);

    if (this.chatTitle) {
      await maybeSelectChat(this.page, this.chatTitle, this.options.timeoutMs);
    }
    if (this.mode) {
      await maybeSelectMode(this.page, this.mode);
    }

    this.startedAt = new Date().toISOString();
    this.initialized = true;
  }

  async ensureRoute({ chat, mode } = {}) {
    if (chat && chat !== this.chatTitle) {
      await maybeSelectChat(this.page, chat, this.options.timeoutMs);
      this.chatTitle = chat;
    }
    if (mode && mode !== this.mode) {
      await maybeSelectMode(this.page, mode);
      this.mode = mode;
    }
  }

  async chat(prompts, overrides = {}) {
    await this.init();
    await this.ensureRoute(overrides);

    const turns = [];
    for (const [index, prompt] of prompts.entries()) {
      const messagesBeforePrompt = await extractMessages(this.page);
      const promptSent = await sendPrompt(this.page, prompt);
      if (!promptSent) {
        await writeDebugArtifacts(this.page, overrides.debugDir ?? this.options.debugDir, `turn-${index + 1}-send-failed`);
        turns.push({ prompt, promptSent: false, response: null });
        continue;
      }

      const turnDelayMs = overrides.turnDelayMs ?? this.options.turnDelayMs;
      const timeoutMs = overrides.timeoutMs ?? this.options.timeoutMs;
      await this.page.waitForTimeout(turnDelayMs);
      const turnResult = await waitForTurnCompletion(
        this.page,
        prompt,
        messagesBeforePrompt,
        timeoutMs,
        turnDelayMs
      );
      await writeDebugArtifacts(this.page, overrides.debugDir ?? this.options.debugDir, `turn-${index + 1}`);
      turns.push({
        prompt,
        promptSent: true,
        response: turnResult.response,
        promptSeenAfterSend: turnResult.promptSeen,
        waitStatus: turnResult.status,
        messageCountAfterTurn: turnResult.messages.length
      });
    }

    const messages = await extractMessages(this.page);
    return {
      url: this.page.url(),
      title: await this.page.title(),
      selectedChat: this.chatTitle,
      selectedMode: this.mode,
      prompts,
      turns,
      messageCount: messages.length,
      messages,
      session: {
        startedAt: this.startedAt,
        initialized: this.initialized
      }
    };
  }

  async snapshot() {
    if (!this.initialized) {
      return {
        initialized: false
      };
    }
    const messages = await extractMessages(this.page);
    return {
      initialized: true,
      startedAt: this.startedAt,
      url: this.page.url(),
      title: await this.page.title(),
      selectedChat: this.chatTitle,
      selectedMode: this.mode,
      messageCount: messages.length,
      messages
    };
  }

  async close() {
    if (this.context) {
      await this.context.close();
    }
    if (this.options.cloneUserDataDir && this.launchUserDataDir && !this.options.keepTempProfile) {
      fs.rmSync(this.launchUserDataDir, { recursive: true, force: true });
    }
    this.context = null;
    this.page = null;
    this.launchUserDataDir = null;
    this.initialized = false;
    this.startedAt = null;
  }
}
