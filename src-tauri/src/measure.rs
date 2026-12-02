// Opt-in timing of the show path. When SPEKTRUM_MEASURE is set, every show
// appends a line to measure.log in the app data folder:
//   shown_ms   from the request to the native window being shown
//   painted_ms from the request to the webview's first frame after that

use std::{
    fs::OpenOptions,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Instant,
};

use tauri::{AppHandle, Manager};

pub struct Measure {
    log: PathBuf,
    pending: Mutex<Option<Pending>>,
}

struct Pending {
    requested: Instant,
    shown_ms: f64,
}

impl Measure {
    pub fn from_env(data: &Path) -> Option<Self> {
        std::env::var_os("SPEKTRUM_MEASURE").map(|_| Self {
            log: data.join("measure.log"),
            pending: Mutex::new(None),
        })
    }
}

pub fn shown(app: &AppHandle, requested: Instant) {
    if let Some(measure) = app.try_state::<Measure>() {
        let shown_ms = requested.elapsed().as_secs_f64() * 1000.0;
        *measure.pending.lock().unwrap() = Some(Pending {
            requested,
            shown_ms,
        });
    }
}

// The UI calls this after the first frame that follows a focus.
#[tauri::command]
pub fn painted(app: AppHandle) {
    let Some(measure) = app.try_state::<Measure>() else {
        return;
    };
    let Some(pending) = measure.pending.lock().unwrap().take() else {
        return;
    };
    let painted_ms = pending.requested.elapsed().as_secs_f64() * 1000.0;
    let line = format!(
        "shown_ms={:.1} painted_ms={painted_ms:.1}\n",
        pending.shown_ms
    );
    if let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&measure.log)
    {
        let _ = file.write_all(line.as_bytes());
    }
}
