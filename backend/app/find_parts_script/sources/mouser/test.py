# Source - https://stackoverflow.com/q/77570325
# Posted by nothin7, modified by community. See post 'Timeline' for change history
# Retrieved 2026-03-18, License - CC BY-SA 4.0

import requests

def mouser_api_request(keyword):
    mouser_api_key = 'REMOVED'
    version = 'v1'

    url = f'https://api.mouser.com/api/v{version}/search/keyword?apiKey={mouser_api_key}'

    headers = {'Content-Type': 'application/json'}
    params = {'keyword': keyword}

    response = requests.get(url, headers=headers, params=params)

    if response.status_code == 200:
      data = response.json()
      print(data)
    else:
      print('Mouser API request failed')

keyword_to_search = input('Input your keyword ')
mouser_api_request(keyword_to_search)
