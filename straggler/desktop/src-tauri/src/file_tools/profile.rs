pub(crate) const MAX_FILE_BYTES: usize = 1024 * 1024;
pub(crate) const MAX_ROUNDS: usize = 50;
pub(crate) const MAX_PAGE_LINES: usize = 2000;
pub(crate) const MAX_WRITE_OPERATIONS: usize = 20;
pub(crate) const MAX_EXECUTION_ATTEMPTS: usize = 30;
pub(crate) const MAX_LINE_CHARS: usize = 2000;
pub(crate) const MIN_RESULT_BYTES: usize = 512;
pub(crate) const MIN_CONTEXT: u64 = 16_384;
pub(crate) const CLOUD_MIN_CONTEXT: u64 = 65_536;
pub(crate) const BASH_MIN_CONTEXT: u64 = 8192;
const MAX_TOOL_BYTES: usize = 400 * 1024;
pub(crate) const MAX_PAGE_BYTES: usize = 100 * 1024;

pub(crate) struct Profile {
    context: usize,
    prompt: usize,
    measured_chars: usize,
    measured_tokens: usize,
}

impl Profile {
    #[cfg(test)]
    pub fn new(context: Option<u64>) -> Option<Self> {
        Self::for_turn(context, false)
    }
    pub fn for_turn(context: Option<u64>, bash: bool) -> Option<Self> {
        let context = context
            .filter(|&context| context >= if bash { BASH_MIN_CONTEXT } else { MIN_CONTEXT })?;
        Some(Self {
            context: usize::try_from(context).ok()?,
            prompt: 0,
            measured_chars: 0,
            measured_tokens: 0,
        })
    }

    pub fn set_prompt_tokens(&mut self, prompt: usize) {
        self.prompt = prompt;
    }

    pub fn measure(&mut self, chars: usize, tokens: usize) {
        if chars > 0 && tokens > 0 {
            self.measured_chars = self.measured_chars.saturating_add(chars);
            self.measured_tokens = self.measured_tokens.saturating_add(tokens);
        }
    }

    pub fn budget(&self) -> usize {
        let reserve = (self.context.saturating_mul(15) / 100).max(1024);
        let free = self
            .context
            .saturating_sub(self.prompt)
            .saturating_sub(reserve);
        let chars_per_token = if self.measured_tokens == 0 {
            2.0
        } else {
            self.measured_chars as f64 / self.measured_tokens as f64
        };
        (free as f64 * chars_per_token * 0.6).min(MAX_TOOL_BYTES as f64) as usize
    }

    pub fn page_bytes(remaining: usize) -> usize {
        MAX_PAGE_BYTES.min(remaining / 2)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_uses_the_declared_context_and_measured_ratio() {
        assert!(Profile::new(None).is_none());
        assert!(Profile::new(Some(MIN_CONTEXT - 1)).is_none());
        let mut small = Profile::new(Some(MIN_CONTEXT)).unwrap();
        small.set_prompt_tokens(16_000);
        assert_eq!(small.budget(), 0);
        let mut profile = Profile::new(Some(65_536)).unwrap();
        profile.set_prompt_tokens(1000);
        assert_eq!(profile.budget(), 65_647);
        profile.measure(5000, 5000);
        assert_eq!(profile.budget(), 32_823);
        assert_eq!(Profile::page_bytes(8000), 4000);
        assert_eq!(Profile::page_bytes(400 * 1024), 100 * 1024);
        assert_eq!(
            Profile::new(Some(2_000_000)).unwrap().budget(),
            MAX_TOOL_BYTES
        );
    }
}
