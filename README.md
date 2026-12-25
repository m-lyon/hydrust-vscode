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
- Selecting a missing or invalid [Defaults List](https://hydra.cc/docs/tutorials/structured_config/defaults/) entry or override, when [runtime context](#runtime-contexts) is provided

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

For the available rules, see the `hydrust.rules` setting.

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

Hydra builds the [Output config](https://hydra.cc/docs/advanced/terminology/) consumed by your application from a primary config, a config search path and overrides. Hydrust calls this the **runtime context** of a launch, and when provided Hydrust can surface additional diagnostics.

A project with a standard layout needs no declaration: Hydrust reads runtime contexts from the [Python code](#runtime-contexts-from-python-code). To declare a runtime context, use one of these ways:

- For one file, put a `run` directive in the file header. It takes Hydra's command line arguments: `-cp` (config path), `-cn` (config name), `-cd` (config directory), `--main` and overrides.

  Given the following workspace structure:

  ```text
  conf/
    config.yaml
    db/mysql.yaml
    experiment/baseline.yaml
  ```

  A runtime context for `conf/experiment/baseline.yaml` can be declared in the file itself:

  ```yaml
  # @package _global_
  # hydrust: run[-cp .. -cn config +experiment=baseline]

  defaults:
    - override /db: sqlite  # unresolved-default: `db` has no option `sqlite`
  ```

  relative paths start at the directory of the file.

- For many files, add a project file: `hydrust.toml`, or the `[tool.hydrust]` table of `pyproject.toml`. Hydrust looks for it in the workspace folder, then in each parent directory. `hydrust.toml` takes precedence if a directory has both.

  Given the same workspace structure as above, a runtime context for all files in `conf/experiment/` can be declared in the project file:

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

  Relative paths start at the directory of the project file.

A file can have several runtime contexts: more than one `run` directive, more than one matching `[[context]]` block, or both. Hydrust checks the file in each of them.

##### Runtime contexts from Python code

Hydrust reads the `@hydra.main`, `initialize`, `initialize_config_module`, `initialize_config_dir` and `compose` calls in the Python files of the workspace. Each call gives a runtime context to the primary config that it names:

```python
with initialize(config_path="conf", version_base=None):
    cfg = compose(config_name="config", overrides=["db=mysql"])  # a runtime context for conf/config.yaml
```

A declared runtime context wins: a file that has one gets none from Python code. The arguments must be string literals, or module-level constants that hold one. `overrides` can also be a module-level list of strings. Hydrust skips any other call, so declare those runtime contexts. If only the overrides cannot be read, the `no-runtime-context` hint gives the reason.

An override that Hydra rejects is an error in the config, and the message names the Python call. To silence a call that fails on purpose, put `# hydrust: ignore[invalid-runtime-context]` on any line of the call.

If the defaults list leaves an option as `???`, a `compose` call gives the same error. `@hydra.main` gives a `missing-default` warning, because the command line can select the option. Add a `run` directive that selects one to check the config.

#### Fragments

> _Requires [Hydrust](https://github.com/m-lyon/hydra-lsp) v0.9.0 or later._

A **fragment** is a config that other configs source and that never runs in isolation, such as a base file that several experiments list in their defaults. Mark one in the file header:

```yaml
# hydrust: fragment

model:
  _target_: my_module.Model  # another config supplies the other arguments
```

A fragment is incomplete on its own, so Hydrust does not report a missing argument or a `???` value when it checks the file alone. If a runtime context loads the fragment and the argument or value is still missing there, Hydrust reports it.

Files in a config directory listed in `config-dir` are treated as fragments automatically if no `config-name` matches them.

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
