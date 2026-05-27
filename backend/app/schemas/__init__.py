from typing import Literal

from pydantic import BaseModel, EmailStr, Field, field_validator

Urgency = Literal["urgent", "standard", "flexible"]


class WaitlistCreate(BaseModel):
    email: EmailStr


class WaitlistResponse(BaseModel):
    message: str


class ProductSearchRequest(BaseModel):
    keywords: str = Field(min_length=2, max_length=120)
    limit: int = Field(default=10, ge=1, le=25)


class DatabaseSearchRequest(BaseModel):
    query: str = Field(min_length=2, max_length=2000)
    limit: int = Field(default=10, ge=1, le=50)
    category: str | None = Field(default=None, max_length=120)
    max_price: float | None = Field(default=None, ge=0)
    min_stock: int | None = Field(default=None, ge=0)
    urgency: Urgency = "standard"


class DatabaseSearchKeywordsRequest(BaseModel):
    """Search by natural-language query, with the same AI-keyword path the
    chat tool uses (LLM-extracted keywords → trigram + ILIKE rank). Same
    relevance + accessory penalty applies."""
    query: str = Field(min_length=1, max_length=500)
    limit: int = Field(default=40, ge=1, le=100)
    max_price: float | None = Field(default=None, ge=0)
    in_stock_only: bool | None = Field(default=None)


class DatabaseSearchByMpnsRequest(BaseModel):
    """Hydrate an explicit list of MPNs into full component rows.

    Used by the curated category shelves on the Explore page — those
    shelves want exact, hand-picked parts (relevance + diversity), not a
    fuzzy semantic search. Pass the MPNs as you stored them; the lookup
    is case-insensitive and ignores leading/trailing whitespace."""
    mpns: list[str] = Field(min_length=1, max_length=64)

    @field_validator("mpns")
    @classmethod
    def _strip_and_dedupe(cls, v: list[str]) -> list[str]:
        out: list[str] = []
        seen: set[str] = set()
        for s in v:
            t = (s or "").strip()
            if not t:
                continue
            k = t.lower()
            if k in seen:
                continue
            seen.add(k)
            out.append(t)
        if not out:
            raise ValueError("at least one non-empty MPN required")
        return out


class DatabaseSearchListing(BaseModel):
    supplier: str
    supplier_pn: str | None
    unit_price: float | None
    stock_qty: int | None
    min_order_qty: int | None
    lead_time_days: int | None
    image_url: str | None
    product_url: str | None


class DatabaseSearchItem(BaseModel):
    id: str
    mpn: str | None
    manufacturer: str | None
    description: str | None
    category: str | None
    datasheet_url: str | None
    image_url: str | None
    distance: float | None
    listings: list[DatabaseSearchListing]


class DatabaseSearchResponse(BaseModel):
    results: list[DatabaseSearchItem]
    count: int


class CategoryImageResponse(BaseModel):
    image_url: str | None
    mpn: str | None
    manufacturer: str | None
    description: str | None


class DatabaseRecommendRequest(BaseModel):
    query: str = Field(min_length=2, max_length=2000)
    max_price: float | None = Field(default=None, ge=0)
    min_stock: int | None = Field(default=None, ge=0)
    urgency: Urgency = "standard"
    results: list[DatabaseSearchItem]


class DatabaseRecommendation(BaseModel):
    component_id: str
    rank: int
    reason: str


class DatabaseRecommendResponse(BaseModel):
    summary: str | None = None
    recommendations: list[DatabaseRecommendation]


class ProductSearchItem(BaseModel):
    manufacturer_part_number: str
    manufacturer: str
    digikey_part_number: str
    description: str
    unit_price: float | None
    in_stock_quantity: int | None
    product_url: str | None
    datasheet_url: str | None
    image_url: str | None


class ProductSearchResponse(BaseModel):
    results: list[ProductSearchItem]
    count: int


class AdafruitSearchItem(BaseModel):
    product_id: int | None
    product_name: str
    manufacturer_part_number: str | None
    price: float | None
    in_stock_quantity: int | None
    datasheet_url: str | None
    product_url: str | None
    product_image: str | None
    discontinue_status: str | None


class AdafruitSearchResponse(BaseModel):
    results: list[AdafruitSearchItem]
    count: int


class RSComponentsSearchItem(BaseModel):
    product_name: str
    manufacturer_part_number: str
    manufacturer_name: str
    seller_name: str
    rs_part_number: str | None
    in_stock_quantity: int | None
    unit_price: float | None
    price_currency: str | None
    product_url: str | None


class RSComponentsSearchResponse(BaseModel):
    results: list[RSComponentsSearchItem]
    count: int


class Element14SearchItem(BaseModel):
    product_name: str
    manufacturer_part_number: str
    manufacturer_name: str
    farnell_part_number: str | None
    in_stock_quantity: int | None
    unit_price: float | None
    product_url: str | None
    datasheet_url: str | None
    image_url: str | None
    product_status: str | None


class Element14SearchResponse(BaseModel):
    results: list[Element14SearchItem]
    count: int


class MouserSearchItem(BaseModel):
    manufacturer_part_number: str
    mouser_part_number: str
    manufacturer: str
    description: str
    in_stock_quantity: int | None
    unit_price: float | None
    price_currency: str | None
    image_url: str | None
    datasheet_url: str | None
    product_url: str | None


class MouserSearchResponse(BaseModel):
    results: list[MouserSearchItem]
    count: int


class AggregatedSearchItem(BaseModel):
    provider: str
    title: str
    manufacturer: str | None
    manufacturer_part_number: str | None
    supplier_part_number: str | None
    unit_price: float | None
    price_currency: str | None
    in_stock_quantity: int | None
    datasheet_url: str | None
    datasheet_summary: str | None = None
    datasheet_key_specs: dict[str, str] = Field(default_factory=dict)
    datasheet_absolute_maximum_ratings: dict[str, str] = Field(default_factory=dict)
    datasheet_electrical_characteristics: dict[str, str] = Field(default_factory=dict)
    datasheet_parse_error: str | None = None
    product_url: str | None
    image_url: str | None = None


class AggregatedSearchResponse(BaseModel):
    results: list[AggregatedSearchItem]
    count: int
    cache_hit: bool = False
    errors: list[str] = Field(default_factory=list)


class PartOption(BaseModel):
    provider: str
    title: str
    manufacturer: str | None = None
    manufacturer_part_number: str | None = None
    supplier_part_number: str | None = None
    unit_price: float | None = None
    min_order_qty: int | None = None
    price_currency: str | None = None
    in_stock_quantity: int | None = None
    datasheet_url: str | None = None
    product_url: str | None = None
    image_url: str | None = None


class ComponentBuild(BaseModel):
    component_type: str
    specs: dict = {}
    required: bool = True
    role: str | None = None
    quantity: int = 1
    selected: PartOption | None = None
    alternatives: list[PartOption] = []
    selection_reason: str | None = None


class DatasheetParseUrlRequest(BaseModel):
    url: str = Field(min_length=8, max_length=2048)


class DatasheetParseResponse(BaseModel):
    part_number: str | None
    manufacturer: str | None
    summary: str
    key_specs: dict[str, str]
    absolute_maximum_ratings: dict[str, str]
    electrical_characteristics: dict[str, str]
    text_length: int
    cache_hit: bool
    source: str


class PartEmbeddingUpsertRequest(BaseModel):
    part_key: str = Field(min_length=1, max_length=255)
    source: str = Field(min_length=1, max_length=64)
    content: str = Field(min_length=1, max_length=4000)
    embedding: list[float] = Field(min_length=1536, max_length=1536)


class PartEmbeddingUpsertResponse(BaseModel):
    part_key: str
    source: str
    message: str


class PartEmbeddingSearchRequest(BaseModel):
    embedding: list[float] = Field(min_length=1536, max_length=1536)
    limit: int = Field(default=5, ge=1, le=50)


class PartEmbeddingSearchResult(BaseModel):
    part_key: str
    source: str
    content: str
    distance: float


class PartEmbeddingSearchResponse(BaseModel):
    results: list[PartEmbeddingSearchResult]
    count: int


class BuildComponentsRequest(BaseModel):
    description: str = Field(min_length=20, max_length=2000)
    project_type: str | None = None
    platform: str | None = None
    voltage: str | None = None
    budget: str | None = None
    form_factor: str | None = None
    special_requirements: list[str] = []
    urgency: Urgency = "standard"
    bulk_purchase: bool = False

    @field_validator("description")
    @classmethod
    def strip_description(cls, v: str) -> str:
        return v.strip()


class ComponentItem(BaseModel):
    type: str
    specs: dict = {}
    required: bool = True
    inferred: bool = False
    role: str | None = None
    quantity: int = 1


class BuildComponentsResponse(BaseModel):
    components: list[ComponentItem]


class FindPartsRequest(BaseModel):
    components: list[ComponentItem]
    urgency: Urgency = "standard"
    bulk_purchase: bool = False
    # When set, the find-parts result is appended to this chat session as a
    # synthetic `find_parts` tool turn so the chat view can render the same
    # PartCards without a follow-up call. Optional — omit for the legacy
    # standalone Builder flow that doesn't track a chat session.
    session_id: int | None = None


class CompatibilityIssue(BaseModel):
    severity: str  # "error" | "warn" | "info"
    components: list[int] = Field(default_factory=list)
    message: str


class CompatibilityReport(BaseModel):
    summary: str = ""
    issues: list[CompatibilityIssue] = Field(default_factory=list)


class FindPartsResponse(BaseModel):
    build: list[ComponentBuild]
    errors: list[str] = Field(default_factory=list)
    # LLM-generated review of the selected parts as a system. Advisory: hints
    # at voltage / protocol / current clashes, never blocks the response.
    compatibility: CompatibilityReport | None = None


class FindPartsV2Request(BaseModel):
    """Request for the agentic /find-parts-v2 SSE endpoint. The agent plans
    its own BOM from the project description, so we don't take a `components`
    list — that's the legacy /find-parts contract. `constraints` is a free-
    form dict the agent prepends to the description (urgency, budget, etc.)."""
    project_description: str = Field(min_length=20, max_length=4000)
    constraints: dict | None = None


class BomItem(BaseModel):
    id: str
    mpn: str
    manufacturer: str
    role: str
    category: str


class SchematicRequest(BaseModel):
    project_description: str = Field(min_length=10, max_length=2000)
    bom_items: list[BomItem] = Field(min_length=1)


class SchematicResponse(BaseModel):
    nodes: list[dict]
    nets: list[dict]
    warnings: list[str] = Field(default_factory=list)
    validation_errors: list[str] = Field(default_factory=list)
