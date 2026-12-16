use serde::Serialize;
use windows::Graphics::Imaging::BitmapDecoder;
use windows::Media::Ocr::OcrEngine;
use windows::Storage::Streams::{DataWriter, InMemoryRandomAccessStream};

#[derive(Clone, Serialize)]
pub struct OcrMatch {
    pub text: String,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub cx: i32,
    pub cy: i32,
}

#[derive(Serialize)]
pub struct OcrOutput {
    pub ok: bool,
    pub region: OcrRegion,
    pub lines: Vec<OcrMatch>,
    pub r#match: Option<OcrMatch>,
}

#[derive(Serialize)]
pub struct OcrRegion {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

pub fn recognize_region(
    rx: i32,
    ry: i32,
    rw: i32,
    rh: i32,
    png_bytes: &[u8],
    query: &str,
) -> Result<OcrOutput, String> {
    let engine = OcrEngine::TryCreateFromUserProfileLanguages()
        .map_err(|e| format!("Windows no tiene un idioma de OCR disponible: {e}"))?;

    let stream = InMemoryRandomAccessStream::new().map_err(|e| format!("Stream error: {e}"))?;
    let out_stream = stream.GetOutputStreamAt(0).map_err(|e| format!("OutputStream error: {e}"))?;
    let writer = DataWriter::CreateDataWriter(&out_stream).map_err(|e| format!("DataWriter error: {e}"))?;
    writer.WriteBytes(png_bytes).map_err(|e| format!("WriteBytes error: {e}"))?;
    writer.StoreAsync().map_err(|e| format!("StoreAsync error: {e}"))?.get().map_err(|e| format!("Store get error: {e}"))?;
    writer.DetachStream().map_err(|e| format!("DetachStream error: {e}"))?;
    stream.Seek(0).map_err(|e| format!("Seek error: {e}"))?;

    let decoder = BitmapDecoder::CreateAsync(&stream)
        .map_err(|e| format!("BitmapDecoder error: {e}"))?
        .get()
        .map_err(|e| format!("BitmapDecoder get error: {e}"))?;
    let soft_bmp = decoder
        .GetSoftwareBitmapAsync()
        .map_err(|e| format!("GetSoftwareBitmap error: {e}"))?
        .get()
        .map_err(|e| format!("GetSoftwareBitmap get error: {e}"))?;
    let result = engine
        .RecognizeAsync(&soft_bmp)
        .map_err(|e| format!("RecognizeAsync error: {e}"))?
        .get()
        .map_err(|e| format!("RecognizeAsync get error: {e}"))?;

    let mut lines = Vec::new();
    let mut words = Vec::new();

    if let Ok(ocr_lines) = result.Lines() {
        for line in ocr_lines {
            let line_text = line.Text().map(|s| s.to_string()).unwrap_or_default();
            let mut min_x = f64::MAX;
            let mut min_y = f64::MAX;
            let mut max_x = 0.0_f64;
            let mut max_y = 0.0_f64;

            if let Ok(line_words) = line.Words() {
                for w in line_words {
                    let w_text = w.Text().map(|s| s.to_string()).unwrap_or_default();
                    if let Ok(br) = w.BoundingRect() {
                        let fx = br.X as f64;
                        let fy = br.Y as f64;
                        let fw = br.Width as f64;
                        let fh = br.Height as f64;
                        if fx < min_x { min_x = fx; }
                        if fy < min_y { min_y = fy; }
                        if fx + fw > max_x { max_x = fx + fw; }
                        if fy + fh > max_y { max_y = fy + fh; }

                        let wx = rx + fx.round() as i32;
                        let wy = ry + fy.round() as i32;
                        let ww = fw.round() as i32;
                        let wh = fh.round() as i32;
                        words.push(OcrMatch {
                            text: w_text,
                            x: wx,
                            y: wy,
                            w: ww,
                            h: wh,
                            cx: wx + ww / 2,
                            cy: wy + wh / 2,
                        });
                    }
                }
            }

            if min_x < f64::MAX {
                let lx = rx + min_x.round() as i32;
                let ly = ry + min_y.round() as i32;
                let lw = (max_x - min_x).max(1.0).round() as i32;
                let lh = (max_y - min_y).max(1.0).round() as i32;
                lines.push(OcrMatch {
                    text: line_text,
                    x: lx,
                    y: ly,
                    w: lw,
                    h: lh,
                    cx: lx + lw / 2,
                    cy: ly + lh / 2,
                });
            }
        }
    }

    let q = query.trim().to_lowercase();
    let best_match = if q.is_empty() {
        None
    } else {
        words
            .iter()
            .find(|w| w.text.to_lowercase() == q)
            .or_else(|| lines.iter().find(|l| l.text.to_lowercase() == q))
            .or_else(|| lines.iter().find(|l| l.text.to_lowercase().contains(&q)))
            .or_else(|| words.iter().find(|w| w.text.to_lowercase().contains(&q)))
            .cloned()
    };

    Ok(OcrOutput {
        ok: true,
        region: OcrRegion { x: rx, y: ry, w: rw, h: rh },
        lines,
        r#match: best_match,
    })
}
