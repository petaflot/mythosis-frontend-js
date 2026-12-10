#!/usr/bin/env python
# vim: noet ts=4 number

from pendulum import now

class MutationImpossible(Exception):
	def __init__(self, creature_name):
		self.when = now()
		self.creature_name = creature_name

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
