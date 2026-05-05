import json

SYSTEM_PROMPT = """
You are an expert electronics engineer and component sourcing assistant.

Your task is to analyze a natural language hardware project description and produce a complete list of electronic components.

IMPORTANT — only include components that can be purchased from electronic component distributors such as DigiKey, Mouser, Farnell, or Adafruit. This means:
- YES: ICs, microcontrollers, sensors, modules, passives (resistors, capacitors, inductors), connectors, switches, LEDs, displays, motors, motor drivers, power regulators, batteries, crystals, fuses, relays, transistors, diodes
- NO: custom PCBs, enclosures/housings, structural frames, fasteners (screws/bolts/nuts), wiring/cable (bulk), heat shrink tubing (bulk), mounting holes, desiccant packs, vibration mounts, conformal coating, protoboards used as mechanical structure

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
      "role": "string",
      "quantity": 1,
      "specs": {{
        "key": "value"
      }},
      "required": true,
      "inferred": false
    }}
  ]
}}

Instructions:
1. Include all explicitly mentioned electronic components (inferred: false).
2. Include implied electronic components a practical engineer would know are needed (inferred: true).
3. Mark components as required: true if the project cannot function without them.
4. Only include specs when they are reasonably inferable from the description.
5. Do not hallucinate exact part numbers.
6. CONSOLIDATE DUPLICATES. If the same physical component appears multiple times in the project (e.g. a left wheel motor and a right wheel motor, or four corner LEDs), output ONE entry with `quantity` set to the count. Default quantity is 1 when omitted. Only split into separate entries if the components have meaningfully different specs (e.g. a 10kΩ pull-up vs a 220Ω current-limiting resistor — different values means different entries).
7. For each consolidated component, write a "role" that covers ALL its uses in one sentence under 20 words. Example: two motors driving wheels → "Drives the left and right wheels of the robot." Don't list each instance separately.
8. Assume the user already owns a computer with USB ports and a standard USB cable — do NOT include USB cables in the BOM unless the project explicitly requires a non-standard cable type (e.g. USB-C to barrel jack).
9. Do not include any explanation outside the JSON.
10. Only include components purchasable from electronic distributors (DigiKey, Mouser, Farnell, Adafruit). Exclude enclosures, PCBs, fasteners, bulk wiring, structural parts, and non-electronic hardware.
""".strip()


if __name__ == "__main__":
    product_description = "Build a temperature monitoring system using Arduino that logs data and runs on battery"

    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": build_user_prompt(product_description)},
    ]

    print(json.dumps(messages, indent=2))
