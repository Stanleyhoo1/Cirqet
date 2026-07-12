"""Pure-unit tests for the datasheet SSRF guard
(`app.services.datasheet._validate_public_url`).

Private/loopback/link-local cases use IP *literals*, so `socket.getaddrinfo`
resolves them offline with no real DNS. The public-allow case patches
getaddrinfo to a public IP for a fake host."""
import pytest

from app.services import datasheet as ds
from app.services.datasheet import UnsafeDatasheetUrlError


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/ds.pdf",  # loopback
        "http://10.0.0.5/ds.pdf",  # RFC1918
        "http://192.168.1.10/ds.pdf",  # RFC1918
        "http://169.254.169.254/latest/meta-data",  # cloud metadata / link-local
        "http://0.0.0.0/ds.pdf",  # unspecified
    ],
)
def test_rejects_private_and_special_ips(url):
    with pytest.raises(UnsafeDatasheetUrlError):
        ds._validate_public_url(url)


@pytest.mark.parametrize(
    "url",
    [
        "file:///etc/passwd",
        "gopher://evil/",
        "ftp://host/x",
    ],
)
def test_rejects_non_http_schemes(url):
    with pytest.raises(UnsafeDatasheetUrlError):
        ds._validate_public_url(url)


@pytest.mark.parametrize(
    "url",
    [
        "http://localhost/ds.pdf",
        "http://metadata.google.internal/computeMetadata/v1/",
        "http://anything.internal/x",
    ],
)
def test_rejects_blocked_hostnames(url):
    with pytest.raises(UnsafeDatasheetUrlError):
        ds._validate_public_url(url)


def test_rejects_missing_host():
    with pytest.raises(UnsafeDatasheetUrlError):
        ds._validate_public_url("http:///nohost")


def test_allows_public_host(monkeypatch):
    # Fake a public DNS resolution so no real network is touched.
    monkeypatch.setattr(
        ds.socket,
        "getaddrinfo",
        lambda host, port: [(2, 1, 6, "", ("93.184.216.34", 0))],
    )
    url = "https://datasheets.example.com/part.pdf"
    assert ds._validate_public_url(url) == url


def test_public_ip_literal_allowed():
    # A literal public IP resolves offline and passes the guard.
    url = "http://93.184.216.34/part.pdf"
    assert ds._validate_public_url(url) == url
