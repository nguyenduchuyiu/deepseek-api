#!/usr/bin/env python3
import argparse
import json
from pathlib import Path
import urllib.request


DEFAULT_API_URL = "http://127.0.0.1:8787/chat"


def read_text_file(path: Path) -> str:
    return path.read_text(encoding="utf-8").strip()


def post_chat(api_url: str, prompt: str, mode: str, timeout_ms: int, turn_delay_ms: int, pause_for_login_ms: int, debug_dir: str):
    payload = {
        "mode": mode,
        "pauseForLoginMs": pause_for_login_ms,
        "turnDelayMs": turn_delay_ms,
        "timeoutMs": timeout_ms,
        "debugDir": debug_dir,
        "prompts": [prompt],
    }

    request = urllib.request.Request(
        api_url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    with urllib.request.urlopen(request, timeout=max(60, timeout_ms // 1000 + 30)) as response:
        body = response.read().decode("utf-8")
        return json.loads(body)


def extract_assistant_text(result: dict) -> str:
    turns = result.get("result", {}).get("turns", [])
    if not turns:
        return ""
    return (turns[0].get("response") or "").strip()


def main():
    parser = argparse.ArgumentParser(description="Run prompt1.txt then prompt2.txt sequentially against DeepSeek API.")
    parser.add_argument("--api-url", default=DEFAULT_API_URL)
    parser.add_argument("--prompt1", default="prompt1.txt")
    parser.add_argument("--prompt2", default="prompt2.txt")
    parser.add_argument("--mode", default="Expert")
    parser.add_argument("--timeout-ms", type=int, default=240000)
    parser.add_argument("--turn-delay-ms", type=int, default=12000)
    parser.add_argument("--pause-for-login-ms", type=int, default=1000)
    parser.add_argument("--debug-dir", default="debug-html")
    parser.add_argument("--output", default="debug-html/sequential-run.json")
    args = parser.parse_args()

    prompt1_text = read_text_file(Path(args.prompt1))
    prompt2_template = read_text_file(Path(args.prompt2))

    step1 = post_chat(
        args.api_url,
        prompt1_text,
        args.mode,
        args.timeout_ms,
        args.turn_delay_ms,
        args.pause_for_login_ms,
        args.debug_dir,
    )
    prompt1_output = extract_assistant_text(step1)

    prompt2_text = prompt2_template.replace("{{prompt1_output}}", prompt1_output)
    step2 = post_chat(
        args.api_url,
        prompt2_text,
        args.mode,
        args.timeout_ms,
        args.turn_delay_ms,
        args.pause_for_login_ms,
        args.debug_dir,
    )
    prompt2_output = extract_assistant_text(step2)

    combined = {
        "ok": bool(step1.get("ok")) and bool(step2.get("ok")),
        "prompt1_file": str(Path(args.prompt1).resolve()),
        "prompt2_file": str(Path(args.prompt2).resolve()),
        "prompt1": prompt1_text,
        "prompt1_output": prompt1_output,
        "prompt2_rendered": prompt2_text,
        "prompt2_output": prompt2_output,
        "step1_response": step1,
        "step2_response": step2,
    }

    output_path = Path(args.output)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(combined, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(combined, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
