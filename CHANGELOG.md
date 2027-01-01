# Change Log

## [Unreleased]

- `hydrust.serverVersion: latest` now also downloads hydrust server `v0.10.0`, and stops before `v0.11.0`.
- Hover works on the arguments of a `_target_`, for hydrust server `v0.10.0`.
- Hover on a key shows the value that it replaces, and go to definition opens that value, or the Python parameter of an argument, for hydrust server `v0.10.0`.
- Completion suggests `_target_` paths, argument names and values, and defaults-list groups and options, for hydrust server `v0.10.0`.
- Completion suggests the keys of the composed config, the `# hydrust:` directives, the `# @package` header and the resolvers of an interpolation, for hydrust server `v0.10.0`.
- A dataclass `_target_` takes its fields as arguments, for hydrust server `v0.10.0`. An unknown or missing argument of a dataclass is now an error.
- Rename Symbol works on the keys, groups and options of a config, in every config that uses them, for hydrust server `v0.10.0`. `hydrust.enableRename` turns it off.
- A rename or a move of a config, a Python module or a folder in the Explorer also changes the configs that use it, for hydrust server `v0.10.0`. `hydrust.enableRename` turns it off.
- Find All References works on the keys, groups, options, targets and arguments of a config, and lists the configs that use a Python class, function, argument or field, for hydrust server `v0.10.0`. The name under the cursor is highlighted in the open config. `hydrust.enableReferences` turns both off.
- Added the command `Hydrust: Show composed config`, for hydrust server `v0.10.0`. It opens the whole config of a launch, with the source of each value.
- Added quick fixes for an unknown option, an unknown key of an interpolation, and a config with no runtime context, for hydrust server `v0.10.0`. `hydrust.enableCodeActions` turns them off.
- Replaced the rule `unclear-import` with `not-statically-known` in `hydrust.rules` and `hydrust.disabledRules`, for hydrust server `v0.10.0`.

## [0.2.3]

- `hydrust.serverVersion: latest` now only downloads servers older than `v0.10.0`. A newer server that you install or pin still runs, with a warning to update the extension.
- Added the `semanticTokensRefresh` feature for hydrust server `v0.9.0`.
- Added `missing-value` to the rules accepted by `hydrust.disabledRules`, for hydrust server `v0.9.0`. It reports, at warning severity, an OmegaConf MISSING value (`???`).
- Added `kwargs-argument` to the rules accepted by `hydrust.disabledRules`, for hydrust server `v0.9.0`. It reports, at hint severity, a key that is not a named parameter and is passed through `**kwargs`.
- Added `unresolved-default` to the rules accepted by `hydrust.rules` and `hydrust.disabledRules`, for hydrust server `v0.9.0`. It reports, at error severity, a defaults-list entry that selects a config that is not in the config search path.
- Added `invalid-runtime-context` and `unsupported-override` to the rules accepted by `hydrust.rules` and `hydrust.disabledRules`, for hydrust server `v0.9.0`. `invalid-runtime-context` reports, at error severity, a runtime context that Hydra rejects. `unsupported-override` reports, at information severity, an override with a sweep function such as `range()`, `choice()` or `glob()`.
- Added `no-runtime-context` to the rules accepted by `hydrust.rules` and `hydrust.disabledRules`, for hydrust server `v0.9.0`. It reports, at hint severity, a config with a defaults list that is checked with no runtime context.
- Added `conflicting-fragment` to the rules accepted by `hydrust.rules` and `hydrust.disabledRules`, for hydrust server `v0.9.0`. It reports, at warning severity, a file marked as a fragment that a `config-name` of the project file names.
- Added `missing-default` to the rules accepted by `hydrust.rules` and `hydrust.disabledRules`, for hydrust server `v0.9.0`. It reports, at warning severity, an option that the defaults list leaves as `???` in a config that `@hydra.main` runs, when no runtime context is declared.
- Added `incomplete-runtime-context` to the rules accepted by `hydrust.rules` and `hydrust.disabledRules`, for hydrust server `v0.9.0`. It reports, at hint severity, a part of the composed config that is not checked.
- Added `unclear-import` to the rules accepted by `hydrust.rules` and `hydrust.disabledRules`, for hydrust server `v0.9.0`. It reports, at information severity, a `ConfigStore` config when it is unclear if the launching code imports the call that stores it.
- Added `unresolved-interpolation` to the rules accepted by `hydrust.rules` and `hydrust.disabledRules`, for hydrust server `v0.9.0`. It reports, at error severity, an interpolation that names a missing key.
- Added `unsupported-resolver` to the same settings, for hydrust server `v0.9.0`. It is a hint on a value from a resolver when hydrust does not know the type that the resolver returns.
- Hover, go to definition, completion and semantic highlighting work on interpolations, for hydrust server `v0.9.0`.
- Hydrust now reads the configs that the launching code and its imports store in `ConfigStore`, and go to definition opens them, for hydrust server `v0.9.0`.
- Go to definition on a defaults-list entry opens the config file it selects, for hydrust server `v0.9.0`.
- Added `hydrust.enableConfigStore`, which turns off the search for `ConfigStore` calls, for hydrust server `v0.9.0`.
- Added `hydrust.rules`, which sets each diagnostic rule to `error`, `warning`, `information`, `hint` or `off`, for hydrust server `v0.9.0`; an older server only applies its `off` entries, and the log says so.

## [0.2.2]

- Added `invalid-argument-type` to the rules accepted by `hydrust.disabledRules`, for hydrust server `v0.8.0`. It reports a config value whose type the `_target_`'s parameter does not accept.
- Added the `hydrust.defaultConvert` and `hydrust.defaultRecursive` settings, for hydrust server `v0.8.0`. They set the `_convert_` and `_recursive_` hydrust assumes when a file does not set them, such as when your code passes them to `instantiate`.

## [0.2.1]

- Added `yaml-syntax-error` to the rules accepted by `hydrust.disabledRules`, for hydrust server `v0.7.0`.

## [0.2.0]

- **Breaking:** renamed the `hydrust.traceServer` setting to `hydrust.trace.server`. The old setting never had any effect. The trace now appears only while the Hydrust Server output channel's log level is set to Trace. `hydrust.trace.server` only sets the detail level (`messages` or `verbose`), and `off` is no longer a valid value.
- **Breaking:** the extension now needs VS Code 1.91 or later (was 1.75), because it moves to vscode-languageclient 11.
- Fixed server install failing when the extension's storage path contains an apostrophe (e.g. a Windows user named `O'Brien`), `$`, a backtick or brackets

## [0.1.10]

- Added `positional-only-parameter` to the rules accepted by `hydrust.disabledRules`, for hydrust server `v0.6.0`. It reports a positional-only parameter passed by name instead of through `_args_`

## [0.1.9]

- Fixed Windows server install issue

## [0.1.8]

- With `importStrategy: fromEnvironment`, a `hydrust` installed in the selected Python environment is now found and used ahead of one on `PATH` for hydrust versions v0.5 or greater.

## [0.1.7]

- Prepared for the server binary being renamed to `hydrust` in server `v0.5.0`: releases, downloaded archives and cached binaries are recognised under either name, and the language server is now started with the `server` subcommand. Works unchanged against every server released so far, and against a `hydra-lsp` already on `PATH`

## [0.1.6]

- Fixed the extension failing to start when the GitHub API rate limit is exhausted
- Downloaded server binaries are now kept in global storage, so they survive extension updates
- The resolved `latest` server version is cached for a day, so starting the server no longer contacts GitHub when a binary is already installed
- `latest` is now resolved from the GitHub releases page, which is not subject to the API rate limit. The API is only used as a fallback, backing off after a rate-limit response
- If no version can be resolved and nothing is installed, a known-good server release is downloaded instead
- Added timeouts to server version and download requests

## [0.1.5]

- Updated for hydrust server `v0.4.0`
- Added `hydrust.numThreads` setting to control how many threads the server uses for analysis
- Removed the client-side `yaml` file watcher, as the server now registers the watchers it needs (`.py`, `.pyi`, and `.pth` files) itself
- Added `parameter-already-assigned` and `too-many-positional-arguments` to the rules accepted by `hydrust.disabledRules`, and replaced the removed `invalid-target` rule with `invalid-hydra-parameter`
- Added a server compatibility layer that works out what the running server version understands, and logs the settings and `disabledRules` entries it will ignore
- Added a `Hydrust: Show server info` command, which writes the resolved server version, the binary path, how it was found and any inactive settings to the output channel
- Removed the `hydrust.logLevel` setting, which no server version has ever read. Use the built-in `Developer: Set Log Level...` command to change the verbosity of the Hydrust output channels

## [0.1.4]

- Added fallback to on-disk executable if latest version search fails.

## [0.1.3]

- Fix to server restart race condition when reloading VSCode window

## [0.1.2]

- Updated docs for hydrust server `v0.3.0`
- Added server refresh for changes to `ms-python.python` interpreter path

## [0.1.1]

- Added feature toggles

## [0.1.0]

- Initial release
- Basic LSP client implementation
- Server startup and lifecycle management
- Logging and error handling
- Configuration settings for binary path, Python interpreter, and import strategy
- Commands for restarting server and viewing logs
