/** The three sheets of the exploded assembly. Stacked when --p = 0,
 *  separated when --p = 1 (transforms live in explodedView.css).
 *  Layer content mirrors the three product steps:
 *    top    — the spec you type (silkscreen print)
 *    mid    — the board being populated (ranked matches)
 *    bottom — the BOM sheet that comes out
 *  Board-vocabulary colors (--board-*) are sanctioned for this file. */

const SPEC_LINES = [
  { prompt: true, text: 'solar weather station' },
  { prompt: false, text: 'outdoor · battery + solar' },
  { prompt: false, text: 'temp / humidity / pressure' },
  { prompt: false, text: 'wi-fi upload · e-ink readout' },
]

const PCB_PARTS = [
  { refdes: 'U1', name: 'ESP32-S3', step: 0 },
  { refdes: 'U2', name: 'BME280', step: 1 },
  { refdes: 'PS1', name: 'TP4056', step: 1 },
  { refdes: 'DS1', name: 'E-INK', step: 2 },
]

const BOM_ROWS = [
  { refdes: 'U1', mpn: 'ESP32-S3-WROOM-1', price: '$4.20' },
  { refdes: 'U2', mpn: 'BME280', price: '$3.85' },
  { refdes: 'PS1', mpn: 'TP4056', price: '$0.92' },
  { refdes: 'DS1', mpn: 'GDEY029T94', price: '$8.10' },
]

export default function ExplodedLayers() {
  return (
    <div className="exploded-layers" aria-hidden="true">
      <div className="exploded-layer exploded-layer--top">
        <span className="exploded-sheet-tag">SPEC.TXT</span>
        {SPEC_LINES.map((l) => (
          <span key={l.text} className={l.prompt ? 'exploded-spec-line exploded-spec-line--prompt' : 'exploded-spec-line'}>
            {l.prompt ? '> ' : '- '}
            {l.text}
          </span>
        ))}
      </div>

      <div className="exploded-layer exploded-layer--mid">
        <span className="exploded-pcb-refdes">PCB1</span>
        <div className="exploded-pcb-parts">
          {PCB_PARTS.map((p) => (
            <span key={p.refdes} className="exploded-pcb-part" data-part-step={p.step}>
              <span className="exploded-pcb-part-name">{p.name}</span>
            </span>
          ))}
        </div>
        <span className="exploded-pcb-led" />
      </div>

      <div className="exploded-layer exploded-layer--bottom">
        <span className="exploded-sheet-tag exploded-sheet-tag--bom">BOM.CSV</span>
        <table className="exploded-bom">
          <tbody>
            {BOM_ROWS.map((r) => (
              <tr key={r.refdes}>
                <td>{r.refdes}</td>
                <td>{r.mpn}</td>
                <td>{r.price}</td>
              </tr>
            ))}
            <tr className="exploded-bom-total">
              <td colSpan={2}>4 parts · 3 suppliers · in stock</td>
              <td>$17.07</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}
