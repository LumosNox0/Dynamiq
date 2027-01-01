//! Cancellable, fixed-point decimal Mandelbrot renderer.
//!
//! Values cross the IPC boundary as strings; no coordinates pass through f64.
//! Arithmetic is rounded toward zero at each operation and is not a certified
//! error bound. Guard digits and resource limits are enforced below.
use num_bigint::BigInt;
use num_traits::{Signed, ToPrimitive, Zero};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, str::FromStr, sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}}};

const MAX_DIGITS: u32 = 16_384;
const GUARD_DIGITS: u32 = 20;
const MAX_PIXELS: usize = 3840 * 2560;
const MAX_CONCURRENT: usize = 2;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DeepRequest {
    request_id: String,
    center_re: String,
    center_im: String,
    scale: String,
    digits: u32,
    max_iter: u32,
    width: usize,
    height: usize,
}

#[derive(Serialize)]
pub(crate) struct DeepField {
    iter: Vec<u32>,
    mu: Vec<f32>,
    sign: Vec<u8>,
}

#[derive(Default)]
pub(crate) struct DeepJobs(Mutex<HashMap<String, Arc<AtomicBool>>>);

/// Parse a bounded decimal or scientific literal into an integer scaled by 10^digits.
fn parse_fixed(input: &str, digits: u32) -> Result<BigInt, String> {
    if input.is_empty() || input.len() > MAX_DIGITS as usize + 32 || !input.is_ascii() {
        return Err("Invalid decimal literal".into());
    }
    let (negative, unsigned) = if let Some(rest) = input.strip_prefix('-') { (true, rest) }
        else if let Some(rest) = input.strip_prefix('+') { (false, rest) }
        else { (false, input) };
    let mut parts = unsigned.split(|c| c == 'e' || c == 'E');
    let mantissa = parts.next().unwrap_or("");
    let exponent = match parts.next() {
        Some(s) if !s.is_empty() && s.len() <= 7 => s.parse::<i32>().map_err(|_| "Invalid exponent")?,
        Some(_) => return Err("Invalid exponent".into()),
        None => 0,
    };
    if parts.next().is_some() || exponent.unsigned_abs() > 10_000 { return Err("Invalid exponent".into()); }
    let mut decimal = false;
    let mut fractional = 0i32;
    let mut numbers = String::with_capacity(mantissa.len());
    for c in mantissa.chars() {
        if c == '.' && !decimal { decimal = true; }
        else if c.is_ascii_digit() { numbers.push(c); if decimal { fractional += 1; } }
        else { return Err("Invalid decimal literal".into()); }
    }
    if numbers.is_empty() { return Err("Invalid decimal literal".into()); }
    let mut result = BigInt::from_str(&numbers).map_err(|_| "Invalid decimal literal")?;
    let power = digits as i32 + exponent - fractional;
    if power >= 0 { result *= BigInt::from(10u8).pow(power as u32); }
    else { result /= BigInt::from(10u8).pow((-power) as u32); }
    Ok(if negative { -result } else { result })
}

fn calculate(request: &DeepRequest, cancel: &AtomicBool) -> Result<DeepField, String> {
    let total = request.width.checked_mul(request.height).ok_or("Invalid dimensions")?;
    if total == 0 || total > MAX_PIXELS || request.width > 3840 || request.height > 2560
        || !(32..=MAX_DIGITS).contains(&request.digits) || !(16..=10_000).contains(&request.max_iter) {
        return Err("Unsupported precision, iterations, or dimensions".into());
    }
    let base = BigInt::from(10u8).pow(request.digits);
    let re = parse_fixed(&request.center_re, request.digits)?;
    let im = parse_fixed(&request.center_im, request.digits)?;
    let scale = parse_fixed(&request.scale, request.digits)?;
    if re.abs() > &base * 100u32 || im.abs() > &base * 100u32 || scale <= BigInt::zero() || scale > &base * 10u32 {
        return Err("Center or scale outside supported range".into());
    }
    if scale < BigInt::from(10u8).pow(GUARD_DIGITS) {
        return Err("Scale requires more precision and guard digits".into());
    }
    let bailout = &base * &base * 16u32;
    let mut field = DeepField { iter: Vec::with_capacity(total), mu: Vec::with_capacity(total), sign: Vec::with_capacity(total) };
    for y in 0..request.height {
        let ci = &im - (&scale * (2 * y as i64 - request.height as i64) / 2i32);
        for x in 0..request.width {
            if cancel.load(Ordering::Relaxed) { return Err("Render cancelled".into()); }
            let cr = &re + (&scale * (2 * x as i64 - request.width as i64) / 2i32);
            let mut zr = BigInt::zero(); let mut zi = BigInt::zero();
            let mut magnitude = BigInt::zero(); let mut n = 0;
            while n < request.max_iter && magnitude <= bailout {
                if n % 32 == 0 && cancel.load(Ordering::Relaxed) { return Err("Render cancelled".into()); }
                let rr = (&zr * &zr) / &base;
                let ii = (&zi * &zi) / &base;
                zi = (&zr * &zi * 2u32) / &base + &ci;
                zr = rr - ii + &cr;
                magnitude = &zr * &zr + &zi * &zi;
                n += 1;
            }
            // Conversion is for display coloring only; never used in iteration.
            let mag = ((&magnitude * 1_000_000u32) / &base / &base).to_f64().unwrap_or(f64::INFINITY) / 1_000_000.0;
            let mu = if n >= request.max_iter { n as f64 }
                else if mag.is_finite() && mag > 1.0 { n as f64 + 1.0 - ((mag.ln() * 0.5 / 4.0_f64.ln()).max(1e-12)).ln() / 2.0_f64.ln() }
                else { n as f64 };
            field.iter.push(n); field.mu.push(mu as f32); field.sign.push(u8::from(!zi.is_negative()));
        }
    }
    Ok(field)
}

#[tauri::command]
pub(crate) async fn render_deep_field(request: DeepRequest, jobs: tauri::State<'_, DeepJobs>) -> Result<DeepField, String> {
    if request.request_id.is_empty() || request.request_id.len() > 128 { return Err("Invalid request ID".into()); }
    let flag = Arc::new(AtomicBool::new(false));
    {
        let mut active = jobs.0.lock().map_err(|_| "Render registry unavailable")?;
        if active.len() >= MAX_CONCURRENT { return Err("Too many deep renders are active".into()); }
        if active.contains_key(&request.request_id) { return Err("Duplicate render ID".into()); }
        active.insert(request.request_id.clone(), Arc::clone(&flag));
    }
    let id = request.request_id.clone();
    let result = tauri::async_runtime::spawn_blocking(move || calculate(&request, &flag)).await;
    jobs.0.lock().map_err(|_| "Render registry unavailable")?.remove(&id);
    result.map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) fn cancel_deep_field(request_id: String, jobs: tauri::State<'_, DeepJobs>) -> Result<bool, String> {
    let active = jobs.0.lock().map_err(|_| "Render registry unavailable")?;
    if let Some(flag) = active.get(&request_id) { flag.store(true, Ordering::Relaxed); Ok(true) } else { Ok(false) }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request() -> DeepRequest { DeepRequest { request_id: "test".into(), center_re: "-2".into(), center_im: "0".into(), scale: "1e-700".into(), digits: 724, max_iter: 2000, width: 2, height: 2 } }
    #[test]
    fn deep_fixture_matches_python_decimal() {
        let field = calculate(&request(), &AtomicBool::new(false)).unwrap();
        assert_eq!(field.iter, vec![1165, 1165, 1165, 2000]);
    }
    #[test]
    fn parsing_and_limits() {
        assert_eq!(parse_fixed("-1.25e+1", 3).unwrap(), BigInt::from(-12500));
        assert!(parse_fixed("1e", 40).is_err());
        assert!(parse_fixed("NaN", 40).is_err());
        let mut r = request(); r.digits = 32;
        assert!(calculate(&r, &AtomicBool::new(false)).is_err());
        assert!(calculate(&request(), &AtomicBool::new(true)).is_err());
    }
}
