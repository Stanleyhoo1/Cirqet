import requests
import os
from dotenv import load_dotenv

load_dotenv()

CLIENT_ID = os.getenv("NEXAR_CLIENT_ID")
CLIENT_SECRET = os.getenv("NEXAR_CLIENT_SECRET")

token_url = "https://identity.nexar.com/connect/token"

payload = {
    "grant_type": "client_credentials",
    "client_id": CLIENT_ID,
    "client_secret": CLIENT_SECRET,
    "scope": "supply.domain"
}

response = requests.post(token_url, data=payload)

token = response.json()["access_token"]

print("Access token acquired")

query = """
query partSearch {
  supSearch(q: "3 ohm resistor", limit: 5) {
    hits
    results {
      part {
        id
        name
        mpn
        octopartUrl
        manufacturer {
          name
          homepageUrl
        }
        sellers {
          company {
            name
            homepageUrl
          }
          offers {
            id
            sku
            inventoryLevel
            moq
            prices {
              quantity
              price
              currency
              convertedPrice
              convertedCurrency
            }
          }
        }
      }
    }
  }
}
"""

headers = {
    "Authorization": f"Bearer {token}",
    "Content-Type": "application/json"
}

response = requests.post(
    "https://api.nexar.com/graphql",
    json={"query": query},
    headers=headers
)

data = response.json()

# print(data)

for result in data["data"]["supSearch"]["results"]:
    part = result["part"]
    print("Part:", part["mpn"])
    print("Octopart URL:", part.get("octopartUrl"))

    for seller in part.get("sellers", []):
        print(" Seller:", seller["company"]["name"])
        print(" Seller homepage:", seller["company"].get("homepageUrl"))
        for offer in seller.get("offers", []):
            print("   SKU:", offer.get("sku"))
            print("   Inventory:", offer.get("inventoryLevel"))