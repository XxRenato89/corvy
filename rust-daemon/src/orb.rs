//! Orbe de voz: círculo flotante que muestra en qué está Corvy. No recibe clics ni foco.
//! En reposo no tiene temporizador (0 % de CPU); solo se anima mientras escucha, piensa, ejecuta o habla.
use std::sync::atomic::{AtomicIsize, AtomicU32, AtomicU8, Ordering};
use std::sync::{mpsc, OnceLock};
use std::thread;
use windows::core::w;
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, SelectObject, AC_SRC_ALPHA,
    AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER, BLENDFUNCTION, DIB_RGB_COLORS,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, KillTimer, PostMessageW,
    RegisterClassW, SetTimer, SetWindowPos, ShowWindow, SystemParametersInfoW, UpdateLayeredWindow,
    HWND_TOPMOST, MSG, SPI_GETWORKAREA, SWP_NOACTIVATE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE,
    SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, ULW_ALPHA, WM_APP, WM_TIMER, WNDCLASSW, WS_EX_LAYERED,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
};

const SIZE_PX: i32 = 84;
const WM_STATE: u32 = WM_APP + 11;
static WINDOW: OnceLock<isize> = OnceLock::new();
static STATE: AtomicU8 = AtomicU8::new(0);
static FRAME: AtomicU32 = AtomicU32::new(0);
static LAST: AtomicIsize = AtomicIsize::new(-1);

fn code(state: &str) -> Option<u8> {
    Some(match state {
        "off" => 0,
        "idle" => 1,
        "listening" => 2,
        "thinking" => 3,
        "executing" => 4,
        "speaking" => 5,
        _ => return None,
    })
}

pub fn set(state: &str) -> Result<(), String> {
    let c = code(state).ok_or_else(|| format!("Estado de orbe no reconocido: {state}"))?;
    if c == 0 && WINDOW.get().is_none() {
        return Ok(());
    }
    let hwnd = *WINDOW.get_or_init(create);
    if hwnd == 0 {
        return Err("No pude crear el orbe".into());
    }
    STATE.store(c, Ordering::Relaxed);
    unsafe { PostMessageW(HWND(hwnd as *mut _), WM_STATE, WPARAM(0), LPARAM(0)).map_err(|e| e.to_string()) }
}

fn create() -> isize {
    let (tx, rx) = mpsc::channel::<isize>();
    thread::spawn(move || unsafe {
        let hinstance = GetModuleHandleW(None).unwrap_or_default();
        let class = w!("CorvyOrbClass");
        RegisterClassW(&WNDCLASSW {
            lpfnWndProc: Some(proc),
            hInstance: hinstance.into(),
            lpszClassName: class,
            ..Default::default()
        });
        let hwnd = CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            class, w!("CorvyOrb"), WS_POPUP, 0, 0, SIZE_PX, SIZE_PX, None, None, hinstance, None,
        )
        .unwrap_or_default();
        let _ = tx.send(hwnd.0 as isize);
        if hwnd.0.is_null() {
            return;
        }
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            DispatchMessageW(&msg);
        }
    });
    rx.recv().unwrap_or(0)
}

unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_STATE => {
            let s = STATE.load(Ordering::Relaxed);
            if LAST.swap(s as isize, Ordering::Relaxed) == s as isize {
                return LRESULT(0);
            }
            let _ = KillTimer(hwnd, 1);
            if s == 0 {
                let _ = ShowWindow(hwnd, SW_HIDE);
                return LRESULT(0);
            }
            FRAME.store(0, Ordering::Relaxed);
            draw(hwnd, s, 0);
            let mut area = RECT::default();
            let _ = SystemParametersInfoW(SPI_GETWORKAREA, 0, Some(&mut area as *mut _ as *mut _), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0));
            let _ = SetWindowPos(hwnd, HWND_TOPMOST, area.right - SIZE_PX - 12, area.bottom - SIZE_PX - 12, 0, 0, SWP_NOACTIVATE | SWP_NOSIZE | SWP_SHOWWINDOW);
            if s > 1 {
                SetTimer(hwnd, 1, 40, None);
            }
            LRESULT(0)
        }
        WM_TIMER => {
            let f = FRAME.fetch_add(1, Ordering::Relaxed) + 1;
            draw(hwnd, STATE.load(Ordering::Relaxed), f);
            LRESULT(0)
        }
        _ => DefWindowProcW(hwnd, msg, wp, lp),
    }
}

/// (r, g, b, alfa) de un píxel a partir de su posición respecto al centro.
fn pixel(dx: f32, dy: f32, state: u8, t: f32) -> (f32, f32, f32, f32) {
    let d = (dx * dx + dy * dy).sqrt();
    let ang = dy.atan2(dx);
    let (base, color) = match state {
        1 => (9.0, (148.0, 163.0, 184.0)),
        2 => (19.0 + 3.0 * (t * 5.0).sin(), (34.0, 211.0, 238.0)),
        3 => (17.0, (129.0, 140.0, 248.0)),
        4 => (17.0, (251.0, 191.0, 36.0)),
        _ => (17.0 + 3.0 * (t * 9.0).sin() * (t * 3.7).cos(), (52.0, 211.0, 153.0)),
    };
    let r = if state == 5 { base + 1.8 * (ang * 5.0 + t * 8.0).sin() } else { base };
    let core = (r - d + 0.5).clamp(0.0, 1.0) * if state == 1 { 0.55 } else { 0.95 };
    let glow = if state == 1 { 0.0 } else { (1.0 - (d - r).max(0.0) / 16.0).clamp(0.0, 1.0).powi(2) * 0.38 };
    // Pensando y ejecutando: arco que gira alrededor.
    let ring = if state == 3 || state == 4 {
        let band = (1.6 - (d - 27.0).abs() + 0.5).clamp(0.0, 1.0);
        let turn = (ang - t * if state == 3 { 4.0 } else { 7.0 }).rem_euclid(std::f32::consts::TAU);
        band * (turn / std::f32::consts::TAU)
    } else {
        0.0
    };
    let shade = 1.0 + 0.25 * (1.0 - d / (r + 0.1)).clamp(0.0, 1.0) - 0.012 * dy;
    let a = core.max(glow).max(ring);
    ((color.0 * shade).min(255.0), (color.1 * shade).min(255.0), (color.2 * shade).min(255.0), a)
}

unsafe fn draw(hwnd: HWND, state: u8, frame: u32) {
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: SIZE_PX,
            biHeight: -SIZE_PX,
            biPlanes: 1,
            biBitCount: 32,
            ..Default::default()
        },
        ..Default::default()
    };
    let dc = CreateCompatibleDC(None);
    let mut bits = std::ptr::null_mut();
    if let Ok(bmp) = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, None, 0) {
        let px = std::slice::from_raw_parts_mut(bits as *mut u32, (SIZE_PX * SIZE_PX) as usize);
        let c = SIZE_PX as f32 / 2.0 - 0.5;
        let t = frame as f32 * 0.04;
        for (i, p) in px.iter_mut().enumerate() {
            let (r, g, b, a) = pixel((i as i32 % SIZE_PX) as f32 - c, (i as i32 / SIZE_PX) as f32 - c, state, t);
            let m = |v: f32| (v * a) as u32;
            *p = ((a * 255.0) as u32) << 24 | m(r) << 16 | m(g) << 8 | m(b);
        }
        let old = SelectObject(dc, bmp);
        let size = SIZE { cx: SIZE_PX, cy: SIZE_PX };
        let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, BlendFlags: 0, SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8 };
        let _ = UpdateLayeredWindow(hwnd, None, None, Some(&size), dc, Some(&POINT::default()), COLORREF(0), Some(&blend), ULW_ALPHA);
        SelectObject(dc, old);
        let _ = DeleteObject(bmp);
    }
    let _ = DeleteDC(dc);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn estados_y_bordes() {
        assert_eq!(code("thinking"), Some(3));
        assert_eq!(code("otro"), None);
        for s in 1..=5 {
            assert!(pixel(0.0, 0.0, s, 0.3).3 > 0.5, "centro visible");
            assert!(pixel(42.0, 42.0, s, 0.3).3 < 0.01, "esquina transparente");
        }
    }
}
