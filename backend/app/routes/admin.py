import html
import os

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from fastapi.responses import HTMLResponse
from sqlalchemy import MetaData, inspect, select
from sqlalchemy.orm import Session

from app.config import ADMIN_API_KEY, ADMIN_DASHBOARD_TOKEN, DB_VIEWER_PAGE_SIZE
from app.database import engine, get_db
from app.models import WaitlistEntry

router = APIRouter(prefix="/admin", tags=["admin"])

dashboard_router = APIRouter(prefix=f"/_int/{ADMIN_DASHBOARD_TOKEN}", include_in_schema=False)


def _require_admin_key(x_admin_key: str = Header(...)) -> None:
    expected_key = os.getenv("ADMIN_API_KEY", "").strip()
    if expected_key and x_admin_key != expected_key:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid admin key.")


def _require_admin_key_flexible(
    x_admin_key: str | None = Header(default=None),
    key: str | None = Query(default=None),
) -> None:
    expected_key = os.getenv("ADMIN_API_KEY", "").strip()
    provided = x_admin_key or key
    if expected_key and provided != expected_key:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found.")


@router.get("/tables")
def list_tables(db: Session = Depends(get_db), _: None = Depends(_require_admin_key)):
    inspector = inspect(engine)
    table_names = inspector.get_table_names()
    return {"tables": table_names}


@router.get("/tables/{table_name}")
def get_table_rows(
    table_name: str,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=DB_VIEWER_PAGE_SIZE, ge=1, le=200),
    db: Session = Depends(get_db),
    _: None = Depends(_require_admin_key),
):
    inspector = inspect(engine)
    if table_name not in inspector.get_table_names():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Table not found.")

    metadata = MetaData()
    metadata.reflect(bind=engine, only=[table_name])
    table = metadata.tables[table_name]

    offset = (page - 1) * page_size
    result_rows = db.execute(select(table).limit(page_size).offset(offset)).mappings().all()
    column_names = [column.name for column in table.columns]

    safe_rows = []
    for row in result_rows:
        row_dict = dict(row)
        for key, value in row_dict.items():
            # Handle pgvector/numpy arrays
            if hasattr(value, "tolist"):
                value = value.tolist()
            # Truncate large lists/vectors so we don't return 1536 floats per row
            if isinstance(value, list) and len(value) > 10:
                row_dict[key] = f"[{len(value)} items...]"
            else:
                row_dict[key] = value
        safe_rows.append(row_dict)

    return {
        "table": table_name,
        "columns": column_names,
        "rows": safe_rows,
        "page": page,
        "page_size": page_size,
        "has_next": len(result_rows) == page_size,
    }


@router.get("/waitlist")
def list_waitlist(
    db: Session = Depends(get_db),
    _: None = Depends(_require_admin_key),
):
    entries = db.query(WaitlistEntry).order_by(WaitlistEntry.created_at.desc()).all()
    return [{"email": e.email, "signed_up": e.created_at.isoformat()} for e in entries]


def _esc(value) -> str:
    if value is None:
        return ""
    return html.escape(str(value))


def _fmt_price(value) -> str:
    if value is None:
        return "—"
    try:
        return f"${float(value):,.4f}"
    except (TypeError, ValueError):
        return _esc(value)


def _fmt_int(value) -> str:
    if value is None:
        return "—"
    try:
        return f"{int(value):,}"
    except (TypeError, ValueError):
        return _esc(value)


def _fmt_stock(value) -> str:
    """Render stock_qty. DigiKey/Element14 return negative sentinels for
    non-stocked / discontinued parts — surface that visibly instead of as a
    misleading negative number."""
    if value is None:
        return "<span class='dim'>—</span>"
    try:
        n = int(value)
    except (TypeError, ValueError):
        return _esc(value)
    if n < 0:
        return "<span class='pill pill-warn' title='Supplier reported a negative stock sentinel — usually means non-stocked, discontinued, or back-ordered'>non-stocked</span>"
    if n == 0:
        return "<span class='pill pill-warn'>out of stock</span>"
    return f"{n:,}"


def _fmt_dt(value) -> str:
    if value is None:
        return ""
    try:
        return value.strftime("%Y-%m-%d %H:%M UTC")
    except AttributeError:
        return _esc(value)


def _render_components_html(
    components: list[dict],
    listings_by_cid: dict[str, list[dict]],
    specs_by_cid: dict[str, list[dict]],
    *,
    total: int,
    page: int,
    page_size: int,
    query: str,
    base_path: str,
    key: str | None,
    suppliers_all: list[str],
    manufacturers_all: list[str],
    categories_all: list[str],
    suppliers_active: set[str],
    manufacturers_active: set[str],
    categories_active: set[str],
    in_stock_only: bool,
) -> str:
    from urllib.parse import quote_plus

    pages = max(1, (total + page_size - 1) // page_size)
    active_filter_count = (
        len(suppliers_active) + len(manufacturers_active)
        + len(categories_active) + (1 if in_stock_only else 0)
    )

    def page_url(p: int) -> str:
        params = [f"page={p}", f"page_size={page_size}"]
        if query:
            params.append(f"q={quote_plus(query)}")
        for v in suppliers_active:
            params.append(f"supplier={quote_plus(v)}")
        for v in manufacturers_active:
            params.append(f"manufacturer={quote_plus(v)}")
        for v in categories_active:
            params.append(f"category={quote_plus(v)}")
        if in_stock_only:
            params.append("in_stock=1")
        if key:
            params.append(f"key={quote_plus(key)}")
        return f"{base_path}?" + "&amp;".join(params)

    def checkbox_group(name: str, options: list[str], active: set[str]) -> str:
        if not options:
            return "<p class='empty'>none</p>"
        items = "".join(
            f"<label class='check'>"
            f"<input type='checkbox' name='{name}' value='{html.escape(o, quote=True)}'"
            f"{' checked' if o in active else ''}>"
            f"<span>{_esc(o)}</span>"
            f"</label>"
            for o in options
        )
        return f"<div class='check-list'>{items}</div>"

    cards: list[str] = []
    for c in components:
        cid = str(c["id"])
        listings = listings_by_cid.get(cid, [])
        specs = specs_by_cid.get(cid, [])

        def listing_links(l: dict) -> str:
            parts = []
            if l.get("product_url"):
                parts.append(
                    f"<a href='{_esc(l['product_url'])}' target='_blank' rel='noopener' "
                    f"title='Open product page on supplier site'>buy ↗</a>"
                )
            if l.get("image_url"):
                parts.append(
                    f"<a href='{_esc(l['image_url'])}' target='_blank' rel='noopener' "
                    f"title='Open supplier product image' class='dim'>img</a>"
                )
            return " · ".join(parts) if parts else "<span class='dim'>—</span>"

        listings_rows = "".join(
            f"<tr>"
            f"<td>{_esc(l.get('supplier'))}</td>"
            f"<td><code>{_esc(l.get('supplier_pn'))}</code></td>"
            f"<td class='num'>{_fmt_price(l.get('unit_price'))}</td>"
            f"<td class='num'>{_fmt_stock(l.get('stock_qty'))}</td>"
            f"<td class='num'>{_fmt_int(l.get('min_order_qty'))}</td>"
            f"<td class='num'>{_fmt_int(l.get('lead_time_days'))}</td>"
            f"<td>{listing_links(l)}</td>"
            f"<td class='dim'>{_fmt_dt(l.get('last_synced_at'))}</td>"
            f"</tr>"
            for l in listings
        )
        listings_table = (
            f"<table class='listings'>"
            f"<thead><tr>"
            f"<th>Supplier</th><th>Supplier PN</th><th class='num'>Unit Price</th>"
            f"<th class='num'>Stock</th><th class='num'>MOQ</th>"
            f"<th class='num'>Lead Time (d)</th><th>Links</th><th>Last Synced</th>"
            f"</tr></thead><tbody>{listings_rows}</tbody></table>"
            if listings else "<p class='empty'>No supplier listings.</p>"
        )

        specs_html = "".join(
            f"<span class='spec'><strong>{_esc(s.get('key'))}:</strong> "
            f"{_esc(s.get('value'))}{' ' + _esc(s.get('unit')) if s.get('unit') else ''}</span>"
            for s in specs
        )
        specs_block = (
            f"<div class='specs'>{specs_html}</div>"
            if specs else "<p class='empty'>No specs.</p>"
        )

        datasheet = c.get("datasheet_url")
        datasheet_link = (
            f"<a href='{_esc(datasheet)}' target='_blank' rel='noopener'>datasheet</a>"
            if datasheet else "<span class='dim'>no datasheet</span>"
        )

        image_url = next(
            (l["image_url"] for l in listings if l.get("image_url")),
            None,
        )
        thumb = (
            f"<a class='thumb' href='{_esc(image_url)}' target='_blank' rel='noopener'>"
            f"<img src='{_esc(image_url)}' alt='{_esc(c.get('mpn') or '')}' loading='lazy'"
            f" referrerpolicy='no-referrer'></a>"
            if image_url else ""
        )

        embedding_pill = (
            "<span class='pill' title='Has a vector embedding — searchable via semantic search'>embedded</span>"
            if c.get("has_embedding")
            else "<span class='pill pill-warn' title='No vector embedding yet — run ingestion.embed to populate'>no embedding</span>"
        )
        norm_line = (
            f"norm <code>{_esc(c.get('mpn_norm') or '∅')}</code> "
            f"/ <code>{_esc(c.get('manufacturer_norm') or '∅')}</code>"
        )

        cards.append(
            f"""
            <article class='card{' has-thumb' if image_url else ''}'>
              {thumb}
              <div class='card-body'>
                <header>
                  <h2>{_esc(c.get('mpn'))} <span class='mfr'>· {_esc(c.get('manufacturer'))}</span></h2>
                  <div class='meta'>
                    <span class='pill'>{_esc(c.get('category') or 'uncategorized')}</span>
                    {datasheet_link}
                    {embedding_pill}
                    <span class='dim'>id {_esc(cid)}</span>
                  </div>
                </header>
                <p class='desc'>{_esc(c.get('description') or '')}</p>
                <section>
                  <h3>Supplier Listings <span class='count'>({len(listings)})</span></h3>
                  {listings_table}
                </section>
                <section>
                  <h3>Specs <span class='count'>({len(specs)})</span></h3>
                  {specs_block}
                </section>
                <footer class='dim'>
                  {norm_line}
                  · created {_fmt_dt(c.get('created_at'))}
                  · updated {_fmt_dt(c.get('updated_at'))}
                </footer>
              </div>
            </article>
            """
        )

    prev_link = f"<a href='{page_url(page-1)}'>← prev</a>" if page > 1 else "<span class='dim'>← prev</span>"
    next_link = f"<a href='{page_url(page+1)}'>next →</a>" if page < pages else "<span class='dim'>next →</span>"
    page_input = (
        f"<input type='number' name='page' min='1' max='{pages}' value='{page}' "
        f"class='page-goto' title='Type a page number and press Enter' "
        f"aria-label='Page number'> / {pages}"
    )

    q_val = html.escape(query, quote=True)
    key_input = (
        f"<input type='hidden' name='key' value='{html.escape(key, quote=True)}'>"
        if key else ""
    )
    page_size_val = html.escape(str(page_size), quote=True)

    suppliers_checkboxes = checkbox_group("supplier", suppliers_all, suppliers_active)
    manufacturers_checkboxes = checkbox_group("manufacturer", manufacturers_all, manufacturers_active)
    categories_checkboxes = checkbox_group("category", categories_all, categories_active)
    in_stock_checked = " checked" if in_stock_only else ""
    filter_badge = (
        f" <span class='badge'>{active_filter_count}</span>"
        if active_filter_count else ""
    )
    clear_url = (
        f"{base_path}?key={quote_plus(key)}" if key else base_path
    )

    return f"""<!doctype html>
<html lang='en'>
<head>
<meta charset='utf-8'>
<title>Cirqet · Component Ingestions</title>
<meta name='viewport' content='width=device-width,initial-scale=1'>
<meta name='robots' content='noindex,nofollow'>
<style>
  :root {{
    --bg: #07070f; --panel: #11111c; --border: #21212f;
    --text: #e6e6f0; --dim: #8b8ba3; --accent: #6366f1;
  }}
  * {{ box-sizing: border-box; }}
  body {{ margin: 0; background: var(--bg); color: var(--text);
    font: 14px/1.5 'Inter', system-ui, -apple-system, sans-serif; }}
  code, .mono {{ font-family: 'JetBrains Mono', ui-monospace, monospace; }}
  header.top {{ position: sticky; top: 0; z-index: 10;
    background: rgba(7,7,15,0.92); border-bottom: 1px solid var(--border);
    padding: 16px 24px; backdrop-filter: blur(8px); }}
  header.top h1 {{ margin: 0 0 8px; font-size: 18px; letter-spacing: -0.01em; }}
  .toolbar {{ display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }}
  .toolbar form {{ display: flex; gap: 8px; flex: 1; min-width: 240px; }}
  .toolbar input[type=text], .toolbar input[type=number] {{
    background: var(--panel); border: 1px solid var(--border); color: var(--text);
    padding: 6px 10px; border-radius: 6px; font: inherit; }}
  .toolbar input[type=text] {{ flex: 1; }}
  .toolbar button {{ background: var(--accent); border: 0; color: white;
    padding: 6px 14px; border-radius: 6px; font: inherit; cursor: pointer; }}
  .toolbar .stats {{ color: var(--dim); }}
  .toolbar .nav {{ display: inline-flex; align-items: center; gap: 8px; color: var(--dim); }}
  .toolbar .nav a {{ color: var(--accent); text-decoration: none; }}
  .toolbar .nav span.dim {{ color: var(--dim); }}
  .page-goto {{ width: 56px; background: var(--panel); border: 1px solid var(--border);
    color: var(--text); padding: 4px 8px; border-radius: 6px;
    font: inherit; text-align: center; }}
  main {{ max-width: 1200px; margin: 0 auto; padding: 24px; display: grid; gap: 16px; }}
  .card {{ background: var(--panel); border: 1px solid var(--border);
    border-radius: 10px; padding: 18px 20px; }}
  .card.has-thumb {{ display: grid; grid-template-columns: 120px 1fr; gap: 18px; align-items: start; }}
  .card .thumb {{ display: block; background: white; border-radius: 8px;
    overflow: hidden; aspect-ratio: 1; }}
  .card .thumb img {{ width: 100%; height: 100%; object-fit: contain;
    padding: 6px; box-sizing: border-box; }}
  .card-body {{ min-width: 0; }}
  .card header {{ display: flex; flex-direction: column; gap: 6px; margin-bottom: 8px; }}
  .card h2 {{ margin: 0; font-size: 16px; letter-spacing: -0.005em; }}
  .card h2 .mfr {{ color: var(--dim); font-weight: 400; }}
  .card h3 {{ margin: 14px 0 6px; font-size: 12px; text-transform: uppercase;
    letter-spacing: 0.08em; color: var(--dim); }}
  .card h3 .count {{ color: var(--dim); font-weight: 400; }}
  .meta {{ display: flex; flex-wrap: wrap; gap: 10px; align-items: center; font-size: 12px; }}
  .pill {{ background: rgba(99,102,241,0.15); color: var(--accent);
    padding: 2px 8px; border-radius: 999px; font-size: 11px; }}
  .pill-warn {{ background: rgba(234,179,8,0.15); color: #facc15; }}
  details.filters {{ position: relative; }}
  details.filters > summary {{ list-style: none; cursor: pointer;
    background: var(--panel); border: 1px solid var(--border); color: var(--text);
    padding: 6px 12px; border-radius: 6px; font: inherit; user-select: none; }}
  details.filters > summary::-webkit-details-marker {{ display: none; }}
  details.filters > summary .badge {{ background: var(--accent); color: white;
    border-radius: 999px; padding: 0 6px; margin-left: 6px; font-size: 11px; }}
  details.filters[open] > summary {{ border-color: var(--accent); }}
  .filter-panel {{ position: absolute; top: calc(100% + 6px); right: 0;
    background: var(--panel); border: 1px solid var(--border); border-radius: 10px;
    padding: 16px; min-width: 560px; max-width: 90vw; z-index: 20;
    box-shadow: 0 12px 32px rgba(0,0,0,0.4); }}
  .filter-grid {{ display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 16px; }}
  .filter-grid h4 {{ margin: 0 0 8px; font-size: 11px; text-transform: uppercase;
    letter-spacing: 0.08em; color: var(--dim); }}
  .check-list {{ max-height: 220px; overflow: auto; display: flex;
    flex-direction: column; gap: 4px; padding-right: 4px; }}
  .check-list::-webkit-scrollbar {{ width: 6px; }}
  .check-list::-webkit-scrollbar-thumb {{ background: var(--border); border-radius: 3px; }}
  .check {{ display: flex; align-items: center; gap: 8px; font-size: 12px;
    cursor: pointer; padding: 2px 0; }}
  .check input {{ accent-color: var(--accent); }}
  .filter-actions {{ display: flex; justify-content: space-between; align-items: center;
    margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border); gap: 12px; }}
  .filter-actions .toggle {{ display: flex; align-items: center; gap: 8px; font-size: 13px; }}
  .filter-actions .btns {{ display: flex; gap: 8px; }}
  .btn-secondary {{ background: transparent; color: var(--dim);
    border: 1px solid var(--border); padding: 6px 12px; border-radius: 6px;
    font: inherit; cursor: pointer; text-decoration: none; }}
  .btn-secondary:hover {{ color: var(--text); border-color: var(--accent); }}
  .desc {{ margin: 6px 0 0; color: #c8c8d8; }}
  .dim {{ color: var(--dim); }}
  table.listings {{ width: 100%; border-collapse: collapse; font-size: 13px; }}
  table.listings th, table.listings td {{
    padding: 6px 8px; border-bottom: 1px solid var(--border); text-align: left; }}
  table.listings th {{ color: var(--dim); font-weight: 500; font-size: 11px;
    text-transform: uppercase; letter-spacing: 0.05em; }}
  table.listings .num {{ text-align: right; font-family: 'JetBrains Mono', monospace; }}
  .specs {{ display: flex; flex-wrap: wrap; gap: 8px 16px; }}
  .specs .spec {{ font-size: 12px; }}
  .specs .spec strong {{ color: var(--dim); font-weight: 500; }}
  .empty {{ color: var(--dim); margin: 4px 0; font-size: 12px; }}
  .card footer {{ margin-top: 12px; font-size: 11px; }}
  a {{ color: var(--accent); }}
</style>
</head>
<body>
<header class='top'>
  <h1>Component Ingestions</h1>
  <form method='get' action='{base_path}' class='toolbar'>
    <input type='text' name='q' placeholder='Search mpn / manufacturer / description'
      value='{q_val}' autocomplete='off'>
    <input type='number' name='page_size' min='1' max='200' value='{page_size_val}'
      style='width:80px' title='Results per page'>
    {key_input}
    <details class='filters'>
      <summary>Filters{filter_badge}</summary>
      <div class='filter-panel'>
        <div class='filter-grid'>
          <div>
            <h4>Supplier</h4>
            {suppliers_checkboxes}
          </div>
          <div>
            <h4>Manufacturer</h4>
            {manufacturers_checkboxes}
          </div>
          <div>
            <h4>Category</h4>
            {categories_checkboxes}
          </div>
        </div>
        <div class='filter-actions'>
          <label class='toggle'>
            <input type='checkbox' name='in_stock' value='1'{in_stock_checked}>
            <span>In stock only</span>
          </label>
          <div class='btns'>
            <a class='btn-secondary' href='{clear_url}'>Clear</a>
            <button type='submit'>Apply</button>
          </div>
        </div>
      </div>
    </details>
    <button type='submit'>Search</button>
    <span class='stats'>{total:,} components</span>
    <span class='nav'>{prev_link} {page_input} {next_link}</span>
  </form>
</header>
<main>
  {''.join(cards) if cards else "<p class='empty' style='text-align:center;padding:48px'>No components found.</p>"}
</main>
<script>
  // When a search/filter changes, jump back to page 1. The page-jump input is
  // the one exception — pressing Enter there should honor the typed value.
  document.querySelector('form.toolbar')?.addEventListener('submit', function (e) {{
    var pageInput = this.querySelector('input[name="page"]');
    if (!pageInput) return;
    var fromPageInput = document.activeElement === pageInput
      || (e.submitter && e.submitter.dataset && e.submitter.dataset.keepPage);
    if (!fromPageInput) pageInput.value = '1';
  }});
</script>
</body>
</html>"""


@dashboard_router.get("/components", response_class=HTMLResponse)
async def components_dashboard(
    request: Request,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=200),
    q: str = Query(default=""),
    supplier: list[str] = Query(default=[]),
    manufacturer: list[str] = Query(default=[]),
    category: list[str] = Query(default=[]),
    in_stock: int = Query(default=0),
    key: str | None = Query(default=None),
    _: None = Depends(_require_admin_key_flexible),
):
    pool = request.app.state.pool
    offset = (page - 1) * page_size
    q_clean = q.strip()
    in_stock_only = bool(in_stock)

    where: list[str] = []
    params: list = []

    if q_clean:
        params.append(f"%{q_clean}%")
        where.append(
            f"(c.mpn ILIKE ${len(params)} OR c.manufacturer ILIKE ${len(params)} "
            f"OR coalesce(c.description, '') ILIKE ${len(params)})"
        )

    if manufacturer:
        params.append(manufacturer)
        where.append(f"c.manufacturer = ANY(${len(params)}::text[])")

    if category:
        params.append(category)
        where.append(f"c.category = ANY(${len(params)}::text[])")

    if supplier or in_stock_only:
        sub: list[str] = ["sl.component_id = c.id"]
        if supplier:
            params.append(supplier)
            sub.append(f"sl.supplier = ANY(${len(params)}::text[])")
        if in_stock_only:
            sub.append("sl.stock_qty > 0")
        where.append(
            f"EXISTS (SELECT 1 FROM supplier_listings sl WHERE {' AND '.join(sub)})"
        )

    where_sql = ("WHERE " + " AND ".join(where)) if where else ""
    count_sql = f"SELECT count(*) AS n FROM components c {where_sql}"
    list_sql = (
        f"SELECT c.id, c.mpn, c.manufacturer, c.mpn_norm, c.manufacturer_norm, "
        f"c.description, c.category, c.datasheet_url, "
        f"c.created_at, c.updated_at, c.embedding IS NOT NULL AS has_embedding "
        f"FROM components c {where_sql} "
        f"ORDER BY c.updated_at DESC NULLS LAST, c.created_at DESC "
        f"LIMIT ${len(params)+1} OFFSET ${len(params)+2}"
    )

    async with pool.acquire() as conn:
        total = await conn.fetchval(count_sql, *params)
        comp_rows = await conn.fetch(list_sql, *params, page_size, offset)
        component_ids = [r["id"] for r in comp_rows]

        suppliers_all = [
            r["supplier"] for r in await conn.fetch(
                "SELECT DISTINCT supplier FROM supplier_listings "
                "WHERE supplier IS NOT NULL ORDER BY supplier"
            )
        ]
        manufacturers_all = [
            r["manufacturer"] for r in await conn.fetch(
                "SELECT DISTINCT manufacturer FROM components "
                "WHERE manufacturer IS NOT NULL AND manufacturer <> '' "
                "ORDER BY manufacturer"
            )
        ]
        categories_all = [
            r["category"] for r in await conn.fetch(
                "SELECT DISTINCT category FROM components "
                "WHERE category IS NOT NULL AND category <> '' ORDER BY category"
            )
        ]

        listings_by_cid: dict[str, list[dict]] = {}
        specs_by_cid: dict[str, list[dict]] = {}
        if component_ids:
            listing_rows = await conn.fetch(
                "SELECT component_id, supplier, supplier_pn, unit_price, stock_qty, "
                "min_order_qty, lead_time_days, image_url, product_url, last_synced_at "
                "FROM supplier_listings WHERE component_id = ANY($1::uuid[]) "
                "ORDER BY supplier, supplier_pn",
                component_ids,
            )
            for r in listing_rows:
                listings_by_cid.setdefault(str(r["component_id"]), []).append(dict(r))

            spec_rows = await conn.fetch(
                "SELECT component_id, key, value, unit FROM component_specs "
                "WHERE component_id = ANY($1::uuid[]) ORDER BY key",
                component_ids,
            )
            for r in spec_rows:
                specs_by_cid.setdefault(str(r["component_id"]), []).append(dict(r))

    components = [dict(r) for r in comp_rows]
    base_path = f"/_int/{ADMIN_DASHBOARD_TOKEN}/components"
    body = _render_components_html(
        components, listings_by_cid, specs_by_cid,
        total=total or 0, page=page, page_size=page_size,
        query=q_clean, base_path=base_path, key=key,
        suppliers_all=suppliers_all,
        manufacturers_all=manufacturers_all,
        categories_all=categories_all,
        suppliers_active=set(supplier),
        manufacturers_active=set(manufacturer),
        categories_active=set(category),
        in_stock_only=in_stock_only,
    )
    return HTMLResponse(content=body)
