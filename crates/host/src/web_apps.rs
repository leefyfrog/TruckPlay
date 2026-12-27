//! Twitch, Kick, Vimeo, Instagram and Facebook: apps of their own on the cab's screen, each the service's own pages in a
//! page of its own, filling the app: no address, no tabs. They run in a browser of theirs, apart from Safari's
//! (safari.rs is the engine of both) and on a profile of its own (`webview2-apps`), so what's signed in here is signed in
//! in these apps alone.
//!
//! Signing in is the service's own page in a window on the PC's desktop (signin.rs), as Spotify's and YouTube's is: nothing
//! of the account passes through TruckPlay. It only looks whether the service left its sign-in's cookie, by its name.
//!
//! Every page is a browser's process and its memory: the two used last stay, and with none shown or heard for a while the
//! whole browser goes.

use std::cell::Cell;
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::rc::Rc;
use std::time::{Duration, Instant};

use crate::app_icons::{self, Icons};
use crate::safari::{self, Safari};
use crate::signin::{Progress, SignInWindow, Site};
use crate::webview::{self, Stage};

/// Where the pages' pictures are served to the cabin page (what stands in as an app opens and closes).
pub const PICTURES_HOST: &str = "westplay.app-pages";

/// The most pages kept live.
const MOST_LIVE: usize = 2;
/// How long the browser stays with nothing of it shown or heard.
const IDLE: Duration = Duration::from_secs(180);

/// A web app: its id (the cab's, and the companion's), and its service's sign-in. Its page is numbered by its place here,
/// from 1.
pub struct App {
    pub id: &'static str,
    pub site: Site,
}

const fn app(id: &'static str, home: &'static str, sign_in: &'static str, title: &'static str, cookies: &'static [&'static str]) -> App {
    App { id, site: Site { sign_in, title, home, not_yet: None, page_says: None, cookies } }
}

pub const COUNT: usize = 5;

pub static APPS: [App; COUNT] = [
    app(
        "twitch",
        "https://www.twitch.tv/",
        "https://www.twitch.tv/login",
        "Sign in to Twitch - TruckPlay",
        &["auth-token"],
    ),
    // Its sign-in is a dialog of its own page.
    app("kick", "https://kick.com/", "https://kick.com/", "Sign in to Kick - TruckPlay", &["session_token"]),
    app(
        "vimeo",
        "https://vimeo.com/",
        "https://vimeo.com/log_in",
        "Sign in to Vimeo - TruckPlay",
        &["vimeo", "is_logged_in"],
    ),
    app(
        "instagram",
        "https://www.instagram.com/",
        "https://www.instagram.com/accounts/login/",
        "Sign in to Instagram - TruckPlay",
        &["sessionid"],
    ),
    app(
        "facebook",
        "https://www.facebook.com/",
        "https://www.facebook.com/login/",
        "Sign in to Facebook - TruckPlay",
        &["c_user"],
    ),
];

/// The place of the app `id` among [`APPS`].
pub fn place(id: &str) -> Option<usize> {
    APPS.iter().position(|app| app.id == id)
}

/// What the cab asks (`webApp` in ui/src/shared/host.ts).
#[derive(Debug, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Command {
    /// Something of an app's page, as Safari's of a tab's.
    Page { command: safari::Command },
    /// The app's sign-in, in a window on the desktop (or that window to the front).
    SignIn { app: String },
    /// Signs the app out here.
    SignOut { app: String },
}

/// Which apps are signed in (`None`: not known yet), for the cab and the companion, and the one signing in.
#[derive(Clone, Debug, Default, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Accounts {
    pub signed_in: BTreeMap<&'static str, bool>,
    pub signing_in: Option<&'static str>,
}

impl Accounts {
    pub fn message(&self) -> String {
        serde_json::json!({ "type": "webAppAccounts", "signedIn": self.signed_in, "signingIn": self.signing_in })
            .to_string()
    }
}

/// What came of the apps since the last call.
#[derive(Default)]
pub struct News {
    /// For the cab, in order.
    pub messages: Vec<String>,
    /// The accounts changed.
    pub accounts: bool,
}

pub struct WebApps {
    size: (u32, u32),
    user_data: PathBuf,
    pictures: PathBuf,
    browser: Option<Safari>,
    window: Option<(usize, SignInWindow)>,
    /// What each app's cookies said last; and as last told.
    known: Rc<[Cell<Option<bool>>; COUNT]>,
    told: Accounts,
    /// What each page last said (sent again when the cab's page reloads), and whether any plays.
    pages: BTreeMap<u32, String>,
    playing: bool,
    idle_since: Option<Instant>,
    icons: Rc<Icons>,
}

impl WebApps {
    pub fn new(size: (u32, u32), user_data: PathBuf, pictures: PathBuf, icons: Icons) -> Self {
        icons.find(APPS.iter().map(|app| (app.id, app.site.home)));
        Self {
            size,
            user_data,
            pictures,
            browser: None,
            window: None,
            known: Rc::default(),
            told: Accounts::default(),
            pages: BTreeMap::new(),
            playing: false,
            idle_since: None,
            icons: Rc::new(icons),
        }
    }

    pub fn accounts(&self) -> &Accounts {
        &self.told
    }

    /// The browser, for the mouse and the cab's sound (`None`: not running).
    pub fn browser(&self) -> Option<&Safari> {
        self.browser.as_ref()
    }

    pub fn browser_mut(&mut self) -> Option<&mut Safari> {
        self.browser.as_mut()
    }

    fn start(&mut self) -> Result<&mut Safari, webview::Error> {
        if self.browser.is_none() {
            let (width, height) = self.size;
            let started = Safari::start(width, height, &self.user_data, &self.pictures, Vec::new())?;
            log!("[apps] opened");
            self.browser = Some(started.for_apps(MOST_LIVE));
            self.idle_since = None;
        }
        self.browser.as_mut().ok_or_else(|| "the apps' browser didn't start".into())
    }

    pub fn command(&mut self, stage: &Stage, command: &Command) -> Result<(), webview::Error> {
        match command {
            Command::Page { command } => {
                // Nothing to hide, pause or fade with none running.
                let idle = matches!(
                    command,
                    safari::Command::Hide { .. }
                        | safari::Command::Pause
                        | safari::Command::Resume
                        | safari::Command::Level { .. }
                        | safari::Command::Appearance { .. }
                        | safari::Command::Close { .. }
                );
                if self.browser.is_none() && idle {
                    return Ok(());
                }
                // The websites' data is each app's sign-out's to clear, not a page's.
                if matches!(command, safari::Command::ForgetWebsites { .. }) {
                    return Ok(());
                }
                self.start()?.command(stage, command)
            }
            Command::SignIn { app } => match place(app) {
                Some(at) => self.sign_in(at),
                None => Ok(()),
            },
            Command::SignOut { app } => match place(app) {
                Some(at) => self.sign_out(stage, at),
                None => Ok(()),
            },
        }
    }

    pub fn sign_in(&mut self, at: usize) -> Result<(), webview::Error> {
        if let Some((open, window)) = &self.window
            && *open == at
        {
            window.bring_forward();
            return Ok(());
        }
        // One at a time: another's goes.
        self.window = None;
        let environment = self.start()?.environment().clone();
        self.window = Some((at, SignInWindow::open(&environment, &APPS[at].site)?));
        Ok(())
    }

    pub fn sign_out(&mut self, stage: &Stage, at: usize) -> Result<(), webview::Error> {
        let known = self.known.clone();
        let (view, done) = self.start()?.any_view(stage)?;
        webview::forget_cookies(&view, APPS[at].site.home, move || {
            known[at].set(Some(false));
            done.set(true);
        })?;
        self.again(stage, at)
    }

    /// The app's page from its start, if it's live: signed in, or out.
    fn again(&mut self, stage: &Stage, at: usize) -> Result<(), webview::Error> {
        let tab = page_of(at);
        match &mut self.browser {
            Some(browser) if browser.view(tab).is_some() => {
                browser.command(stage, &safari::Command::Open { tab, url: APPS[at].site.home.to_owned() })
            }
            _ => Ok(()),
        }
    }

    /// What the pages and the sign-in window did since the last call. `closing`: the game closed, and the pages with it.
    pub fn take_news(&mut self, stage: &Stage, closing: bool) -> News {
        let mut news = News::default();
        let ended = self.window.as_ref().map(|(at, window)| (*at, window.progress()));
        if let Some((at, progress)) = ended.filter(|(_, progress)| *progress != Progress::Signing) {
            if progress == Progress::SignedIn {
                self.known[at].set(Some(true));
            }
            self.window = None;
            // Closed by the player, it may be signed in all the same (a cookie of another name): its page says.
            if let Err(e) = self.again(stage, at) {
                log!("[apps] {} couldn't be loaded again: {e}", APPS[at].id);
            }
        }
        if let Some(browser) = &mut self.browser {
            for report in browser.take_reports(stage) {
                let message = for_apps(&report.message());
                match &report {
                    safari::Report::Tab { tab, state } => {
                        self.pages.insert(*tab, message.clone());
                        // As a page of the app's has come in: whether it's signed in now.
                        if let Some(at) = app_of(*tab).filter(|_| !state.loading)
                            && let Some(view) = browser.view(*tab)
                        {
                            let known = self.known.clone();
                            let site = &APPS[at].site;
                            let _ = webview::has_cookie(view, site.home, site.cookies, move |there| {
                                known[at].set(Some(there));
                            });
                            // Its own icon, if it's still to be had: the page names it.
                            if !self.icons.has(APPS[at].id) {
                                let icons = self.icons.clone();
                                browser.ask_page(*tab, app_icons::ASK, move |said| icons.said(APPS[at].id, &said));
                            }
                        }
                    }
                    safari::Report::Closed { tab } | safari::Report::LetGo { tab } => {
                        self.pages.remove(tab);
                    }
                    safari::Report::Playing(playing) => self.playing = *playing,
                    _ => {}
                }
                news.messages.push(message);
            }
            let used = browser.in_use() || self.window.is_some();
            let since = *self.idle_since.get_or_insert_with(Instant::now);
            if used {
                self.idle_since = None;
            }
            let idle = !used && since.elapsed() >= IDLE;
            if browser.failed() || closing || idle {
                log!(
                    "[apps] {}",
                    if closing {
                        "closed with the game"
                    } else if idle {
                        "closed, not used for a while"
                    } else {
                        "their browser failed: closed, the page opens it again"
                    }
                );
                for tab in browser.live() {
                    news.messages.push(for_apps(&safari::Report::LetGo { tab }.message()));
                }
                if let Some(gone) = self.browser.take() {
                    gone.close(stage);
                }
                self.pages.clear();
                self.idle_since = None;
                if self.playing {
                    self.playing = false;
                    news.messages.push(for_apps(&safari::Report::Playing(false).message()));
                }
            }
        }
        let now = Accounts {
            signed_in: APPS.iter().zip(self.known.iter()).filter_map(|(app, known)| Some((app.id, known.get()?))).collect(),
            signing_in: self.window.as_ref().map(|(at, _)| APPS[*at].id),
        };
        if now != self.told {
            self.told = now;
            news.accounts = true;
            news.messages.push(self.told.message());
        }
        news
    }

    /// Everything as it is, for the cab's page loaded anew.
    pub fn told_again(&self) -> Vec<String> {
        let mut messages: Vec<String> = self.pages.values().cloned().collect();
        if self.browser.is_some() {
            messages.push(for_apps(&safari::Report::Playing(self.playing).message()));
        }
        messages.push(self.told.message());
        messages
    }
}

/// The page of the app at `at`, and the app of a page (none: a window one of them opened).
fn page_of(at: usize) -> u32 {
    at as u32 + 1
}

fn app_of(tab: u32) -> Option<usize> {
    let at = (tab as usize).checked_sub(1)?;
    (at < COUNT).then_some(at)
}

/// A message of Safari's pages as the apps' (`safariTab`: `webAppTab`). A page's own words can't hold the piece changed:
/// their quotes are escaped.
fn for_apps(message: &str) -> String {
    message.replacen(r#""type":"safari"#, r#""type":"webApp"#, 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_the_cab_asks() {
        let read = |json: &str| serde_json::from_str::<Command>(json).unwrap();
        assert_eq!(read(r#"{"action":"signIn","app":"twitch"}"#), Command::SignIn { app: "twitch".into() });
        assert_eq!(read(r#"{"action":"signOut","app":"kick"}"#), Command::SignOut { app: "kick".into() });
        assert_eq!(
            read(r#"{"action":"page","command":{"action":"back","tab":3}}"#),
            Command::Page { command: safari::Command::Back { tab: 3 } }
        );
    }

    #[test]
    fn every_app_is_a_secure_service_with_a_cookie_to_look_for() {
        for (at, app) in APPS.iter().enumerate() {
            assert_eq!(place(app.id), Some(at));
            assert_eq!(app_of(page_of(at)), Some(at));
            assert!(app.site.home.starts_with("https://") && app.site.home.ends_with('/'), "{}", app.id);
            // Its sign-in is on its own site.
            assert!(app.site.sign_in.starts_with(app.site.home), "{}", app.id);
            assert!(!app.site.cookies.is_empty(), "{}", app.id);
        }
        assert_eq!(place("myspace"), None);
        assert_eq!((app_of(0), app_of(COUNT as u32 + 1), app_of(1 << 30)), (None, None, None));
    }

    #[test]
    fn its_pages_messages_are_its_own() {
        let closed = safari::Report::Closed { tab: 2 }.message();
        assert_eq!(for_apps(&closed), r#"{"tab":2,"type":"webAppClosed"}"#);
        let title = safari::Report::Dialog {
            tab: 1,
            dialog: safari::Dialog { kind: "alert", message: r#"a","type":"safariTab"#.into(), text: None },
        };
        assert!(for_apps(&title.message()).contains(r#"\"type\":\"safariTab"#));
        assert!(for_apps(&title.message()).ends_with(r#""type":"webAppDialog"}"#));
    }

    #[test]
    fn says_who_is_signed_in() {
        let accounts = Accounts {
            signed_in: [("twitch", true), ("vimeo", false)].into(),
            signing_in: Some("kick"),
        };
        assert_eq!(
            accounts.message(),
            r#"{"signedIn":{"twitch":true,"vimeo":false},"signingIn":"kick","type":"webAppAccounts"}"#
        );
    }
}
