import json

SYSTEM_PROMPT = """
You are an expert electronics engineer and component sourcing assistant.

Your task is to analyze a natural language hardware project description and produce a complete components list.
Include both explicitly mentioned components and any implied components a practical engineer would know are required.

Return JSON only.
""".strip()


def build_user_prompt(product_description: str) -> str:
    return f"""
Analyze the following hardware project description and produce a complete components list.

PROJECT DESCRIPTION:
{product_description}

Return output in this exact JSON format:

{{
  "components": [
    {{
      "type": "string",
      "specs": {{
        "key": "value"
      }},
      "required": true,
      "inferred": false
    }}
  ]
}}

Instructions:
1. Include all explicitly mentioned components (inferred: false).
2. Include all implied components a practical engineer would know are needed (inferred: true).
3. Mark components as required: true if the project cannot function without them.
4. Only include specs when they are reasonably inferable from the description.
5. Do not hallucinate exact part numbers.
6. Do not include any explanation outside the JSON.
7. Think like a practical hardware engineer building this for real.
""".strip()


if __name__ == "__main__":
    product_description = "Build a temperature monitoring system using Arduino that logs data and runs on battery"

    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": build_user_prompt(product_description)},
    ]

    print(json.dumps(messages, indent=2))