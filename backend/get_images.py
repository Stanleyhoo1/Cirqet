import asyncio
import asyncpg
import json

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
    # Use internal docker networking
    conn = await asyncpg.connect('postgresql://stanleyhoo1:REMOVED@db:5432/cirqet')
    results = {}
    for term in search_terms:
        # We want a component matching the term that has a listing with an image_url
        query = """
            SELECT sl.image_url
            FROM components c
            JOIN supplier_listings sl ON sl.component_id = c.id
            WHERE sl.image_url IS NOT NULL AND sl.image_url != ''
              AND (c.description ILIKE $1 OR c.category ILIKE $1 OR c.mpn ILIKE $1)
            LIMIT 1
        """
        row = await conn.fetchrow(query, f"%{term}%")
        if row:
            results[term] = row['image_url']
        else:
            # Fallback to broader search
            fallback = await conn.fetchrow("""
                SELECT sl.image_url
                FROM components c
                JOIN supplier_listings sl ON sl.component_id = c.id
                WHERE sl.image_url IS NOT NULL AND sl.image_url != ''
                LIMIT 1
            """)
            results[term] = fallback['image_url'] if fallback else None
    
    print(json.dumps(results, indent=2))
    await conn.close()

if __name__ == "__main__":
    asyncio.run(main())
