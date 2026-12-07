//! Reads the next songs from the Spotify desktop app's queue panel.
//!
//! Windows' media controls only name the song that is playing, and Spotify's web API wants a
//! sign-in and a Premium developer account. The desktop app, however, publishes its window to
//! Windows UI Automation (the accessibility tree), and the queue panel is a list there. We read
//! titles and artists from it: no screenshot, no network, no login.
//!
//! The queue's data grids hold song rows and artist links. The reader only opens a named queue
//! button in the player bar, and reads the grids when the queue tab is already selected.

use std::{
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use super::queue_art;
use windows::{
    Win32::{
        System::{
            Com::{CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx},
            Variant::VARIANT,
        },
        UI::Accessibility::{
            CUIAutomation, IUIAutomation, IUIAutomationCacheRequest, IUIAutomationCondition, IUIAutomationElement,
            IUIAutomationSelectionItemPattern, IUIAutomationTogglePattern, ToggleState, ToggleState_Off, TreeScope,
            TreeScope_Children, TreeScope_Descendants, UIA_ClassNamePropertyId, UIA_ControlTypePropertyId,
            UIA_ButtonControlTypeId, UIA_DataGridControlTypeId, UIA_HyperlinkControlTypeId, UIA_NamePropertyId, UIA_SelectionItemPatternId,
            UIA_TabItemControlTypeId, UIA_TogglePatternId, UIA_TreeItemControlTypeId,
        },
    },
    core::{BSTR, Interface},
};

/// How many upcoming songs are sent.
pub const MAX_NEXT: usize = 5;

/// One song in the queue.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueItem {
    pub title: String,
    pub artists: Vec<String>,
    /// A cover picture's address, once one was found (see queue_art.rs).
    pub cover: Option<String>,
}

/// What the wallpaper draws: the song playing and the ones after it.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueState {
    pub now: Option<QueueItem>,
    pub next: Vec<QueueItem>,
}

static ENABLED: AtomicBool = AtomicBool::new(true);
const QUEUE_LABELS: &[&str] = &["queue", "play queue", "sıra", "çalma sırası", "kuyruk"];

pub fn set_enabled(on: bool) {
    ENABLED.store(on, Ordering::Relaxed);
}

/// Turns the grids found in Spotify's window into the queue.
///
/// The first grid holds exactly one row: the song playing. Every later grid is upcoming songs
/// ("next in queue", then "next from" the playlist). Anything else is not the queue panel, for
/// example a "recently played" list, and gives `None`.
pub fn assemble(grids: &[Vec<QueueItem>]) -> Option<QueueState> {
    let (first, rest) = grids.split_first()?;
    if first.len() != 1 {
        return None;
    }
    let next = rest.iter().flatten().filter(|item| !item.title.is_empty()).take(MAX_NEXT).cloned().collect();
    Some(QueueState { now: Some(first[0].clone()), next })
}

struct Reader {
    automation: IUIAutomation,
    grid: IUIAutomationCondition,
    /// A song row or an artist link: the two things read inside a grid, in one round trip.
    row_or_link: IUIAutomationCondition,
    /// Name and control type travel with the found elements, so reading them costs no more calls.
    cache: IUIAutomationCacheRequest,
    tab: IUIAutomationCondition,
    button: IUIAutomationCondition,
    window_class: IUIAutomationCondition,
}

fn condition(automation: &IUIAutomation, property: windows::Win32::UI::Accessibility::UIA_PROPERTY_ID, value: VARIANT) -> windows::core::Result<IUIAutomationCondition> {
    unsafe { automation.CreatePropertyCondition(property, &value) }
}

fn of_type(automation: &IUIAutomation, id: windows::Win32::UI::Accessibility::UIA_CONTROLTYPE_ID) -> windows::core::Result<IUIAutomationCondition> {
    condition(automation, UIA_ControlTypePropertyId, VARIANT::from(id.0))
}

fn all(element: &IUIAutomationElement, scope: TreeScope, condition: &IUIAutomationCondition) -> Vec<IUIAutomationElement> {
    let Ok(found) = (unsafe { element.FindAll(scope, condition) }) else {
        return Vec::new();
    };
    let count = unsafe { found.Length() }.unwrap_or(0);
    (0..count).filter_map(|i| unsafe { found.GetElement(i) }.ok()).collect()
}

fn name(element: &IUIAutomationElement) -> String {
    unsafe { element.CurrentName() }.map(|name| String::from_utf16_lossy(&name)).unwrap_or_default()
}

fn is_queue_label(name: &str) -> bool {
    let normalized = name.trim().replace('I', "ı").replace('İ', "i").to_lowercase();
    QUEUE_LABELS.contains(&normalized.as_str())
}

fn can_open_queue(label: &str, state: Option<ToggleState>) -> bool {
    is_queue_label(label) && state == Some(ToggleState_Off)
}

fn read_selected_queue(
    selected: bool,
    grids: impl FnOnce() -> Vec<Vec<QueueItem>>,
) -> Option<QueueState> {
    if selected { assemble(&grids()) } else { None }
}

impl Reader {
    fn new() -> windows::core::Result<Self> {
        let automation: IUIAutomation = unsafe { CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER) }?;
        let row = of_type(&automation, UIA_TreeItemControlTypeId)?;
        let link = of_type(&automation, UIA_HyperlinkControlTypeId)?;
        let cache = unsafe { automation.CreateCacheRequest() }?;
        unsafe {
            cache.AddProperty(UIA_NamePropertyId)?;
            cache.AddProperty(UIA_ControlTypePropertyId)?;
        }
        Ok(Self {
            grid: of_type(&automation, UIA_DataGridControlTypeId)?,
            row_or_link: unsafe { automation.CreateOrCondition(&row, &link) }?,
            cache,
            tab: of_type(&automation, UIA_TabItemControlTypeId)?,
            button: of_type(&automation, UIA_ButtonControlTypeId)?,
            window_class: condition(&automation, UIA_ClassNamePropertyId, VARIANT::from(BSTR::from("Chrome_WidgetWin_1")))?,
            automation,
        })
    }

    /// Spotify's own windows: the Chromium windows owned by the main Spotify process.
    fn windows(&self, pid: u32) -> Vec<IUIAutomationElement> {
        let Ok(root) = (unsafe { self.automation.GetRootElement() }) else {
            return Vec::new();
        };
        all(&root, TreeScope_Children, &self.window_class)
            .into_iter()
            .filter(|window| unsafe { window.CurrentProcessId() }.is_ok_and(|owner| owner as u32 == pid))
            .collect()
    }

    /// Titles and artists of every row, grid by grid, for the first rows only. One call per grid:
    /// the rows and the artist links come back together, in page order, with their names cached.
    fn grids(&self, window: &IUIAutomationElement) -> Vec<Vec<QueueItem>> {
        all(window, TreeScope_Descendants, &self.grid)
            .iter()
            .map(|grid| {
                let mut rows: Vec<QueueItem> = Vec::new();
                let Ok(found) = (unsafe { grid.FindAllBuildCache(TreeScope_Descendants, &self.row_or_link, &self.cache) }) else {
                    return rows;
                };
                let count = unsafe { found.Length() }.unwrap_or(0);
                for i in 0..count {
                    let Ok(element) = (unsafe { found.GetElement(i) }) else { continue };
                    let text = unsafe { element.CachedName() }.map(|name| String::from_utf16_lossy(&name)).unwrap_or_default();
                    if unsafe { element.CachedControlType() }.is_ok_and(|kind| kind == UIA_TreeItemControlTypeId) {
                        if rows.len() > MAX_NEXT {
                            break;
                        }
                        rows.push(QueueItem { title: text, ..Default::default() });
                    } else if let Some(row) = rows.last_mut()
                        && !text.is_empty()
                    {
                        row.artists.push(text);
                    }
                }
                rows
            })
            .filter(|rows| !rows.is_empty())
            .collect()
    }

    fn queue_tab(&self, window: &IUIAutomationElement) -> Option<IUIAutomationElement> {
        all(window, TreeScope_Descendants, &self.tab)
            .into_iter()
            .find(|tab| is_queue_label(&name(tab)))
    }

    /// Periodic reads leave the user's tab selection alone.
    fn read(&self, window: &IUIAutomationElement) -> Option<QueueState> {
        let tab = self.queue_tab(window)?;
        let pattern = unsafe { tab.GetCurrentPattern(UIA_SelectionItemPatternId) }.ok()?;
        let selection = pattern.cast::<IUIAutomationSelectionItemPattern>().ok()?;
        let selected = unsafe { selection.CurrentIsSelected() }.ok()?.as_bool();
        read_selected_queue(selected, || self.grids(window))
    }

    /// Opens only an identified, closed queue panel. Rendering can finish on a later poll.
    fn open_panel(&self, window: &IUIAutomationElement) -> bool {
        if self.queue_tab(window).is_some() {
            return false;
        }
        let Ok(rect) = (unsafe { window.CurrentBoundingRectangle() }) else {
            return false;
        };
        let bar_top = rect.bottom - (rect.bottom - rect.top) / 7;
        let queue = all(window, TreeScope_Descendants, &self.button)
            .into_iter()
            .find(|button| {
                is_queue_label(&name(button))
                    && unsafe { button.CurrentBoundingRectangle() }.is_ok_and(|at| {
                        at.top >= bar_top && at.bottom <= rect.bottom && at.bottom > at.top && at.right > at.left
                    })
            });
        let Some(button) = queue else { return false };
        let toggle = unsafe { button.GetCurrentPattern(UIA_TogglePatternId) }
            .and_then(|pattern| pattern.cast::<IUIAutomationTogglePattern>());
        let Ok(toggle) = toggle else { return false };
        can_open_queue(&name(&button), unsafe { toggle.CurrentToggleState() }.ok())
            && unsafe { toggle.Toggle() }.is_ok()
    }
}

/// How often the window title is looked at (one cheap call).
const POLL: Duration = Duration::from_millis(1000);
/// A full read of the queue at least this often, to catch songs added or removed by hand.
const REFRESH: Duration = Duration::from_secs(30);

#[derive(Debug, PartialEq, Eq)]
enum PollTarget {
    Paused,
    Clear,
    Spotify(u32),
}

fn poll_target(enabled: bool, paused: bool, spotify_pid: impl FnOnce() -> Option<u32>) -> PollTarget {
    if !enabled {
        PollTarget::Clear
    } else if paused {
        PollTarget::Paused
    } else {
        spotify_pid().map_or(PollTarget::Clear, PollTarget::Spotify)
    }
}

fn update_queue(last: &mut QueueState, next: Option<QueueState>, emit: &mut impl FnMut(&QueueState)) {
    if let Some(next) = next
        && *last != next
    {
        *last = next;
        emit(last);
    }
}

/// Reads the queue until `keep_going` says stop, calling `emit` whenever it changes.
fn run(reader: &Reader, mut emit: impl FnMut(&QueueState), keep_going: impl Fn() -> bool) {
    let mut last = QueueState::default();
    // A successful open or read ends auto-opening for this Spotify process.
    let mut open_tries: (u32, u8) = (0, 0);
    let mut title = String::new();
    // The list can settle after the title changes or the panel opens. Otherwise read every 30 s.
    let mut due: Vec<Instant> = Vec::new();
    let mut last_read = Instant::now() - REFRESH;
    while keep_going() {
        thread::sleep(POLL);
        let target = poll_target(ENABLED.load(Ordering::Relaxed), crate::power::occlusion::is_paused(), || {
            crate::audio::capture::pick_spotify_pid(&crate::audio::capture::list_processes())
        });
        let pid = match target {
            PollTarget::Paused => {
                last_read = Instant::now() - REFRESH;
                continue;
            }
            PollTarget::Clear => {
                update_queue(&mut last, Some(QueueState::default()), &mut emit);
                title.clear();
                due.clear();
                last_read = Instant::now() - REFRESH;
                continue;
            }
            PollTarget::Spotify(pid) => pid,
        };
        let windows = reader.windows(pid);
        let Some(window) = windows.first() else { continue };
        let now_title = name(window);
        if now_title != title {
            title = now_title;
            due = vec![Instant::now() + Duration::from_millis(700), Instant::now() + Duration::from_secs(3)];
        }
        let scheduled = due.iter().any(|at| *at <= Instant::now());
        if !scheduled && last_read.elapsed() < REFRESH {
            continue;
        }
        due.retain(|at| *at > Instant::now());
        last_read = Instant::now();
        if open_tries.0 != pid {
            open_tries = (pid, 0);
        }
        let found = windows.iter().find_map(|window| reader.read(window));
        if found.is_some() {
            open_tries.1 = 2;
        } else if open_tries.1 < 2 {
            open_tries.1 += 1;
            if windows.iter().any(|window| reader.open_panel(window)) {
                open_tries.1 = 2;
                due.push(Instant::now() + Duration::from_millis(700));
                due.push(Instant::now() + Duration::from_secs(3));
            }
        }
        update_queue(&mut last, found, &mut emit);
    }
}

/// The first artist, which is what a cover is looked up by.
fn lead(item: &QueueItem) -> &str {
    item.artists.first().map_or("", String::as_str)
}

/// Sends the queue to the wallpaper, with the covers found so far.
fn publish(app: &AppHandle, shared: &Mutex<QueueState>) {
    let current = shared.lock().unwrap_or_else(PoisonError::into_inner);
    let mut state = current.clone();
    for item in state.next.iter_mut() {
        if let Some(Some(cover)) = queue_art::cached(&item.title, lead(item)) {
            item.cover = Some(cover);
        }
    }
    let _ = app.emit("queue-update", &state);
}

enum CoverWork {
    Idle,
    Running,
    Requested,
}

struct CoverJob<'a> {
    work: &'a Mutex<CoverWork>,
    active: bool,
}

impl<'a> CoverJob<'a> {
    fn request(work: &'a Mutex<CoverWork>) -> Option<Self> {
        let mut state = work.lock().unwrap_or_else(PoisonError::into_inner);
        if matches!(*state, CoverWork::Idle) {
            *state = CoverWork::Running;
            Some(Self { work, active: true })
        } else {
            *state = CoverWork::Requested;
            None
        }
    }

    // Check for work requested during this pass and release ownership under the same lock.
    fn repeat_or_release(&mut self) -> bool {
        let mut state = self.work.lock().unwrap_or_else(PoisonError::into_inner);
        if matches!(*state, CoverWork::Requested) {
            *state = CoverWork::Running;
            true
        } else {
            *state = CoverWork::Idle;
            self.active = false;
            false
        }
    }
}

impl Drop for CoverJob<'_> {
    fn drop(&mut self) {
        if self.active {
            *self.work.lock().unwrap_or_else(PoisonError::into_inner) = CoverWork::Idle;
        }
    }
}

/// Looks up the covers not looked up before, one song after another, and sends the queue again
/// each time one turns up. Only one such task runs at a time.
fn fetch_covers(app: &AppHandle, shared: &Arc<Mutex<QueueState>>) {
    static WORK: Mutex<CoverWork> = Mutex::new(CoverWork::Idle);
    if !queue_art::enabled() {
        return;
    }
    let Some(mut job) = CoverJob::request(&WORK) else { return };
    let (app, shared) = (app.clone(), Arc::clone(shared));
    tauri::async_runtime::spawn(async move {
        let Some(client) = queue_art::client() else { return };
        loop {
            while queue_art::enabled() {
                let wanted = shared
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .next
                    .iter()
                    .find(|item| !lead(item).is_empty() && queue_art::cached(&item.title, lead(item)).is_none())
                    .map(|item| (item.title.clone(), lead(item).to_string()));
                let Some((title, artist)) = wanted else { break };
                // A failed request is not remembered; stop until the next change.
                match queue_art::lookup(&client, &title, &artist).await {
                    Some(_) => publish(&app, &shared),
                    None if queue_art::cached(&title, &artist).is_none() => break,
                    None => {}
                }
            }
            if !job.repeat_or_release() {
                break;
            }
        }
    });
}

/// Background thread: reads the queue while Spotify runs and the wallpaper is visible.
pub fn start(app: AppHandle) {
    let spawned = thread::Builder::new().name("spotify-queue".into()).spawn(move || {
        let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        let shared = Arc::new(Mutex::new(QueueState::default()));
        match Reader::new() {
            Ok(reader) => run(
                &reader,
                |state| {
                    *shared.lock().unwrap_or_else(PoisonError::into_inner) = state.clone();
                    publish(&app, &shared);
                    fetch_covers(&app, &shared);
                },
                || true,
            ),
            Err(err) => log::warn!("Queue reading is unavailable ({err})"),
        }
    });
    if let Err(err) = spawned {
        log::warn!("Could not start the queue reader ({err})");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::UI::Accessibility::{ToggleState_Indeterminate, ToggleState_On};

    fn item(title: &str, artists: &[&str]) -> QueueItem {
        QueueItem { title: title.into(), artists: artists.iter().map(|a| a.to_string()).collect(), cover: None }
    }

    #[test]
    fn only_named_queue_controls_with_known_off_state_can_open() {
        for label in ["Queue", " PLAY QUEUE ", "Sıra", "ÇALMA SIRASI", "Kuyruk"] {
            assert!(can_open_queue(label, Some(ToggleState_Off)), "{label}");
            for state in [None, Some(ToggleState_Indeterminate), Some(ToggleState_On)] {
                assert!(!can_open_queue(label, state), "{label}");
            }
        }
        for label in ["", "Shuffle", "Smart Shuffle", "Repeat", "Add to Liked Songs", "Lyrics",
            "Recently played", "Add to queue", "Karıştır", "Tekrarla", "Sıraya ekle"]
        {
            assert!(!can_open_queue(label, Some(ToggleState_Off)), "{label}");
        }
    }

    #[test]
    fn skips_the_grid_read_when_the_queue_tab_is_not_selected() {
        assert_eq!(read_selected_queue(false, || panic!("queue is not selected")), None);
        assert!(read_selected_queue(true, || vec![vec![item("Playing", &[])]]).is_some());
    }

    #[test]
    fn pause_and_unavailable_reads_keep_the_queue_until_disabled_or_spotify_exits() {
        let queue = assemble(&[vec![item("Playing", &[])], vec![item("Next", &[])]]).unwrap();
        for cleared in [poll_target(false, true, || panic!("disabled")), poll_target(true, false, || None)] {
            let mut last = queue.clone();
            let mut events = Vec::new();
            let mut emit = |state: &QueueState| events.push(state.clone());
            assert_eq!(poll_target(true, true, || panic!("paused")), PollTarget::Paused);
            assert_eq!(poll_target(true, false, || Some(1)), PollTarget::Spotify(1));
            update_queue(&mut last, None, &mut emit);
            update_queue(&mut last, Some(queue.clone()), &mut emit);
            assert_eq!(last, queue);
            assert_eq!(cleared, PollTarget::Clear);
            update_queue(&mut last, Some(QueueState::default()), &mut emit);
            assert_eq!(events, [QueueState::default()]);
        }
    }

    #[test]
    fn cover_work_requested_at_the_end_of_a_pass_is_claimed_before_releasing() {
        let work = Mutex::new(CoverWork::Idle);
        let mut job = CoverJob::request(&work).unwrap();
        // The first pass found nothing and a queue update arrived before it released ownership.
        assert!(CoverJob::request(&work).is_none());
        assert!(job.repeat_or_release());
        assert!(!job.repeat_or_release());
        let next = CoverJob::request(&work).unwrap();
        drop(job);
        assert!(CoverJob::request(&work).is_none(), "the old job cannot release the new owner");
        drop(next);
        assert!(CoverJob::request(&work).is_some());
    }

    #[test]
    fn a_panicked_cover_worker_releases_ownership() {
        let work = Mutex::new(CoverWork::Idle);
        assert!(std::panic::catch_unwind(|| {
            let _job = CoverJob::request(&work).unwrap();
            panic!("simulated worker failure");
        }).is_err());
        assert!(CoverJob::request(&work).is_some());
    }

    #[test]
    fn first_grid_is_now_the_rest_is_next() {
        let grids = vec![vec![item("A", &["x"])], vec![item("B", &["y"]), item("C", &["z", "w"])], vec![item("D", &[])]];
        let state = assemble(&grids).unwrap();
        assert_eq!(state.now.unwrap().title, "A");
        assert_eq!(state.next.iter().map(|i| i.title.as_str()).collect::<Vec<_>>(), ["B", "C", "D"]);
        assert_eq!(state.next[1].artists, ["z", "w"]);
    }

    #[test]
    fn only_five_upcoming_songs() {
        let many: Vec<QueueItem> = (0..9).map(|i| item(&format!("T{i}"), &[])).collect();
        let state = assemble(&[vec![item("A", &[])], many]).unwrap();
        assert_eq!(state.next.len(), MAX_NEXT);
        assert_eq!(state.next[0].title, "T0");
    }

    #[test]
    fn a_list_that_is_not_the_queue_is_ignored() {
        let recent: Vec<QueueItem> = (0..4).map(|i| item(&format!("R{i}"), &[])).collect();
        assert_eq!(assemble(&[recent]), None);
        assert_eq!(assemble(&[]), None);
    }

    #[test]
    fn an_empty_queue_still_names_the_song_playing() {
        let state = assemble(&[vec![item("A", &["x"])]]).unwrap();
        assert!(state.next.is_empty());
        assert_eq!(state.now.unwrap().title, "A");
    }

    #[test]
    fn untitled_rows_are_dropped() {
        let state = assemble(&[vec![item("A", &[])], vec![item("", &[]), item("B", &[])]]).unwrap();
        assert_eq!(state.next.len(), 1);
    }

    /// Watches the queue for a while and prints every change: `cargo test live_watch -- --ignored --nocapture`
    /// (set QUEUE_WATCH_SECS, default 60). Leave Spotify minimized to see that it still updates.
    #[test]
    #[ignore]
    fn live_watch_queue() {
        let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        let reader = Reader::new().unwrap();
        let secs: u64 = std::env::var("QUEUE_WATCH_SECS").ok().and_then(|v| v.parse().ok()).unwrap_or(60);
        let until = Instant::now() + Duration::from_secs(secs);
        let started = Instant::now();
        run(
            &reader,
            |state| {
                let next: Vec<&str> = state.next.iter().map(|i| i.title.as_str()).collect();
                println!("[{:>3}s] now={:?} next={next:?}", started.elapsed().as_secs(), state.now.as_ref().map(|i| &i.title));
            },
            || Instant::now() < until,
        );
    }

    /// Live check against a running Spotify: `cargo test -- --ignored live_queue --nocapture`.
    #[test]
    #[ignore]
    fn live_queue_spotify() {
        let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        let reader = Reader::new().unwrap();
        let pid = crate::audio::capture::pick_spotify_pid(&crate::audio::capture::list_processes()).expect("Spotify is not running");
        for window in reader.windows(pid) {
            let found = reader.read(&window).or_else(|| {
                if reader.open_panel(&window) {
                    thread::sleep(POLL);
                }
                reader.read(&window)
            });
            let started = Instant::now();
            for _ in 0..10 {
                reader.read(&window);
            }
            println!("ten reads: {:?}", started.elapsed());
            println!("window: {found:?}");
        }
    }
}
