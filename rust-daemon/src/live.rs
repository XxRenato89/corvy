/// Pantalla en vivo para el control desde el teléfono: un monitor (o todos), reducido y en JPEG.
/// Devuelve una huella del cuadro para no volver a enviar una pantalla que no cambió.
use std::sync::Mutex;
use windows::Win32::Foundation::HWND;
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, ReleaseDC,
    SelectObject, SetStretchBltMode, StretchBlt, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HALFTONE, SRCCOPY,
};
use windows::Win32::UI::WindowsAndMessaging::{DrawIconEx, GetCursorInfo, CURSORINFO, CURSOR_SHOWING, DI_NORMAL};

use crate::win32;

pub struct Frame {
    pub jpeg: Vec<u8>,
    pub hash: String,
    pub width: i32,
    pub height: i32,
}

/// Una captura a la vez: dos teléfonos mirando no duplican el trabajo del PC en paralelo.
static BUSY: Mutex<()> = Mutex::new(());

pub fn region(monitor: i64) -> Option<(i32, i32, i32, i32)> {
    if monitor < 0 {
        return Some(win32::virtual_screen_bounds());
    }
    win32::ordered_monitors().get(monitor as usize).map(|m| {
        let b = m.bounds;
        (b.left, b.top, b.right - b.left, b.bottom - b.top)
    })
}

/// Tamaño final: nunca agranda y mantiene la proporción.
pub fn fit(w: i32, h: i32, max_width: i32) -> (i32, i32) {
    if w <= max_width || w <= 0 {
        return (w.max(1), h.max(1));
    }
    (max_width, ((h as i64 * max_width as i64) / w as i64).max(1) as i32)
}

pub fn fingerprint(data: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for c in data.chunks_exact(8) {
        h = (h ^ u64::from_le_bytes(c.try_into().unwrap())).wrapping_mul(0x0000_0100_0000_01b3).rotate_left(23);
    }
    h
}

pub fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            if i <= c.len() {
                out.push(T[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// None si la pantalla es igual a la de la huella `since`.
pub fn capture(monitor: i64, max_width: i32, quality: u8, since: &str) -> Result<Option<Frame>, String> {
    let _one = BUSY.lock().map_err(|_| "Captura ocupada".to_string())?;
    let (x, y, w, h) = region(monitor).ok_or("Ese monitor no está conectado")?;
    let (tw, th) = fit(w, h, max_width.clamp(320, 3840));
    let mut px = vec![0u8; (tw * th * 4) as usize];
    unsafe {
        let screen = GetDC(HWND::default());
        let mem = CreateCompatibleDC(screen);
        let bmp = CreateCompatibleBitmap(screen, tw, th);
        let old = SelectObject(mem, bmp);
        let ok = if (tw, th) == (w, h) {
            BitBlt(mem, 0, 0, w, h, screen, x, y, SRCCOPY).is_ok()
        } else {
            SetStretchBltMode(mem, HALFTONE);
            StretchBlt(mem, 0, 0, tw, th, screen, x, y, w, h, SRCCOPY).as_bool()
        };
        // El puntero no sale en la captura: se dibuja encima, porque desde el teléfono hace falta verlo.
        let mut ci = CURSORINFO { cbSize: std::mem::size_of::<CURSORINFO>() as u32, ..Default::default() };
        if ok && GetCursorInfo(&mut ci).is_ok() && ci.flags == CURSOR_SHOWING {
            let cx = (ci.ptScreenPos.x - x) * tw / w;
            let cy = (ci.ptScreenPos.y - y) * th / h;
            if cx >= 0 && cy >= 0 && cx < tw && cy < th {
                let _ = DrawIconEx(mem, cx, cy, ci.hCursor, 0, 0, 0, None, DI_NORMAL);
            }
        }
        SelectObject(mem, old);
        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: tw,
                biHeight: -th,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let lines = if ok {
            GetDIBits(mem, bmp, 0, th as u32, Some(px.as_mut_ptr() as *mut _), &mut bmi, DIB_RGB_COLORS)
        } else {
            0
        };
        let _ = DeleteObject(bmp);
        let _ = DeleteDC(mem);
        ReleaseDC(HWND::default(), screen);
        if lines == 0 {
            return Err("No se puede ver la pantalla ahora (PC bloqueado o aviso de seguridad de Windows)".to_string());
        }
    }
    let hash = format!("{:016x}-{tw}", fingerprint(&px));
    if hash == since {
        return Ok(None);
    }
    let mut jpeg = Vec::with_capacity(200_000);
    jpeg_encoder::Encoder::new(&mut jpeg, quality.clamp(20, 95))
        .encode(&px, tw as u16, th as u16, jpeg_encoder::ColorType::Bgra)
        .map_err(|e| format!("JPEG: {e}"))?;
    Ok(Some(Frame { jpeg, hash, width: tw, height: th }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ajusta_sin_agrandar() {
        assert_eq!(fit(1920, 1080, 1280), (1280, 720));
        assert_eq!(fit(1280, 1024, 1600), (1280, 1024));
    }

    #[test]
    fn base64_con_relleno() {
        assert_eq!(base64(b"hola"), "aG9sYQ==");
        assert_eq!(base64(b"ho"), "aG8=");
        assert_eq!(base64(b"hol"), "aG9s");
    }

    #[test]
    fn la_huella_cambia_con_un_pixel() {
        let a = vec![7u8; 4096];
        let mut b = a.clone();
        b[2048] = 8;
        assert_ne!(fingerprint(&a), fingerprint(&b));
    }
}
