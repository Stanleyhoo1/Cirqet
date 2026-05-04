import os
from dotenv import load_dotenv

load_dotenv()

DATABASE_URL = os.environ["DATABASE_URL"]
DIGIKEY_CLIENT_ID = os.environ["DIGIKEY_CLIENT_ID"]
DIGIKEY_CLIENT_SECRET = os.environ["DIGIKEY_CLIENT_SECRET"]
MOUSER_API_KEY = os.environ["MOUSER_API_KEY"]
OPENAI_API_KEY = os.environ["OPENAI_API_KEY"]
