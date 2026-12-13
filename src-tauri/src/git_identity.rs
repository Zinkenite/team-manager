use std::fs;
use std::path::{Path, PathBuf};

use crate::models::GitRepoInspection;

/// Normalizes any Git remote URL (SSH, HTTPS, SCP-like, with or without .git / port / trailing slash)
/// into a canonical lowercase repository identifier, e.g.:
/// `git@github.com:WizardStudio/SpellGame.git` -> `github.com/wizardstudio/spellgame`
/// `https://github.com/WizardStudio/SpellGame/` -> `github.com/wizardstudio/spellgame`
pub fn normalize_git_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    let mut s = trimmed.to_string();

    // Strip protocol prefix if present
    for prefix in ["https://", "http://", "ssh://", "git://", "git+https://"] {
        if let Some(rest) = s.strip_prefix(prefix) {
            s = rest.to_string();
            break;
        }
    }

    // Strip optional userinfo (e.g. git@ or token@)
    if let Some(at_idx) = s.find('@') {
        // Only treat as userinfo if '@' appears before the first '/'
        let slash_idx = s.find('/').unwrap_or(usize::MAX);
        if at_idx < slash_idx {
            s = s[at_idx + 1..].to_string();
        }
    }

    // Handle SCP-like syntax host:owner/repo or host:port/owner/repo
    if let Some(colon_idx) = s.find(':') {
        let slash_idx = s.find('/').unwrap_or(usize::MAX);
        if colon_idx < slash_idx {
            let host = &s[..colon_idx];
            let after = &s[colon_idx + 1..];
            // Check if after starts with numeric port followed by '/'
            if let Some(port_slash) = after.find('/') {
                let maybe_port = &after[..port_slash];
                if !maybe_port.is_empty() && maybe_port.chars().all(|c| c.is_ascii_digit()) {
                    s = format!("{}{}", host, &after[port_slash..]);
                } else {
                    s = format!("{}/{}", host, after);
                }
            } else {
                s = format!("{}/{}", host, after);
            }
        }
    }

    // Normalize slashes, trim leading/trailing slashes
    s = s.replace('\\', "/");
    while s.contains("//") {
        s = s.replace("//", "/");
    }
    let s = s.trim_matches('/');

    // Strip .git suffix (case-insensitive)
    let lower = s.to_ascii_lowercase();
    let stripped = lower.strip_suffix(".git").unwrap_or(&lower).trim_matches('/');

    if stripped.is_empty() || !stripped.contains('/') {
        return None;
    }

    Some(stripped.to_string())
}

/// Walks upward from `start_path` (file or directory) to locate the enclosing Git repository
/// and returns `(repo_root_dir, git_dir_path)`. Handles both standard `.git/` directories and
/// `.git` files (submodules / worktrees containing `gitdir: ...`).
pub fn find_git_dir(start_path: &Path) -> Option<(PathBuf, PathBuf)> {
    let mut current = if start_path.is_file() {
        start_path.parent()?.to_path_buf()
    } else {
        start_path.to_path_buf()
    };

    loop {
        let dot_git = current.join(".git");
        if dot_git.is_dir() {
            return Some((current, dot_git));
        }
        if dot_git.is_file() {
            if let Ok(content) = fs::read_to_string(&dot_git) {
                for line in content.lines() {
                    if let Some(rest) = line.trim().strip_prefix("gitdir:") {
                        let raw_dir = rest.trim();
                        let resolved = if Path::new(raw_dir).is_absolute() {
                            PathBuf::from(raw_dir)
                        } else {
                            current.join(raw_dir)
                        };
                        if resolved.exists() {
                            return Some((current, resolved));
                        }
                    }
                }
            }
        }

        if !current.pop() {
            break;
        }
    }

    None
}

/// Resolves the common git dir when inside a worktree (`commondir` file).
pub(crate) fn resolve_common_git_dir(git_dir: &Path) -> PathBuf {
    let commondir_file = git_dir.join("commondir");
    if let Ok(content) = fs::read_to_string(&commondir_file) {
        let rel = content.trim();
        if !rel.is_empty() {
            let p = if Path::new(rel).is_absolute() {
                PathBuf::from(rel)
            } else {
                git_dir.join(rel)
            };
            if p.exists() {
                return p;
            }
        }
    }
    git_dir.to_path_buf()
}

/// Parses `.git/config` directly without spawning git.exe. Prefers `[remote "origin"]`,
/// falling back to the first `[remote "..."]` entry with a `url = ...` line.
pub fn extract_remote_url_from_git_dir(git_dir: &Path) -> Option<String> {
    let common_dir = resolve_common_git_dir(git_dir);
    let config_path = common_dir.join("config");
    let content = fs::read_to_string(&config_path).ok()?;

    let mut current_remote: Option<String> = None;
    let mut origin_url: Option<String> = None;
    let mut fallback_url: Option<String> = None;

    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            let section = &line[1..line.len() - 1].trim();
            if let Some(rest) = section.strip_prefix("remote ") {
                let name = rest.trim().trim_matches('"').to_string();
                current_remote = Some(name);
            } else {
                current_remote = None;
            }
            continue;
        }

        if let Some(ref remote_name) = current_remote {
            if let Some((key, value)) = line.split_once('=') {
                if key.trim().eq_ignore_ascii_case("url") {
                    let url = value.trim().to_string();
                    if !url.is_empty() {
                        if remote_name == "origin" {
                            origin_url = Some(url);
                            break;
                        } else if fallback_url.is_none() {
                            fallback_url = Some(url);
                        }
                    }
                }
            }
        }
    }

    origin_url.or(fallback_url)
}

/// Inspects any file or folder path inside a Git repository and returns its normalized identity.
pub fn inspect_git_repo(path: &Path) -> Option<GitRepoInspection> {
    let (repo_root, git_dir) = find_git_dir(path)?;
    let raw_url = extract_remote_url_from_git_dir(&git_dir);
    let normalized_url = raw_url.as_deref().and_then(normalize_git_url);

    let suggested_name = repo_root
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "Game Project".to_string());

    Some(GitRepoInspection {
        repo_root: repo_root.to_string_lossy().to_string(),
        normalized_url,
        raw_url,
        root_commit: None,
        suggested_name,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_ssh_and_https_equivalently() {
        assert_eq!(
            normalize_git_url("git@github.com:WizardStudio/SpellGame.git"),
            Some("github.com/wizardstudio/spellgame".to_string())
        );
        assert_eq!(
            normalize_git_url("https://github.com/WizardStudio/SpellGame.git"),
            Some("github.com/wizardstudio/spellgame".to_string())
        );
        assert_eq!(
            normalize_git_url("https://github.com/WizardStudio/SpellGame/"),
            Some("github.com/wizardstudio/spellgame".to_string())
        );
        assert_eq!(
            normalize_git_url("ssh://git@github.com:22/WizardStudio/SpellGame.git"),
            Some("github.com/wizardstudio/spellgame".to_string())
        );
        assert_eq!(
            normalize_git_url("https://oauth2:ghp_secret@github.com/WizardStudio/SpellGame.git"),
            Some("github.com/wizardstudio/spellgame".to_string())
        );
    }

    #[test]
    fn rejects_invalid_urls() {
        assert_eq!(normalize_git_url(""), None);
        assert_eq!(normalize_git_url("not-a-repo"), None);
    }

    #[test]
    fn parses_git_config_from_temp_repo() {
        let tmp = std::env::temp_dir().join(format!("hacktrack_git_test_{}", uuid::Uuid::new_v4()));
        let nested = tmp.join("scenes").join("wizard");
        let dot_git = tmp.join(".git");
        fs::create_dir_all(&nested).unwrap();
        fs::create_dir_all(&dot_git).unwrap();
        fs::write(
            dot_git.join("config"),
            r#"
[core]
    repositoryformatversion = 0
[remote "upstream"]
    url = https://gitlab.com/other/repo.git
[remote "origin"]
    url = git@github.com:WizardStudio/ArcaneQuest.git
"#,
        )
        .unwrap();

        let inspected = inspect_git_repo(&nested).expect("should find git repo");
        assert_eq!(
            inspected.normalized_url,
            Some("github.com/wizardstudio/arcanequest".to_string())
        );

        let _ = fs::remove_dir_all(&tmp);
    }
}
