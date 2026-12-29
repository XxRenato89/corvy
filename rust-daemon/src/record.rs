/// Aprender mirando: mientras el usuario graba, anota sus clics, atajos y el texto final de los campos.
/// No es un registrador de teclas: nunca guarda qué letras se escriben. El texto sale de leer el campo ya
/// escrito, y si es de contraseña (o no se puede saber) solo queda la marca de que ahí va un dato privado.
/// Las letras sueltas solo se anotan en programas que el llamador autoriza (atajos de Blender, Photoshop…).
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationValuePattern, UIA_ButtonControlTypeId,
    UIA_CheckBoxControlTypeId, UIA_ComboBoxControlTypeId, UIA_DocumentControlTypeId, UIA_EditControlTypeId,
    UIA_HyperlinkControlTypeId, UIA_ListItemControlTypeId, UIA_MenuItemControlTypeId, UIA_RadioButtonControlTypeId,
    UIA_SplitButtonControlTypeId, UIA_TabItemControlTypeId, UIA_TreeItemControlTypeId, UIA_ValuePatternId,
};
use windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
use windows::Win32::UI::WindowsAndMessaging::{
    GetAncestor, GetCursorPos, GetForegroundWindow, GetWindowRect, WindowFromPoint, GA_ROOT,
};

use crate::win32;

const MAX_EVENTS: usize = 600;
const MAX_TEXT: usize = 2000;
const DRAG_PX: i32 = 10;
const SECRET_WORDS: &[&str] = &[
    "contrase", "password", "passwd", "clave", "passcode", "pin", "cvv", "cvc", "tarjeta", "card number",
    "verificaci", "verification", "one-time", "otp", "token", "secret", "secreto", "api key", "2fa",
];

static RUNNING: AtomicBool = AtomicBool::new(false);
static SESSION: AtomicU64 = AtomicU64::new(0);
static EVENTS: OnceLock<Mutex<Vec<Value>>> = OnceLock::new();

fn events() -> &'static Mutex<Vec<Value>> {
    EVENTS.get_or_init(|| Mutex::new(Vec::new()))
}

fn push(ev: Value) {
    if let Ok(mut list) = events().lock() {
        if list.len() < MAX_EVENTS {
            list.push(ev);
        }
    }
}

enum Seen {
    /// Botón presionado: se mira qué hay debajo antes de que la pantalla cambie.
    Down { at: u64, button: &'static str, x: i32, y: i32 },
    Up { at: u64, x: i32, y: i32 },
    Key { at: u64, keys: String, plain: bool },
    /// Se escribió algo; no se dice qué.
    Typing { at: u64 },
}

pub fn is_secret_name(name: &str) -> bool {
    let n = name.to_lowercase();
    SECRET_WORDS.iter().any(|w| match *w {
        // Palabras cortas: solo enteras ("pin" sí, "opinión" no).
        "pin" | "cvv" | "cvc" | "otp" => n.split(|c: char| !c.is_alphanumeric()).any(|p| p == *w),
        _ => n.contains(w),
    })
}

/// (presionada ahora, se tocó desde la última consulta): lo segundo cubre los toques más cortos que la espera.
fn touched(vk: i32) -> (bool, bool) {
    let s = unsafe { GetAsyncKeyState(vk) } as u16;
    (s & 0x8000 != 0, s & 1 != 0)
}

fn down(vk: i32) -> bool {
    unsafe { (GetAsyncKeyState(vk) as u16 & 0x8000) != 0 }
}

fn special_name(vk: i32) -> Option<String> {
    Some(match vk {
        0x0D => "enter".into(),
        0x09 => "tab".into(),
        0x1B => "esc".into(),
        0x2E => "delete".into(),
        0x21 => "pageup".into(),
        0x22 => "pagedown".into(),
        0x23 => "end".into(),
        0x24 => "home".into(),
        0x25 => "left".into(),
        0x26 => "up".into(),
        0x27 => "right".into(),
        0x28 => "down".into(),
        0x70..=0x7B => format!("f{}", vk - 0x6F),
        _ => return None,
    })
}

fn char_name(vk: i32) -> Option<String> {
    match vk {
        0x30..=0x39 | 0x41..=0x5A => Some((vk as u8 as char).to_ascii_lowercase().to_string()),
        0x60..=0x69 => Some(format!("num{}", vk - 0x60)),
        _ => None,
    }
}

/// Combinación a partir de los modificadores. AltGr (Ctrl+Alt) escribe símbolos: no es un atajo.
pub fn combo(ctrl: bool, alt: bool, shift: bool, win: bool, key: &str, special: bool) -> Option<String> {
    let modified = win || (ctrl != alt);
    if !modified && !special {
        return None;
    }
    let mut parts = Vec::new();
    if ctrl && !alt {
        parts.push("ctrl");
    }
    if alt && !ctrl {
        parts.push("alt");
    }
    if win {
        parts.push("win");
    }
    if shift {
        parts.push("shift");
    }
    parts.push(key);
    Some(parts.join("+"))
}

fn poll_input(session: u64, started: Instant, max: Duration, tx: mpsc::Sender<Seen>) {
    let mut prev = [false; 256];
    // Lo que ya estaba presionado al empezar no cuenta.
    for vk in 1..255 {
        prev[vk as usize] = down(vk);
    }
    while RUNNING.load(Ordering::Relaxed) && SESSION.load(Ordering::Relaxed) == session && started.elapsed() < max {
        let at = started.elapsed().as_millis() as u64;
        for (vk, button) in [(0x01, "left"), (0x02, "right"), (0x04, "middle")] {
            let (now, tapped) = touched(vk);
            let quick = !now && tapped && !prev[vk as usize];
            if now != prev[vk as usize] || quick {
                let mut p = POINT::default();
                let _ = unsafe { GetCursorPos(&mut p) };
                if now || quick {
                    let _ = tx.send(Seen::Down { at, button, x: p.x, y: p.y });
                }
                if !now {
                    let _ = tx.send(Seen::Up { at, x: p.x, y: p.y });
                }
                prev[vk as usize] = now;
            }
        }
        let (ctrl, alt, shift, win) = (down(0x11), down(0x12), down(0x10), down(0x5B) || down(0x5C));
        let mut typing = false;
        // 0xE7: texto que escribe otro programa, por ejemplo desde el celular.
        for vk in (0x08..=0xDF).chain([0xE7]) {
            if matches!(vk, 0x10..=0x12 | 0x14 | 0x5B | 0x5C | 0xA0..=0xA5) {
                continue;
            }
            let (now, tapped) = touched(vk);
            if (now || tapped) && !prev[vk as usize] {
                let special = special_name(vk);
                let is_special = special.is_some();
                match special.or_else(|| char_name(vk)) {
                    Some(name) => match combo(ctrl, alt, shift, win, &name, is_special) {
                        Some(keys) => {
                            let _ = tx.send(Seen::Key { at, keys, plain: false });
                        }
                        // Letra suelta: el otro hilo decide si el programa está autorizado; si no, se descarta.
                        None if !ctrl => {
                            let _ = tx.send(Seen::Key { at, keys: name, plain: true });
                        }
                        None => typing = true,
                    },
                    None => typing = true,
                }
            }
            prev[vk as usize] = now;
        }
        if typing {
            let _ = tx.send(Seen::Typing { at });
        }
        thread::sleep(Duration::from_millis(8));
    }
    if SESSION.load(Ordering::Relaxed) == session {
        RUNNING.store(false, Ordering::Relaxed);
    }
}

fn type_name(ct: i32) -> &'static str {
    [
        (UIA_ButtonControlTypeId.0, "Button"),
        (UIA_EditControlTypeId.0, "Edit"),
        (UIA_TabItemControlTypeId.0, "TabItem"),
        (UIA_MenuItemControlTypeId.0, "MenuItem"),
        (UIA_ListItemControlTypeId.0, "ListItem"),
        (UIA_CheckBoxControlTypeId.0, "CheckBox"),
        (UIA_RadioButtonControlTypeId.0, "RadioButton"),
        (UIA_ComboBoxControlTypeId.0, "ComboBox"),
        (UIA_HyperlinkControlTypeId.0, "Hyperlink"),
        (UIA_TreeItemControlTypeId.0, "TreeItem"),
        (UIA_SplitButtonControlTypeId.0, "SplitButton"),
        (UIA_DocumentControlTypeId.0, "Document"),
    ]
    .iter()
    .find(|(id, _)| *id == ct)
    .map(|(_, n)| *n)
    .unwrap_or("")
}

fn clean(raw: &str) -> String {
    raw.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(80).collect()
}

/// Control accionable bajo el puntero: sube unos niveles porque suele responder el texto o ícono de adentro.
unsafe fn element_at(uia: &IUIAutomation, x: i32, y: i32) -> Value {
    let Ok(mut el) = uia.ElementFromPoint(POINT { x, y }) else { return Value::Null };
    let walker = uia.ControlViewWalker().ok();
    for _ in 0..5 {
        let kind = el.CurrentControlType().map(|c| type_name(c.0)).unwrap_or("");
        let name = clean(&el.CurrentName().map(|s| s.to_string()).unwrap_or_default());
        if !kind.is_empty() && kind != "Document" && (!name.is_empty() || kind == "Edit" || kind == "ComboBox") {
            return json!({ "type": kind, "name": name });
        }
        match walker.as_ref().and_then(|w| w.GetParentElement(&el).ok()) {
            Some(p) => el = p,
            None => break,
        }
    }
    Value::Null
}

unsafe fn window_info(h: HWND) -> Value {
    let root = GetAncestor(h, GA_ROOT);
    let root = if root.0.is_null() { h } else { root };
    let mut r = RECT::default();
    let _ = GetWindowRect(root, &mut r);
    let (title, process) = win32::window_identity(root);
    json!({ "title": title, "process": process, "x": r.left, "y": r.top, "w": r.right - r.left, "h": r.bottom - r.top })
}

/// Campo de texto donde está escribiendo. `secret`: su contenido no se lee nunca.
struct Field {
    el: IUIAutomationElement,
    name: String,
    window: Value,
    initial: String,
    latest: String,
    secret: bool,
}

unsafe fn field_value(el: &IUIAutomationElement) -> Option<String> {
    let p: IUIAutomationValuePattern = el.GetCurrentPatternAs(UIA_ValuePatternId).ok()?;
    p.CurrentValue().ok().map(|s| s.to_string().chars().take(MAX_TEXT).collect())
}

unsafe fn focused_field(uia: &IUIAutomation) -> Option<Field> {
    let el = uia.GetFocusedElement().ok()?;
    let kind = el.CurrentControlType().map(|c| type_name(c.0)).unwrap_or("");
    if kind != "Edit" && kind != "ComboBox" {
        return None;
    }
    let name = clean(&el.CurrentName().map(|s| s.to_string()).unwrap_or_default());
    // Si Windows no puede decir si es de contraseña, se trata como si lo fuera.
    let secret = el.CurrentIsPassword().map(|b| b.as_bool()).unwrap_or(true) || is_secret_name(&name);
    let value = if secret { String::new() } else { field_value(&el).unwrap_or_default() };
    Some(Field { window: window_info(GetForegroundWindow()), initial: value.clone(), latest: value, el, name, secret })
}

fn flush_field(field: &mut Option<Field>, at: u64, typed: &mut bool) {
    if let Some(f) = field.take() {
        let el = json!({ "type": "Edit", "name": f.name });
        if f.secret {
            if *typed {
                push(json!({ "t": at, "kind": "secret", "el": el, "window": f.window }));
            }
        } else if f.latest != f.initial && !f.latest.is_empty() {
            push(json!({ "t": at, "kind": "text", "text": f.latest, "el": el, "window": f.window }));
        }
    }
    *typed = false;
}

fn watch_ui(session: u64, single_key_apps: Vec<String>, rx: mpsc::Receiver<Seen>) {
    let uia: IUIAutomation = unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        match CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER) {
            Ok(u) => u,
            Err(_) => {
                RUNNING.store(false, Ordering::Relaxed);
                return;
            }
        }
    };
    let mut field: Option<Field> = unsafe { focused_field(&uia) };
    let mut typed = false;
    let mut unread_typing = false;
    let mut pressed: Option<(u64, &'static str, i32, i32, Value, Value)> = None;
    let mut last_at = 0;
    loop {
        match rx.recv_timeout(Duration::from_millis(200)) {
            Ok(Seen::Down { at, button, x, y }) => {
                last_at = at;
                let (el, win) = unsafe { (element_at(&uia, x, y), window_info(WindowFromPoint(POINT { x, y }))) };
                refresh(&mut field);
                flush_field(&mut field, at, &mut typed);
                unread_typing = false;
                pressed = Some((at, button, x, y, el, win));
            }
            Ok(Seen::Up { at, x, y }) => {
                last_at = at;
                if let Some((t, button, x0, y0, el, win)) = pressed.take() {
                    let moved = (x - x0).abs().max((y - y0).abs()) > DRAG_PX;
                    push(if moved {
                        json!({ "t": t, "ms": at - t, "kind": "drag", "button": button, "x": x0, "y": y0, "x2": x, "y2": y, "window": win })
                    } else {
                        json!({ "t": t, "kind": "click", "button": button, "x": x0, "y": y0, "el": el, "window": win })
                    });
                    thread::sleep(Duration::from_millis(90));
                    field = unsafe { focused_field(&uia) };
                }
            }
            Ok(Seen::Key { at, keys, plain }) => {
                last_at = at;
                let win = unsafe { window_info(GetForegroundWindow()) };
                let process = win["process"].as_str().unwrap_or("").to_lowercase();
                if plain && (field.is_some() || !single_key_apps.iter().any(|a| process.contains(a))) {
                    typed = true;
                    note_typing(&field, &mut unread_typing, at, win);
                    continue;
                }
                let leaves = matches!(keys.as_str(), "enter" | "tab" | "shift+tab" | "esc") || keys.starts_with("alt+") || keys.starts_with("win+");
                if keys == "enter" || leaves {
                    // Al dar Enter el campo puede vaciarse: vale lo último leído si la lectura ya no trae nada.
                    refresh(&mut field);
                    flush_field(&mut field, at, &mut typed);
                }
                push(json!({ "t": at, "kind": "key", "keys": keys, "window": win }));
                unread_typing = false;
                if leaves || field.is_none() {
                    thread::sleep(Duration::from_millis(60));
                    field = unsafe { focused_field(&uia) };
                }
            }
            Ok(Seen::Typing { at }) => {
                last_at = at;
                typed = true;
                let win = unsafe { window_info(GetForegroundWindow()) };
                note_typing(&field, &mut unread_typing, at, win);
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                refresh(&mut field);
                if field.is_none() {
                    field = unsafe { focused_field(&uia) };
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
        if SESSION.load(Ordering::Relaxed) != session {
            return;
        }
    }
    refresh(&mut field);
    flush_field(&mut field, last_at, &mut typed);
}

/// Escribe donde no se puede leer el resultado (Word, lienzos): queda el paso, sin el texto.
fn note_typing(field: &Option<Field>, already: &mut bool, at: u64, win: Value) {
    if field.is_none() && !*already {
        *already = true;
        push(json!({ "t": at, "kind": "typing", "window": win }));
    }
}

fn refresh(field: &mut Option<Field>) {
    if let Some(f) = field.as_mut() {
        if !f.secret {
            if let Some(v) = unsafe { field_value(&f.el) } {
                if !v.is_empty() {
                    f.latest = v;
                }
            }
        }
    }
}

/// Qué control hay en un punto. Al repetir sirve para comprobar que el botón sigue ahí antes de hacer clic.
pub fn element_at_point(x: i32, y: i32) -> Result<Value, String> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let uia: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).map_err(|e| e.to_string())?;
        Ok(element_at(&uia, x, y))
    }
}

pub fn start(max_seconds: u64, single_key_apps: Vec<String>) -> Result<(), String> {
    if RUNNING.swap(true, Ordering::SeqCst) {
        return Err("Ya hay una grabación en curso".to_string());
    }
    let session = SESSION.fetch_add(1, Ordering::SeqCst) + 1;
    if let Ok(mut list) = events().lock() {
        list.clear();
    }
    let started = Instant::now();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || poll_input(session, started, Duration::from_secs(max_seconds.clamp(5, 1800)), tx));
    *WATCHER.lock().unwrap() = Some(thread::spawn(move || watch_ui(session, single_key_apps, rx)));
    Ok(())
}

static WATCHER: Mutex<Option<thread::JoinHandle<()>>> = Mutex::new(None);

pub fn status(since: usize) -> Value {
    let list = events().lock().map(|l| l.clone()).unwrap_or_default();
    json!({ "ok": true, "running": RUNNING.load(Ordering::Relaxed), "total": list.len(), "events": list.get(since..).unwrap_or(&[]) })
}

/// Termina, entrega todo y no deja nada en memoria.
pub fn stop() -> Value {
    RUNNING.store(false, Ordering::SeqCst);
    if let Some(h) = WATCHER.lock().unwrap().take() {
        let until = Instant::now() + Duration::from_secs(3);
        while !h.is_finished() && Instant::now() < until {
            thread::sleep(Duration::from_millis(20));
        }
    }
    let list = events().lock().map(|mut l| std::mem::take(&mut *l)).unwrap_or_default();
    json!({ "ok": true, "running": false, "total": list.len(), "events": list })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reconoce_campos_privados() {
        for n in ["Contraseña", "Password", "PIN", "Código de verificación", "Número de tarjeta", "API key"] {
            assert!(is_secret_name(n), "{n}");
        }
        for n in ["Opinión", "Nombre", "Buscar en Google", "Pintura"] {
            assert!(!is_secret_name(n), "{n}");
        }
    }

    #[test]
    fn solo_los_atajos_se_nombran() {
        assert_eq!(combo(true, false, false, false, "s", false).as_deref(), Some("ctrl+s"));
        assert_eq!(combo(false, false, false, false, "enter", true).as_deref(), Some("enter"));
        assert_eq!(combo(false, false, true, false, "a", false), None, "una mayúscula es texto");
        assert_eq!(combo(true, true, false, false, "q", false), None, "AltGr escribe símbolos");
    }
}
