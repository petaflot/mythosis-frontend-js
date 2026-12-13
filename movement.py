# vim: noet ts=4 number
"""
	MOVEMENT: where a creature is, and how high, changes with every step it takes (see Creature.step in serve.py) ;
	its birthplace (birth_lat, birth_lon) never does. Both depend on its genetic sequence, and change little at a time:
	- drift: every step, it is carried eastwards, DRIFT_KM at the equator, less towards the poles (cos latitude):
	  the frame of reference the genome moves it in ; a step that changed no base is drift only ;
	- on top of it, the genome's move: as in the DNA walk visualization (static/visualizations/dna_walk.js), the
	  sequence is a walk of one unit per base, A east, C north, G south, T west ; the creature moves by how far the
	  walk's end moved between the sequence before and after the step, WALK_UNIT_KM per unit. A base A that becomes
	  T: 2 units west ; A to C: one west and one north ; and back again when the mutation reverts. Over its life the
	  creature is thus carried, from where the drift alone would have taken it, by the shift of its walk's end since
	  birth (on a sphere, and with the cap below, only roughly) ; at most GENOME_STEP_KM in one step, so a step never
	  goes farther than MAX_STEP_KM = DRIFT_KM + GENOME_STEP_KM ;
	- altitude: GC-rich sequences climb, AT-rich ones descend, at most MAX_STEP_ALT per step ;
	  from 0 m at birth, kept between ALT_MIN and ALT_MAX.
	Sequences in ACGT (the roles, whatever the owner's bases).
"""
from math import asin, atan2, cos, degrees, hypot, radians, sin
from os import environ

EARTH_RADIUS_KM = 6371.0
DRIFT_KM = float(environ.get("MYTHOSIS_DRIFT_KM", .02))	# eastward drift per step, at the equator
WALK_UNIT_KM = float(environ.get("MYTHOSIS_WALK_UNIT_KM", 2))	# one unit of the DNA walk, on the ground
GENOME_STEP_KM = float(environ.get("MYTHOSIS_GENOME_STEP_KM", 21))	# the genome's move, at most, in one step
if min(DRIFT_KM, WALK_UNIT_KM, GENOME_STEP_KM) < 0:
	raise SystemExit("MYTHOSIS_DRIFT_KM, MYTHOSIS_WALK_UNIT_KM and MYTHOSIS_GENOME_STEP_KM cannot be negative")
WALK_STEPS = {'A': (1, 0), 'C': (0, 1), 'G': (0, -1), 'T': (-1, 0)}	# (east, north), as dna_walk.js (right, up)
if "MYTHOSIS_MAX_STEP_KM" in environ:
	raise SystemExit("MYTHOSIS_MAX_STEP_KM is gone: set MYTHOSIS_GENOME_STEP_KM (the genome's part of a step) instead")
MAX_STEP_KM = DRIFT_KM + GENOME_STEP_KM	# the farthest one step goes
MAX_STEP_ALT = float(environ.get("MYTHOSIS_MAX_STEP_ALT", 50))	# metres up or down, at most, in one step
ALT_MIN, ALT_MAX = -11000.0, 8849.0	# deepest trench, highest summit
BIRTH_ALTITUDE = 0.0


def destination(lat, lon, bearing, km):
	"""where km along a great circle from lat, lon (degrees), heading bearing (degrees from north), leads"""
	p1, l1, b, d = radians(lat), radians(lon), radians(bearing), km / EARTH_RADIUS_KM
	p2 = asin(max(-1.0, min(1.0, sin(p1) * cos(d) + cos(p1) * sin(d) * cos(b))))
	l2 = l1 + atan2(sin(b) * sin(d) * cos(p1), cos(d) - sin(p1) * sin(p2))
	return degrees(p2), (degrees(l2) + 540) % 360 - 180


def walk_end(sequence):
	"""where the DNA walk of sequence ends, (east, north) in units, from its start (unknown bases: no step)"""
	east = north = 0
	for base in sequence:
		e, n = WALK_STEPS.get(base, (0, 0))
		east += e
		north += n
	return east, north


def move(lat, lon, altitude, before, after):
	"""
		one step from sequence before to after: the new (lat, lon, altitude) ;
		lat, lon None (a creature from before birthplaces were located): they stay None
	"""
	n = max(len(after), 1)
	if lat is not None and lon is not None:
		# in km, eastwards and northwards: the genome's move (the walk's end, moved), then the drift
		(e0, n0), (e1, n1) = walk_end(before), walk_end(after)
		east, north = (e1 - e0) * WALK_UNIT_KM, (n1 - n0) * WALK_UNIT_KM
		km = hypot(east, north)
		if km > GENOME_STEP_KM:	# the same way, not as far
			east, north = east * GENOME_STEP_KM / km, north * GENOME_STEP_KM / km
		east += DRIFT_KM * cos(radians(lat))
		if hypot(east, north) > 1e-6:	# under a millimetre (e.g. the drift at a pole, cos 90° being a hair over 0): no move
			lat, lon = destination(lat, lon, degrees(atan2(east, north)), hypot(east, north))
	gc = (after.count('G') + after.count('C')) / n
	altitude = (BIRTH_ALTITUDE if altitude is None else altitude) + MAX_STEP_ALT * (2 * gc - 1)
	return lat, lon, max(ALT_MIN, min(ALT_MAX, altitude))
