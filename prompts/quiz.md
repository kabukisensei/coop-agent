# /quiz

Use the `coop-workflow` skill.

Before I accept this change, quiz me on it. Read-only: report and ask, change nothing.

1. Read the diff (`git diff`, or the objects changed this session) as if someone else
   wrote it.
2. Write **3 to 5 questions** that I could only answer if I understood the change: what
   a specific line does and why, what a default does on an edge case, what breaks
   downstream if it is wrong, what the checks would have missed. Pick lines at random
   across the diff, not only the headline change. At least one question must be about
   a decision you made for me that I did not ask for.
3. Ask them **one at a time** and wait for my answer. Do not show the answers first.
4. Grade each answer against the diff, with the `file:line` that shows it. Where I am
   wrong or unsure, explain it in two lines.
5. End with a verdict: **ready to accept**, or **read these parts again** with the
   list. Never skip a question I got wrong to reach a pass.

A quiz is optional. Use it on risky changes: production, destructive statements,
shared semantic models, anything someone else will maintain.
