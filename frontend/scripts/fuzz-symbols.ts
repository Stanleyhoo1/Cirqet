// Reliability fuzz harness: generates synthetic netlists from topology
// templates that mirror what the backend LLM pipeline actually emits (shuffled
// ids/types/labels/pin orders/name casings), plus mutations of the saved
// fixtures, and requires hardDefects() (lib-audit.ts — the same checker the
// fixture audit uses) to be EMPTY on every case. Failing netlists are dumped
// to scripts/fuzz-fails/ as repro fixtures.
//
// Run inside the frontend container:
//   npx vite-node scripts/fuzz-symbols.ts --n 1000 --seed 42 --mode both
//   npx vite-node scripts/fuzz-symbols.ts --case 123 --seed 42 --mode synth   # print one case
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import SchematicSymbols from '../src/pages/SchematicSymbols'
import { hardDefects, type Netlist } from './lib-audit'

const args = process.argv.slice(2)
const argOf = (name: string, dflt: string): string => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : dflt
}
const N = parseInt(argOf('n', '200'), 10)
const SEED = parseInt(argOf('seed', '42'), 10)
const MODE = argOf('mode', 'both') as 'synth' | 'mutate' | 'both'
const ONLY = argOf('case', '')

// Layout logs duplicate-pin diagnostics per case — thousands of lines of noise
// at fuzz volume.
console.warn = () => {}

// ─── Seeded RNG ───────────────────────────────────────────────────────────────

function mulberry32(a: number) {
  return function () {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
type Rng = () => number
const pick = <T>(r: Rng, arr: T[]): T => arr[Math.floor(r() * arr.length)]
const chance = (r: Rng, p: number) => r() < p
const int = (r: Rng, a: number, b: number) => a + Math.floor(r() * (b - a + 1))
function shuffle<T>(r: Rng, arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

// ─── Synthetic netlist generator ──────────────────────────────────────────────

type Pin = { id: string; label?: string; side?: string; type?: string }
type Node = { id: string; label: string; type: string; pins: Pin[] }
type Net = { id: string; label: string; type: string; connections: string[] }

function synthNetlist(r: Rng): Netlist {
  const nodes: Node[] = []
  const nets = new Map<string, Net>()

  const counters = new Map<string, number>()
  const nextId = (prefix: string) => {
    const n = (counters.get(prefix) ?? 0) + 1
    counters.set(prefix, n)
    return `${prefix}${n}`
  }
  const addNode = (id: string, type: string, label: string, pins: Pin[]): Node => {
    const n = { id, type, label, pins }
    nodes.push(n)
    return n
  }
  const net = (key: string, type: string, label: string): string => {
    if (!nets.has(key)) nets.set(key, { id: key, type, label, connections: [] })
    return key
  }
  const conn = (key: string, nodeId: string, pinId: string) => {
    nets.get(key)!.connections.push(`${nodeId}.${pinId}`)
  }

  const semanticIds = chance(r, 0.5) // Q_RELAY_U4-style ids vs plain Q1

  // ── Ground + input power ──
  const gnd = net('net_gnd', 'ground', pick(r, ['GND', 'Ground', 'GND (Common)']))
  const vin = net(
    'net_vin',
    'power',
    pick(r, ['VIN', 'VIN (Adapter Raw)', '12V Input', '9V Battery', 'VBAT']),
  )

  const srcKind = pick(r, ['adapter', 'battery', 'usb'])
  const srcPins: [string, string] = pick(r, [
    ['VPOS', 'VNEG'],
    ['V+', 'GND'],
    ['VIN', 'GND'],
    ['1', '2'],
  ])
  const srcId = nextId(srcKind === 'battery' ? 'BT' : 'J')
  addNode(
    srcId,
    srcKind === 'battery'
      ? pick(r, ['battery', 'power', 'connector'])
      : pick(r, ['connector', 'barrel_jack', 'other']),
    pick(r, [
      'DC Power Adapter Input',
      '9V Battery Holder',
      'USB-C Power Input',
      'Power In (Screw Terminal)',
    ]),
    [
      { id: srcPins[0], label: pick(r, ['V+', 'Power +', srcPins[0]]) },
      { id: srcPins[1], label: pick(r, ['GND', 'Power -', srcPins[1]]) },
    ],
  )
  conn(vin, srcId, srcPins[0])
  conn(gnd, srcId, srcPins[1])

  // ── Regulation chain ──
  let mainRail = vin
  const icIds: string[] = [] // ICs that may get decoupling caps
  if (chance(r, 0.65)) {
    const buck = chance(r, 0.5)
    const regId = nextId('U')
    mainRail = net('net_5v', 'power', pick(r, ['5V Rail', '5V', '+5V', '5V0']))
    if (buck) {
      const dualGnd = chance(r, 0.5)
      const pins: Pin[] = dualGnd
        ? [
            { id: 'VIN', label: 'VIN' },
            { id: 'VOUT', label: pick(r, ['5V', 'VOUT']) },
            { id: 'GND_IN', label: 'GND In' },
            { id: 'GND_OUT', label: 'GND Out' },
          ]
        : [
            { id: 'VIN', label: 'VIN' },
            { id: 'VOUT', label: 'VOUT' },
            { id: 'GND', label: 'GND' },
          ]
      addNode(
        regId,
        pick(r, ['power', 'module', 'dcdc', 'voltage_regulator']),
        pick(r, [
          'DFRobot 5V Buck Module (DFR0884)',
          '5V Buck Regulator',
          'MP1584 Step-Down Power Module',
          'Power Module',
        ]),
        pins,
      )
      conn(vin, regId, 'VIN')
      conn(mainRail, regId, 'VOUT')
      conn(gnd, regId, dualGnd ? 'GND_IN' : 'GND')
      if (dualGnd) conn(gnd, regId, 'GND_OUT')
    } else {
      addNode(
        regId,
        pick(r, ['voltage_regulator', 'regulator', 'ldo']),
        pick(r, ['AMS1117-5.0 LDO Regulator', '7805 Linear Regulator', 'LM1117 Regulator (5V)']),
        [
          { id: 'IN', label: pick(r, ['IN', 'VIN']) },
          { id: 'OUT', label: pick(r, ['OUT', 'VOUT']) },
          { id: 'GND', label: 'GND' },
        ],
      )
      conn(vin, regId, 'IN')
      conn(mainRail, regId, 'OUT')
      conn(gnd, regId, 'GND')
    }
    icIds.push(regId)
  }
  let rail3v3: string | null = null
  if (chance(r, 0.25)) {
    rail3v3 = net('net_3v3', 'power', pick(r, ['3.3V', '3V3', '3.3V Rail']))
    const regId = nextId('U')
    addNode(regId, pick(r, ['voltage_regulator', 'regulator']), 'AMS1117-3.3 LDO Regulator', [
      { id: 'IN', label: 'IN' },
      { id: 'OUT', label: 'OUT' },
      { id: 'GND', label: 'GND' },
    ])
    conn(mainRail, regId, 'IN')
    conn(rail3v3, regId, 'OUT')
    conn(gnd, regId, 'GND')
    icIds.push(regId)
  }

  // ── MCU (usually) ──
  const hasMcu = chance(r, 0.9)
  let mcuId = ''
  const gpio: string[] = []
  const analog: string[] = []
  if (hasMcu) {
    mcuId = nextId('U')
    const gpioStyle = pick(r, ['D', 'GPIO', 'PB', 'IO'])
    const nGpio = int(r, 3, 10)
    const pins: Pin[] = [
      {
        id: pick(r, ['VCC', '5V', 'VIN']),
        label: pick(r, ['5V', 'VCC', 'Power']),
        side: chance(r, 0.5) ? 'left' : undefined,
      },
      { id: 'GND', label: 'GND', side: chance(r, 0.5) ? 'left' : undefined },
    ]
    for (let i = 0; i < nGpio; i++) {
      const pid = `${gpioStyle}${i + 2}`
      pins.push({
        id: pid,
        label: chance(r, 0.4)
          ? `${pid} (${pick(r, ['Relay Ctrl', 'PWM Out', 'Sensor In', 'LED Drive', 'Status'])})`
          : pid,
      })
      gpio.push(pid)
    }
    const nAnalog = int(r, 0, 3)
    for (let i = 0; i < nAnalog; i++) {
      const pid = `A${i}`
      pins.push({ id: pid, label: chance(r, 0.5) ? `${pid} (Analog In)` : pid })
      analog.push(pid)
    }
    let mcu3v3out = false
    if (chance(r, 0.35)) {
      pins.push({ id: '3V3', label: '3.3V Out' })
      mcu3v3out = true
    }
    const bareChip = chance(r, 0.25)
    if (bareChip) pins.push({ id: 'XTAL1', label: 'XTAL1' }, { id: 'XTAL2', label: 'XTAL2' })
    addNode(
      mcuId,
      pick(r, ['mcu', 'microcontroller']),
      pick(r, [
        'Maker UNO RP2040',
        'Arduino Nano (ATmega328P)',
        'ESP32 DevKit V1',
        'ATmega328P',
        'Raspberry Pi Pico W',
      ]),
      pins,
    )
    conn(mainRail, mcuId, pins[0].id)
    conn(gnd, mcuId, 'GND')
    icIds.push(mcuId)
    if (mcu3v3out && !rail3v3) {
      rail3v3 = net('net_3v3', 'power', pick(r, ['3.3V', '3V3']))
      conn(rail3v3, mcuId, '3V3')
    } else if (mcu3v3out && rail3v3) {
      conn(rail3v3, mcuId, '3V3')
    }
    // crystal + load caps for a bare chip
    if (bareChip && chance(r, 0.7)) {
      const yId = nextId('Y')
      addNode(yId, 'crystal', pick(r, ['16MHz Crystal', '16MHz', '8MHz Crystal Oscillator']), [
        { id: '1' },
        { id: '2' },
      ])
      const nx1 = net('net_xtal1', 'signal', 'XTAL1')
      const nx2 = net('net_xtal2', 'signal', 'XTAL2')
      conn(nx1, mcuId, 'XTAL1')
      conn(nx1, yId, '1')
      conn(nx2, mcuId, 'XTAL2')
      conn(nx2, yId, '2')
      for (const nx of [nx1, nx2]) {
        const cId = nextId('C')
        addNode(cId, pick(r, ['capacitor', 'passive']), '22pF Load Cap', [{ id: '1' }, { id: '2' }])
        conn(nx, cId, '1')
        conn(gnd, cId, '2')
      }
    }
  }
  const takeGpio = (): string | null =>
    gpio.length ? gpio.splice(Math.floor(r() * gpio.length), 1)[0] : null
  const takeAnalog = (): string | null =>
    analog.length ? analog.splice(Math.floor(r() * analog.length), 1)[0] : takeGpio()

  // ── Sensors ──
  const sensorRail = () => (rail3v3 && chance(r, 0.5) ? rail3v3 : mainRail)
  const nSensors = hasMcu ? int(r, 0, 3) : 0
  let i2c: { sda: string; scl: string } | null = null
  for (let s = 0; s < nSensors; s++) {
    const sid = nextId('U')
    const rail = sensorRail()
    const flavor = pick(r, ['analog', 'i2c', 'digital'])
    const label = pick(r, [
      'Capacitive Soil Moisture Sensor v1.2',
      'BME280 Temperature/Humidity Sensor',
      'DHT22 Sensor',
      'HC-SR04 Ultrasonic Distance Sensor',
      'Photoresistor Module (LDR)',
      'MPU-6050 IMU',
      'Water Level Sensor',
    ])
    if (flavor === 'i2c') {
      addNode(sid, pick(r, ['sensor', 'module', 'ic']), label, [
        { id: 'VCC', label: 'VCC' },
        { id: 'GND', label: 'GND' },
        { id: 'SDA', label: 'SDA' },
        { id: 'SCL', label: 'SCL' },
      ])
      conn(rail, sid, 'VCC')
      conn(gnd, sid, 'GND')
      if (!i2c) {
        const sdaPin = takeGpio(),
          sclPin = takeGpio()
        if (sdaPin && sclPin) {
          i2c = {
            sda: net('net_sda', 'signal', pick(r, ['SDA', 'I2C SDA', 'I2C Data'])),
            scl: net('net_scl', 'signal', pick(r, ['SCL', 'I2C SCL', 'I2C Clock'])),
          }
          conn(i2c.sda, mcuId, sdaPin)
          conn(i2c.scl, mcuId, sclPin)
          if (chance(r, 0.5)) {
            for (const [which, netKey] of [
              ['SDA', i2c.sda],
              ['SCL', i2c.scl],
            ] as const) {
              const rid = semanticIds ? `R_I2C_${which}` : nextId('R')
              addNode(rid, pick(r, ['resistor', 'passive']), `4.7kohm I2C ${which} pull-up`, [
                { id: '1' },
                { id: '2' },
              ])
              conn(rail, rid, '1')
              conn(netKey, rid, '2')
            }
          }
        }
      }
      if (i2c) {
        conn(i2c.sda, sid, 'SDA')
        conn(i2c.scl, sid, 'SCL')
      }
    } else if (flavor === 'analog') {
      const mcuPin = takeAnalog()
      addNode(sid, pick(r, ['sensor', 'module']), label, [
        { id: 'VCC', label: 'VCC' },
        { id: 'GND', label: 'GND' },
        { id: 'AOUT', label: pick(r, ['Analog Out', 'AOUT', 'SIG']) },
      ])
      conn(rail, sid, 'VCC')
      conn(gnd, sid, 'GND')
      if (mcuPin) {
        const sn = net(
          `net_sig_${sid}`,
          'signal',
          pick(r, [
            'Moisture Sensor Analog Signal',
            'Sensor Analog Out',
            'ANALOG_SIG',
            `${sid}_OUT`,
          ]),
        )
        conn(sn, sid, 'AOUT')
        conn(sn, mcuId, mcuPin)
      }
    } else {
      const mcuPin = takeGpio()
      addNode(sid, pick(r, ['sensor', 'module']), label, [
        { id: 'VCC', label: 'VCC' },
        { id: 'GND', label: 'GND' },
        { id: 'OUT', label: pick(r, ['Data Out', 'DOUT', 'OUT']) },
      ])
      conn(rail, sid, 'VCC')
      conn(gnd, sid, 'GND')
      if (mcuPin) {
        const sn = net(
          `net_sig_${sid}`,
          'signal',
          pick(r, ['Motion Detect Signal', 'DATA', `${sid}_DATA`]),
        )
        conn(sn, sid, 'OUT')
        conn(sn, mcuId, mcuPin)
      }
    }
    icIds.push(sid)
  }

  // ── Switched loads (relay/MOSFET clusters — the live6 shape) ──
  const nLoads = hasMcu ? int(r, 0, 2) : 0
  for (let ld = 0; ld < nLoads; ld++) {
    const drive = takeGpio()
    if (!drive) break
    const useRelay = chance(r, 0.55)
    const loadKinds = [
      { label: 'DC Water Pump', type: pick(r, ['other', 'pump', 'actuator']) },
      { label: '12V DC Motor', type: pick(r, ['motor', 'other']) },
      { label: 'Solenoid Valve (12V)', type: pick(r, ['solenoid', 'other', 'actuator']) },
      { label: 'LED Strip (12V)', type: pick(r, ['other', 'module']) },
    ]
    const load = pick(r, loadKinds)
    const loadId = nextId('J')
    const loadPins: [string, string] = pick(r, [
      ['VPOS', 'VNEG'],
      ['V+', 'V-'],
      ['1', '2'],
    ])
    addNode(loadId, load.type, load.label, [
      { id: loadPins[0], label: pick(r, ['Pump V+', 'V+', 'Load +', loadPins[0]]) },
      { id: loadPins[1], label: pick(r, ['Pump GND', 'V-', 'Load -', loadPins[1]]) },
    ])

    const qId = semanticIds ? `Q_RELAY_U${ld + 4}` : nextId('Q')
    const qPins = pick(r, [
      [
        { id: 'G', label: 'Gate' },
        { id: 'D', label: 'Drain' },
        { id: 'S', label: 'Source' },
      ],
      [
        { id: 'GATE', label: 'GATE' },
        { id: 'DRAIN', label: 'DRAIN' },
        { id: 'SOURCE', label: 'SOURCE' },
      ],
      [
        { id: '1', label: 'Gate' },
        { id: '2', label: 'Drain' },
        { id: '3', label: 'Source' },
      ],
    ])
    addNode(
      qId,
      pick(r, ['mosfet_n', 'transistor', 'mosfet']),
      pick(r, ['Logic-level N-MOSFET (relay driver)', 'IRLZ44N N-Channel MOSFET', '2N7000 MOSFET']),
      qPins,
    )
    const gPin = qPins[0].id,
      dPin = qPins[1].id,
      sPin = qPins[2].id

    const rgId = semanticIds ? `R_RELAY_U${ld + 4}` : nextId('R')
    addNode(
      rgId,
      pick(r, ['resistor', 'passive']),
      pick(r, ['100ohm relay gate resistor', '220ohm Gate Resistor']),
      [{ id: '1' }, { id: '2' }],
    )
    const rpdId = semanticIds ? `R_RELAY_PD_U${ld + 4}` : nextId('R')
    addNode(
      rpdId,
      pick(r, ['resistor', 'passive']),
      pick(r, ['100kohm relay gate pull-down', '10k Gate Pull-Down Resistor']),
      [{ id: '1' }, { id: '2' }],
    )

    const nDrv = net(
      `net_drv_${ld}`,
      'signal',
      pick(r, ['RELAY_DRV', 'Relay Drive', `DRIVE_${ld}`]),
    )
    const nGate = net(
      `net_gate_${ld}`,
      'signal',
      pick(r, ['RELAY_GATE', 'Gate Node', `GATE_${ld}`]),
    )
    conn(nDrv, mcuId, drive)
    conn(nDrv, rgId, '1')
    conn(nGate, rgId, '2')
    conn(nGate, rpdId, '1')
    conn(nGate, qId, gPin)
    conn(gnd, rpdId, '2')
    conn(gnd, qId, sPin)

    if (useRelay) {
      const relId = nextId('U')
      addNode(
        relId,
        pick(r, ['driver', 'relay', 'module', 'other']),
        pick(r, [
          'Relay Module G5Q-14 DC5',
          'SRD-05VDC-SL-C Relay Module',
          '1-Channel 5V Relay Board',
        ]),
        [
          { id: 'COIL+', label: 'COIL+' },
          { id: 'COIL-', label: 'COIL-' },
          { id: 'COM', label: 'COM' },
          { id: 'NO', label: pick(r, ['NO (Normally Open)', 'NO']) },
        ],
      )
      const dfId = semanticIds ? `D_RELAY_U${ld + 4}` : nextId('D')
      addNode(
        dfId,
        pick(r, ['diode', 'other']),
        pick(r, ['Coil flyback diode', '1N4148 Flyback Diode']),
        [
          { id: 'A', label: 'Anode' },
          { id: 'K', label: 'Cathode' },
        ],
      )
      const nCtrl = net(
        `net_ctrl_${ld}`,
        'signal',
        pick(r, ['Relay Control Signal', 'RELAY_CTRL', 'Coil Low Side']),
      )
      conn(mainRail, relId, 'COIL+')
      conn(nCtrl, relId, 'COIL-')
      conn(nCtrl, qId, dPin)
      conn(nCtrl, dfId, 'A')
      conn(mainRail, dfId, 'K')
      // contact side: feed from VIN, switched net to the load (+ its flyback)
      conn(vin, relId, 'COM')
      const nSw = net(
        `net_sw_${ld}`,
        'power',
        pick(r, ['Switched Pump Power (NO side)', 'SWITCHED_12V', 'Pump Switched Power']),
      )
      conn(nSw, relId, 'NO')
      conn(nSw, loadId, loadPins[0])
      conn(gnd, loadId, loadPins[1])
      if (chance(r, 0.7)) {
        const df2 = nextId('D')
        addNode(df2, pick(r, ['diode', 'other']), '1N4007 Flyback Diode', [
          { id: 'A', label: 'Anode' },
          { id: 'K', label: 'Cathode' },
        ])
        conn(gnd, df2, 'A')
        conn(nSw, df2, 'K')
      }
      icIds.push(relId)
    } else {
      // direct MOSFET drive: load between rail and drain, flyback across load
      const nSw = net(
        `net_sw_${ld}`,
        'signal',
        pick(r, ['Motor Low Side', 'MOTOR_SW', 'Switched Load -']),
      )
      conn(vin, loadId, loadPins[0])
      conn(nSw, loadId, loadPins[1])
      conn(nSw, qId, dPin)
      const dfId = nextId('D')
      addNode(
        dfId,
        pick(r, ['diode', 'other']),
        pick(r, ['1N4007 Flyback Diode', 'Flyback Diode (across motor)']),
        [
          { id: 'A', label: 'Anode' },
          { id: 'K', label: 'Cathode' },
        ],
      )
      conn(nSw, dfId, 'A')
      conn(vin, dfId, 'K')
    }
  }

  // ── LED chains ──
  const nLeds = hasMcu ? int(r, 0, 2) : 1
  for (let l = 0; l < nLeds; l++) {
    const drive = hasMcu ? takeGpio() : null
    if (hasMcu && !drive) break
    const rId = nextId('R')
    const dId = pick(r, ['D', 'LED']) === 'D' ? nextId('D') : nextId('LED')
    addNode(
      rId,
      pick(r, ['resistor', 'passive']),
      pick(r, ['330ohm LED resistor', '1k Current Limit Resistor']),
      [{ id: '1' }, { id: '2' }],
    )
    addNode(
      dId,
      pick(r, ['led', 'passive']),
      pick(r, ['Red Status LED', 'Green LED (Power OK)', '5mm Blue LED']),
      [
        { id: 'anode', label: 'A' },
        { id: 'cathode', label: 'K' },
      ],
    )
    const nA = net(`net_led_${l}`, 'signal', pick(r, ['LED Drive', 'STATUS_LED', `LED${l}`]))
    const nB = net(`net_led_a_${l}`, 'signal', `LED${l}_A`)
    if (drive) conn(nA, mcuId, drive)
    else conn(mainRail, rId, '1')
    if (drive) conn(nA, rId, '1')
    conn(nB, rId, '2')
    conn(nB, dId, 'anode')
    conn(gnd, dId, 'cathode')
  }

  // ── Reset button + pull-up ──
  if (hasMcu && chance(r, 0.25) && gpio.length) {
    const drive = takeGpio()!
    const swId = nextId('SW')
    addNode(
      swId,
      pick(r, ['button', 'switch']),
      pick(r, ['Tactile Push Button', 'Mode Select Button']),
      [{ id: '1' }, { id: '2' }],
    )
    const rId = nextId('R')
    addNode(rId, pick(r, ['resistor', 'passive']), '10kohm pull-up resistor', [
      { id: '1' },
      { id: '2' },
    ])
    const nBtn = net('net_btn', 'signal', pick(r, ['BUTTON', 'Button Input', 'MODE_SEL']))
    conn(nBtn, mcuId, drive)
    conn(nBtn, swId, '1')
    conn(nBtn, rId, '2')
    conn(gnd, swId, '2')
    conn(mainRail, rId, '1')
  }

  // ── Decoupling caps ──
  for (const ic of icIds) {
    if (!chance(r, 0.55)) continue
    const cId = semanticIds && chance(r, 0.5) ? `C_DECOUP_${ic}` : nextId('C')
    const hintStyle = pick(r, ['refdes', 'word', 'none'])
    const hint =
      hintStyle === 'refdes'
        ? ` (${ic})`
        : hintStyle === 'word'
          ? ` (${pick(r, ['MCU', 'Sensor', 'Relay', 'Reg'])})`
          : ''
    addNode(cId, pick(r, ['capacitor', 'passive']), `100nF Decoupling Cap${hint}`, [
      { id: 'P', label: '+' },
      { id: 'N', label: '-' },
    ])
    const icRail = nets.get(mainRail)!.connections.some((c) => c.startsWith(ic + '.'))
      ? mainRail
      : rail3v3 && nets.get(rail3v3)!.connections.some((c) => c.startsWith(ic + '.'))
        ? rail3v3
        : mainRail
    conn(icRail, cId, 'P')
    conn(gnd, cId, 'N')
  }

  // ── Degenerate LLM artifacts (all seen in live regens) ──
  if (chance(r, 0.08)) {
    // I2C pull-up boilerplate with no bus device: both pins share one net (and
    // one pin also sits on the rail) — live7's invisible R2/R3.
    for (const which of ['SDA', 'SCL']) {
      const rid = nextId('R')
      addNode(rid, 'passive', `4.7kohm I2C ${which} pull-up`, [{ id: 'A' }, { id: 'B' }])
      const loop = net(
        `net_i2c_${which.toLowerCase()}_loop`,
        pick(r, ['data', 'signal']),
        `I2C ${which}`,
      )
      conn(mainRail, rid, 'A')
      conn(loop, rid, 'A')
      conn(loop, rid, 'B')
    }
  }
  if (chance(r, 0.05)) {
    // 3-pin part typed 'passive' — inline symbols can't express it
    const pid = nextId('RV')
    addNode(pid, 'passive', '10k Trimmer Potentiometer', [{ id: '1' }, { id: '2' }, { id: '3' }])
    conn(mainRail, pid, '1')
    conn(gnd, pid, '3')
    if (hasMcu) {
      const a = takeAnalog()
      if (a) {
        const nw = net('net_pot', 'signal', 'Pot Wiper')
        conn(nw, pid, '2')
        conn(nw, mcuId, a)
      }
    }
  }
  if (chance(r, 0.05)) {
    // passive with one pin on NO net at all
    const rid = nextId('R')
    addNode(rid, 'passive', '0ohm Jumper (spare)', [{ id: '1' }, { id: '2' }])
    conn(gnd, rid, '1')
  }

  // ── Programming header (should be omitted by layout) ──
  if (hasMcu && chance(r, 0.2)) {
    const hId = nextId('J')
    addNode(
      hId,
      pick(r, ['header', 'connector']),
      pick(r, ['ICSP Programming Header', 'SWD Debug Header']),
      [
        { id: '1', label: 'MISO' },
        { id: '2', label: 'VCC' },
        { id: '3', label: 'SCK' },
        { id: '4', label: 'GND' },
      ],
    )
    conn(mainRail, hId, '2')
    conn(gnd, hId, '4')
  }

  // ── Mechanical / non-electrical (should be omitted by layout) ──
  if (chance(r, 0.15)) {
    const mId = pick(r, ['TUBE1', 'ENC1', 'M_MOUNT1'])
    addNode(
      mId,
      pick(r, ['tubing', 'enclosure', 'other']),
      pick(r, ['Silicone Tubing 6mm (1m)', 'Project Enclosure (ABS)', 'Mounting Bracket Kit']),
      chance(r, 0.5) ? [] : [{ id: '1' }],
    )
  }

  // ── Fragment the VIN rail sometimes (round-9 union-find case) ──
  const netList = [...nets.values()].filter((n) => n.connections.length >= 2)
  if (chance(r, 0.3)) {
    const vinNet = netList.find((n) => n.id === 'net_vin')
    if (vinNet && vinNet.connections.length >= 3) {
      const shared = vinNet.connections[0]
      const movedConns = vinNet.connections.splice(Math.ceil(vinNet.connections.length / 2))
      netList.push({
        id: 'net_vin_b',
        type: 'power',
        label: chance(r, 0.5) ? vinNet.label : 'VIN Feed B',
        connections: [shared, ...movedConns],
      })
    }
  }

  // ── Occasional pin-part case jitter on connections (LLM sloppiness) ──
  for (const n of netList) {
    n.connections = n.connections.map((c) => {
      if (!chance(r, 0.04)) return c
      const [nid, pid] = c.split('.')
      return pid ? `${nid}.${chance(r, 0.5) ? pid.toLowerCase() : pid.toUpperCase()}` : c
    })
  }

  // ── Shuffles ──
  shuffle(r, nodes)
  for (const n of nodes) shuffle(r, n.pins)
  shuffle(r, netList)
  for (const n of netList) shuffle(r, n.connections)

  const out = { nodes, nets: netList, warnings: [], validation_errors: [] } as unknown as Netlist

  // Generator self-check: every connection must reference a real node + pin
  // (case-insensitively), or the failure would be the generator's, not layout's.
  for (const n of netList) {
    for (const c of n.connections) {
      const [nid, pid] = c.split('.')
      const node = nodes.find((nd) => nd.id === nid)
      if (!node || !node.pins.some((p) => p.id.toLowerCase() === (pid || '').toLowerCase())) {
        throw new Error(`GENERATOR-BUG: dangling connection ${c} in net ${n.id}`)
      }
    }
  }
  return out
}

// ─── Fixture mutation ─────────────────────────────────────────────────────────

const FIXTURES = [
  'demo-netlist',
  'fixture-netlist',
  'live-current',
  'live2',
  'live3',
  'live4',
  'live5',
  'live6',
  'mech-netlist',
  'regen-live',
  'repro-issues',
  'round2-netlist',
  'round3-netlist',
  'round4-netlist',
  'stress-netlist',
]
const here = fileURLToPath(new URL('.', import.meta.url))
const fixtureCache = new Map<string, Netlist>()
function loadFixture(name: string): Netlist {
  if (!fixtureCache.has(name)) {
    fixtureCache.set(name, JSON.parse(readFileSync(`${here}/${name}.json`, 'utf8')))
  }
  return JSON.parse(JSON.stringify(fixtureCache.get(name)))
}

const TYPE_SWAPS: Record<string, string[]> = {
  driver: ['relay', 'module', 'other'],
  relay: ['driver', 'module', 'other'],
  power: ['module', 'voltage_regulator', 'dcdc'],
  voltage_regulator: ['regulator', 'power', 'module'],
  regulator: ['voltage_regulator', 'ldo'],
  sensor: ['module', 'ic', 'sensor'],
  microcontroller: ['mcu'],
  mcu: ['microcontroller'],
  mosfet_n: ['transistor', 'mosfet'],
  other: ['module', 'other'],
  pump: ['other', 'actuator'],
  motor: ['other', 'actuator'],
  // 'passive' stays 'passive': retyping a "Red LED" as an explicit 'resistor'
  // changes the part's meaning, not the vocabulary — no LLM output does that.
  passive: ['passive'],
  connector: ['header', 'terminal', 'connector'],
}

function mutateNetlist(r: Rng, base: Netlist): Netlist {
  const nl: any = base
  const k = int(r, 1, 5)
  for (let m = 0; m < k; m++) {
    const op = pick(r, ['rename', 'typeswap', 'relabel', 'shuffle', 'netlabel', 'dropsides'])
    if (op === 'rename') {
      // Consistent global id rename: bump every trailing number by a fixed offset.
      const off = int(r, 1, 7)
      const ren = (id: string) => id.replace(/(\d+)$/, (d) => String(parseInt(d, 10) + off))
      const map = new Map<string, string>(nl.nodes.map((n: any) => [n.id, ren(n.id)]))
      for (const n of nl.nodes) n.id = map.get(n.id)!
      for (const net of nl.nets) {
        net.connections = net.connections.map((c: string) => {
          const [nid, ...rest] = c.split('.')
          return [map.get(nid) ?? nid, ...rest].join('.')
        })
      }
      // Half the time also update refdes hints inside labels; the other half
      // leaves them stale (realistic LLM sloppiness).
      if (chance(r, 0.5)) {
        for (const n of nl.nodes) {
          n.label = (n.label || '').replace(
            /\(([A-Za-z]{1,4}\d+)\)/g,
            (s: string, id: string) => `(${map.get(id) ?? id})`,
          )
        }
      }
    } else if (op === 'typeswap') {
      for (const n of nl.nodes) {
        const alts = TYPE_SWAPS[(n.type || '').toLowerCase()]
        if (alts && chance(r, 0.5)) n.type = pick(r, alts)
      }
    } else if (op === 'relabel') {
      for (const n of nl.nodes) {
        if (!chance(r, 0.4)) continue
        const style = pick(r, ['upper', 'title', 'paren', 'longer'])
        if (style === 'upper') n.label = (n.label || '').toUpperCase()
        else if (style === 'title')
          n.label = (n.label || '').toLowerCase().replace(/\b\w/g, (c: string) => c.toUpperCase())
        else if (style === 'paren')
          n.label = `${n.label} (${pick(r, ['rev B', '5V version', 'JLC-P/N 0402', 'through-hole'])})`
        else
          n.label = `${n.label} ${pick(r, ['Module Assembly', 'with Header Pins', '- Waterproof Probe'])}`
      }
    } else if (op === 'shuffle') {
      shuffle(r, nl.nodes)
      for (const n of nl.nodes) shuffle(r, n.pins ?? [])
      shuffle(r, nl.nets)
      for (const n of nl.nets) shuffle(r, n.connections)
    } else if (op === 'netlabel') {
      for (const n of nl.nets) {
        if (!chance(r, 0.5)) continue
        n.label = chance(r, 0.5)
          ? (n.label || n.id)
              .replace(/\s*\([^)]*\)/g, '')
              .trim()
              .toUpperCase()
              .replace(/[^A-Z0-9]+/g, '_')
              .replace(/^_|_$/g, '')
          : (n.label || n.id)
              .toLowerCase()
              .replace(/[_-]+/g, ' ')
              .replace(/\b\w/g, (c: string) => c.toUpperCase())
      }
    } else if (op === 'dropsides') {
      for (const n of nl.nodes) for (const p of n.pins ?? []) delete p.side
    }
  }
  return nl
}

// ─── Runner ───────────────────────────────────────────────────────────────────

const failDir = `${here}/fuzz-fails`
mkdirSync(failDir, { recursive: true })

const caseFor = (i: number): { name: string; netlist: Netlist } => {
  const r = mulberry32(SEED * 100003 + i)
  const useSynth = MODE === 'synth' || (MODE === 'both' && i % 2 === 0)
  if (useSynth) return { name: `synth-${i}`, netlist: synthNetlist(r) }
  const fixture = FIXTURES[Math.floor(r() * FIXTURES.length)]
  return { name: `mutate-${i}(${fixture})`, netlist: mutateNetlist(r, loadFixture(fixture)) }
}

if (ONLY !== '') {
  const { name, netlist } = caseFor(parseInt(ONLY, 10))
  console.log(`── case ${name} ──`)
  console.log(JSON.stringify(netlist, null, 1))
  const fails = hardDefects(netlist)
  console.log(fails.length ? fails.join('\n') : 'CLEAN')
  process.exit(fails.length ? 1 : 0)
}

let failures = 0
const failKinds = new Map<string, number>()
const t0 = Date.now()
for (let i = 0; i < N; i++) {
  const { name, netlist } = caseFor(i)
  let fails: string[]
  try {
    fails = hardDefects(netlist)
    if (fails.length === 0) {
      // SSR render too: layout can be clean while the render itself throws.
      try {
        renderToStaticMarkup(React.createElement(SchematicSymbols, { netlist }))
      } catch (e) {
        fails = [`RENDER-CRASH: ${(e as Error)?.message ?? e}`]
      }
    }
  } catch (e) {
    fails = [`AUDIT-CRASH: ${(e as Error)?.message ?? e}`]
  }
  if (fails.length) {
    failures++
    for (const f of fails) {
      const kind = f.split(/[ :]/)[0]
      failKinds.set(kind, (failKinds.get(kind) ?? 0) + 1)
    }
    const file = `${failDir}/${SEED}-${name.replace(/[^\w()-]/g, '_')}.json`
    writeFileSync(file, JSON.stringify({ ...netlist, _failures: fails }, null, 1))
    console.log(
      `FAIL ${name}: ${fails.length} defect(s) — ${fails.slice(0, 3).join(' | ')}${fails.length > 3 ? ' …' : ''}`,
    )
  }
}
const dt = ((Date.now() - t0) / 1000).toFixed(1)
console.log(
  `\n${N} cases (${MODE}, seed ${SEED}) in ${dt}s — ${failures} failing case(s), rate ${((failures / N) * 100).toFixed(2)}%`,
)
if (failKinds.size) {
  console.log('defect kinds:', [...failKinds.entries()].map(([k, v]) => `${k}×${v}`).join(', '))
  console.log(`repros dumped to scripts/fuzz-fails/`)
}
process.exit(failures ? 1 : 0)
