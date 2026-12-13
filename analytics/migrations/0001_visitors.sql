CREATE TABLE visitors (
  day TEXT NOT NULL,
  visitor TEXT NOT NULL,
  seen INTEGER NOT NULL,
  opens INTEGER NOT NULL,
  PRIMARY KEY (day, visitor)
) WITHOUT ROWID;

CREATE INDEX visitors_seen ON visitors (seen, visitor);
