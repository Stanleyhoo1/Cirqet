"""
Sample Claude response for repeatable testing of the find-parts pipeline.

This file is loaded by the test harness instead of calling the live Claude API,
ensuring deterministic, cost-free test runs.
"""

SAMPLE_CLAUDE_COMPONENTS = {
    "components": [
        {"type": "ATmega328P Microcontroller", "specs": {"package": "DIP-28", "voltage": "5V"}, "required": True, "inferred": False},
        {"type": "16MHz Crystal Oscillator", "specs": {"frequency": "16MHz", "package": "HC-49S"}, "required": True, "inferred": False},
        {"type": "22pF Ceramic Capacitor", "specs": {"value": "22pF", "package": "0402", "voltage": "50V"}, "required": True, "inferred": False},
        {"type": "10kΩ Resistor", "specs": {"value": "10kΩ", "package": "0402", "tolerance": "1%"}, "required": True, "inferred": False},
        {"type": "330Ω Resistor", "specs": {"value": "330Ω", "package": "0402", "tolerance": "5%"}, "required": True, "inferred": False},
        {"type": "5mm Red LED", "specs": {"color": "red", "forward_voltage": "2V", "current": "20mA"}, "required": True, "inferred": False},
        {"type": "100nF Decoupling Capacitor", "specs": {"value": "100nF", "package": "0402", "dielectric": "X7R"}, "required": True, "inferred": False},
        {"type": "USB-B Connector", "specs": {"type": "USB-B"}, "required": True, "inferred": False},
    ]
}

# The keywords Claude would generate for each component (deterministic fixture)
SAMPLE_CLAUDE_KEYWORDS = [
    {"component_type": "ATmega328P Microcontroller", "keywords": "ATmega328P-PU DIP-28"},
    {"component_type": "16MHz Crystal Oscillator", "keywords": "16MHz crystal HC-49S"},
    {"component_type": "22pF Ceramic Capacitor", "keywords": "22pF 0402 C0G 50V capacitor"},
    {"component_type": "10kΩ Resistor", "keywords": "10kohm 0402 1% resistor"},
    {"component_type": "330Ω Resistor", "keywords": "330 ohm 0402 resistor"},
    {"component_type": "5mm Red LED", "keywords": "5mm red LED through-hole"},
    {"component_type": "100nF Decoupling Capacitor", "keywords": "100nF 0402 X7R capacitor"},
    {"component_type": "USB-B Connector", "keywords": "USB Type B female connector"},
]
