use crate::Result;
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;
use wasmi::{
    CompilationMode, Config, EnforcedLimits, Engine, Instance, Module, Store, StoreLimits,
    StoreLimitsBuilder, TrapCode,
};

const MAX_SOURCE_BYTES: usize = 4096;
const MAX_MEMORY_BYTES: usize = 512 * 1024;
const MAX_OUTPUT_BYTES: usize = 2048;
const FUEL: u64 = 10_000_000;

pub(super) struct Sandbox {
    instance: Instance,
    store: Store<StoreLimits>,
}

impl Sandbox {
    pub fn new(program: &str) -> Result<Self> {
        if program.len() > MAX_SOURCE_BYTES {
            return Err("The WAT program exceeds 4 KiB.".into());
        }
        if !program.trim_start().starts_with('(') || program.contains('\0') {
            return Err("Supply a WebAssembly text module in WAT format.".into());
        }
        let mut config = Config::default();
        config
            .consume_fuel(true)
            .allow_start_fn(false)
            .ignore_custom_sections(true)
            .wasm_multi_memory(false)
            .wasm_reference_types(false)
            .wasm_tail_call(false)
            .wasm_extended_const(false)
            .set_max_recursion_depth(64)
            .set_max_stack_height(64 * 1024)
            .compilation_mode(CompilationMode::Eager)
            .enforced_limits(EnforcedLimits::strict());
        let engine = Engine::new(&config);
        let module = Module::new(&engine, program).map_err(|_| {
            "Invalid WAT or unsupported WebAssembly. Check the module and its exports."
        })?;
        if module.imports().next().is_some() {
            return Err("WebAssembly imports are unavailable in Execute.".into());
        }
        let limits = StoreLimitsBuilder::new()
            .memory_size(MAX_MEMORY_BYTES)
            .memories(1)
            .tables(0)
            .instances(1)
            .trap_on_grow_failure(true)
            .build();
        let mut store = Store::new(&engine, limits);
        store.limiter(|limits| limits);
        store
            .set_fuel(FUEL)
            .map_err(|_| "The sandbox could not set its computation limit.")?;
        // The empty import list and absence of a start function also apply
        // during instantiation, before a linked file can be copied in.
        let instance = Instance::new(&mut store, &module, &[])
            .map_err(|_| "The module could not be instantiated within the sandbox limits.")?;
        Ok(Self { instance, store })
    }

    pub fn run(
        mut self,
        input: Option<&str>,
        budget: usize,
        cancel: &CancellationToken,
    ) -> Result<Value> {
        let memory = self.instance.get_memory(&self.store, "memory");
        let run_without_input = if input.is_none() {
            self.instance
                .get_typed_func::<(), i64>(&self.store, "run")
                .ok()
        } else {
            None
        };
        check_cancel(cancel)?;
        let result = if let Some(run) = run_without_input {
            run.call(&mut self.store, ())
        } else {
            let run = self
                .instance
                .get_typed_func::<i32, i64>(&self.store, "run")
                .map_err(|_| {
                    "Export run with an i64 result and an i32 input byte count when using a file."
                })?;
            if let Some(input) = input {
                memory
                    .ok_or("Export memory to receive the linked file.")?
                    .write(&mut self.store, 0, input.as_bytes())
                    .map_err(|_| {
                        "Give the exported memory enough initial pages for the input file."
                    })?;
            }
            run.call(&mut self.store, input.map_or(0, |text| text.len() as i32))
        };
        check_cancel(cancel)?;
        let value = result.map_err(|error| {
            if error.as_trap_code() == Some(TrapCode::OutOfFuel) {
                "The program reached its computation limit. Try a smaller input or a simpler program."
            } else {
                "The program trapped. Check the code and the sandbox memory and stack limits."
            }
        })?;
        let Some(output) = self.instance.get_export(&self.store, "output_ptr") else {
            return Ok(json!({"status":"ok","value":value}));
        };
        let start = output
            .into_global()
            .and_then(|global| global.get(&self.store).i32())
            .and_then(|value| usize::try_from(value).ok())
            .ok_or("Export output_ptr as an i32 global with a nonnegative byte offset.")?;
        let end = usize::try_from(value)
            .ok()
            .and_then(|length| start.checked_add(length))
            .ok_or("Return a valid byte count from run when exporting output_ptr.")?;
        let bytes = memory
            .and_then(|memory| memory.data(&self.store).get(start..end))
            .ok_or("The program output is outside the exported memory.")?;
        let text = std::str::from_utf8(bytes).map_err(|_| "The program output must be UTF-8.")?;
        // A byte can take six bytes after JSON escaping. Keep the tool result
        // within the remaining context even for control-heavy output.
        let max_bytes = MAX_OUTPUT_BYTES.min(budget.saturating_sub(96) / 6);
        let clipped = super::prefix(text, max_bytes);
        Ok(json!({"status":"ok","text":clipped,"truncated":clipped.len() < text.len()}))
    }
}

fn check_cancel(cancel: &CancellationToken) -> Result<()> {
    if cancel.is_cancelled() {
        return Err("The request was stopped.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(program: &str, input: Option<&str>, budget: usize) -> Result<Value> {
        Sandbox::new(program)?.run(input, budget, &CancellationToken::new())
    }

    const NUMBER: &str = r#"(module (func (export "run") (result i64) i64.const 42))"#;
    const ECHO: &str = r#"(module
        (memory (export "memory") 1)
        (global (export "output_ptr") i32 (i32.const 0))
        (func (export "run") (param i32) (result i64)
            local.get 0 i64.extend_i32_u))"#;

    #[test]
    fn returns_a_number_or_text_within_the_context_budget() {
        assert_eq!(run(NUMBER, None, 512).unwrap()["value"], 42);
        assert_eq!(
            run(ECHO, Some("caffè"), 512).unwrap(),
            json!({"status":"ok","text":"caffè","truncated":false})
        );
        let input = "è".repeat(75);
        let clipped = run(ECHO, Some(&input), 512).unwrap();
        assert_eq!(clipped["truncated"], true);
        assert_eq!(clipped["text"], "è".repeat(34));
    }

    #[test]
    fn denies_imports_start_functions_and_invalid_programs() {
        for (program, expected) in [
            (
                r#"(module (import "test" "operation" (func)))"#,
                "imports are unavailable",
            ),
            ("(module (func $init) (start $init))", "Invalid WAT"),
            ("(module (func", "Invalid WAT"),
            ("(module)", "Export run"),
        ] {
            assert!(run(program, None, 512).unwrap_err().contains(expected));
        }
        assert!(run(&" ".repeat(MAX_SOURCE_BYTES + 1), None, 512)
            .unwrap_err()
            .contains("4 KiB"));
        assert!(run(NUMBER, Some("file"), 512)
            .unwrap_err()
            .contains("i32 input byte count"));
    }

    #[test]
    fn bounds_computation_memory_and_output_ranges() {
        let loop_forever = r#"(module (func (export "run") (result i64)
            (loop br 0) i64.const 0))"#;
        assert!(run(loop_forever, None, 512)
            .unwrap_err()
            .contains("computation limit"));
        assert!(run("(module (memory 9))", None, 512)
            .unwrap_err()
            .contains("sandbox limits"));
        let grow = r#"(module (memory 1) (func (export "run") (result i64)
            i32.const 8 memory.grow i64.extend_i32_s))"#;
        assert!(run(grow, None, 512).unwrap_err().contains("trapped"));
        let out_of_bounds = r#"(module (memory (export "memory") 1)
            (global (export "output_ptr") i32 (i32.const 65535))
            (func (export "run") (result i64) i64.const 2))"#;
        assert!(run(out_of_bounds, None, 512)
            .unwrap_err()
            .contains("outside the exported memory"));
        let invalid_utf8 = r#"(module (memory (export "memory") 1)
            (data (i32.const 0) "\ff")
            (global (export "output_ptr") i32 (i32.const 0))
            (func (export "run") (result i64) i64.const 1))"#;
        assert!(run(invalid_utf8, None, 512).unwrap_err().contains("UTF-8"));
        let cancel = CancellationToken::new();
        cancel.cancel();
        assert!(Sandbox::new(NUMBER)
            .unwrap()
            .run(None, 512, &cancel)
            .unwrap_err()
            .contains("stopped"));
    }
}
