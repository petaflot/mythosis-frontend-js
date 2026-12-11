#!/usr/bin/env python
# vim: noet ts=4 number

from pendulum import now

class MutationImpossible(Exception):
	"""
		no resource available for one of the links ; the details are for server-side debugging only,
		the player only gets human_readable()
	"""
	def __init__(self, creature_name, position=None, missing=None, weights=None):
		super().__init__(creature_name)	# str(e) is the creature name, whatever the details
		self.when = now()
		self.creature_name = creature_name
		self.position = position	# index of the link that could not be built
		self.missing = missing		# norm_squared of its candidate resources that are exhausted (weight <= 0)
		self.weights = weights		# environmental weight of each of its candidates

	def human_readable(self, locale='C'):
		return f"Mutation required some unavailable resource ; {self.creature_name} has died."


class StasisAchieved(Exception):
	def __init__(self, seq, creature_name):
		self.seq = seq
		self.when = now()

	def human_readable(self, locale='C'):
		return "No room left for mutations - level up!"


class ForcedMutation(Exception):
	def __init__(self, count):
		self.count = count	# how many pairs were forcibly changed by the player
