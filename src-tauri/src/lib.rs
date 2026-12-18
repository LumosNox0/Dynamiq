use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub os: String,
    pub arch: String,
    pub precision: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct ComplexPoint {
    pub re: f64,
    pub im: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrbitRequest {
    pub preset: String,
    pub z0_re: f64,
    pub z0_im: f64,
    pub c_re: f64,
    pub c_im: f64,
    pub max_iter: u32,
    pub bailout_radius: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrbitResponse {
    pub points: Vec<ComplexPoint>,
    pub escaped: bool,
    pub escape_iter: Option<u32>,
}

fn step_preset(preset: &str, z: ComplexPoint, c: ComplexPoint, prev: ComplexPoint) -> Result<ComplexPoint, String> {
    match preset {
        "mandelbrot" | "julia" => Ok(ComplexPoint {
            re: z.re * z.re - z.im * z.im + c.re,
            im: 2.0 * z.re * z.im + c.im,
        }),
        "burning_ship" => {
            let ax = z.re.abs();
            let ay = z.im.abs();
            Ok(ComplexPoint {
                re: ax * ax - ay * ay + c.re,
                im: 2.0 * ax * ay + c.im,
            })
        }
        "tricorn" => Ok(ComplexPoint {
            re: z.re * z.re - z.im * z.im + c.re,
            im: -2.0 * z.re * z.im + c.im,
        }),
        "multibrot3" => {
            let r2 = z.re * z.re;
            let i2 = z.im * z.im;
            Ok(ComplexPoint {
                re: z.re * (r2 - 3.0 * i2) + c.re,
                im: z.im * (3.0 * r2 - i2) + c.im,
            })
        }
        "celtic" => Ok(ComplexPoint { re: (z.re*z.re-z.im*z.im).abs()+c.re, im: 2.0*z.re*z.im+c.im }),
        "phoenix" => Ok(ComplexPoint { re:z.re*z.re-z.im*z.im+c.re+0.5*prev.re, im:2.0*z.re*z.im+c.im+0.5*prev.im }),
        "magnet" => { let ur=z.re*z.re-z.im*z.im+c.re; let ui=2.0*z.re*z.im+c.im; let vr=ur*ur-ui*ui+c.re; let vi=2.0*ur*ui+c.im; let wr=2.0*z.re+c.re; let wi=2.0*z.im+c.im; let d=wr*wr+wi*wi; Ok(ComplexPoint { re:(vr*wr+vi*wi)/d, im:(vi*wr-vr*wi)/d }) }
        "newton" => { let ar=z.re*z.re-z.im*z.im; let ai=2.0*z.re*z.im; let nr=2.0*(ar*z.re-ai*z.im)+c.re; let ni=2.0*(ar*z.im+ai*z.re)+c.im; let dr=3.0*ar; let di=3.0*ai; let d=dr*dr+di*di; Ok(ComplexPoint { re:(nr*dr+ni*di)/d, im:(ni*dr-nr*di)/d }) }
        other => Err(format!("Unsupported preset for native orbit computation: {other}")),
    }
}

#[tauri::command]
fn get_app_info() -> AppInfo {
    AppInfo {
        name: "Dynamiq".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        precision: "f64".to_string(),
    }
}

#[tauri::command]
fn compute_orbit(request: OrbitRequest) -> Result<OrbitResponse, String> {
    let max_iter = request.max_iter.clamp(1, 10_000);
    let bailout = if request.bailout_radius.is_finite() && request.bailout_radius > 0.0 {
        request.bailout_radius
    } else {
        2.0
    };
    let bailout_sq = bailout * bailout;

    let mut z = ComplexPoint {
        re: request.z0_re,
        im: request.z0_im,
    };
    let mut prev = z;
    let c = ComplexPoint {
        re: request.c_re,
        im: request.c_im,
    };

    let mut points = Vec::with_capacity((max_iter as usize).min(512) + 1);
    points.push(z);

    let mut escaped = false;
    let mut escape_iter = None;

    for iter in 0..max_iter {
        let next = step_preset(&request.preset, z, c, prev)?;
        points.push(next);
        prev = z;
        z = next;

        if !z.re.is_finite() || !z.im.is_finite() || z.re * z.re + z.im * z.im > bailout_sq {
            escaped = true;
            escape_iter = Some(iter + 1);
            break;
        }
    }

    Ok(OrbitResponse {
        points,
        escaped,
        escape_iter,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![get_app_info, compute_orbit])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mandelbrot_origin_remains_bounded() {
        let res = compute_orbit(OrbitRequest {
            preset: "mandelbrot".to_string(),
            z0_re: 0.0,
            z0_im: 0.0,
            c_re: 0.0,
            c_im: 0.0,
            max_iter: 50,
            bailout_radius: 2.0,
        })
        .expect("orbit should succeed");

        assert!(!res.escaped);
        assert_eq!(res.escape_iter, None);
        assert_eq!(res.points.len(), 51);
    }

    #[test]
    fn mandelbrot_far_point_escapes() {
        let res = compute_orbit(OrbitRequest {
            preset: "mandelbrot".to_string(),
            z0_re: 0.0,
            z0_im: 0.0,
            c_re: 2.0,
            c_im: 0.0,
            max_iter: 50,
            bailout_radius: 2.0,
        })
        .expect("orbit should succeed");

        assert!(res.escaped);
        assert_eq!(res.escape_iter, Some(2));
        assert_eq!(res.points.len(), 3);
    }

    #[test]
    fn mandelbrot_period_two_cycle() {
        let res = compute_orbit(OrbitRequest {
            preset: "mandelbrot".to_string(),
            z0_re: 0.0,
            z0_im: 0.0,
            c_re: -1.0,
            c_im: 0.0,
            max_iter: 4,
            bailout_radius: 2.0,
        })
        .expect("orbit should succeed");

        assert!(!res.escaped);
        assert_eq!(res.points[1], ComplexPoint { re: -1.0, im: 0.0 });
        assert_eq!(res.points[2], ComplexPoint { re: 0.0, im: 0.0 });
        assert_eq!(res.points[3], ComplexPoint { re: -1.0, im: 0.0 });
    }

    #[test]
    fn multibrot3_step_matches_cube_plus_c() {
        let res = compute_orbit(OrbitRequest {
            preset: "multibrot3".to_string(),
            z0_re: 0.0,
            z0_im: 0.0,
            c_re: 0.0,
            c_im: 1.0,
            max_iter: 3,
            bailout_radius: 4.0,
        })
        .expect("orbit should succeed");

        assert!(!res.escaped);
        assert_eq!(res.points[1], ComplexPoint { re: 0.0, im: 1.0 });
        assert_eq!(res.points[2], ComplexPoint { re: 0.0, im: 0.0 });
    }
}
