/**
 * Boot the real server binary and check the extension reads it correctly.
 *
 * The compatibility layer's whole job is to understand what the server says
 * about itself. The unit tests exercise it against handwritten payloads, which
 * proves the parsing works but not that the payloads look anything like what
 * the server sends. This suite closes that gap: it does an `initialize`
 * handshake by hand and puts the real reply through the extension's own
 * `parseHydrustCapabilities` and `buildCompatReport`.
 *
 * The feature list is negotiated per connection, so it is checked from both
 * ends: a client asking for everything, and a client asking for nothing.
 *
 * Run with `npm run test:contract`. Not part of `npm test`: it needs a built
 * server binary.
 */

import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
    CLIENT_PROTOCOL_VERSION,
    FEATURE_COMPAT,
    FEATURE_COMPOSED_CONFIG,
    FEATURE_DIAGNOSTIC_REFRESH,
    FEATURE_PULL_DIAGNOSTICS,
    FEATURE_SEMANTIC_TOKENS_REFRESH,
    FEATURE_WATCHED_FILES,
    HydrustCapabilities,
    RULE_COMPAT,
    SERVER_ARGS,
    SETTING_COMPAT,
    advertisesPullDiagnostics,
    buildCompatReport,
    UNIFIED_BINARY_VERSION,
    formatServerVersion,
    isAtLeast,
    parseHydrustCapabilities,
    parseServerVersion,
    readServerInfoVersion,
} from '../../src/common/compatTable';
import { ALL_CAPABILITIES, NO_CAPABILITIES, initializeHandshake } from './lspClient';
import { REPO_ROOT } from './serverRepo';

/**
 * Where to find the server binary, and a clear complaint when it is missing.
 *
 * Either name is accepted, since this suite runs against whatever is in the
 * server checkout's target directory. Whichever is picked is launched with
 * `SERVER_ARGS`, as the extension does, so the handshake also checks that a
 * legacy `hydra-lsp` ignores the `server` argument.
 *
 * `hydrust` is tried first and, since the merge, is the only name `cargo
 * build` produces. A `hydra-lsp` in `target/debug` is now necessarily a stale
 * artefact of an older checkout, so it must never win silently — hence the
 * version gate as well as the ordering: a `hydrust` is taken only when it
 * reports the merged version, which a pre-merge CLI-only `hydrust` did not
 * have the `server` subcommand to back up.
 */
function requireBinary(): string {
    const targetDir = path.resolve(REPO_ROOT, '..', 'hydra-lsp', 'target', 'debug');
    const candidates = process.env.HYDRA_LSP_BINARY
        ? [path.resolve(process.env.HYDRA_LSP_BINARY)]
        : [
            path.join(targetDir, 'hydrust'),
            path.join(targetDir, 'hydrust.exe'),
            path.join(targetDir, 'hydra-lsp'),
            path.join(targetDir, 'hydra-lsp.exe'),
        ];

    const found = candidates.filter((candidate) => fs.existsSync(candidate));
    const isUnified = (candidate: string) =>
        path.basename(candidate).toLowerCase().replace(/\.exe$/, '') === 'hydrust';
    const merged = found.find((candidate) => {
        if (!isUnified(candidate)) {
            return false;
        }
        const result = spawnSync(candidate, ['--version'], { encoding: 'utf8', timeout: 10_000 });
        const version = parseServerVersion(result.stdout);
        return !!version && isAtLeast(version, UNIFIED_BINARY_VERSION);
    });
    const picked = merged ?? found.find((candidate) => !isUnified(candidate));
    if (picked) {
        return picked;
    }
    if (found.length > 0) {
        throw new Error(
            `Found ${found.join(', ')}, but it does not report ${formatServerVersion(UNIFIED_BINARY_VERSION)} ` +
            'or later, so it is not a language server (the pre-merge hydrust CLI?).\n' +
            'Build hydra-lsp, or point $HYDRA_LSP_BINARY at a server binary.'
        );
    }

    throw new Error(
        'No server binary was found, so there is nothing to check the extension against.\n' +
        `Looked in:\n${candidates.map((entry) => `  ${entry}`).join('\n')}\n\n` +
        'Build the server first:\n' +
        '  cd ../hydra-lsp && cargo build\n' +
        'or point $HYDRA_LSP_BINARY at an existing binary.\n\n' +
        'This suite deliberately fails rather than skipping: it is the only thing\n' +
        'that catches the extension and the server drifting apart, and a skip would\n' +
        'look green while checking nothing.'
    );
}

let binaryPath: string;
let workspace: string;

/** The reply from a client that advertised everything. */
let fullResult: unknown;
/** The reply from a client that advertised nothing. */
let bareResult: unknown;

beforeAll(async () => {
    binaryPath = requireBinary();
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'hydrust-contract-'));

    fullResult = (
        await initializeHandshake({
            binaryPath,
            args: [...SERVER_ARGS],
            capabilities: ALL_CAPABILITIES,
            rootPath: workspace,
        })
    ).initializeResult;
    bareResult = (
        await initializeHandshake({
            binaryPath,
            args: [...SERVER_ARGS],
            capabilities: NO_CAPABILITIES,
            rootPath: workspace,
        })
    ).initializeResult;
});

afterAll(() => {
    if (workspace) {
        fs.rmSync(workspace, { recursive: true, force: true });
    }
});

/** The capability block, insisting it is really there. */
function blockFrom(result: unknown): HydrustCapabilities {
    const parsed = parseHydrustCapabilities(result);
    expect(
        parsed,
        'The server sent no capabilities.experimental.hydrust block. Every server from ' +
        'v0.4.0 should send one, so either the binary is older than v0.4.0 or the block ' +
        'has been removed.'
    ).toBeDefined();
    return parsed!;
}

describe('the capability block the server really sends', () => {
    it('is present and speaks a protocol this client understands', () => {
        const block = blockFrom(fullResult);

        expect(block.protocolVersion).toBeDefined();
        expect(block.protocolVersion).toBeLessThanOrEqual(CLIENT_PROTOCOL_VERSION);
    });

    it('names itself with a version the extension can parse', () => {
        const version = readServerInfoVersion(fullResult);

        expect(version, 'serverInfo.version was missing or unparseable').toBeDefined();
        expect(formatServerVersion(version!)).toMatch(/^v\d+\.\d+\.\d+$/);
    });

    it('lists every setting the extension sends', () => {
        const block = blockFrom(fullResult);
        expect(block.supportedSettings).toBeDefined();

        const missing = SETTING_COMPAT.map((setting) => setting.key).filter(
            (key) => !block.supportedSettings!.includes(key)
        );
        expect(
            missing,
            `The extension sends these keys but the server does not read them: ${missing.join(', ')}. ` +
            'Either the server dropped support, or SETTING_COMPAT lists a key that was never real.'
        ).toEqual([]);
    });

    it('lists every rule code the extension offers', () => {
        const block = blockFrom(fullResult);
        expect(block.supportedRules).toBeDefined();

        const missing = RULE_COMPAT.map((rule) => rule.code).filter(
            (code) => !block.supportedRules!.includes(code)
        );
        expect(
            missing,
            `The extension offers these rule codes but the server does not accept them: ` +
            `${missing.join(', ')}. package.json would be offering the user a dead option.`
        ).toEqual([]);
    });

    it('reads no setting the extension has never heard of', () => {
        // Not a failure of the server, but it does mean the extension is
        // leaving something on the table, so it is worth surfacing.
        const block = blockFrom(fullResult);
        expect(block.supportedSettings).toBeDefined();

        const known = new Set(SETTING_COMPAT.map((setting) => setting.key));
        const extra = block.supportedSettings!.filter((key) => !known.has(key));

        expect(
            extra,
            `The server reads these settings that the extension never sends: ${extra.join(', ')}. ` +
            'Add them to SETTING_COMPAT and package.json, or the feature is unreachable.'
        ).toEqual([]);
    });

    it('accepts no rule code the extension never offers', () => {
        const block = blockFrom(fullResult);
        expect(block.supportedRules).toBeDefined();

        const known = new Set(RULE_COMPAT.map((rule) => rule.code));
        const extra = block.supportedRules!.filter((code) => !known.has(code));

        expect(
            extra,
            `The server accepts these rule codes that the extension never offers: ${extra.join(', ')}. ` +
            'Add them to RULE_COMPAT, the hydrust.disabledRules enum and the hydrust.rules properties.'
        ).toEqual([]);
    });
});

describe('the report the extension builds from it', () => {
    it('finds nothing to warn about, whatever the user configured', () => {
        const block = blockFrom(fullResult);
        const report = buildCompatReport({
            version: readServerInfoVersion(fullResult),
            capabilities: block,
            // Pretend the user changed every setting and listed every rule:
            // the worst case for spurious warnings.
            configuredSettings: SETTING_COMPAT.map((setting) => setting.configKey),
            configuredRules: RULE_COMPAT.map((rule) => rule.code),
            pullDiagnosticsAdvertised: advertisesPullDiagnostics(fullResult),
        });

        expect(report.authoritative).toBe(true);
        expect(report.protocolNewerThanClient).toBe(false);
        expect(
            report.unsupportedSettings.map((entry) => `${entry.name}: ${entry.reason}`),
            'The extension would warn the user about settings this server does read.'
        ).toEqual([]);
        expect(
            report.unsupportedRules.map((entry) => `${entry.name}: ${entry.reason}`),
            'The extension would warn the user about rules this server does accept.'
        ).toEqual([]);
    });

    it('knows about every feature name the server can send', () => {
        const block = blockFrom(fullResult);
        const known = new Set(FEATURE_COMPAT.map((feature) => feature.name));
        const unknownNames = (block.features ?? []).filter((name) => !known.has(name));

        // Unknown names are carried through rather than dropped, so this is a
        // nudge rather than a breakage. It still means FEATURE_COMPAT is behind.
        expect(
            unknownNames,
            `The server negotiated features the extension does not know: ${unknownNames.join(', ')}. ` +
            'Add them to FEATURE_COMPAT so the version-table fallback can reason about them.'
        ).toEqual([]);
    });
});

describe('feature negotiation', () => {
    it('turns everything on for a client that advertised everything', () => {
        const block = blockFrom(fullResult);

        expect(block.features).toBeDefined();
        expect([...block.features!].sort()).toEqual(
            [
                FEATURE_COMPOSED_CONFIG,
                FEATURE_DIAGNOSTIC_REFRESH,
                FEATURE_PULL_DIAGNOSTICS,
                FEATURE_SEMANTIC_TOKENS_REFRESH,
                FEATURE_WATCHED_FILES,
            ].sort()
        );

        const report = buildCompatReport({
            version: readServerInfoVersion(fullResult),
            capabilities: block,
            configuredSettings: [],
            configuredRules: [],
            pullDiagnosticsAdvertised: advertisesPullDiagnostics(fullResult),
        });
        expect(report.features).toEqual({
            [FEATURE_PULL_DIAGNOSTICS]: true,
            [FEATURE_WATCHED_FILES]: true,
            [FEATURE_DIAGNOSTIC_REFRESH]: true,
            [FEATURE_SEMANTIC_TOKENS_REFRESH]: true,
            [FEATURE_COMPOSED_CONFIG]: true,
        });
    });

    it('only leaves what needs nothing from the client on for a client that advertised nothing', () => {
        const block = blockFrom(bareResult);

        expect(
            block.features,
            'Only composedConfig works without a capability of the client. Anything else means the ' +
            'server is not really negotiating.'
        ).toEqual([FEATURE_COMPOSED_CONFIG]);

        const report = buildCompatReport({
            version: readServerInfoVersion(bareResult),
            capabilities: block,
            configuredSettings: [],
            configuredRules: [],
            pullDiagnosticsAdvertised: advertisesPullDiagnostics(bareResult),
        });
        expect(report.features).toEqual({
            [FEATURE_PULL_DIAGNOSTICS]: false,
            [FEATURE_WATCHED_FILES]: false,
            [FEATURE_DIAGNOSTIC_REFRESH]: false,
            [FEATURE_SEMANTIC_TOKENS_REFRESH]: false,
            [FEATURE_COMPOSED_CONFIG]: true,
        });
    });

    it('still reads the same settings and rules for a bare client', () => {
        // Negotiation is only about the optional behaviours. What the server
        // reads out of initializationOptions does not depend on the client.
        const full = blockFrom(fullResult);
        const bare = blockFrom(bareResult);

        expect(bare.supportedSettings).toEqual(full.supportedSettings);
        expect(bare.supportedRules).toEqual(full.supportedRules);
        expect(bare.protocolVersion).toBe(full.protocolVersion);
    });

    it('turns on exactly the one behaviour a partly-capable client asked for', async () => {
        const { initializeResult } = await initializeHandshake({
            binaryPath,
            args: [...SERVER_ARGS],
            rootPath: workspace,
            capabilities: {
                workspace: { didChangeWatchedFiles: { dynamicRegistration: true } },
            },
        });
        const block = blockFrom(initializeResult);

        expect(block.features).toEqual([FEATURE_WATCHED_FILES, FEATURE_COMPOSED_CONFIG]);
    });

    it('does not offer refresh to a client that only does pull diagnostics', async () => {
        const { initializeResult } = await initializeHandshake({
            binaryPath,
            args: [...SERVER_ARGS],
            rootPath: workspace,
            capabilities: { textDocument: { diagnostic: {} } },
        });
        const block = blockFrom(initializeResult);

        expect(block.features).toEqual([FEATURE_PULL_DIAGNOSTICS, FEATURE_COMPOSED_CONFIG]);
    });
});
