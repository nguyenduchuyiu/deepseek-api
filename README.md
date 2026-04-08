# DeepSeek API Setup

This guide explains how to run the local DeepSeek browser automation API in this repository on a fresh machine.

## What This Project Uses

The DeepSeek API layer in this repo is:

- A local Node.js HTTP server
- Backed by Playwright automation
- Driving a locally installed Thorium browser
- Reusing your logged-in DeepSeek web session

The API server listens on `http://127.0.0.1:8787`.

## Prerequisites

Install these first:

1. `Node.js` and `npm`
2. `Thorium Browser`
3. `Python 3` if you want to use the provided Python test clients
4. A DeepSeek account that can sign in at `https://chat.deepseek.com/`

## Important Assumption

The current scripts expect the Thorium executable at:

```bash
/usr/bin/thorium-browser
```

If your Thorium binary is somewhere else, you must either:

- create a symlink at `/usr/bin/thorium-browser`, or
- update the default executable path in the scripts, or
- pass `executablePath` explicitly in API requests

The scripts also default to this browser profile directory:

```bash
~/.config/thorium
```

## Step 1: Install Project Dependencies

From the repository root:

```bash
npm install
```

This installs the Node dependency declared in [package.json](/home/huy/Project/BetaZero/package.json), mainly `playwright-core`.

## Step 2: Log In to DeepSeek in Thorium

Before starting the API server:

1. Open Thorium manually.
2. Go to `https://chat.deepseek.com/`.
3. Log in.
4. Complete any captcha or verification flow.
5. Confirm you can send a message normally in the browser.

This matters because the automation reuses your local Thorium profile instead of performing a fresh login.

## Step 3: Start the DeepSeek API Server

Run:

```bash
npm run deepseek-api
```

If startup succeeds, you should see:

```text
DeepSeek API listening on http://127.0.0.1:8787
```

## Step 4: Verify the Server Is Running

Check health:

```bash
curl http://127.0.0.1:8787/health
```

Expected result:

- a JSON response
- `"ok": true`

If no browser session has been initialized yet, the session state may still show `initialized: false`. That is normal.

## Step 5: Send a Test Request

Example:

```bash
curl -X POST http://127.0.0.1:8787/chat \
  -H 'Content-Type: application/json' \
  -d '{
    "mode": "Expert",
    "pauseForLoginMs": 30000,
    "turnDelayMs": 15000,
    "timeoutMs": 240000,
    "prompts": ["Reply with exactly: HELLO"]
  }'
```

If the browser session is valid, the response should include a `result.turns` array with an assistant response.

## Optional: Use the Python Test Clients

The repository includes two small Python clients:

- [scripts/deepseek_api_client.py](/home/huy/Project/BetaZero/scripts/deepseek_api_client.py)
- [scripts/deepseek_batch_client.py](/home/huy/Project/BetaZero/scripts/deepseek_batch_client.py)

Run them like this:

```bash
python3 scripts/deepseek_api_client.py
python3 scripts/deepseek_batch_client.py
```

The batch client writes output to:

```bash
automation-output/deepseek-batch-results.json
```

## API Endpoints

### `GET /health`

Returns basic server and session status.

Example:

```bash
curl http://127.0.0.1:8787/health
```

### `POST /chat`

Sends one or more prompts through the browser session.

Minimal request body:

```json
{
  "prompts": ["Hello"]
}
```

Common request fields:

- `prompts`: array of prompt strings
- `mode`: DeepSeek mode, for example `"Expert"`
- `chat`: optional existing chat title to switch into
- `pauseForLoginMs`: wait time after browser launch
- `turnDelayMs`: delay before checking for the assistant reply
- `timeoutMs`: overall timeout for reply detection
- `profileDirectory`: browser profile name, default `"Default"`
- `userDataDir`: override browser user data directory
- `executablePath`: override Thorium executable path
- `debugDir`: optional directory for HTML/text debug artifacts
- `cloneUserDataDir`: whether to clone the browser profile before launch
- `keepTempProfile`: whether to keep the cloned temp profile

### `POST /reset`

Closes the current browser session and clears server-side session state.

Example:

```bash
curl -X POST http://127.0.0.1:8787/reset
```

## Typical Startup Flow

On the first `POST /chat` request, the server will:

1. Initialize a browser session
2. Open DeepSeek in Thorium
3. Wait for the configured login pause
4. Optionally switch chat or mode
5. Send the prompt
6. Poll for a new assistant message

After that, the server reuses the same session unless the session configuration changes or `/reset` is called.

## Troubleshooting

### Browser executable not found

If you get an error like:

```text
Browser executable not found: /usr/bin/thorium-browser
```

Then either:

- install Thorium to that location, or
- pass a different `executablePath` in the request

Example:

```bash
curl -X POST http://127.0.0.1:8787/chat \
  -H 'Content-Type: application/json' \
  -d '{
    "executablePath": "/path/to/your/thorium-browser",
    "prompts": ["Hello"]
  }'
```

### User data directory not found

If the server cannot find `~/.config/thorium`, your Thorium profile is not where the scripts expect it.

Pass `userDataDir` explicitly:

```bash
curl -X POST http://127.0.0.1:8787/chat \
  -H 'Content-Type: application/json' \
  -d '{
    "userDataDir": "/path/to/thorium-profile-root",
    "prompts": ["Hello"]
  }'
```

### DeepSeek opens but replies do not arrive

Check these first:

- you are still logged in
- no captcha or verification dialog is blocking the page
- the selected mode exists
- the page can send messages manually in Thorium

If needed, send a request with `debugDir` to collect debug artifacts:

```bash
curl -X POST http://127.0.0.1:8787/chat \
  -H 'Content-Type: application/json' \
  -d '{
    "debugDir": "automation-output/debug-deepseek",
    "prompts": ["Reply with exactly: TEST"]
  }'
```

### The server hangs on the first request

That usually means one of these:

- the browser is waiting for login or verification
- the profile is locked or invalid
- DeepSeek changed its page structure

Try:

1. Close Thorium completely.
2. Open Thorium manually and confirm DeepSeek works.
3. Run `POST /reset`.
4. Retry the request.

## Files Involved

Main DeepSeek automation files:

- [scripts/deepseek-api.mjs](/home/huy/Project/BetaZero/scripts/deepseek-api.mjs)
- [scripts/deepseek-session.mjs](/home/huy/Project/BetaZero/scripts/deepseek-session.mjs)
- [scripts/deepseek-thorium.mjs](/home/huy/Project/BetaZero/scripts/deepseek-thorium.mjs)
- [scripts/deepseek_api_client.py](/home/huy/Project/BetaZero/scripts/deepseek_api_client.py)
- [scripts/deepseek_batch_client.py](/home/huy/Project/BetaZero/scripts/deepseek_batch_client.py)

## Quick Start

If you want the shortest possible version:

```bash
npm install
npm run deepseek-api
curl http://127.0.0.1:8787/health
curl -X POST http://127.0.0.1:8787/chat \
  -H 'Content-Type: application/json' \
  -d '{"mode":"Expert","prompts":["Reply with exactly: HELLO"]}'
```

Only do that after you have already logged into DeepSeek in Thorium.
