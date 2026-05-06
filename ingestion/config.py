import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).parent / ".env")

DATABASE_URL = os.environ["DATABASE_URL"]
DIGIKEY_CLIENT_ID = os.environ["DIGIKEY_CLIENT_ID"]
DIGIKEY_CLIENT_SECRET = os.environ["DIGIKEY_CLIENT_SECRET"]
MOUSER_API_KEY = os.environ.get("MOUSER_API_KEY") or os.environ["MOUSER_SEARCH_API_KEY"]
ELEMENT14_API_KEY = os.environ["ELEMENT14_API_KEY"]
ELEMENT14_STORE_ID = os.environ.get("ELEMENT14_STORE_ID", "uk.farnell.com")
POLOLU_API_KEY = os.environ["POLOLU_API_KEY"]
OPENAI_API_KEY = os.environ["OPENAI_API_KEY"]

# TME
TME_TOKEN = os.environ.get("TME_TOKEN", "")
TME_APP_SECRET = os.environ.get("TME_APP_SECRET", "")
