"""Mocked-integration tests for the supplier search routes (`app.routes.search`).

The live supplier clients are patched at the route import site so no HTTP is
made; we assert request validation, response shaping, and error→status mapping.
Uses the shared `client` fixture (mocked DB pool + fake authenticated user)."""
import pytest

import app.routes.search as search_module
from app.services.suppliers import AdafruitApiError, Element14ApiError
from app.services import cache as cache_mod


@pytest.fixture(autouse=True)
def _clear_supplier_cache():
    # cached_supplier_search memoizes across calls/tests — clear it so each
    # test's patched searcher is actually invoked.
    cache_mod._search_cache.clear()
    yield
    cache_mod._search_cache.clear()


def test_search_adafruit_success(client, monkeypatch):
    rows = [
        {"product_id": 3405, "product_name": "Feather M0", "manufacturer_part_number": "3405",
         "price": 19.95, "in_stock_quantity": 5, "datasheet_url": None, "product_url": None,
         "product_image": None, "discontinue_status": None},
    ]
    monkeypatch.setattr(search_module.adafruit_client, "search_products", lambda kw, limit: rows)
    resp = client.post("/search/adafruit", json={"keywords": "feather", "limit": 5})
    assert resp.status_code == 200
    body = resp.json()
    assert body["count"] == 1
    assert body["results"][0]["product_name"] == "Feather M0"


def test_search_adafruit_api_error_maps_to_502(client, monkeypatch):
    def boom(kw, limit):
        raise AdafruitApiError("upstream down")
    monkeypatch.setattr(search_module.adafruit_client, "search_products", boom)
    resp = client.post("/search/adafruit", json={"keywords": "feather", "limit": 5})
    assert resp.status_code == 502


def test_search_mouser_success(client, monkeypatch):
    rows = [
        {"manufacturer_part_number": "RC0603", "mouser_part_number": "603-RC", "manufacturer": "Yageo",
         "description": "10k resistor", "in_stock_quantity": 100, "unit_price": 0.1,
         "price_currency": "USD", "image_url": None, "datasheet_url": None, "product_url": None},
    ]
    monkeypatch.setattr(search_module.mouser_client, "search_products", lambda kw, limit: rows)
    resp = client.post("/search/mouser", json={"keywords": "10k resistor", "limit": 10})
    assert resp.status_code == 200
    assert resp.json()["results"][0]["mouser_part_number"] == "603-RC"


def test_search_element14_error_maps_to_502(client, monkeypatch):
    def boom(kw, limit):
        raise Element14ApiError("farnell 500")
    monkeypatch.setattr(search_module.element14_client, "search_products", boom)
    resp = client.post("/search/element14", json={"keywords": "atmega", "limit": 10})
    assert resp.status_code == 502


def test_search_limits_results_to_requested_count(client, monkeypatch):
    rows = [
        {"product_id": i, "product_name": f"P{i}", "manufacturer_part_number": None,
         "price": None, "in_stock_quantity": None, "datasheet_url": None,
         "product_url": None, "product_image": None, "discontinue_status": None}
        for i in range(10)
    ]
    monkeypatch.setattr(search_module.adafruit_client, "search_products", lambda kw, limit: rows)
    resp = client.post("/search/adafruit", json={"keywords": "board", "limit": 3})
    assert resp.status_code == 200
    assert resp.json()["count"] == 3  # truncated to payload.limit


@pytest.mark.parametrize("payload", [
    {"keywords": "a", "limit": 5},     # keyword too short (min 2)
    {"keywords": "resistor", "limit": 0},   # limit below 1
    {"keywords": "resistor", "limit": 99},  # limit above 25
])
def test_search_validation_errors(client, payload):
    resp = client.post("/search/adafruit", json=payload)
    assert resp.status_code == 422
