#!/usr/bin/env python3
import json
import urllib.request


API_URL = "http://127.0.0.1:8787/chat"


def main():
    payload = {
        "mode": "Expert",
        "pauseForLoginMs": 30000,
        "turnDelayMs": 15000,
        "timeoutMs": 240000,
        "prompts": [
            "Reply with exactly: ONE",
            "Reply with exactly: TWO",
        ],
    }

    request = urllib.request.Request(
        API_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    with urllib.request.urlopen(request, timeout=600) as response:
        body = response.read().decode("utf-8")
        result = json.loads(body)

    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
