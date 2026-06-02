#!/usr/bin/env python
# vim: noet ts=4 number

class MutationImpossible(Exception): pass
class StasisAchieved(Exception): pass
class ForcedMutation(Exception):
	def __init__(self, count):
		self.count = count	# how many pairs were forcibly changed by the player
