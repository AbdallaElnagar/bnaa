//! Encrypted local database for the Benaa desktop app (Phase 0 proof).
//!
//! The database file is encrypted with SQLCipher. The key is supplied by the
//! caller (in later phases it lives in Windows Credential Manager and never
//! touches disk in plaintext). Opening with a wrong key must fail — that is
//! the Phase 0 gate proof, covered by the tests below.

use rusqlite::{Connection, OptionalExtension};
use std::path::Path;

pub type Result<T> = std::result::Result<T, rusqlite::Error>;

fn apply_key(conn: &Connection, key: &str) -> Result<()> {
    // PRAGMA key must be the first statement on the connection. The key is
    // bound as a parameter via pragma_update to avoid SQL injection through
    // key material.
    conn.pragma_update(None, "key", key)?;
    // Force SQLCipher to actually decrypt the header now; a wrong key
    // surfaces here as "file is not a database" instead of on first use.
    let _: Option<i64> = conn
        .query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get(0))
        .optional()?;
    Ok(())
}

/// Open (creating if needed) the encrypted database at `path` with `key`.
/// Returns an error if the file exists and `key` is wrong.
pub fn open_encrypted(path: &Path, key: &str) -> Result<Connection> {
    let conn = Connection::open(path)?;
    apply_key(&conn, key)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    Ok(conn)
}

/// SQLCipher version string, or `None` if this build has no cipher support
/// (which would mean plain SQLite — a Phase 0 failure).
pub fn cipher_version(conn: &Connection) -> Result<Option<String>> {
    conn.query_row("PRAGMA cipher_version", [], |r| r.get(0))
        .optional()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_db(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "benaa-phase0-{}-{}",
            std::process::id(),
            name
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("benaa.db")
    }

    #[test]
    fn sqlcipher_is_compiled_in() {
        let path = temp_db("cipher");
        let conn = open_encrypted(&path, "correct horse battery staple").unwrap();
        let version = cipher_version(&conn).unwrap();
        assert!(
            version.is_some(),
            "cipher_version is empty: this is plain SQLite, not SQLCipher"
        );
    }

    #[test]
    fn correct_key_reads_back_written_data() {
        let path = temp_db("roundtrip");
        {
            let conn = open_encrypted(&path, "s3cret-key").unwrap();
            conn.execute_batch(
                "CREATE TABLE probe (id INTEGER PRIMARY KEY, note TEXT NOT NULL);
                 INSERT INTO probe (note) VALUES ('مهمة تجريبية');",
            )
            .unwrap();
        }
        let conn = open_encrypted(&path, "s3cret-key").unwrap();
        let note: String = conn
            .query_row("SELECT note FROM probe WHERE id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(note, "مهمة تجريبية");
    }

    #[test]
    fn wrong_key_is_rejected() {
        let path = temp_db("wrongkey");
        {
            let conn = open_encrypted(&path, "the-real-key").unwrap();
            conn.execute_batch(
                "CREATE TABLE probe (id INTEGER PRIMARY KEY, note TEXT NOT NULL);
                 INSERT INTO probe (note) VALUES ('secret');",
            )
            .unwrap();
        }
        // Phase 0 gate: a wrong key must not open the database.
        let result = open_encrypted(&path, "not-the-key");
        assert!(result.is_err(), "wrong key opened the encrypted database");
    }

    #[test]
    fn database_file_is_not_plaintext_sqlite() {
        let path = temp_db("plaintext");
        {
            let conn = open_encrypted(&path, "the-real-key").unwrap();
            conn.execute_batch(
                "CREATE TABLE probe (id INTEGER PRIMARY KEY, note TEXT NOT NULL);
                 INSERT INTO probe (note) VALUES ('secret-note-marker');",
            )
            .unwrap();
        }
        let bytes = std::fs::read(&path).unwrap();
        assert!(
            !bytes.starts_with(b"SQLite format 3"),
            "file has a plaintext SQLite header"
        );
        assert!(
            !bytes
                .windows(b"secret-note-marker".len())
                .any(|w| w == b"secret-note-marker"),
            "plaintext data found in the database file"
        );
    }
}
