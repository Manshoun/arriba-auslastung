-- Rohdaten: ein Messpunkt pro Bereich alle 5 Minuten.
CREATE TABLE samples (
  area     INTEGER NOT NULL,   -- Ticos organizationUnitId (10001 Erlebnisbad, 10002 Sauna)
  ts       INTEGER NOT NULL,   -- Unix-Sekunden (UTC), auf die Minute gerundet
  count    INTEGER NOT NULL,   -- personCount
  capacity INTEGER NOT NULL,   -- maxPersonCount
  PRIMARY KEY (area, ts)
) WITHOUT ROWID;

-- Stunden-Rollup in Ortszeit (Europe/Berlin). Wird bei jedem Messpunkt aus
-- den Rohdaten der Stunde neu berechnet, kann also jederzeit neu aufgebaut werden.
CREATE TABLE hourly (
  area      INTEGER NOT NULL,
  day       TEXT    NOT NULL,  -- YYYY-MM-DD (Ortszeit)
  hour      INTEGER NOT NULL,  -- 0..23 (Ortszeit)
  weekday   INTEGER NOT NULL,  -- 1 = Montag .. 7 = Sonntag
  n_samples INTEGER NOT NULL,
  sum_count INTEGER NOT NULL,
  sum_cap   INTEGER NOT NULL,
  peak      INTEGER NOT NULL,  -- höchster Messwert der Stunde; 0 = geschlossen
  PRIMARY KEY (area, day, hour)
) WITHOUT ROWID;

CREATE INDEX hourly_by_day ON hourly (day);
