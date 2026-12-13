- a forced mutation seems to iterate on the previous value (mutation ignored?)

Known side effects:
- Resources: live_creature notes that building a creature takes resources from the environment. Each Set sequence therefore takes them again, like a server restart would.
- Unknown source: the rebuilt creature (after a god edited a sequence) has no previous sequence. If its first step after an edit reaches stasis, it's recorded with an unknown source (50 credits).

- Death: a dead creature's resources aren't returned. There's a TODO about corpses in chose_environmental.

Something I noticed in the original matchmaker, which I kept as is: the check that decides whether another round is needed only looks at the first link. It compares chain[0] with its pruned copy:
- if the first link changed, another round runs;
- if not, it returns the old chain, dropping whatever pruning happened at the other links in that round.


I found one related (deaths return resources to the environment) leak and left it alone, since the Environment is still unfinished. In four places a creature is dropped from memory without dying:
- after a server error during a step or a growth;
- when an admin changes a player's bases;
- when god mode sets a sequence.

Its resources are not given back. When the creature is used again it is rebuilt from the database and takes its resources from the environment a second time, so each such event removes about one genome's worth of resources for good. The fix would be a call to release_resources() before each of those drops. Should I add it?
