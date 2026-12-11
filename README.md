# Hydrust

A VS Code extension providing intelligent language features for [Hydra](https://hydra.cc/) configuration files. Powered by a fast Rust-based language server.

If you use Hydra's `_target_` pattern to instantiate Python objects from `yaml` config files, Hydrust gives you hover documentation, go-to-definition, diagnostics, signature help, and semantic highlighting. Supports the full set of Hydra special keys: `_target_`, `_args_`, `_partial_`, `_convert_`, and `_recursive_`.

## Features

Hydrust provides several intelligent features, each of which can be individually enabled or disabled in settings.

### Hover Information

Hover over a `_target_` value to see the resolved Python class or function signature, including parameter types, defaults, and docstrings.

### Go to Definition

Jump directly from a `_target_` string in a Hydra `yaml` file to the corresponding Python source definition.

Go to definition works on each segment of a `_target_`. In `pkg.models.Model.from_config`, `pkg` opens the package, `models` opens the module, and `Model` opens the class.

### Diagnostics

Real-time validation of your Hydra configs:

- Missing required parameters
- Unknown parameters
- Unresolved references and imports
- Invalid values for Hydra special keys
- Parameters provided both positionally via `_args_` and as keyword arguments
- Argument values whose type the parameter does not accept
- `yaml` syntax errors

Individual diagnostic rules can be disabled globally via the `hydrust.disabledRules` setting, or suppressed directly in your `yaml` files using `# hydrust: ignore[...]` comments.

**File-wide suppression** — place ignore comments in the file header (before any `yaml` content) to suppress rules for the entire file:

```yaml
# hydrust: ignore[missing-argument, unknown-argument]

db:
  _target_: my_module.DB
  host: localhost
```

**Inline suppression** — append an ignore comment to a specific line:

```yaml
db:
  _target_: my_module.DB
  host: localhost  # hydrust: ignore[unknown-argument]
```

Available rules: `missing-argument`, `unknown-argument`, `unresolved-reference`, `unresolved-import`, `invalid-hydra-parameter`, `parameter-already-assigned`, `too-many-positional-arguments`, `positional-only-parameter`, `yaml-syntax-error`, `invalid-argument-type`.

#### `_convert_` and `_recursive_` defaults

Argument types depend on how your code calls `instantiate`. With `_convert_="all"`, for example, a nested config is passed as a `dict`, not as a `DictConfig`. If a node does not set `_convert_` or `_recursive_`, Hydrust assumes `_convert_: none` and `_recursive_: true`, which are Hydra's defaults. If your code passes other values to `instantiate`, tell Hydrust in one of these ways:

- For one file, put a directive in the file header:

  ```yaml
  # hydrust: convert[all], recursive[false]

  model:
    _target_: my_module.Model
  ```

- For all files, set `hydrust.defaultConvert` and `hydrust.defaultRecursive`.

### Signature Help

Displays parameter information as you type, showing parameter names, types, and default values. Supports both keyword parameters for `_target_` and positional arguments within `_args_` sequences.

### Semantic Highlighting

Provides rich syntax highlighting for Hydra `yaml` files, colouring module paths, class, function and method names, parameter keys, and values with distinct token types.

## Python Environment Detection

Hydrust automatically detects your Python environment using the following priority:

1. `hydrust.pythonInterpreterPath` setting (if configured)
2. Python extension's active interpreter
3. `VIRTUAL_ENV` environment variable (ignored when empty)
4. `CONDA_PREFIX` environment variable, for a Conda or Pixi environment
5. `.venv` directory in workspace root (skipped when it is broken)
6. The active base Conda environment
7. `python3` or `python` on `PATH`
