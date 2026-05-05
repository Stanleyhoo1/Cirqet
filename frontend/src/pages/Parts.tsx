import { useMemo, useState } from 'react'
import DiscoveryLayout from '../layouts/DiscoveryLayout'
import { Badge } from '../components/ui'
import { useCart } from '../cart/CartContext'
import './parts.css'

type Stock = 'in_stock' | 'low' | 'out'

interface TopPart {
  rank: number
  partNo: string
  name: string
  category: string
  supplier: string
  unitPrice: number
  stock: Stock
  selectionCount: number
}

const topParts: TopPart[] = [
  { rank: 1,  partNo: 'nRF52810-QFAA',     name: 'nRF52810 BLE SoC',        category: 'MCU',       supplier: 'Mouser',   unitPrice: 2.14, stock: 'in_stock', selectionCount: 1284 },
  { rank: 2,  partNo: 'SHT31-DIS-B',       name: 'SHT31 Temp/Humidity',     category: 'Sensor',    supplier: 'Digi-Key', unitPrice: 3.40, stock: 'in_stock', selectionCount: 1108 },
  { rank: 3,  partNo: 'MIC5504-1.8YM5',    name: 'LDO 1.8V Regulator',      category: 'Power',     supplier: 'Mouser',   unitPrice: 0.57, stock: 'in_stock', selectionCount: 982 },
  { rank: 4,  partNo: 'GRM155R71C104KA88', name: 'Decoupling Cap 100nF',    category: 'Passive',   supplier: 'Digi-Key', unitPrice: 0.08, stock: 'in_stock', selectionCount: 921 },
  { rank: 5,  partNo: 'LM2596S-5.0/NOPB',  name: 'Buck Converter 5V',       category: 'Power',     supplier: 'Digi-Key', unitPrice: 1.92, stock: 'low',      selectionCount: 803 },
  { rank: 6,  partNo: 'L298N',             name: 'Dual H-Bridge Driver',    category: 'Motor',     supplier: 'Mouser',   unitPrice: 1.84, stock: 'in_stock', selectionCount: 712 },
  { rank: 7,  partNo: 'ACS712ELCTR-05B',   name: 'Hall Current Sensor 5A',  category: 'Sensor',    supplier: 'LCSC',     unitPrice: 0.64, stock: 'in_stock', selectionCount: 658 },
  { rank: 8,  partNo: 'BK-912',            name: 'CR2032 Coin Cell Holder', category: 'Connector', supplier: 'LCSC',     unitPrice: 0.18, stock: 'in_stock', selectionCount: 540 },
  { rank: 9,  partNo: 'ESP32-WROOM-32E',   name: 'Wi-Fi/BLE Module',        category: 'Module',    supplier: 'Digi-Key', unitPrice: 4.28, stock: 'low',      selectionCount: 504 },
  { rank: 10, partNo: 'BME280',            name: 'Pressure/Humidity Sensor', category: 'Sensor',   supplier: 'Mouser',   unitPrice: 2.36, stock: 'out',      selectionCount: 488 },
]

const stockBadge = (s: Stock) => {
  if (s === 'in_stock') return <Badge variant="blue">In Stock</Badge>
  if (s === 'low') return <Badge variant="orange">Low</Badge>
  return <Badge variant="red">Out</Badge>
}

export default function Parts() {
  const { addItem } = useCart()
  const [pulsedPart, setPulsedPart] = useState<string | null>(null)

  const maxSelection = useMemo(
    () => topParts.reduce((m, p) => Math.max(m, p.selectionCount), 0),
    [],
  )

  const handleAdd = (p: TopPart) => {
    addItem({
      partNo: p.partNo,
      name: p.name,
      supplier: p.supplier,
      unitPrice: p.unitPrice,
    })
    setPulsedPart(p.partNo)
    window.setTimeout(() => {
      setPulsedPart((cur) => (cur === p.partNo ? null : cur))
    }, 1200)
  }

  return (
    <DiscoveryLayout>
      <header className="discovery-page-header">
        <p className="discovery-page-eyebrow">Top Parts</p>
        <h1 className="discovery-page-title">Most selected components across current builds.</h1>
        <p className="discovery-page-sub">
          A live leaderboard of what hardware engineers are picking right now. Click any row to add it to your cart.
        </p>
      </header>

      <section className="parts-table" aria-label="Top parts">
        <div className="parts-table-head" role="row">
          <span>Rank</span>
          <span>Part</span>
          <span>Category</span>
          <span>Supplier</span>
          <span>Price</span>
          <span>Stock</span>
          <span>Selections</span>
        </div>

        {topParts.map((p) => {
          const fillPct = (p.selectionCount / maxSelection) * 100
          return (
            <button
              key={p.partNo}
              type="button"
              className="parts-row"
              onClick={() => handleAdd(p)}
              aria-label={`Add ${p.partNo} to cart`}
            >
              <span className="parts-rank">#{p.rank}</span>
              <span className="parts-name">
                {p.partNo}
                {pulsedPart === p.partNo ? <span className="parts-row-feedback">Added ✓</span> : null}
              </span>
              <span><Badge variant="dim">{p.category}</Badge></span>
              <span className="parts-supplier">{p.supplier}</span>
              <span className="parts-price">${p.unitPrice.toFixed(2)}</span>
              <span className="parts-stock">{stockBadge(p.stock)}</span>
              <span className="parts-selection">
                <span className="parts-selection-bar" aria-hidden="true">
                  <span className="parts-selection-fill" style={{ width: `${fillPct}%` }} />
                </span>
                <span className="parts-selection-count">{p.selectionCount.toLocaleString()}</span>
              </span>
            </button>
          )
        })}
      </section>
    </DiscoveryLayout>
  )
}
