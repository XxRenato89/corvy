mod ocr;
mod levels;
mod live;
mod orb;
mod overlay;
mod uia;
mod record;
mod win32;

use serde_json::{json, Value};
use std::io::{self, BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process;
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::Instant;
use windows::Win32::UI::WindowsAndMessaging::SetProcessDPIAware;

static START_TIME: OnceLock<Instant> = OnceLock::new();
static STDOUT_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn str_arg(args: &Value, key: &str) -> String {
    args.get(key)
        .and_then(|v| match v {
            Value::String(s) => Some(s.clone()),
            Value::Number(n) => Some(n.to_string()),
            _ => None,
        })
        .unwrap_or_default()
}

fn int_arg(args: &Value, key: &str, def: i64) -> i64 {
    args.get(key)
        .and_then(|v| {
            v.as_i64()
                .or_else(|| v.as_str().and_then(|s| s.trim().parse::<i64>().ok()))
        })
        .unwrap_or(def)
}

fn bool_arg(args: &Value, key: &str, def: bool) -> bool {
    args.get(key)
        .and_then(|v| {
            v.as_bool()
                .or_else(|| v.as_str().map(|s| s.eq_ignore_ascii_case("true")))
        })
        .unwrap_or(def)
}

fn monitor_flag_path(args: &Value) -> PathBuf {
    let custom = str_arg(args, "flagPath");
    if !custom.is_empty() {
        return PathBuf::from(custom);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(bin_dir) = exe.parent() {
            if let Some(data_dir) = bin_dir.parent() {
                if data_dir.file_name().and_then(|n| n.to_str()) == Some("data") {
                    return data_dir.join("monitor2-off.flag");
                }
            }
        }
    }
    PathBuf::from("data/monitor2-off.flag")
}

fn query_arg(args: &Value) -> String {
    let q = str_arg(args, "query");
    if !q.is_empty() {
        return q;
    }
    let t = str_arg(args, "title");
    if !t.is_empty() {
        return t;
    }
    str_arg(args, "target")
}

/// Lista de teclas virtuales de un argumento (vacía si no viene).
fn vks_arg(args: &Value, key: &str) -> Vec<u8> {
    args.get(key)
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|x| x.as_u64().map(|n| n as u8)).collect())
        .unwrap_or_default()
}

fn dispatch(cmd: &str, args: &Value) -> Value {
    match cmd {
        "ping" => {
            let uptime_ms = START_TIME.get().map(|t| t.elapsed().as_millis() as u64).unwrap_or(0);
            json!({
                "ok": true,
                "pid": process::id(),
                "uptimeMs": uptime_ms,
                "backend": "rust"
            })
        }
        "windows" => {
            let wins = win32::list_windows();
            json!({ "ok": true, "windows": wins })
        }
        "processes" => {
            let procs = win32::list_processes();
            json!({ "ok": true, "processes": procs })
        }
        "top_processes" => {
            let limit = int_arg(args, "limit", 8).clamp(1, 50) as usize;
            let mut procs = win32::list_processes();
            procs.sort_by(|a, b| b.ram_mb.cmp(&a.ram_mb));
            procs.truncate(limit);
            json!({ "ok": true, "processes": procs })
        }
        "foreground" => match win32::last_user_window() {
            Some(w) => json!({ "ok": true, "window": w }),
            None => json!({ "ok": false, "notFound": true, "error": "No hay una ventana activa reciente que no sea de Corvy." }),
        },
        "focus" => {
            let pid = int_arg(args, "pid", 0).max(0) as u32;
            let hwnd = int_arg(args, "hwnd", 0) as isize;
            let q = query_arg(args);
            match win32::focus_window(pid, hwnd, &q) {
                Ok(w) => {
                    uia::invalidate_cache();
                    json!({ "ok": true, "pid": w.pid, "hwnd": w.hwnd, "process": w.process, "title": w.title })
                }
                Err(e) => json!({ "ok": false, "notFound": true, "error": e }),
            }
        }
        "close" => {
            let pid = int_arg(args, "pid", 0).max(0) as u32;
            let hwnd = int_arg(args, "hwnd", 0) as isize;
            let q = query_arg(args);
            let force = bool_arg(args, "force", false);
            match win32::close_window(pid, hwnd, &q, force) {
                Ok(v) => {
                    uia::invalidate_cache();
                    v
                }
                Err(e) => json!({ "ok": false, "notFound": true, "error": e }),
            }
        }
        "move" => {
            let pid = int_arg(args, "pid", 0).max(0) as u32;
            let hwnd = int_arg(args, "hwnd", 0) as isize;
            let q = query_arg(args);
            let mode = {
                let m = str_arg(args, "mode");
                if m.is_empty() { "monitor1".to_string() } else { m }
            };
            match win32::move_window(pid, hwnd, &q, &mode) {
                Ok(w) => {
                    uia::invalidate_cache();
                    json!({ "ok": true, "pid": w.pid, "hwnd": w.hwnd, "process": w.process, "title": w.title, "mode": mode })
                }
                Err(e) => json!({ "ok": false, "error": e }),
            }
        }
        "media" => {
            let key = {
                let k = str_arg(args, "key");
                if k.is_empty() { "play_pause".to_string() } else { k }
            };
            let steps = int_arg(args, "steps", 1).clamp(1, 25) as u32;
            match win32::send_media(&key, steps) {
                Ok(()) => json!({ "ok": true, "action": key, "steps": steps }),
                Err(e) => json!({ "ok": false, "error": e }),
            }
        }
        "clipboard_get" => match win32::clipboard_get() {
            Ok(text) => json!({ "ok": true, "text": text }),
            Err(e) => json!({ "ok": false, "error": e, "text": "" }),
        },
        "clipboard_set" => {
            let text = str_arg(args, "text");
            match win32::clipboard_set(&text) {
                Ok(()) => json!({ "ok": true, "text": text }),
                Err(e) => json!({ "ok": false, "error": e }),
            }
        }
        "monitors_status" => win32::monitors_status(&monitor_flag_path(args)),
        "monitors_set" => {
            let id = int_arg(args, "id", 1).max(0) as u32;
            let on = bool_arg(args, "on", true);
            match win32::monitors_set(id, on, &monitor_flag_path(args)) {
                Ok(v) => v,
                Err(e) => json!({ "ok": false, "message": e, "error": e }),
            }
        }
        "power_idle" => json!({ "ok": true, "idleSeconds": win32::idle_seconds() }),
        "power_screen_off" => {
            win32::screen_off();
            json!({ "ok": true })
        }
        "power_lock" => match win32::lock_workstation() {
            Ok(()) => json!({ "ok": true }),
            Err(e) => json!({ "ok": false, "error": e }),
        },
        "power_active_guid" => match win32::power_active_guid() {
            Ok(guid) => json!({ "ok": true, "guid": guid }),
            Err(e) => json!({ "ok": false, "error": e }),
        },
        "power_set_plan" => {
            let guid = str_arg(args, "guid");
            match win32::power_set_plan(&guid) {
                Ok(()) => json!({ "ok": true, "guid": guid }),
                Err(e) => json!({ "ok": false, "error": e }),
            }
        }
        "mouse_move" => {
            let x = int_arg(args, "x", 0) as i32;
            let y = int_arg(args, "y", 0) as i32;
            win32::mouse_move(x, y);
            json!({ "ok": true, "x": x, "y": y })
        }
        "mouse_click" => {
            let x = int_arg(args, "x", 0) as i32;
            let y = int_arg(args, "y", 0) as i32;
            let btn = {
                let b = str_arg(args, "button");
                if b.is_empty() { "left".to_string() } else { b }
            };
            let dbl = bool_arg(args, "double", false);
            let show_overlay = bool_arg(args, "overlay", true);
            win32::mouse_click(x, y, &btn, dbl, &vks_arg(args, "mods"), show_overlay);
            json!({ "ok": true, "x": x, "y": y, "button": btn, "double": dbl })
        }
        "mouse_drag" => {
            let from = (int_arg(args, "x1", 0) as i32, int_arg(args, "y1", 0) as i32);
            let to = (int_arg(args, "x2", 0) as i32, int_arg(args, "y2", 0) as i32);
            win32::mouse_path(&[from, to], "left", &[], 160, bool_arg(args, "overlay", true));
            json!({ "ok": true, "from": from, "to": to })
        }
        "mouse_path" => {
            let points: Vec<(i32, i32)> = args
                .get("points")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|p| Some((p.get(0)?.as_i64()? as i32, p.get(1)?.as_i64()? as i32)))
                        .collect()
                })
                .unwrap_or_default();
            if points.len() < 2 {
                return json!({ "ok": false, "error": "Faltan puntos (mínimo 2)" });
            }
            let button = str_arg(args, "button");
            let duration = int_arg(args, "durationMs", 250).clamp(40, 8000) as u64;
            win32::mouse_path(&points, &button, &vks_arg(args, "mods"), duration, bool_arg(args, "overlay", true));
            json!({ "ok": true, "points": points.len(), "from": points[0], "to": points[points.len() - 1] })
        }
        "mouse_scroll" => {
            let delta = int_arg(args, "delta", -3) as i32;
            win32::mouse_scroll(delta, &vks_arg(args, "mods"));
            json!({ "ok": true, "delta": delta })
        }
        "key_type" => {
            let text = str_arg(args, "text");
            let enter = bool_arg(args, "enter", false);
            win32::key_type(&text, enter);
            json!({ "ok": true, "length": text.chars().count() })
        }
        "hotkey" => {
            let vks = vks_arg(args, "vks");
            if vks.is_empty() {
                json!({ "ok": false, "error": "Faltan vks" })
            } else {
                win32::send_hotkey(&vks);
                json!({ "ok": true, "count": vks.len() })
            }
        }
        "overlay_pulse" => {
            let x = int_arg(args, "x", 0) as i32;
            let y = int_arg(args, "y", 0) as i32;
            let w = int_arg(args, "w", 48) as i32;
            let h = int_arg(args, "h", 48) as i32;
            let dur = int_arg(args, "durationMs", 280).clamp(120, 1500) as u32;
            overlay::pulse(x, y, w, h, dur);
            json!({ "ok": true, "x": x, "y": y, "w": w, "h": h })
        }
        "overlay_status" => {
            let text = str_arg(args, "text");
            let visible = bool_arg(args, "visible", !text.trim().is_empty());
            let ttl_ms = int_arg(args, "ttlMs", 6000).clamp(800, 15000) as u32;
            overlay::status(&text, visible, ttl_ms);
            json!({ "ok": true, "visible": visible, "text": text })
        }
        "overlay_orb" => match orb::set(args.get("state").and_then(|v| v.as_str()).unwrap_or("off")) {
            Ok(()) => json!({ "ok": true }),
            Err(e) => json!({ "ok": false, "error": e }),
        },
        "volume" => match levels::volume(args.get("value").and_then(|v| v.as_i64()), args.get("delta").and_then(|v| v.as_i64())) {
            Ok(level) => json!({ "ok": true, "level": level }),
            Err(e) => json!({ "ok": false, "error": e }),
        },
        "brightness" => {
            let levels = levels::brightness(args.get("value").and_then(|v| v.as_i64()), args.get("delta").and_then(|v| v.as_i64()));
            json!({ "ok": !levels.is_empty(), "levels": levels })
        }
        "snapshot_ui" => {
            let pid = int_arg(args, "pid", 0).max(0) as u32;
            let mut hwnd = int_arg(args, "hwnd", 0) as isize;
            let q = query_arg(args);
            let force = bool_arg(args, "force", false);
            if hwnd == 0 && (pid > 0 || !q.is_empty()) {
                if let Some(w) = win32::resolve_window(pid, 0, &q) {
                    hwnd = w.hwnd;
                }
            }
            let limit = int_arg(args, "limit", uia::DEFAULT_LIMIT as i64).max(1) as usize;
            match uia::snapshot_ui(hwnd, force, limit) {
                Ok(snap) => json!({
                    "ok": true,
                    "window": snap.window,
                    "items": snap.items,
                    "cached": snap.cached
                }),
                Err(e) => json!({ "ok": false, "error": e }),
            }
        }
        "uia_act" => {
            let pid = int_arg(args, "pid", 0).max(0) as u32;
            let mut hwnd = int_arg(args, "hwnd", 0) as isize;
            let q = query_arg(args);
            if hwnd == 0 && (pid > 0 || !q.is_empty()) {
                if let Some(w) = win32::resolve_window(pid, 0, &q) {
                    hwnd = w.hwnd;
                }
            }
            let name = str_arg(args, "name");
            let typ = str_arg(args, "type");
            let action = {
                let a = str_arg(args, "action");
                if a.is_empty() { "invoke".to_string() } else { a }
            };
            let value = str_arg(args, "value");
            let x = int_arg(args, "x", 0) as i32;
            let y = int_arg(args, "y", 0) as i32;
            if name.trim().is_empty() && typ != "Edit" && typ != "ComboBox" {
                return json!({ "ok": false, "error": "Falta name del control" });
            }
            match uia::act(hwnd, &typ, &name, x, y, &action, &value) {
                Ok(r) => json!({
                    "ok": true, "method": r.method, "type": r.r#type, "name": r.name,
                    "x": r.x, "y": r.y, "pending": r.pending
                }),
                Err(e) => json!({ "ok": false, "error": e }),
            }
        }
        "monitors_list" => json!({
            "ok": true,
            "monitors": win32::ordered_monitors().iter().enumerate().map(|(i, m)| json!({
                "index": i, "primary": m.primary, "x": m.bounds.left, "y": m.bounds.top,
                "w": m.bounds.right - m.bounds.left, "h": m.bounds.bottom - m.bounds.top
            })).collect::<Vec<_>>()
        }),
        "frame" => match live::capture(
            int_arg(args, "monitor", 0),
            int_arg(args, "width", 1280) as i32,
            int_arg(args, "quality", 60).clamp(20, 95) as u8,
            &str_arg(args, "since"),
        ) {
            Ok(Some(f)) => json!({ "ok": true, "hash": f.hash, "w": f.width, "h": f.height, "jpeg": live::base64(&f.jpeg) }),
            Ok(None) => json!({ "ok": true, "same": true }),
            Err(e) => json!({ "ok": false, "error": e }),
        },
        "mouse_button" => {
            win32::mouse_button(&str_arg(args, "button"), bool_arg(args, "down", false));
            json!({ "ok": true })
        }
        "record_start" => {
            let apps = args.get("singleKeyApps").and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_lowercase())).filter(|s| !s.is_empty()).collect())
                .unwrap_or_default();
            match record::start(int_arg(args, "maxSeconds", 600).max(5) as u64, apps) {
                Ok(()) => json!({ "ok": true }),
                Err(e) => json!({ "ok": false, "error": e }),
            }
        }
        "element_at" => match record::element_at_point(int_arg(args, "x", 0) as i32, int_arg(args, "y", 0) as i32) {
            Ok(el) => json!({ "ok": true, "el": el }),
            Err(e) => json!({ "ok": false, "error": e }),
        },
        "record_status" => record::status(int_arg(args, "since", 0).max(0) as usize),
        "record_stop" => record::stop(),
        "screenshot" => {
            let mut out_path = str_arg(args, "path");
            if out_path.is_empty() {
                let home = std::env::var("USERPROFILE").unwrap_or_else(|_| "C:\\Users\\Public".to_string());
                let dir = Path::new(&home).join("Downloads").join("Corvy").join("Capturas");
                let _ = std::fs::create_dir_all(&dir);
                let ts = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                out_path = dir.join(format!("pc-{ts}.png")).to_string_lossy().to_string();
            } else if let Some(parent) = Path::new(&out_path).parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            let (vx, vy, vw, vh) = win32::virtual_screen_bounds();
            let x = int_arg(args, "x", vx as i64) as i32;
            let y = int_arg(args, "y", vy as i64) as i32;
            let w = int_arg(args, "w", vw as i64) as i32;
            let h = int_arg(args, "h", vh as i64) as i32;
            match win32::capture_png_bytes(x, y, w, h) {
                Ok(bytes) => match std::fs::write(&out_path, bytes) {
                    Ok(()) => json!({ "ok": true, "path": out_path, "w": w, "h": h }),
                    Err(e) => json!({ "ok": false, "error": format!("Write error: {e}") }),
                },
                Err(e) => json!({ "ok": false, "error": e }),
            }
        }
        "launch" => {
            let target = str_arg(args, "target");
            let launch_args = str_arg(args, "args");
            if target.is_empty() {
                json!({ "ok": false, "error": "Falta target" })
            } else {
                match win32::launch_target(&target, &launch_args) {
                    Ok(()) => json!({ "ok": true, "target": target }),
                    Err(e) => json!({ "ok": false, "error": e }),
                }
            }
        }
        "ocr_screen" => {
            let pid = int_arg(args, "pid", 0).max(0) as u32;
            let hwnd = int_arg(args, "hwnd", 0) as isize;
            let target = str_arg(args, "target");
            let mon = int_arg(args, "monitor", 0).max(0) as usize;
            let query = str_arg(args, "query");
            let (rx, ry, rw, rh) = win32::resolve_capture_region(pid, hwnd, &target, mon);
            match win32::capture_png_bytes(rx, ry, rw, rh) {
                Ok(bytes) => match ocr::recognize_region(rx, ry, rw, rh, &bytes, &query) {
                    Ok(out) => serde_json::to_value(out).unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string() })),
                    Err(e) => json!({ "ok": false, "error": e }),
                },
                Err(e) => json!({ "ok": false, "error": e }),
            }
        }
        "ocr_click" => {
            let query = str_arg(args, "query");
            if query.trim().is_empty() {
                return json!({ "ok": false, "error": "Falta query de texto para OCR" });
            }
            let pid = int_arg(args, "pid", 0).max(0) as u32;
            let hwnd = int_arg(args, "hwnd", 0) as isize;
            let target = str_arg(args, "target");
            let mon = int_arg(args, "monitor", 0).max(0) as usize;
            let btn = {
                let b = str_arg(args, "button");
                if b.is_empty() { "left".to_string() } else { b }
            };
            let dbl = bool_arg(args, "double", false);
            let show_overlay = bool_arg(args, "overlay", true);
            let (rx, ry, rw, rh) = win32::resolve_capture_region(pid, hwnd, &target, mon);
            match win32::capture_png_bytes(rx, ry, rw, rh) {
                Ok(bytes) => match ocr::recognize_region(rx, ry, rw, rh, &bytes, &query) {
                    Ok(out) => {
                        if let Some(m) = out.r#match {
                            if show_overlay {
                                overlay::pulse(m.cx, m.cy, m.w, m.h, 280);
                            }
                            win32::mouse_click(m.cx, m.cy, &btn, dbl, &[], false);
                            json!({ "ok": true, "matched": m.text, "x": m.cx, "y": m.cy })
                        } else {
                            json!({ "ok": false, "notFound": true, "error": format!("No encontré el texto \"{query}\" en pantalla.") })
                        }
                    }
                    Err(e) => json!({ "ok": false, "error": e }),
                },
                Err(e) => json!({ "ok": false, "error": e }),
            }
        }
        "composite" => {
            let stop_on_error = bool_arg(args, "stopOnError", true);
            let steps = args
                .get("steps")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            if steps.is_empty() {
                return json!({ "ok": false, "error": "Faltan steps en composite" });
            }
            let mut results = Vec::with_capacity(steps.len());
            let mut all_ok = true;
            for step in steps {
                let scmd = str_arg(&step, "cmd");
                let sargs = step.get("args").cloned().unwrap_or_else(|| json!({}));
                let delay_ms = int_arg(&step, "delayMs", 0).clamp(0, 5000) as u64;
                if delay_ms > 0 {
                    thread::sleep(std::time::Duration::from_millis(delay_ms));
                }
                let r = dispatch(&scmd, &sargs);
                let ok = r.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
                results.push(r);
                if !ok {
                    all_ok = false;
                    if stop_on_error {
                        break;
                    }
                }
            }
            json!({ "ok": all_ok, "results": results })
        }
        _ => json!({ "ok": false, "error": format!("Comando desconocido: {cmd}") }),
    }
}

fn handle_line(line: &str) -> String {
    let parsed: Result<Value, _> = serde_json::from_str(line);
    match parsed {
        Ok(req) => {
            let id = str_arg(&req, "id");
            let cmd = str_arg(&req, "cmd");
            let args = req.get("args").cloned().unwrap_or_else(|| json!({}));
            let mut res = dispatch(&cmd, &args);
            if let Some(obj) = res.as_object_mut() {
                obj.insert("id".to_string(), Value::String(id));
            }
            serde_json::to_string(&res).unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string() }).to_string())
        }
        Err(e) => json!({ "id": "", "ok": false, "error": format!("JSON inválido: {e}") }).to_string(),
    }
}

fn start_tcp(host: &str, port: u16) {
    let addr = format!("{host}:{port}");
    if let Ok(listener) = TcpListener::bind(&addr) {
        thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                thread::spawn(move || {
                    let Ok(reader_stream) = stream.try_clone() else { return };
                    let reader = BufReader::new(reader_stream);
                    let mut writer = stream;
                    for line in reader.lines().map_while(Result::ok) {
                        if line.trim().is_empty() {
                            continue;
                        }
                        let resp = handle_line(&line);
                        if writer.write_all(resp.as_bytes()).is_err() || writer.write_all(b"\n").is_err() {
                            break;
                        }
                        let _ = writer.flush();
                    }
                });
            }
        });
    }
}

fn main() {
    let _ = START_TIME.set(Instant::now());
    let _ = STDOUT_LOCK.set(Mutex::new(()));
    unsafe {
        let _ = SetProcessDPIAware();
    }

    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut stdio = false;
    let mut port: u16 = 0;
    let mut host = "127.0.0.1".to_string();

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--stdio" => stdio = true,
            "--port" if i + 1 < args.len() => {
                i += 1;
                port = args[i].parse::<u16>().unwrap_or(0);
            }
            "--host" if i + 1 < args.len() => {
                i += 1;
                host = args[i].clone();
            }
            _ => {}
        }
        i += 1;
    }
    if !stdio && port == 0 {
        stdio = true;
    }
    win32::start_foreground_tracker();
    if port > 0 {
        start_tcp(&host, port);
    }

    if stdio {
        let stdin = io::stdin();
        let reader = BufReader::new(stdin.lock());
        let stdout = Arc::new(io::stdout());
        for line in reader.lines().map_while(Result::ok) {
            if line.trim().is_empty() {
                continue;
            }
            let resp = handle_line(&line);
            if let Ok(_guard) = STDOUT_LOCK.get().unwrap().lock() {
                let mut out = stdout.lock();
                let _ = out.write_all(resp.as_bytes());
                let _ = out.write_all(b"\n");
                let _ = out.flush();
            }
        }
    } else {
        loop {
            thread::park();
        }
    }
}
