use super::*;

// Recovery uses physical source lines, never reconstructed CSV records. Keep
// consecutive lines together and decline pathological input before making calls.
pub(super) fn recovery_windows(part: &str, first: usize) -> Vec<Vec<(usize, &str)>> {
    let mut windows = Vec::new();
    let mut window = Vec::new();
    let mut size = 0;
    for (offset, line) in part.lines().enumerate() {
        if line.trim().is_empty() {
            continue;
        }
        if !window.is_empty() && (size + line.len() > 8192 || window.len() >= 512) {
            windows.push(std::mem::take(&mut window));
            size = 0;
        }
        window.push((first + offset, line));
        size += line.len();
    }
    if !window.is_empty() {
        windows.push(window);
    }
    windows
}

pub(super) fn checked_line<'a>(
    reply: &str,
    lines: &[(usize, &'a str)],
    kind: &Kind,
    html: bool,
    csv: bool,
) -> Option<(usize, &'a str, Finding)> {
    let mut result = finding(reply).ok()?;
    let number = result.source_line?;
    let &(_, original) = lines.iter().find(|(n, _)| *n == number)?;
    if missing(kind, original, &result, html).is_some() {
        return None;
    }
    // A verified cell can be ambiguous by itself. Show the actual short line
    // with its delimiters, never the model's reconstruction of that record.
    if csv && original.len() <= 1024 && *kind != Kind::Privacy {
        result.quote = original.to_owned();
    }
    Some((number, original, result))
}

impl Runtime {
    pub(super) async fn recover_lines<'a>(
        &self,
        bot: &Bot,
        run: Uuid,
        windows: &[Vec<(usize, &'a str)>],
        instructions: &str,
        html: bool,
        budget: &mut usize,
    ) -> Result<Vec<(usize, &'a str, Finding)>> {
        let mut recovered = Vec::new();
        for (index, window) in windows.iter().enumerate() {
            let data = serde_json::to_string(window).map_err(|e| e.to_string())?;
            if data.len() > PART {
                break;
            }
            self.bot_stage(format!(
                "Verifying source lines · Group {} of {}",
                index + 1,
                windows.len()
            ))?;
            let request = format!("{instructions}\n{data}");
            *budget -= 1;
            let reply = match self.bot_completion(run, bot, request).await {
                Ok(reply) => reply,
                Err(_) => {
                    self.verify_bot_run(run).await?;
                    break;
                }
            };
            let Some(entry) = checked_line(&reply, window, &bot.kind, html, false) else {
                break;
            };
            recovered.push(entry);
        }
        Ok(recovered)
    }
}
