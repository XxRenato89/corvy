use std::sync::mpsc::{self, Sender};
use std::sync::{Mutex, OnceLock};
use std::thread;
use windows::core::w;
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::{
    BeginPaint, CreateFontW, CreatePen, CreateSolidBrush, DeleteObject, DrawTextW, EndPaint,
    FillRect, GetStockObject, InvalidateRect, RoundRect, SelectObject, SetBkMode, SetTextColor,
    CLEARTYPE_QUALITY, DEFAULT_CHARSET, DEFAULT_PITCH, DT_CENTER, DT_END_ELLIPSIS, DT_SINGLELINE,
    DT_VCENTER, FW_SEMIBOLD, NULL_BRUSH, OUT_DEFAULT_PRECIS, PAINTSTRUCT, PS_SOLID, TRANSPARENT,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, GetSystemMetrics, KillTimer,
    PostMessageW, RegisterClassW, SetLayeredWindowAttributes, SetTimer, SetWindowPos, ShowWindow,
    TranslateMessage, CS_HREDRAW, CS_VREDRAW, HWND_TOPMOST, LWA_ALPHA, LWA_COLORKEY, MSG,
    SM_CXSCREEN, SWP_NOACTIVATE, SWP_SHOWWINDOW, SW_HIDE, WM_APP, WM_DESTROY, WM_ERASEBKGND,
    WM_PAINT, WM_TIMER, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
};

const WM_PULSE: u32 = WM_APP + 1;
const WM_HUD: u32 = WM_APP + 2;
const TIMER_HIDE: usize = 1;
const TIMER_HUD_HIDE: usize = 2;

#[derive(Clone, Copy)]
struct PulseReq {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    duration_ms: u32,
}

#[derive(Clone)]
struct HudReq {
    text: String,
    visible: bool,
    ttl_ms: u32,
}

enum OverlayMsg {
    Pulse(PulseReq),
    Hud(HudReq),
}

static OVERLAY_TX: OnceLock<Option<Sender<OverlayMsg>>> = OnceLock::new();
static HUD_TEXT: OnceLock<Mutex<String>> = OnceLock::new();

fn hud_text_lock() -> &'static Mutex<String> {
    HUD_TEXT.get_or_init(|| Mutex::new(String::new()))
}

fn ensure_overlay_thread() -> Option<&'static Sender<OverlayMsg>> {
    OVERLAY_TX
        .get_or_init(|| {
            let (tx, rx) = mpsc::channel::<OverlayMsg>();
            let (ready_tx, ready_rx) = mpsc::channel::<(isize, isize)>();

            thread::spawn(move || unsafe {
                let hinstance = GetModuleHandleW(None).unwrap_or_default();
                let class_name = w!("CorvyOverlayClass");
                let wc = WNDCLASSW {
                    style: CS_HREDRAW | CS_VREDRAW,
                    lpfnWndProc: Some(wnd_proc),
                    hInstance: hinstance.into(),
                    lpszClassName: class_name,
                    ..Default::default()
                };
                RegisterClassW(&wc);

                let hud_class = w!("CorvyHudClass");
                let hud_wc = WNDCLASSW {
                    style: CS_HREDRAW | CS_VREDRAW,
                    lpfnWndProc: Some(hud_wnd_proc),
                    hInstance: hinstance.into(),
                    lpszClassName: hud_class,
                    ..Default::default()
                };
                RegisterClassW(&hud_wc);

                let hwnd = CreateWindowExW(
                    WS_EX_LAYERED
                        | WS_EX_TRANSPARENT
                        | WS_EX_TOPMOST
                        | WS_EX_NOACTIVATE
                        | WS_EX_TOOLWINDOW,
                    class_name,
                    w!("CorvyOverlay"),
                    WS_POPUP,
                    0,
                    0,
                    1,
                    1,
                    None,
                    None,
                    hinstance,
                    None,
                )
                .unwrap_or(HWND::default());

                let hud_hwnd = CreateWindowExW(
                    WS_EX_LAYERED
                        | WS_EX_TRANSPARENT
                        | WS_EX_TOPMOST
                        | WS_EX_NOACTIVATE
                        | WS_EX_TOOLWINDOW,
                    hud_class,
                    w!("CorvyHud"),
                    WS_POPUP,
                    0,
                    0,
                    1,
                    1,
                    None,
                    None,
                    hinstance,
                    None,
                )
                .unwrap_or(HWND::default());

                if hwnd.0.is_null() {
                    let _ = ready_tx.send((0, 0));
                    return;
                }

                let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0x00000000), 230, LWA_COLORKEY | LWA_ALPHA);
                if !hud_hwnd.0.is_null() {
                    let _ = SetLayeredWindowAttributes(hud_hwnd, COLORREF(0x00000000), 235, LWA_ALPHA);
                }
                let _ = ready_tx.send((hwnd.0 as isize, hud_hwnd.0 as isize));

                let hwnd_raw = hwnd.0 as isize;
                let hud_raw = hud_hwnd.0 as isize;
                thread::spawn(move || {
                    while let Ok(msg) = rx.recv() {
                        match msg {
                            OverlayMsg::Pulse(req) => {
                                let target = HWND(hwnd_raw as *mut _);
                                let boxed = Box::into_raw(Box::new(req));
                                let _ = PostMessageW(target, WM_PULSE, WPARAM(boxed as usize), LPARAM(0));
                            }
                            OverlayMsg::Hud(req) => {
                                if hud_raw != 0 {
                                    let target = HWND(hud_raw as *mut _);
                                    let boxed = Box::into_raw(Box::new(req));
                                    let _ = PostMessageW(target, WM_HUD, WPARAM(boxed as usize), LPARAM(0));
                                }
                            }
                        }
                    }
                });

                let mut msg = MSG::default();
                while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            });

            let (hwnd_val, _) = ready_rx.recv().unwrap_or((0, 0));
            if hwnd_val == 0 {
                None
            } else {
                Some(tx)
            }
        })
        .as_ref()
}

unsafe extern "system" fn wnd_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match msg {
        WM_PULSE => {
            let ptr = wparam.0 as *mut PulseReq;
            if !ptr.is_null() {
                let req = *Box::from_raw(ptr);
                let pad = 6;
                let x = req.x - req.w / 2 - pad;
                let y = req.y - req.h / 2 - pad;
                let w = (req.w + pad * 2).max(24);
                let h = (req.h + pad * 2).max(24);
                let _ = KillTimer(hwnd, TIMER_HIDE);
                let _ = SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    x,
                    y,
                    w,
                    h,
                    SWP_NOACTIVATE | SWP_SHOWWINDOW,
                );
                let _ = InvalidateRect(hwnd, None, true);
                SetTimer(hwnd, TIMER_HIDE, req.duration_ms.clamp(120, 1500), None);
            }
            LRESULT(0)
        }
        WM_TIMER => {
            if wparam.0 == TIMER_HIDE {
                let _ = KillTimer(hwnd, TIMER_HIDE);
                let _ = ShowWindow(hwnd, SW_HIDE);
            }
            LRESULT(0)
        }
        WM_ERASEBKGND => LRESULT(1),
        WM_PAINT => {
            let mut ps = PAINTSTRUCT::default();
            let hdc = BeginPaint(hwnd, &mut ps);
            let mut rc = RECT::default();
            let _ = windows::Win32::UI::WindowsAndMessaging::GetClientRect(hwnd, &mut rc);
            let bg = CreateSolidBrush(COLORREF(0x00000000));
            FillRect(hdc, &rc, bg);
            let _ = DeleteObject(bg);

            // Cyan border (#22D3EE -> BGR 0x00EED322)
            let pen = CreatePen(PS_SOLID, 3, COLORREF(0x00EED322));
            let old_pen = SelectObject(hdc, pen);
            let null_brush = GetStockObject(NULL_BRUSH);
            let old_brush = SelectObject(hdc, null_brush);
            let _ = RoundRect(
                hdc,
                rc.left + 2,
                rc.top + 2,
                rc.right - 2,
                rc.bottom - 2,
                10,
                10,
            );
            SelectObject(hdc, old_brush);
            SelectObject(hdc, old_pen);
            let _ = DeleteObject(pen);
            let _ = EndPaint(hwnd, &ps);
            LRESULT(0)
        }
        WM_DESTROY => LRESULT(0),
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

pub fn pulse(x: i32, y: i32, w: i32, h: i32, duration_ms: u32) {
    if let Some(tx) = ensure_overlay_thread() {
        let _ = tx.send(OverlayMsg::Pulse(PulseReq {
            x,
            y,
            w: w.max(24),
            h: h.max(24),
            duration_ms,
        }));
    }
}

pub fn status(text: &str, visible: bool, ttl_ms: u32) {
    if let Some(tx) = ensure_overlay_thread() {
        let _ = tx.send(OverlayMsg::Hud(HudReq {
            text: text.to_string(),
            visible,
            ttl_ms,
        }));
    }
}

unsafe extern "system" fn hud_wnd_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match msg {
        WM_HUD => {
            let ptr = wparam.0 as *mut HudReq;
            if !ptr.is_null() {
                let req = *Box::from_raw(ptr);
                let _ = KillTimer(hwnd, TIMER_HUD_HIDE);
                if !req.visible || req.text.trim().is_empty() {
                    let _ = ShowWindow(hwnd, SW_HIDE);
                    return LRESULT(0);
                }
                if let Ok(mut guard) = hud_text_lock().lock() {
                    *guard = req.text;
                }
                let screen_w = GetSystemMetrics(SM_CXSCREEN).max(800);
                let w = 460;
                let h = 38;
                let x = (screen_w - w) / 2;
                let y = 14;
                let _ = SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    x,
                    y,
                    w,
                    h,
                    SWP_NOACTIVATE | SWP_SHOWWINDOW,
                );
                let _ = InvalidateRect(hwnd, None, true);
                SetTimer(hwnd, TIMER_HUD_HIDE, req.ttl_ms.clamp(800, 15000), None);
            }
            LRESULT(0)
        }
        WM_TIMER => {
            if wparam.0 == TIMER_HUD_HIDE {
                let _ = KillTimer(hwnd, TIMER_HUD_HIDE);
                let _ = ShowWindow(hwnd, SW_HIDE);
            }
            LRESULT(0)
        }
        WM_ERASEBKGND => LRESULT(1),
        WM_PAINT => {
            let mut ps = PAINTSTRUCT::default();
            let hdc = BeginPaint(hwnd, &mut ps);
            let mut rc = RECT::default();
            let _ = windows::Win32::UI::WindowsAndMessaging::GetClientRect(hwnd, &mut rc);

            // Fondo oscuro (#0B1220 -> BGR 0x0020120B)
            let bg = CreateSolidBrush(COLORREF(0x0020120B));
            FillRect(hdc, &rc, bg);
            let _ = DeleteObject(bg);

            // Borde cian (#22D3EE -> BGR 0x00EED322)
            let pen = CreatePen(PS_SOLID, 2, COLORREF(0x00EED322));
            let old_pen = SelectObject(hdc, pen);
            let null_brush = GetStockObject(NULL_BRUSH);
            let old_brush = SelectObject(hdc, null_brush);
            let _ = RoundRect(hdc, rc.left + 1, rc.top + 1, rc.right - 1, rc.bottom - 1, 10, 10);
            SelectObject(hdc, old_brush);
            SelectObject(hdc, old_pen);
            let _ = DeleteObject(pen);

            let text = hud_text_lock()
                .lock()
                .map(|g| g.clone())
                .unwrap_or_default();
            let mut wide: Vec<u16> = format!("Corvy · {}", text).encode_utf16().collect();
            let font = CreateFontW(
                16,
                0,
                0,
                0,
                FW_SEMIBOLD.0 as i32,
                0,
                0,
                0,
                DEFAULT_CHARSET.0 as u32,
                OUT_DEFAULT_PRECIS.0 as u32,
                0,
                CLEARTYPE_QUALITY.0 as u32,
                DEFAULT_PITCH.0 as u32,
                w!("Segoe UI"),
            );
            let old_font = SelectObject(hdc, font);
            SetBkMode(hdc, TRANSPARENT);
            SetTextColor(hdc, COLORREF(0x00F8FAFC));
            let mut text_rc = RECT {
                left: rc.left + 12,
                top: rc.top + 2,
                right: rc.right - 12,
                bottom: rc.bottom - 2,
            };
            DrawTextW(
                hdc,
                &mut wide,
                &mut text_rc,
                DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS,
            );
            SelectObject(hdc, old_font);
            let _ = DeleteObject(font);
            let _ = EndPaint(hwnd, &ps);
            LRESULT(0)
        }
        WM_DESTROY => LRESULT(0),
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}
