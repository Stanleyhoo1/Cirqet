import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import DiscoveryLayout from '../layouts/DiscoveryLayout'
import { Badge } from '../components/ui'
import './projects.css'

type Difficulty = 'Beginner' | 'Intermediate' | 'Advanced'
type Skill = 'beginner' | 'hobbyist' | 'engineer'

interface BomItem {
  name: string
  qty: number
  mpn?: string
}

interface ProjectIdea {
  id: string
  title: string
  description: string
  fullDescription: string
  difficulty: Difficulty

  tags: string[]
  bom: BomItem[]
  builderQuery: string
  platform?: string
  voltage?: string
}

const skillForDifficulty: Record<Difficulty, Skill> = {
  Beginner: 'beginner',
  Intermediate: 'hobbyist',
  Advanced: 'engineer',
}

const projects: ProjectIdea[] = [
  {
    id: 'greenhouse',
    title: 'Smart Greenhouse Monitor',
    description: 'Track soil moisture, temperature, and humidity with phone alerts.',
    fullDescription:
      'A battery- or solar-powered indoor/outdoor monitor that samples soil capacitance, ambient temperature, and humidity every few minutes. Wakes from deep sleep, transmits over BLE or Wi-Fi to a phone app, and sends push alerts on threshold breaches. Designed to last a growing season on a single battery.',
    difficulty: 'Intermediate',

    tags: ['BLE', 'Sensors', 'Battery'],
    bom: [
      { name: 'ESP32-C3 / NRF52840 Module', qty: 1 },
      { name: 'BME280 Temp/Humidity Sensor', qty: 1 },
      { name: 'Capacitive Soil Moisture Probe', qty: 1 },
      { name: '18650 Li-ion Battery Holder', qty: 1 },
      { name: 'TP4056 Lipo Charger IC', qty: 1 },
      { name: 'AMS1117-3.3 LDO Regulator', qty: 1 },
      { name: '10k Pull-up Resistors', qty: 4 },
      { name: '10uF Decoupling Capacitors', qty: 3 },
    ],
    builderQuery:
      'Smart greenhouse monitor: an indoor/outdoor sensor node that samples soil moisture (capacitive), ambient temperature, and humidity every few minutes; deep-sleeps between samples; transmits to a phone over BLE; alerts on threshold breaches; designed to last a growing season on a single battery.',
    platform: 'ESP32',
    voltage: 'Battery',
  },
  {
    id: 'bike-tracker',
    title: 'BLE Bike Tracker',
    description: 'Compact Bluetooth tracker with motion detection and battery reporting.',
    fullDescription:
      'A pocket-sized BLE tag that pairs with your phone, reports last-known location, and alerts when motion is detected outside a geofence. Uses an accelerometer to wake the radio only on movement, dramatically extending CR2032 battery life.',
    difficulty: 'Advanced',

    tags: ['BLE', 'Accelerometer', 'CR2032'],
    bom: [
      { name: 'NRF52832 BLE SoC', qty: 1 },
      { name: 'LIS3DH Accelerometer', qty: 1 },
      { name: 'CR2032 Coin Cell Holder', qty: 1 },
      { name: '32MHz Crystal + 12pF Load Caps', qty: 1 },
      { name: '32.768kHz Crystal', qty: 1 },
      { name: 'Chip Antenna (2.4GHz)', qty: 1 },
      { name: 'SMD Push Button', qty: 1 },
      { name: '0.1uF & 1uF Capacitors', qty: 6 },
    ],
    builderQuery:
      'A pocket-sized BLE tracker that pairs with a phone, reports last-known location, and uses an accelerometer-on-interrupt wake to extend CR2032 coin-cell life. Needs a BLE SoC, accelerometer, coin-cell holder, and minimal supporting passives.',
    platform: 'Custom PCB',
    voltage: 'Battery',
  },
  {
    id: 'air-quality',
    title: 'Desk Air Quality Node',
    description: 'Measure VOC, CO2 estimate, and PM with a tiny display + USB-C power.',
    fullDescription:
      'A USB-C powered desk sensor that displays VOC index, CO2 estimate, particulate matter, temperature, and humidity on a small OLED. Logs to MQTT for long-term trending and integrates with home automation.',
    difficulty: 'Intermediate',

    tags: ['Air quality', 'OLED', 'USB-C', 'Wi-Fi'],
    bom: [
      { name: 'ESP32-S2 / ESP32-WROOM', qty: 1 },
      { name: 'SGP40 VOC Sensor', qty: 1 },
      { name: 'SCD40 CO2 Sensor', qty: 1 },
      { name: '0.96" I2C OLED Display', qty: 1 },
      { name: 'USB-C Receptacle (16-pin)', qty: 1 },
      { name: '5.1k CC1/CC2 Resistors', qty: 2 },
      { name: 'AMS1117-3.3 LDO', qty: 1 },
    ],
    builderQuery:
      'A USB-C powered desk air-quality monitor. Reads VOC index, CO2 estimate, PM2.5, temperature, and humidity. Drives a small OLED for live display and pushes telemetry to MQTT over Wi-Fi.',
    platform: 'ESP32',
    voltage: 'USB',
  },
  {
    id: 'solar-weather',
    title: 'Solar Weather Station',
    description: 'Low-power outdoor station with wind, rain, and ambient telemetry.',
    fullDescription:
      'An outdoor weatherproof station with anemometer, rain gauge, and ambient sensors. Solar-charged Li-ion power, LoRaWAN backhaul to a base station miles away, with weeks of autonomy in cloudy weather.',
    difficulty: 'Advanced',

    tags: ['Solar', 'LoRa', 'Weather', 'Outdoor'],
    bom: [
      { name: 'STM32L0 Ultra-low-power MCU', qty: 1 },
      { name: 'RFM95W LoRa Transceiver', qty: 1 },
      { name: 'CN3065 Solar Charger', qty: 1 },
      { name: 'BME280 Environmental Sensor', qty: 1 },
      { name: 'Davis Cup Anemometer', qty: 1 },
      { name: 'Davis Tipping Bucket Rain Gauge', qty: 1 },
      { name: 'RJ11 Connectors (Wind/Rain)', qty: 2 },
      { name: 'Li-ion 18650 Battery', qty: 1 },
      { name: 'TVS Protection Diodes', qty: 4 },
    ],
    builderQuery:
      'An outdoor solar-powered weather station with anemometer, rain gauge, and ambient temperature/humidity/pressure sensors. Solar-charged Li-ion battery, LoRaWAN uplink to a base station miles away, must run for weeks in cloudy weather.',
    platform: 'STM32',
    voltage: 'Battery',
  },
  {
    id: 'motor-bench',
    title: 'Motor Driver Test Bench',
    description: 'Evaluate 5V and 12V drivers with current sensing + thermal feedback.',
    fullDescription:
      'A bench fixture for characterizing brushed and brushless motor drivers across PWM frequencies and supply rails. Onboard current sensing and thermistor reads stream over USB-CDC to a host plotter.',
    difficulty: 'Intermediate',

    tags: ['Motors', 'Power', 'Test'],
    bom: [
      { name: 'ATmega328P / Arduino Nano', qty: 1 },
      { name: 'INA219 Current Sensor IC', qty: 1 },
      { name: '10mOhm Shunt Resistor', qty: 1 },
      { name: 'NTC 10k Thermistor', qty: 2 },
      { name: 'Screw Terminal Blocks', qty: 4 },
      { name: 'L298N / TB6612 Motor Driver', qty: 1 },
    ],
    builderQuery:
      'Bench fixture to characterize brushed and brushless motor drivers across PWM frequencies and 5V/12V supply rails. Includes shunt-based current sensing and thermistor temperature reads streamed over USB-CDC.',
    platform: 'Arduino',
    voltage: 'Wall adapter',
  },
  {
    id: 'data-logger',
    title: 'Portable Data Logger',
    description: 'Battery-powered logger for analog and digital sensors with SD export.',
    fullDescription:
      'A handheld logger with 4 analog channels, 4 digital inputs, an SD card slot, and a small e-ink display. USB-C charging, configurable sampling rates, CSV export.',
    difficulty: 'Intermediate',

    tags: ['Logger', 'SD card', 'E-ink'],
    bom: [
      { name: 'RP2040 / STM32F4', qty: 1 },
      { name: 'W25Q16JV External SPI Flash', qty: 1 },
      { name: 'MicroSD Card Socket', qty: 1 },
      { name: '1.54" E-Ink Display', qty: 1 },
      { name: 'MCP3204 12-bit ADC', qty: 1 },
      { name: 'USB-C Receptacle (16-pin)', qty: 1 },
      { name: 'TP4056 Charger IC', qty: 1 },
      { name: 'AMS1117-3.3 LDO Regulator', qty: 1 },
      { name: 'Tactile Switches', qty: 4 },
    ],
    builderQuery:
      'Handheld portable data logger with 4 analog input channels, 4 digital inputs, an SD card slot for storage, and a small e-ink display. USB-C charging for the Li-ion battery, configurable sample rates, CSV export.',
    platform: 'STM32',
    voltage: 'Battery',
  },
  {
    id: 'e-paper-dash',
    title: 'E-Paper Desk Dashboard',
    description: 'A low-power Wi-Fi dashboard to display calendar events and weather.',
    fullDescription:
      'A sleek, battery-powered dashboard that wakes up once an hour to fetch your calendar, weather, and tasks over Wi-Fi, updates an e-paper display, and goes back to deep sleep. Can run for months on a single charge.',
    difficulty: 'Intermediate',

    tags: ['E-ink', 'Wi-Fi', 'Battery'],
    bom: [
      { name: 'ESP32-WROOM-32 / ESP32-S3', qty: 1 },
      { name: '4.2" E-Paper Display Module', qty: 1 },
      { name: 'TPS63000 Buck-Boost Converter', qty: 1 },
      { name: '18650 Li-ion Battery', qty: 1 },
      { name: '18650 Battery Holder w/ JST', qty: 1 },
      { name: '100uF Tantalum Capacitor', qty: 1 },
      { name: 'Push Buttons for Menu', qty: 3 },
    ],
    builderQuery:
      'Battery powered e-paper dashboard using ESP32. Needs a 4.2" e-ink display SPI interface, an efficient buck-boost converter for Li-ion battery, 18650 holder with JST connector, and tactile switches for menu navigation.',
    platform: 'ESP32',
    voltage: 'Battery',
  },
  {
    id: 'printer-board',
    title: '3D Printer Mainboard',
    description: 'Custom 32-bit controller board for a 3D printer running Klipper.',
    fullDescription:
      'A high-performance controller board designed for Klipper firmware. Features 4+ TMC2209 silent stepper motor drivers, heated bed MOSFET control, thermistor inputs, and multiple fan channels.',
    difficulty: 'Advanced',
    tags: ['Motors', 'STM32', 'Power'],
    bom: [
      { name: 'STM32F446 MCU', qty: 1 },
      { name: 'TMC2209 Stepper Driver ICs', qty: 4 },
      { name: 'High-current MOSFET (Bed)', qty: 1 },
      { name: 'Logic-level MOSFETs (Fans)', qty: 3 },
      { name: 'NTC 100k Thermistor Inputs', qty: 2 },
      { name: 'Screw Terminals (High Current)', qty: 4 },
      { name: 'Optocouplers (Endstops)', qty: 3 },
    ],
    builderQuery:
      '3D printer mainboard using STM32F446. Requires 4x TMC2209 stepper driver ICs, high current MOSFETs for heated bed and extruder, logic level MOSFETs for PWM fans, thermistor circuits, and opto-isolated endstop inputs.',
    platform: 'STM32',
    voltage: '24V PSU',
  },
  {
    id: 'midi-controller',
    title: 'USB MIDI Controller',
    description: 'A customizable DJ/Production MIDI controller with sliders and knobs.',
    fullDescription:
      'Build your own custom USB MIDI interface. Uses an RP2040 (or ATmega32U4) to read an array of linear potentiometers (sliders), rotary encoders, and arcade buttons, sending standard MIDI commands to your DAW.',
    difficulty: 'Beginner',
    tags: ['Audio', 'USB', 'RP2040'],
    bom: [
      { name: 'RP2040 MCU', qty: 1 },
      { name: 'W25Q16JV External SPI Flash', qty: 1 },
      { name: '10k Linear Potentiometers', qty: 4 },
      { name: 'Rotary Encoders', qty: 4 },
      { name: 'Arcade Buttons', qty: 8 },
      { name: '74HC4051 Analog Multiplexer', qty: 1 },
      { name: 'USB-C Receptacle', qty: 1 },
    ],
    builderQuery:
      'Custom USB MIDI controller. Uses RP2040 MCU, a 74HC4051 multiplexer to read multiple 10k linear slide potentiometers, 4 rotary encoders, 8 tactile arcade buttons, and a USB-C port.',
    platform: 'RP2040',
    voltage: 'USB',
  },
  {
    id: 'lora-tester',
    title: 'LoRa Range Tester',
    description: 'Handheld GPS tracker to map LoRaWAN coverage in your city.',
    fullDescription:
      'A portable tool that grabs GPS coordinates and transmits them over LoRaWAN (e.g., Helium or TTN). Has a small OLED screen to show signal strength, satellites locked, and transmission success.',
    difficulty: 'Intermediate',
    tags: ['LoRa', 'GPS', 'Portable'],
    bom: [
      { name: 'ESP32 / NRF52840 MCU', qty: 1 },
      { name: 'RFM95W / SX1276 LoRa Module', qty: 1 },
      { name: 'U-blox NEO-6M/8M GPS', qty: 1 },
      { name: '0.96" OLED Display', qty: 1 },
      { name: 'SMA Antenna Connector', qty: 1 },
      { name: 'Li-Po Battery Connector', qty: 1 },
    ],
    builderQuery:
      'Handheld LoRa range mapper. Needs an ESP32, SX1276 LoRa radio module, u-blox GPS module via UART, an I2C OLED display, SMA connector for antenna, and battery management circuit.',
    platform: 'ESP32',
    voltage: 'Battery',
  },
  {
    id: 'audio-amp',
    title: 'Simple Audio Amplifier',
    description: 'A classic beginner analog project to build a small speaker amplifier.',
    fullDescription:
      'No code required! Build a simple audio amplifier using the legendary LM386 IC. Perfect for amplifying an aux signal to drive a small 8-ohm speaker. Great for learning analog layouts and decoupling.',
    difficulty: 'Beginner',
    tags: ['Audio', 'Analog', 'Beginner'],
    bom: [
      { name: 'LM386 Audio Amp IC', qty: 1 },
      { name: '10k Audio Taper Potentiometer', qty: 1 },
      { name: '220uF Output Capacitor', qty: 1 },
      { name: '10uF Bypass Capacitor', qty: 1 },
      { name: '0.047uF + 10R Zobel Network', qty: 1 },
      { name: '3.5mm Audio Jack', qty: 1 },
      { name: '8 Ohm Speaker Terminal', qty: 1 },
    ],
    builderQuery:
      'Analog audio amplifier circuit using the LM386. Needs a 10k audio pot for volume, 220uF coupling cap, 3.5mm audio jack, screw terminal for an 8-ohm speaker, and basic decoupling caps.',
    platform: 'Analog',
    voltage: '9V Battery',
  },
  {
    id: 'mech-keyboard',
    title: 'Custom Mechanical Keyboard',
    description: 'A 60% mechanical keyboard with hot-swap sockets and QMK/VIA firmware.',
    fullDescription:
      'Build your own custom 60% layout mechanical keyboard. Uses an ATmega32U4 for native USB HID support, Kailh hot-swap sockets, and 1N4148 diodes for the key matrix anti-ghosting.',
    difficulty: 'Beginner',
    tags: ['Keyboard', 'USB', 'QMK'],
    bom: [
      { name: 'ATmega32U4 MCU', qty: 1 },
      { name: '1N4148 THT/SMD Diodes', qty: 61 },
      { name: 'Kailh Hot-Swap Sockets', qty: 61 },
      { name: 'USB-C Receptacle', qty: 1 },
      { name: '16MHz Crystal Oscillator', qty: 1 },
      { name: '22pF Load Capacitors', qty: 2 },
      { name: '5.1k CC Resistors', qty: 2 },
    ],
    builderQuery:
      'Custom 60% mechanical keyboard PCB using ATmega32U4 for native USB. Needs 61 Kailh hot-swap sockets, 61 1N4148 diodes for the matrix, USB-C port with 5.1k resistors, and a 16MHz crystal.',
    platform: 'ATmega32U4',
    voltage: 'USB',
  },
  {
    id: 'led-clock',
    title: 'LED Matrix Clock',
    description: 'Wi-Fi synchronized desk clock using WS2812B LEDs and an ESP32.',
    fullDescription:
      'A beautiful desk clock that synchronizes time via NTP over Wi-Fi. Features an ambient light sensor to automatically dim the WS2812B RGB LED matrix at night, powered from a standard 5V USB wall adapter.',
    difficulty: 'Intermediate',
    tags: ['LED', 'Wi-Fi', 'Clock'],
    bom: [
      { name: 'ESP32-WROOM-32', qty: 1 },
      { name: 'WS2812B 16x8 Matrix Panel', qty: 1 },
      { name: 'Photoresistor (LDR)', qty: 1 },
      { name: '10k Resistor (Divider)', qty: 1 },
      { name: '1000uF Electrolytic Capacitor', qty: 1 },
      { name: '470R Data Line Resistor', qty: 1 },
      { name: '5V 3A Power Supply', qty: 1 },
    ],
    builderQuery:
      'Wi-Fi desk clock using ESP32 to sync NTP time. Drives a WS2812B LED matrix. Needs an LDR light sensor with a 10k divider for auto-dimming, a large 1000uF bulk capacitor for the LEDs, and a 470R resistor for the data line.',
    platform: 'ESP32',
    voltage: 'Wall adapter',
  },
  {
    id: 'flight-controller',
    title: 'Drone Flight Controller',
    description: 'High-performance STM32F4 flight controller with Betaflight support.',
    fullDescription:
      'A custom quadcopter flight controller. Integrates an MPU6050 6-axis gyro/accelerometer, an OSD chip for FPV video overlays, and multiple hardware UARTs for receivers and GPS. Designed for high-speed PID loops.',
    difficulty: 'Advanced',
    tags: ['Drone', 'STM32', 'IMU'],
    bom: [
      { name: 'STM32F405 MCU', qty: 1 },
      { name: 'MPU6050 Gyro/Accelerometer', qty: 1 },
      { name: 'AT7456E OSD Chip', qty: 1 },
      { name: '5V & 3.3V Step-down LDOs', qty: 2 },
      { name: '8MHz Crystal Oscillator', qty: 1 },
      { name: 'Solder Pads / Header Pins', qty: 30 },
      { name: '0.1uF Decoupling Capacitors', qty: 8 },
    ],
    builderQuery:
      'Quadcopter flight controller supporting Betaflight. Uses STM32F405, MPU6050 IMU, AT7456E for analog video OSD, 8MHz crystal, and robust 5V/3.3V power regulation from a battery input.',
    platform: 'STM32',
    voltage: 'Battery',
  },
  {
    id: 'macro-pad',
    title: 'Macro Pad + Rotary',
    description: 'A 9-key programmable macro pad with a rotary encoder for volume control.',
    fullDescription:
      'Perfect first keyboard project. Features 9 mechanical switches and one rotary encoder (with push-button). Uses an RP2040 microcontroller running CircuitPython for incredibly easy custom key mapping.',
    difficulty: 'Beginner',
    tags: ['Keyboard', 'RP2040', 'USB'],
    bom: [
      { name: 'RP2040 MCU', qty: 1 },
      { name: 'W25Q16JV Flash Memory', qty: 1 },
      { name: 'EC11 Rotary Encoder', qty: 1 },
      { name: 'Mechanical Switches', qty: 9 },
      { name: '1N4148 Diodes', qty: 9 },
      { name: 'USB-C Receptacle', qty: 1 },
      { name: '12MHz Crystal', qty: 1 },
      { name: '12pF Crystal Load Capacitors', qty: 2 },
    ],
    builderQuery:
      '9-key macro pad with a rotary encoder for volume control. Uses RP2040 MCU, 16Mbit external flash, EC11 rotary encoder, 9 mechanical switches with 1N4148 diodes, and a 12MHz crystal.',
    platform: 'RP2040',
    voltage: 'USB',
  },
  {
    id: 'plant-waterer',
    title: 'Automated Plant Waterer',
    description: 'Keep your desk plant alive with automatic soil moisture sensing.',
    fullDescription:
      'A simple beginner project that uses a capacitive soil moisture sensor to monitor your plant. When the soil gets too dry, it uses an N-channel MOSFET to trigger a small 5V water pump.',
    difficulty: 'Beginner',
    tags: ['Sensors', 'Analog', 'Beginner'],
    bom: [
      { name: 'ATmega328P MCU / Arduino Nano', qty: 1 },
      { name: 'Capacitive Soil Moisture Sensor', qty: 1 },
      { name: '5V Submersible Water Pump', qty: 1 },
      { name: 'IRLZ44N Logic Level MOSFET', qty: 1 },
      { name: '1N4007 Flyback Diode', qty: 1 },
      { name: '10k Pull-down Resistor', qty: 1 },
    ],
    builderQuery:
      'Automated plant waterer. Needs an ATmega328P or Arduino Nano, a capacitive soil moisture sensor, a 5V mini water pump, logic-level N-channel MOSFET, and a flyback diode.',
    platform: 'ATmega328P',
    voltage: 'USB 5V',
  },
  {
    id: 'smart-gateway',
    title: 'Smart Home Gateway',
    description: 'A central hub for your smart home supporting Zigbee and Thread.',
    fullDescription:
      'Build your own Home Assistant hub. Integrates a Raspberry Pi Compute Module 4 with an EFR32MG21 radio module for Zigbee/Thread communication, plus an NVMe slot for reliable storage.',
    difficulty: 'Advanced',
    tags: ['IoT', 'Zigbee', 'Compute'],
    bom: [
      { name: 'Raspberry Pi CM4 Socket', qty: 1 },
      { name: 'EFR32MG21 Zigbee Module', qty: 1 },
      { name: 'M.2 M-Key NVMe Slot', qty: 1 },
      { name: 'Gigabit Ethernet MagJack', qty: 1 },
      { name: 'USB 2.0 Hub Controller', qty: 1 },
      { name: '5V 3A Buck Converter', qty: 1 },
    ],
    builderQuery:
      'Smart home gateway baseboard for Raspberry Pi CM4. Needs a CM4 socket, EFR32MG21 Zigbee/Thread radio module, M.2 NVMe slot for storage, Gigabit Ethernet port, and a robust 5V 3A buck converter.',
    platform: 'Linux / CM4',
    voltage: '12V DC',
  },
  {
    id: 'ebike-controller',
    title: 'E-Bike Motor Controller',
    description: 'Field-Oriented Control (FOC) board for BLDC e-bike motors.',
    fullDescription:
      'A powerful 3-phase motor controller designed for e-bikes. Uses an STM32G4 microcontroller for high-speed FOC, reading hall effect sensors and driving heavy-duty MOSFETs to push up to 50A at 48V.',
    difficulty: 'Advanced',
    tags: ['Motors', 'STM32', 'Power'],
    bom: [
      { name: 'STM32G431 MCU', qty: 1 },
      { name: 'DRV8323 3-Phase Gate Driver', qty: 1 },
      { name: '100V 100A N-Channel MOSFETs', qty: 6 },
      { name: '1mOhm Current Sense Resistors', qty: 3 },
      { name: '1000uF 63V Electrolytic Caps', qty: 3 },
      { name: 'Hall Sensor Interface', qty: 1 },
    ],
    builderQuery:
      'E-bike BLDC motor controller using FOC. Requires STM32G431 MCU, DRV8323 gate driver, six high-current 100V MOSFETs, 1mOhm shunt resistors for current sensing, and large 63V bulk capacitors.',
    platform: 'STM32',
    voltage: '48V Battery',
  },
  {
    id: 'retro-console',
    title: 'Retro Handheld Console',
    description: 'Play classic games on an ESP32 with an LCD screen and D-Pad.',
    fullDescription:
      'A custom pocket-sized game console running NES/GameBoy emulators. Features an ESP32-S3 for plenty of processing power and PSRAM, a 2.8" TFT display, a Li-Po battery circuit, and tactile buttons.',
    difficulty: 'Intermediate',

    tags: ['Gaming', 'Display', 'ESP32'],
    bom: [
      { name: 'ESP32-S3 WROOM Module', qty: 1 },
      { name: '2.8" ILI9341 SPI TFT Display', qty: 1 },
      { name: 'TP4056 Li-Po Charger', qty: 1 },
      { name: 'AMS1117-3.3 LDO Regulator', qty: 1 },
      { name: 'I2S Audio DAC (MAX98357A)', qty: 1 },
      { name: 'Tactile Switches (D-Pad/A/B)', qty: 6 },
      { name: 'Micro SD Card Slot', qty: 1 },
    ],
    builderQuery:
      'Retro handheld console. Uses ESP32-S3 module, a 2.8 inch ILI9341 SPI display, TP4056 battery charging circuit, an I2S audio amplifier for sound, a micro SD slot for ROMs, and 6 tactile switches.',
    platform: 'ESP32',
    voltage: 'Battery',
  },
  {
    id: 'oscilloscope',
    title: 'Digital Oscilloscope',
    description: 'A 500ksps pocket oscilloscope built around the Raspberry Pi Pico.',
    fullDescription:
      'Turn an RP2040 into a capable pocket oscilloscope. Uses the built-in ADC and PIO state machines to sample analog signals at up to 500ksps, displaying waveforms on a small OLED screen with rotary encoder controls.',
    difficulty: 'Advanced',

    tags: ['RP2040', 'Analog', 'Display'],
    bom: [
      { name: 'RP2040 MCU', qty: 1 },
      { name: 'W25Q16JV External SPI Flash', qty: 1 },
      { name: '1.3" I2C OLED Display', qty: 1 },
      { name: 'Rotary Encoder', qty: 1 },
      { name: 'BNC Connector', qty: 1 },
      { name: 'MCP6002 RRIO Op-Amp (Buffer)', qty: 1 },
      { name: 'Voltage Divider Resistors', qty: 4 },
    ],
    builderQuery:
      'Pocket digital oscilloscope. Needs an RP2040 MCU, W25Q16 external flash, a 1.3 inch OLED display, rotary encoder for UI, BNC connector for probes, and an MCP6002 single-supply RRIO op-amp for the analog input buffer circuit.',
    platform: 'RP2040',
    voltage: 'USB',
  },
  {
    id: 'can-bus-analyzer',
    title: 'CAN Bus Analyzer',
    description: 'Sniff and decode automotive CAN bus traffic from your laptop.',
    fullDescription:
      'Build a USB-to-CAN adapter using an STM32F042 with a built-in CAN peripheral. Pairs with an MCP2551 transceiver to interface with a real CAN bus. Shows up as a standard USB CDC device for use with candump/Wireshark.',
    difficulty: 'Intermediate',
    tags: ['Automotive', 'STM32', 'USB'],
    bom: [
      { name: 'STM32F042 MCU', qty: 1 },
      { name: 'SN65HVD230 CAN Transceiver', qty: 1 },
      { name: 'USB-C Receptacle', qty: 1 },
      { name: 'DB9 or Screw Terminal (CAN)', qty: 1 },
      { name: 'ESD Protection TVS Diode', qty: 2 },
      { name: '8MHz Crystal', qty: 1 },
    ],
    builderQuery:
      'USB to CAN bus analyzer. Needs STM32F042 MCU, SN65HVD230 3.3V CAN transceiver, USB-C connector, DB9 connector for CAN bus, TVS ESD diodes, and an 8MHz crystal.',
    platform: 'STM32',
    voltage: 'USB',
  },
  {
    id: 'smart-doorbell',
    title: 'Wi-Fi Video Doorbell',
    description: 'A DIY smart doorbell with camera, mic, and push notifications.',
    fullDescription:
      'Stream live video from your front door using an ESP32-S3 with a camera module. Includes an I2S MEMS microphone for two-way audio, a piezo buzzer for the chime, and connects to your phone via MQTT.',
    difficulty: 'Advanced',
    tags: ['IoT', 'Wi-Fi', 'ESP32'],
    bom: [
      { name: 'ESP32-S3 WROOM Module', qty: 1 },
      { name: 'OV2640 Camera Module', qty: 1 },
      { name: 'INMP441 I2S MEMS Microphone', qty: 1 },
      { name: 'MAX98357A I2S Audio Amp', qty: 1 },
      { name: 'WS2812B Status LED', qty: 1 },
      { name: '3.3V LDO Regulator', qty: 1 },
    ],
    builderQuery:
      'Wi-Fi video doorbell. Needs ESP32-S3 module, OV2640 camera, INMP441 I2S MEMS microphone, MAX98357A audio amplifier, WS2812B addressable LED, and a 3.3V LDO.',
    platform: 'ESP32',
    voltage: '5V DC',
  },
  {
    id: 'led-matrix-display',
    title: '32×16 LED Matrix Display',
    description: 'A scrolling LED sign you can control from your phone.',
    fullDescription:
      'Drive a HUB75 RGB LED matrix panel from an ESP32. Displays scrolling text, animations, or sensor data. The ESP32 bit-bangs the HUB75 protocol using I2S DMA for flicker-free output at high refresh rates.',
    difficulty: 'Intermediate',
    tags: ['Display', 'ESP32', 'Wi-Fi'],
    bom: [
      { name: 'ESP32-WROOM Module', qty: 1 },
      { name: '32x16 HUB75 LED Panel', qty: 1 },
      { name: 'HUB75 IDC Connector', qty: 1 },
      { name: '5V 4A Power Supply', qty: 1 },
      { name: '1000uF Bulk Capacitor', qty: 1 },
      { name: 'Level Shifter (3.3V→5V)', qty: 1 },
    ],
    builderQuery:
      'RGB LED matrix display. Needs ESP32-WROOM module, 32x16 HUB75 RGB LED panel, HUB75 connector, 5V 4A power supply, bulk capacitor, and a 3.3V to 5V level shifter.',
    platform: 'ESP32',
    voltage: '5V',
  },
  {
    id: 'bench-psu',
    title: 'Digital Bench Power Supply',
    description: 'A programmable 0-30V / 0-3A lab power supply with current limiting.',
    fullDescription:
      'Build your own adjustable bench PSU with voltage and current readout on an OLED screen. Uses a buck converter topology driven by an STM32 DAC for precise voltage control, with a high-side current sense amplifier for overcurrent protection.',
    difficulty: 'Advanced',
    tags: ['Power', 'Analog', 'STM32'],
    bom: [
      { name: 'STM32G071 MCU', qty: 1 },
      { name: 'INA219 Current/Voltage Monitor', qty: 1 },
      { name: 'IRF540N Power MOSFET', qty: 1 },
      { name: 'MCP4725 DAC', qty: 1 },
      { name: '0.96" I2C OLED Display', qty: 1 },
      { name: 'Rotary Encoder (with push)', qty: 2 },
    ],
    builderQuery:
      'Digital bench power supply 0-30V 3A. Needs STM32G071, INA219 current sensor, IRF540N MOSFET, MCP4725 DAC for voltage control, OLED display, and two rotary encoders.',
    platform: 'STM32',
    voltage: '36V DC Input',
  },
  {
    id: 'battery-bms',
    title: '4S Li-Ion Battery Management System',
    description: 'A safe BMS for 18650 packs with cell balancing and protection.',
    fullDescription:
      'Protect your custom lithium-ion battery packs. This 4-series BMS monitors individual cell voltages via an analog front end, performs passive cell balancing, and includes over-current, over-voltage, and under-voltage protection with a load disconnect MOSFET.',
    difficulty: 'Advanced',
    tags: ['Power', 'Analog', 'Safety'],
    bom: [
      { name: 'BQ76920 Battery Monitor IC', qty: 1 },
      { name: 'STM32L011 Low-Power MCU', qty: 1 },
      { name: 'Cell Balancing Resistors (10Ω 3W)', qty: 4 },
      { name: 'N-Channel MOSFET (Load Switch)', qty: 2 },
      { name: 'NTC Thermistors (10k)', qty: 2 },
      { name: '18650 Battery Holders', qty: 4 },
    ],
    builderQuery:
      'Battery management system for 4S lithium-ion. Needs BQ76920 battery monitor, STM32L011 low-power MCU, 10 ohm 3W balancing resistors, N-channel MOSFETs for load switching, NTC thermistors, and 18650 holders.',
    platform: 'STM32',
    voltage: '16.8V (4S Li-Ion)',
  },
  {
    id: 'gps-tracker',
    title: 'GPS Asset Tracker',
    description: 'Track anything with GPS + LoRa for long-range, low-power reporting.',
    fullDescription:
      'A coin-cell-friendly tracker that wakes periodically to get a GPS fix and transmits the coordinates over LoRa to a gateway up to 10km away. Uses an ultra-low-power STM32L0 MCU with aggressive sleep scheduling to last months on a single battery.',
    difficulty: 'Intermediate',
    tags: ['IoT', 'LoRa', 'GPS'],
    bom: [
      { name: 'STM32L072 MCU', qty: 1 },
      { name: 'SX1276 LoRa Transceiver Module', qty: 1 },
      { name: 'u-blox MAX-M10S GPS Module', qty: 1 },
      { name: 'Ceramic Chip Antenna (GPS)', qty: 1 },
      { name: 'LoRa Wire Antenna + U.FL', qty: 1 },
      { name: 'CR2032 Battery Holder', qty: 1 },
    ],
    builderQuery:
      'GPS asset tracker with LoRa. Needs STM32L072 low-power MCU, SX1276 LoRa transceiver, u-blox MAX-M10S GPS module, ceramic GPS antenna, LoRa antenna with U.FL connector, and a CR2032 holder.',
    platform: 'STM32',
    voltage: '3V (Coin Cell)',
  },
  {
    id: 'theremin',
    title: 'Digital Theremin',
    description: 'Play music by waving your hands, no touch required.',
    fullDescription:
      'A contactless musical instrument that uses two ultrasonic distance sensors to control pitch and volume independently. An ESP32 generates audio tones via I2S DAC output, creating an eerie theremin-like sound that responds to hand proximity.',
    difficulty: 'Beginner',

    tags: ['Audio', 'Sensors', 'Beginner'],
    bom: [
      { name: 'ESP32-WROOM Module', qty: 1 },
      { name: 'HC-SR04 Ultrasonic Sensor', qty: 2 },
      { name: '5V→3.3V Level Shifter (ECHO lines)', qty: 1 },
      { name: 'PCM5102A I2S DAC Breakout', qty: 1 },
      { name: '3.5mm Audio Jack', qty: 1 },
      { name: 'AMS1117-3.3 LDO Regulator', qty: 1 },
      { name: '10uF Decoupling Capacitors', qty: 3 },
    ],
    builderQuery:
      'Digital theremin instrument. Needs ESP32-WROOM, two HC-SR04 ultrasonic distance sensors, PCM5102A I2S DAC, 3.5mm audio jack, AMS1117-3.3 LDO regulator, and decoupling capacitors.',
    platform: 'ESP32',
    voltage: 'USB 5V',
  },
  {
    id: 'servo-controller',
    title: '16-Channel Servo Controller',
    description: 'Control up to 16 hobby servos from I2C, perfect for robot arms.',
    fullDescription:
      'A dedicated servo driver board using the PCA9685 PWM controller IC. Connects over I2C to any MCU (Arduino, Pi, ESP32) and provides 16 independent 12-bit PWM channels. Includes a separate power input for servos to avoid brownouts.',
    difficulty: 'Beginner',
    tags: ['Motors', 'I2C', 'Beginner'],
    bom: [
      { name: 'PCA9685 PWM Driver IC', qty: 1 },
      { name: '0.1uF Decoupling Capacitors', qty: 2 },
      { name: '3-Pin Servo Headers', qty: 16 },
      { name: '10k I2C Pull-up Resistors', qty: 2 },
      { name: 'Screw Terminal (V+ Servo)', qty: 1 },
      { name: '470uF Bulk Capacitor', qty: 1 },
    ],
    builderQuery:
      'I2C servo controller board. Needs PCA9685 PWM driver (has internal oscillator), 16 three-pin servo headers, 10k I2C pull-up resistors, screw terminal for servo power, and a 470uF bulk capacitor.',
    platform: 'I2C (any MCU)',
    voltage: '5-6V Servo',
  },
  {
    id: 'capacitive-keyboard',
    title: 'Capacitive Touch Macro Pad',
    description: 'A sleek button-free macro pad using capacitive touch pads.',
    fullDescription:
      'Replace mechanical switches with copper touch pads. Uses the MPR121 capacitive touch controller to detect 12 independent touch inputs, connected over I2C to an ATmega32U4 (the same chip in Arduino Leonardo) which appears as a native USB HID keyboard.',
    difficulty: 'Intermediate',
    tags: ['Keyboard', 'USB', 'I2C'],
    bom: [
      { name: 'ATmega32U4 MCU', qty: 1 },
      { name: 'MPR121 Capacitive Touch IC', qty: 1 },
      { name: 'Copper Touch Pads (PCB)', qty: 12 },
      { name: 'USB-C Receptacle', qty: 1 },
      { name: 'WS2812B RGB LEDs', qty: 12 },
      { name: '16MHz Crystal', qty: 1 },
    ],
    builderQuery:
      'Capacitive touch macro pad. Needs ATmega32U4 MCU, MPR121 capacitive touch controller, copper PCB pads, USB-C connector, 12 WS2812B addressable LEDs, and a 16MHz crystal.',
    platform: 'ATmega32U4',
    voltage: 'USB',
  },
  {
    id: 'sdr-receiver',
    title: 'Software-Defined Radio Receiver',
    description: 'Receive FM, ADS-B aircraft transponders, and weather satellites.',
    fullDescription:
      'Build a wideband SDR front-end around the RTL2832U + R820T2 chipset. This board adds proper impedance-matched antenna input, a band-pass filter bank switchable via GPIO, an LNA for weak signals, and a bias-tee output for powering active antennas.',
    difficulty: 'Advanced',
    tags: ['RF', 'Analog', 'USB'],
    bom: [
      { name: 'RTL2832U DVB-T Demodulator', qty: 1 },
      { name: 'R820T2 RF Tuner', qty: 1 },
      { name: 'SMA Antenna Connector', qty: 1 },
      { name: 'BFP740 LNA Transistor', qty: 1 },
      { name: 'SAW Band-Pass Filters', qty: 3 },
      { name: '28.8MHz TCXO Crystal', qty: 1 },
    ],
    builderQuery:
      'Software-defined radio receiver board. Needs RTL2832U demodulator, R820T2 tuner, SMA antenna connector, BFP740 LNA transistor, SAW bandpass filters, and a 28.8MHz TCXO crystal.',
    platform: 'USB (PC host)',
    voltage: 'USB',
  },
]

const difficultyVariant = (d: Difficulty) =>
  d === 'Beginner' ? 'green' : d === 'Intermediate' ? 'blue' : 'orange'

export default function Projects() {
  const navigate = useNavigate()
  const [openProject, setOpenProject] = useState<ProjectIdea | null>(null)
  const [selectedDifficulty, setSelectedDifficulty] = useState<Difficulty | 'All'>('All')
  const [selectedTag, setSelectedTag] = useState<string>('All')

  // Extract all unique tags
  const allTags = Array.from(new Set(projects.flatMap((p) => p.tags))).sort()

  const filteredProjects = projects.filter((p) => {
    const diffMatch = selectedDifficulty === 'All' || p.difficulty === selectedDifficulty
    const tagMatch = selectedTag === 'All' || p.tags.includes(selectedTag)
    return diffMatch && tagMatch
  })

  useEffect(() => {
    if (!openProject) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenProject(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openProject])

  const findParts = (project: ProjectIdea) => {
    setOpenProject(null)
    navigate('/build', {
      state: {
        prefill: {
          description: project.builderQuery,
          skill: skillForDifficulty[project.difficulty],
          platform: project.platform,
          voltage: project.voltage,
          autoSubmit: true,
        },
      },
    })
  }

  return (
    <DiscoveryLayout>
      <header className="discovery-page-header">
        <p className="discovery-page-eyebrow">Project Ideas</p>
        <h1 className="discovery-page-title">Build faster with proven hardware starters.</h1>
        <p className="discovery-page-sub">
          Pick a direction and start with an initial parts list, difficulty level, and estimated
          build scope.
        </p>
      </header>

      <div className="proj-filters">
        <div className="filter-group">
          <label className="filter-label">Difficulty:</label>
          <div className="filter-pills">
            {['All', 'Beginner', 'Intermediate', 'Advanced'].map((diff) => (
              <button
                key={diff}
                className={`filter-pill ${selectedDifficulty === diff ? 'active' : ''}`}
                onClick={() => setSelectedDifficulty(diff as Difficulty | 'All')}
              >
                {diff}
              </button>
            ))}
          </div>
        </div>

        <div className="filter-group">
          <label className="filter-label">Tags:</label>
          <div className="filter-pills">
            <button
              className={`filter-pill ${selectedTag === 'All' ? 'active' : ''}`}
              onClick={() => setSelectedTag('All')}
            >
              All
            </button>
            {allTags.map((tag) => (
              <button
                key={tag}
                className={`filter-pill ${selectedTag === tag ? 'active' : ''}`}
                onClick={() => setSelectedTag(tag)}
              >
                {tag}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="proj-grid">
        {filteredProjects.map((p) => (
          <button
            key={p.id}
            type="button"
            className="proj-card"
            onClick={() => setOpenProject(p)}
            aria-haspopup="dialog"
          >
            <div className="proj-card-row1">
              <h2 className="proj-card-title">{p.title}</h2>
              <Badge variant={difficultyVariant(p.difficulty)}>{p.difficulty}</Badge>
            </div>
            <p className="proj-card-desc">{p.description}</p>
            <div className="proj-card-meta">
              <span>{p.bom.reduce((acc, i) => acc + i.qty, 0)} parts</span>
            </div>
            <div className="proj-card-tags">
              {p.tags.map((t) => (
                <span key={t} className="proj-tag">
                  {t}
                </span>
              ))}
            </div>
          </button>
        ))}
      </div>

      {createPortal(
        <>
          <div
            className={`slideover-backdrop${openProject ? ' is-open' : ''}`}
            onClick={() => setOpenProject(null)}
            aria-hidden={!openProject}
          />
          <aside
            className={`slideover-panel${openProject ? ' is-open' : ''}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby={openProject ? `slide-title-${openProject.id}` : undefined}
            aria-hidden={!openProject}
          >
            {openProject ? (
              <>
                <header className="slideover-head">
                  <div>
                    <p className="slideover-eyebrow">Project</p>
                    <h2 id={`slide-title-${openProject.id}`} className="slideover-title">
                      {openProject.title}
                    </h2>
                  </div>
                  <button
                    type="button"
                    className="slideover-close"
                    onClick={() => setOpenProject(null)}
                    aria-label="Close panel"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.8}
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <path d="M6 6 18 18M18 6 6 18" />
                    </svg>
                  </button>
                </header>

                <div className="slideover-body">
                  <div className="slideover-meta">
                    <Badge variant={difficultyVariant(openProject.difficulty)}>
                      {openProject.difficulty}
                    </Badge>
                    <span>{openProject.bom.reduce((acc, i) => acc + i.qty, 0)} parts</span>
                  </div>

                  <p className="slideover-desc">{openProject.fullDescription}</p>

                  <div className="bom-section">
                    <p className="slideover-section-title">Bill of Materials</p>
                    <div className="bom-table-container">
                      <table className="bom-table">
                        <thead>
                          <tr>
                            <th>Qty</th>
                            <th>Component</th>
                          </tr>
                        </thead>
                        <tbody>
                          {openProject.bom.map((item, idx) => (
                            <tr key={idx}>
                              <td className="bom-qty">{item.qty}</td>
                              <td className="bom-name">{item.name}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div>
                    <p className="slideover-section-title">Tags</p>
                    <div className="slideover-tags">
                      {openProject.tags.map((t) => (
                        <span key={t} className="proj-tag">
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <footer className="slideover-foot">
                  <button
                    type="button"
                    className="slideover-cta"
                    onClick={() => findParts(openProject)}
                  >
                    Find these parts →
                  </button>
                </footer>
              </>
            ) : null}
          </aside>
        </>,
        document.body,
      )}
    </DiscoveryLayout>
  )
}
