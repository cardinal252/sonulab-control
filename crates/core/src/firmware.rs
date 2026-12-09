//! Which firmware versions the vendor lists, and whether the pedal's is the newest.
//!
//! Pure text handling, no I/O: the desktop app fetches the vendor's product page (`PAGE_URL`) and hands the HTML here.
//! The page lists one download link per version (`.../s_pro_2_5_3.zip`); the version is read from the file name
//! because the link titles on the page do not always match it. Nothing is downloaded or sent to the pedal by this
//! module. Page layout is a vendor choice and may change: an empty result means "could not read the page", never
//! "up to date".

use std::cmp::Ordering;

/// The vendor's StompStation PRO page, where the firmware downloads are listed.
pub const PAGE_URL: &str = "https://sonulab.com/stompstationpro/";

/// The vendor's StompStation CORE page. Its download is `s_core_<x>_<y>_<z>.zip` (seen 2026-12-09: `s_core_1_1_2.zip`).
pub const CORE_PAGE_URL: &str = "https://sonulab.com/stompstationcore/";

/// Which unit a firmware belongs to. The PRO and Core downloads are different files on different vendor pages.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Model {
    Pro,
    Core,
}

impl Model {
    pub fn page_url(self) -> &'static str {
        match self {
            Model::Pro => PAGE_URL,
            Model::Core => CORE_PAGE_URL,
        }
    }
    fn file_prefix(self) -> &'static str {
        match self {
            Model::Pro => "s_pro_",
            Model::Core => "s_core_",
        }
    }
}

/// One firmware download the page lists.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Release {
    pub version: Version,
    pub url: String,
    /// The text near the link says pre release or beta.
    pub pre_release: bool,
}

/// `major.minor.patch` as the pedal reports it (`2.5.3`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Version(pub u32, pub u32, pub u32);

impl Version {
    /// Reads `2.5.3` (also `v2.5.3` or `2.5.3 beta`); `None` if it is not three numbers.
    pub fn parse(s: &str) -> Option<Version> {
        let s = s.trim().trim_start_matches(['v', 'V']);
        let head = s
            .split(|c: char| !(c.is_ascii_digit() || c == '.'))
            .next()?;
        let mut it = head.split('.');
        let v = Version(
            it.next()?.parse().ok()?,
            it.next()?.parse().ok()?,
            it.next()?.parse().ok()?,
        );
        it.next().is_none().then_some(v)
    }
}

impl std::fmt::Display for Version {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}.{}.{}", self.0, self.1, self.2)
    }
}

/// Every release the page links, newest first. Duplicated links are listed once.
pub fn parse_releases(html: &str) -> Vec<Release> {
    parse_releases_for(html, Model::Pro)
}

/// As [`parse_releases`], for the given unit: links for the other unit's files are ignored.
pub fn parse_releases_for(html: &str, model: Model) -> Vec<Release> {
    // (position of the link, version, url)
    let mut found: Vec<(usize, Version, String)> = Vec::new();
    let mut from = 0;
    while let Some(i) = html[from..].find("href=") {
        let at = from + i + 5;
        from = at;
        let rest = &html[at..];
        let Some(q) = rest.chars().next().filter(|c| *c == '"' || *c == '\'') else {
            continue;
        };
        let Some(end) = rest[1..].find(q) else {
            continue;
        };
        let url = &rest[1..1 + end];
        let Some(v) = version_of_url(url, model) else {
            continue;
        };
        if !found.iter().any(|(_, fv, _)| *fv == v) {
            found.push((at, v, url.to_string()));
        }
    }
    let lower = html.to_ascii_lowercase();
    let mut out: Vec<Release> = Vec::new();
    for (n, (at, version, url)) in found.iter().enumerate() {
        // the words about this download: the heading text before its link, and the notes after it up to the
        // next "Version" heading (a note saying "beta" counts, so a doubtful release is not offered as stable)
        let lo = if n == 0 { 0 } else { found[n - 1].0 };
        let before = lower[lo.max(at.saturating_sub(300))..*at].to_string();
        let head = before.rsplit("version").next().unwrap_or(&before);
        let hi = (*at + 600).min(lower.len());
        let after = &lower[*at..hi];
        let notes = after.split("version").next().unwrap_or(after);
        let pre = [head, notes].iter().any(|t| {
            t.contains("pre release")
                || t.contains("pre-release")
                || t.contains("prerelease")
                || t.contains("beta")
        });
        out.push(Release {
            version: *version,
            url: url.clone(),
            pre_release: pre,
        });
    }
    out.sort_by_key(|a| std::cmp::Reverse(a.version));
    out
}

/// `https://host/wp-content/uploads/2026/11/s_pro_2_5_3.zip` gives 2.5.3. Only the vendor's own host is trusted.
fn version_of_url(url: &str, model: Model) -> Option<Version> {
    let rest = url.strip_prefix("https://")?;
    let host = rest.split('/').next()?;
    if host != "sonulab.com" && host != "www.sonulab.com" {
        return None;
    }
    let file = url.rsplit('/').next()?.strip_suffix(".zip")?;
    let nums = file.strip_prefix(model.file_prefix())?;
    let mut it = nums.split('_');
    let v = Version(
        it.next()?.parse().ok()?,
        it.next()?.parse().ok()?,
        it.next()?.parse().ok()?,
    );
    it.next().is_none().then_some(v)
}

/// What the check found.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Outcome {
    /// The pedal runs the newest release listed.
    UpToDate,
    /// A newer release exists.
    Newer(Release),
    /// The pedal's version is newer than anything listed (a beta, or the page lags).
    Ahead,
    /// The page listed nothing readable, or the pedal's version is not `x.y.z`.
    Unknown,
}

/// Compare the pedal's version with the newest listed release. Pre releases are only offered to a pedal that is
/// already on a pre release of a higher line; otherwise the newest stable release decides.
pub fn compare(current: &str, releases: &[Release]) -> Outcome {
    let Some(cur) = Version::parse(current) else {
        return Outcome::Unknown;
    };
    let Some(latest) = releases
        .iter()
        .filter(|r| !r.pre_release)
        .max_by_key(|r| r.version)
    else {
        return Outcome::Unknown;
    };
    match latest.version.cmp(&cur) {
        Ordering::Greater => Outcome::Newer(latest.clone()),
        Ordering::Equal => Outcome::UpToDate,
        Ordering::Less => Outcome::Ahead,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE: &str = r#"<h2>VoidX-Control &amp; support</h2>
<p><strong>Firmware update</strong> – <a href="https://sonulab.com/wp-content/uploads/2026/03/StompStationPRO_FWUpdateGuide.pdf">Guide here</a></p>
<p><strong>Version 2.5.3</strong> <a href="https://sonulab.com/wp-content/uploads/2026/11/s_pro_2_5_3.zip" title="s_pro_2_5_3">download</a></p>
<ul><li>Parametric NAM improved</li></ul>
<p><strong>Version 2.4.4 (beta)</strong> <a href="https://sonulab.com/wp-content/uploads/2026/11/s_pro_2_4_4.zip">download</a></p>
<p><strong>Version 1.4.2 PRE RELEASE</strong> <a href="https://sonulab.com/wp-content/uploads/2026/07/s_pro_1_4_2.zip" title="x">download</a></p>
<p><strong>Version 2.0.10</strong> <a href="https://sonulab.com/wp-content/uploads/2026/09/s_pro_2_0_10.zip" title="s_pro_2_0_8">download</a></p>
<a href="https://evil.example/wp-content/uploads/s_pro_9_9_9.zip">x</a>"#;

    #[test]
    fn reads_versions_from_file_names_newest_first() {
        let r = parse_releases(PAGE);
        let v: Vec<String> = r.iter().map(|r| r.version.to_string()).collect();
        assert_eq!(v, ["2.5.3", "2.4.4", "2.0.10", "1.4.2"]);
        assert!(r[0].url.ends_with("s_pro_2_5_3.zip"));
    }

    #[test]
    fn only_the_vendor_host_counts() {
        assert!(parse_releases(PAGE)
            .iter()
            .all(|r| r.url.starts_with("https://sonulab.com/")));
    }

    #[test]
    fn marks_pre_releases_and_betas() {
        let r = parse_releases(PAGE);
        let pre: Vec<bool> = r.iter().map(|r| r.pre_release).collect();
        assert_eq!(pre, [false, true, false, true]);
    }

    #[test]
    fn compares_numerically_not_as_text() {
        let r = parse_releases(PAGE);
        assert!(matches!(compare("2.0.9", &r), Outcome::Newer(n) if n.version == Version(2, 5, 3)));
        assert_eq!(compare("2.5.3", &r), Outcome::UpToDate);
        assert_eq!(compare("2.10.0", &r), Outcome::Ahead);
        assert!(matches!(compare("2.2.4", &r), Outcome::Newer(_)));
    }

    #[test]
    fn unreadable_input_is_unknown_never_up_to_date() {
        assert_eq!(
            compare("2.5.3", &parse_releases("<html>maintenance</html>")),
            Outcome::Unknown
        );
        assert_eq!(compare("", &parse_releases(PAGE)), Outcome::Unknown);
        assert_eq!(compare("beta", &parse_releases(PAGE)), Outcome::Unknown);
    }

    #[test]
    fn parses_version_text() {
        assert_eq!(Version::parse("v2.5.3"), Some(Version(2, 5, 3)));
        assert_eq!(Version::parse("2.5.3 beta"), Some(Version(2, 5, 3)));
        assert_eq!(Version::parse("2.5"), None);
        assert_eq!(Version::parse("2.5.3.1"), None);
    }

    #[test]
    fn core_and_pro_links_are_kept_apart() {
        let page = r#"<p><strong>Version 1.1.2</strong> <a href="https://sonulab.com/wp-content/uploads/2026/11/s_core_1_1_2.zip">download</a></p>
<p><strong>Version 2.5.3</strong> <a href="https://sonulab.com/wp-content/uploads/2026/11/s_pro_2_5_3.zip">download</a></p>"#;
        let core = parse_releases_for(page, Model::Core);
        assert_eq!(core.len(), 1);
        assert_eq!(core[0].version, Version(1, 1, 2));
        assert!(core[0].url.ends_with("s_core_1_1_2.zip"));
        let pro = parse_releases_for(page, Model::Pro);
        assert_eq!(pro.len(), 1);
        assert_eq!(pro[0].version, Version(2, 5, 3));
        assert_eq!(compare("1.1.2", &core), Outcome::UpToDate);
        assert_eq!(Model::Core.page_url(), CORE_PAGE_URL);
    }
}
