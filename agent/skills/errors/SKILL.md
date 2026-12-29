---
name: errors
description: Show on a Passe Activity error card that this session is working on it. Use at the start of a task about an error, failure or stuck button shown in Passe, including one described only by a screenshot of a card.
---

# Linking this session to an error

1. Run `passe errors`. It lists the errors open under Activity, each with an id, title and target.
2. If one of them is the error this task is about, run `passe errors take <id>`. Match both the title and the target; do not take an error on a guess.
3. If none matches, continue without linking.

The card then names this session until the session ends or the task is done. A session started with the card's own fix button is linked already.
