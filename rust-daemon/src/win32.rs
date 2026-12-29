use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::ffi::OsStr;
use std::fs;
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::Duration;
use windows::core::{PCWSTR, PWSTR};
use windows::Win32::Devices::Display::{
    DestroyPhysicalMonitors, GetNumberOfPhysicalMonitorsFromHMONITOR,
    GetPhysicalMonitorsFromHMONITOR, GetVCPFeatureAndVCPFeatureReply, SetVCPFeature,
    PHYSICAL_MONITOR,
};
use windows::Win32::Foundation::{BOOL, HWND, LPARAM, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject,
    EnumDisplayMonitors, GetDC, GetDIBits, GetMonitorInfoW, MonitorFromPoint, ReleaseDC,
    SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HDC, HMONITOR,
    MONITORINFO, MONITOR_DEFAULTTOPRIMARY, SRCCOPY,
};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, OpenClipboard, SetClipboardData,
};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Power::{PowerGetActiveScheme, PowerSetActiveScheme};
use windows::Win32::System::Shutdown::LockWorkStation;
use windows::Win32::System::ProcessStatus::K32GetProcessMemoryInfo;
use windows::Win32::System::ProcessStatus::PROCESS_MEMORY_COUNTERS;
use windows::Win32::System::SystemInformation::GetTickCount;
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, TerminateProcess, PROCESS_NAME_WIN32,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    keybd_event, mouse_event, MapVirtualKeyW, MAPVK_VK_TO_VSC, MOUSE_EVENT_FLAGS, GetLastInputInfo, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD,
    KEYBDINPUT, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, LASTINPUTINFO, MOUSEEVENTF_LEFTDOWN,
    MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_WHEEL,
    VIRTUAL_KEY,
};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetClassNameW, GetCursorPos, GetForegroundWindow, GetSystemMetrics, GetWindowRect,
    GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible, IsZoomed, MoveWindow,
    PostMessageW, SetCursorPos, SetForegroundWindow, ShowWindow, ShowWindowAsync, HWND_BROADCAST,
    SC_MONITORPOWER, SM_CMONITORS, SM_CXSCREEN, SM_CXVIRTUALSCREEN, SM_CYSCREEN,
    SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SW_MAXIMIZE, SW_MINIMIZE,
    SW_RESTORE, SW_SHOWNORMAL, WM_CLOSE, WM_SYSCOMMAND,
};

use crate::overlay;

const CF_UNICODETEXT: u32 = 13;
const VCP_POWER_MODE: u8 = 0xD6;

#[derive(Clone, Serialize)]
pub struct WindowInfo {
    pub pid: u32,
    pub hwnd: isize,
    pub process: String,
    pub title: String,
    pub monitor: usize,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub maximized: bool,
    pub exe: String,
}

#[derive(Clone, Serialize)]
pub struct ProcessInfo {
    pub pid: u32,
    pub process: String,
    pub title: String,
    pub hwnd: isize,
    #[serde(rename = "ramMB")]
    pub ram_mb: u64,
}

#[derive(Clone)]
pub struct MonitorRect {
    pub primary: bool,
    pub bounds: RECT,
    pub work: RECT,
}

fn to_wide(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
}

fn is_ignored_proc(name: &str) -> bool {
    matches!(
        name.to_lowercase().as_str(),
        "shellexperiencehost"
            | "searchhost"
            | "lockapp"
            | "dwm"
            | "textinputhost"
            | "applicationframehost"
    )
}

pub fn ordered_monitors() -> Vec<MonitorRect> {
    unsafe extern "system" fn mon_cb(
        hmon: HMONITOR,
        _hdc: HDC,
        _rc: *mut RECT,
        data: LPARAM,
    ) -> BOOL {
        let list = &mut *(data.0 as *mut Vec<MonitorRect>);
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if GetMonitorInfoW(hmon, &mut mi).as_bool() {
            list.push(MonitorRect {
                primary: (mi.dwFlags & 1) != 0,
                bounds: mi.rcMonitor,
                work: mi.rcWork,
            });
        }
        BOOL(1)
    }

    let mut list: Vec<MonitorRect> = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(mon_cb), LPARAM(&mut list as *mut _ as isize));
    }
    list.sort_by(|a, b| {
        b.primary
            .cmp(&a.primary)
            .then_with(|| a.bounds.left.cmp(&b.bounds.left))
    });
    list
}

fn process_name_for_pid(pid: u32) -> String {
    let full = exe_path_for_pid(pid);
    Path::new(&full)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_string()
}

fn exe_path_for_pid(pid: u32) -> String {
    unsafe {
        let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return String::new();
        };
        let mut buf = [0u16; 512];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
        let _ = windows::Win32::Foundation::CloseHandle(h);
        if !ok || len == 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..len as usize])
    }
}

pub fn list_windows() -> Vec<WindowInfo> {
    struct EnumState {
        monitors: Vec<MonitorRect>,
        proc_cache: HashMap<u32, (String, String)>,
        out: Vec<WindowInfo>,
    }

    unsafe extern "system" fn win_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let st = &mut *(lparam.0 as *mut EnumState);
        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }
        let mut title_buf = [0u16; 256];
        let tlen = GetWindowTextW(hwnd, &mut title_buf);
        if tlen <= 0 {
            return BOOL(1);
        }
        let mut r = RECT::default();
        if GetWindowRect(hwnd, &mut r).is_err() {
            return BOOL(1);
        }
        let w = r.right - r.left;
        let h = r.bottom - r.top;
        if w < 60 || h < 40 {
            return BOOL(1);
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return BOOL(1);
        }
        let (pname, exe) = st
            .proc_cache
            .entry(pid)
            .or_insert_with(|| {
                let full = exe_path_for_pid(pid);
                let stem = Path::new(&full).file_stem().and_then(|s| s.to_str()).unwrap_or("").to_string();
                (stem, full)
            })
            .clone();
        if is_ignored_proc(&pname) {
            return BOOL(1);
        }
        let title = String::from_utf16_lossy(&title_buf[..tlen as usize]);
        let cx = r.left + w / 2;
        let cy = r.top + h / 2;
        let mut mon = 1usize;
        for (idx, m) in st.monitors.iter().enumerate() {
            if cx >= m.bounds.left && cx < m.bounds.right && cy >= m.bounds.top && cy < m.bounds.bottom {
                mon = idx + 1;
                break;
            }
        }
        st.out.push(WindowInfo {
            pid,
            hwnd: hwnd.0 as isize,
            process: pname,
            title,
            monitor: mon,
            x: r.left,
            y: r.top,
            w,
            h,
            maximized: IsZoomed(hwnd).as_bool(),
            exe,
        });
        BOOL(1)
    }

    let mut state = EnumState {
        monitors: ordered_monitors(),
        proc_cache: HashMap::new(),
        out: Vec::new(),
    };
    unsafe {
        let _ = EnumWindows(Some(win_cb), LPARAM(&mut state as *mut _ as isize));
    }
    state.out
}

pub fn list_processes() -> Vec<ProcessInfo> {
    let wins = list_windows();
    let mut win_by_pid: HashMap<u32, (String, isize)> = HashMap::new();
    for w in wins {
        win_by_pid.entry(w.pid).or_insert((w.title, w.hwnd));
    }

    let mut out = Vec::new();
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return out;
        };
        let mut pe = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snap, &mut pe).is_ok() {
            loop {
                let end = pe.szExeFile.iter().position(|&c| c == 0).unwrap_or(pe.szExeFile.len());
                let raw_name = String::from_utf16_lossy(&pe.szExeFile[..end]);
                let name = raw_name.strip_suffix(".exe").unwrap_or(&raw_name).to_string();
                if !name.is_empty() && !is_ignored_proc(&name) {
                    let mut ram_mb = 0u64;
                    if let Ok(hp) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pe.th32ProcessID) {
                        let mut pmc = PROCESS_MEMORY_COUNTERS::default();
                        if K32GetProcessMemoryInfo(hp, &mut pmc, std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32).as_bool() {
                            ram_mb = (pmc.WorkingSetSize as u64) / (1024 * 1024);
                        }
                        let _ = windows::Win32::Foundation::CloseHandle(hp);
                    }
                    let (title, hwnd) = win_by_pid.get(&pe.th32ProcessID).cloned().unwrap_or_default();
                    out.push(ProcessInfo {
                        pid: pe.th32ProcessID,
                        process: name,
                        title,
                        hwnd,
                        ram_mb,
                    });
                }
                if Process32NextW(snap, &mut pe).is_err() {
                    break;
                }
            }
        }
        let _ = windows::Win32::Foundation::CloseHandle(snap);
    }
    out
}

pub fn resolve_window(pid: u32, hwnd: isize, query: &str) -> Option<WindowInfo> {
    let wins = list_windows();
    if hwnd > 0 {
        if let Some(w) = wins.iter().find(|w| w.hwnd == hwnd) {
            return Some(w.clone());
        }
    }
    if pid > 0 {
        if let Some(w) = wins.iter().find(|w| w.pid == pid) {
            return Some(w.clone());
        }
    }
    let q = query.trim().to_lowercase();
    if !q.is_empty() {
        return wins
            .iter()
            .find(|w| w.process.to_lowercase() == q)
            .or_else(|| wins.iter().find(|w| w.process.to_lowercase().contains(&q)))
            .or_else(|| wins.iter().find(|w| w.title.to_lowercase().contains(&q)))
            .cloned();
    }
    None
}

pub fn focus_window(pid: u32, hwnd: isize, query: &str) -> Result<WindowInfo, String> {
    let w = resolve_window(pid, hwnd, query).ok_or_else(|| "Ventana no encontrada".to_string())?;
    unsafe {
        let h = HWND(w.hwnd as *mut _);
        keybd_event(0x12, 0, Default::default(), 0);
        keybd_event(0x12, 0, KEYEVENTF_KEYUP, 0);
        let _ = ShowWindowAsync(h, SW_RESTORE);
        let _ = SetForegroundWindow(h);
    }
    Ok(w)
}

/// Espera hasta `max_ms` a que la ventana desaparezca (o quede oculta, p. ej. apps que se van a la bandeja).
fn wait_window_gone(hwnd: isize, max_ms: u64) -> bool {
    let h = HWND(hwnd as *mut _);
    let mut waited = 0u64;
    loop {
        unsafe {
            if !IsWindow(h).as_bool() || !IsWindowVisible(h).as_bool() {
                return true;
            }
        }
        if waited >= max_ms {
            return false;
        }
        thread::sleep(Duration::from_millis(60));
        waited += 60;
    }
}

pub fn close_window(pid: u32, hwnd: isize, query: &str, force: bool) -> Result<serde_json::Value, String> {
    if let Some(w) = resolve_window(pid, hwnd, query) {
        let mut forced = false;
        unsafe {
            let _ = PostMessageW(HWND(w.hwnd as *mut _), WM_CLOSE, WPARAM(0), LPARAM(0));
        }
        // Verificación: WM_CLOSE es una petición; la app puede preguntar "¿Guardar cambios?" y seguir abierta.
        let mut closed = wait_window_gone(w.hwnd, 450);
        if !closed && force && w.pid > 0 {
            unsafe {
                if let Ok(hp) = OpenProcess(PROCESS_TERMINATE, false, w.pid) {
                    let _ = TerminateProcess(hp, 1);
                    let _ = windows::Win32::Foundation::CloseHandle(hp);
                    forced = true;
                }
            }
            closed = wait_window_gone(w.hwnd, 600);
        }
        return Ok(serde_json::json!({
            "ok": closed,
            "closed": closed,
            "forced": forced,
            "pending": !closed,
            "reason": if closed { "" } else { "La ventana sigue abierta: probablemente pide confirmar (¿guardar cambios?)." },
            "pid": w.pid,
            "hwnd": w.hwnd,
            "process": w.process,
            "title": w.title,
            "exe": w.exe,
            "x": w.x, "y": w.y, "w": w.w, "h": w.h,
            "monitor": w.monitor,
            "maximized": w.maximized
        }));
    }

    let q = query.trim().to_lowercase();
    if !q.is_empty() {
        let mut count = 0u32;
        let mut matched = String::new();
        let mut hwnds: Vec<isize> = Vec::new();
        for p in list_processes() {
            let pn = p.process.to_lowercase();
            if pn == q || pn.contains(&q) {
                matched = p.process.clone();
                if p.hwnd != 0 {
                    unsafe {
                        let _ = PostMessageW(HWND(p.hwnd as *mut _), WM_CLOSE, WPARAM(0), LPARAM(0));
                    }
                    hwnds.push(p.hwnd);
                    count += 1;
                } else if force {
                    unsafe {
                        if let Ok(hp) = OpenProcess(PROCESS_TERMINATE, false, p.pid) {
                            let _ = TerminateProcess(hp, 1);
                            let _ = windows::Win32::Foundation::CloseHandle(hp);
                            count += 1;
                        }
                    }
                }
            }
        }
        if count > 0 {
            let still_open = hwnds.iter().filter(|h| !wait_window_gone(**h, 450)).count();
            let closed = still_open == 0;
            return Ok(serde_json::json!({
                "ok": closed,
                "closed": closed,
                "pending": !closed,
                "reason": if closed { "" } else { "Una ventana sigue abierta: probablemente pide confirmar (¿guardar cambios?)." },
                "process": matched,
                "count": count
            }));
        }
    }

    Err("Ventana o proceso no encontrado".to_string())
}

fn monitor_index_of(screens: &[MonitorRect], x: i32, y: i32) -> usize {
    for (idx, m) in screens.iter().enumerate() {
        if x >= m.bounds.left && x < m.bounds.right && y >= m.bounds.top && y < m.bounds.bottom {
            return idx;
        }
    }
    0
}

pub fn move_window(pid: u32, hwnd: isize, query: &str, mode: &str) -> Result<WindowInfo, String> {
    let w = resolve_window(pid, hwnd, query).ok_or_else(|| "Ventana no encontrada".to_string())?;
    let h = HWND(w.hwnd as *mut _);
    let m = mode.trim().to_lowercase();

    unsafe {
        if m == "min" || m == "minimize" {
            let _ = ShowWindowAsync(h, SW_MINIMIZE);
            return Ok(w);
        }
        if m == "max" || m == "maximize" {
            let _ = ShowWindowAsync(h, SW_MAXIMIZE);
            return Ok(w);
        }

        let was_max = IsZoomed(h).as_bool();
        let _ = ShowWindow(h, SW_RESTORE);

        let parts: Vec<&str> = m.split(',').collect();
        if parts.len() == 4 {
            if let (Ok(cx), Ok(cy), Ok(cw), Ok(ch)) = (
                parts[0].trim().parse::<i32>(),
                parts[1].trim().parse::<i32>(),
                parts[2].trim().parse::<i32>(),
                parts[3].trim().parse::<i32>(),
            ) {
                let _ = MoveWindow(h, cx, cy, cw, ch, true);
                keybd_event(0x12, 0, Default::default(), 0);
                keybd_event(0x12, 0, KEYEVENTF_KEYUP, 0);
                let _ = SetForegroundWindow(h);
                return Ok(w);
            }
        }

        let screens = ordered_monitors();
        let cur_idx = monitor_index_of(&screens, w.x + w.w / 2, w.y + w.h / 2);
        let mon_idx = match m.as_str() {
            "monitor2" | "m2" | "2" => 1,
            "monitor3" | "m3" | "3" => 2,
            // Relativos: "al otro monitor" / "al de al lado" alterna; "donde está el mouse" usa el cursor.
            "next" | "other" => {
                if screens.len() < 2 {
                    if was_max { let _ = ShowWindow(h, SW_MAXIMIZE); }
                    return Err("Solo hay 1 monitor: no hay otro al que moverla.".to_string());
                }
                (cur_idx + 1) % screens.len()
            }
            "mouse" => {
                let mut pt = POINT::default();
                let _ = GetCursorPos(&mut pt);
                monitor_index_of(&screens, pt.x, pt.y)
            }
            _ => 0,
        };
        if mon_idx >= screens.len() {
            if was_max { let _ = ShowWindow(h, SW_MAXIMIZE); }
            return Err(format!("Solo hay {} monitor(es).", screens.len()));
        }
        let wa = screens[mon_idx].work;
        let wa_w = wa.right - wa.left;
        let wa_h = wa.bottom - wa.top;

        if m == "left" {
            let _ = MoveWindow(h, wa.left, wa.top, wa_w / 2, wa_h, true);
        } else if m == "right" {
            let _ = MoveWindow(h, wa.left + wa_w / 2, wa.top, wa_w / 2, wa_h, true);
        } else if m == "center" {
            let nw = (wa_w as f64 * 0.72) as i32;
            let nh = (wa_h as f64 * 0.80) as i32;
            let _ = MoveWindow(h, wa.left + (wa_w - nw) / 2, wa.top + (wa_h - nh) / 2, nw, nh, true);
        } else {
            let mut r = RECT::default();
            let _ = GetWindowRect(h, &mut r);
            let cur_w = (r.right - r.left).max((wa_w as f64 * 0.75) as i32).min(wa_w);
            let cur_h = (r.bottom - r.top).max((wa_h as f64 * 0.75) as i32).min(wa_h);
            let _ = MoveWindow(h, wa.left + (wa_w - cur_w) / 2, wa.top + (wa_h - cur_h) / 2, cur_w, cur_h, true);
            if was_max {
                let _ = ShowWindow(h, SW_MAXIMIZE);
            }
        }

        keybd_event(0x12, 0, Default::default(), 0);
        keybd_event(0x12, 0, KEYEVENTF_KEYUP, 0);
        let _ = SetForegroundWindow(h);
    }
    Ok(w)
}

pub fn send_media(key: &str, steps: u32) -> Result<(), String> {
    let vk: u8 = match key.to_lowercase().as_str() {
        "play_pause" => 0xB3,
        "next" => 0xB0,
        "prev" => 0xB1,
        "stop" => 0xB2,
        "vol_up" | "volume_up" => 0xAF,
        "vol_down" | "volume_down" => 0xAE,
        "mute" | "volume_mute" => 0xAD,
        _ => return Err(format!("Accion multimedia no reconocida: {key}")),
    };
    let n = steps.clamp(1, 25);
    unsafe {
        for i in 0..n {
            keybd_event(vk, 0, Default::default(), 0);
            keybd_event(vk, 0, KEYEVENTF_KEYUP, 0);
            if n > 1 && i + 1 < n {
                thread::sleep(Duration::from_millis(15));
            }
        }
    }
    Ok(())
}

pub fn clipboard_get() -> Result<String, String> {
    unsafe {
        OpenClipboard(None).map_err(|e| format!("OpenClipboard error: {e}"))?;
        let res = (|| {
            let Ok(h) = GetClipboardData(CF_UNICODETEXT) else {
                return Ok(String::new());
            };
            let ptr = GlobalLock(windows::Win32::Foundation::HGLOBAL(h.0)) as *const u16;
            if ptr.is_null() {
                return Ok(String::new());
            }
            let mut len = 0usize;
            while *ptr.add(len) != 0 {
                len += 1;
            }
            let s = String::from_utf16_lossy(std::slice::from_raw_parts(ptr, len));
            let _ = GlobalUnlock(windows::Win32::Foundation::HGLOBAL(h.0));
            Ok(s)
        })();
        let _ = CloseClipboard();
        res
    }
}

pub fn clipboard_set(text: &str) -> Result<(), String> {
    let wide = to_wide(text);
    let bytes = wide.len() * 2;
    unsafe {
        OpenClipboard(None).map_err(|e| format!("OpenClipboard error: {e}"))?;
        let res = (|| {
            let _ = EmptyClipboard();
            let hmem = GlobalAlloc(GMEM_MOVEABLE, bytes).map_err(|e| format!("GlobalAlloc error: {e}"))?;
            let dst = GlobalLock(hmem) as *mut u16;
            if dst.is_null() {
                return Err("GlobalLock null".to_string());
            }
            std::ptr::copy_nonoverlapping(wide.as_ptr(), dst, wide.len());
            let _ = GlobalUnlock(hmem);
            SetClipboardData(CF_UNICODETEXT, windows::Win32::Foundation::HANDLE(hmem.0))
                .map_err(|e| format!("SetClipboardData error: {e}"))?;
            Ok(())
        })();
        let _ = CloseClipboard();
        res
    }
}

pub fn mouse_move(x: i32, y: i32) {
    unsafe {
        let _ = SetCursorPos(x, y);
    }
}

fn button_flags(button: &str) -> (MOUSE_EVENT_FLAGS, MOUSE_EVENT_FLAGS) {
    match button.to_lowercase().as_str() {
        "right" => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
        "middle" => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        _ => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
    }
}

/// Aprieta o suelta un botón donde esté el puntero: para arrastrar en vivo desde el teléfono.
pub fn mouse_button(button: &str, down: bool) {
    let (d, u) = button_flags(button);
    unsafe { mouse_event(if down { d } else { u }, 0, 0, 0, 0) };
}

/// Título y proceso de una ventana.
pub fn window_identity(hwnd: HWND) -> (String, String) {
    unsafe {
        let mut buf = [0u16; 256];
        let n = GetWindowTextW(hwnd, &mut buf);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        (String::from_utf16_lossy(&buf[..n.max(0) as usize]), process_name_for_pid(pid))
    }
}

/// Presiona o suelta una tecla con su código físico: programas como Blender lo leen directo.
unsafe fn key_event(vk: u8, up: bool) {
    let scan = MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC) as u8;
    let flags = if up { KEYEVENTF_KEYUP } else { Default::default() };
    // Flechas, Inicio, Fin, Insert, Supr y Win van marcadas: sin eso Windows las toma por el teclado numérico y anula Mayús.
    let extended = matches!(vk, 0x21..=0x28 | 0x2C..=0x2E | 0x5B..=0x5D | 0xA6..=0xB7);
    let flags = if extended { flags | KEYEVENTF_EXTENDEDKEY } else { flags };
    keybd_event(vk, scan, flags, 0);
}

/// Teclas sostenidas mientras vive el valor: se sueltan siempre, aunque algo falle a mitad de camino.
struct Held(Vec<u8>);
impl Held {
    fn press(vks: &[u8]) -> Self {
        for &vk in vks {
            unsafe { key_event(vk, false) };
        }
        if !vks.is_empty() {
            thread::sleep(Duration::from_millis(25));
        }
        Held(vks.to_vec())
    }
}
impl Drop for Held {
    fn drop(&mut self) {
        for &vk in self.0.iter().rev() {
            unsafe { key_event(vk, true) };
        }
    }
}

pub fn mouse_click(x: i32, y: i32, button: &str, double_click: bool, mods: &[u8], show_overlay: bool) {
    if show_overlay {
        overlay::pulse(x, y, 42, 42, 260);
    }
    let (down, up) = button_flags(button);
    unsafe {
        let _ = SetCursorPos(x, y);
        thread::sleep(Duration::from_millis(20));
        let _held = Held::press(mods);
        mouse_event(down, 0, 0, 0, 0);
        mouse_event(up, 0, 0, 0, 0);
        if double_click {
            thread::sleep(Duration::from_millis(50));
            mouse_event(down, 0, 0, 0, 0);
            mouse_event(up, 0, 0, 0, 0);
        }
        if !mods.is_empty() {
            thread::sleep(Duration::from_millis(25));
        }
    }
}

/// Puntos intermedios a paso parejo, para que los lienzos vean un trazo y no un salto.
pub fn interpolate(points: &[(i32, i32)], steps: usize) -> Vec<(i32, i32)> {
    let mut out = Vec::new();
    if points.len() < 2 {
        return points.to_vec();
    }
    let length = |a: (i32, i32), b: (i32, i32)| (((b.0 - a.0) as f64).powi(2) + ((b.1 - a.1) as f64).powi(2)).sqrt();
    let total: f64 = points.windows(2).map(|w| length(w[0], w[1])).sum();
    out.push(points[0]);
    for w in points.windows(2) {
        let share = if total > 0.0 { length(w[0], w[1]) / total } else { 0.0 };
        let n = ((steps as f64 * share).round() as usize).max(1);
        for i in 1..=n {
            let t = i as f64 / n as f64;
            out.push((
                w[0].0 + ((w[1].0 - w[0].0) as f64 * t).round() as i32,
                w[0].1 + ((w[1].1 - w[0].1) as f64 * t).round() as i32,
            ));
        }
    }
    out
}

/// Arrastra por varios puntos con el botón y las teclas sostenidas que se pidan.
pub fn mouse_path(points: &[(i32, i32)], button: &str, mods: &[u8], duration_ms: u64, show_overlay: bool) {
    let Some(&(x, y)) = points.first() else { return };
    if show_overlay {
        overlay::pulse(x, y, 36, 36, 260);
    }
    let (down, up) = button_flags(button);
    let track = interpolate(points, (duration_ms / 10).clamp(4, 600) as usize);
    let pause = Duration::from_millis((duration_ms / track.len() as u64).max(1));
    unsafe {
        let _ = SetCursorPos(x, y);
        thread::sleep(Duration::from_millis(35));
        let _held = Held::press(mods);
        mouse_event(down, 0, 0, 0, 0);
        thread::sleep(Duration::from_millis(40));
        for &(px, py) in &track[1..] {
            let _ = SetCursorPos(px, py);
            thread::sleep(pause);
        }
        thread::sleep(Duration::from_millis(40));
        mouse_event(up, 0, 0, 0, 0);
        thread::sleep(Duration::from_millis(20));
    }
}

/// Rueda; con teclas sostenidas sirve para acercar (Ctrl) o desplazar de lado (Shift) en editores.
pub fn mouse_scroll(delta: i32, mods: &[u8]) {
    unsafe {
        if mods.is_empty() {
            mouse_event(MOUSEEVENTF_WHEEL, 0, 0, delta * 120, 0);
            return;
        }
        let _held = Held::press(mods);
        for _ in 0..delta.abs() {
            mouse_event(MOUSEEVENTF_WHEEL, 0, 0, delta.signum() * 120, 0);
            thread::sleep(Duration::from_millis(15));
        }
    }
}

pub fn key_type(text: &str, enter: bool) {
    let mut inputs: Vec<INPUT> = Vec::with_capacity(text.len() * 2 + 2);
    for unit in text.encode_utf16() {
        if unit == b'\r' as u16 {
            continue;
        }
        if unit == b'\n' as u16 {
            inputs.push(INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: VIRTUAL_KEY(0x0D),
                        ..Default::default()
                    },
                },
            });
            inputs.push(INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: VIRTUAL_KEY(0x0D),
                        dwFlags: KEYEVENTF_KEYUP,
                        ..Default::default()
                    },
                },
            });
            continue;
        }
        inputs.push(INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wScan: unit,
                    dwFlags: KEYEVENTF_UNICODE,
                    ..Default::default()
                },
            },
        });
        inputs.push(INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wScan: unit,
                    dwFlags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                    ..Default::default()
                },
            },
        });
    }
    if enter {
        inputs.push(INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VIRTUAL_KEY(0x0D),
                    ..Default::default()
                },
            },
        });
        inputs.push(INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VIRTUAL_KEY(0x0D),
                    dwFlags: KEYEVENTF_KEYUP,
                    ..Default::default()
                },
            },
        });
    }
    if !inputs.is_empty() {
        unsafe {
            SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
        }
    }
}

pub fn send_hotkey(vks: &[u8]) {
    if vks.is_empty() {
        return;
    }
    unsafe {
        for &vk in vks {
            key_event(vk, false);
        }
        thread::sleep(Duration::from_millis(25));
        for &vk in vks.iter().rev() {
            key_event(vk, true);
        }
    }
}

pub fn launch_target(target: &str, args: &str) -> Result<(), String> {
    let op = to_wide("open");
    let file = to_wide(target);
    let params = to_wide(args);
    let rc = unsafe {
        ShellExecuteW(
            None,
            PCWSTR(op.as_ptr()),
            PCWSTR(file.as_ptr()),
            if args.is_empty() { PCWSTR::null() } else { PCWSTR(params.as_ptr()) },
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if (rc.0 as isize) <= 32 {
        return Err(format!("No pude abrir {target} (código {})", rc.0 as isize));
    }
    Ok(())
}

pub fn capture_png_bytes(rx: i32, ry: i32, rw: i32, rh: i32) -> Result<Vec<u8>, String> {
    unsafe {
        let hdc_screen = GetDC(None);
        let hdc_mem = CreateCompatibleDC(hdc_screen);
        let hbmp = CreateCompatibleBitmap(hdc_screen, rw, rh);
        let old = SelectObject(hdc_mem, hbmp);
        let ok = BitBlt(hdc_mem, 0, 0, rw, rh, hdc_screen, rx, ry, SRCCOPY).is_ok();
        SelectObject(hdc_mem, old);
        if !ok {
            let _ = DeleteObject(hbmp);
            let _ = DeleteDC(hdc_mem);
            ReleaseDC(None, hdc_screen);
            return Err("BitBlt falló".to_string());
        }

        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: rw,
                biHeight: -rh,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };

        let mut bgra = vec![0u8; (rw * rh * 4) as usize];
        let lines = GetDIBits(
            hdc_mem,
            hbmp,
            0,
            rh as u32,
            Some(bgra.as_mut_ptr() as *mut _),
            &mut bmi,
            DIB_RGB_COLORS,
        );
        let _ = DeleteObject(hbmp);
        let _ = DeleteDC(hdc_mem);
        ReleaseDC(None, hdc_screen);

        if lines == 0 {
            return Err("GetDIBits falló".to_string());
        }

        // Convert BGRA -> RGBA in-place
        for px in bgra.chunks_exact_mut(4) {
            px.swap(0, 2);
            px[3] = 255;
        }

        let mut png_buf = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut png_buf, rw as u32, rh as u32);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            let mut writer = encoder.write_header().map_err(|e| format!("PNG header error: {e}"))?;
            writer.write_image_data(&bgra).map_err(|e| format!("PNG write error: {e}"))?;
        }
        Ok(png_buf)
    }
}

pub fn virtual_screen_bounds() -> (i32, i32, i32, i32) {
    unsafe {
        (
            GetSystemMetrics(SM_XVIRTUALSCREEN),
            GetSystemMetrics(SM_YVIRTUALSCREEN),
            GetSystemMetrics(SM_CXVIRTUALSCREEN),
            GetSystemMetrics(SM_CYVIRTUALSCREEN),
        )
    }
}

pub fn resolve_capture_region(pid: u32, hwnd: isize, target: &str, monitor: usize) -> (i32, i32, i32, i32) {
    if pid > 0 || hwnd > 0 || !target.is_empty() {
        if let Some(w) = resolve_window(pid, hwnd, target) {
            if w.w > 20 && w.h > 20 {
                return (w.x, w.y, w.w, w.h);
            }
        }
    }
    if monitor > 0 {
        let screens = ordered_monitors();
        if monitor <= screens.len() {
            let b = screens[monitor - 1].bounds;
            return (b.left, b.top, b.right - b.left, b.bottom - b.top);
        }
    }
    virtual_screen_bounds()
}

pub fn idle_seconds() -> u32 {
    unsafe {
        let mut lii = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        if GetLastInputInfo(&mut lii).as_bool() {
            let now = GetTickCount();
            now.wrapping_sub(lii.dwTime) / 1000
        } else {
            0
        }
    }
}

pub fn screen_off() {
    unsafe {
        let _ = PostMessageW(HWND_BROADCAST, WM_SYSCOMMAND, WPARAM(SC_MONITORPOWER as usize), LPARAM(2));
    }
}

pub fn lock_workstation() -> Result<(), String> {
    unsafe { LockWorkStation().map_err(|e| format!("LockWorkStation error: {e}")) }
}

pub fn power_active_guid() -> Result<String, String> {
    unsafe {
        let mut guid_ptr = std::ptr::null_mut();
        let err = PowerGetActiveScheme(None, &mut guid_ptr);
        if err.0 != 0 || guid_ptr.is_null() {
            return Err(format!("PowerGetActiveScheme error: {}", err.0));
        }
        let g = *guid_ptr;
        let _ = windows::Win32::Foundation::LocalFree(windows::Win32::Foundation::HLOCAL(guid_ptr as *mut _));
        Ok(format!(
            "{:08x}-{:04x}-{:04x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
            g.data1, g.data2, g.data3, g.data4[0], g.data4[1], g.data4[2], g.data4[3], g.data4[4], g.data4[5], g.data4[6], g.data4[7]
        ))
    }
}

fn parse_guid_str(s: &str) -> Result<windows::core::GUID, String> {
    let hex: String = s.chars().filter(|c| c.is_ascii_hexdigit()).collect();
    if hex.len() != 32 {
        return Err(format!("GUID inválido: {s}"));
    }
    let d1 = u32::from_str_radix(&hex[0..8], 16).map_err(|e| e.to_string())?;
    let d2 = u16::from_str_radix(&hex[8..12], 16).map_err(|e| e.to_string())?;
    let d3 = u16::from_str_radix(&hex[12..16], 16).map_err(|e| e.to_string())?;
    let mut d4 = [0u8; 8];
    for i in 0..8 {
        d4[i] = u8::from_str_radix(&hex[16 + i * 2..18 + i * 2], 16).map_err(|e| e.to_string())?;
    }
    Ok(windows::core::GUID::from_values(d1, d2, d3, d4))
}

pub fn power_set_plan(guid_str: &str) -> Result<(), String> {
    let g = parse_guid_str(guid_str)?;
    unsafe {
        let err = PowerSetActiveScheme(None, Some(&g));
        if err.0 != 0 {
            return Err(format!("PowerSetActiveScheme error: {}", err.0));
        }
    }
    Ok(())
}

fn with_primary_monitor<T, F: FnOnce(windows::Win32::Foundation::HANDLE) -> Option<T>>(f: F) -> Option<T> {
    unsafe {
        let hmon = MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY);
        let mut count = 0u32;
        if GetNumberOfPhysicalMonitorsFromHMONITOR(hmon, &mut count).is_err() || count == 0 {
            return None;
        }
        let mut arr = vec![PHYSICAL_MONITOR::default(); count as usize];
        if GetPhysicalMonitorsFromHMONITOR(hmon, &mut arr).is_err() {
            return None;
        }
        let res = f(arr[0].hPhysicalMonitor);
        let _ = DestroyPhysicalMonitors(&arr);
        res
    }
}

pub fn monitors_status(flag_path: &Path) -> serde_json::Value {
    let p_mode = with_primary_monitor(|h| unsafe {
        let mut cur = 0u32;
        let mut max = 0u32;
        if GetVCPFeatureAndVCPFeatureReply(h, VCP_POWER_MODE, None, &mut cur, Some(&mut max)) != 0 {
            Some(cur as i32)
        } else {
            None
        }
    })
    .unwrap_or(-1);

    let count = unsafe { GetSystemMetrics(SM_CMONITORS) };
    if count >= 2 && flag_path.exists() {
        let _ = fs::remove_file(flag_path);
    }

    let mut list: Vec<serde_json::Value> = Vec::new();
    if p_mode >= 0 {
        list.push(serde_json::json!({ "id": 1, "on": p_mode == 1 }));
    }
    if count >= 2 || flag_path.exists() {
        list.push(serde_json::json!({ "id": 2, "on": count >= 2 }));
    }
    serde_json::json!({ "ok": true, "message": "", "monitors": list })
}

pub fn monitors_set(id: u32, on: bool, flag_path: &Path) -> Result<serde_json::Value, String> {
    if id != 1 && id != 2 {
        return Err("Solo existen el monitor 1 y el 2.".to_string());
    }
    if id == 1 {
        let val = if on { 1 } else { 4 };
        let ok = with_primary_monitor(|h| unsafe {
            Some(SetVCPFeature(h, VCP_POWER_MODE, val) != 0)
        })
        .unwrap_or(false);
        if !ok {
            return Err("El monitor 1 no aceptó la orden DDC/CI.".to_string());
        }
        thread::sleep(Duration::from_millis(300));
        let mut st = monitors_status(flag_path);
        st["message"] = serde_json::json!(if on { "Monitor 1 encendido." } else { "Monitor 1 en reposo." });
        return Ok(st);
    }

    let count = unsafe { GetSystemMetrics(SM_CMONITORS) };
    let display_switch = format!(
        "{}\\System32\\DisplaySwitch.exe",
        std::env::var("WINDIR").unwrap_or_else(|_| "C:\\Windows".to_string())
    );
    if on {
        if count < 2 {
            let _ = Command::new(&display_switch).arg("/extend").status();
            for _ in 0..32 {
                if unsafe { GetSystemMetrics(SM_CMONITORS) } >= 2 {
                    break;
                }
                thread::sleep(Duration::from_millis(250));
            }
            if unsafe { GetSystemMetrics(SM_CMONITORS) } < 2 {
                return Err("Windows no volvió a activar el monitor 2.".to_string());
            }
        }
        let _ = fs::remove_file(flag_path);
    } else if count >= 2 {
        let primary_before = unsafe { (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)) };
        let _ = Command::new(&display_switch).arg("/internal").status();
        let mut switched = false;
        for _ in 0..32 {
            if unsafe { GetSystemMetrics(SM_CMONITORS) } == 1 {
                switched = true;
                break;
            }
            thread::sleep(Duration::from_millis(250));
        }
        let primary_after = unsafe { (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)) };
        if switched && primary_after != primary_before {
            let _ = Command::new(&display_switch).arg("/external").status();
            for _ in 0..32 {
                if unsafe { GetSystemMetrics(SM_CMONITORS) } == 1 {
                    break;
                }
                thread::sleep(Duration::from_millis(250));
            }
        }
        if let Some(parent) = flag_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let _ = fs::write(flag_path, b"1");
    }

    let mut st = monitors_status(flag_path);
    st["message"] = serde_json::json!(if on { "Monitor 2 encendido." } else { "Monitor 2 apagado." });
    Ok(st)
}

#[allow(dead_code)]
fn _unused(_s: HashSet<String>) {}


// ============================================================================
// Ventana activa ("cierra esto", "mueve esto"): historial corto de primer plano sin ventanas de Corvy.
// ============================================================================

static FG_HISTORY: OnceLock<Mutex<Vec<isize>>> = OnceLock::new();

fn window_text(h: HWND) -> String {
    let mut buf = [0u16; 256];
    let n = unsafe { GetWindowTextW(h, &mut buf) };
    if n <= 0 { String::new() } else { String::from_utf16_lossy(&buf[..n as usize]) }
}

fn window_class(h: HWND) -> String {
    let mut buf = [0u16; 128];
    let n = unsafe { GetClassNameW(h, &mut buf) };
    if n <= 0 { String::new() } else { String::from_utf16_lossy(&buf[..n as usize]) }
}

/// Ventanas de Corvy (panel corvyOS, orbe, consola del servidor) y del escritorio: nunca son "esto".
pub fn is_corvy_or_shell_window(h: HWND) -> bool {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(h, Some(&mut pid)); }
    if pid == 0 || pid == std::process::id() {
        return true;
    }
    let class = window_class(h);
    if matches!(class.as_str(), "Shell_TrayWnd" | "Shell_SecondaryTrayWnd" | "Progman" | "WorkerW" | "NotifyIconOverflowWindow" | "Windows.UI.Core.CoreWindow") {
        return true;
    }
    let title = window_text(h).to_lowercase();
    if title.is_empty() {
        return true;
    }
    let pname = process_name_for_pid(pid).to_lowercase();
    if is_ignored_proc(&pname) || pname.starts_with("corvy") || pname == "explorer" && class != "CabinetWClass" {
        return true;
    }
    if title.contains("corvyos") || title.starts_with("corvy") {
        return true;
    }
    // Consola donde corre el servidor de Corvy (node con "corvy" en el título).
    if matches!(pname.as_str(), "node" | "cmd" | "powershell" | "pwsh" | "windowsterminal" | "conhost" | "wscript")
        && title.contains("corvy")
    {
        return true;
    }
    false
}

fn record_foreground() {
    let h = unsafe { GetForegroundWindow() };
    if h.0.is_null() || is_corvy_or_shell_window(h) {
        return;
    }
    let hv = h.0 as isize;
    let lock = FG_HISTORY.get_or_init(|| Mutex::new(Vec::new()));
    if let Ok(mut hist) = lock.lock() {
        if hist.last() == Some(&hv) {
            return;
        }
        hist.retain(|x| *x != hv);
        hist.push(hv);
        let len = hist.len();
        if len > 12 {
            hist.drain(0..len - 12);
        }
    }
}

/// Hilo de fondo: registra cada 200 ms la ventana en primer plano (barato: dos llamadas Win32).
pub fn start_foreground_tracker() {
    let _ = FG_HISTORY.get_or_init(|| Mutex::new(Vec::new()));
    thread::spawn(|| loop {
        record_foreground();
        thread::sleep(Duration::from_millis(200));
    });
}

/// Última ventana en primer plano que no sea de Corvy y siga abierta y visible.
pub fn last_user_window() -> Option<WindowInfo> {
    record_foreground();
    let hist: Vec<isize> = FG_HISTORY
        .get()
        .and_then(|l| l.lock().ok().map(|h| h.clone()))
        .unwrap_or_default();
    if hist.is_empty() {
        return None;
    }
    let wins = list_windows();
    for hv in hist.iter().rev() {
        let h = HWND(*hv as *mut _);
        unsafe {
            if !IsWindow(h).as_bool() || !IsWindowVisible(h).as_bool() || IsIconic(h).as_bool() {
                continue;
            }
        }
        if is_corvy_or_shell_window(h) {
            continue;
        }
        if let Some(w) = wins.iter().find(|w| w.hwnd == *hv) {
            return Some(w.clone());
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::interpolate;

    #[test]
    fn el_trazo_pasa_por_todos_los_puntos() {
        let track = interpolate(&[(0, 0), (100, 0), (100, 50)], 30);
        assert_eq!(track[0], (0, 0));
        assert_eq!(*track.last().unwrap(), (100, 50));
        assert!(track.contains(&(100, 0)));
        assert!(track.len() > 20);
    }

    #[test]
    fn el_trazo_sin_largo_no_falla() {
        assert_eq!(interpolate(&[(5, 5), (5, 5)], 10), vec![(5, 5), (5, 5)]);
        assert_eq!(interpolate(&[(5, 5)], 10), vec![(5, 5)]);
    }
}
