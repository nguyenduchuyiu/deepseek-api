#!/usr/bin/env python3
import json
import sys
import urllib.request
from pathlib import Path


API_URL = "http://127.0.0.1:8787/chat"
OUTPUT_PATH = Path("automation-output/deepseek-batch-results.json")
PROMPTS = [
    "Reply with exactly: ONE",
    "Reply with exactly: TWO",
    "Reply with exactly: THREE",
    "Reply with exactly: FOUR",
    "Reply with exactly: FIVE",
]


def send_prompt(prompt: str) -> dict:
    payload = {
        "mode": "Expert",
        "pauseForLoginMs": 30000,
        "turnDelayMs": 15000,
        "timeoutMs": 240000,
        "prompts": [prompt],
    }

    request = urllib.request.Request(
        API_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    with urllib.request.urlopen(request, timeout=600) as response:
        body = response.read().decode("utf-8")
        return json.loads(body)


def extract_output(result: dict) -> str | None:
    turns = ((result or {}).get("result") or {}).get("turns") or []
    if not turns:
      return None
    return turns[-1].get("response")


def main() -> int:
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)

    pairs = []
    for index, prompt in enumerate(PROMPTS, start=1):
        print(f"[{index}/{len(PROMPTS)}] Sending prompt: {prompt}", flush=True)
        result = send_prompt(prompt)
        output = extract_output(result)
        pairs.append(
            {
                "prompt": prompt,
                "output": output,
                "raw_result": result,
            }
        )
        print(f"[{index}/{len(PROMPTS)}] Output: {output}", flush=True)

    OUTPUT_PATH.write_text(
        json.dumps(
            {
                "api_url": API_URL,
                "results": [{"prompt": item["prompt"], "output": item["output"]} for item in pairs],
            },
            indent=2,
            ensure_ascii=False,
        )
        + "\n",
        encoding="utf-8",
    )

    print(f"Wrote results to {OUTPUT_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
