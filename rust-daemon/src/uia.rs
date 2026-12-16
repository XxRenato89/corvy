use serde::Serialize;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use windows::core::VARIANT;
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
};
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationElement, TreeScope_Descendants,
    UIA_ButtonControlTypeId, UIA_CheckBoxControlTypeId, UIA_ComboBoxControlTypeId,
    UIA_EditControlTypeId, UIA_HyperlinkControlTypeId, UIA_IsOffscreenPropertyId,
    UIA_ListItemControlTypeId, UIA_MenuItemControlTypeId, UIA_RadioButtonControlTypeId,
    UIA_TabItemControlTypeId,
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
}

#[derive(Clone, Serialize)]
pub struct UiSnapshot {
    pub window: String,
    pub items: Vec<UiItem>,
    pub cached: bool,
}

struct UiCacheEntry {
    hwnd: isize,
    at: Instant,
    snapshot: UiSnapshot,
}

static UI_CACHE: OnceLock<Mutex<Option<UiCacheEntry>>> = OnceLock::new();
const CACHE_TTL: Duration = Duration::from_millis(2000);

fn cache_lock() -> &'static Mutex<Option<UiCacheEntry>> {
    UI_CACHE.get_or_init(|| Mutex::new(None))
}

pub fn invalidate_cache() {
    if let Ok(mut guard) = cache_lock().lock() {
        *guard = None;
    }
}

fn control_type_name(ct: i32) -> Option<&'static str> {
    if ct == UIA_ButtonControlTypeId.0 {
        Some("Button")
    } else if ct == UIA_EditControlTypeId.0 {
        Some("Edit")
    } else if ct == UIA_TabItemControlTypeId.0 {
        Some("TabItem")
    } else if ct == UIA_MenuItemControlTypeId.0 {
        Some("MenuItem")
    } else if ct == UIA_ListItemControlTypeId.0 {
        Some("ListItem")
    } else if ct == UIA_CheckBoxControlTypeId.0 {
        Some("CheckBox")
    } else if ct == UIA_RadioButtonControlTypeId.0 {
        Some("RadioButton")
    } else if ct == UIA_ComboBoxControlTypeId.0 {
        Some("ComboBox")
    } else if ct == UIA_HyperlinkControlTypeId.0 {
        Some("Hyperlink")
    } else {
        None
    }
}

pub fn snapshot_ui(target_hwnd: isize, force: bool) -> Result<UiSnapshot, String> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);

        let hwnd = if target_hwnd > 0 {
            HWND(target_hwnd as *mut _)
        } else {
            GetForegroundWindow()
        };
        if hwnd.0.is_null() {
            return Err("Sin ventana accesible".to_string());
        }
        let hwnd_key = hwnd.0 as isize;

        if !force {
            if let Ok(guard) = cache_lock().lock() {
                if let Some(entry) = guard.as_ref() {
                    if entry.hwnd == hwnd_key && entry.at.elapsed() < CACHE_TTL {
                        let mut snap = entry.snapshot.clone();
                        snap.cached = true;
                        return Ok(snap);
                    }
                }
            }
        }

        let uia: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
            .map_err(|e| format!("UIAutomation init error: {e}"))?;

        let root: IUIAutomationElement = uia
            .ElementFromHandle(hwnd)
            .map_err(|e| format!("ElementFromHandle error: {e}"))?;

        let window_name = root
            .CurrentName()
            .map(|s| s.to_string())
            .unwrap_or_default();

        let offscreen_val = VARIANT::from(false);
        let cond = uia
            .CreatePropertyCondition(UIA_IsOffscreenPropertyId, &offscreen_val)
            .map_err(|e| format!("CreatePropertyCondition error: {e}"))?;

        let all = root
            .FindAll(TreeScope_Descendants, &cond)
            .map_err(|e| format!("FindAll error: {e}"))?;

        let count = all.Length().unwrap_or(0);
        let mut items = Vec::new();
        for i in 0..count {
            if items.len() >= 70 {
                break;
            }
            let Ok(el) = all.GetElement(i) else { continue };
            let Ok(ct) = el.CurrentControlType() else { continue };
            let Some(ct_name) = control_type_name(ct.0) else {
                continue;
            };
            let raw_name = el.CurrentName().map(|s| s.to_string()).unwrap_or_default();
            let clean_name: String = raw_name.split_whitespace().collect::<Vec<_>>().join(" ");
            if clean_name.is_empty() && ct_name != "Edit" {
                continue;
            }
            let Ok(r) = el.CurrentBoundingRectangle() else { continue };
            let w = r.right - r.left;
            let h = r.bottom - r.top;
            if w < 4 || h < 4 {
                continue;
            }
            let truncated: String = clean_name.chars().take(80).collect();
            items.push(UiItem {
                r#ref: format!("u{}", items.len() + 1),
                r#type: ct_name.to_string(),
                name: truncated,
                x: r.left + w / 2,
                y: r.top + h / 2,
                w,
                h,
            });
        }

        let snap = UiSnapshot {
            window: window_name,
            items,
            cached: false,
        };

        if let Ok(mut guard) = cache_lock().lock() {
            *guard = Some(UiCacheEntry {
                hwnd: hwnd_key,
                at: Instant::now(),
                snapshot: snap.clone(),
            });
        }

        Ok(snap)
    }
}
