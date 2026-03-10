import requests
import dotenv
import os
dotenv.load_dotenv()

API_KEY = os.getenv("MOUSER_SEARCH_API_KEY")

url = f"https://api.mouser.com/api/v1/search/keyword?apiKey={API_KEY}"

payload = {
    "SearchByKeywordRequest": {
        "keyword": "gaming",
        "records": 10,
        "startingRecord": 0,
        "searchOptions": "string",
        "searchWithYourSignUpLanguage": "string",
        "mouserPaysCustomsAndDuties": False
    }
}

headers = {
    "Content-Type": "application/json"
}

response = requests.post(url, json=payload, headers=headers)

data = response.json()

print(data)