# Hydrust VS Code Extension

A VS Code extension providing intelligent language features for [Hydra](https://hydra.cc/) configuration files. Powered by a fast Rust-based language server [Hydrust](https://github.com/m-lyon/hydra-lsp).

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
- [Defaults List](https://hydra.cc/docs/tutorials/structured_config/defaults/) entries that select a non-existent config, when a [runtime context](#runtime-contexts) is provided

Set the severity of each diagnostic rule, or turn a rule off, with the `hydrust.rules` setting.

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

Available rules: `missing-argument`, `unknown-argument`, `unresolved-reference`, `unresolved-import`, `invalid-hydra-parameter`, `parameter-already-assigned`, `too-many-positional-arguments`, `positional-only-parameter`, `yaml-syntax-error`, `invalid-argument-type`, `missing-value`, `kwargs-argument`, `unresolved-default`, `invalid-launch`, `unsupported-override`.

#### `_convert_` and `_recursive_` defaults

Argument types depend on how your code calls `instantiate`. With `_convert_="all"`, for example, a nested config is passed as a `dict`, not as a `DictConfig`. If a node does not set `_convert_` or `_recursive_`, Hydrust assumes `_convert_: none` and `_recursive_: true`, which are Hydra's defaults. If your code passes other values to `instantiate`, tell Hydrust in one of these ways:

- For one file, put a directive in the file header:

  ```yaml
  # hydrust: convert[all], recursive[false]

  model:
    _target_: my_module.Model
  ```

- For all files, set `hydrust.defaultConvert` and `hydrust.defaultRecursive`.

#### Runtime contexts

> _Requires [Hydrust](https://github.com/m-lyon/hydra-lsp) v0.9.0 or later._

Hydra builds the config your code receives from a primary config, a config search path and overrides. Hydrust calls this the **runtime context** of a launch.

The examples below use this layout:

```text
conf/
  config.yaml
  db/mysql.yaml
  experiment/baseline.yaml
```

Declare a runtime context in one of these ways:

- For one file, put a `run` directive in the file header. It takes Hydra's command line arguments: `-cp` (config path), `-cn` (config name), `-cd` (config directory), `--main` and overrides.

  ```yaml
  # conf/experiment/baseline.yaml

  # @package _global_
  # hydrust: run[-cp .. -cn config +experiment=baseline]

  defaults:
    - override /db: sqlite  # unresolved-default: `db` has no option `sqlite`
  ```

  A relative path starts at the directory of the file.

- For many files, add a project file: `hydrust.toml`, or the `[tool.hydrust]` table of `pyproject.toml`. Hydrust looks for it in the workspace folder, then in each parent directory. `hydrust.toml` takes precedence if a directory has both.

  ```toml
  # hydrust.toml. In pyproject.toml, write [[tool.hydrust.context]].

  [[context]]
  config-path = "conf"
  config-name = "config"
  overrides = ["+experiment=*"]
  ```

  This block gives a runtime context to `conf/config.yaml`, and to each file in `conf/experiment/`, which runs as `+experiment=<file>`. Hydrust checks `conf/config.yaml` once for each of those files.

  | Key | Meaning |
  | --- | ------- |
  | `main` | `module:function`. Its `@hydra.main` decorator gives the config path and the config name |
  | `config-path` | The directory or `pkg://` package of the primary config (`-cp`) |
  | `config-name` | The primary config (`-cn`): one name or a list. A name can be a glob |
  | `config-dir` | An additional config directory (`-cd`). It can be a glob |
  | `overrides` | The overrides of the launch |
  | `exclude` | Files and directories the block does not apply to |

  Relative paths start at the directory of the project file.

A file can have several runtime contexts: more than one `run` directive, more than one matching `[[context]]` block, or both. Hydrust checks the file in each of them.

With a runtime context, Hydrust composes the launch as Hydra does: it reads the defaults lists, merges the configs and applies the overrides. It reports a launch that Hydra rejects as `invalid-launch`. Common causes:

- An override that changes a config group that no defaults list selects: `experiment=baseline`, when the launch needs `+experiment=baseline`.
- An `override` entry in a config with no `# @package _global_` header. Hydra looks for the group below the package of that config.
- An override that selects a config that does not exist: `db=sqlite`, with no `conf/db/sqlite.yaml`.

The diagnostic is on the defaults-list entry that causes the problem, or on the `run` directive when an override causes it. An override from the project file has no position in the config, so its diagnostic is on the first line of the file.

An override with a sweep function, such as `db.port=range(1,5)`, gets `unsupported-override`: Hydrust does not compose that launch.

For now, the argument rules, such as `missing-argument` and `unknown-argument`, still check each file on its own.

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
