# /blindspots

Use the `coop-workflow` skill.

Find what I don't know I don't know about this task, before you start it. Read-only:
make no edits and run no writes.

1. **My hypothesis first.** Use the hypothesis I already gave. If I have yet to give one, ask me for my own guess at the answer or approach in a
   sentence or two. A bad guess is fine. If I have none, say so and go on with what I
   told you.
2. Take what I gave you (the request, the objects, the constraints) and what you can
   read read-only (`data_doc` lineage, the project contract). Do not solve the task.
3. List up to **7 blind spots**, each as: the thing I may be missing, why it matters
   here, and the one read-only check that would settle it. Cover at least: who consumes
   the result, what changes downstream, data conditions (nulls, late or duplicate
   rows, refresh windows), permission or environment boundaries, and anything in my
   own request that can be read two ways.
4. Separate **what you checked** (with the tool result or `file:line`) from **what you
   are guessing**. Mark guesses as guesses.
5. End with the **one question** whose answer would change the plan the most.

Do not pad the list. If there are only two real blind spots, give two.
