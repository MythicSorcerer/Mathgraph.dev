import json
import sys


def extract_pure_response(file_path):
    try:
        with open(file_path, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()

                # Process lines that start with the SSE data prefix
                if line.startswith("data:"):
                    json_str = line.removeprefix("data:").strip()

                    if json_str == "[DONE]":
                        continue

                    try:
                        data = json.loads(json_str)
                        content = data["choices"][0]["delta"].get("content", "")
                        # Print raw text exactly as it is, without modifications
                        sys.stdout.write(content)
                    except (json.JSONDecodeError, KeyError, IndexError):
                        continue

        sys.stdout.flush()
        print()  # Final newline for the terminal

    except FileNotFoundError:
        print(f"Error: File '{file_path}' not found.", file=sys.stderr)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python extract_pure_stream.py <file_path>")
    else:
        extract_pure_response(sys.argv[1])