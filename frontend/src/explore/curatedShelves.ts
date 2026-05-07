/**
 * Hardcoded category-shelf MPN patterns for /app/explore.
 *
 * Each entry is a SUBSTRING pattern, not an exact MPN — the backend
 * `/api/search/by-mpns` route does `LOWER(mpn) ILIKE '%pattern%'` after
 * an exact-match attempt, so "WS2812" surfaces "WS2812B-MINI" /
 * "WS2812B-V5", and "NRF52832" surfaces "NRF52832-CIAA-G-R" — the
 * actual catalog spellings, which carry manufacturer suffixes.
 *
 * Why curate at all instead of querying:
 *   - Vector / keyword search can't guarantee diversity. A query for
 *     "microcontroller" surfaces variations of the same ARM Cortex-M
 *     part because they cluster tightly in embedding space.
 *   - The shelves are marketing surface — we want beginner classics
 *     next to a niche pick, across multiple suppliers and price tiers.
 *   - Hand-picked patterns make shelves stable across catalog churn.
 *
 * Edit policy: each pattern surfaces up to 2 substring matches, so
 * 8–12 patterns yield 8–24 shelf cards. Skew toward variety (different
 * package, different supplier, different price tier) over completeness.
 */

export interface CuratedShelf {
  id: string
  title: string
  /** What the "See all →" button uses as the search query. */
  searchTerm: string
  mpns: string[]
}

export const CURATED_SHELVES: CuratedShelf[] = [
  {
    id: 'microcontrollers',
    title: 'Microcontrollers & Dev Boards',
    searchTerm: 'microcontroller dev board',
    mpns: [
      'ABX00063',     // Arduino GIGA R1 WiFi
      'WROOM',        // ESP32 family modules — ESP32-S3-WROOM-1, ESP32-C6-WROOM-1
      'NRF52832',     // Nordic BLE SoC variants
      'ATMEGA328',    // Classic Arduino chip
      'STM32F103',    // "Blue Pill" family
      'RP2040',       // Raspberry Pi Pico chip family
      'ATTINY',       // Tiny AVR family
      'MIMXRT1062',   // i.MXRT high-end Cortex-M7
    ],
  },
  {
    id: 'sensors',
    title: 'Sensors & Measurement',
    searchTerm: 'sensor',
    mpns: [
      'BME280',       // Temp + humidity + pressure
      'DHT22',        // Temp + humidity (digital classic)
      'MPU6050',      // 6-axis IMU
      'BNO055',       // 9-axis fusion IMU
      'VL53L0X',      // Time-of-flight distance
      'BH1750',       // Lux / ambient light
      'SCD4',         // CO2 NDIR sensor (SCD40/SCD41)
      'MAX30',        // Heart-rate / pulse-ox (MAX30100/MAX30102)
      'ADXL345',      // Accelerometer
      'HX711',        // Load-cell ADC
    ],
  },
  {
    id: 'power',
    title: 'Power & Regulation',
    searchTerm: 'voltage regulator power',
    mpns: [
      '7805',         // 5V linear regulator (MC7805* family)
      'AMS1117',      // 3.3V LDO
      'LM2596',       // Adjustable buck
      'TPS61',        // Boost converters (TPS6102x family)
      'MCP1700',      // Ultra-low-Iq LDO
      'TP4056',       // LiPo charger
      'INA219',       // Current/voltage monitor
      'MIC5219',      // 500mA LDO
      'TPS5430',      // Step-down DC-DC
      'LM317',        // Adjustable linear regulator
    ],
  },
  {
    id: 'passives',
    title: 'Passive Components',
    searchTerm: 'resistor capacitor passive',
    mpns: [
      'RC0805',       // 0805 SMD resistors (RC0805FR-... series)
      'RC0603',       // 0603 SMD resistors
      'CRCW0805',     // Vishay 0805 precision resistors
      'GRM188',       // Murata 0603 ceramic caps
      'CL21',         // Samsung 0805 ceramic caps
      'CL10',         // Samsung 0603 ceramic caps
      'EEU-FM',       // Panasonic FM-series electrolytics
      'MFR-25',       // Yageo 1/4W through-hole 1%
      'WSL',          // Vishay current-sense resistors
    ],
  },
  {
    id: 'wireless',
    title: 'Wireless & Connectivity',
    searchTerm: 'wifi bluetooth wireless module',
    mpns: [
      'ESP32-S3',     // Newest ESP32 with AI accel
      'ESP32-C6',     // ESP32 with WiFi 6 + Thread
      'ESP-WROOM',    // ESP32/8266 modules
      'NRF52840',     // BLE 5 + Thread + Zigbee
      'NRF24L01',     // 2.4GHz transceiver
      'RFM95',        // LoRa 868/915MHz
      'SX1262',       // Newer LoRa transceiver
      'SIM800',       // 2G GSM module
      'CC2640',       // TI BLE SoC
    ],
  },
  {
    id: 'motors',
    title: 'Motors & Robotics',
    searchTerm: 'motor driver actuator',
    mpns: [
      'L298N',        // Classic H-bridge
      'TB6612',       // Dual H-bridge (3.3V-friendly)
      'DRV8825',      // Stepper driver — 3D printers
      'A4988',        // Older stepper driver
      'BTS7960',      // High-current H-bridge
      'L9110',        // Cheap H-bridge
      'DRV8833',      // Low-voltage motor driver
      'TMC2208',      // Silent stepper driver
      'MAX14870',     // 36V H-bridge
    ],
  },
  {
    id: 'displays',
    title: 'Displays & Lighting',
    searchTerm: 'display LED screen',
    mpns: [
      'WS2812',       // Addressable RGB LED — strips/matrices
      'APA102',       // Higher-PWM addressable RGB
      'WS2811',       // 12V-strip RGB controller
      'SK6812',       // RGBW addressable LEDs
      'TM1637',       // 7-segment driver
      'MAX7219',      // 8x8 matrix / 8-digit 7-seg
      'HD44780',      // 16x2 LCD controller
      'ILI9341',      // 2.4" SPI TFT
      'SSD1331',      // SPI color OLED
    ],
  },
]
