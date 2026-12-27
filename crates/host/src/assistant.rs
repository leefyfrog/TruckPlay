//! The voice assistant's ears and voice: Windows' own speech recogniser and voices (SAPI 5), on this PC, nothing sent
//! anywhere. The page says which sentences there are (ui/src/cabin/assistant/commands.ts) and what to say back; here
//! the player's microphone is listened to for one of them, only from the assistant's key until a sentence is heard or
//! a few seconds pass, and the answer spoken.
//!
//! A recogniser given its sentences is quick and light: it tells a few hundred apart, not a whole language. It's made
//! on the first press, on a thread of its own, and let go once it hasn't been used for a while ([`KEPT`]).

use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::sync::Arc;
use std::time::{Duration, Instant};

use windows::Win32::Media::Speech::{
    IEnumSpObjectTokens, ISpObjectToken, ISpObjectTokenCategory, ISpRecoContext, ISpRecoGrammar, ISpRecoResult,
    ISpRecognizer, ISpVoice, SPCAT_AUDIOIN, SPCAT_RECOGNIZERS, SPCAT_VOICES, SPEI_END_SR_STREAM,
    SPEI_FALSE_RECOGNITION, SPEI_RECOGNITION, SPEI_RESERVED1, SPEI_RESERVED2, SPEVENT, SPF_ASYNC, SPF_IS_NOT_XML,
    SPF_PURGEBEFORESPEAK, SPRAF_Active, SPRAF_TopLevel, SPRS_ACTIVE, SPRS_INACTIVE, SPRST_ACTIVE, SPRST_INACTIVE,
    SPSTATEHANDLE, SPWT_LEXICAL, SpInprocRecognizer, SpObjectTokenCategory, SpVoice,
};
use windows::Win32::System::Com::{
    CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize,
};
use windows::core::{HSTRING, Interface, PCWSTR, PWSTR, w};

use crate::settings::SharedSettings;

/// How long a sentence is waited for.
const LISTENS: Duration = Duration::from_secs(8);
/// After something that was none of the sentences, how much longer (said again; or a cough, and the sentence after).
const AGAIN: Duration = Duration::from_millis(2500);
/// How long the recogniser and the voice are kept, not used.
const KEPT: Duration = Duration::from_secs(120);
/// The voice is stopped past this, however long the text.
const SPEAKS: Duration = Duration::from_secs(22);
/// How often a wait looks for the page's next command.
const STEP: Duration = Duration::from_millis(50);

/// English, by region: the United States, the United Kingdom, Australia, Canada, India (as SAPI's tokens name them).
const ENGLISH: [u16; 5] = [0x409, 0x809, 0xc09, 0x1009, 0x4009];

/// What the page asks (`AssistantCommand` in ui/src/shared/host.ts).
#[derive(Clone, Debug, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Command {
    Listen { id: u32, phrases: Vec<String>, cities: Vec<String> },
    /// `always`: aloud even with the assistant's answers only shown (the directions, asked for on their own).
    Say {
        id: u32,
        text: String,
        #[serde(default)]
        always: bool,
    },
    Stop,
}

/// What it's told back.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
enum Event {
    Listening,
    Heard,
    Unclear,
    Silence,
    NoMicrophone,
    NoSpeech,
    Spoken,
}

fn message(id: u32, event: Event, text: Option<&str>) -> String {
    serde_json::json!({ "type": "assistant", "id": id, "event": event, "text": text }).to_string()
}

/// The assistant's thread; ends with this handle.
pub struct Assistant {
    commands: Sender<Command>,
    pub messages: Receiver<String>,
}

impl Assistant {
    pub fn start(settings: Arc<SharedSettings>) -> Self {
        let (commands, asked) = mpsc::channel();
        let (tell, messages) = mpsc::channel();
        std::thread::spawn(move || run(&settings, &asked, &tell));
        Self { commands, messages }
    }

    pub fn ask(&self, command: Command) {
        let _ = self.commands.send(command);
    }
}

fn run(settings: &SharedSettings, asked: &Receiver<Command>, tell: &Sender<String>) {
    let _com = Com::start();
    let mut ear: Option<Ear> = None;
    let mut voice: Option<ISpVoice> = None;
    // A command that came while another was under way, which it ended.
    let mut next: Option<Command> = None;
    loop {
        let command = match next.take() {
            Some(command) => command,
            None => match asked.recv_timeout(KEPT) {
                Ok(command) => command,
                Err(RecvTimeoutError::Timeout) => {
                    (ear, voice) = (None, None);
                    match asked.recv() {
                        Ok(command) => command,
                        Err(_) => return,
                    }
                }
                Err(RecvTimeoutError::Disconnected) => return,
            },
        };
        let options = settings.get().options;
        let told = |id: u32, event: Event, text: Option<&str>| {
            crate::log!("assistant: {event:?}{}", text.map(|text| format!(" \"{text}\"")).unwrap_or_default());
            let _ = tell.send(message(id, event, text));
        };
        match command {
            Command::Listen { id, phrases, cities } => {
                let sentences = Sentences { microphone: options.microphone, phrases, cities };
                if ear.as_ref().is_none_or(|ear| ear.sentences != sentences) {
                    ear = None;
                    match Ear::new(sentences) {
                        Ok(made) => ear = Some(made),
                        Err(failed) => {
                            crate::log!("assistant: can't listen: {failed:?}");
                            told(id, failed.event(), None);
                            continue;
                        }
                    }
                }
                let Some(listening) = &ear else { continue };
                match listening.listen(asked, || told(id, Event::Listening, None)) {
                    Ok(Listened::Heard(text)) => told(id, Event::Heard, Some(&text)),
                    Ok(Listened::Unclear) => told(id, Event::Unclear, None),
                    Ok(Listened::Silence) => told(id, Event::Silence, None),
                    Ok(Listened::Overtaken(command)) => next = Some(command),
                    Ok(Listened::Ended) => return,
                    Err(error) => {
                        crate::log!("assistant: stopped listening: {error}");
                        // Made anew at the next press: the microphone may be another by then.
                        ear = None;
                        told(id, Event::NoMicrophone, None);
                    }
                }
            }
            Command::Say { id, text, always } => {
                if options.speak || always {
                    if voice.is_none() {
                        voice = english_voice().inspect_err(|e| crate::log!("assistant: no voice: {e}")).ok();
                    }
                    if let Some(voice) = &voice {
                        match speak(voice, &text, asked) {
                            Ok(None) => {}
                            Ok(Some(command)) => next = Some(command),
                            Err(error) => crate::log!("assistant: couldn't speak: {error}"),
                        }
                    }
                }
                told(id, Event::Spoken, None);
            }
            Command::Stop => {}
        }
    }
}

/// COM on this thread, while it's held.
struct Com(bool);

impl Com {
    fn start() -> Self {
        // SAFETY: balanced by the drop, on the same thread (it's not sent: held by `run` and `microphones`).
        Self(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok())
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            // SAFETY: balances `start`.
            unsafe { CoUninitialize() }
        }
    }
}

#[derive(Debug)]
#[allow(dead_code, reason = "its errors are for the log")]
enum Failed {
    /// No English recogniser on this PC (Windows adds one with the language), or it won't take the sentences.
    Speech(windows::core::Error),
    Microphone(windows::core::Error),
}

impl Failed {
    fn event(&self) -> Event {
        match self {
            Failed::Speech(_) => Event::NoSpeech,
            Failed::Microphone(_) => Event::NoMicrophone,
        }
    }
}

/// What a recogniser was made for: another microphone or another map's cities make another.
#[derive(Clone, Debug, PartialEq)]
struct Sentences {
    microphone: Option<String>,
    phrases: Vec<String>,
    cities: Vec<String>,
}

/// A sentence as the grammar has it: before the city, whether there's one, and after it.
fn parts(phrase: &str) -> (&str, bool, &str) {
    match phrase.split_once("{city}") {
        Some((before, after)) => (before.trim(), true, after.trim()),
        None => (phrase.trim(), false, ""),
    }
}

/// The recogniser, its microphone closed but while it listens.
struct Ear {
    sentences: Sentences,
    // In this order: let go from the grammar up.
    grammar: ISpRecoGrammar,
    context: ISpRecoContext,
    recognizer: ISpRecognizer,
}

/// The grammar's rules: a sentence, and a city in one.
const SENTENCE: u32 = 1;
const CITY: u32 = 2;

/// Why listening ended.
enum Listened {
    Heard(String),
    Unclear,
    Silence,
    Overtaken(Command),
    /// The assistant's handle is gone.
    Ended,
}

impl Ear {
    fn new(sentences: Sentences) -> Result<Self, Failed> {
        let started = Instant::now();
        // SAFETY: plain COM calls on this thread, their pointers to locals that outlive them.
        unsafe {
            let recognizer: ISpRecognizer =
                CoCreateInstance(&SpInprocRecognizer, None, CLSCTX_ALL).map_err(Failed::Speech)?;
            let (engine, language) = english(SPCAT_RECOGNIZERS).map_err(Failed::Speech)?;
            recognizer.SetRecognizer(&engine).map_err(Failed::Speech)?;
            let input = microphone(sentences.microphone.as_deref()).map_err(Failed::Microphone)?;
            recognizer.SetInput(&input, true).map_err(Failed::Microphone)?;
            recognizer.SetRecoState(SPRST_INACTIVE).map_err(Failed::Microphone)?;
            let context = recognizer.CreateRecoContext().map_err(Failed::Speech)?;
            context.SetNotifyWin32Event().map_err(Failed::Speech)?;
            let interest = interest(&[SPEI_RECOGNITION.0, SPEI_FALSE_RECOGNITION.0, SPEI_END_SR_STREAM.0]);
            context.SetInterest(interest, interest).map_err(Failed::Speech)?;
            let grammar = context.CreateGrammar(1).map_err(Failed::Speech)?;
            write(&grammar, language, &sentences).map_err(Failed::Speech)?;
            crate::log!(
                "assistant: ready in {:.1?} ({} sentences, {} cities, language {language:#x})",
                started.elapsed(),
                sentences.phrases.len(),
                sentences.cities.len()
            );
            Ok(Self { sentences, grammar, context, recognizer })
        }
    }

    /// Listens for a sentence, saying so (`listening`) once the microphone is open.
    fn listen(&self, asked: &Receiver<Command>, listening: impl FnOnce()) -> windows::core::Result<Listened> {
        // What an earlier listening left.
        while self.event()?.is_some() {}
        // SAFETY: plain COM calls on this thread.
        unsafe {
            self.grammar.SetRuleIdState(SENTENCE, SPRS_ACTIVE)?;
            self.recognizer.SetRecoState(SPRST_ACTIVE)?;
        }
        listening();
        let heard = self.wait(asked);
        // SAFETY: as above. The microphone is closed whatever came of it.
        unsafe {
            let _ = self.recognizer.SetRecoState(SPRST_INACTIVE);
            let _ = self.grammar.SetRuleIdState(SENTENCE, SPRS_INACTIVE);
        }
        heard
    }

    fn wait(&self, asked: &Receiver<Command>) -> windows::core::Result<Listened> {
        let mut until = Instant::now() + LISTENS;
        let mut unclear = false;
        while Instant::now() < until {
            match asked.try_recv() {
                Ok(command) => return Ok(Listened::Overtaken(command)),
                Err(TryRecvError::Disconnected) => return Ok(Listened::Ended),
                Err(TryRecvError::Empty) => {}
            }
            // SAFETY: waits on the context's own event (`SetNotifyWin32Event`).
            unsafe { self.context.WaitForNotifyEvent(STEP.as_millis() as u32)? };
            while let Some(event) = self.event()? {
                match event {
                    Told::Heard(text) => return Ok(Listened::Heard(text)),
                    Told::Unclear => {
                        if !unclear {
                            until = until.min(Instant::now() + AGAIN);
                        }
                        unclear = true;
                    }
                    Told::StreamEnded(result) => result.ok()?,
                }
            }
        }
        Ok(if unclear { Listened::Unclear } else { Listened::Silence })
    }

    /// The recogniser's next event, if there's one.
    fn event(&self) -> windows::core::Result<Option<Told>> {
        loop {
            let mut event = SPEVENT::default();
            let mut fetched = 0;
            // SAFETY: one event, into a local.
            unsafe { self.context.GetEvents(1, &mut event, &mut fetched)? };
            if fetched == 0 {
                return Ok(None);
            }
            // Its id is the low half of its first field, its lParam's type the high.
            let id = event._bitfield & 0xffff;
            if id == SPEI_RECOGNITION.0 || id == SPEI_FALSE_RECOGNITION.0 {
                // SAFETY: these events' lParam is a result, its reference ours to let go (sapi.h: SPET_LPARAM_IS_OBJECT).
                let result =
                    (event.lParam.0 != 0).then(|| unsafe { ISpRecoResult::from_raw(event.lParam.0 as *mut _) });
                if id == SPEI_FALSE_RECOGNITION.0 {
                    return Ok(Some(Told::Unclear));
                }
                let Some(result) = result else { continue };
                let mut text = PWSTR::null();
                // SAFETY: the whole sentence as said (-1, -1: SP_GETWHOLEPHRASE), COM's text freed once read.
                let text = unsafe {
                    result.GetText(u32::MAX, u32::MAX, false, &mut text, None)?;
                    taken(text)
                };
                return Ok(Some(Told::Heard(text)));
            }
            if id == SPEI_END_SR_STREAM.0 {
                return Ok(Some(Told::StreamEnded(windows::core::HRESULT(event.lParam.0 as i32))));
            }
        }
    }
}

enum Told {
    Heard(String),
    Unclear,
    /// The microphone's sound ended: as asked, or with why it failed.
    StreamEnded(windows::core::HRESULT),
}

/// SAPI's mask of events (sapi.h `SPFEI`): each one's bit, and the two it checks for.
fn interest(events: &[i32]) -> u64 {
    events.iter().chain(&[SPEI_RESERVED1.0, SPEI_RESERVED2.0]).fold(0, |mask, &event| mask | 1 << event)
}

/// The sentences as a grammar: the cities in a rule of their own, so each sentence with one takes any.
///
/// # Safety
/// On the grammar's own thread.
unsafe fn write(grammar: &ISpRecoGrammar, language: u16, sentences: &Sentences) -> windows::core::Result<()> {
    // SAFETY: the caller's; every handle is this grammar's own, every pointer to a local or none.
    unsafe {
        grammar.ResetGrammar(language)?;
        let end = SPSTATEHANDLE::default();
        let words = |from: SPSTATEHANDLE, to: SPSTATEHANDLE, text: &str| {
            grammar.AddWordTransition(from, to, &HSTRING::from(text), w!(" "), SPWT_LEXICAL, 1.0, std::ptr::null())
        };
        let mut start = SPSTATEHANDLE::default();
        let attributes = (SPRAF_TopLevel.0 | SPRAF_Active.0) as u32;
        grammar.GetRule(w!("sentence"), SENTENCE, attributes, true, &mut start)?;
        let mut city = SPSTATEHANDLE::default();
        let mut cities = 0;
        if !sentences.cities.is_empty() {
            grammar.GetRule(w!("city"), CITY, 0, true, &mut city)?;
            for name in &sentences.cities {
                // One it can't take doesn't cost the others.
                cities += usize::from(words(city, end, name).is_ok());
            }
        }
        let between = |from: SPSTATEHANDLE| {
            let mut state = SPSTATEHANDLE::default();
            grammar.CreateNewState(from, &mut state).map(|()| state)
        };
        for phrase in &sentences.phrases {
            let (before, with_city, after) = parts(phrase);
            if !with_city {
                words(start, end, before)?;
            } else if cities > 0 {
                let there = between(start)?;
                words(start, there, before)?;
                let then = if after.is_empty() { end } else { between(start)? };
                grammar.AddRuleTransition(there, then, city, 1.0, std::ptr::null())?;
                if !after.is_empty() {
                    words(then, end, after)?;
                }
            }
        }
        grammar.Commit(0)
    }
}

/// Says `text`, till it's said or another command comes (returned).
fn speak(voice: &ISpVoice, text: &str, asked: &Receiver<Command>) -> windows::core::Result<Option<Command>> {
    let until = Instant::now() + SPEAKS;
    // SAFETY: plain COM calls on this thread; the text is copied before `Speak` returns.
    unsafe {
        voice.SetNotifyWin32Event()?;
        voice.Speak(&HSTRING::from(text), (SPF_ASYNC.0 | SPF_IS_NOT_XML.0) as u32, None)?;
        loop {
            let command = asked.try_recv().ok();
            if command.is_some() || Instant::now() > until {
                voice.Speak(PCWSTR::null(), (SPF_ASYNC.0 | SPF_PURGEBEFORESPEAK.0) as u32, None)?;
                return Ok(command);
            }
            // S_OK once it's said, S_FALSE while it isn't.
            if done(voice, STEP) {
                return Ok(None);
            }
        }
    }
}

/// Whether the voice has said everything, waiting up to `wait` for it.
fn done(voice: &ISpVoice, wait: Duration) -> bool {
    // SAFETY: the interface's own function, called as `WaitUntilDone` would be: that one's result doesn't tell S_FALSE.
    let result =
        unsafe { (Interface::vtable(voice).WaitUntilDone)(Interface::as_raw(voice), wait.as_millis() as u32) };
    result == windows::Win32::Foundation::S_OK
}

fn english_voice() -> windows::core::Result<ISpVoice> {
    // SAFETY: plain COM calls on this thread.
    unsafe {
        let voice: ISpVoice = CoCreateInstance(&SpVoice, None, CLSCTX_ALL)?;
        // Without an English one, the PC's own voice says it as it can.
        if let Ok((token, _)) = english(SPCAT_VOICES) {
            voice.SetVoice(&token)?;
        }
        Ok(voice)
    }
}

/// The first English entry of a category of SAPI's (its recognisers, its voices), and which English.
fn english(category: PCWSTR) -> windows::core::Result<(ISpObjectToken, u16)> {
    let tokens = open(category)?;
    let mut last = windows::core::Error::from(windows::Win32::Foundation::ERROR_NOT_FOUND);
    for language in ENGLISH {
        // SAFETY: plain COM calls on this thread.
        let found = unsafe { tokens.EnumTokens(&HSTRING::from(format!("Language={language:x}")), None) };
        match found.map(|all| listed(&all)) {
            Ok(all) => {
                if let Some(token) = all.into_iter().next() {
                    return Ok((token, language));
                }
            }
            Err(error) => last = error,
        }
    }
    Err(last)
}

fn open(category: PCWSTR) -> windows::core::Result<ISpObjectTokenCategory> {
    // SAFETY: plain COM calls on this thread.
    unsafe {
        let tokens: ISpObjectTokenCategory = CoCreateInstance(&SpObjectTokenCategory, None, CLSCTX_ALL)?;
        tokens.SetId(category, false)?;
        Ok(tokens)
    }
}

fn listed(tokens: &IEnumSpObjectTokens) -> Vec<ISpObjectToken> {
    let mut all = Vec::new();
    loop {
        let mut token = None;
        // SAFETY: one token, into a local.
        if unsafe { tokens.Next(1, &mut token, None) }.is_err() {
            return all;
        }
        match token {
            Some(token) => all.push(token),
            None => return all,
        }
    }
}

/// COM's text, freed.
///
/// # Safety
/// `text` is null or COM's own, this caller's to free.
unsafe fn taken(text: PWSTR) -> String {
    if text.is_null() {
        return String::new();
    }
    // SAFETY: the caller's.
    unsafe {
        let own = text.to_string().unwrap_or_default();
        CoTaskMemFree(Some(text.0 as *const _));
        own
    }
}

fn id_of(token: &ISpObjectToken) -> Option<String> {
    // SAFETY: COM's text, ours to free.
    unsafe { token.GetId().ok().map(|id| taken(id)) }
}

/// The microphone chosen, or, with none or it unplugged, Windows' default.
fn microphone(chosen: Option<&str>) -> windows::core::Result<ISpObjectToken> {
    let tokens = open(SPCAT_AUDIOIN)?;
    // SAFETY: plain COM calls on this thread.
    let all = listed(&unsafe { tokens.EnumTokens(None, None) }?);
    let of = |id: &str| all.iter().find(|token| id_of(token).as_deref() == Some(id)).cloned();
    // SAFETY: COM's text, ours to free.
    let default = || unsafe { tokens.GetDefaultTokenId().ok().map(|id| taken(id)) };
    chosen
        .and_then(of)
        .or_else(|| default().and_then(|id| of(&id)))
        .or_else(|| all.first().cloned())
        .ok_or_else(|| windows::Win32::Foundation::ERROR_NOT_FOUND.into())
}

/// A microphone, for the companion's Controls.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct Microphone {
    pub id: String,
    pub name: String,
}

/// Whether this PC has what listening takes: English speech recognition, and a microphone.
pub fn ready() -> (bool, bool) {
    let look = || {
        let _com = Com::start();
        // SAFETY: a plain COM call on this thread.
        let recognizer = unsafe { CoCreateInstance::<_, ISpRecognizer>(&SpInprocRecognizer, None, CLSCTX_ALL) };
        (recognizer.is_ok() && english(SPCAT_RECOGNIZERS).is_ok(), microphone(None).is_ok())
    };
    std::thread::spawn(look).join().unwrap_or_default()
}

/// The PC's microphones, as Windows names them. Asked on a thread of its own: COM there is this module's.
pub fn microphones() -> Vec<Microphone> {
    let all = || -> windows::core::Result<Vec<Microphone>> {
        let _com = Com::start();
        // SAFETY: plain COM calls on this thread.
        let tokens = listed(&unsafe { open(SPCAT_AUDIOIN)?.EnumTokens(None, None) }?);
        Ok(tokens
            .iter()
            .filter_map(|token| {
                // SAFETY: COM's text, ours to free. A token's name is its value without one.
                let name = unsafe { token.GetStringValue(None).ok().map(|name| taken(name)) }?;
                Some(Microphone { id: id_of(token)?, name })
            })
            .collect())
    };
    std::thread::spawn(all)
        .join()
        .ok()
        .and_then(|found| found.inspect_err(|e| crate::log!("assistant: no list of microphones: {e}")).ok())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sentence_is_taken_apart_round_its_city() {
        assert_eq!(parts("open maps"), ("open maps", false, ""));
        assert_eq!(parts("take me to {city}"), ("take me to", true, ""));
        assert_eq!(parts("add {city} to my route"), ("add", true, "to my route"));
    }

    #[test]
    fn the_mask_is_sapis() {
        // SPFEI(SPEI_RECOGNITION): (1 << 38) | SPFEI_FLAGCHECK, which is (1 << 30) | (1 << 33).
        assert_eq!(interest(&[SPEI_RECOGNITION.0]), (1 << 38) | (1 << 30) | (1 << 33));
    }

    #[test]
    fn messages_are_as_the_page_reads_them() {
        let heard: serde_json::Value = serde_json::from_str(&message(3, Event::Heard, Some("open maps"))).unwrap();
        assert_eq!(heard, serde_json::json!({ "type": "assistant", "id": 3, "event": "heard", "text": "open maps" }));
        assert!(message(1, Event::NoMicrophone, None).contains("\"noMicrophone\""));
    }

    #[test]
    fn a_pc_that_cant_listen_says_so_and_goes_on() {
        // (Wine has no recogniser; a PC may have no microphone.) Whatever it is, each request is answered.
        let settings = Arc::new(SharedSettings::new(crate::settings::Settings::default()));
        let assistant = Assistant::start(settings);
        for id in [1, 2] {
            assistant.ask(Command::Listen { id, phrases: vec!["open maps".into()], cities: vec!["berlin".into()] });
            let told = assistant.messages.recv_timeout(Duration::from_secs(20)).unwrap();
            assert!(told.contains(&format!("\"id\":{id}")), "{told}");
            assistant.ask(Command::Stop);
            while assistant.messages.recv_timeout(Duration::from_millis(300)).is_ok() {}
        }
        let _ = microphones();
    }
}
