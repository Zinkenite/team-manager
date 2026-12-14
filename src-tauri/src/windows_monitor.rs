use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct ForegroundWindowInfo {
    pub pid: u32,
    pub exe_name: String,
    pub exe_path: String,
    pub window_title: String,
}

#[derive(Debug, Clone)]
pub struct ProcessDetails {
    pub command_line: Option<String>,
    pub current_dir: Option<String>,
    pub parent_pid: Option<u32>,
}

/// Detects whether an executable name belongs to Godot Engine.
pub fn is_godot_exe(exe_name: &str) -> bool {
    let lower = exe_name.to_ascii_lowercase();
    lower.starts_with("godot") && lower.ends_with(".exe")
}

/// Determines whether a Godot window is a playtest/game run (F5/F6 or debug launch)
/// vs. the Godot Editor itself.
pub fn is_godot_playtest(
    command_line: Option<&str>,
    window_title: &str,
    inherited_from_parent: bool,
) -> bool {
    if let Some(cmd) = command_line {
        let args = split_windows_args(cmd);
        let mut saw_explicit_playtest_flag = false;
        for arg in args.iter().skip(1) {
            let lower = arg.trim_matches('"').to_ascii_lowercase();
            if lower == "-e" || lower == "--editor" {
                return false;
            }
            if lower == "--remote-debug"
                || lower.starts_with("--remote-debug=")
                || lower == "--editor-pid"
                || lower.starts_with("--editor-pid=")
                || lower == "--debug-collisions"
                || lower == "--debug-navigation"
                || lower == "--debug-paths"
                || lower == "--debug-canvas-item-redraw"
                || lower.ends_with(".tscn")
                || lower.ends_with(".scn")
            {
                saw_explicit_playtest_flag = true;
            }
        }
        if saw_explicit_playtest_flag {
            return true;
        }
    }

    if window_title.contains("(DEBUG)") {
        return true;
    }

    let trimmed_title = window_title.trim();
    if trimmed_title.ends_with("- Godot Engine") || trimmed_title == "Godot Engine" {
        return false;
    }

    inherited_from_parent
}

/// Detects whether an executable name belongs to Blender.
pub fn is_blender_exe(exe_name: &str) -> bool {
    let lower = exe_name.to_ascii_lowercase();
    lower == "blender.exe" || (lower.starts_with("blender") && lower.ends_with(".exe"))
}

/// Extracts the Godot project directory from a process command line and/or working directory
/// without requiring any Godot editor plugin.
pub fn extract_godot_project_path(
    command_line: Option<&str>,
    current_dir: Option<&str>,
) -> Option<PathBuf> {
    if let Some(cmd) = command_line {
        let args = split_windows_args(cmd);

        // Skip argv[0] (the godot executable itself)
        let mut i = 1;
        while i < args.len() {
            let arg = args[i].as_str();

            // `--path <dir>` or `-p <dir>`
            if arg == "--path" || arg == "-p" {
                if let Some(next) = args.get(i + 1) {
                    let candidate = PathBuf::from(next);
                    if candidate.join("project.godot").exists() || candidate.exists() {
                        return Some(candidate);
                    }
                }
                i += 2;
                continue;
            }

            // `--path=<dir>`
            if let Some(val) = arg.strip_prefix("--path=") {
                let candidate = PathBuf::from(val.trim_matches('"'));
                if candidate.exists() {
                    return Some(candidate);
                }
            }

            // Direct path to a `project.godot` file
            if arg.to_ascii_lowercase().ends_with("project.godot") {
                let p = PathBuf::from(arg);
                if let Some(parent) = p.parent() {
                    if parent.exists() {
                        return Some(parent.to_path_buf());
                    }
                }
            }

            i += 1;
        }
    }

    // Fallback: check process working directory for project.godot
    if let Some(cwd) = current_dir {
        let p = Path::new(cwd);
        if p.join("project.godot").exists() {
            return Some(p.to_path_buf());
        }
    }

    None
}

/// Splits a Windows command-line string respecting double-quoted segments.
pub fn split_windows_args(cmd: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;

    for ch in cmd.chars() {
        match ch {
            '"' => {
                in_quotes = !in_quotes;
            }
            c if c.is_whitespace() && !in_quotes => {
                if !current.is_empty() {
                    args.push(std::mem::take(&mut current));
                }
            }
            c => current.push(c),
        }
    }
    if !current.is_empty() {
        args.push(current);
    }
    args
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::sync::{Mutex, OnceLock};
    use std::time::Instant;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::Diagnostics::Debug::ReadProcessMemory;
    use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryA};
    use windows_sys::Win32::System::SystemInformation::GetTickCount;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_INFORMATION,
        PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_VM_READ,
    };
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
    };

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct XInputGamepad {
        w_buttons: u16,
        b_left_trigger: u8,
        b_right_trigger: u8,
        s_thumb_lx: i16,
        s_thumb_ly: i16,
        s_thumb_rx: i16,
        s_thumb_ry: i16,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct XInputState {
        dw_packet_number: u32,
        gamepad: XInputGamepad,
    }

    type XInputGetStateFn = unsafe extern "system" fn(u32, *mut XInputState) -> u32;

    fn load_xinput_get_state() -> Option<XInputGetStateFn> {
        static FN_PTR: OnceLock<Option<XInputGetStateFn>> = OnceLock::new();
        *FN_PTR.get_or_init(|| unsafe {
            for dll in [b"xinput1_4.dll\0".as_slice(), b"xinput9_1_0.dll\0".as_slice()] {
                let module = LoadLibraryA(dll.as_ptr());
                if !module.is_null() {
                    if let Some(proc) = GetProcAddress(module, b"XInputGetState\0".as_ptr()) {
                        return Some(std::mem::transmute::<_, XInputGetStateFn>(proc));
                    }
                }
            }
            None
        })
    }

    fn poll_gamepad_idle_seconds() -> Option<u64> {
        struct GamepadTracker {
            last_packets: [u32; 4],
            initialized: [bool; 4],
            last_activity: Option<Instant>,
        }
        static TRACKER: OnceLock<Mutex<GamepadTracker>> = OnceLock::new();
        let xinput = load_xinput_get_state()?;

        let mutex = TRACKER.get_or_init(|| {
            Mutex::new(GamepadTracker {
                last_packets: [0; 4],
                initialized: [false; 4],
                last_activity: None,
            })
        });
        let mut guard = mutex.lock().ok()?;
        let mut any_changed = false;

        for idx in 0..4u32 {
            let mut state = XInputState::default();
            let res = unsafe { xinput(idx, &mut state) };
            if res == 0 {
                let i = idx as usize;
                if guard.initialized[i] && state.dw_packet_number != guard.last_packets[i] {
                    any_changed = true;
                }
                guard.last_packets[i] = state.dw_packet_number;
                guard.initialized[i] = true;
            } else {
                guard.initialized[idx as usize] = false;
            }
        }

        if any_changed {
            guard.last_activity = Some(Instant::now());
        }
        guard.last_activity.map(|t| t.elapsed().as_secs())
    }

    #[repr(C)]
    struct ProcessBasicInformation {
        reserved1: *mut c_void,
        peb_base_address: usize,
        reserved2: [*mut c_void; 2],
        unique_process_id: usize,
        reserved3: *mut c_void,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct UnicodeString64 {
        length: u16,
        maximum_length: u16,
        _pad: u32,
        buffer: usize,
    }

    #[link(name = "ntdll")]
    extern "system" {
        fn NtQueryInformationProcess(
            process_handle: HANDLE,
            process_information_class: u32,
            process_information: *mut c_void,
            process_information_length: u32,
            return_length: *mut u32,
        ) -> i32;
    }

    pub fn get_idle_seconds() -> u64 {
        let kb_mouse_idle = unsafe {
            let mut lii = LASTINPUTINFO {
                cbSize: size_of::<LASTINPUTINFO>() as u32,
                dwTime: 0,
            };
            if GetLastInputInfo(&mut lii) == 0 {
                0
            } else {
                let now = GetTickCount();
                let elapsed_ms = now.wrapping_sub(lii.dwTime);
                (elapsed_ms / 1000) as u64
            }
        };

        if let Some(pad_idle) = poll_gamepad_idle_seconds() {
            kb_mouse_idle.min(pad_idle)
        } else {
            kb_mouse_idle
        }
    }

    pub fn get_foreground_window() -> Option<ForegroundWindowInfo> {
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_null() {
                return None;
            }

            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);
            if pid == 0 {
                return None;
            }

            let title_len = GetWindowTextLengthW(hwnd);
            let window_title = if title_len > 0 {
                let mut buf = vec![0u16; (title_len + 1) as usize];
                let copied = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
                String::from_utf16_lossy(&buf[..copied.max(0) as usize])
            } else {
                String::new()
            };

            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle.is_null() {
                return None;
            }

            let mut path_buf = vec![0u16; 1024];
            let mut size = path_buf.len() as u32;
            let ok = QueryFullProcessImageNameW(handle, 0, path_buf.as_mut_ptr(), &mut size);
            CloseHandle(handle);

            if ok == 0 || size == 0 {
                return None;
            }

            let exe_path = String::from_utf16_lossy(&path_buf[..size as usize]);
            let exe_name = Path::new(&exe_path)
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default();

            Some(ForegroundWindowInfo {
                pid,
                exe_name,
                exe_path,
                window_title,
            })
        }
    }

    unsafe fn read_remote_unicode_string(handle: HANDLE, addr: usize) -> Option<String> {
        let mut us = UnicodeString64 {
            length: 0,
            maximum_length: 0,
            _pad: 0,
            buffer: 0,
        };
        let mut bytes_read: usize = 0;
        if ReadProcessMemory(
            handle,
            addr as *const c_void,
            &mut us as *mut _ as *mut c_void,
            size_of::<UnicodeString64>(),
            &mut bytes_read,
        ) == 0
        {
            return None;
        }
        if us.length == 0 || us.buffer == 0 || us.length > 32768 {
            return None;
        }

        let wide_len = (us.length / 2) as usize;
        let mut wide = vec![0u16; wide_len];
        if ReadProcessMemory(
            handle,
            us.buffer as *const c_void,
            wide.as_mut_ptr() as *mut c_void,
            us.length as usize,
            &mut bytes_read,
        ) == 0
        {
            return None;
        }

        Some(String::from_utf16_lossy(&wide))
    }

    /// Reads the target process's command line and current working directory directly from its
    /// PEB on 64-bit Windows without spawning external commands.
    pub fn get_process_details(pid: u32) -> ProcessDetails {
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, 0, pid);
            if handle.is_null() {
                return ProcessDetails {
                    command_line: None,
                    current_dir: None,
                    parent_pid: None,
                };
            }

            let mut pbi = ProcessBasicInformation {
                reserved1: std::ptr::null_mut(),
                peb_base_address: 0,
                reserved2: [std::ptr::null_mut(); 2],
                unique_process_id: 0,
                reserved3: std::ptr::null_mut(),
            };
            let mut ret_len: u32 = 0;
            let status = NtQueryInformationProcess(
                handle,
                0, // ProcessBasicInformation
                &mut pbi as *mut _ as *mut c_void,
                size_of::<ProcessBasicInformation>() as u32,
                &mut ret_len,
            );

            let parent_pid = if status == 0 && !pbi.reserved3.is_null() {
                Some(pbi.reserved3 as usize as u32)
            } else {
                None
            };

            if status != 0 || pbi.peb_base_address == 0 {
                CloseHandle(handle);
                return ProcessDetails {
                    command_line: None,
                    current_dir: None,
                    parent_pid,
                };
            }

            // On x64 Windows: PEB + 0x20 = ProcessParameters (PRTL_USER_PROCESS_PARAMETERS)
            let mut proc_params_addr: usize = 0;
            let mut bytes_read: usize = 0;
            let ok = ReadProcessMemory(
                handle,
                (pbi.peb_base_address + 0x20) as *const c_void,
                &mut proc_params_addr as *mut _ as *mut c_void,
                size_of::<usize>(),
                &mut bytes_read,
            );

            if ok == 0 || proc_params_addr == 0 {
                CloseHandle(handle);
                return ProcessDetails {
                    command_line: None,
                    current_dir: None,
                    parent_pid,
                };
            }

            // RTL_USER_PROCESS_PARAMETERS offsets on x64 Windows:
            // +0x38 CurrentDirectory.DosPath (UNICODE_STRING)
            // +0x70 CommandLine (UNICODE_STRING)
            let current_dir = read_remote_unicode_string(handle, proc_params_addr + 0x38);
            let command_line = read_remote_unicode_string(handle, proc_params_addr + 0x70);

            CloseHandle(handle);
            ProcessDetails {
                command_line,
                current_dir,
                parent_pid,
            }
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;

    pub fn get_idle_seconds() -> u64 {
        0
    }

    pub fn get_foreground_window() -> Option<ForegroundWindowInfo> {
        None
    }

    pub fn get_process_details(_pid: u32) -> ProcessDetails {
        ProcessDetails {
            command_line: None,
            current_dir: None,
            parent_pid: None,
        }
    }
}

pub use platform::{get_foreground_window, get_idle_seconds, get_process_details};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_godot_path_flag() {
        let tmp = std::env::temp_dir().join(format!("hacktrack_godot_test_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        std::fs::write(tmp.join("project.godot"), "[application]\nconfig/name=\"SampleProject\"\n").unwrap();

        let cmd = format!(
            "\"C:\\Godot\\Godot_v4.3.exe\" --path \"{}\" --editor",
            tmp.to_string_lossy()
        );
        let found = extract_godot_project_path(Some(&cmd), None);
        assert_eq!(found, Some(tmp.clone()));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn detects_supported_executables() {
        assert!(is_godot_exe("Godot_v4.3-stable_win64.exe"));
        assert!(is_godot_exe("godot.exe"));
        assert!(is_blender_exe("blender.exe"));
        assert!(!is_godot_exe("chrome.exe"));
        assert!(!is_blender_exe("code.exe"));
    }

    #[test]
    fn distinguishes_godot_editor_from_playtest() {
        assert!(!is_godot_playtest(
            Some("\"C:\\Godot\\Godot_v4.3.exe\" --path \"C:\\proj\" --editor"),
            "main.tscn - MyGame - Godot Engine",
            false
        ));
        assert!(is_godot_playtest(
            Some("\"C:\\Godot\\Godot_v4.3.exe\" --path \"C:\\proj\" --remote-debug tcp://127.0.0.1:6007 --editor-pid 1234"),
            "MyGame (DEBUG)",
            true
        ));
        assert!(is_godot_playtest(
            Some("\"C:\\Godot\\Godot_v4.3.exe\" res://scenes/level.tscn"),
            "MyGame (DEBUG)",
            false
        ));
        assert!(is_godot_playtest(None, "MyGame Window", true));
        assert!(!is_godot_playtest(None, "Scene - Godot Engine", true));
    }
}
