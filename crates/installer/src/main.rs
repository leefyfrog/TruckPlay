//! TruckPlay's setup: one file. A window of its own, the dashboard's themes sweeping at its top, and what to know about
//! TruckPlay while it's put in. `--quiet`: without the window.
#![windows_subsystem = "windows"]

use std::cell::RefCell;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tiny_skia::{
    Color, FillRule, FilterQuality, GradientStop, LinearGradient, Paint, PathBuilder, Pixmap, PixmapPaint, Point, Rect, SpreadMode,
    Transform,
};
use truckplay_cluster::text::{Font, Weight};
use truckplay_cluster::{Fit, LOOKS, Layout, Painter, State};
use truckplay_installer::{APP, has_webview, is_running, place, register, unpack};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND, DwmSetWindowAttribute};
use windows::Win32::Graphics::Gdi::{
    BITMAPINFO, BITMAPINFOHEADER, BeginPaint, DIB_RGB_COLORS, EndPaint, InvalidateRect, PAINTSTRUCT, SRCCOPY, StretchDIBits,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::HiDpi::GetDpiForSystem;
use windows::Win32::UI::Input::KeyboardAndMouse::{ReleaseCapture, VK_ESCAPE, VK_RETURN};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{PCWSTR, w};

static FILES: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/payload.bin"));

/// The window, in its own units; the dashboard at its top.
const WIDE: f32 = 960.0;
const HIGH: f32 = 610.0;
const DASH: f32 = 360.0;
/// How long the tips stay at the least: the files themselves take a moment only. Skipped with a button.
const TIPS_FOR: f32 = 16.0;
const TIP_FOR: f32 = 4.0;
const THEME_FOR: f32 = 4.0;

const BLUE: u32 = 0x0a84ff;
const WHITE: u32 = 0xffffff;
const GREY: u32 = 0x9aa0aa;

const TIPS: [(&str, &str); 12] = [
    ("Start TruckPlay before the game", "Then it's ready on your truck's screen as you get in."),
    ("Hold Left Alt to use the screen", "A round pointer shows up on it. Let go to look around the cab again."),
    ("Change your dashboard with Alt+7", "Full map, large gauges, trip computer or night view."),
    ("16 dashboard themes", "They're in Settings, Dashboard, Theme. Tap one and your real dash plays it."),
    ("Music without letting go", "Alt+2 plays and pauses. Alt+1 and Alt+3 turn it down and up."),
    ("Too bright at night?", "Alt+4 makes the screen darker and Alt+5 brighter."),
    ("Just say it", "Ask the voice assistant for the neon theme, or the nearest gas station."),
    ("Watch the edge of your dash", "Orange: something's in your blind spot. Red: you're signaling toward it."),
    ("Settings lock while you drive", "Slow right down or stop to change them. So do games, the clock and tools."),
    ("Your map is made from your game", "The first time takes a while. Leave the game closed until it's done."),
    ("Your sign-ins stay yours", "You sign in on each service's own page. TruckPlay never sees your password."),
    ("Something not right?", "Open Setup in TruckPlay. It checks everything and can fix most of it."),
];

#[derive(Clone, Copy, PartialEq)]
enum Page {
    Welcome,
    /// TruckPlay is running: to be quit first.
    Busy,
    Installing,
    Done,
    Failed,
}

#[derive(Clone, Copy, PartialEq)]
enum Press {
    Next,
    Desktop,
    Close,
}

#[derive(Default)]
struct Work {
    far: f32,
    ended: Option<Result<(), String>>,
}

struct Setup {
    page: Page,
    since: Instant,
    begun: Instant,
    desktop: bool,
    work: Arc<Mutex<Work>>,
    why: String,
    shown: f32,
    webview: bool,
    scale: f32,
    picture: Pixmap,
    dash: Painter,
    dash_picture: Pixmap,
    bold: Font,
    plain: Font,
    over: Option<Press>,
}

/// A colour as Windows has a picture: blue first.
fn paint(rgb: u32, alpha: f32) -> Paint<'static> {
    let mut paint = Paint { anti_alias: true, ..Paint::default() };
    paint.set_color(colour(rgb, alpha));
    paint
}

fn colour(rgb: u32, alpha: f32) -> Color {
    let part = |shift: u32| ((rgb >> shift) & 0xff) as f32 / 255.0;
    Color::from_rgba(part(0), part(8), part(16), alpha.clamp(0.0, 1.0)).unwrap_or(Color::BLACK)
}

const NEXT: (f32, f32, f32, f32) = (WIDE - 240.0, HIGH - 82.0, 200.0, 50.0);
const DESKTOP: (f32, f32, f32, f32) = (40.0, HIGH - 78.0, 260.0, 42.0);
const CLOSE: (f32, f32, f32, f32) = (WIDE - 54.0, 14.0, 40.0, 40.0);

impl Setup {
    fn new(scale: f32) -> Self {
        let size = |units: f32| ((units * scale).round() as u32).max(1);
        Self {
            page: if is_running() { Page::Busy } else { Page::Welcome },
            since: Instant::now(),
            begun: Instant::now(),
            desktop: true,
            work: Arc::default(),
            why: String::new(),
            shown: 0.0,
            webview: has_webview(),
            scale,
            picture: Pixmap::new(size(WIDE), size(HIGH)).expect("a size that isn't 0"),
            dash: Painter::new(),
            dash_picture: Pixmap::new(truckplay_cluster::WIDTH, truckplay_cluster::HEIGHT).expect("a size that isn't 0"),
            bold: Font::new(Weight::Bold),
            plain: Font::new(Weight::Regular),
            over: None,
        }
    }

    fn turn(&mut self, page: Page) {
        (self.page, self.since) = (page, Instant::now());
    }

    fn place(&self) -> Transform {
        Transform::from_scale(self.scale, self.scale)
    }

    fn box_of(&mut self, (x, y, wide, high): (f32, f32, f32, f32), round: f32, paint: &Paint) {
        let (r, k) = (round.min(high / 2.0).min(wide / 2.0), round.min(high / 2.0).min(wide / 2.0) * 0.5523);
        let (right, bottom) = (x + wide, y + high);
        let mut path = PathBuilder::new();
        path.move_to(x + r, y);
        path.line_to(right - r, y);
        path.cubic_to(right - r + k, y, right, y + r - k, right, y + r);
        path.line_to(right, bottom - r);
        path.cubic_to(right, bottom - r + k, right - r + k, bottom, right - r, bottom);
        path.line_to(x + r, bottom);
        path.cubic_to(x + r - k, bottom, x, bottom - r + k, x, bottom - r);
        path.line_to(x, y + r);
        path.cubic_to(x, y + r - k, x + r - k, y, x + r, y);
        path.close();
        if let Some(path) = path.finish() {
            self.picture.fill_path(&path, paint, FillRule::Winding, Transform::from_scale(self.scale, self.scale), None);
        }
    }

    fn words(&mut self, bold: bool, words: &str, size: f32, (x, y): (f32, f32), middle: bool, rgb: u32, alpha: f32) {
        let font = if bold { &self.bold } else { &self.plain };
        let x = if middle { x - font.width(words, size) / 2.0 } else { x };
        if let Some(path) = font.outline(words, size, x, y) {
            self.picture.fill_path(&path, &paint(rgb, alpha), FillRule::Winding, Transform::from_scale(self.scale, self.scale), None);
        }
    }

    /// The dashboard, each theme coming up and driving off in its turn.
    fn dashboard(&mut self) {
        let time = self.begun.elapsed().as_secs_f32();
        let (index, within) = ((time / THEME_FOR) as usize % LOOKS.len(), time % THEME_FOR);
        let look = &LOOKS[index];
        let swept = look.swept(within);
        let off = ((within - 1.5) / 2.2).clamp(0.0, 1.0);
        let off = off * (2.0 - off);
        self.dash.set_look(look);
        let state = State {
            on: true,
            engine: true,
            accent: look.accent,
            speed: 23.0 * off,
            rpm: 1250.0 * off,
            gear: (11.0 * off) as i32,
            fuel: 0.72,
            range: 1180.0,
            ad_blue: 0.85,
            air: 128.0,
            water: 84.0,
            low_beam: true,
            clock: "20:43".into(),
            odometer: 21_340.0,
            sweep: [swept.speed, swept.engine],
            filled: swept.tanks,
            ..State::default()
        };
        self.dash.draw(&state, Fit { shape: WIDE / DASH, ..Fit::default() }, Layout::Gauges, None);
        self.dash_picture.data_mut().copy_from_slice(self.dash.picture());
        let to = Transform::from_scale(
            WIDE * self.scale / truckplay_cluster::WIDTH as f32,
            DASH * self.scale / truckplay_cluster::HEIGHT as f32,
        );
        let how = PixmapPaint { quality: FilterQuality::Bilinear, ..PixmapPaint::default() };
        self.picture.draw_pixmap(0, 0, self.dash_picture.as_ref(), &how, to, None);
        // From one theme into the next, and into the page under it.
        let dark = (1.0 - within / 0.3).max((within - THEME_FOR + 0.3) / 0.3).clamp(0.0, 1.0);
        let (whole, place) = (Rect::from_xywh(0.0, 0.0, WIDE, DASH), self.place());
        if let Some(whole) = whole
            && dark > 0.0
        {
            self.picture.fill_rect(whole, &paint(0x0b0c0f, dark), place, None);
        }
        let stops = vec![GradientStop::new(0.0, colour(0x0b0c0f, 0.0)), GradientStop::new(1.0, colour(0x0b0c0f, 1.0))];
        let fade = LinearGradient::new(Point::from_xy(0.0, DASH - 60.0), Point::from_xy(0.0, DASH), stops, SpreadMode::Pad, Transform::identity());
        if let (Some(shader), Some(foot)) = (fade, Rect::from_xywh(0.0, DASH - 60.0, WIDE, 61.0)) {
            self.picture.fill_rect(foot, &Paint { shader, anti_alias: true, ..Paint::default() }, place, None);
        }
    }

    fn button(&mut self, words: &str, bright: bool) {
        let over = self.over == Some(Press::Next);
        let rgb = match (bright, over) {
            (true, false) => BLUE,
            (true, true) => 0x3b9cff,
            (false, false) => 0x26282e,
            (false, true) => 0x34373f,
        };
        self.box_of(NEXT, 25.0, &paint(rgb, 1.0));
        self.words(true, words, 19.0, (NEXT.0 + NEXT.2 / 2.0, NEXT.1 + 32.0), true, WHITE, 1.0);
    }

    fn files_ready(&self) -> bool {
        self.work.lock().is_ok_and(|work| work.ended.is_some())
    }

    fn draw(&mut self) {
        self.picture.fill(colour(0x0b0c0f, 1.0));
        self.dashboard();
        let since = self.since.elapsed().as_secs_f32();
        let come = (since / 0.35).min(1.0);
        let title = |setup: &mut Self, big: &str, small: &str| {
            setup.words(true, big, 38.0, (40.0, 428.0), false, WHITE, come);
            setup.words(false, small, 19.0, (40.0, 462.0), false, GREY, come);
        };
        match self.page {
            Page::Welcome => {
                title(self, "Welcome to TruckPlay", "A smart screen and a digital dashboard for your truck.");
                self.words(false, "Your settings, sign-ins and maps are kept if you had it before.", 16.0, (40.0, 490.0), false, GREY, 0.8 * come);
                let tick = (DESKTOP.0, DESKTOP.1 + 9.0, 24.0, 24.0);
                self.box_of(tick, 7.0, &paint(if self.desktop { BLUE } else { 0x34373f }, 1.0));
                if self.desktop {
                    let mut path = PathBuilder::new();
                    path.move_to(tick.0 + 6.0, tick.1 + 12.5);
                    path.line_to(tick.0 + 10.5, tick.1 + 17.0);
                    path.line_to(tick.0 + 18.0, tick.1 + 7.5);
                    if let Some(path) = path.finish() {
                        let stroke = tiny_skia::Stroke { width: 2.6, ..tiny_skia::Stroke::default() };
                        let place = self.place();
                        self.picture.stroke_path(&path, &paint(WHITE, 1.0), &stroke, place, None);
                    }
                }
                self.words(false, "Shortcut on the desktop", 17.0, (DESKTOP.0 + 36.0, DESKTOP.1 + 27.0), false, 0xd5d8de, 1.0);
                self.button("Install", true);
            }
            Page::Busy => {
                title(self, "TruckPlay is still open", "Quit it first: right-click its icon by the clock, then choose Quit.");
                self.button("Try again", true);
            }
            Page::Installing => {
                let index = (since / TIP_FOR) as usize % TIPS.len();
                let within = since % TIP_FOR;
                let come = (within / 0.35).min((TIP_FOR - within) / 0.25).clamp(0.0, 1.0);
                let slide = 18.0 * (1.0 - (within / 0.35).min(1.0)).powi(2);
                let (head, words) = TIPS[index];
                self.words(true, "TIP", 14.0, (40.0 + slide, 398.0), false, BLUE, come);
                self.words(true, head, 32.0, (40.0 + slide, 436.0), false, WHITE, come);
                self.words(false, words, 19.0, (40.0 + slide, 468.0), false, 0xc3c7ce, come);
                let bar = (40.0, HIGH - 62.0, WIDE - 320.0, 10.0);
                // As it is: the files are in long before the tips are through.
                let ready = self.files_ready();
                let said = if ready { "TruckPlay is in. A few tips before you drive:" } else { "Installing" };
                self.words(false, said, 16.0, (bar.0, bar.1 - 12.0), false, GREY, 1.0);
                self.box_of(bar, 5.0, &paint(0x26282e, 1.0));
                self.box_of((bar.0, bar.1, (bar.2 * self.shown).max(10.0), bar.3), 5.0, &paint(BLUE, 1.0));
                if ready {
                    self.button("Skip the tips", false);
                }
            }
            Page::Done if !self.webview => {
                title(self, "One more thing", "TruckPlay needs Microsoft's WebView2, which isn't on this PC. Get it, then open TruckPlay.");
                self.button("Get WebView2", true);
            }
            Page::Done => {
                title(self, "TruckPlay is ready", "Leave the game closed for now. TruckPlay sets it up as it opens.");
                self.button("Open TruckPlay", true);
            }
            Page::Failed => {
                title(self, "That didn't work", "Close the game and TruckPlay, then try again. Windows said:");
                let why = self.why.clone();
                self.words(false, &why, 15.0, (40.0, 490.0), false, 0xff8a80, 1.0);
                self.button("Try again", true);
            }
        }
        if self.page != Page::Installing {
            if self.over == Some(Press::Close) {
                self.box_of(CLOSE, 12.0, &paint(0xe0251b, 0.9));
            } else {
                self.box_of(CLOSE, 12.0, &paint(0x0b0c0f, 0.55));
            }
            let (x, y) = (CLOSE.0 + 20.0, CLOSE.1 + 20.0);
            let mut path = PathBuilder::new();
            for way in [-1.0, 1.0] {
                path.move_to(x - 6.0 * way, y - 6.0);
                path.line_to(x + 6.0 * way, y + 6.0);
            }
            if let Some(path) = path.finish() {
                let stroke = tiny_skia::Stroke { width: 2.0, ..tiny_skia::Stroke::default() };
                let place = self.place();
                self.picture.stroke_path(&path, &paint(WHITE, 0.9), &stroke, place, None);
            }
        }
    }

    /// A moment later: how far the work is.
    fn step(&mut self) {
        if self.page != Page::Installing {
            return;
        }
        let (far, ended) = self.work.lock().map_or((0.0, None), |work| (work.far, work.ended.clone()));
        match ended {
            Some(Err(why)) => {
                self.why = why;
                self.turn(Page::Failed);
            }
            ended => {
                let since = self.since.elapsed().as_secs_f32();
                // No further than the files are, and no sooner done than the tips.
                let to = (since / TIPS_FOR).min(1.0).min(if ended.is_some() { 1.0 } else { far * 0.99 });
                self.shown = self.shown.max(to);
                if ended.is_some() && since >= TIPS_FOR {
                    self.turn(Page::Done);
                }
            }
        }
    }

    fn at(&self, x: f32, y: f32) -> Option<Press> {
        let within = |(left, top, wide, high): (f32, f32, f32, f32)| x >= left && x < left + wide && y >= top && y < top + high;
        let installing = self.page == Page::Installing;
        if within(CLOSE) && !installing {
            Some(Press::Close)
        } else if within(NEXT) && (!installing || self.files_ready()) {
            Some(Press::Next)
        } else if within(DESKTOP) && self.page == Page::Welcome {
            Some(Press::Desktop)
        } else {
            None
        }
    }

    fn install(&mut self) {
        if is_running() {
            return self.turn(Page::Busy);
        }
        self.work = Arc::default();
        self.shown = 0.0;
        self.turn(Page::Installing);
        let (work, desktop) = (self.work.clone(), self.desktop);
        std::thread::spawn(move || {
            let ended = put_in(desktop, |far| {
                if let Ok(mut work) = work.lock() {
                    work.far = far;
                }
            });
            if let Ok(mut work) = work.lock() {
                work.ended = Some(ended);
            }
        });
    }

    /// Whether the window's to close.
    fn press(&mut self, press: Press) -> bool {
        match (press, self.page) {
            (Press::Close, page) => return page != Page::Installing,
            (Press::Desktop, _) => self.desktop = !self.desktop,
            (Press::Next, Page::Installing) => self.turn(Page::Done),
            (Press::Next, Page::Done) if !self.webview => {
                // SAFETY: static strings, no owner window.
                unsafe { ShellExecuteW(None, w!("open"), w!("https://developer.microsoft.com/microsoft-edge/webview2/"), None, None, SW_SHOWNORMAL) };
                self.webview = true;
            }
            (Press::Next, Page::Done) => {
                if let Some(place) = place() {
                    let _ = std::process::Command::new(place.join(APP)).current_dir(place).spawn();
                }
                return true;
            }
            (Press::Next, _) => self.install(),
        }
        false
    }
}

fn put_in(desktop: bool, tell: impl FnMut(f32)) -> Result<(), String> {
    let place = place().ok_or("the programs folder wasn't found")?;
    unpack(FILES, &place, tell).map_err(|error| error.to_string())?;
    register(&place, desktop);
    Ok(())
}

thread_local! {
    static SETUP: RefCell<Option<Setup>> = const { RefCell::new(None) };
}

fn with<T>(does: impl FnOnce(&mut Setup) -> T) -> Option<T> {
    SETUP.with(|setup| setup.try_borrow_mut().ok()?.as_mut().map(does))
}

extern "system" fn on_message(window: HWND, message: u32, wide: WPARAM, long: LPARAM) -> LRESULT {
    let place = || (f32::from(long.0 as i16), f32::from((long.0 >> 16) as i16));
    let pressed = |press: Press| {
        if with(|setup| setup.press(press)) == Some(true) {
            // SAFETY: this thread's own window.
            let _ = unsafe { DestroyWindow(window) };
        }
    };
    match message {
        WM_TIMER => {
            with(|setup| {
                setup.step();
                setup.draw();
            });
            // SAFETY: this thread's own window.
            let _ = unsafe { InvalidateRect(Some(window), None, false) };
        }
        WM_PAINT => {
            let mut paint = PAINTSTRUCT::default();
            // SAFETY: painted between its beginning and its end; the picture has the rows its header says.
            unsafe {
                let to = BeginPaint(window, &mut paint);
                with(|setup| {
                    let (across, down) = (setup.picture.width() as i32, setup.picture.height() as i32);
                    let header = BITMAPINFOHEADER {
                        biSize: size_of::<BITMAPINFOHEADER>() as u32,
                        biWidth: across,
                        biHeight: -down,
                        biPlanes: 1,
                        biBitCount: 32,
                        ..Default::default()
                    };
                    let info = BITMAPINFO { bmiHeader: header, ..Default::default() };
                    let bits = setup.picture.data().as_ptr().cast();
                    StretchDIBits(to, 0, 0, across, down, 0, 0, across, down, Some(bits), &info, DIB_RGB_COLORS, SRCCOPY);
                });
                let _ = EndPaint(window, &paint);
            }
        }
        WM_ERASEBKGND => return LRESULT(1),
        WM_MOUSEMOVE => {
            let (x, y) = place();
            let over = with(|setup| {
                setup.over = setup.at(x / setup.scale, y / setup.scale);
                setup.over.is_some()
            });
            // SAFETY: one of Windows' own cursors.
            unsafe { SetCursor(LoadCursorW(None, if over == Some(true) { IDC_HAND } else { IDC_ARROW }).ok()) };
        }
        WM_LBUTTONDOWN => {
            let (x, y) = place();
            match with(|setup| setup.at(x / setup.scale, y / setup.scale)).flatten() {
                Some(press) => pressed(press),
                // Anywhere else: the window moves with it.
                // SAFETY: this thread's own window.
                None => unsafe {
                    let _ = ReleaseCapture();
                    SendMessageW(window, WM_NCLBUTTONDOWN, Some(WPARAM(HTCAPTION as usize)), Some(LPARAM(0)));
                },
            }
        }
        WM_KEYDOWN if wide.0 == VK_RETURN.0 as usize => {
            if with(|setup| setup.page != Page::Installing || setup.files_ready()) == Some(true) {
                pressed(Press::Next);
            }
        }
        WM_KEYDOWN if wide.0 == VK_ESCAPE.0 as usize => pressed(Press::Close),
        WM_CLOSE => pressed(Press::Close),
        // SAFETY: ends this thread's messages.
        WM_DESTROY => unsafe { PostQuitMessage(0) },
        // SAFETY: the message as it came.
        _ => return unsafe { DefWindowProcW(window, message, wide, long) },
    }
    LRESULT(0)
}

fn main() -> windows::core::Result<()> {
    if std::env::args().any(|arg| arg == "--quiet") {
        let done = !is_running() && put_in(false, |_| {}).is_ok();
        std::process::exit(i32::from(!done));
    }
    // SAFETY: one window of this thread's, its class and strings static, its messages handled here until it's gone.
    unsafe {
        let module = GetModuleHandleW(None)?;
        let class = w!("TruckPlaySetup");
        let icon = LoadIconW(Some(module.into()), PCWSTR(1 as _)).unwrap_or_default();
        RegisterClassExW(&WNDCLASSEXW {
            cbSize: size_of::<WNDCLASSEXW>() as u32,
            lpfnWndProc: Some(on_message),
            hInstance: module.into(),
            hIcon: icon,
            hIconSm: icon,
            lpszClassName: class,
            ..Default::default()
        });
        // On the screen the pointer is on, no larger than it has room for.
        let mut work = RECT::default();
        let _ = SystemParametersInfoW(SPI_GETWORKAREA, 0, Some((&raw mut work).cast()), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0));
        let room = POINT { x: work.right - work.left, y: work.bottom - work.top };
        let scale = (GetDpiForSystem() as f32 / 96.0).min(room.x as f32 / WIDE).min(room.y as f32 / HIGH).max(0.5);
        let (across, down) = ((WIDE * scale).round() as i32, (HIGH * scale).round() as i32);
        SETUP.with(|setup| *setup.borrow_mut() = Some(Setup::new(scale)));
        with(Setup::draw);
        let window = CreateWindowExW(
            WS_EX_APPWINDOW,
            class,
            w!("TruckPlay Setup"),
            WS_POPUP | WS_MINIMIZEBOX | WS_SYSMENU,
            work.left + (room.x - across) / 2,
            work.top + (room.y - down) / 2,
            across,
            down,
            None,
            None,
            Some(module.into()),
            None,
        )?;
        let round = DWMWCP_ROUND;
        let _ = DwmSetWindowAttribute(window, DWMWA_WINDOW_CORNER_PREFERENCE, (&raw const round).cast(), size_of_val(&round) as u32);
        let _ = ShowWindow(window, SW_SHOW);
        let _ = SetForegroundWindow(window);
        SetTimer(Some(window), 1, Duration::from_millis(30).as_millis() as u32, None);
        let mut message = MSG::default();
        while GetMessageW(&mut message, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }
    Ok(())
}
