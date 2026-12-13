- a forced mutation seems to iterate on the previous value (mutation ignored?)

Known side effects:
- Resources: live_creature notes that building a creature takes resources from the environment. Each Set sequence therefore takes them again, like a server restart would.
- Unknown source: the rebuilt creature (after a god edited a sequence) has no previous sequence. If its first step after an edit reaches stasis, it's recorded with an unknown source (50 credits).

- Death: a dead creature's resources aren't returned. There's a TODO about corpses in chose_environmental.

Something I noticed in the original matchmaker, which I kept as is: the check that decides whether another round is needed only looks at the first link. It compares chain[0] with its pruned copy:
- if the first link changed, another round runs;
- if not, it returns the old chain, dropping whatever pruning happened at the other links in that round.
