CREATE TABLE IF NOT EXISTS latest_detail (
    report_second INTEGER NOT NULL,
    soc REAL NOT NULL,
    odometer_km REAL NOT NULL,
    range_km REAL NOT NULL,
    updated_ms INTEGER NOT NULL,
    observed_ms INTEGER NOT NULL,
    telemetry TEXT NOT NULL,
    PRIMARY KEY (report_second, soc, odometer_km, range_km)
);
CREATE INDEX IF NOT EXISTS latest_detail_expiration ON latest_detail (observed_ms);
