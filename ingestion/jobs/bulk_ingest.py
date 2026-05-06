import argparse
import asyncio
import logging

from ingestion import db
from ingestion.sources import adafruit, digikey, element14, lcsc, mouser, pololu, seeed, sparkfun, tme

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger(__name__)

_BATCH_SIZE = 50
_RATE_LIMIT_SLEEP = 0.3
_LOG_EVERY = 50


def _category_matches(component: dict, allowed_keywords: list[str]) -> bool:
    if not allowed_keywords:
        return True
    haystack = " ".join(
        str(component.get(field) or "")
        for field in ("category", "description", "mpn")
    ).lower()
    return any(k.lower() in haystack for k in allowed_keywords)


async def ingest_digikey_category(pool, category_id: str, target: int = 300) -> None:
    token = await digikey.fetch_oauth_token()
    offset = 0
    total = 0
    while total < target:
        batch = await digikey.search_by_category(category_id, offset, _BATCH_SIZE, token)
        if not batch:
            break
        for raw in batch:
            normalized = digikey.normalize(raw)
            if not normalized.get("mpn"):
                continue
            await db.save_component(pool, normalized)
            total += 1
            if total % _LOG_EVERY == 0:
                log.info("digikey category=%s saved %d", category_id, total)
            if total >= target:
                break
        offset += _BATCH_SIZE
        await asyncio.sleep(_RATE_LIMIT_SLEEP)
    log.info("digikey category=%s done — %d", category_id, total)


async def ingest_digikey_keyword(
    pool, keyword: str, target: int = 300, category_filters: list[str] | None = None
) -> None:
    filters = category_filters if category_filters is not None else [keyword]
    token = await digikey.fetch_oauth_token()
    offset = 0
    total = 0
    empty_pages = 0
    seen_keys: set[tuple[str, str]] = set()
    while total < target and empty_pages < 3:
        batch = await digikey.search_by_keyword(keyword, offset, _BATCH_SIZE, token)
        if not batch:
            empty_pages += 1
            offset += _BATCH_SIZE
            await asyncio.sleep(_RATE_LIMIT_SLEEP)
            continue
        empty_pages = 0
        added_in_page = 0
        for raw in batch:
            normalized = digikey.normalize(raw)
            mpn = normalized.get("mpn")
            mfr = normalized.get("manufacturer")
            if not mpn or not mfr:
                continue
            if not _category_matches(normalized, filters):
                continue
            key = (mpn, mfr)
            if key in seen_keys:
                continue
            seen_keys.add(key)
            await db.save_component(pool, normalized)
            total += 1
            added_in_page += 1
            if total % _LOG_EVERY == 0:
                log.info("digikey keyword=%s saved %d", keyword, total)
            if total >= target:
                break
        offset += _BATCH_SIZE
        if added_in_page == 0:
            empty_pages += 1
        await asyncio.sleep(_RATE_LIMIT_SLEEP)
    log.info("digikey keyword=%s done — %d (target %d)", keyword, total, target)


async def _ingest_keyword_source(
    pool,
    source_name: str,
    source_module,
    keyword: str,
    target: int,
    category_filters: list[str],
    page_size: int,
    per_page_sleep: float = _RATE_LIMIT_SLEEP,
) -> None:
    offset = 0
    total = 0
    empty_pages = 0
    seen_keys: set[tuple[str, str]] = set()

    while total < target and empty_pages < 3:
        batch = await source_module.search_by_keyword(keyword, offset, page_size)
        if not batch:
            empty_pages += 1
            offset += page_size
            await asyncio.sleep(per_page_sleep)
            continue
        empty_pages = 0
        added_in_page = 0
        for raw in batch:
            normalized = source_module.normalize(raw)
            mpn = normalized.get("mpn")
            mfr = normalized.get("manufacturer")
            if not mpn or not mfr:
                continue
            if not _category_matches(normalized, category_filters):
                continue
            key = (mpn, mfr)
            if key in seen_keys:
                continue
            seen_keys.add(key)
            await db.save_component(pool, normalized)
            total += 1
            added_in_page += 1
            if total % _LOG_EVERY == 0:
                log.info("%s keyword=%s saved %d", source_name, keyword, total)
            if total >= target:
                break
        offset += page_size
        if added_in_page == 0:
            empty_pages += 1
        await asyncio.sleep(per_page_sleep)
    log.info("%s keyword=%s done — %d (target %d)", source_name, keyword, total, target)


async def ingest_mouser_keyword(pool, keyword: str, target: int = 300) -> None:
    filters = ["capacitor"] if "capacitor" in keyword.lower() else (
        ["resistor"] if "resistor" in keyword.lower() else []
    )
    await _ingest_keyword_source(
        pool, "mouser", mouser, keyword, target, filters, page_size=50,
        per_page_sleep=2.0,
    )


async def ingest_element14_keyword(pool, keyword: str, target: int = 300) -> None:
    filters = ["capacitor"] if "capacitor" in keyword.lower() else (
        ["resistor"] if "resistor" in keyword.lower() else []
    )
    await _ingest_keyword_source(
        pool, "element14", element14, keyword, target, filters, page_size=100
    )


async def ingest_pololu_catalog(pool, target: int | None = None) -> None:
    """Pololu catalog via JSON:API v2. target acts as a cap;
    target=None (or 0) means ingest everything."""
    log.info("pololu: fetching catalog")
    products, included_index = await pololu.fetch_all_products()
    log.info(
        "pololu: %d products fetched, %d related entities",
        len(products), len(included_index),
    )

    total = 0
    skipped_not_for_sale = 0
    cap = target if target and target > 0 else None
    for raw in products:
        normalized = pololu.normalize(raw, included_index)
        if normalized is None:
            skipped_not_for_sale += 1
            continue
        if not normalized.get("mpn") or not normalized.get("manufacturer"):
            continue
        await db.save_component(pool, normalized)
        total += 1
        if total % _LOG_EVERY == 0:
            log.info("pololu saved %d", total)
        if cap and total >= cap:
            break
    log.info(
        "pololu done — %d (skipped %d not-for-sale)",
        total, skipped_not_for_sale,
    )


async def ingest_seeed_catalog(pool, target: int | None = None) -> None:
    """Seeed Studio catalog via Magento 2 GraphQL. target acts as a cap;
    target=None (or 0) means ingest everything."""
    log.info("seeed: fetching catalog")
    products = await seeed.fetch_all_products()
    log.info("seeed: %d products fetched", len(products))

    total = 0
    cap = target if target and target > 0 else None
    for raw in products:
        normalized = seeed.normalize(raw)
        if not normalized.get("mpn") or not normalized.get("manufacturer"):
            continue
        await db.save_component(pool, normalized)
        total += 1
        if total % _LOG_EVERY == 0:
            log.info("seeed saved %d", total)
        if cap and total >= cap:
            break
    log.info("seeed done — %d", total)


async def ingest_sparkfun_catalog(pool, target: int | None = None) -> None:
    """SparkFun returns the full catalog via a paginated GraphQL call. target
    is treated as a cap; target=None (or 0) means ingest everything.
    """
    log.info("sparkfun: fetching catalog and manufacturer map")
    products = await sparkfun.fetch_all_products()
    try:
        manufacturer_map = await sparkfun.fetch_manufacturer_map()
    except Exception:
        log.exception("sparkfun: manufacturer map fetch failed; defaulting to SparkFun")
        manufacturer_map = {}

    log.info(
        "sparkfun: %d products fetched, %d manufacturers mapped",
        len(products), len(manufacturer_map),
    )

    total = 0
    cap = target if target and target > 0 else None
    for raw in products:
        normalized = sparkfun.normalize(raw, manufacturer_map)
        if not normalized.get("mpn") or not normalized.get("manufacturer"):
            continue
        await db.save_component(pool, normalized)
        total += 1
        if total % _LOG_EVERY == 0:
            log.info("sparkfun saved %d", total)
        if cap and total >= cap:
            break
    log.info("sparkfun done — %d", total)


async def ingest_adafruit_catalog(pool, target: int | None = None) -> None:
    """Adafruit returns the full catalog in one call, so target is treated as a cap.
    target=None (or 0) means ingest everything.
    """
    log.info("adafruit: fetching catalog and category map")
    products = await adafruit.fetch_all_products()
    try:
        category_map = await adafruit.fetch_category_map()
    except Exception:
        log.exception("adafruit: category map fetch failed; proceeding without categories")
        category_map = {}

    log.info("adafruit: %d products fetched, %d mapped to categories",
             len(products), len(category_map))

    total = 0
    cap = target if target and target > 0 else None
    for raw in products:
        normalized = adafruit.normalize(raw, category_map)
        if not normalized.get("mpn") or not normalized.get("manufacturer"):
            continue
        await db.save_component(pool, normalized)
        total += 1
        if total % _LOG_EVERY == 0:
            log.info("adafruit saved %d", total)
        if cap and total >= cap:
            break
    log.info("adafruit done — %d", total)


async def ingest_lcsc_keyword(pool, keyword: str, target: int = 300) -> None:
    # LCSC pagination via query params doesn't work, so we only fetch the first page manually.
    # This prevents the generic loop from wasting time retrying on duplicate pages.
    try:
        batch = await lcsc.search_by_keyword(keyword, 0, 50)
        total = 0
        for raw in batch:
            normalized = lcsc.normalize(raw)
            if normalized.get("mpn") and normalized.get("manufacturer"):
                await db.save_component(pool, normalized)
                total += 1
        log.info("lcsc keyword=%s done — %d", keyword, total)
        await asyncio.sleep(2.0)
    except Exception:
        log.exception("lcsc keyword=%s failed", keyword)


async def ingest_tme_keyword(pool, keyword: str, target: int = 300) -> None:
    await _ingest_keyword_source(
        pool, "tme", tme, keyword, target, category_filters=[], page_size=20,
        per_page_sleep=1.0,
    )



_SUPPLIER_PLANS = {
    "digikey": [
        ("category", "59"),
        ("category", "53"),
        ("keyword", "inductor"),
        ("keyword", "diode"),
        ("keyword", "transistor"),
        ("keyword", "mosfet"),
        ("keyword", "led"),
        ("keyword", "crystal"),
        ("keyword", "oscillator"),
        ("keyword", "connector"),
        ("keyword", "switch"),
        ("keyword", "relay"),
        ("keyword", "sensor"),
        ("keyword", "microcontroller"),
        ("keyword", "voltage regulator"),
    ],
    "mouser": [
        ("keyword", "capacitor"),
        ("keyword", "resistor"),
        ("keyword", "inductor"),
        ("keyword", "diode"),
        ("keyword", "transistor"),
        ("keyword", "mosfet"),
        ("keyword", "led"),
        ("keyword", "crystal"),
        ("keyword", "oscillator"),
        ("keyword", "connector"),
        ("keyword", "switch"),
        ("keyword", "relay"),
        ("keyword", "sensor"),
        ("keyword", "microcontroller"),
        ("keyword", "voltage regulator"),
    ],
    "element14": [
        ("keyword", "capacitor"),
        ("keyword", "resistor"),
        ("keyword", "inductor"),
        ("keyword", "diode"),
        ("keyword", "transistor"),
        ("keyword", "mosfet"),
        ("keyword", "led"),
        ("keyword", "crystal"),
        ("keyword", "oscillator"),
        ("keyword", "connector"),
        ("keyword", "switch"),
        ("keyword", "relay"),
        ("keyword", "sensor"),
        ("keyword", "microcontroller"),
        ("keyword", "voltage regulator"),
    ],
    "adafruit": [("catalog", "all")],
    "sparkfun": [("catalog", "all")],
    "seeed": [("catalog", "all")],
    "pololu": [("catalog", "all")],
    "lcsc": [
        ("keyword", "capacitor"),
        ("keyword", "resistor"),
        ("keyword", "inductor"),
        ("keyword", "diode"),
        ("keyword", "transistor"),
        ("keyword", "mosfet"),
        ("keyword", "led"),
        ("keyword", "crystal"),
        ("keyword", "oscillator"),
        ("keyword", "connector"),
        ("keyword", "switch"),
        ("keyword", "relay"),
        ("keyword", "sensor"),
        ("keyword", "microcontroller"),
        ("keyword", "voltage regulator"),
    ],
    "tme": [
        ("keyword", "capacitor"),
        ("keyword", "resistor"),
        ("keyword", "inductor"),
        ("keyword", "diode"),
        ("keyword", "transistor"),
        ("keyword", "mosfet"),
        ("keyword", "led"),
        ("keyword", "crystal"),
        ("keyword", "oscillator"),
        ("keyword", "connector"),
        ("keyword", "switch"),
        ("keyword", "relay"),
        ("keyword", "sensor"),
        ("keyword", "microcontroller"),
        ("keyword", "voltage regulator"),
    ],
}


async def run(
    suppliers: list[str],
    target: int,
    keywords_override: list[str] | None = None,
) -> None:
    pool = await db.get_pool()
    try:
        for supplier in suppliers:
            if keywords_override and supplier in ("mouser", "element14", "digikey", "lcsc", "tme"):
                plan = [("keyword", k) for k in keywords_override]
            else:
                plan = _SUPPLIER_PLANS.get(supplier)
            if not plan:
                log.warning("unknown supplier=%s", supplier)
                continue
            for kind, value in plan:
                try:
                    if supplier == "digikey" and kind == "category":
                        await ingest_digikey_category(pool, value, target=target)
                    elif supplier == "digikey" and kind == "keyword":
                        await ingest_digikey_keyword(pool, value, target=target)
                    elif supplier == "mouser" and kind == "keyword":
                        await ingest_mouser_keyword(pool, value, target=target)
                    elif supplier == "element14" and kind == "keyword":
                        await ingest_element14_keyword(pool, value, target=target)
                    elif supplier == "adafruit" and kind == "catalog":
                        await ingest_adafruit_catalog(pool, target=None)
                    elif supplier == "sparkfun" and kind == "catalog":
                        await ingest_sparkfun_catalog(pool, target=None)
                    elif supplier == "seeed" and kind == "catalog":
                        await ingest_seeed_catalog(pool, target=None)
                    elif supplier == "pololu" and kind == "catalog":
                        await ingest_pololu_catalog(pool, target=None)
                    elif supplier == "lcsc" and kind == "keyword":
                        await ingest_lcsc_keyword(pool, value, target=target)
                    elif supplier == "tme" and kind == "keyword":
                        await ingest_tme_keyword(pool, value, target=target)
                except Exception:
                    log.exception("supplier=%s %s=%s failed; continuing", supplier, kind, value)
    finally:
        await pool.close()
        await lcsc.close()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--suppliers",
        nargs="+",
        default=["digikey"],
        choices=list(_SUPPLIER_PLANS.keys()),
    )
    parser.add_argument("--target", type=int, default=300)
    parser.add_argument(
        "--keywords",
        nargs="+",
        default=None,
        help="Override plan with these keywords (mouser/element14/digikey).",
    )
    args = parser.parse_args()
    asyncio.run(run(args.suppliers, args.target, args.keywords))


if __name__ == "__main__":
    main()
