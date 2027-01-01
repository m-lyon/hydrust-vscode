/**
 * What each released server understands, and what it is called.
 *
 * The extension can be pointed at any released server binary, and older
 * servers quietly ignore settings they were never taught to read. This file
 * records which server release first read each setting and first accepted each
 * diagnostic rule code, so the extension can tell the user what is being
 * dropped instead of leaving them guessing.
 *
 * Everything here is a plain function or plain data. Nothing imports 'vscode',
 * so this file can be exercised by a plain node script or test runner without
 * an extension host.
 *
 * Evidence for every entry was read out of the tagged sources in the server
 * repository (github.com/m-lyon/hydra-lsp). Tag and line references are quoted
 * next to each entry so the table can be re-checked later.
 */

/** A server version with the leading 'v' and any suffix stripped off. */
export interface ServerVersion {
    major: number;
    minor: number;
    patch: number;
}

/** Where the extension found the server binary it is about to run. */
export type ServerSource = 'serverPath' | 'pythonEnvironment' | 'environment' | 'bundled';

/** Build a version literal. Only used to keep the table below readable. */
function ver(major: number, minor: number, patch: number): ServerVersion {
    return { major, minor, patch };
}

/**
 * Pull the first version-looking token out of arbitrary text.
 *
 * Deliberately forgiving: it copes with 'hydra-lsp 0.4.0', 'v0.3.0',
 * '0.3.0-dev' and a trailing newline, because the exact shape of `--version`
 * output is not something the extension should depend on. From v0.5.0 the
 * binary prints 'hydrust 0.5.0'. Note that this is `<binary> --version`, not
 * `<binary> server --version`.
 */
export function parseServerVersion(text: string | undefined): ServerVersion | undefined {
    if (!text) {
        return undefined;
    }
    const match = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(text);
    if (!match) {
        return undefined;
    }
    return {
        major: Number(match[1]),
        minor: Number(match[2]),
        patch: match[3] ? Number(match[3]) : 0,
    };
}

/** Render a version the way the release tags do, e.g. 'v0.3.0'. */
export function formatServerVersion(version: ServerVersion): string {
    return `v${version.major}.${version.minor}.${version.patch}`;
}

/** Negative when a is older, positive when a is newer, zero when equal. */
export function compareServerVersions(a: ServerVersion, b: ServerVersion): number {
    return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

/** True when `version` is `minimum` or anything newer. */
export function isAtLeast(version: ServerVersion, minimum: ServerVersion): boolean {
    return compareServerVersions(version, minimum) >= 0;
}

/**
 * What to call the project when talking to the user or writing a log line.
 *
 * Never used to build a path or look anything up: the name of the thing on
 * disk is version-dependent, and that is what the two functions below are for.
 */
export const DISPLAY_NAME = 'hydrust';

/**
 * The basename the archive and the executable had before the rename.
 *
 * Every release up to and including v0.4.0 ships a `hydra-lsp-<target>`
 * archive containing a `hydra-lsp` executable, confirmed against the v0.4.0
 * `dist-manifest.json`.
 */
export const LEGACY_BINARY_NAME = 'hydra-lsp';

/**
 * First release in which the crate, the binary and the release archive are all
 * called `hydrust`, and the language server is `hydrust server`.
 */
export const UNIFIED_BINARY_VERSION: ServerVersion = ver(0, 5, 0);

/**
 * Arguments the server is always launched with.
 *
 * Unconditional on purpose, with no version branch, so a wrong pre-launch
 * version guess can never stop the server starting. Every released server
 * tolerates it: pre-0.4.0 never parses argv at all (`git show
 * v0.3.0:src/main.rs`), and v0.4.0 falls through to the `_ =>` arm in
 * `handle_args` (v0.4.0 `src/main.rs:41`) — verified by running it, which
 * exits 0 with clean stdout and one note on stderr. From v0.5.0 it is the
 * subcommand that starts the language server. It looks like an oversight
 * otherwise, hence this comment.
 */
export const SERVER_ARGS: readonly string[] = ['server'];

/**
 * Every basename the archive and the executable have ever had, newest first.
 *
 * For the two places with no version to key off: scanning GitHub releases for
 * an asset (the scan is what determines the version) and looking for a server
 * on PATH (nothing has been launched yet). Everywhere else has a concrete
 * version and should use the functions below.
 */
export const BINARY_NAME_CANDIDATES: readonly string[] = [DISPLAY_NAME, LEGACY_BINARY_NAME];

/**
 * The basename used by a given server version, for both the release archive
 * and the executable inside it.
 *
 * `undefined` means old rather than new: every archive up to v0.4.0 is named
 * `hydra-lsp-<target>`, so guessing the new name for something unidentified
 * would break the versions that actually exist today.
 */
function binaryBaseName(version: ServerVersion | undefined): string {
    return version && isAtLeast(version, UNIFIED_BINARY_VERSION) ? DISPLAY_NAME : LEGACY_BINARY_NAME;
}

/**
 * Basename of the release archive for a version, without the `-<target>`
 * suffix or the extension.
 */
export function archiveName(version: ServerVersion | undefined): string {
    return binaryBaseName(version);
}

/**
 * Basename of the executable inside that archive, without any `.exe`.
 *
 * The same answer as `archiveName` for every version so far, but a different
 * question: one decides what is downloaded, the other what is run.
 */
export function serverExecutableName(version: ServerVersion | undefined): string {
    return binaryBaseName(version);
}

/**
 * The oldest server this client refuses to run.
 *
 * Set to the very first release on purpose. Every released server from v0.1.0
 * onwards speaks the same core LSP surface this client uses (full text sync,
 * hover, completion, signature help, goto definition, semantic tokens and push
 * diagnostics), and unknown keys in `initializationOptions.settings` are simply
 * skipped rather than treated as an error. No released version is genuinely
 * broken with this client, only less capable, so the extension warns instead of
 * refusing to start. Raise this only if a future client change actually stops
 * working against an old server.
 */
export const MINIMUM_SERVER_VERSION: ServerVersion = ver(0, 1, 0);

/**
 * The first server version this client does not support.
 *
 * Before v1, a server change that breaks released clients bumps the minor
 * version, so this is the next minor version. `latest` never resolves to it or
 * anything newer. A server the user chose still runs, with a warning. Raise this
 * for each minor release of the server, once the client works with it.
 * scripts/pin-server-version.mjs reads this line.
 */
export const UNSUPPORTED_SERVER_VERSION: ServerVersion = ver(0, 11, 0);

/** True for UNSUPPORTED_SERVER_VERSION, its prereleases, and anything newer. */
export function isTooNew(version: ServerVersion | undefined): boolean {
    return version !== undefined && isAtLeast(version, UNSUPPORTED_SERVER_VERSION);
}

/**
 * The highest `experimental.hydrust.protocolVersion` this extension knows how
 * to read. A server reporting a higher number is newer than this client, which
 * is worth a log line but is not an error.
 */
export const CLIENT_PROTOCOL_VERSION = 1;

/**
 * First release that describes itself through
 * `capabilities.experimental.hydrust` in its InitializeResult.
 */
export const CAPABILITY_NEGOTIATION_VERSION: ServerVersion = ver(0, 4, 0);

/**
 * What to assume when the server did not send a capability block and its
 * version could not be read.
 *
 * The absence of the block is itself a signal: every server from v0.4.0 sends
 * one, so a server without it is v0.3.0 or older. v0.3.0 is the most capable
 * version in that range, so assuming it keeps warnings to the things that are
 * genuinely unsupported by any old server rather than inventing complaints.
 */
export const ASSUMED_PRE_NEGOTIATION_VERSION: ServerVersion = ver(0, 3, 0);

/**
 * First release that reads the `rules` setting, a level for each rule code.
 * An older server only takes `disabledRules`, so only the `"off"` levels can
 * reach it.
 */
export const RULE_LEVELS_VERSION: ServerVersion = ver(0, 9, 0);

/** The levels the `rules` setting accepts for a rule code. */
export const RULE_LEVELS: readonly string[] = ['error', 'warning', 'information', 'hint', 'off'];

/** A setting the extension puts into `initializationOptions.settings`. */
export interface SettingCompat {
    /** Key inside `initializationOptions.settings`. */
    key: string;
    /** The VS Code setting that feeds it, without the 'hydrust.' prefix. */
    configKey: string;
    /**
     * First server release that reads the key, or undefined when no server
     * has ever read it.
     */
    since?: ServerVersion;
    /** Where that was confirmed in the server sources. */
    evidence: string;
}

/**
 * Settings the extension sends, and the release that started reading each one.
 *
 * Checked against every released tag by grepping each key in `src/` at that tag.
 */
export const SETTING_COMPAT: readonly SettingCompat[] = [
    {
        key: 'pythonInterpreter',
        configKey: 'pythonInterpreterPath',
        since: ver(0, 1, 0),
        evidence: 'v0.1.0 src/backend.rs:45 — read in the initialize handler; read by every later release.',
    },
    {
        key: 'disabledRules',
        configKey: 'disabledRules',
        since: ver(0, 2, 0),
        evidence: 'v0.2.0 src/backend.rs:162 — first appearance; absent from all v0.1.x tags, which have no DiagnosticRule type at all.',
    },
    {
        key: 'enableHover',
        configKey: 'enableHover',
        since: ver(0, 2, 0),
        evidence: 'v0.2.0 src/backend.rs:87 — FeatureToggles::from_json; absent from all v0.1.x tags.',
    },
    {
        key: 'enableCompletion',
        configKey: 'enableCompletion',
        since: ver(0, 2, 0),
        evidence: 'v0.2.0 src/backend.rs:88 — FeatureToggles::from_json.',
    },
    {
        key: 'enableSignatureHelp',
        configKey: 'enableSignatureHelp',
        since: ver(0, 2, 0),
        evidence: 'v0.2.0 src/backend.rs:89 — FeatureToggles::from_json.',
    },
    {
        key: 'enableGotoDefinition',
        configKey: 'enableGotoDefinition',
        since: ver(0, 2, 0),
        evidence: 'v0.2.0 src/backend.rs:90 — FeatureToggles::from_json.',
    },
    {
        key: 'enableSemanticTokens',
        configKey: 'enableSemanticTokens',
        since: ver(0, 2, 0),
        evidence: 'v0.2.0 src/backend.rs:91 — FeatureToggles::from_json.',
    },
    {
        key: 'enableDiagnostics',
        configKey: 'enableDiagnostics',
        since: ver(0, 2, 0),
        evidence: 'v0.2.0 src/backend.rs:92 — FeatureToggles::from_json.',
    },
    {
        key: 'enableRename',
        configKey: 'enableRename',
        since: ver(0, 10, 0),
        evidence: 'v0.10.0 src/backend/capabilities.rs (feature_toggles!) — new in v0.10.0.',
    },
    {
        key: 'enableReferences',
        configKey: 'enableReferences',
        since: ver(0, 10, 0),
        evidence: 'v0.10.0 src/backend/capabilities.rs (feature_toggles!) — new in v0.10.0.',
    },
    {
        key: 'enableCodeActions',
        configKey: 'enableCodeActions',
        since: ver(0, 10, 0),
        evidence: 'v0.10.0 src/backend/capabilities.rs (feature_toggles!) — new in v0.10.0.',
    },
    {
        key: 'enableConfigStore',
        configKey: 'enableConfigStore',
        since: ver(0, 9, 0),
        evidence: 'v0.9.0 src/backend/capabilities.rs (feature_toggles!) — new in v0.9.0.',
    },
    {
        key: 'numThreads',
        configKey: 'numThreads',
        since: ver(0, 4, 0),
        evidence: 'v0.4.0 src/backend.rs:867 — new in v0.4.0, read in the initialize handler.',
    },
    {
        key: 'defaultConvert',
        configKey: 'defaultConvert',
        since: ver(0, 8, 0),
        evidence: 'v0.8.0 src/backend/capabilities.rs:101 — new in v0.8.0, read in Settings::from_json.',
    },
    {
        key: 'defaultRecursive',
        configKey: 'defaultRecursive',
        since: ver(0, 8, 0),
        evidence: 'v0.8.0 src/backend/capabilities.rs:107 — new in v0.8.0, read in Settings::from_json.',
    },
    {
        key: 'rules',
        configKey: 'rules',
        since: RULE_LEVELS_VERSION,
        evidence: 'v0.9.0 src/backend/capabilities.rs — new in v0.9.0, read in Settings::from_json.',
    },
];

/** A diagnostic rule code that `hydrust.rules` and `hydrust.disabledRules` can name. */
export interface RuleCompat {
    /** The code as this extension spells it. */
    code: string;
    /** First server release whose `DiagnosticRule::from_code` accepts it. */
    since: ServerVersion;
    /** The code older servers used for the same rule, if it was renamed. */
    previousCode?: string;
    /** First release that accepted `previousCode`. */
    previousCodeSince?: ServerVersion;
    /** Where that was confirmed in the server sources. */
    evidence: string;
}

/**
 * Rule codes and when each became valid.
 *
 * `DiagnosticRule::from_code` returns None for anything it does not recognise
 * and the server drops the entry without comment, so a stale code in
 * `hydrust.disabledRules` looks applied but does nothing.
 *
 * No v0.1.x tag has a DiagnosticRule type at all, so on those servers the whole
 * `disabledRules` list is inert regardless of its contents.
 */
export const RULE_COMPAT: readonly RuleCompat[] = [
    {
        code: 'missing-argument',
        since: ver(0, 2, 0),
        evidence: 'v0.2.0 src/diagnostics.rs:33 in from_code; accepted by every later release.',
    },
    {
        code: 'unknown-argument',
        since: ver(0, 2, 0),
        evidence: 'v0.2.0 src/diagnostics.rs:34 in from_code; accepted by every later release.',
    },
    {
        code: 'unresolved-reference',
        since: ver(0, 2, 0),
        evidence: 'v0.2.0 src/diagnostics.rs:35 in from_code; accepted by every later release.',
    },
    {
        code: 'unresolved-import',
        since: ver(0, 2, 0),
        evidence: 'v0.2.0 src/diagnostics.rs:36 in from_code; accepted by every later release.',
    },
    {
        code: 'invalid-hydra-parameter',
        since: ver(0, 3, 0),
        previousCode: 'invalid-target',
        previousCodeSince: ver(0, 2, 0),
        evidence: 'Renamed in v0.3.0: v0.2.0 src/diagnostics.rs:37 accepts "invalid-target", v0.3.0 src/diagnostics.rs:44 accepts "invalid-hydra-parameter" and no longer accepts the old spelling. The v0.3.0 rule also absorbed extra checks, so the two are close but not identical.',
    },
    {
        code: 'parameter-already-assigned',
        since: ver(0, 3, 0),
        evidence: 'v0.3.0 src/diagnostics.rs:45 — new in v0.3.0, absent from v0.2.0 from_code.',
    },
    {
        code: 'too-many-positional-arguments',
        since: ver(0, 3, 0),
        evidence: 'v0.3.0 src/diagnostics.rs:46 — new in v0.3.0, absent from v0.2.0 from_code.',
    },
    {
        code: 'positional-only-parameter',
        since: ver(0, 6, 0),
        evidence: 'v0.6.0 src/diagnostics.rs:61 (PositionalOnlyParameter) — new in v0.6.0.',
    },
    {
        code: 'yaml-syntax-error',
        since: ver(0, 7, 0),
        evidence: 'v0.7.0 src/rules.rs:55 (YamlSyntaxError) — a rule since v0.7.0. Every release from v0.1.0 emits it as a diagnostic code, but from_code does not accept it before v0.7.0.',
    },
    {
        code: 'invalid-argument-type',
        since: ver(0, 8, 0),
        evidence: 'v0.8.0 src/rules.rs:56 (InvalidArgumentType) — new in v0.8.0.',
    },
    {
        code: 'missing-value',
        since: ver(0, 9, 0),
        evidence: 'v0.9.0 src/rules.rs (MissingValue) — new in v0.9.0.',
    },
    {
        code: 'kwargs-argument',
        since: ver(0, 9, 0),
        evidence: 'v0.9.0 src/rules.rs (KwargsArgument) — new in v0.9.0. Earlier releases emit the same hint without a code.',
    },
    {
        code: 'unresolved-default',
        since: ver(0, 9, 0),
        evidence: 'v0.9.0 src/rules.rs (UnresolvedDefault) — new in v0.9.0.',
    },
    {
        code: 'invalid-runtime-context',
        since: ver(0, 9, 0),
        evidence: 'v0.9.0 src/rules.rs (InvalidRuntimeContext) — new in v0.9.0.',
    },
    {
        code: 'unsupported-override',
        since: ver(0, 9, 0),
        evidence: 'v0.9.0 src/rules.rs (UnsupportedOverride) — new in v0.9.0.',
    },
    {
        code: 'no-runtime-context',
        since: ver(0, 9, 0),
        evidence: 'v0.9.0 src/rules.rs (NoRuntimeContext) — new in v0.9.0.',
    },
    {
        code: 'conflicting-fragment',
        since: ver(0, 9, 0),
        evidence: 'v0.9.0 src/rules.rs (ConflictingFragment) — new in v0.9.0.',
    },
    {
        code: 'missing-default',
        since: ver(0, 9, 0),
        evidence: 'v0.9.0 src/rules.rs (MissingDefault) — new in v0.9.0.',
    },
    {
        code: 'incomplete-runtime-context',
        since: ver(0, 9, 0),
        evidence: 'v0.9.0 src/rules.rs (IncompleteRuntimeContext) — new in v0.9.0.',
    },
    {
        code: 'not-statically-known',
        since: ver(0, 10, 0),
        previousCode: 'unclear-import',
        previousCodeSince: ver(0, 9, 0),
        evidence: 'Renamed in v0.10.0: v0.9.0 src/rules.rs (UnclearImport) accepts "unclear-import", v0.10.0 src/rules.rs (NotStaticallyKnown) accepts "not-statically-known" and no longer accepts the old spelling. The v0.10.0 rule also covers a target with several definitions.',
    },
    {
        code: 'unresolved-interpolation',
        since: ver(0, 9, 0),
        evidence: 'v0.9.0 src/rules.rs (UnresolvedInterpolation) — new in v0.9.0.',
    },
    {
        code: 'unsupported-resolver',
        since: ver(0, 9, 0),
        evidence: 'v0.9.0 src/rules.rs (UnsupportedResolver) — new in v0.9.0.',
    },
];

/** Optional server behaviours the extension may want to branch on. */
export const FEATURE_PULL_DIAGNOSTICS = 'pullDiagnostics';
export const FEATURE_WATCHED_FILES = 'watchedFiles';
export const FEATURE_DIAGNOSTIC_REFRESH = 'diagnosticRefresh';
export const FEATURE_SEMANTIC_TOKENS_REFRESH = 'semanticTokensRefresh';
export const FEATURE_COMPOSED_CONFIG = 'composedConfig';

/** A server behaviour and the release that introduced it. */
export interface FeatureCompat {
    name: string;
    since: ServerVersion;
    evidence: string;
}

/**
 * Optional behaviours, and when they arrived.
 *
 * The always-on capabilities are deliberately not listed here. Every released
 * tag from v0.1.0 to v0.3.0 advertises exactly the same set — full text sync,
 * hover, completion, signature help, goto definition and full-document semantic
 * tokens — so there is nothing to gate. (Only the signature help trigger
 * characters changed, from "(" and "," at v0.2.0 to ":", "-", "[" and "," at
 * v0.3.0 src/backend.rs:235.) Note also that the v0.2.0 feature toggles turn
 * features off inside the request handlers; the advertised capabilities stay
 * the same either way, so the toggles cannot be detected from the capability
 * set.
 *
 * This list is not closed. Servers may name features this extension has never
 * heard of, and new names can appear without the protocol version changing, so
 * everything downstream tests for membership rather than matching the list.
 *
 * The `since` versions below only decide what the fallback table assumes for a
 * server too old to describe itself. When a server does report its own
 * features, that list is negotiated per connection: it holds what the server
 * will actually do for this client, not everything the binary can do. So a name
 * missing from it means the behaviour is off for this session — usually because
 * the client never advertised the matching capability — rather than the server
 * being too old to have it.
 */
export const FEATURE_COMPAT: readonly FeatureCompat[] = [
    {
        name: FEATURE_PULL_DIAGNOSTICS,
        since: ver(0, 4, 0),
        evidence: 'v0.4.0 src/backend.rs:1013 — new in v0.4.0, sets diagnostic_provider (interFileDependencies true, workspaceDiagnostics false). Earlier releases push diagnostics only.',
    },
    {
        name: FEATURE_WATCHED_FILES,
        since: ver(0, 4, 0),
        evidence: 'v0.4.0 src/backend.rs:1097 registers the watcher in `initialized`, and src/backend.rs:1190 handles did_change_watched_files — new in v0.4.0.',
    },
    {
        name: FEATURE_DIAGNOSTIC_REFRESH,
        since: ver(0, 4, 0),
        evidence: 'v0.4.0 src/backend.rs:1277 — new in v0.4.0, sends workspace/diagnostic/refresh after a watched Python file changes.',
    },
    {
        name: FEATURE_SEMANTIC_TOKENS_REFRESH,
        since: ver(0, 9, 0),
        evidence: 'v0.9.0 src/backend/outbox.rs (semantic_tokens_refresh) — new in v0.9.0, sends workspace/semanticTokens/refresh after a watched file or an open config changes, because a _target_ token type now comes from the resolved definition, and a _target_ can be in another config.',
    },
    {
        name: FEATURE_COMPOSED_CONFIG,
        since: ver(0, 10, 0),
        evidence: 'v0.10.0 src/backend/handlers/composed_config.rs — new in v0.10.0, answers the custom request hydrust/composedConfig. It needs nothing from the client, so the server always names it.',
    },
];

/** The `experimental.hydrust` block a v0.4.0-or-later server sends back. */
export interface HydrustCapabilities {
    protocolVersion?: number;
    supportedSettings?: string[];
    supportedRules?: string[];
    features?: string[];
}

/** Narrow an unknown value to a plain object without throwing. */
function asRecord(value: unknown): Record<string, unknown> | undefined {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return undefined;
    }
    return value as Record<string, unknown>;
}

/** Keep only the strings out of an unknown value that should be a string list. */
function asStringList(value: unknown): string[] | undefined {
    if (!Array.isArray(value)) {
        return undefined;
    }
    return value.filter((entry): entry is string => typeof entry === 'string');
}

/**
 * Read `capabilities.experimental.hydrust` out of an InitializeResult.
 *
 * Every field is optional and anything unexpected is dropped, so a malformed or
 * partly-written block degrades to "we learned less" rather than an exception.
 * Returns undefined when the block is missing entirely, which is how every
 * server up to v0.3.0 behaves.
 */
export function parseHydrustCapabilities(initializeResult: unknown): HydrustCapabilities | undefined {
    const result = asRecord(initializeResult);
    const capabilities = asRecord(result?.capabilities);
    const experimental = asRecord(capabilities?.experimental);
    const block = asRecord(experimental?.hydrust);
    if (!block) {
        return undefined;
    }
    const protocolVersion = typeof block.protocolVersion === 'number' ? block.protocolVersion : undefined;
    return {
        protocolVersion,
        supportedSettings: asStringList(block.supportedSettings),
        supportedRules: asStringList(block.supportedRules),
        features: asStringList(block.features),
    };
}

/** Read `serverInfo.version` out of an InitializeResult. */
export function readServerInfoVersion(initializeResult: unknown): ServerVersion | undefined {
    const result = asRecord(initializeResult);
    const serverInfo = asRecord(result?.serverInfo);
    return typeof serverInfo?.version === 'string' ? parseServerVersion(serverInfo.version) : undefined;
}

/** True when the started server advertises pull diagnostics in the standard way. */
export function advertisesPullDiagnostics(initializeResult: unknown): boolean {
    const result = asRecord(initializeResult);
    const capabilities = asRecord(result?.capabilities);
    return capabilities?.diagnosticProvider !== undefined && capabilities?.diagnosticProvider !== null;
}

/** One thing the server will not act on, with a sentence explaining why. */
export interface UnsupportedEntry {
    /** The VS Code setting name, or the rule code, the user wrote. */
    name: string;
    /** Plain-language reason, suitable for showing to the user. */
    reason: string;
}

/** Everything the extension worked out about a particular running server. */
export interface CompatReport {
    /** Settings the user changed that this server will not read. */
    unsupportedSettings: UnsupportedEntry[];
    /** Rule codes the user listed that this server will not recognise. */
    unsupportedRules: UnsupportedEntry[];
    /** Feature name to whether the server has it. */
    features: Record<string, boolean>;
    /** True when the findings came from the server's own capability block. */
    authoritative: boolean;
    /** True when the server speaks a newer capability protocol than this client. */
    protocolNewerThanClient: boolean;
}

/** Inputs needed to work out what a server will ignore. */
export interface CompatInput {
    /** Server version, if it could be determined. */
    version?: ServerVersion;
    /** The parsed capability block, when the server sent one. */
    capabilities?: HydrustCapabilities;
    /** VS Code setting names (without the 'hydrust.' prefix) the user changed. */
    configuredSettings: string[];
    /** Rule codes the user put in hydrust.disabledRules or hydrust.rules. */
    configuredRules: string[];
    /**
     * Renames that were really applied to the payload that was sent.
     *
     * A renamed rule only reaches an old server if the payload was rewritten,
     * and the payload is built before the server has said which version it is.
     * When the pre-launch guess was wrong, or there was no guess at all, no
     * rewrite happened and the user still needs telling.
     */
    appliedRuleRewrites?: readonly RuleRewrite[];
    /** True when pull diagnostics were seen in the standard capability field. */
    pullDiagnosticsAdvertised?: boolean;
    /**
     * Set when `rules` was sent folded into `disabledRules`, as it is for a
     * server older than v0.9.0 or unidentified before launch: the codes whose
     * level other than `"off"` was therefore not sent.
     */
    foldedRuleLevels?: readonly string[];
}

/**
 * Settings the user changed that the server will not read. Client-only
 * settings such as hydrust.serverPath are never sent, so there is nothing for
 * the server to support and they are skipped.
 */
function findUnsupportedSettings(input: CompatInput, effectiveVersion: ServerVersion): UnsupportedEntry[] {
    const versionLabel = formatServerVersion(effectiveVersion);
    const sent = input.configuredSettings
        .map((configKey) => SETTING_COMPAT.find((setting) => setting.configKey === configKey))
        .filter((entry): entry is SettingCompat => entry !== undefined);

    /** Why the server does not read `entry`, or undefined when it does. */
    const unreadReason = (entry: SettingCompat): string | undefined => {
        if (input.capabilities) {
            const supported = input.capabilities.supportedSettings;
            return supported && !supported.includes(entry.key)
                ? `${DISPLAY_NAME} ${versionLabel} reports that it does not read '${entry.key}'.`
                : undefined;
        }
        if (!entry.since) {
            return `no released ${DISPLAY_NAME} reads '${entry.key}', so this setting does nothing.`;
        }
        if (!isAtLeast(effectiveVersion, entry.since)) {
            return `needs ${DISPLAY_NAME} ${formatServerVersion(entry.since)} or later; ${versionLabel} ignores it.`;
        }
        return undefined;
    };

    const unsupported: UnsupportedEntry[] = [];
    for (const entry of sent) {
        const reason =
            entry.key === 'rules' && input.foldedRuleLevels
                ? foldedRulesReason(input.foldedRuleLevels, unreadReason, versionLabel)
                : unreadReason(entry);
        if (reason) {
            unsupported.push({ name: entry.configKey, reason });
        }
    }
    return unsupported;
}

/**
 * Why `rules` did not fully apply when it was sent folded into `disabledRules`,
 * or undefined when every entry was `"off"` and the server reads that list.
 */
function foldedRulesReason(
    foldedRuleLevels: readonly string[],
    unreadReason: (entry: SettingCompat) => string | undefined,
    versionLabel: string
): string | undefined {
    const setting = (key: string) => SETTING_COMPAT.find((entry) => entry.key === key) as SettingCompat;
    const rules = setting('rules');
    const disabledRulesUnread = unreadReason(setting('disabledRules'));
    if (disabledRulesUnread) {
        return unreadReason(rules) ?? disabledRulesUnread;
    }
    if (foldedRuleLevels.length === 0) {
        return undefined;
    }
    const notApplied = `the levels of ${foldedRuleLevels.map((code) => `'${code}'`).join(', ')} were not applied`;
    if (!unreadReason(rules)) {
        return (
            `the ${DISPLAY_NAME} version was not known in time, so only the "off" entries were sent, ` +
            `through 'disabledRules', and ${notApplied}. Restarting the server will fix it.`
        );
    }
    return (
        `levels other than "off" need ${DISPLAY_NAME} ${formatServerVersion(RULE_LEVELS_VERSION)} or later; ` +
        `${versionLabel} only applied the "off" entries, through 'disabledRules', so ${notApplied}.`
    );
}

/** Rule codes the user named in hydrust.disabledRules or hydrust.rules that the server will not recognise. */
function findUnsupportedRules(input: CompatInput, effectiveVersion: ServerVersion): UnsupportedEntry[] {
    const versionLabel = formatServerVersion(effectiveVersion);

    if (input.capabilities) {
        const supported = input.capabilities.supportedRules;
        return input.configuredRules
            .filter((code) => supported && !supported.includes(code))
            .map((code) => ({
                name: code,
                reason: `${DISPLAY_NAME} ${versionLabel} does not know this rule code, so the entry does nothing.`,
            }));
    }

    const rewrittenCodes = new Set((input.appliedRuleRewrites ?? []).map((rewrite) => rewrite.from));
    const foldedCodes = new Set(input.foldedRuleLevels ?? []);

    const unsupported: UnsupportedEntry[] = [];
    for (const code of input.configuredRules) {
        const entry = RULE_COMPAT.find((rule) => rule.code === code);
        if (!entry) {
            unsupported.push({
                name: code,
                reason: 'not a rule code this extension knows about, so no server will match it.',
            });
            continue;
        }
        if (isAtLeast(effectiveVersion, entry.since)) {
            continue;
        }
        if (entry.previousCode && entry.previousCodeSince && isAtLeast(effectiveVersion, entry.previousCodeSince)) {
            if (rewrittenCodes.has(code)) {
                // The payload really was sent with the older spelling, so the
                // rule is switched off and there is nothing to report.
                continue;
            }
            if (foldedCodes.has(code)) {
                continue;
            }
            unsupported.push({
                name: code,
                reason:
                    `${DISPLAY_NAME} ${versionLabel} calls this rule '${entry.previousCode}', and the ` +
                    'version was not known in time to send it under that name. Restarting the server ' +
                    'will fix it.',
            });
            continue;
        }
        unsupported.push({
            name: code,
            reason: `added in ${DISPLAY_NAME} ${formatServerVersion(entry.since)}; ${versionLabel} ignores it.`,
        });
    }
    return unsupported;
}


function findFeatures(input: CompatInput, effectiveVersion: ServerVersion): Record<string, boolean> {
    const features: Record<string, boolean> = {};
    const reported = input.capabilities?.features;

    if (reported) {
        for (const feature of FEATURE_COMPAT) {
            features[feature.name] = reported.includes(feature.name);
        }
        // Servers are free to add feature names without bumping the protocol
        // version, so carry through anything this extension has not heard of
        // rather than dropping it.
        for (const name of reported) {
            if (!Object.prototype.hasOwnProperty.call(features, name)) {
                features[name] = true;
            }
        }
        return features;
    }

    for (const feature of FEATURE_COMPAT) {
        if (feature.name === FEATURE_PULL_DIAGNOSTICS && input.pullDiagnosticsAdvertised !== undefined) {
            // The standard diagnosticProvider field is reliable on every
            // version, so prefer it over guessing from the version number.
            features[feature.name] = input.pullDiagnosticsAdvertised;
        } else {
            features[feature.name] = isAtLeast(effectiveVersion, feature.since);
        }
    }
    return features;
}


export function buildCompatReport(input: CompatInput): CompatReport {
    const effectiveVersion = input.version ?? ASSUMED_PRE_NEGOTIATION_VERSION;

    const unsupportedSettings = findUnsupportedSettings(input, effectiveVersion);

    // If the server does not read disabledRules at all there is no point
    // listing each individual rule as well; the one line covers it.
    const disabledRulesIgnored = unsupportedSettings.some((entry) => entry.name === 'disabledRules');
    const unsupportedRules = disabledRulesIgnored ? [] : findUnsupportedRules(input, effectiveVersion);

    const protocolVersion = input.capabilities?.protocolVersion;
    const protocolNewerThanClient = protocolVersion !== undefined && protocolVersion > CLIENT_PROTOCOL_VERSION;

    return {
        unsupportedSettings,
        unsupportedRules,
        features: findFeatures(input, effectiveVersion),
        authoritative: input.capabilities !== undefined,
        protocolNewerThanClient,
    };
}

/** A rule code that had to be spelled differently for an older server. */
export interface RuleRewrite {
    from: string;
    to: string;
}

/** The outcome of adjusting a disabled-rules list for a particular server. */
export interface RuleTransformResult {
    rules: string[];
    rewrites: RuleRewrite[];
}

/**
 * Rewrite rule codes that were renamed, so an older server still matches them.
 *
 * This covers 'invalid-hydra-parameter', which v0.2.0 spelled 'invalid-target',
 * and 'not-statically-known', which v0.9.0 spelled 'unclear-import'. Nothing is
 * rewritten when the version is unknown: guessing wrong would send a stale code
 * to a modern server, which is worse than leaving the list alone.
 */
export function transformDisabledRules(
    rules: readonly string[],
    version: ServerVersion | undefined
): RuleTransformResult {
    if (!version) {
        return { rules: [...rules], rewrites: [] };
    }
    const rewrites: RuleRewrite[] = [];
    const rewritten = rules.map((code) => {
        const entry = RULE_COMPAT.find((rule) => rule.code === code);
        if (!entry || !entry.previousCode || !entry.previousCodeSince) {
            return code;
        }
        const tooNewForThisServer = !isAtLeast(version, entry.since);
        const oldNameWorks = isAtLeast(version, entry.previousCodeSince);
        if (tooNewForThisServer && oldNameWorks) {
            rewrites.push({ from: code, to: entry.previousCode });
            return entry.previousCode;
        }
        return code;
    });
    return { rules: rewritten, rewrites };
}

/** The `rules` entries whose level is one the server accepts, and the rest. */
function readRuleLevels(value: unknown): { levels: Record<string, string>; droppedLevels: string[] } {
    const levels: Record<string, string> = {};
    const droppedLevels: string[] = [];
    for (const [code, level] of Object.entries(asRecord(value) ?? {})) {
        if (typeof level === 'string' && RULE_LEVELS.includes(level)) {
            levels[code] = level;
        } else {
            droppedLevels.push(code);
        }
    }
    return { levels, droppedLevels };
}

/** What `transformSettingsPayload` produced, and what it had to change to get there. */
export interface SettingsTransformResult {
    payload: Record<string, unknown>;
    rewrites: RuleRewrite[];
    /** `disabledRules` entries that are not strings. */
    droppedRules: unknown[];
    /** `rules` codes whose level is not one of RULE_LEVELS. */
    droppedLevels: string[];
    /** See CompatInput.foldedRuleLevels. Undefined when `rules` was sent as it is. */
    foldedRuleLevels?: string[];
}

/**
 * Apply every payload adjustment the server needs.
 *
 * Returns a fresh object; the input is left untouched.
 */
export function transformSettingsPayload(
    payload: Readonly<Record<string, unknown>>,
    version: ServerVersion | undefined
): SettingsTransformResult {
    const next: Record<string, unknown> = { ...payload };
    if (!('disabledRules' in next) && !('rules' in next)) {
        return { payload: next, rewrites: [], droppedRules: [], droppedLevels: [] };
    }
    const disabledRules = Array.isArray(next.disabledRules) ? next.disabledRules : [];
    const legacy = disabledRules.filter((entry): entry is string => typeof entry === 'string');
    const droppedRules = disabledRules.filter((entry) => typeof entry !== 'string');
    const { levels, droppedLevels } = readRuleLevels(next.rules);
    delete next.disabledRules;
    delete next.rules;

    if (version && isAtLeast(version, RULE_LEVELS_VERSION)) {
        const merged: Record<string, string> = {};
        for (const code of legacy) {
            merged[code] = 'off';
        }
        Object.assign(merged, levels);
        const codes = Object.keys(merged);
        const { rules: sentCodes, rewrites } = transformDisabledRules(codes, version);
        next.rules = Object.fromEntries(sentCodes.map((code, index) => [code, merged[codes[index]]]));
        return { payload: next, rewrites, droppedRules, droppedLevels };
    }

    const off = new Set(legacy.filter((code) => levels[code] === undefined || levels[code] === 'off'));
    const foldedRuleLevels: string[] = [];
    for (const [code, level] of Object.entries(levels)) {
        if (level === 'off') {
            off.add(code);
        } else {
            foldedRuleLevels.push(code);
        }
    }
    const { rules, rewrites } = transformDisabledRules([...off], version);
    next.disabledRules = rules;
    return { payload: next, rewrites, droppedRules, droppedLevels, foldedRuleLevels };
}
