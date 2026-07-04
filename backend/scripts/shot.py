import asyncio
from playwright.async_api import async_playwright
async def main():
    html = open("/app/scripts/_preview.html").read()
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={"width":1400,"height":1150})
        await pg.set_content(html)
        await pg.screenshot(path="/app/scripts/_preview.png", full_page=True)
        await b.close()
asyncio.run(main())
