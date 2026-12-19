//! The standard installer, carried at the end of this program's own file:
//! `[this program][standard installer][meta JSON][payload length u64][meta length u32]["FDMSETUP"]`.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::Path;

pub const MAGIC: &[u8; 8] = b"FDMSETUP";
const TAIL: u64 = 8 + 4 + 8;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Meta {
    pub version: String,
    /// Of the standard installer, so a damaged download is never run.
    pub sha256: String,
    /// What the installed files take up, for the progress bar.
    pub installed_bytes: u64,
}

pub struct Payload {
    pub meta: Meta,
    start: u64,
    len: u64,
}

impl Payload {
    /// None when this program carries nothing (a bare development build).
    pub fn find(exe: &Path) -> io::Result<Option<Payload>> {
        let mut f = File::open(exe)?;
        let size = f.metadata()?.len();
        if size < TAIL {
            return Ok(None);
        }
        f.seek(SeekFrom::Start(size - TAIL))?;
        let mut tail = [0u8; TAIL as usize];
        f.read_exact(&mut tail)?;
        if &tail[12..] != MAGIC {
            return Ok(None);
        }
        let len = u64::from_le_bytes(tail[..8].try_into().unwrap());
        let meta_len = u32::from_le_bytes(tail[8..12].try_into().unwrap()) as u64;
        let bad = || io::Error::new(io::ErrorKind::InvalidData, "damaged installer");
        let meta_at = size.checked_sub(TAIL + meta_len).ok_or_else(bad)?;
        let start = meta_at.checked_sub(len).ok_or_else(bad)?;
        f.seek(SeekFrom::Start(meta_at))?;
        let mut raw = vec![0u8; meta_len as usize];
        f.read_exact(&mut raw)?;
        Ok(Some(Payload { meta: serde_json::from_slice(&raw).map_err(|_| bad())?, start, len }))
    }

    /// Write the standard installer to `to`; an error if it isn't exactly what was packed.
    pub fn extract(&self, exe: &Path, to: &Path, on: &dyn Fn(f64)) -> io::Result<()> {
        let mut f = File::open(exe)?;
        f.seek(SeekFrom::Start(self.start))?;
        let mut out = File::create(to)?;
        let mut sum = Sha256::new();
        let mut buf = vec![0u8; 1 << 20];
        let mut left = self.len;
        while left > 0 {
            let n = f.read(&mut buf[..(left.min(1 << 20)) as usize])?;
            if n == 0 {
                return Err(io::ErrorKind::UnexpectedEof.into());
            }
            sum.update(&buf[..n]);
            out.write_all(&buf[..n])?;
            left -= n as u64;
            on(1.0 - left as f64 / self.len as f64);
        }
        out.sync_all()?;
        let got: String = sum.finalize().iter().map(|b| format!("{b:02x}")).collect();
        if got != self.meta.sha256 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "damaged installer"));
        }
        Ok(())
    }
}

/// Put `installer` at the end of `exe` (what the build does).
pub fn pack(exe: &Path, installer: &Path, version: &str, installed_bytes: u64, out: &Path) -> io::Result<Meta> {
    let body = std::fs::read(installer)?;
    let sha256 = Sha256::digest(&body).iter().map(|b| format!("{b:02x}")).collect();
    let meta = Meta { version: version.into(), sha256, installed_bytes };
    let raw = serde_json::to_vec(&meta)?;
    let mut f = File::create(out)?;
    f.write_all(&std::fs::read(exe)?)?;
    f.write_all(&body)?;
    f.write_all(&raw)?;
    f.write_all(&(body.len() as u64).to_le_bytes())?;
    f.write_all(&(raw.len() as u32).to_le_bytes())?;
    f.write_all(MAGIC)?;
    Ok(meta)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_packed_comes_out_the_same_and_damage_is_noticed() {
        let d = std::env::temp_dir().join(format!("fdm-setup-test-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let (exe, inner, out, back) = (d.join("a"), d.join("b"), d.join("c"), d.join("e"));
        std::fs::write(&exe, b"program").unwrap();
        assert!(Payload::find(&exe).unwrap().is_none());
        let body: Vec<u8> = (0..3_000_000u32).map(|i| (i * 31) as u8).collect();
        std::fs::write(&inner, &body).unwrap();
        pack(&exe, &inner, "3.4.2", 42, &out).unwrap();
        let p = Payload::find(&out).unwrap().unwrap();
        assert_eq!((p.meta.version.as_str(), p.meta.installed_bytes), ("3.4.2", 42));
        p.extract(&out, &back, &|_| {}).unwrap();
        assert_eq!(std::fs::read(&back).unwrap(), body);
        let mut broken = std::fs::read(&out).unwrap();
        broken[1000] ^= 1;
        std::fs::write(&out, broken).unwrap();
        assert!(Payload::find(&out).unwrap().unwrap().extract(&out, &back, &|_| {}).is_err());
        std::fs::remove_dir_all(&d).unwrap();
    }
}
