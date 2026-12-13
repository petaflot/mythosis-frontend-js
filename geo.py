# vim: noet ts=4 number
"""
	BIRTHPLACES: a creature's birthplace must be a place on Earth (the Bestiary maps them), found by the geocoder
	MYTHOSIS_GEOCODER names:
	- "nominatim" (default): OpenStreetMap's Nominatim (https://nominatim.org/), any place name it knows ; the server
	  sends it the birthplace typed, at most one request per second (its usage policy), and remembers the answers.
	  MYTHOSIS_NOMINATIM_URL points elsewhere (e.g. a Nominatim of your own), MYTHOSIS_NOMINATIM_AGENT sets the
	  User-Agent the policy asks for (an application name, and a contact if you like).
	- "cities": the bundled list data/cities.tsv (GeoNames, CC BY 4.0, places of more than 15,000 people ; see
	  make_cities.py): offline, and the creation dialog can suggest places as the player types (search below).
	  Nominatim forbids that kind of use, so it is only offered here.
"""
import asyncio
import csv
import json
import re
import unicodedata
from math import acos, cos, radians, sin
from os import environ, path
from time import monotonic
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

GEOCODER = environ.get("MYTHOSIS_GEOCODER", "nominatim")
NOMINATIM_URL = environ.get("MYTHOSIS_NOMINATIM_URL", "https://nominatim.openstreetmap.org/search")
NOMINATIM_AGENT = environ.get("MYTHOSIS_NOMINATIM_AGENT", "Mythosis birthplace lookup")
NOMINATIM_INTERVAL = 1.0	# seconds between two requests (usage policy)
NOMINATIM_TIMEOUT = 10
CITIES_PATH = path.join(path.dirname(path.abspath(__file__)), "data", "cities.tsv")
CITIES_ATTRIBUTION = 'Places: <a href="https://www.geonames.org/">GeoNames</a> (CC BY 4.0)'
NOMINATIM_ATTRIBUTION = 'Places: © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'

if GEOCODER not in ("nominatim", "cities"):
	raise SystemExit(f"MYTHOSIS_GEOCODER must be 'nominatim' or 'cities', not {GEOCODER!r}")


class GeocoderUnavailable(Exception):
	"""the geocoder could not be asked (network, server error): not the place's fault"""


def fold(text):
	"""case and accents ignored: 'Genève' and 'geneve' are the same"""
	return ''.join(c for c in unicodedata.normalize('NFKD', text.casefold()) if not unicodedata.combining(c)).strip()


"""
	bundled list
"""
_cities = None	# [(label, folded label, lat, lon)], most populated first
_by_label = {}	# folded label -> place
_by_name = {}	# folded first part of the label (the place's own name) -> most populated place of that name

def cities():
	global _cities
	if _cities is None:
		_cities = []
		with open(CITIES_PATH, encoding='utf-8', newline='') as f:
			for label, lat, lon, _population in csv.reader(f, delimiter='\t'):
				place = (label, fold(label), float(lat), float(lon))
				_cities.append(place)
				_by_label.setdefault(place[1], place)
				_by_name.setdefault(fold(label.split(',')[0]), place)
	return _cities

def search(text, limit=10):
	"""cities only: labels of the places whose name (or label) starts with text, most populated first"""
	key = fold(text)
	if not key:
		return []
	found = []
	for label, folded, _lat, _lon in cities():
		if folded.startswith(key):
			found.append(label)
			if len(found) >= limit:
				break
	return found

COORDINATES = re.compile(r"\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*")	# "46.204, 6.143" (latitude, longitude)

def _nearest_city(lat, lon):
	"""the bundled place closest to lat, lon (great-circle distance)"""
	la, lo = radians(lat), radians(lon)
	def distance(place):
		pa, po = radians(place[2]), radians(place[3])
		return acos(max(-1.0, min(1.0, sin(la) * sin(pa) + cos(la) * cos(pa) * cos(lo - po))))
	return min(cities(), key=distance)

def _locate_city(text):
	cities()
	if (m := COORDINATES.fullmatch(text)) and abs(float(m[1])) <= 90 and abs(float(m[2])) <= 180:
		label, _folded, lat, lon = _nearest_city(float(m[1]), float(m[2]))
		return {"name": label, "lat": lat, "lon": lon}
	key = fold(text)
	place = _by_label.get(key) or _by_name.get(key)
	if place is None:	# "Paris, France": the name, and the country (or region) somewhere after it
		name, _, rest = key.partition(',')
		rest = [part.strip() for part in rest.split(',') if part.strip()]
		for label, folded, lat, lon in _cities:
			parts = [part.strip() for part in folded.split(',')]
			if parts[0] == name.strip() and all(part in parts[1:] for part in rest):
				place = (label, folded, lat, lon)
				break
	if place is None:
		return None
	label, _folded, lat, lon = place
	return {"name": label, "lat": lat, "lon": lon}


"""
	Nominatim
"""
_nominatim_lock = asyncio.Lock()
_nominatim_last = 0.0
_nominatim_cache = {}	# folded text -> place or None (not found) ; answers barely change

def _nominatim_request(text):
	url = f"{NOMINATIM_URL}?{urlencode({'q': text, 'format': 'jsonv2', 'limit': 1, 'accept-language': 'en'})}"
	request = Request(url, headers={"User-Agent": NOMINATIM_AGENT})
	try:
		with urlopen(request, timeout=NOMINATIM_TIMEOUT) as response:
			results = json.load(response)
	except (URLError, OSError, ValueError) as e:
		raise GeocoderUnavailable(str(e)) from e
	if not results:
		return None
	first = results[0]
	return {"name": first.get('display_name') or text, "lat": float(first['lat']), "lon": float(first['lon'])}

async def _locate_nominatim(text):
	global _nominatim_last
	key = fold(text)
	if key in _nominatim_cache:
		return _nominatim_cache[key]
	async with _nominatim_lock:	# one request at a time, NOMINATIM_INTERVAL apart
		if key in _nominatim_cache:
			return _nominatim_cache[key]
		wait = NOMINATIM_INTERVAL - (monotonic() - _nominatim_last)
		if wait > 0:
			await asyncio.sleep(wait)
		try:
			place = await asyncio.to_thread(_nominatim_request, text)
		finally:
			_nominatim_last = monotonic()
		_nominatim_cache[key] = place
		return place


async def locate(text):
	"""
		{"name", "lat", "lon"} of the place text names, or None if the geocoder knows no such place ;
		raises GeocoderUnavailable. name: the bundled list's label ("Geneva, Switzerland"), or Nominatim's full name.
		Coordinates ("46.204, 6.143") are a place too: the nearest one in the bundled list, as is for Nominatim
	"""
	if GEOCODER == "cities":
		return _locate_city(text)
	return await _locate_nominatim(text)

def attribution():
	"""HTML credit for the places, as their licences ask"""
	return CITIES_ATTRIBUTION if GEOCODER == "cities" else NOMINATIM_ATTRIBUTION
