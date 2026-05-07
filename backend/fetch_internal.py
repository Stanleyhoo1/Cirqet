import asyncio
import json
from app.services.suppliers import adafruit_client

search_terms = [
    "resistor", "capacitor", "inductor", "diode", "crystal oscillator", "fuse",
    "microcontroller", "ESP32", "STM32", "RP2040", "Arduino", "FPGA",
    "LDO voltage regulator", "buck converter", "boost converter", "MOSFET", "battery charger IC", "USB PD controller",
    "temperature sensor", "accelerometer gyroscope IMU", "pressure sensor", "light sensor", "current sensor", "distance sensor",
    "motor driver", "servo motor", "stepper motor driver", "rotary encoder", "relay", "solenoid driver",
    "WiFi module", "Bluetooth module", "LoRa transceiver", "CAN transceiver", "USB controller", "Ethernet PHY",
    "OLED display", "TFT LCD display", "LED", "audio amplifier", "DAC audio", "audio codec"
]

async def main():
    results = {}
    for term in search_terms:
        print(f"Fetching {term}...")
        try:
            # We'll use adafruit or element14 because they usually have good images
            # Let's try adafruit first since it's fast
            res = adafruit_client.search_products(term, limit=1)
            if res and res[0].get("product_image"):
                results[term] = res[0]["product_image"]
                continue
        except Exception as e:
            pass
        results[term] = None

    with open("/tmp/exploreImages.json", "w") as f:
        json.dump(results, f, indent=2)

if __name__ == "__main__":
    asyncio.run(main())
