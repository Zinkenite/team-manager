use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use crate::models::{GitCommitEntry, GitFileChange, GitRepoStatus, LocalGitIdentity};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn git_cmd(cwd: &Path, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new("git");
    cmd.current_dir(cwd)
        .arg("-c")
        .arg("core.quotepath=false")
        .args(args);

    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd.output().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "Git is not installed or not in PATH. Install Git for Windows to use the GitHub tab."
                .to_string()
        } else {
            format!("Failed to execute git: {e}")
        }
    })?;

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();

    if output.status.success() {
        Ok(stdout)
    } else {
        let msg = if !stderr.trim().is_empty() {
            stderr.trim().to_string()
        } else if !stdout.trim().is_empty() {
            stdout.trim().to_string()
        } else {
            format!("git {} failed with status {}", args.join(" "), output.status)
        };
        Err(msg)
    }
}

fn ensure_repo_root(local_path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(local_path.trim());
    if !path.exists() {
        return Err(format!("Folder does not exist: {}", local_path));
    }
    let root = git_cmd(&path, &["rev-parse", "--show-toplevel"])?;
    Ok(PathBuf::from(root.trim()))
}

pub fn get_repo_status(local_path: &str) -> Result<GitRepoStatus, String> {
    let root = ensure_repo_root(local_path)?;

    let branch = git_cmd(&root, &["rev-parse", "--abbrev-ref", "HEAD"])
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "main".to_string());

    let branches_raw = git_cmd(&root, &["branch", "--format=%(refname:short)"]).unwrap_or_default();
    let mut branches: Vec<String> = branches_raw
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect();
    if !branches.contains(&branch) && !branch.is_empty() && branch != "HEAD" {
        branches.insert(0, branch.clone());
    }

    let remote_url = git_cmd(&root, &["remote", "get-url", "origin"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let has_remote = remote_url.is_some();

    let mut ahead: u32 = 0;
    let mut behind: u32 = 0;
    if let Ok(counts) = git_cmd(&root, &["rev-list", "--left-right", "--count", "@{u}...HEAD"]) {
        let parts: Vec<&str> = counts.split_whitespace().collect();
        if parts.len() == 2 {
            behind = parts[0].parse().unwrap_or(0);
            ahead = parts[1].parse().unwrap_or(0);
        }
    }

    let porcelain = git_cmd(&root, &["status", "--porcelain=v1", "-uall"])?;
    let mut changes: Vec<GitFileChange> = Vec::new();
    let mut conflicted_files: Vec<String> = Vec::new();

    for line in porcelain.lines() {
        if line.len() < 4 {
            continue;
        }
        let bytes = line.as_bytes();
        let x = bytes[0] as char;
        let y = bytes[1] as char;
        let raw_path = line[3..].trim();
        // Handle renames "old -> new"
        let file_path = if let Some((_, new_p)) = raw_path.split_once(" -> ") {
            new_p.trim_matches('"').to_string()
        } else {
            raw_path.trim_matches('"').to_string()
        };

        let is_conflict = matches!(
            (x, y),
            ('U', _) | (_, 'U') | ('A', 'A') | ('D', 'D')
        );
        if is_conflict {
            conflicted_files.push(file_path.clone());
        }

        let status = if is_conflict {
            "U"
        } else if x == '?' && y == '?' {
            "?"
        } else if x == 'D' || y == 'D' {
            "D"
        } else if x == 'R' || y == 'R' {
            "R"
        } else if x == 'A' || y == 'A' {
            "A"
        } else {
            "M"
        };

        let staged = x != ' ' && x != '?';
        let full_file = root.join(&file_path);
        let size_bytes = fs::metadata(&full_file).map(|m| m.len()).unwrap_or(0);

        changes.push(GitFileChange {
            path: file_path,
            status: status.to_string(),
            size_bytes,
            staged,
        });
    }

    Ok(GitRepoStatus {
        local_path: root.to_string_lossy().to_string(),
        branch,
        branches,
        remote_url,
        has_remote,
        ahead,
        behind,
        has_conflicts: !conflicted_files.is_empty(),
        conflicted_files,
        changes,
    })
}

pub fn get_commit_log(local_path: &str, limit: u32) -> Result<Vec<GitCommitEntry>, String> {
    let root = ensure_repo_root(local_path)?;
    let clamped = limit.clamp(5, 200);

    let unpushed_set: HashSet<String> = git_cmd(&root, &["rev-list", "@{u}..HEAD"])
        .unwrap_or_default()
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect();

    let limit_arg = format!("-n{clamped}");
    let raw = git_cmd(
        &root,
        &[
            "log",
            &limit_arg,
            "--pretty=format:COMMIT_START%x1f%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s%x1f%b%x1e",
            "--numstat",
        ],
    )?;

    let mut entries: Vec<GitCommitEntry> = Vec::new();

    for block in raw.split("COMMIT_START\x1f") {
        let trimmed = block.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Some((header, stats_part)) = block.split_once('\x1e') else {
            continue;
        };
        let fields: Vec<&str> = header.split('\x1f').collect();
        if fields.len() < 6 {
            continue;
        }
        let hash = fields[0].trim().to_string();
        let short_hash = fields[1].trim().to_string();
        let author_name = fields[2].trim().to_string();
        let author_email = fields[3].trim().to_string();
        let date_iso = fields[4].trim().to_string();
        let subject = fields[5].trim().to_string();
        let body = fields.get(6).map(|s| s.trim().to_string()).unwrap_or_default();

        let mut insertions: u32 = 0;
        let mut deletions: u32 = 0;
        let mut files: Vec<String> = Vec::new();

        for stat_line in stats_part.lines() {
            let l = stat_line.trim();
            if l.is_empty() {
                continue;
            }
            let parts: Vec<&str> = l.splitn(3, '\t').collect();
            if parts.len() == 3 {
                if let Ok(ins) = parts[0].parse::<u32>() {
                    insertions = insertions.saturating_add(ins);
                }
                if let Ok(del) = parts[1].parse::<u32>() {
                    deletions = deletions.saturating_add(del);
                }
                files.push(parts[2].trim().to_string());
            }
        }

        let is_local_unpushed = unpushed_set.contains(&hash);
        entries.push(GitCommitEntry {
            hash,
            short_hash,
            author_name,
            author_email,
            date_iso,
            subject,
            body,
            is_local_unpushed,
            files_changed: files.len() as u32,
            insertions,
            deletions,
            files,
        });
    }

    Ok(entries)
}

pub fn fetch_repo(local_path: &str) -> Result<String, String> {
    let root = ensure_repo_root(local_path)?;
    git_cmd(&root, &["fetch", "--prune"])?;
    Ok("Fetched latest remote changes".to_string())
}

pub fn pull_repo(local_path: &str, stash_first: bool) -> Result<String, String> {
    let root = ensure_repo_root(local_path)?;

    if stash_first {
        let stash_out = git_cmd(&root, &["stash", "push", "-u", "-m", "HackTrack auto-stash"])?;
        let did_stash = !stash_out.contains("No local changes to save");

        let pull_res = git_cmd(&root, &["pull", "--no-rebase"]);
        if let Err(err) = pull_res {
            if did_stash {
                let _ = git_cmd(&root, &["stash", "pop"]);
            }
            return Err(err);
        }

        if did_stash {
            if let Err(pop_err) = git_cmd(&root, &["stash", "pop"]) {
                return Err(format!(
                    "Pulled latest commits, but re-applying your stashed changes had a conflict: {pop_err}"
                ));
            }
        }
        return Ok("Pulled latest commits and restored your local changes".to_string());
    }

    let out = git_cmd(&root, &["pull", "--no-rebase"])?;
    if out.contains("Already up to date") {
        Ok("Already up to date".to_string())
    } else {
        Ok("Pulled latest commits".to_string())
    }
}

pub fn commit_and_push(
    local_path: &str,
    files: Vec<String>,
    message: String,
    push: bool,
) -> Result<String, String> {
    let root = ensure_repo_root(local_path)?;
    let msg = message.trim();
    if msg.is_empty() {
        return Err("Enter a commit message first.".to_string());
    }
    if files.is_empty() {
        return Err("Select at least one file to commit.".to_string());
    }

    // Stage only the selected files (git add -A -- <paths> handles modified, untracked, and deleted)
    let mut add_args: Vec<&str> = Vec::with_capacity(files.len() + 3);
    add_args.push("add");
    add_args.push("-A");
    add_args.push("--");
    for f in &files {
        add_args.push(f.as_str());
    }
    git_cmd(&root, &add_args)?;

    git_cmd(&root, &["commit", "-m", msg])?;

    if !push {
        return Ok("Committed locally".to_string());
    }

    push_only(&root.to_string_lossy())
}

pub fn push_only(local_path: &str) -> Result<String, String> {
    let root = ensure_repo_root(local_path)?;
    let has_upstream = git_cmd(
        &root,
        &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
    )
    .is_ok();

    if has_upstream {
        git_cmd(&root, &["push"])?;
    } else {
        let branch = git_cmd(&root, &["rev-parse", "--abbrev-ref", "HEAD"])
            .map(|s| s.trim().to_string())
            .unwrap_or_else(|_| "main".to_string());
        git_cmd(&root, &["push", "-u", "origin", &branch])?;
    }
    Ok("Pushed commits to GitHub".to_string())
}

pub fn discard_file(local_path: &str, file_path: &str, is_untracked: bool) -> Result<(), String> {
    let root = ensure_repo_root(local_path)?;
    let target = root.join(file_path);

    if is_untracked {
        // Guard against path traversal outside repo root
        let canon_root = fs::canonicalize(&root).map_err(|e| e.to_string())?;
        if target.exists() {
            let canon_target = fs::canonicalize(&target).map_err(|e| e.to_string())?;
            if !canon_target.starts_with(&canon_root) {
                return Err("Refusing to delete file outside repository root.".to_string());
            }
            if canon_target.is_dir() {
                fs::remove_dir_all(&canon_target).map_err(|e| e.to_string())?;
            } else {
                fs::remove_file(&canon_target).map_err(|e| e.to_string())?;
            }
        }
        return Ok(());
    }

    let _ = git_cmd(&root, &["reset", "HEAD", "--", file_path]);
    git_cmd(&root, &["checkout", "--", file_path])?;
    Ok(())
}

pub fn switch_branch(local_path: &str, branch: &str) -> Result<String, String> {
    let root = ensure_repo_root(local_path)?;
    git_cmd(&root, &["checkout", branch.trim()])?;
    Ok(format!("Switched to branch {}", branch.trim()))
}

pub fn abort_merge(local_path: &str) -> Result<String, String> {
    let root = ensure_repo_root(local_path)?;
    git_cmd(&root, &["merge", "--abort"])?;
    Ok("Aborted merge".to_string())
}

pub fn clone_repo(remote_url: &str, target_parent_dir: &str) -> Result<String, String> {
    let parent = PathBuf::from(target_parent_dir.trim());
    if !parent.exists() {
        return Err(format!("Target folder does not exist: {}", target_parent_dir));
    }

    let cleaned_url = remote_url.trim();
    let clone_url = if cleaned_url.starts_with("http://")
        || cleaned_url.starts_with("https://")
        || cleaned_url.starts_with("git@")
        || cleaned_url.starts_with("ssh://")
    {
        cleaned_url.to_string()
    } else {
        format!("https://{}.git", cleaned_url.trim_end_matches(".git"))
    };

    let repo_folder_name = clone_url
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or("project-repo")
        .trim_end_matches(".git");

    let dest = parent.join(repo_folder_name);
    if dest.exists() {
        return Err(format!(
            "Folder '{}' already exists inside {}. Pick another folder or use 'Locate Existing Folder'.",
            repo_folder_name, target_parent_dir
        ));
    }

    git_cmd(&parent, &["clone", &clone_url, repo_folder_name])?;
    Ok(dest.to_string_lossy().to_string())
}

pub fn open_folder(path: &str) -> Result<(), String> {
    let p = Path::new(path.trim());
    if !p.exists() {
        return Err(format!("Folder does not exist: {path}"));
    }
    #[cfg(windows)]
    {
        Command::new("explorer")
            .arg(p)
            .spawn()
            .map_err(|e| format!("Failed opening Explorer: {e}"))?;
    }
    Ok(())
}

/// Reads the user's global Git author name & email so HackTrack can auto-attribute commits
/// to their team profile accurately.
pub fn get_local_git_identity() -> LocalGitIdentity {
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let name = git_cmd(&cwd, &["config", "--global", "user.name"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let email = git_cmd(&cwd, &["config", "--global", "user.email"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    LocalGitIdentity { name, email }
}
