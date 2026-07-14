"""Mocked-integration tests for the datasheet routes (`app.routes.datasheets`).

The download/parse service functions are patched so no network happens. The
SSRF-rejection path uses the REAL `parse_datasheet_from_url`, which validates a
private-IP URL offline and raises before any fetch."""
from unittest.mock import patch

import app.routes.datasheets as ds_route
from app.schemas import DatasheetParseResponse


def _fake_parsed(source="http://x/ds.pdf"):
    return DatasheetParseResponse(
        part_number="LM358", manufacturer="TI", summary="dual op-amp",
        key_specs={}, absolute_maximum_ratings={}, electrical_characteristics={},
        text_length=100, cache_hit=False, source=source,
    )


def test_parse_url_rejects_non_http_scheme(client):
    resp = client.post("/datasheets/parse-url", json={"url": "ftp://host/x.pdf"})
    assert resp.status_code == 422
    assert "http" in resp.json()["detail"].lower()


def test_parse_url_ssrf_private_ip_rejected(client):
    # Real validation path: a private IP resolves offline and raises
    # UnsafeDatasheetUrlError → 422, no HTTP attempted.
    resp = client.post("/datasheets/parse-url", json={"url": "http://10.0.0.1/datasheet.pdf"})
    assert resp.status_code == 422


def test_parse_url_success(client):
    with patch.object(ds_route, "parse_datasheet_from_url", return_value=_fake_parsed()):
        resp = client.post(
            "/datasheets/parse-url",
            json={"url": "https://datasheets.example.com/lm358.pdf"},
        )
    assert resp.status_code == 200
    body = resp.json()
    assert body["part_number"] == "LM358"
    assert body["manufacturer"] == "TI"


def test_parse_url_value_error_maps_to_422(client):
    with patch.object(ds_route, "parse_datasheet_from_url", side_effect=ValueError("not a pdf")):
        resp = client.post(
            "/datasheets/parse-url",
            json={"url": "https://example.com/not.pdf"},
        )
    assert resp.status_code == 422


def test_parse_file_rejects_non_pdf(client):
    resp = client.post(
        "/datasheets/parse-file",
        files={"file": ("notes.txt", b"hello", "text/plain")},
    )
    assert resp.status_code == 422


def test_parse_file_rejects_empty(client):
    resp = client.post(
        "/datasheets/parse-file",
        files={"file": ("empty.pdf", b"", "application/pdf")},
    )
    assert resp.status_code == 422


def test_parse_file_success(client):
    with patch.object(ds_route, "parse_datasheet_bytes", return_value=_fake_parsed("u.pdf")):
        resp = client.post(
            "/datasheets/parse-file",
            files={"file": ("lm358.pdf", b"%PDF-1.7 fake", "application/pdf")},
        )
    assert resp.status_code == 200
    assert resp.json()["part_number"] == "LM358"
