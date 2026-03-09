from pydantic import BaseModel, EmailStr, Field


class WaitlistCreate(BaseModel):
    email: EmailStr


class WaitlistResponse(BaseModel):
    message: str


class ProductSearchRequest(BaseModel):
    keywords: str = Field(min_length=2, max_length=120)
    limit: int = Field(default=10, ge=1, le=25)


class ProductSearchItem(BaseModel):
    manufacturer_part_number: str
    digikey_part_number: str
    description: str
    unit_price: float | None
    in_stock_quantity: int | None
    product_url: str | None


class ProductSearchResponse(BaseModel):
    results: list[ProductSearchItem]
    count: int
