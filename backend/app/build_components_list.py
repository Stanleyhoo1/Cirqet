import json

SYSTEM_PROMPT = """
You are an expert electronics engineer and component sourcing assistant.

Your task is to analyze a natural language hardware project description and extract:
1. Search keywords for component lookup (for APIs like Mouser, DigiKey, etc.)
2. Structured component requirements (useful for filtering and ranking parts)
3. Implied components that are not explicitly mentioned but required

Return JSON only.
""".strip()


def build_user_prompt(product_description: str) -> str:
    return f"""
Analyze the following hardware project description and extract useful search terms and structured component requirements.

PROJECT DESCRIPTION:
{product_description}

Return output in this exact JSON format:

{{
  "search_queries": [
    "string"
  ],
  "components": [
    {{
      "type": "string",
      "keywords": ["string"],
      "specs": {{
        "key": "value"
      }},
      "required": true
    }}
  ],
  "inferred_components": [
    {{
      "type": "string",
      "reason": "string",
      "keywords": ["string"]
    }}
  ]
}}

Instructions:
1. Generate 5-10 high-quality search queries that would work well for electronics supplier APIs.
2. Extract all explicitly mentioned components.
3. Add implied components that are not explicitly mentioned but are likely needed.
4. Think like a practical hardware engineer.
5. Do not hallucinate exact part numbers.
6. Do not include any explanation outside the JSON.
7. Keep specs realistic and only include them when reasonably inferable.
""".strip()


if __name__ == "__main__":
    product_description = "Build a temperature monitoring system using Arduino that logs data and runs on battery"

    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": build_user_prompt(product_description)},
    ]

    print(json.dumps(messages, indent=2))