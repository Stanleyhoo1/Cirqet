from typing import Any

from app.schemas import PartOption
from app.services.suppliers.adafruit import AdafruitApiError, AdafruitClient
from app.services.suppliers.digikey import (
    DigiKeyApiError,
    DigiKeyAuthError,
    DigiKeyClient,
    DigiKeyConfigError,
)
from app.services.suppliers.element14 import Element14ApiError, Element14Client, Element14ConfigError
from app.services.suppliers.mouser import MouserApiError, MouserClient, MouserConfigError
from app.services.suppliers.rs_components import (
    RSComponentsApiError,
    RSComponentsAuthError,
    RSComponentsClient,
    RSComponentsConfigError,
)
from app.services.suppliers.lcsc import LCSCApiError, LCSCClient
from app.services.suppliers.tme import TMEApiError, TMEClient, TMEConfigError

# Singleton clients — instantiated once at import time.
digikey_client = DigiKeyClient()
adafruit_client = AdafruitClient()
rs_components_client = RSComponentsClient()
element14_client = Element14Client()
mouser_client = MouserClient()
lcsc_client = LCSCClient()
tme_client = TMEClient()


def item_value(item: Any, key: str, default: Any = None) -> Any:
    if isinstance(item, dict):
        return item.get(key, default)
    return getattr(item, key, default)


def row_to_part_option(provider: str, row: Any) -> PartOption:
    if provider == "digikey":
        return PartOption(
            provider="digikey",
            title=str(item_value(row, "description", "")),
            manufacturer=item_value(row, "manufacturer"),
            manufacturer_part_number=item_value(row, "manufacturer_part_number"),
            supplier_part_number=item_value(row, "digikey_part_number"),
            unit_price=item_value(row, "unit_price"),
            min_order_qty=item_value(row, "min_order_qty"),
            price_currency="USD",
            in_stock_quantity=item_value(row, "in_stock_quantity"),
            datasheet_url=item_value(row, "datasheet_url"),
            product_url=item_value(row, "product_url"),
            image_url=item_value(row, "image_url"),
        )
    if provider == "mouser":
        return PartOption(
            provider="mouser",
            title=str(item_value(row, "description", "")),
            manufacturer=item_value(row, "manufacturer"),
            manufacturer_part_number=item_value(row, "manufacturer_part_number"),
            supplier_part_number=item_value(row, "mouser_part_number"),
            unit_price=item_value(row, "unit_price"),
            min_order_qty=item_value(row, "min_order_qty"),
            price_currency=item_value(row, "price_currency"),
            in_stock_quantity=item_value(row, "in_stock_quantity"),
            datasheet_url=item_value(row, "datasheet_url"),
            product_url=item_value(row, "product_url"),
            image_url=item_value(row, "image_url"),
        )
    if provider == "element14":
        return PartOption(
            provider="element14",
            title=str(item_value(row, "product_name", "")),
            manufacturer=item_value(row, "manufacturer_name"),
            manufacturer_part_number=item_value(row, "manufacturer_part_number"),
            supplier_part_number=item_value(row, "farnell_part_number"),
            unit_price=item_value(row, "unit_price"),
            min_order_qty=item_value(row, "min_order_qty"),
            price_currency=None,
            in_stock_quantity=item_value(row, "in_stock_quantity"),
            datasheet_url=item_value(row, "datasheet_url"),
            product_url=item_value(row, "product_url"),
            image_url=item_value(row, "image_url"),
        )
    if provider == "adafruit":
        product_id = item_value(row, "product_id")
        return PartOption(
            provider="adafruit",
            title=str(item_value(row, "product_name", "")),
            manufacturer=None,
            manufacturer_part_number=item_value(row, "manufacturer_part_number"),
            supplier_part_number=str(product_id) if product_id is not None else None,
            unit_price=item_value(row, "price"),
            min_order_qty=None,
            price_currency="USD",
            in_stock_quantity=item_value(row, "in_stock_quantity"),
            datasheet_url=item_value(row, "datasheet_url"),
            product_url=item_value(row, "product_url"),
            image_url=item_value(row, "product_image"),
        )
    if provider == "lcsc":
        return PartOption(
            provider="lcsc",
            title=str(item_value(row, "description", "")),
            manufacturer=item_value(row, "manufacturer"),
            manufacturer_part_number=item_value(row, "manufacturer_part_number"),
            supplier_part_number=item_value(row, "lcsc_part_number"),
            unit_price=item_value(row, "unit_price"),
            min_order_qty=item_value(row, "min_order_qty"),
            price_currency="USD",
            in_stock_quantity=item_value(row, "in_stock_quantity"),
            datasheet_url=item_value(row, "datasheet_url"),
            product_url=item_value(row, "product_url"),
            image_url=item_value(row, "image_url"),
        )
    if provider == "tme":
        return PartOption(
            provider="tme",
            title=str(item_value(row, "description", "")),
            manufacturer=item_value(row, "manufacturer"),
            manufacturer_part_number=item_value(row, "manufacturer_part_number"),
            supplier_part_number=item_value(row, "tme_part_number"),
            unit_price=item_value(row, "unit_price"),
            min_order_qty=item_value(row, "min_order_qty"),
            price_currency="USD",
            in_stock_quantity=item_value(row, "in_stock_quantity"),
            datasheet_url=item_value(row, "datasheet_url"),
            product_url=item_value(row, "product_url"),
            image_url=item_value(row, "image_url"),
        )
    raise ValueError(f"Unknown provider: {provider}")


__all__ = [
    "digikey_client",
    "adafruit_client",
    "rs_components_client",
    "element14_client",
    "mouser_client",
    "lcsc_client",
    "tme_client",
    "item_value",
    "row_to_part_option",
    "AdafruitApiError",
    "DigiKeyApiError",
    "DigiKeyAuthError",
    "DigiKeyConfigError",
    "Element14ApiError",
    "Element14ConfigError",
    "MouserApiError",
    "MouserConfigError",
    "RSComponentsApiError",
    "RSComponentsAuthError",
    "RSComponentsConfigError",
    "LCSCApiError",
    "TMEApiError",
    "TMEConfigError",
]
