//! Keeps one world on disk, so it survives a restart.
//!
//! The whole world is one file, replaced in one step before a change is answered. That is simple
//! and safe, and costs time in proportion to the size of the world on every change. A world with
//! very many events will need an append-only log instead.

use crate::WorldKernel;
use crate::federation::FederationState;
use crate::server::OntologyType;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

const FORMAT: u32 = 1;

#[derive(Deserialize)]
pub struct SavedWorld {
    pub format: u32,
    pub kernel: WorldKernel,
    pub federation: FederationState,
    pub ontology: BTreeMap<String, OntologyType>,
}

#[derive(Serialize)]
struct SavedWorldRef<'a> {
    format: u32,
    kernel: &'a WorldKernel,
    federation: &'a FederationState,
    ontology: &'a BTreeMap<String, OntologyType>,
}

pub struct Store {
    dir: PathBuf,
    file: PathBuf,
    /// Held for the life of the process, so two kernels never write the same world.
    _lock: File,
}

impl Store {
    pub fn open(dir: &Path) -> io::Result<Self> {
        fs::create_dir_all(dir)?;
        let lock = File::create(dir.join("void-kernel.lock"))?;
        lock.try_lock()
            .map_err(|e| io::Error::other(format!("{} is in use by another void-kernel ({e})", dir.display())))?;
        Ok(Self { dir: dir.to_path_buf(), file: dir.join("void-kernel-world.json"), _lock: lock })
    }

    /// The saved world, or `None` when this directory has never held one.
    pub fn load(&self) -> io::Result<Option<SavedWorld>> {
        let raw = match fs::read(&self.file) {
            Ok(raw) => raw,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e),
        };
        let unreadable = |why: String| io::Error::other(format!("cannot read {}: {why}", self.file.display()));
        let saved: SavedWorld = serde_json::from_slice(&raw).map_err(|e| unreadable(e.to_string()))?;
        if saved.format != FORMAT {
            return Err(unreadable(format!("format {} is not {FORMAT}", saved.format)));
        }
        Ok(Some(saved))
    }

    pub fn save(
        &self,
        kernel: &WorldKernel,
        federation: &FederationState,
        ontology: &BTreeMap<String, OntologyType>,
    ) -> io::Result<()> {
        let raw = serde_json::to_vec(&SavedWorldRef { format: FORMAT, kernel, federation, ontology })?;
        let next = self.file.with_extension("json.next");
        let mut out = File::create(&next)?;
        out.write_all(&raw)?;
        out.sync_all()?;
        fs::rename(&next, &self.file)?;
        File::open(&self.dir)?.sync_all()
    }
}
