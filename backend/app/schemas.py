from pydantic import BaseModel, EmailStr, Field, field_validator


class WaitlistCreate(BaseModel):
    email: EmailStr


class WaitlistResponse(BaseModel):
    message: str


class ProductSearchRequest(BaseModel):
    keywords: str = Field(min_length=2, max_length=120)
    limit: int = Field(default=10, ge=1, le=25)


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


class BuildComponentsRequest(BaseModel):
    description: str = Field(min_length=20, max_length=2000)
    project_type: str | None = None
    platform: str | None = None
    voltage: str | None = None
    budget: str | None = None
    form_factor: str | None = None
    special_requirements: list[str] = []

    @field_validator("description")
    @classmethod
    def strip_description(cls, v: str) -> str:
        return v.strip()


class ComponentItem(BaseModel):
    type: str
    specs: dict = {}
    required: bool = True
    inferred: bool = False


class BuildComponentsResponse(BaseModel):
    components: list[ComponentItem]
