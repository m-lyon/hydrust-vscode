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
- Defaults-list entries that select a config that does not exist, for a file that has a [runtime context](#runtime-contexts)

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

Available rules: `missing-argument`, `unknown-argument`, `unresolved-reference`, `unresolved-import`, `invalid-hydra-parameter`, `parameter-already-assigned`, `too-many-positional-arguments`, `positional-only-parameter`, `yaml-syntax-error`, `invalid-argument-type`, `missing-value`, `kwargs-argument`, `unresolved-default`.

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

_(requires hydrust v0.9.0 or later)_

Hydra builds the config your code receives from a primary config, a config search path and overrides. Hydrust calls this the **runtime context** of a launch. The arguments of one `_target_` are often split over several files: a base config sets some of them, and an experiment file sets the rest. A file on its own does not say which launch it is part of. A runtime context tells Hydrust that, so that it checks the file as part of that launch.

With a runtime context, Hydrust reports `unresolved-default`: a defaults-list entry that selects an option its config group does not have. This is a warning. Hydrust does not report it for a file that has no runtime context. Hydrust does not yet merge the files of a launch, so the other rules still check each file on its own.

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
  # hydrust: run[-cp .. -cn config +experiment=baseline]

  defaults:
    - override /db: sqlite  # unresolved-default: `db` has no option `sqlite`
  ```

  This is `conf/experiment/baseline.yaml`. A relative path starts at the directory of the file. The config path comes only from `-cp` or from `--main`, never from the location of the file. The launch must load the file that holds the directive. If it does not, the directive gets an `invalid-hydra-parameter` error.

- For many files, add a project file: `hydrust.toml`, or the `[tool.hydrust]` table of `pyproject.toml`. Hydrust looks for it in the workspace folder, then in each parent directory. `hydrust.toml` takes precedence if a directory has both.

  ```toml
  # hydrust.toml. In pyproject.toml, write [[tool.hydrust.context]].
  [[context]]
  config-path = "conf"
  config-name = "config"
  overrides = ["+experiment=*"]
  ```

  This block gives a runtime context to `conf/config.yaml`, and to each file in `conf/experiment/`, which runs as `+experiment=<file>`.

  | Key | Meaning |
  | --- | ------- |
  | `main` | `module:function`. Its `@hydra.main` decorator gives the config path and the config name |
  | `config-path` | The directory or `pkg://` package of the primary config (`-cp`) |
  | `config-name` | The primary config (`-cn`): one name or a list. A name can be a glob |
  | `config-dir` | An additional config directory (`-cd`). It can be a glob |
  | `overrides` | The overrides of the launch |
  | `exclude` | Files and directories the block does not apply to |

  Relative paths start at the directory of the project file. Hydrust reads a changed project file without a restart. If the project file has an error, such as an unknown key, Hydrust uses no project contexts, and the Hydrust Server output channel shows a warning.

A file can have several runtime contexts: more than one `run` directive, more than one matching `[[context]]` block, or both. Hydrust checks the file in each of them.

See the [hydrust README](https://github.com/m-lyon/hydra-lsp#runtime-context) for the full reference. It also describes `hydrust check call`, which checks one launch from the command line.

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
