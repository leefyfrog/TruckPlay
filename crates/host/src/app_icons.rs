//! The web apps' own icons (web_apps.rs): each service's, as it gives it to whoever puts its site on a home screen (its
//! page's `apple-touch-icon` and icons, and its web app manifest's). Got from the service itself, once, and kept in the
//! `customize` folder (`apps/<app>.png`), shaped as the cab's other icons are. Until it's there, TruckPlay's own stands in.
//!
//! Looked for on the service's start page as TruckPlay starts, and, where that page isn't given to a program, among what
//! the app's own page says as it's opened.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use image::{Rgba, RgbaImage, imageops};

use crate::radio;

/// Their folder in the `customize` folder.
pub const FOLDER: &str = "apps";
/// The most read of a page or a manifest, and of an icon.
const PAGE_MOST: u64 = 3 << 20;
const ICON_MOST: u64 = 3 << 20;
/// An icon this large needs no better one; one smaller than the least isn't worth showing.
const GOOD: u32 = 144;
const LEAST: u32 = 48;
/// The most icons tried for an app.
const TRIES: usize = 8;
/// The icon made: its side, and how far in from it the card is (as the cab's own icons', 48 of 1024).
const SIDE: u32 = 512;
const INSET: f32 = 24.0;

/// What the app's own page says of its icons (`ask`: run in it), one address a line, a manifest's after `manifest `.
pub const ASK: &str = r#"[...document.querySelectorAll('link[rel]')].filter(l=>/icon|manifest/i.test(l.rel)&&!/mask/i.test(l.rel)&&l.href).map(l=>/manifest/i.test(l.rel)?'manifest 0 '+l.href:(/apple/i.test(l.rel)?'touch ':'icon ')+(parseInt(l.sizes&&l.sizes.value)||0)+' '+l.href).join('\n')"#;

/// An icon to try, or a manifest naming more.
#[derive(Clone, Debug, PartialEq)]
struct Link {
    manifest: bool,
    /// How large it says it is (a touch icon that doesn't say: 180, as those are).
    size: u32,
    url: String,
}

/// Gets the apps' icons, each on a thread of its own when there's one to get.
pub struct Icons {
    folder: PathBuf,
    /// Bumped as one's there: the `customize` folder is listed again.
    changed: Arc<AtomicU64>,
    /// The apps being looked for now.
    busy: Arc<Mutex<Vec<&'static str>>>,
}

impl Icons {
    pub fn new(customize: &Path, changed: Arc<AtomicU64>) -> Self {
        Self { folder: customize.join(FOLDER), changed, busy: Arc::default() }
    }

    /// Whether `app`'s own icon is there.
    pub fn has(&self, app: &str) -> bool {
        self.folder.join(format!("{app}.png")).is_file()
    }

    /// Looks for the icons not there yet on their services' start pages (`apps`: each app and its page).
    pub fn find(&self, apps: impl Iterator<Item = (&'static str, &'static str)>) {
        for (app, page) in apps {
            if !self.has(app) {
                self.get(app, move || {
                    let (html, from) = text(page)?;
                    Ok(links_of(&html, &from))
                });
            }
        }
    }

    /// Looks for `app`'s icon among what its own page said ([`ASK`]'s answer, as JSON).
    pub fn said(&self, app: &'static str, answer: &str) {
        let said = serde_json::from_str::<String>(answer).unwrap_or_default();
        let links = links_said(&said);
        if !links.is_empty() && !self.has(app) {
            self.get(app, move || Ok(links));
        }
    }

    fn get(&self, app: &'static str, links: impl FnOnce() -> Result<Vec<Link>, String> + Send + 'static) {
        {
            let mut busy = self.busy.lock().unwrap_or_else(|e| e.into_inner());
            if busy.contains(&app) {
                return;
            }
            busy.push(app);
        }
        let (folder, changed, busy) = (self.folder.clone(), self.changed.clone(), self.busy.clone());
        std::thread::spawn(move || {
            let got = links().and_then(best_of).and_then(|icon| {
                std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
                // Whole or not at all: written beside it first.
                let (part, file) = (folder.join(format!("{app}.part")), folder.join(format!("{app}.png")));
                shaped(&icon).save_with_format(&part, image::ImageFormat::Png).map_err(|e| e.to_string())?;
                std::fs::rename(&part, &file).map_err(|e| e.to_string())
            });
            match got {
                Ok(()) => {
                    log!("[apps] {app}'s own icon is there");
                    changed.fetch_add(1, Ordering::AcqRel);
                }
                Err(e) => log!("[apps] {app}'s own icon not there yet: {e}"),
            }
            busy.lock().unwrap_or_else(|e| e.into_inner()).retain(|each| *each != app);
        });
    }
}

/// The icons there, by app, and when each was written (seconds since 1970).
pub fn list(customize: &Path) -> BTreeMap<String, u64> {
    let Ok(files) = std::fs::read_dir(customize.join(FOLDER)) else { return BTreeMap::new() };
    files
        .flatten()
        .filter_map(|file| {
            let name = file.file_name().into_string().ok()?.strip_suffix(".png")?.to_owned();
            let written = file.metadata().ok()?.modified().ok()?;
            Some((name, written.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs()))
        })
        .collect()
}

fn text(url: &str) -> Result<(String, String), String> {
    let (bytes, from) = radio::fetch(url, PAGE_MOST)?;
    Ok((String::from_utf8_lossy(&bytes).into_owned(), from))
}

/// The best of `links`: the largest first, until one's good.
fn best_of(mut links: Vec<Link>) -> Result<RgbaImage, String> {
    // What a manifest names (one's enough).
    if let Some(at) = links.iter().position(|link| link.manifest) {
        let manifest = links.remove(at);
        if let Ok((json, from)) = text(&manifest.url) {
            links.extend(links_in(&json, &from));
        }
    }
    links.retain(|link| !link.manifest && (link.url.starts_with("https://") || cfg!(test)));
    links.sort_by_key(|link| std::cmp::Reverse(link.size.min(1024)));
    links.dedup_by(|a, b| a.url == b.url);
    let mut best: Option<RgbaImage> = None;
    let mut why = "its page names none".to_owned();
    for link in links.iter().take(TRIES) {
        let read = radio::fetch(&link.url, ICON_MOST)
            .and_then(|(bytes, _)| image::load_from_memory(&bytes).map_err(|e| e.to_string()));
        match read {
            Ok(icon) => {
                let icon = icon.into_rgba8();
                let side = |icon: &RgbaImage| icon.width().min(icon.height());
                if side(&icon) >= LEAST && best.as_ref().is_none_or(|best| side(best) < side(&icon)) {
                    best = Some(icon);
                }
                if best.as_ref().is_some_and(|best| side(best) >= GOOD) {
                    break;
                }
            }
            Err(e) => why = e,
        }
    }
    best.ok_or(why)
}

/// The icons (and the manifest) a page's `<link>`s name, `from` being where it is.
fn links_of(html: &str, from: &str) -> Vec<Link> {
    let mut links = Vec::new();
    let mut rest = html;
    while let Some(at) = rest.find("<link") {
        rest = &rest[at + 5..];
        let Some(end) = rest.find('>') else { break };
        let tag = &rest[..end];
        let Some(rel) = attribute(tag, "rel").map(|rel| rel.to_ascii_lowercase()) else { continue };
        let manifest = rel == "manifest";
        if (!manifest && !rel.contains("icon")) || rel.contains("mask") {
            continue;
        }
        let Some(url) = attribute(tag, "href").and_then(|href| radio::joined(from, &href.replace("&amp;", "&"))) else {
            continue;
        };
        let size = size_of(attribute(tag, "sizes").unwrap_or_default());
        links.push(Link { manifest, size: if size == 0 && rel.contains("apple") { 180 } else { size }, url });
    }
    links
}

/// The icons a web app manifest names.
fn links_in(json: &str, from: &str) -> Vec<Link> {
    let Ok(manifest) = serde_json::from_str::<serde_json::Value>(json) else { return Vec::new() };
    let icons = manifest["icons"].as_array().cloned().unwrap_or_default();
    icons
        .iter()
        // One made to be cut to any shape has room round it that would show; one of a single colour is no icon.
        .filter(|icon| icon["purpose"].as_str().is_none_or(|purpose| purpose.contains("any")))
        .filter_map(|icon| {
            let url = radio::joined(from, icon["src"].as_str()?)?;
            Some(Link { manifest: false, size: size_of(icon["sizes"].as_str().unwrap_or_default()), url })
        })
        .collect()
}

/// The icons a page's own answer names ([`ASK`]).
fn links_said(said: &str) -> Vec<Link> {
    said.lines()
        .filter_map(|line| {
            let mut words = line.splitn(3, ' ');
            let (kind, size, url) = (words.next()?, words.next()?.parse().ok()?, words.next()?.to_owned());
            let size = if size == 0 && kind == "touch" { 180 } else { size };
            Some(Link { manifest: kind == "manifest", size, url })
        })
        .collect()
}

/// `180x180`'s (the largest of several).
fn size_of(sizes: &str) -> u32 {
    sizes.split_whitespace().filter_map(|size| size.split(['x', 'X']).next()?.parse().ok()).max().unwrap_or(0)
}

/// A tag's attribute, in either quotes or none.
fn attribute<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let mut from = 0;
    while let Some(at) = tag[from..].find(name) {
        let start = from + at;
        from = start + name.len();
        let before = tag[..start].chars().next_back();
        let Some(value) = tag[from..].trim_start().strip_prefix('=') else { continue };
        if before.is_some_and(|c| !c.is_whitespace() && c != '"' && c != '\'') {
            continue;
        }
        let value = value.trim_start();
        return match value.chars().next()? {
            quote @ ('"' | '\'') => value[1..].split(quote).next(),
            _ => value.split(|c: char| c.is_whitespace()).next(),
        };
    }
    None
}

/// The service's icon as an icon of the cab's: on a card with the same round corners. One that fills its square is the card;
/// a mark alone stands on a plain one, white or (a light mark) near black.
fn shaped(icon: &RgbaImage) -> RgbaImage {
    let (width, height) = icon.dimensions();
    let clear = icon.pixels().filter(|pixel| pixel.0[3] < 128).count() as f32 / (width * height).max(1) as f32;
    let at = |x: f32, y: f32| icon.get_pixel((x * (width - 1) as f32) as u32, (y * (height - 1) as f32) as u32).0;
    let edges = [at(0.5, 0.03), at(0.5, 0.97), at(0.03, 0.5), at(0.97, 0.5)];
    // A card of its own: its sides reach its edges, whatever its corners (a round one's too).
    let fills = clear < 0.3 && edges.iter().all(|pixel| pixel[3] > 200);
    let ground: [u8; 3] = if fills {
        [edges[0][0], edges[0][1], edges[0][2]]
    } else {
        let (mut light, mut all) = (0.0, 0.0);
        for Rgba([r, g, b, a]) in icon.pixels() {
            let share = f32::from(*a) / 255.0;
            light += share * (0.2126 * f32::from(*r) + 0.7152 * f32::from(*g) + 0.0722 * f32::from(*b)) / 255.0;
            all += share;
        }
        if all > 0.0 && light / all > 0.55 { [18, 18, 20] } else { [255, 255, 255] }
    };
    let card = SIDE as f32 - 2.0 * INSET;
    let across = if fills { card } else { card * 0.66 };
    let scale = across / width.max(height) as f32;
    let (w, h) = (((width as f32 * scale).round() as u32).max(1), ((height as f32 * scale).round() as u32).max(1));
    let mark = imageops::resize(icon, w, h, imageops::FilterType::Lanczos3);
    let mut out = RgbaImage::from_pixel(SIDE, SIDE, Rgba([ground[0], ground[1], ground[2], 255]));
    imageops::overlay(&mut out, &mark, i64::from((SIDE - w) / 2), i64::from((SIDE - h) / 2));
    // Cut to the card: a square whose corners round off as the cab's own icons' do, smoothed over a pixel.
    let half = card / 2.0;
    for (x, y, pixel) in out.enumerate_pixels_mut() {
        let across = |at: u32| ((at as f32 + 0.5 - SIDE as f32 / 2.0) / half).abs();
        let far = (across(x).powi(5) + across(y).powi(5)).powf(0.2);
        pixel.0[3] = (((1.0 - far) * half + 0.5).clamp(0.0, 1.0) * 255.0).round() as u8;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pages_links_name_its_icons() {
        let html = r##"<html><head><link rel="stylesheet" href="/a.css"><link data-rel="x" rel="icon" type="image/png" sizes="32x32" href="//cdn.example/32.png?a=1&amp;b=2">
            <link rel='apple-touch-icon' href='/touch.png'/><link rel=manifest href=/data/manifest/><link rel="mask-icon" href="/m.svg" color="#fff"><link rel="icon"></head>"##;
        let link = |manifest, size, url: &str| Link { manifest, size, url: url.into() };
        assert_eq!(
            links_of(html, "https://www.example.com/start?x=1"),
            [
                link(false, 32, "https://cdn.example/32.png?a=1&b=2"),
                link(false, 180, "https://www.example.com/touch.png"),
                link(true, 0, "https://www.example.com/data/manifest/"),
            ]
        );
    }

    #[test]
    fn a_manifest_names_more() {
        let json = r#"{"icons":[{"src":"a.png","sizes":"192x192"},{"src":"/m.png","sizes":"512x512","purpose":"maskable"},{"src":"/b.png","sizes":"96x96 512x512","purpose":"any maskable"}]}"#;
        let found = links_in(json, "https://example.com/app/manifest.json");
        assert_eq!(found.iter().map(|l| (l.size, l.url.as_str())).collect::<Vec<_>>(), [
            (192, "https://example.com/app/a.png"),
            (512, "https://example.com/b.png"),
        ]);
        assert!(links_in("not json", "https://example.com/").is_empty());
    }

    #[test]
    fn an_open_page_says_its_own() {
        let found = links_said("touch 0 https://a.example/t.png\nicon 192 https://a.example/i.png\nmanifest 0 https://a.example/m\nnonsense");
        assert_eq!(found.iter().map(|l| (l.manifest, l.size)).collect::<Vec<_>>(), [(false, 180), (false, 192), (true, 0)]);
    }

    #[test]
    fn an_icon_becomes_a_card_with_round_corners() {
        // One filling its square: its own colour to the card's edge, the corners gone.
        let full = shaped(&RgbaImage::from_pixel(180, 180, Rgba([90, 20, 200, 255])));
        assert_eq!(full.dimensions(), (SIDE, SIDE));
        assert_eq!(full.get_pixel(256, 256).0, [90, 20, 200, 255]);
        assert_eq!(full.get_pixel(256, 30).0, [90, 20, 200, 255]);
        assert_eq!((full.get_pixel(30, 30).0[3], full.get_pixel(256, 10).0[3]), (0, 0));
        // A mark alone: on white, or a light one on near black.
        let mark = |colour: [u8; 3]| {
            RgbaImage::from_fn(200, 200, |x, y| {
                let inside = (60..140).contains(&x) && (60..140).contains(&y);
                Rgba([colour[0], colour[1], colour[2], if inside { 255 } else { 0 }])
            })
        };
        assert_eq!(shaped(&mark([10, 60, 200])).get_pixel(256, 60).0, [255, 255, 255, 255]);
        assert_eq!(shaped(&mark([83, 252, 24])).get_pixel(256, 60).0, [18, 18, 20, 255]);
        assert_eq!(shaped(&mark([10, 60, 200])).get_pixel(256, 256).0, [10, 60, 200, 255]);
        // A round one with a card of its own.
        let round = RgbaImage::from_fn(192, 192, |x, y| {
            let off = (x as f32 - 95.5).hypot(y as f32 - 95.5);
            Rgba([24, 119, 242, if off <= 96.0 { 255 } else { 0 }])
        });
        assert_eq!(shaped(&round).get_pixel(80, 80).0, [24, 119, 242, 255]);
    }

    #[test]
    fn gets_an_icon_from_its_site() {
        use std::io::{Read, Write};
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let at = format!("http://{}", server.local_addr().unwrap());
        let mut png = std::io::Cursor::new(Vec::new());
        RgbaImage::from_pixel(192, 192, Rgba([20, 140, 60, 255])).write_to(&mut png, image::ImageFormat::Png).unwrap();
        std::thread::spawn(move || {
            for call in server.incoming().flatten() {
                let mut call = call;
                let mut asked = [0; 2048];
                let read = call.read(&mut asked).unwrap_or(0);
                let asked = String::from_utf8_lossy(&asked[..read]).into_owned();
                let (status, body): (&str, Vec<u8>) = match asked.split(' ').nth(1).unwrap_or_default() {
                    "/" => ("200 OK", br#"<link rel="manifest" href="/m.json"><link rel="icon" sizes="512x512" href="/gone.png">"#.to_vec()),
                    "/m.json" => ("200 OK", br#"{"icons":[{"src":"/i.png","sizes":"192x192"}]}"#.to_vec()),
                    "/i.png" => ("200 OK", png.get_ref().clone()),
                    _ => ("404 Not Found", Vec::new()),
                };
                let head = format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = call.write_all(head.as_bytes()).and_then(|()| call.write_all(&body));
            }
        });
        let dir = std::env::temp_dir().join(format!("truckplay-app-icon-got-{}", std::process::id()));
        let changed = Arc::new(AtomicU64::new(0));
        let icons = Icons::new(&dir, changed.clone());
        let page: &'static str = Box::leak(format!("{at}/").into_boxed_str());
        icons.find([("kick", page)].into_iter());
        for _ in 0..200 {
            if changed.load(Ordering::Acquire) > 0 {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        let got = image::open(dir.join(FOLDER).join("kick.png")).unwrap().into_rgba8();
        assert_eq!((got.dimensions(), got.get_pixel(256, 256).0), ((SIDE, SIDE), [20, 140, 60, 255]));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn lists_the_icons_there() {
        let dir = std::env::temp_dir().join(format!("truckplay-app-icons-{}", std::process::id()));
        std::fs::create_dir_all(dir.join(FOLDER)).unwrap();
        shaped(&RgbaImage::from_pixel(64, 64, Rgba([1, 2, 3, 255]))).save(dir.join(FOLDER).join("kick.png")).unwrap();
        std::fs::write(dir.join(FOLDER).join("vimeo.part"), b"").unwrap();
        assert_eq!(list(&dir).keys().collect::<Vec<_>>(), ["kick"]);
        let icons = Icons::new(&dir, Arc::default());
        assert!(icons.has("kick") && !icons.has("vimeo"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
