CREATE TABLE discussion (seq INTEGER PRIMARY KEY AUTOINCREMENT, target TEXT NOT NULL, body TEXT NOT NULL, nonce TEXT UNIQUE NOT NULL, actor TEXT NOT NULL, stamp INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX discussion_target ON discussion(target, seq);
--> statement-breakpoint
CREATE TABLE receipts (reader TEXT NOT NULL, item TEXT NOT NULL, PRIMARY KEY(reader,item));
--> statement-breakpoint
CREATE TABLE pairings (digest TEXT PRIMARY KEY, reader TEXT NOT NULL, expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE devices (digest TEXT PRIMARY KEY, reader TEXT NOT NULL);
