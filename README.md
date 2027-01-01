# Hydrust VS Code Extension

A VS Code extension providing intelligent language features for [Hydra](https://hydra.cc/) configuration files. Powered by a fast Rust-based language server [Hydrust](https://github.com/m-lyon/hydra-lsp).

If you use Hydra's `_target_` pattern to instantiate Python objects from `yaml` config files, Hydrust gives you hover documentation, go-to-definition, completion, diagnostics, signature help, and semantic highlighting. Supports the full set of Hydra special keys: `_target_`, `_args_`, `_partial_`, `_convert_`, and `_recursive_`.

## Features

Hydrust provides several intelligent features, each of which can be individually enabled or disabled in settings.

### Hover Information

Hover over a `_target_` value to see the resolved Python class or function signature, including parameter types, defaults, and docstrings.

Hover over an interpolation, such as `${db.port}`, to see its value.

Hover over an argument of a `_target_` to see its type, its default value and its text from a Google-style docstring.

Hover over a key to see the value that it replaces.

### Go to Definition

Jump directly from a `_target_` string in a Hydra `yaml` file to the corresponding Python source definition.

Go to definition works on each segment of a `_target_`. In `pkg.models.Model.from_config`, `pkg` opens the package, `models` opens the module, and `Model` opens the class.

On a defaults-list entry, it opens the config file. If the entry selects a config from `ConfigStore`, it opens the dataclass, or the `store` call, which needs a [runtime context](#runtime-contexts).

On an interpolation, it opens its definition.

On an argument of a `_target_`, it opens the Python parameter. On another key, it opens the value that the key replaces.

> _Defaults-list entries and interpolations require [Hydrust](https://github.com/m-lyon/hydra-lsp) v0.9.0 or later._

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
- Unresolved interpolations, when [runtime context](#runtime-contexts) is provided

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

### Completion

Suggests:

- `_target_` paths, and argument names and values.
- Entries for the defaults list.
- The keys of the composed config, with the value that each one replaces.
- The keys and resolvers of an interpolation.
- `# hydrust:` directives, including the options and the Python code of a `run` directive, and the `# @package` header.

### Rename

Rename Symbol (`F2`) renames all variables that reference the same object:

- Hydra `yaml` keys, including interpolations and the overrides that refer to them.
  - **_N.B._**: A key after a nested interpolation, such as `port` in `${servers.${env}.port}`, is not included in the rename.
- Defaults list entries, including the directory and filenames that they refer to.
- The classes, functions and arguments of a `_target_`, and the names of a `ConfigStore` config, including the Python code that defines them.

If you rename or move a config, a Python module or a folder in the Explorer, the defaults lists, overrides and `_target_` paths that use it follow.

### Find references

Find All References (`Shift+F12`) lists every place that uses a name:

- From a config: a key, a group, an option, or a `_target_` and its arguments, in the configs and the Python code.
- From Python code: a class, function, method, argument or dataclass field. Hydrust lists the configs, and your Python extension lists the Python code.
  - **_N.B._**: A use that Hydrust cannot confirm is not listed, such as `cfg.db.port` where `cfg` has no type.

In a config, Hydrust also highlights the other places that use the name under the cursor.

> _Requires [Hydrust](https://github.com/m-lyon/hydra-lsp) v0.10.0 or later._

### Quick Fixes

`Quick Fix...` (`Ctrl+.`) changes an unknown option or an unknown key of an interpolation to the closest name. For a config with no runtime context, it adds a `run` directive if the workspace has one `@hydra.main` function.

> _Requires [Hydrust](https://github.com/m-lyon/hydra-lsp) v0.10.0 or later._

### Signature Help

Displays parameter information as you type, showing parameter names, types, and default values. Supports both keyword parameters for `_target_` and positional arguments within `_args_` sequences.

### Semantic Highlighting

Provides rich syntax highlighting for Hydra `yaml` files, colouring module paths, class, function and method names, parameter keys, and values with distinct token types.

### Runtime contexts

> _Requires [Hydrust](https://github.com/m-lyon/hydra-lsp) v0.9.0 or later._

Hydra builds the [Output config](https://hydra.cc/docs/advanced/terminology/) consumed by your application from a primary config, a config search path and overrides. Hydrust calls this the **runtime context** of a launch, and when provided Hydrust can surface additional diagnostics.

Give a file a runtime context in one of these ways:

- For one file, put a `run` directive in the file header. It takes Hydra's command line arguments: `-cp` (config path), `-cn` (config name), `-cd` (config directory) and overrides. It must also name the code that launches the config: `--main module:function` for a `@hydra.main` function, or `--compose module:function` for a function that calls `compose`.

  Given the following workspace structure:

  ```text
  conf/
    config.yaml
    db/mysql.yaml
    experiment/baseline.yaml
  my_app/cli.py
  ```

  A runtime context for `conf/experiment/baseline.yaml` can be declared in the file itself:

  ```yaml
  # @package _global_
  # hydrust: run[--main my_app.cli:main -cp .. -cn config +experiment=baseline]

  defaults:
    - override /db: sqlite  # unresolved-default: `db` has no option `sqlite`
  ```

  relative paths start at the directory of the file.

- For many files, add a project file: `hydrust.toml`, or the `[tool.hydrust]` table of `pyproject.toml`. Hydrust looks for it in the workspace folder, then in each parent directory. `hydrust.toml` takes precedence if a directory has both.

  Given the same workspace structure as above, a runtime context for all files in `conf/experiment/` can be declared in the project file:

  ```toml
  # hydrust.toml. In pyproject.toml, write [[tool.hydrust.context]].

  [[context]]
  main = "my_app.cli:main"
  config-path = "conf"
  config-name = "config"
  overrides = ["+experiment=*"]
  ```

  This block gives a runtime context to `conf/config.yaml`, and to each file in `conf/experiment/`, which runs as `+experiment=<file>`.

  | Key | Meaning |
  | --- | ------- |
  | `main` | `module:function`. Its `@hydra.main` decorator gives the config path and the config name |
  | `compose` | `module:function`. Its `compose` call gives the config path and the config name. A block has either `main` or `compose` |
  | `config-path` | The directory or `pkg://` package of the primary config (`-cp`) |
  | `config-name` | The primary config (`-cn`): one name or a list. A name can be a glob |
  | `config-dir` | An additional config directory (`-cd`). It can be a glob |
  | `overrides` | The overrides of the launch |
  | `exclude` | Files and directories the block does not apply to |

  Relative paths start at the directory of the project file.

- For configs launched via `@hydra.main`, or Hydra's `initialize`, `initialize_config_module`, or `initialize_config_dir`, no additional declaration is needed, as Hydrust finds the Hydra calls in the Python files of the workspace.

  Given the same workspace structure as above, this code gives a runtime context to `conf/config.yaml`:

  ```python
  with initialize(config_path="conf", version_base=None):
      cfg = compose(config_name="config", overrides=["db=mysql"])
  ```

  Hydrust only reads arguments that are string literals, or module-level constants that hold string literals. `overrides` can also be a module-level list of strings.

A file can have several runtime contexts, from one or more of these ways. Hydrust checks the file in each of them.

#### Fragments

> _Requires [Hydrust](https://github.com/m-lyon/hydra-lsp) v0.9.0 or later._

A **fragment** is a config that other configs source and that never runs in isolation, such as a base file that several experiments list in their defaults. Mark one in the file header:

```yaml
# hydrust: fragment

model:
  _target_: my_module.Model  # another config supplies the other arguments
```

A fragment is incomplete on its own, so Hydrust does not report a missing argument or a `???` value when it checks the file alone.

Files in a config directory listed in `config-dir` are treated as fragments automatically if no `config-name` matches them.

### `ConfigStore` support

Hydrust provides partial support for configs that use the `ConfigStore` API. It has the following limitations:

- Only `ConfigStore` instances that are reachable through a runtime context, or discoverable from a `@hydra.main` or `compose` function in the workspace, are read.
- To find `ConfigStore` instances, Hydrust only follows imports one level deep. That is, it will follow imports from your own code into installed packages, but **not from one installed package into another**. It also **does not read** `hydra-zen` stores, or `store` calls on an object that a function returns.

If your project does not use the `ConfigStore` API, you can turn off `hydrust.enableConfigStore` for more efficient diagnostics.

### Show Composed Config

The command `Hydrust: Show composed config` opens the whole config of a launch that loads the open file. A comment gives the file or the override that supplies each value:

```yaml
db:
  host: localhost  # conf/db/mysql.yaml
  port: 3307       # override db.port=3307
```

> _Requires [Hydrust](https://github.com/m-lyon/hydra-lsp) v0.10.0 or later, and a [runtime context](#runtime-contexts)._

## Python Environment Detection

Hydrust automatically detects your Python environment using the following priority:

1. `hydrust.pythonInterpreterPath` setting (if configured)
2. Python extension's active interpreter
3. `VIRTUAL_ENV` environment variable (ignored when empty)
4. `CONDA_PREFIX` environment variable, for a Conda or Pixi environment
5. `.venv` directory in workspace root (skipped when it is broken)
6. The active base Conda environment
7. `python3` or `python` on `PATH`
