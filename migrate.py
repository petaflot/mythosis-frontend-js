#!/usr/bin/env python
# vim: noet ts=4 number
"""
	Bring a database created by an older version of db.py up to its SCHEMA ; run by hand, the server does not
	(it only warns when the database is out of date, see db.schema_problems).

	usage: python migrate.py [DB]	(default: $MYTHOSIS_DB, else mythosis.db next to db.py)

	A copy of the database is made first (DB.bak-YYYYMMDD-HHMMSS). Every step checks what is there, so running
	this on an up-to-date database changes nothing.
	NOTE creatures stored as text (before packed sequences) are not converted: start from a new database
"""
import sys
import shutil
import sqlite3
from datetime import datetime
from os import path

import db


def columns(c, table):
	return {row['name'] for row in c.execute(f"PRAGMA table_info({table})")}


def migrate(c):
	"""applies every step that is needed ; returns what was done, as readable lines"""
	done = []

	def add_columns(table, *specs):
		have = columns(c, table)
		for name, decl in specs:
			if name not in have:
				c.execute(f"ALTER TABLE {table} ADD COLUMN {name} {decl}")
				done.append(f"{table}: added {name}")

	add_columns('creatures',
		('mutations', "INTEGER NOT NULL DEFAULT 0"),
		('died_at', "TEXT"),
		('death_cause', "TEXT"),
		('growth_sequence', "BLOB"),
		('growth_len', "INTEGER"),
	)
	if 'buried_at' in columns(c, 'creatures'):	# burying was a separate step: the deceased now go straight to the Sematary
		c.execute("ALTER TABLE creatures DROP COLUMN buried_at")
		done.append("creatures: dropped buried_at")

	user_columns = columns(c, 'users')
	if 'can_destroy' not in user_columns:
		# accounts created before this setting existed keep the ability to clear their corpses
		c.execute("ALTER TABLE users ADD COLUMN can_destroy INTEGER NOT NULL DEFAULT 0")
		c.execute("UPDATE users SET can_destroy = 1")
		done.append("users: added can_destroy (set for every existing account)")
	add_columns('users',
		('can_slaughter', "INTEGER NOT NULL DEFAULT 0"),
		('is_god', "INTEGER NOT NULL DEFAULT 0"),
		('charset', f"TEXT NOT NULL DEFAULT '{db.DEFAULT_CHARSET}'"),
		('credits', "INTEGER NOT NULL DEFAULT 0"),
		('first_name', "TEXT"),
		('last_name', "TEXT"),
		('email', "TEXT"),
	)

	if 'previous_len' not in columns(c, 'stasis_discoveries'):
		# one row per stasis sequence before paths were recorded: kept, as reached from no known previous sequence
		c.execute("ALTER TABLE stasis_discoveries RENAME TO stasis_discoveries_old")
		c.executescript(db.STASIS_DISCOVERIES)
		old = columns(c, 'stasis_discoveries_old')
		c.execute(f"""
			INSERT INTO stasis_discoveries (stasis_sequence, stasis_len, previous_sequence, previous_len, user_id, creature_id, bonus, found_at)
			SELECT stasis_sequence, stasis_len, X'', 0, user_id, creature_id, {'bonus' if 'bonus' in old else 0}, found_at
			FROM stasis_discoveries_old
		""")
		c.execute("DROP TABLE stasis_discoveries_old")
		done.append("stasis_discoveries: rebuilt with previous sequences (existing rows have none)")
	add_columns('stasis_discoveries',
		('forced', "INTEGER NOT NULL DEFAULT 0"),
	)
	# after stasis_discoveries is up to date (its bonus column)
	if 'score' not in columns(c, 'users'):
		# what a new account starts with, plus what its discoveries earned so far
		c.execute("ALTER TABLE users ADD COLUMN score INTEGER NOT NULL DEFAULT 0")
		c.execute("UPDATE users SET score = ? + COALESCE((SELECT SUM(bonus) FROM stasis_discoveries s WHERE s.user_id = users.id), 0)",
			(db.START_SCORE,))
		done.append(f"users: added score ({db.START_SCORE} for every existing account, plus its discoveries' rewards)")

	c.commit()
	return done


def main():
	# TODO serve.py does not accept sth else than default
	db_path = sys.argv[1] if len(sys.argv) > 1 else db.DB_PATH

	if not path.exists(db_path):
		sys.exit(f"{db_path}: no such database (a new one needs no migration: db.py creates it)")
	backup = f"{db_path}.bak-{datetime.now():%Y%m%d-%H%M%S}"
	shutil.copy2(db_path, backup)
	print(f"backup: {backup}")

	c = sqlite3.connect(db_path)
	c.row_factory = sqlite3.Row
	c.executescript(db.SCHEMA)	# tables added since (they need nothing more)
	done = migrate(c)
	print('\n'.join(done) if done else "nothing to do: already up to date")
	if problems := db.schema_problems(c):
		sys.exit("still out of date: " + ' ; '.join(problems))
	c.close()


if __name__ == '__main__':
	main()
