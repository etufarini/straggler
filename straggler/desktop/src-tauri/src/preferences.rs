use crate::web_search::{providers::direct, types::SearchEngine};
use crate::Result;
use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::PathBuf, sync::Mutex};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Appearance {
    #[default]
    Dark,
    Light,
    System,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BotProfile {
    name: String,
    avatar: String,
    color: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UiPreferences {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot_profile: Option<BotProfile>,
    #[serde(default)]
    pub appearance: Appearance,
    #[serde(default = "default_formatting_toolbar_visible")]
    pub formatting_toolbar_visible: bool,
    #[serde(default)]
    pub sidebar_collapsed: bool,
    #[serde(default)]
    pub web_search_notice_seen: bool,
    // Missing in older profiles, where the notice only covered one message.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub web_search_enabled: Option<bool>,
    #[serde(default)]
    pub direct_search_notice_seen: bool,
    #[serde(default)]
    pub direct_search_notice_version: u8,
    #[serde(default, skip_serializing_if = "is_false")]
    pub direct_search_parallel: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direct_search_engines: Option<Vec<SearchEngine>>,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub cloud_notice_seen: std::collections::BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub cloud_file_notice_seen: std::collections::BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub cloud_automatic_bot_notice_seen: std::collections::BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub cloud_bot_notice_seen: std::collections::BTreeMap<String, String>,
    #[serde(default = "default_search_limit")]
    pub web_search_max_searches: u8,
    #[serde(default = "crate::web_search::registry::tavily_provider")]
    pub web_search_provider: crate::web_search::types::ProviderId,
    // Until the user chooses, the window width determines the initial presence layout.
    #[serde(default)]
    pub presence_expanded: Option<bool>,
}

fn default_formatting_toolbar_visible() -> bool {
    true
}

fn default_search_limit() -> u8 {
    3
}
fn is_false(value: &bool) -> bool {
    !value
}
impl Default for UiPreferences {
    fn default() -> Self {
        Self {
            bot_profile: None,
            appearance: Appearance::Dark,
            formatting_toolbar_visible: true,
            sidebar_collapsed: false,
            presence_expanded: None,
            web_search_notice_seen: false,
            web_search_enabled: None,
            direct_search_notice_seen: false,
            direct_search_notice_version: 0,
            direct_search_parallel: false,
            direct_search_engines: None,
            cloud_notice_seen: Default::default(),
            cloud_file_notice_seen: Default::default(),
            cloud_automatic_bot_notice_seen: Default::default(),
            cloud_bot_notice_seen: Default::default(),
            web_search_max_searches: default_search_limit(),
            web_search_provider: crate::web_search::registry::tavily_provider(),
        }
    }
}

impl UiPreferences {
    pub(crate) fn direct_engines(&self) -> &[SearchEngine] {
        match &self.direct_search_engines {
            Some(saved) => saved,
            None if self.direct_search_parallel => &[SearchEngine::Parallel],
            None => &[],
        }
    }

    fn validate(&self) -> Result<()> {
        if let Some(profile) = &self.bot_profile {
            if profile.name.trim().is_empty()
                || profile.name.chars().count() > 40
                || profile.name.chars().any(char::is_control)
                || !matches!(
                    profile.avatar.as_str(),
                    "Robot"
                        | "Cat"
                        | "Bird"
                        | "Ghost"
                        | "Orbit"
                        | "Sprout"
                        | "Fox"
                        | "Panda"
                        | "Owl"
                        | "Whale"
                        | "Octopus"
                        | "Penguin"
                        | "Frog"
                        | "Tiger"
                        | "Unicorn"
                        | "Dragon"
                        | "Bee"
                        | "Butterfly"
                        | "Rocket"
                        | "Planet"
                        | "Star"
                        | "Moon"
                        | "Sun"
                        | "Rainbow"
                        | "Fire"
                        | "Bolt"
                        | "Gem"
                        | "Compass"
                        | "Coffee"
                        | "Books"
                )
                || !matches!(
                    profile.color.as_str(),
                    "Theme"
                        | "Blue"
                        | "Mint"
                        | "Violet"
                        | "Rose"
                        | "Amber"
                        | "Sky"
                        | "Teal"
                        | "Lime"
                        | "Lemon"
                        | "Peach"
                        | "Coral"
                        | "Pink"
                        | "Lilac"
                        | "Lavender"
                        | "Silver"
                )
            {
                return Err("Choose a valid assistant name, avatar and color.".into());
            }
        }
        if let Some(engines) = &self.direct_search_engines {
            direct::validate_engines(engines)?;
        }
        Ok(())
    }
}

pub struct Preferences {
    path: PathBuf,
    writer: Mutex<()>,
}

impl Preferences {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            path: directory.join("ui-preferences.json"),
            writer: Mutex::new(()),
        }
    }

    pub fn read(&self) -> Result<UiPreferences> {
        let _guard = self.writer.lock().map_err(|e| e.to_string())?;
        self.read_locked()
    }

    fn read_locked(&self) -> Result<UiPreferences> {
        match fs::read(&self.path) {
            Ok(bytes) => {
                let mut preferences: UiPreferences =
                    serde_json::from_slice(&bytes).map_err(|e| {
                        format!("Cannot read desktop preferences. The file was kept: {e}")
                    })?;
                // Keep the original file until a normal settings save. Retired IDs
                // remain readable in history but never authorize a new request.
                if let Some(engines) = &mut preferences.direct_search_engines {
                    engines.retain(|engine| direct::supports_engine(*engine));
                }
                preferences.validate()?;
                Ok(preferences)
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                Ok(UiPreferences::default())
            }
            Err(error) => Err(format!("Cannot read desktop preferences: {error}")),
        }
    }

    pub fn save(&self, preferences: &UiPreferences) -> Result<()> {
        preferences.validate()?;
        if !(1..=5).contains(&preferences.web_search_max_searches)
            || !crate::web_search::registry::providers()
                .iter()
                .any(|info| info.id == preferences.web_search_provider)
        {
            return Err(
                "Choose an available search service and a search limit from 1 to 5.".into(),
            );
        }
        let _guard = self.writer.lock().map_err(|e| e.to_string())?;
        // A renderer using defaults after a failed load must not replace a
        // newer or damaged file, even if it later saves a valid layout.
        self.read_locked()?;
        let directory = self
            .path
            .parent()
            .ok_or("Missing desktop data directory.")?;
        let mut file = tempfile::NamedTempFile::new_in(directory)
            .map_err(|e| format!("Cannot create desktop preferences: {e}"))?;
        serde_json::to_writer(&mut file, preferences).map_err(|e| e.to_string())?;
        file.write_all(b"\n").map_err(|e| e.to_string())?;
        file.as_file().sync_all().map_err(|e| e.to_string())?;
        file.persist(&self.path)
            .map_err(|e| format!("Cannot save desktop preferences. Previous data was kept: {e}"))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn assistant_profile_round_trips_and_invalid_edits_keep_the_original() {
        let directory = tempfile::tempdir().unwrap();
        let store = Preferences::new(directory.path().to_owned());
        let prefs: UiPreferences = serde_json::from_str(
            r#"{"botProfile":{"name":"Luna","avatar":"Orbit","color":"Mint"}}"#,
        )
        .unwrap();
        store.save(&prefs).unwrap();
        for (name, avatar, color) in [
            (" ", "Orbit", "Mint"),
            ("a\nb", "Orbit", "Mint"),
            ("Luna", "../file", "Mint"),
            ("Luna", "Orbit", "url(x)"),
        ] {
            let mut invalid = prefs.clone();
            invalid.bot_profile = Some(BotProfile {
                name: name.into(),
                avatar: avatar.into(),
                color: color.into(),
            });
            assert!(store.save(&invalid).is_err());
            assert_eq!(store.read().unwrap(), prefs);
        }
        store.save(&UiPreferences::default()).unwrap();
        assert_eq!(store.read().unwrap().bot_profile, None);
    }

    #[test]
    fn appearance_defaults_to_dark_and_rejects_unknown_modes() {
        let mut prefs: UiPreferences = serde_json::from_str("{}").unwrap();
        assert_eq!(prefs.appearance, Appearance::Dark);
        for mode in [Appearance::Light, Appearance::System, Appearance::Dark] {
            prefs.appearance = mode;
            let stored = serde_json::to_string(&prefs).unwrap();
            assert_eq!(
                serde_json::from_str::<UiPreferences>(&stored).unwrap(),
                prefs
            );
        }
        assert!(serde_json::from_str::<UiPreferences>(r#"{"appearance":"invalid"}"#).is_err());
    }

    #[test]
    fn formatting_toolbar_defaults_visible_and_persists_hidden() {
        let directory = tempfile::tempdir().unwrap();
        let preferences = Preferences::new(directory.path().to_owned());
        fs::write(&preferences.path, br#"{"sidebarCollapsed":true}"#).unwrap();
        let mut loaded = preferences.read().unwrap();
        assert!(loaded.formatting_toolbar_visible);
        assert!(!loaded.direct_search_parallel);
        assert!(loaded.sidebar_collapsed);
        loaded.formatting_toolbar_visible = false;
        preferences.save(&loaded).unwrap();
        assert_eq!(preferences.read().unwrap(), loaded);
        fs::write(
            &preferences.path,
            br#"{"formattingToolbarVisible":"hidden"}"#,
        )
        .unwrap();
        assert!(preferences.read().is_err());
    }

    #[test]
    fn preferences_are_separate_and_invalid_data_is_preserved() {
        let directory = tempfile::tempdir().unwrap();
        let preferences = Preferences::new(directory.path().to_owned());
        assert_eq!(preferences.read().unwrap(), UiPreferences::default());
        let selected = UiPreferences {
            sidebar_collapsed: true,
            presence_expanded: Some(false),
            ..Default::default()
        };
        preferences.save(&selected).unwrap();
        assert_eq!(preferences.read().unwrap(), selected);
        fs::write(&preferences.path, b"{broken").unwrap();
        assert!(preferences.read().unwrap_err().contains("file was kept"));
        assert!(preferences.save(&selected).is_err());
        assert_eq!(fs::read(&preferences.path).unwrap(), b"{broken");
        let unavailable = Preferences::new(directory.path().join("missing"));
        assert!(unavailable.save(&selected).is_err());
        assert_eq!(fs::read(&preferences.path).unwrap(), b"{broken");
    }

    #[test]
    fn a_layout_save_cannot_replace_preferences_from_a_newer_version() {
        let directory = tempfile::tempdir().unwrap();
        let preferences = Preferences::new(directory.path().to_owned());
        let future = br#"{"webSearchEnabled":false,"futureSetting":true}"#;
        fs::write(&preferences.path, future).unwrap();
        assert!(preferences.read().is_err());
        let layout = UiPreferences {
            sidebar_collapsed: true,
            ..Default::default()
        };
        assert!(preferences.save(&layout).is_err());
        assert_eq!(fs::read(&preferences.path).unwrap(), future);

        fs::write(&preferences.path, br#"{"webSearchEnabled":false}"#).unwrap();
        let mut supported = preferences.read().unwrap();
        supported.sidebar_collapsed = true;
        preferences.save(&supported).unwrap();
        assert_eq!(preferences.read().unwrap(), supported);
    }

    #[test]
    fn persistent_search_requires_an_explicit_choice_and_round_trips() {
        let directory = tempfile::tempdir().unwrap();
        let preferences = Preferences::new(directory.path().to_owned());
        fs::write(&preferences.path, br#"{"webSearchNoticeSeen":true}"#).unwrap();
        let mut current = preferences.read().unwrap();
        assert_eq!(current.web_search_enabled, None);
        for enabled in [true, false] {
            current.web_search_enabled = Some(enabled);
            preferences.save(&current).unwrap();
            assert_eq!(preferences.read().unwrap(), current);
        }
        let invalid = br#"{"webSearchEnabled":"yes"}"#;
        fs::write(&preferences.path, invalid).unwrap();
        assert!(preferences.read().is_err());
        assert_eq!(fs::read(&preferences.path).unwrap(), invalid);
    }

    #[test]
    fn direct_engines_keep_legacy_consent_and_validate_saved_order() {
        use SearchEngine::{DuckDuckGo, Exa, Keenable, Parallel, Wikipedia};

        let directory = tempfile::tempdir().unwrap();
        let preferences = Preferences::new(directory.path().to_owned());
        assert!(preferences.read().unwrap().direct_engines().is_empty());

        fs::write(&preferences.path, br#"{"directSearchParallel":true}"#).unwrap();
        assert_eq!(preferences.read().unwrap().direct_engines(), [Parallel]);

        let legacy = br#"{"directSearchParallel":true,"directSearchEngines":["duck_duck_go","keenable","exa","parallel"]}"#;
        fs::write(&preferences.path, legacy).unwrap();
        let mut current = preferences.read().unwrap();
        assert_eq!(current.direct_engines(), [Keenable, Parallel]);
        assert_eq!(fs::read(&preferences.path).unwrap(), legacy);

        for invalid in [
            vec![Parallel, Parallel],
            vec![Wikipedia],
            vec![DuckDuckGo],
            vec![Exa],
        ] {
            let mut attempted = current.clone();
            attempted.direct_search_engines = Some(invalid);
            assert!(preferences.save(&attempted).is_err());
            assert_eq!(fs::read(&preferences.path).unwrap(), legacy);
        }

        current.direct_search_engines = Some(vec![Parallel, Keenable]);
        preferences.save(&current).unwrap();
        assert_eq!(
            preferences.read().unwrap().direct_engines(),
            [Parallel, Keenable]
        );

        fs::write(
            &preferences.path,
            br#"{"directSearchParallel":true,"directSearchEngines":["duck_duck_go","exa"]}"#,
        )
        .unwrap();
        assert!(preferences.read().unwrap().direct_engines().is_empty());

        fs::write(
            &preferences.path,
            br#"{"directSearchEngines":["https://example.org"]}"#,
        )
        .unwrap();
        assert!(preferences.read().is_err());
    }
}
