use serde::Serialize;
use std::sync::mpsc;
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use windows::core::{BSTR, VARIANT};
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
};
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationCacheRequest, IUIAutomationCondition,
    IUIAutomationElement, IUIAutomationElementArray, IUIAutomationExpandCollapsePattern,
    IUIAutomationInvokePattern, IUIAutomationLegacyIAccessiblePattern,
    IUIAutomationSelectionItemPattern, IUIAutomationTogglePattern, IUIAutomationValuePattern,
    TreeScope_Descendants, UIA_BoundingRectanglePropertyId, UIA_ButtonControlTypeId,
    UIA_CheckBoxControlTypeId, UIA_ComboBoxControlTypeId, UIA_ControlTypePropertyId,
    UIA_EditControlTypeId, UIA_ExpandCollapsePatternId, UIA_HyperlinkControlTypeId,
    UIA_InvokePatternId, UIA_IsEnabledPropertyId, UIA_IsOffscreenPropertyId,
    UIA_LegacyIAccessiblePatternId, UIA_ListItemControlTypeId, UIA_MenuItemControlTypeId,
    UIA_NamePropertyId, UIA_RadioButtonControlTypeId, UIA_SelectionItemPatternId,
    UIA_SplitButtonControlTypeId, UIA_TabItemControlTypeId, UIA_TogglePatternId,
    UIA_ToggleToggleStatePropertyId, UIA_TreeItemControlTypeId, UIA_ValuePatternId,
    UIA_ValueValuePropertyId,
};
use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

#[derive(Clone, Serialize)]
pub struct UiItem {
    pub r#ref: String,
    pub r#type: String,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checked: Option<bool>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub disabled: bool,
}

#[derive(Clone, Serialize)]
pub struct UiSnapshot {
    pub window: String,
    pub items: Vec<UiItem>,
    pub cached: bool,
}

struct UiCacheEntry {
    hwnd: isize,
    limit: usize,
    at: Instant,
    snapshot: UiSnapshot,
}

static UI_CACHE: OnceLock<Mutex<Option<UiCacheEntry>>> = OnceLock::new();
const CACHE_TTL: Duration = Duration::from_millis(2000);
pub const DEFAULT_LIMIT: usize = 70;

/// Tipos de control que sirven para actuar (orden = prioridad visual, no importa para el filtro).
const CONTROL_TYPES: &[(i32, &str)] = &[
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
];

fn cache_lock() -> &'static Mutex<Option<UiCacheEntry>> {
    UI_CACHE.get_or_init(|| Mutex::new(None))
}

pub fn invalidate_cache() {
    if let Ok(mut guard) = cache_lock().lock() {
        *guard = None;
    }
}

fn control_type_name(ct: i32) -> Option<&'static str> {
    CONTROL_TYPES.iter().find(|(id, _)| *id == ct).map(|(_, n)| *n)
}

/// Mismo nombre que muestra el snapshot: espacios colapsados y máximo 80 caracteres.
fn clean_name(raw: &str) -> String {
    raw.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(80).collect()
}

fn resolve_hwnd(target_hwnd: isize) -> Result<HWND, String> {
    let hwnd = if target_hwnd > 0 {
        HWND(target_hwnd as *mut _)
    } else {
        unsafe { GetForegroundWindow() }
    };
    if hwnd.0.is_null() {
        return Err("Sin ventana accesible".to_string());
    }
    Ok(hwnd)
}

fn new_uia() -> Result<IUIAutomation, String> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
            .map_err(|e| format!("UIAutomation init error: {e}"))
    }
}

/// Condición (visible Y tipo accionable) y petición de caché: la app responde todo en un solo viaje,
/// en vez de una llamada entre procesos por cada propiedad de cada control (Discord pasaba de 20 s).
unsafe fn query_parts(uia: &IUIAutomation) -> Result<(IUIAutomationCondition, IUIAutomationCacheRequest), String> {
    let err = |e: windows::core::Error| format!("UIA condition error: {e}");
    let mut types: Option<IUIAutomationCondition> = None;
    for (id, _) in CONTROL_TYPES {
        let c = uia
            .CreatePropertyCondition(UIA_ControlTypePropertyId, &VARIANT::from(*id))
            .map_err(err)?;
        types = Some(match types {
            None => c,
            Some(prev) => uia.CreateOrCondition(&prev, &c).map_err(err)?,
        });
    }
    let visible = uia
        .CreatePropertyCondition(UIA_IsOffscreenPropertyId, &VARIANT::from(false))
        .map_err(err)?;
    let cond = uia.CreateAndCondition(&visible, &types.unwrap()).map_err(err)?;

    let cache = uia.CreateCacheRequest().map_err(err)?;
    for p in [
        UIA_NamePropertyId,
        UIA_ControlTypePropertyId,
        UIA_BoundingRectanglePropertyId,
        UIA_ValueValuePropertyId,
        UIA_ToggleToggleStatePropertyId,
        UIA_IsEnabledPropertyId,
    ] {
        cache.AddProperty(p).map_err(err)?;
    }
    Ok((cond, cache))
}

unsafe fn find_all(uia: &IUIAutomation, root: &IUIAutomationElement) -> Result<IUIAutomationElementArray, String> {
    let (cond, cache) = query_parts(uia)?;
    root.FindAllBuildCache(TreeScope_Descendants, &cond, &cache)
        .map_err(|e| format!("FindAll error: {e}"))
}

/// Lee un control desde la caché. None si no sirve (sin nombre, diminuto o tipo no accionable).
unsafe fn read_item(el: &IUIAutomationElement) -> Option<(UiItem, IUIAutomationElement)> {
    let ct = el.CachedControlType().ok()?;
    let ct_name = control_type_name(ct.0)?;
    let name = clean_name(&el.CachedName().map(|s| s.to_string()).unwrap_or_default());
    if name.is_empty() && ct_name != "Edit" && ct_name != "ComboBox" {
        return None;
    }
    let r = el.CachedBoundingRectangle().ok()?;
    let (w, h) = (r.right - r.left, r.bottom - r.top);
    if w < 4 || h < 4 {
        return None;
    }
    let value = if ct_name == "Edit" || ct_name == "ComboBox" {
        el.GetCachedPropertyValue(UIA_ValueValuePropertyId)
            .ok()
            .and_then(|v| BSTR::try_from(&v).ok())
            .map(|b| {
                let s = b.to_string();
                let short: String = s.chars().take(60).collect();
                if s.chars().count() > 60 { format!("{short}…") } else { short }
            })
    } else {
        None
    };
    let checked = if matches!(ct_name, "CheckBox" | "Button" | "SplitButton" | "MenuItem") {
        el.GetCachedPropertyValue(UIA_ToggleToggleStatePropertyId)
            .ok()
            .and_then(|v| i32::try_from(&v).ok())
            .map(|s| s == 1)
            // Chrome/Electron dan "apagado" en todo botón: en botones solo se informa si está activo.
            .filter(|on| *on || ct_name == "CheckBox")
    } else {
        None
    };
    let disabled = el
        .GetCachedPropertyValue(UIA_IsEnabledPropertyId)
        .ok()
        .and_then(|v| bool::try_from(&v).ok())
        .map(|en| !en)
        .unwrap_or(false);
    Some((
        UiItem {
            r#ref: String::new(),
            r#type: ct_name.to_string(),
            name,
            x: r.left + w / 2,
            y: r.top + h / 2,
            w,
            h,
            value,
            checked,
            disabled,
        },
        el.clone(),
    ))
}

pub fn snapshot_ui(target_hwnd: isize, force: bool, limit: usize) -> Result<UiSnapshot, String> {
    let limit = limit.clamp(1, 400);
    let hwnd = resolve_hwnd(target_hwnd)?;
    let hwnd_key = hwnd.0 as isize;

    if !force {
        if let Ok(guard) = cache_lock().lock() {
            if let Some(entry) = guard.as_ref() {
                if entry.hwnd == hwnd_key && entry.limit == limit && entry.at.elapsed() < CACHE_TTL {
                    let mut snap = entry.snapshot.clone();
                    snap.cached = true;
                    return Ok(snap);
                }
            }
        }
    }

    unsafe {
        let uia = new_uia()?;
        let root: IUIAutomationElement = uia
            .ElementFromHandle(hwnd)
            .map_err(|e| format!("ElementFromHandle error: {e}"))?;
        let window_name = root.CurrentName().map(|s| s.to_string()).unwrap_or_default();
        let all = find_all(&uia, &root)?;

        let count = all.Length().unwrap_or(0);
        let mut items = Vec::new();
        for i in 0..count {
            if items.len() >= limit {
                break;
            }
            let Ok(el) = all.GetElement(i) else { continue };
            let Some((mut item, _)) = read_item(&el) else { continue };
            item.r#ref = format!("u{}", items.len() + 1);
            items.push(item);
        }

        let snap = UiSnapshot { window: window_name, items, cached: false };
        if let Ok(mut guard) = cache_lock().lock() {
            *guard = Some(UiCacheEntry { hwnd: hwnd_key, limit, at: Instant::now(), snapshot: snap.clone() });
        }
        Ok(snap)
    }
}

#[derive(Serialize)]
pub struct ActResult {
    pub method: String,
    pub r#type: String,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub pending: bool,
}

unsafe fn do_pattern(el: &IUIAutomationElement, action: &str, value: &str) -> Result<String, String> {
    match action {
        "set_value" => {
            let p: IUIAutomationValuePattern = el
                .GetCurrentPatternAs(UIA_ValuePatternId)
                .map_err(|_| "El campo no acepta texto directo".to_string())?;
            p.SetValue(&BSTR::from(value)).map_err(|e| format!("No pude escribir: {e}"))?;
            Ok("set_value".into())
        }
        "focus" => {
            el.SetFocus().map_err(|e| format!("No pude enfocar: {e}"))?;
            Ok("focus".into())
        }
        "toggle" => {
            let p: IUIAutomationTogglePattern = el
                .GetCurrentPatternAs(UIA_TogglePatternId)
                .map_err(|_| "El control no se puede marcar".to_string())?;
            p.Toggle().map_err(|e| format!("No pude marcar: {e}"))?;
            Ok("toggle".into())
        }
        "select" => {
            let p: IUIAutomationSelectionItemPattern = el
                .GetCurrentPatternAs(UIA_SelectionItemPatternId)
                .map_err(|_| "El control no se puede seleccionar".to_string())?;
            p.Select().map_err(|e| format!("No pude seleccionar: {e}"))?;
            Ok("select".into())
        }
        _ => {
            // "invoke": el patrón que tenga, en el orden en que equivale a un clic.
            if let Ok(p) = el.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId) {
                if p.Invoke().is_ok() {
                    return Ok("invoke".into());
                }
            }
            if let Ok(p) = el.GetCurrentPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId) {
                if p.Toggle().is_ok() {
                    return Ok("toggle".into());
                }
            }
            if let Ok(p) = el.GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(UIA_SelectionItemPatternId) {
                if p.Select().is_ok() {
                    return Ok("select".into());
                }
            }
            if let Ok(p) = el.GetCurrentPatternAs::<IUIAutomationExpandCollapsePattern>(UIA_ExpandCollapsePatternId) {
                if p.Expand().is_ok() {
                    return Ok("expand".into());
                }
            }
            if let Ok(p) = el.GetCurrentPatternAs::<IUIAutomationLegacyIAccessiblePattern>(UIA_LegacyIAccessiblePatternId) {
                if p.DoDefaultAction().is_ok() {
                    return Ok("default".into());
                }
            }
            Err("El control no tiene una acción directa".into())
        }
    }
}

fn act_blocking(hwnd_key: isize, typ: &str, name: &str, x: i32, y: i32) -> Result<(IUIAutomationElement, UiItem), String> {
    let hwnd = HWND(hwnd_key as *mut _);
    unsafe {
        let uia = new_uia()?;
        let root = uia
            .ElementFromHandle(hwnd)
            .map_err(|e| format!("ElementFromHandle error: {e}"))?;
        let all = find_all(&uia, &root)?;
        let want = clean_name(name);
        let mut best: Option<(i64, IUIAutomationElement, UiItem)> = None;
        for i in 0..all.Length().unwrap_or(0) {
            let Ok(el) = all.GetElement(i) else { continue };
            let Some((item, el)) = read_item(&el) else { continue };
            if (!typ.is_empty() && item.r#type != typ) || item.name != want {
                continue;
            }
            let d = ((item.x - x) as i64).pow(2) + ((item.y - y) as i64).pow(2);
            if best.as_ref().map_or(true, |(bd, _, _)| d < *bd) {
                best = Some((d, el, item));
            }
        }
        best.map(|(_, el, item)| (el, item))
            .ok_or_else(|| format!("No encontré el control \"{want}\": la ventana cambió. Vuelve a leerla."))
    }
}

/// Actúa sobre un control por UI Automation, sin mover el mouse ni traer la ventana al frente.
/// Corre en un hilo aparte: algunos botones que abren un diálogo no devuelven el control hasta
/// que el diálogo se cierra; tras 2,5 s se responde `pending` y el hilo sigue solo.
pub fn act(target_hwnd: isize, typ: &str, name: &str, x: i32, y: i32, action: &str, value: &str) -> Result<ActResult, String> {
    enum Msg {
        Found(ActResult),
        Done(Result<ActResult, String>),
    }
    let hwnd_key = resolve_hwnd(target_hwnd)?.0 as isize;
    let (typ, name, action, value) = (typ.to_string(), name.to_string(), action.to_string(), value.to_string());
    let (tx, rx) = mpsc::channel::<Msg>();
    thread::spawn(move || {
        let res = (|| {
            let (el, item) = act_blocking(hwnd_key, &typ, &name, x, y)?;
            let _ = tx.send(Msg::Found(ActResult {
                method: action.clone(),
                r#type: item.r#type.clone(),
                name: item.name.clone(),
                x: item.x,
                y: item.y,
                pending: true,
            }));
            let method = unsafe { do_pattern(&el, &action, &value)? };
            Ok(ActResult { method, r#type: item.r#type, name: item.name, x: item.x, y: item.y, pending: false })
        })();
        let _ = tx.send(Msg::Done(res));
    });
    let out = match rx.recv_timeout(Duration::from_millis(8000)) {
        Ok(Msg::Done(r)) => r,
        Ok(Msg::Found(found)) => match rx.recv_timeout(Duration::from_millis(2500)) {
            Ok(Msg::Done(r)) => r,
            _ => Ok(found),
        },
        Err(_) => Err("La ventana no respondió a tiempo".into()),
    };
    invalidate_cache();
    out
}
