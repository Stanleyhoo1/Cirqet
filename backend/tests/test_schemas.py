"""Pure-unit tests for Pydantic request-schema validation (`app.schemas`)."""
import pytest
from pydantic import ValidationError

from app.schemas import (
    ProductSearchRequest,
    DatabaseSearchByMpnsRequest,
    BuildComponentsRequest,
    ComponentItem,
)
from app.schemas.auth import SignupRequest


# ----- ProductSearchRequest --------------------------------------------------
def test_product_search_defaults_limit():
    req = ProductSearchRequest(keywords="10k")
    assert req.limit == 10


@pytest.mark.parametrize("kw", ["a", "x" * 121])
def test_product_search_rejects_bad_keyword_length(kw):
    with pytest.raises(ValidationError):
        ProductSearchRequest(keywords=kw)


@pytest.mark.parametrize("limit", [0, 26])
def test_product_search_rejects_out_of_range_limit(limit):
    with pytest.raises(ValidationError):
        ProductSearchRequest(keywords="resistor", limit=limit)


# ----- DatabaseSearchByMpnsRequest ------------------------------------------
def test_mpns_strip_and_dedupe_case_insensitive():
    req = DatabaseSearchByMpnsRequest(mpns=[" ABC123 ", "abc123", "DEF456", "  "])
    assert req.mpns == ["ABC123", "DEF456"]


def test_mpns_all_blank_rejected():
    with pytest.raises(ValidationError):
        DatabaseSearchByMpnsRequest(mpns=["   ", ""])


def test_mpns_empty_list_rejected():
    with pytest.raises(ValidationError):
        DatabaseSearchByMpnsRequest(mpns=[])


def test_mpns_too_many_rejected():
    with pytest.raises(ValidationError):
        DatabaseSearchByMpnsRequest(mpns=[f"MPN{i}" for i in range(65)])


# ----- SignupRequest ---------------------------------------------------------
def test_signup_password_min_length_enforced():
    with pytest.raises(ValidationError):
        SignupRequest(email="a@example.com", name="A", password="short")


def test_signup_valid():
    req = SignupRequest(email="a@example.com", name="A", password="LongEnough1$pw")
    assert req.marketing_opt_in is False  # affirmative-consent default


# ----- BuildComponentsRequest ------------------------------------------------
def test_build_components_strips_description():
    req = BuildComponentsRequest(description="  " + "x" * 25 + "  ")
    assert req.description == "x" * 25


def test_build_components_rejects_too_short_description():
    with pytest.raises(ValidationError):
        BuildComponentsRequest(description="too short")


def test_component_item_defaults():
    item = ComponentItem(type="resistor")
    assert item.quantity == 1
    assert item.required is True
    assert item.specs == {}
