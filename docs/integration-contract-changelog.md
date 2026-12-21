# Integration contract changelog

- **v1 — 2026-12-21:** согласовано с Spotify Track Review. Зафиксированы статусы `confirmed` / `rejected` / `ambiguous` для выбранного Spotify ID (`scope: candidate`, ровно один ID), отдельный `no_spotify_match` на уровне источника, несколько подтверждённых ID отдельными решениями, JSONL-снимок с идемпотентным повторным импортом и явным `supersedes_decision_id`; отсутствие записи не отменяет решение.
