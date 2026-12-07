CREATE TABLE IF NOT EXISTS latest (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    observed_ms INTEGER NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('live', 'stale', 'unavailable')),
    reason TEXT,
    payload TEXT
);
