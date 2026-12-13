#!/usr/bin/env python
# vim: noet ts=4 number
"""
	Build data/cities.tsv, the bundled list of places a birthplace can be (MYTHOSIS_GEOCODER=cities, see geo.py),
	from GeoNames (https://www.geonames.org/, CC BY 4.0): every place of more than 15,000 people.

	usage: python make_cities.py DIR	(DIR holds cities15000.zip, admin1CodesASCII.txt and countryInfo.txt from
	https://download.geonames.org/export/dump/)

	One line per place: label ("Name, Region, Country", unique), latitude, longitude, population ;
	most populated first, so that a search lists the likeliest place first
"""
import csv
import sys
import zipfile
from os import path

def main():
	src = sys.argv[1]
	countries = {}
	with open(path.join(src, 'countryInfo.txt'), encoding='utf-8') as f:
		for line in f:
			if not line.startswith('#') and line.strip():
				cols = line.rstrip('\n').split('\t')
				countries[cols[0]] = cols[4]
	regions = {}
	with open(path.join(src, 'admin1CodesASCII.txt'), encoding='utf-8') as f:
		for line in f:
			code, name, *_ = line.rstrip('\n').split('\t')
			regions[code] = name

	places = []
	with zipfile.ZipFile(path.join(src, 'cities15000.zip')) as z, z.open('cities15000.txt') as raw:
		for line in raw:
			cols = line.decode('utf-8').rstrip('\n').split('\t')
			name, lat, lon, cc, admin1, population = cols[1], float(cols[4]), float(cols[5]), cols[8], cols[10], int(cols[14] or 0)
			parts = [name, regions.get(f"{cc}.{admin1}"), countries.get(cc, cc)]
			label = ', '.join(dict.fromkeys(p for p in parts if p))	# no "Singapore, Singapore"
			places.append((label, lat, lon, population))

	places.sort(key=lambda p: -p[3])
	seen = {}
	out = path.join(path.dirname(path.abspath(__file__)), 'data', 'cities.tsv')
	with open(out, 'w', encoding='utf-8', newline='') as f:
		w = csv.writer(f, delimiter='\t', lineterminator='\n')
		for label, lat, lon, population in places:
			if label in seen:	# same name in the same region: told apart by rank
				seen[label] += 1
				label = f"{label} ({seen[label]})"
			else:
				seen[label] = 1
			w.writerow((label, f"{lat:.4f}", f"{lon:.4f}", population))
	print(f"{len(places)} places written to {out}")

if __name__ == '__main__':
	main()
