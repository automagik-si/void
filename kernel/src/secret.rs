//! The secret of a world. Whoever asks the kernel anything shows it, so that no other program's page, no website and no
//! other account of this computer gets in. It is made at the first start, in the world's own folder, for this account only.
//! Nothing prints it. The bridge reads the same file.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::Path;

pub const FILE: &str = "void-kernel.token";
const BYTES: usize = 32;

/// The secret kept in `dir`. A new one is made when there is none, when it is cut short, and when others could read it.
pub fn of(dir: &Path) -> io::Result<String> {
    let file = dir.join(FILE);
    match fs::metadata(&file) {
        Ok(meta) if meta.permissions().mode() & 0o077 == 0 => {
            let kept = fs::read_to_string(&file)?.trim().to_string();
            if kept.len() == BYTES * 2 && kept.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Ok(kept);
            }
        }
        Ok(_) => {}
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    let mut raw = [0u8; BYTES];
    File::open("/dev/urandom")?.read_exact(&mut raw)?;
    let made: String = raw.iter().map(|b| format!("{b:02x}")).collect();
    let next = dir.join(format!("{FILE}.next"));
    match fs::remove_file(&next) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
        _ => {}
    }
    let mut out = OpenOptions::new().write(true).create_new(true).mode(0o600).open(&next)?;
    out.write_all(made.as_bytes())?;
    out.sync_all()?;
    fs::rename(&next, &file)?;
    Ok(made)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_is_made_once_and_only_for_this_account() {
        let dir = std::env::temp_dir().join(format!("void-kernel-secret-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let mode = || fs::metadata(dir.join(FILE)).unwrap().permissions().mode() & 0o777;
        let first = of(&dir).unwrap();
        assert_eq!((first.len(), mode()), (64, 0o600));
        assert_eq!(of(&dir).unwrap(), first, "the same after a restart");
        // Others could read it, or a start was interrupted: a new one.
        fs::set_permissions(dir.join(FILE), fs::Permissions::from_mode(0o644)).unwrap();
        fs::write(dir.join(format!("{FILE}.next")), "half").unwrap();
        let second = of(&dir).unwrap();
        assert_ne!(second, first);
        assert_eq!(mode(), 0o600);
        fs::write(dir.join(FILE), &second[..20]).unwrap();
        assert_eq!(of(&dir).unwrap().len(), 64);
        fs::remove_dir_all(dir).unwrap();
    }
}
