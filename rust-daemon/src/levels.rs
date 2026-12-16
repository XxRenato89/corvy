//! Volumen maestro exacto y brillo de los monitores (DDC/CI).
use windows::Win32::Devices::Display::{
    DestroyPhysicalMonitor, GetMonitorBrightness, GetNumberOfPhysicalMonitorsFromHMONITOR,
    GetPhysicalMonitorsFromHMONITOR, SetMonitorBrightness, PHYSICAL_MONITOR,
};
use windows::Win32::Foundation::{BOOL, LPARAM, RECT};
use windows::Win32::Graphics::Gdi::{EnumDisplayMonitors, HDC, HMONITOR};
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};

/// Un valor absoluto (0-100) o un cambio relativo. Devuelve el nivel final.
pub fn target(now: i64, value: Option<i64>, delta: Option<i64>) -> i64 {
    value.unwrap_or(now + delta.unwrap_or(0)).clamp(0, 100)
}

pub fn volume(value: Option<i64>, delta: Option<i64>) -> Result<i64, String> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let run = || -> windows::core::Result<i64> {
            let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let vol: IAudioEndpointVolume = devices.GetDefaultAudioEndpoint(eRender, eConsole)?.Activate(CLSCTX_ALL, None)?;
            let now = (vol.GetMasterVolumeLevelScalar()? * 100.0).round() as i64;
            if value.is_none() && delta.is_none() {
                return Ok(now);
            }
            let to = target(now, value, delta);
            vol.SetMasterVolumeLevelScalar(to as f32 / 100.0, std::ptr::null())?;
            if to > 0 {
                vol.SetMute(false, std::ptr::null())?;
            }
            Ok(to)
        };
        run().map_err(|e| format!("Volumen: {e}"))
    }
}

unsafe extern "system" fn collect(m: HMONITOR, _: HDC, _: *mut RECT, out: LPARAM) -> BOOL {
    (*(out.0 as *mut Vec<HMONITOR>)).push(m);
    true.into()
}

/// Cambia el brillo de cada monitor que lo permita. Devuelve el nivel de cada uno (vacío = ninguno responde a DDC/CI).
pub fn brightness(value: Option<i64>, delta: Option<i64>) -> Vec<i64> {
    let mut levels = Vec::new();
    unsafe {
        let mut mons: Vec<HMONITOR> = Vec::new();
        let _ = EnumDisplayMonitors(None, None, Some(collect), LPARAM(&mut mons as *mut _ as isize));
        for m in mons {
            let mut n = 0u32;
            if GetNumberOfPhysicalMonitorsFromHMONITOR(m, &mut n).is_err() || n == 0 {
                continue;
            }
            let mut phys = vec![PHYSICAL_MONITOR::default(); n as usize];
            if GetPhysicalMonitorsFromHMONITOR(m, &mut phys).is_err() {
                continue;
            }
            for p in &phys {
                let h = p.hPhysicalMonitor;
                let (mut min, mut cur, mut max) = (0u32, 0u32, 0u32);
                if GetMonitorBrightness(h, &mut min, &mut cur, &mut max) != 0 && max > min {
                    let span = (max - min) as i64;
                    let now = (cur.saturating_sub(min)) as i64 * 100 / span;
                    let to = target(now, value, delta);
                    if to == now || SetMonitorBrightness(h, min + (to * span / 100) as u32) != 0 {
                        levels.push(to);
                    }
                }
                let _ = DestroyPhysicalMonitor(h);
            }
        }
    }
    levels
}

#[cfg(test)]
mod tests {
    use super::target;
    #[test]
    fn acota_el_nivel() {
        assert_eq!(target(40, Some(130), None), 100);
        assert_eq!(target(5, None, Some(-10)), 0);
        assert_eq!(target(40, None, Some(10)), 50);
    }
}
