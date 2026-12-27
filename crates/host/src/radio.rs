//! Radio (ui/src/cabin/apps/radio): internet stations, the game's own (the list ETS2 and ATS keep for their radio,
//! `live_streams.sii` in each game's Documents folder, only read) and any found by name in Radio Browser's directory
//! (radio-browser.info, a free one its listeners keep), played through the truck's own speakers as the music services
//! are (`cab_sound.js`).
//!
//! A page can't play most stations by itself with its sound through the speakers: many are on plain `http`, and hardly
//! any lets a page process its sound. So TruckPlay fetches the station and hands it on to its player's page from an
//! address on this PC alone ([`Server`]: `127.0.0.1`, behind a name made up at each start), which also reads the song
//! titles stations send between their sound ([`Titles`]).

use std::cell::RefCell;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream, ToSocketAddrs};
use std::path::Path;
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use truckplay_setup::game::Kind;
use truckplay_setup::places;

use crate::music_folder;
use crate::speakers::{Equalizer, Head, Speaker};
use crate::webview::{self, Stage};

/// How long a station may take to answer, and to send more once it plays.
const CONNECTS: Duration = Duration::from_secs(8);
const SILENT: Duration = Duration::from_secs(20);
/// The most of a page, a playlist or an answer read whole, and of one line of a header.
const WHOLE: u64 = 4 << 20;
const LINE: u64 = 16 << 10;
const REDIRECTS: usize = 6;
/// Radio Browser's servers, one after another until one answers.
const DIRECTORY: [&str; 3] =
    ["https://de1.api.radio-browser.info", "https://de2.api.radio-browser.info", "https://all.api.radio-browser.info"];
const FOUND_MOST: u32 = 60;
/// Named plainly: some stations' servers give a browser their web page, not their sound.
const AGENT: &str = concat!("TruckPlay/", env!("CARGO_PKG_VERSION"));

/// What the cabin page asks (`RadioCommand` in ui/src/shared/host.ts).
#[derive(Clone, Debug, PartialEq, serde::Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Command {
    /// Play the station at `url` (`None`: the last one again).
    Play {
        #[serde(default)]
        url: Option<String>,
    },
    /// Stop: a station is live, so nothing of it is kept; playing on is from now.
    Pause,
    Volume {
        percent: f64,
    },
    /// The games' own stations.
    Stations,
    /// Stations by name, in the directory.
    Search {
        id: u32,
        query: String,
    },
}

/// A station, as the page lists it.
#[derive(Clone, Debug, Default, PartialEq, serde::Serialize)]
pub struct Station {
    pub url: String,
    pub name: String,
    pub genre: String,
    /// Its language (the game's list) or country (the directory).
    pub place: String,
    pub bitrate: u32,
}

/// What the player's page says of itself.
#[derive(Clone, Debug, PartialEq, serde::Deserialize, serde::Serialize)]
pub struct Playback {
    pub playing: bool,
    pub loading: bool,
    /// The station couldn't be played, after a few tries.
    pub failed: bool,
}

pub fn playback_message(playback: Option<&Playback>) -> String {
    serde_json::json!({ "type": "radioPlayback", "playback": playback }).to_string()
}

fn title_message(title: Option<&str>) -> String {
    serde_json::json!({ "type": "radioTitle", "title": title }).to_string()
}

// ---------- The games' stations ----------

/// The stations of a game's `live_streams.sii`: `stream_data[0]: "address|name|genre|language|bitrate|favourite"`.
pub fn game_stations(list: &str) -> Vec<Station> {
    list.lines()
        .filter_map(|line| {
            let (key, value) = line.trim().split_once(':')?;
            if !key.trim_end().starts_with("stream_data[") {
                return None;
            }
            let value = unescape(value.trim().strip_prefix('"')?.strip_suffix('"')?);
            let mut parts = value.split('|').map(str::trim);
            let url = parts.next().filter(|url| is_address(url))?.to_owned();
            let mut next = || parts.next().unwrap_or_default().to_owned();
            let (name, genre, place) = (next(), next(), next());
            let bitrate = next().parse().unwrap_or(0);
            Some(Station { name: if name.is_empty() { url.clone() } else { name }, url, genre, place, bitrate })
        })
        .collect()
}

/// The game's text: `\xC3\xBC` for bytes past ASCII, `\"` and `\\`.
fn unescape(text: &str) -> String {
    let mut out = Vec::with_capacity(text.len());
    let mut bytes = text.bytes();
    while let Some(byte) = bytes.next() {
        if byte != b'\\' {
            out.push(byte);
            continue;
        }
        match bytes.next() {
            Some(b'x') => {
                let digits = [bytes.next().unwrap_or(b'0'), bytes.next().unwrap_or(b'0')];
                let digits = std::str::from_utf8(&digits).unwrap_or("3f");
                out.push(u8::from_str_radix(digits, 16).unwrap_or(b'?'));
            }
            Some(other) => out.push(other),
            None => {}
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn is_address(url: &str) -> bool {
    (url.starts_with("http://") || url.starts_with("https://")) && !url.contains(char::is_control)
}

fn stations_message() -> String {
    let of = |kind: Kind| {
        let file = places::game_documents(kind)?.join("live_streams.sii");
        let stations = game_stations(&String::from_utf8_lossy(&std::fs::read(file).ok()?));
        log!("[radio] {} of {}'s own stations", stations.len(), kind.name());
        (!stations.is_empty()).then_some(stations)
    };
    serde_json::json!({ "type": "radioStations", "ets2": of(Kind::Ets2), "ats": of(Kind::Ats) }).to_string()
}

// ---------- The directory ----------

/// Stations named `query`, those the most listeners like first; `None`: the directory didn't answer.
fn search(query: &str) -> Option<Vec<Station>> {
    #[derive(serde::Deserialize)]
    struct Found {
        #[serde(default)]
        name: String,
        #[serde(default)]
        url: String,
        #[serde(default)]
        url_resolved: String,
        #[serde(default)]
        tags: String,
        #[serde(default)]
        country: String,
        #[serde(default)]
        bitrate: u32,
        /// 1: a playlist of pieces (HLS), which the player's page can't play.
        #[serde(default)]
        hls: u32,
    }
    let path = format!(
        "/json/stations/search?name={}&limit={FOUND_MOST}&hidebroken=true&order=votes&reverse=true",
        encode(query)
    );
    for server in DIRECTORY {
        let found = open(&format!("{server}{path}"), false).and_then(|answer| {
            if answer.status != 200 {
                return Err(format!("answered {}", answer.status));
            }
            serde_json::from_reader::<_, Vec<Found>>(answer.body.take(WHOLE)).map_err(|e| e.to_string())
        });
        match found {
            Ok(found) => {
                let mut stations: Vec<Station> = Vec::new();
                for each in found.into_iter().filter(|each| each.hls == 0) {
                    let url = if is_address(&each.url_resolved) { each.url_resolved } else { each.url };
                    let name = each.name.trim().to_owned();
                    if is_address(&url) && !name.is_empty() && stations.iter().all(|known| known.url != url) {
                        let genre = each.tags.split(',').map(str::trim).filter(|tag| !tag.is_empty()).take(2);
                        let genre = genre.collect::<Vec<_>>().join(", ");
                        stations.push(Station { url, name, genre, place: each.country, bitrate: each.bitrate });
                    }
                }
                return Some(stations);
            }
            Err(error) => log!("[radio] {server}: {error}"),
        }
    }
    None
}

/// For an address: everything but letters, digits and a few marks as `%` and its byte.
fn encode(text: &str) -> String {
    text.bytes().fold(String::new(), |mut out, byte| {
        if byte.is_ascii_alphanumeric() || b"-_.~".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
        out
    })
}

// ---------- Fetching ----------

struct Answer {
    status: u16,
    headers: Vec<(String, String)>,
    body: Box<dyn Read + Send>,
    /// Where it came from, past any redirects.
    url: String,
}

impl Answer {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(key, _)| key.eq_ignore_ascii_case(name)).map(|(_, value)| value.as_str())
    }
}

/// An address taken apart: whether it's `https`, its host, port and path.
fn address(url: &str) -> Option<(bool, &str, u16, String)> {
    let (tls, rest) = match url.split_once("://")? {
        ("http", rest) => (false, rest),
        ("https", rest) => (true, rest),
        _ => return None,
    };
    let rest = rest.split('#').next()?;
    let at = rest.find(['/', '?']).unwrap_or(rest.len());
    let (host, path) = rest.split_at(at);
    let host = host.rsplit('@').next()?;
    let (name, port) = match host.rsplit_once(':') {
        Some((name, port)) if !port.contains(']') => (name, port.parse().ok()?),
        _ => (host, if tls { 443 } else { 80 }),
    };
    if name.is_empty() || url.contains(char::is_control) {
        return None;
    }
    let path = if path.starts_with('/') { path.to_owned() } else { format!("/{path}") };
    Some((tls, name, port, path.replace(' ', "%20")))
}

/// Asks for `url` (`titles`: and for the songs' titles among a station's sound), following where it's sent on to.
/// Written here, not a library's: old stations answer `ICY 200 OK`, which is no HTTP.
fn open(url: &str, titles: bool) -> Result<Answer, String> {
    let mut url = url.trim().to_owned();
    for _ in 0..REDIRECTS {
        let answer = ask(&url, titles)?;
        if !(300..400).contains(&answer.status) {
            return Ok(answer);
        }
        let to = answer.header("location").ok_or("sent on to nowhere")?.trim().to_owned();
        url = joined(&url, &to).ok_or("sent on to no address")?;
    }
    Err("sent on too many times".into())
}

/// What's at `url`, `most` bytes of it at most, and where it came from (another's part of TruckPlay asks: app_icons.rs).
pub fn fetch(url: &str, most: u64) -> Result<(Vec<u8>, String), String> {
    let answer = open(url, false)?;
    if !(200..300).contains(&answer.status) {
        return Err(format!("answered {}", answer.status));
    }
    let mut bytes = Vec::new();
    answer.body.take(most).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    Ok((bytes, answer.url))
}

/// `to` as an address, `from` being where it was found.
pub fn joined(from: &str, to: &str) -> Option<String> {
    if to.contains("://") {
        return is_address(to).then(|| to.to_owned());
    }
    let (scheme, rest) = from.split_once("://")?;
    if let Some(rest) = to.strip_prefix("//") {
        return Some(format!("{scheme}://{rest}"));
    }
    let host = &rest[..rest.find(['/', '?', '#']).unwrap_or(rest.len())];
    if to.starts_with('/') {
        return Some(format!("{scheme}://{host}{to}"));
    }
    let path = rest[host.len()..].split(['?', '#']).next().unwrap_or("");
    let folder = path.rfind('/').map_or("/", |at| &path[..=at]);
    Some(format!("{scheme}://{host}{folder}{to}"))
}

fn ask(url: &str, titles: bool) -> Result<Answer, String> {
    let (tls, host, port, path) = address(url).ok_or("no address")?;
    let plain = host.trim_matches(['[', ']']);
    let mut last = "no such server".to_owned();
    let mut found = None;
    for at in (plain, port).to_socket_addrs().map_err(|e| e.to_string())? {
        match TcpStream::connect_timeout(&at, CONNECTS) {
            Ok(stream) => {
                found = Some(stream);
                break;
            }
            Err(error) => last = error.to_string(),
        }
    }
    let stream = found.ok_or(last)?;
    let _ = stream.set_read_timeout(Some(SILENT));
    let _ = stream.set_write_timeout(Some(CONNECTS));
    let usual = if tls { 443 } else { 80 };
    let named = if port == usual { host.to_owned() } else { format!("{host}:{port}") };
    let request = format!(
        "GET {path} HTTP/1.1\r\nHost: {named}\r\nUser-Agent: {AGENT}\r\nAccept: */*\r\n{}Connection: close\r\n\r\n",
        if titles { "Icy-MetaData: 1\r\n" } else { "" }
    );
    trait Both: Read + Write + Send {}
    impl<T: Read + Write + Send> Both for T {}
    let mut stream: Box<dyn Both> = if tls {
        let connector = native_tls::TlsConnector::new().map_err(|e| e.to_string())?;
        Box::new(connector.connect(plain, stream).map_err(|e| e.to_string())?)
    } else {
        Box::new(stream)
    };
    stream.write_all(request.as_bytes()).map_err(|e| e.to_string())?;
    let mut reader = BufReader::with_capacity(16 << 10, stream);
    let first = line(&mut reader)?;
    let mut words = first.split_whitespace();
    let status = match words.next() {
        Some(kind) if kind.starts_with("HTTP/") || kind == "ICY" => words.next().and_then(|code| code.parse().ok()),
        _ => None,
    };
    let status = status.ok_or("an answer that isn't one")?;
    let mut headers = Vec::new();
    loop {
        let header = line(&mut reader)?;
        if header.is_empty() {
            break;
        }
        if headers.len() > 200 {
            return Err("too many headers".into());
        }
        if let Some((key, value)) = header.split_once(':') {
            headers.push((key.trim().to_owned(), value.trim().to_owned()));
        }
    }
    let answer = Answer { status, headers, body: Box::new(std::io::empty()), url: url.to_owned() };
    let chunked = answer.header("transfer-encoding").is_some_and(|value| value.eq_ignore_ascii_case("chunked"));
    let length = answer.header("content-length").and_then(|value| value.parse().ok());
    let body: Box<dyn Read + Send> = match length {
        _ if chunked => Box::new(Chunks { from: reader, left: 0, ended: false }),
        Some(length) => Box::new(reader.take(length)),
        None => Box::new(reader),
    };
    Ok(Answer { body, ..answer })
}

/// A header's line, without its end.
fn line(reader: &mut impl BufRead) -> Result<String, String> {
    let mut bytes = Vec::new();
    let read = reader.take(LINE).read_until(b'\n', &mut bytes).map_err(|e| e.to_string())?;
    if read == 0 {
        return Err("no answer".into());
    }
    Ok(String::from_utf8_lossy(&bytes).trim_end().to_owned())
}

/// A body sent in chunks, put back together.
struct Chunks<R> {
    from: R,
    left: u64,
    ended: bool,
}

impl<R: BufRead> Read for Chunks<R> {
    fn read(&mut self, into: &mut [u8]) -> std::io::Result<usize> {
        while self.left == 0 && !self.ended {
            let size = line(&mut self.from).map_err(std::io::Error::other)?;
            // The line ending the chunk before.
            if size.is_empty() {
                continue;
            }
            let digits = size.split(';').next().unwrap_or("").trim();
            self.left = u64::from_str_radix(digits, 16).map_err(std::io::Error::other)?;
            self.ended = self.left == 0;
        }
        if self.ended {
            return Ok(0);
        }
        let most = into.len().min(usize::try_from(self.left).unwrap_or(usize::MAX));
        let read = self.from.read(&mut into[..most])?;
        self.left -= read as u64;
        Ok(read)
    }
}

/// A station's sound without the titles sent among it: every `every` bytes, a byte saying how long (in sixteens), and
/// that much of `StreamTitle='…';`.
struct Titles<R, F> {
    from: R,
    every: usize,
    left: usize,
    heard: F,
}

impl<R: Read, F: FnMut(Option<String>)> Read for Titles<R, F> {
    fn read(&mut self, into: &mut [u8]) -> std::io::Result<usize> {
        if self.left == 0 {
            let mut size = [0];
            self.from.read_exact(&mut size)?;
            let mut text = vec![0; usize::from(size[0]) * 16];
            self.from.read_exact(&mut text)?;
            if !text.is_empty()
                && let Some(title) = title_of(&text)
            {
                (self.heard)(Some(title).filter(|title| !title.is_empty()));
            }
            self.left = self.every;
        }
        let most = into.len().min(self.left);
        let read = self.from.read(&mut into[..most])?;
        self.left -= read;
        Ok(read)
    }
}

/// The title in what a station sent (`None`: it says none), as UTF-8 or, from older ones, Latin-1.
fn title_of(sent: &[u8]) -> Option<String> {
    let text = match std::str::from_utf8(sent) {
        Ok(text) => text.to_owned(),
        Err(_) => sent.iter().map(|&byte| char::from(byte)).collect(),
    };
    let after = text.split_once("StreamTitle='")?.1;
    let title = after.split_once("';").map_or_else(|| after.trim_end_matches('\0').trim_end_matches('\''), |(title, _)| title);
    Some(title.trim().chars().filter(|c| !c.is_control()).take(200).collect())
}

/// The sound at `url`: itself, or what the playlist there lists first.
fn station(url: &str) -> Result<Answer, String> {
    let mut url = url.to_owned();
    for _ in 0..3 {
        let answer = open(&url, true)?;
        if answer.status != 200 {
            return Err(format!("answered {}", answer.status));
        }
        let kind = answer.header("content-type").unwrap_or("").to_lowercase();
        let path = answer.url.split(['?', '#']).next().unwrap_or("").to_lowercase();
        let list = ["mpegurl", "scpls", "pls+xml"].iter().any(|list| kind.contains(list))
            || (!kind.starts_with("audio/") && [".m3u", ".pls", ".m3u8"].iter().any(|end| path.ends_with(end)));
        if !list {
            if kind.starts_with("text/html") {
                return Err("a web page, no sound".into());
            }
            return Ok(answer);
        }
        let from = answer.url.clone();
        let mut text = Vec::new();
        answer.body.take(WHOLE).read_to_end(&mut text).map_err(|e| e.to_string())?;
        url = listed(&String::from_utf8_lossy(&text)).and_then(|to| joined(&from, to)).ok_or("a playlist of no station")?;
    }
    Err("playlists of playlists".into())
}

/// The first address in a playlist (`.m3u`, `.pls`); none in one of a stream's pieces (HLS).
fn listed(text: &str) -> Option<&str> {
    if text.contains("#EXT-X-") {
        return None;
    }
    text.lines().map(str::trim).find_map(|line| {
        let to = match line.split_once('=') {
            Some((key, value)) if key.to_lowercase().starts_with("file") => value.trim(),
            _ if text.trim_start().to_lowercase().starts_with("[playlist]") => return None,
            _ => line,
        };
        (!to.is_empty() && !to.starts_with('#')).then_some(to)
    })
}

// ---------- The address on this PC ----------

/// What plays: which request it is, and its station. The player's page is only ever given this one.
type Current = Arc<Mutex<(u32, String)>>;

/// The request's number once the radio is closed.
const CLOSED: u32 = u32::MAX;

struct Server {
    /// `http://127.0.0.1:port/name/`
    address: String,
    current: Current,
}

impl Server {
    /// Serves the player's page and the station playing, to this PC alone; `titles` told as songs come.
    fn start(titles: Sender<(u32, Option<String>)>) -> std::io::Result<Self> {
        use std::hash::{BuildHasher, Hasher};
        let listener = TcpListener::bind(("127.0.0.1", 0))?;
        let host = format!("127.0.0.1:{}", listener.local_addr()?.port());
        // A name no other page or program knows (std's random keys, two of them).
        let random = || std::collections::hash_map::RandomState::new().build_hasher().finish();
        let name = format!("{:016x}{:016x}", random(), random());
        let current = Current::default();
        let server = Self { address: format!("http://{host}/{name}/"), current: current.clone() };
        std::thread::Builder::new().name("truckplay-radio".into()).spawn(move || {
            for stream in listener.incoming() {
                if current.lock().unwrap_or_else(|e| e.into_inner()).0 == CLOSED {
                    return;
                }
                let Ok(stream) = stream else { continue };
                let (host, name, current, titles) = (host.clone(), name.clone(), current.clone(), titles.clone());
                let _ = std::thread::Builder::new().name("truckplay-radio-station".into()).spawn(move || {
                    if let Err(error) = serve(stream, &host, &name, &current, &titles) {
                        log!("[radio] {error}");
                    }
                });
            }
        })?;
        Ok(server)
    }

    /// Another station (or, `None`, the same again): its request's number.
    fn play(&self, url: Option<String>) -> Option<u32> {
        let mut current = self.current.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(url) = url {
            current.1 = url;
        }
        current.0 += 1;
        (!current.1.is_empty()).then_some(current.0)
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        // Any station still handed on ends (its request is no longer the one), and the listener wakes to see it.
        self.current.lock().unwrap_or_else(|e| e.into_inner()).0 = CLOSED;
        if let Some(host) = self.address.split('/').nth(2) {
            let _ = TcpStream::connect(host);
        }
    }
}

fn serve(
    stream: TcpStream,
    host: &str,
    name: &str,
    current: &Current,
    titles: &Sender<(u32, Option<String>)>,
) -> Result<(), String> {
    let _ = stream.set_read_timeout(Some(CONNECTS));
    // Paused or behind, the page takes no more for a while; a page gone is an error at once.
    let _ = stream.set_write_timeout(Some(SILENT));
    let mut reader = BufReader::new(stream.try_clone().map_err(|e| e.to_string())?);
    let mut stream = stream;
    let Ok(first) = line(&mut reader) else { return Ok(()) };
    let mut asked_host = String::new();
    while let Ok(header) = line(&mut reader) {
        if header.is_empty() {
            break;
        }
        if let Some((key, value)) = header.split_once(':')
            && key.eq_ignore_ascii_case("host")
        {
            asked_host = value.trim().to_owned();
        }
    }
    let path = first.strip_prefix("GET /").and_then(|rest| rest.split_whitespace().next()).unwrap_or("");
    let asked = path.strip_prefix(name).and_then(|rest| rest.strip_prefix('/')).filter(|_| asked_host == host);
    let mut plain = |status: &str, kind: &str, body: &str| {
        let length = body.len();
        write!(
            stream,
            "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {length}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}"
        )
        .map_err(|e| e.to_string())
    };
    let Some(asked) = asked else { return plain("404 Not Found", "text/plain", "") };
    if asked.is_empty() {
        return plain("200 OK", "text/html", "<!doctype html><meta charset=\"utf-8\"><title>Radio</title>");
    }
    let number = asked.strip_prefix("station/").and_then(|rest| rest.split(['/', '?']).next()?.parse::<u32>().ok());
    let playing = || current.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let (now, url) = playing();
    if number != Some(now) || url.is_empty() {
        return plain("404 Not Found", "text/plain", "");
    }
    let answer = match station(&url) {
        Ok(answer) => answer,
        Err(error) => {
            plain("502 Bad Gateway", "text/plain", "")?;
            return Err(format!("the station can't be played: {error}"));
        }
    };
    let kind = match answer.header("content-type").unwrap_or("").to_lowercase() {
        kind if kind.contains("aac") => "audio/aac".to_owned(),
        kind if kind.is_empty() || kind.contains("octet-stream") => "audio/mpeg".to_owned(),
        kind => kind.replace(char::is_control, ""),
    };
    let every = answer.header("icy-metaint").and_then(|every| every.parse().ok()).filter(|&every: &usize| every > 0);
    log!("[radio] plays ({kind}{})", if every.is_some() { ", with titles" } else { "" });
    write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n")
        .map_err(|e| e.to_string())?;
    let mut sound: Box<dyn Read> = match every {
        Some(every) => {
            let titles = titles.clone();
            Box::new(Titles { from: answer.body, every, left: every, heard: move |title| drop(titles.send((now, title))) })
        }
        None => answer.body,
    };
    let mut buffer = [0; 8 << 10];
    loop {
        let read = sound.read(&mut buffer).map_err(|e| format!("the station stopped: {e}"))?;
        // Ended, another chosen, or the page let it go (stopped).
        if read == 0 || playing().0 != now || stream.write_all(&buffer[..read]).is_err() {
            return Ok(());
        }
    }
}

// ---------- The player ----------

/// The radio's player: its page, in a WebView of its own hidden under the cabin page, and what serves it.
pub struct Radio {
    page: music_folder::Player,
    server: Server,
    titles: Receiver<(u32, Option<String>)>,
    /// What the page was told last, told again to one that loaded since (it opens as the first station is chosen).
    play: RefCell<Option<String>>,
    volume: RefCell<Option<String>>,
}

pub enum Report {
    Spectrum(Vec<u8>),
    Playback(Playback),
    /// The song playing, as the station says it (the message for the page).
    Title(String),
}

impl Radio {
    pub fn start(stage: &Stage, width: u32, height: u32, user_data: &Path) -> Result<Self, webview::Error> {
        let (tell, titles) = mpsc::channel();
        let server = Server::start(tell)?;
        const SCRIPT: &str = concat!(include_str!("cab_sound.js"), "\n", include_str!("radio.js"));
        let page = music_folder::Player::open(stage, width, height, user_data, "radio", SCRIPT)?;
        page.navigate(&server.address)?;
        Ok(Self { page, server, titles, play: RefCell::default(), volume: RefCell::default() })
    }

    pub fn play(&self, url: Option<String>) -> windows::core::Result<()> {
        let url = url.filter(|url| is_address(url));
        let Some(number) = self.server.play(url) else { return Ok(()) };
        self.tell(&self.play, serde_json::json!({ "action": "play", "number": number }).to_string())
    }

    pub fn pause(&self) -> windows::core::Result<()> {
        self.tell(&self.play, r#"{"action":"pause"}"#.into())
    }

    pub fn volume(&self, percent: f64) -> windows::core::Result<()> {
        self.tell(&self.volume, serde_json::json!({ "action": "volume", "percent": percent }).to_string())
    }

    fn tell(&self, told: &RefCell<Option<String>>, message: String) -> windows::core::Result<()> {
        let sent = self.page.post(&message);
        *told.borrow_mut() = Some(message);
        sent
    }

    pub fn cab(
        &self,
        speakers: Option<&[Speaker]>,
        head: Head,
        outside: bool,
        distance: f32,
        equalizer: Equalizer,
        spectrum: bool,
    ) -> windows::core::Result<()> {
        self.page.cab(speakers, head, outside, distance, equalizer, spectrum)
    }

    pub fn take_reports(&self) -> Vec<Report> {
        let mut reports = Vec::new();
        let (spectrum, said) = self.page.take_said();
        reports.extend(spectrum.into_iter().map(Report::Spectrum));
        for value in said {
            if value.get("ready").is_some() {
                for told in [&self.volume, &self.play] {
                    if let Some(message) = told.borrow().as_deref() {
                        let _ = self.page.post(message);
                    }
                }
            }
            if let Some(Ok(playback)) = value.get("playback").map(|p| serde_json::from_value(p.clone())) {
                reports.push(Report::Playback(playback));
            }
        }
        let now = self.server.current.lock().unwrap_or_else(|e| e.into_inner()).0;
        let title = self.titles.try_iter().filter(|(number, _)| *number == now).last();
        reports.extend(title.map(|(_, title)| Report::Title(title_message(title.as_deref()))));
        reports
    }

    pub fn failed(&self) -> bool {
        self.page.failed()
    }

    pub fn close(self, stage: &Stage) {
        self.page.close(stage);
    }
}

/// The lists, off the host's thread: the games' stations and the directory's, as asked. Ends with its handle.
pub struct Lists {
    asks: Sender<Command>,
    pub messages: Receiver<String>,
}

impl Lists {
    pub fn start() -> Self {
        let (asks, asked) = mpsc::channel::<Command>();
        let (tell, messages) = mpsc::channel();
        let _ = std::thread::Builder::new().name("truckplay-radio-lists".into()).spawn(move || {
            while let Ok(ask) = asked.recv() {
                // Typed on meanwhile: only the last search.
                let asks: Vec<_> = std::iter::once(ask).chain(asked.try_iter()).collect();
                let last = asks.iter().rposition(|ask| matches!(ask, Command::Search { .. }));
                for (at, ask) in asks.into_iter().enumerate() {
                    let message = match ask {
                        Command::Stations => stations_message(),
                        Command::Search { id, query } if Some(at) == last => {
                            serde_json::json!({ "type": "radioFound", "id": id, "stations": search(&query) }).to_string()
                        }
                        _ => continue,
                    };
                    if tell.send(message).is_err() {
                        return;
                    }
                }
            }
        });
        Self { asks, messages }
    }

    pub fn ask(&self, command: Command) {
        let _ = self.asks.send(command);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_games_own_stations() {
        let list = "\u{feff}SiiNunit\r\n{\r\nlive_stream_def : .live_streams {\r\n stream_data: 3\r\n stream_data[0]: \"http://radio.example:8000/live|Radio \\xC3\\x9Cber|Pop|DE|128|1\"\r\n stream_data[1]: \"https://b.example/s.mp3|Trucker's \\\"FM\\\"|Country|EN|192|0\"\r\n stream_data[2]: \"nothing\"\r\n}\r\n}\r\n";
        let stations = game_stations(list);
        assert_eq!(stations.len(), 2);
        assert_eq!(
            stations[0],
            Station {
                url: "http://radio.example:8000/live".into(),
                name: "Radio Über".into(),
                genre: "Pop".into(),
                place: "DE".into(),
                bitrate: 128
            }
        );
        assert_eq!(stations[1].name, "Trucker's \"FM\"");
    }

    #[test]
    fn takes_addresses_apart_and_joins_them() {
        assert_eq!(address("http://a.example:8000/;"), Some((false, "a.example", 8000, "/;".into())));
        assert_eq!(address("https://a.example?x=1"), Some((true, "a.example", 443, "/?x=1".into())));
        assert_eq!(address("ftp://a.example/"), None);
        assert_eq!(address("http://a.example/\r\nX: y"), None);
        assert_eq!(joined("http://a.example/x/list.m3u?q", "live").as_deref(), Some("http://a.example/x/live"));
        assert_eq!(joined("http://a.example/x", "/live").as_deref(), Some("http://a.example/live"));
        assert_eq!(joined("http://a.example/x", "file:///c:/"), None);
        assert_eq!(encode("Köln & 1"), "K%C3%B6ln%20%26%201");
    }

    #[test]
    fn playlists_name_their_station() {
        assert_eq!(listed("#EXTM3U\n#EXTINF:-1,X\nhttp://a/live\n"), Some("http://a/live"));
        assert_eq!(listed("[playlist]\nNumberOfEntries=1\nFile1=http://a/live\n"), Some("http://a/live"));
        assert_eq!(listed("#EXTM3U\n#EXT-X-VERSION:3\npiece.ts"), None);
    }

    #[test]
    fn titles_come_out_of_the_sound() {
        let mut sent = b"abcd".to_vec();
        let title = b"StreamTitle='It's Ours - A Song';StreamUrl='';";
        sent.push(title.len().div_ceil(16) as u8);
        sent.extend(title);
        sent.resize(5 + title.len().div_ceil(16) * 16, 0);
        sent.extend(b"efgh\0ij");
        let mut heard = Vec::new();
        let mut sound = Vec::new();
        let _ = Titles { from: &sent[..], every: 4, left: 4, heard: |title| heard.push(title) }.read_to_end(&mut sound);
        assert_eq!(sound, b"abcdefghij");
        assert_eq!(heard, [Some("It's Ours - A Song".to_owned())]);
        assert_eq!(title_of(b"StreamTitle='Caf\xe9';").as_deref(), Some("Café"));
    }

    #[test]
    fn chunks_are_put_together() {
        let mut out = String::new();
        Chunks { from: &b"5\r\nTruck\r\n4;x=y\r\nPlay\r\n0\r\n\r\n"[..], left: 0, ended: false }.read_to_string(&mut out).unwrap();
        assert_eq!(out, "TruckPlay");
    }

    /// For trying radio.js in a browser: serves the station `RADIO_TEST` for a while, its page's address printed.
    #[test]
    #[ignore = "for a browser to play from"]
    fn serves_a_browser() {
        let (tell, titles) = mpsc::channel();
        let server = Server::start(tell).unwrap();
        let number = server.play(std::env::var("RADIO_TEST").ok()).unwrap();
        eprintln!("SERVING {} {number}", server.address);
        let until = std::time::Instant::now() + Duration::from_secs(40);
        while std::time::Instant::now() < until {
            if let Ok((_, title)) = titles.recv_timeout(Duration::from_secs(1)) {
                eprintln!("TITLE {title:?}");
            }
        }
    }

    /// A station as old ones answer (`ICY 200 OK`), behind a playlist and a redirect, played from the address on this PC.
    #[test]
    fn a_station_is_handed_on_to_the_players_page_alone() {
        let radio = TcpListener::bind("127.0.0.1:0").unwrap();
        let at = format!("http://{}", radio.local_addr().unwrap());
        let list = format!("{at}/moved");
        std::thread::spawn(move || {
            for stream in radio.incoming() {
                let mut stream = stream.unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let first = line(&mut reader).unwrap();
                while !line(&mut reader).unwrap().is_empty() {}
                let answer = if first.contains("list.m3u") {
                    format!("HTTP/1.1 200 OK\r\nContent-Type: audio/x-mpegurl\r\nContent-Length: {}\r\n\r\n{list}", list.len())
                } else if first.contains("moved") {
                    "HTTP/1.1 302 Found\r\nLocation: /live\r\nContent-Length: 0\r\n\r\n".into()
                } else {
                    "ICY 200 OK\r\ncontent-type: audio/aacp\r\nicy-metaint: 5\r\n\r\nTruck\u{1}StreamTitle='S';Plays\0".into()
                };
                let _ = stream.write_all(answer.as_bytes());
            }
        });
        let (tell, titles) = mpsc::channel();
        let server = Server::start(tell).unwrap();
        let number = server.play(Some(format!("{at}/list.m3u"))).unwrap();
        let mut got = open(&format!("{}station/{number}", server.address), false).unwrap();
        assert_eq!((got.status, got.header("content-type")), (200, Some("audio/aac")));
        let mut sound = String::new();
        let _ = got.body.read_to_string(&mut sound);
        assert_eq!(sound, "TruckPlays");
        assert_eq!(titles.recv().unwrap(), (number, Some("S".into())));
        // Not another request's, nor without the name.
        assert_eq!(open(&format!("{}station/{}", server.address, number + 1), false).unwrap().status, 404);
        let host = server.address.split('/').nth(2).unwrap().to_owned();
        assert_eq!(open(&format!("http://{host}/station/{number}"), false).unwrap().status, 404);
        // Closed, it answers nobody.
        drop(server);
        std::thread::sleep(Duration::from_millis(300));
        assert!(open(&format!("http://{host}/"), false).is_err());
    }
}
