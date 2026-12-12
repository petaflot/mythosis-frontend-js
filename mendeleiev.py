#!/usr/bin/env python
# vim: noet ts=4 number

#period_sizes = [2, 8, 8, 18, 18, 32, 32]
#print(len(period_sizes))

from prettyprinter import pprint
import periodictable

"""
cp = 0
for i, e in enumerate(periodictable.elements):
	print(f"{e.number:>3}: {e.name:<15} {(e.number-1)//2} {(e.number-1)%2} {cp}", end='\t')
	print(f"{period_sizes[cp]}")
	if (e.number-1)%2:	even.append(e)
	else:				odd.append(e)
	if e.number-1 > sum(period_sizes[:cp]):
		cp += 1


print(odd)
print(even[::-1])
"""


"""
# Get an element
fe = periodictable.Fe

print(fe.name)		  # Iron
print(fe.number)		# 26
print(fe.mass)		  # atomic mass
print(fe.density)
"""

"""
from mendeleev import get_all_elements

from collections import defaultdict
rows = defaultdict(list)

for e in get_all_elements():
	rows[e.period].append(e)

# Print counts
for period in sorted(rows):
	print(f"Period {period}: {len(rows[period])} elements")

periods_len = {period: len(rows[period]) for period in rows}
print(periods_len)
"""

greater_table = list(periodictable.elements)


lastnum = greater_table[-1].number
fake_elements = (
	('Zyphorium', 'Z'),
	('Tavolium', 'Tv'),
	('Kryvion', 'Kv'),
	('Mirellium', 'Mr'),
	('Draxium', 'D'),
	('Veltrium', 'V'),
	('Cyndorium', 'C'),
	('Orivon', 'O'),
	('Fyntherium', 'F'),
	('Quasiron', 'Qa'),
	('Lumivion', 'Lu'),
	('Jovarium', 'Jo'),
	('Prythium', 'Py'),
	('Xandrium', 'Xa'),
	('Vorellium', 'Vo'),
	('Sylevium', 'S'),
	('Nerithium', 'N'),
	('Tavalon', 'Ta'),
	('Krysolite', 'K'),
	('Zenthium', 'Ze'),
	('Orvexium', 'Ox'),
	('Ashenite', 'As'),
	('Dralvium', 'Dl'),
	('Vexolium', 'Vx'),
	('Crynthium', 'Cn'),
	('Auralithium', 'A'),
	('Xyphorium', 'Xp'),
	('Jorvium', 'Jv'),
	('Klyvion', 'Ky'),
	('Zerathium', 'Zh'),
	('Oryllium', 'Or'),
	('Morwenium', 'Mo'),
	('Tidelium', 'Ti'),
	('Sylvarium', 'Sv'),
	('Nerovium', 'Nv'),
	('Trivonium', 'Tr'),
	('Krythonium', 'Kt'),
	('Zalvium', 'Zl'),
	('Quarrium', 'Q'),
	('Fynvium', 'Fy'),
	('Nocturnium', 'No'),
	('Velorium', 'Ve'),
	('Cytherium', 'Ct'),
	('Belmorium', 'Be'),
	('Xyrivium', 'Xr'),
	('Calidrium', 'Ca'),
	('Klytherium', 'Kl'),
	('Halvenite', 'Ha'),
	('Ystrium', 'Ys'),
	('Gorvalium', 'Go'),
	('Wenthorium', 'We'),
	('Pellanium', 'Pe'),
	('Ilvarite', 'I'),
	('Ebrenium', 'Eb'),
	('Helion', 'He'),
	('Marrowite', 'Ma'),
	('Quellium', 'Qe'),
	('Ruvanium', 'Ru'),
	('Solderon', 'So'),
	('Thessium', 'Th'),
	('Umbrium', 'Um'),
	('Vanthium', 'Va'),
	('Wyrmium', 'Wy'),
	('Gallorite', 'Ga'),
	('Bracium', 'Br'),
	('Corvenium', 'Co'),
	('Delphium', 'De'),
	('Emberon', 'Em'),
	('Faldrium', 'Fa'),
	('Grenadium', 'Gr'),
	('Heplodite', 'Hp'),
	('Isarium', 'Is'),
	('Javelite', 'Ja'),
	('Kestrium', 'Ke'),
	('Lorvanium', 'L'),
	('Moravite', 'Mv'),
	('Nimbrium', 'Ni'),
	('Obsidium', 'Ob'),
	('Pyrallium', 'Pr'),
	('Quintarium', 'Qi'),
	('Rhodanite', 'Rh'),
	('Selenor', 'Se'),
	('Tamarium', 'Tm'),
	('Ulvenite', 'Ul'),
	('Vespium', 'Vs'),
	('Wolvanium', 'Wo'),
	('Yarrowite', 'Ya'),
	('Zircalon', 'Zi'),
	('Amberium', 'Am'),
	('Bastionite', 'Ba'),
	('Celestrum', 'Ce'),
	('Duskium', 'Du'),
	('Elvarium', 'E'),
	('Frostium', 'Fr'),
	('Glimmerite', 'Gl'),
	('Hollowite', 'Ho'),
	('Irridon', 'Ir'),
	('Jaspium', 'Js'),
	('Kelvanite', 'Ka'),
	('Lazurium', 'La'),
	('Mistrelium', 'Mi'),
	('Cobaltrine', 'Cb'),
	('Sundarite', 'Su'),
	('Riverium', 'Ri'),
	('Thornalite', 'To'),
	('Opalith', 'Op'),
	('Vireonium', 'Vi'),
	('Brightium', 'Bi'),
	('Echolite', 'Ec'),
	('Saffronium', 'Sa'),
	('Wintrium', 'Wi'),
)

for e in fake_elements:
	a = periodictable.core._AtomBase()
	a.number = (lastnum := lastnum+1)
	a.name, a.symbol = e
	greater_table.append(a)

#print(greater_table)
#exit(1)

period_sizes=[2, 8, 8, 18, 18, 32, 32, 50, 50, 72, 72, 98, 98]
def assign_periods(num_elements = 118+len(fake_elements)):
	"""
	Assign periods to elements based on period_sizes.

	:param num_elements: Total number of elements in the table
	:param period_sizes: List of electron capacities per period
	:return: List where index corresponds to element number (starting at 1) and value is its period
	"""
	periods = []
	element_index = 0

	for period_number, size in enumerate(period_sizes, start=1):
		for _ in range(size):
			if element_index >= num_elements:
				break
			periods.append(period_number)
			element_index += 1

	return periods

even, odd = [], []

periods = assign_periods()
#print(len(periods))
#print(periods)

all_elements = list(periodictable.elements)
#all_elements = greater_table

for i, e in enumerate(all_elements):
	e.period = periods[i]-1
	#print(e.period)
	e.sqrt_of_half_of_period = int(pow(period_sizes[periods[i]-1]//2,1/2))
	#print(f"{e.number:>3}: {e.name:<15} {(e.number-1)//2} {(e.number-1)%2} {e.period}")
	if (e.number-1)%2:	even.append(e)
	else:				odd.append(e)

elements_by_quadrant = [[],[],[],[]]
def process_half(lst, is_even=0):
	p = None
	for e in lst:
		if p != e.period:
			p = e.period
			#print()
		#print(f"({e.period}){e.number:>3}:{e.symbol:<2}", end=' ')
		e.quad = is_even*2 + e.period%2
		#print(f"({e.period//2},{is_even},{e.period%2}){e.number:>3}:{e.symbol:<2}", end=' ')
		#print(f"({e.quad}){e.number:>3}:{e.symbol:<2}", end=' ')
		elements_by_quadrant[e.quad].append(e)
		
process_half(odd)
process_half(even[::-1], is_even=1)
#print()
#pprint(elements_by_quadrant)
#for q in elements_by_quadrant:
#	print(len(q))

#print(elements_by_quadrant[0])


def element_names():
	"""atomic number -> (symbol, name): the real elements (periodictable), then the fictional ones above"""
	return {e.number: (e.symbol, e.name) for e in greater_table if e.number > 0}	# number 0 is periodictable's neutron

def fake_element_names():
	"""the fictional elements only, in order: [(symbol, name), ...] ; the game numbers them from 1, like the real table"""
	return [(e.symbol, e.name) for e in greater_table[len(all_elements):]]

if __name__ == '__main__':	# analysis and plot ; importing this module only builds the tables
	import matplotlib.pyplot as plt
	from mpl_toolkits.mplot3d import Axes3D  # needed for 3D plotting
	import numpy as np


	#from collections import defaultdict
	#not_all_have_prop = defaultdict(bool)

	props = dir(periodictable.H)[39:]
	all_have_prop = {p: True for p in props}
	for e in all_elements:
		#print(e)
		for p in props:
			try:
				a = getattr(e,p)
				#print(f"{p}: {getattr(e,p,'n/a')}")
				if a in (None, 'unavailable') or str(a) == 'unknown':
					raise AttributeError
				if type(a) not in (int, float):
					raise AttributeError
				#print(f"{e}: {p}={a}")
			except AttributeError:
				#not_all_have_prop[p] = True
				all_have_prop[p] = False

	#print(all_have_prop)
	for p in all_have_prop.keys():
		if all_have_prop[p]:
			print(f"*** {p} {type(getattr(all_elements[0],p))} ***")
			#for e in all_elements:
			#	a = getattr(e,p)
			#	print(f"\t{type(a)}:{a}")
	#exit(1)


	# Create some data
	#t = np.linspace(0, 1, len(all_elements))
	t = [e.number for e in all_elements]
	#x = np.sin(t)
	#y = np.cos(t)
	x = [e.charge for e in all_elements]
	#print(x)
	y = [e.mass for e in all_elements]
	#print(y)
	z = t  # z grows linearly

	# Create a figure
	fig = plt.figure()
	ax = fig.add_subplot(111, projection='3d')



	#coords = [(1, 2, 0), (3, 4, 0), (5, 1, 0)]
	#labels = ['A', 'B', 'C']
	labels = [e.symbol for e in all_elements]
	#coords = [(e.sqrt_of_half_of_period if e.quad//2 else -e.sqrt_of_half_of_period, e.sqrt_of_half_of_period if e.quad%2 else -e.sqrt_of_half_of_period, ((e.number+1)//4)) for e in all_elements]
	coords = [(e.number if e.quad//2 else -e.number, e.number+1 if e.quad%2 else -e.number+1, 0*((e.number+1)//4)) for e in all_elements]

	# Plot text on XY plane at Z=0
	for (x, y, z), label in zip(coords, labels):
		#print(f"{x:>2},{y:>2},{(z+1)//4:>3},{label}")
		print(f"{x:>4}, {y:>4}, {z:>3},{label}")
		ax.text(x/100, y/100, z, label, color='red', fontsize=8, ha='center', va='center')



	#ax.plot(x, y, z, label='3D Line', color='blue')

	# Optional: add points at the line
	#ax.scatter(x, y, z, color='red', s=10)

	# Labels
	ax.set_xlabel('charge')
	ax.set_ylabel('mass')
	ax.set_zlabel('atomic_number')
	ax.set_title('Periodic Icosahedric Table of Elements')

	ax.legend()
	plt.show()
