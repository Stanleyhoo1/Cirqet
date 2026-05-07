import urllib.request
import json
import threading

search_terms = [
    "resistor", "capacitor", "inductor", "diode", "crystal oscillator", "fuse",
    "microcontroller", "ESP32", "STM32", "RP2040", "Arduino", "FPGA",
    "LDO voltage regulator", "buck converter", "boost converter", "MOSFET", "battery charger IC", "USB PD controller",
    "temperature sensor", "accelerometer gyroscope IMU", "pressure sensor", "light sensor", "current sensor", "distance sensor",
    "motor driver", "servo motor", "stepper motor driver", "rotary encoder", "relay", "solenoid driver",
    "WiFi module", "Bluetooth module", "LoRa transceiver", "CAN transceiver", "USB controller", "Ethernet PHY",
    "OLED display", "TFT LCD display", "LED", "audio amplifier", "DAC audio", "audio codec"
]

API_URL = "http://localhost:8001/search"
results = {}
lock = threading.Lock()

def fetch_image(term):
    try:
        url = f"{API_URL}?q={urllib.parse.quote(term)}&limit=5"
        req = urllib.request.Request(url)
        with urllib.request.urlopen(req, timeout=15) as response:
            if response.status == 200:
                data = json.loads(response.read().decode())
                for item in data.get("items", []):
                    if item.get("image_url"):
                        with lock:
                            results[term] = item["image_url"]
                        return
    except Exception as e:
        print(f"Error for {term}: {e}")
    with lock:
        results[term] = None

threads = []
for term in search_terms:
    t = threading.Thread(target=fetch_image, args=(term,))
    t.start()
    threads.append(t)

for t in threads:
    t.join()

with open("/home/yubow/Cirqet/frontend/src/pages/exploreImages.json", "w") as f:
    json.dump(results, f, indent=2)

print("Done fetching images.")
