# /devil

Use the `coop-workflow` skill.

Argue the other side of a decision I have taken a stance on (a design, a pattern, a
model split, a deploy approach). Read-only: no edits, no writes.

1. State my position back in one sentence, in my words, so I can correct it.
2. Make the **strongest honest case against it**, as the best advocate of the
   alternative would, in at most 5 points. Each point names a concrete consequence for
   this estate (an object, a refresh path, a consumer, a cost), not a general
   principle. Where built lineage (`data_doc`) or the local catalog snapshot can test a
   point, read it and cite the result. Run no SQL and no live query here; put any live
   check in step 3 for me to approve.
3. Say **what would have to be true for my position to be wrong**, and give one check I
   can run to find out (a query, a lineage lookup, a measured timing). A check beats
   your own stated confidence.
4. Say what the alternative costs, so the case is not one-sided.
5. Stop. Do not rule between the sides and do not change the plan; I decide.

This is the same model arguing against itself, so say where it was likely to agree
with me too easily. Client work stays on the model coop is signed in to; do not send
client data to another model or tool for a second opinion.
