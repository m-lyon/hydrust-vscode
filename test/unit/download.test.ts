/**
 * Tests for how the downloaded server is found, resolved and installed.
 *
 * `https` is replaced with a routing stub so each test decides exactly what
 * GitHub answers, including outright failures, and can check which requests
 * were made. Archives are real tar.xz files so the extraction path runs too.
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import { execFileSync, spawnSync } from 'child_process';
import type * as vscode from 'vscode';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

interface Reply {
    status: number;
    headers?: Record<string, string>;
    body?: string | Buffer;
}

/** A URL either gets a fixed reply, a reply built from the request, or a connection error. */
type Route = Reply | ((headers: Record<string, string>) => Reply) | 'network-error' | 'timeout' | 'stall-midway';

const net = vi.hoisted(() => ({
    routes: new Map<string, unknown>(),
    calls: [] as { method: string; url: string; headers: Record<string, string> }[],
}));

vi.mock('https', async () => {
    const { EventEmitter } = await import('events');
    const { Readable } = await import('stream');

    function request(
        url: string,
        options: { method?: string; headers?: Record<string, string> },
        callback: (response: unknown) => void
    ) {
        let response: { destroy(err: Error): void } | undefined;
        const req = Object.assign(new EventEmitter(), {
            destroy: (err: Error) =>
                setImmediate(() => {
                    response?.destroy(err);
                    req.emit('error', err);
                }),
            end: () =>
                setImmediate(() => {
                    const method = options.method ?? 'GET';
                    const headers = options.headers ?? {};
                    net.calls.push({ method, url, headers });
                    const route = net.routes.get(url) as Route | undefined;
                    if (route === 'timeout') {
                        req.emit('timeout');
                        return;
                    }
                    if (route === 'stall-midway') {
                        // Part of the body arrives, then nothing more until the idle timeout.
                        const body = new Readable({ read: () => undefined });
                        body.push(Buffer.alloc(1024, 1));
                        response = Object.assign(body, { statusCode: 200, statusMessage: '', headers: {} });
                        callback(response);
                        setTimeout(() => req.emit('timeout'), 20);
                        return;
                    }
                    if (route === undefined || route === 'network-error') {
                        req.emit('error', new Error(`connect ECONNREFUSED (${url})`));
                        return;
                    }
                    const reply = typeof route === 'function' ? route(headers) : route;
                    const chunks = method === 'HEAD' || reply.body === undefined ? [] : [Buffer.from(reply.body)];
                    response = Object.assign(Readable.from(chunks), {
                        statusCode: reply.status,
                        statusMessage: '',
                        headers: reply.headers ?? {},
                    });
                    callback(response);
                }),
        });
        return req;
    }

    return { request, default: { request } };
});

import {
    API_BACKOFF_KEY,
    API_ETAG_CACHE_KEY,
    FAILED_INSTALL_KEY,
    LATEST_TAG_CACHE_KEY,
    LATEST_TAG_TTL_MS,
    MAX_API_BACKOFF_MS,
    MIN_API_BACKOFF_MS,
    PRUNE_UNUSED_MS,
    STALE_STAGING_MS,
    TAG_PATTERN,
    compareVersionsDesc,
    ensureServer,
    extractServerArchive,
    findExistingExecutable,
    isRateLimited,
    markVersionUsed,
    pickReleaseForPlatform,
    quotePowerShellLiteral,
    rateLimitRetryTime,
    versionLastUsedKey,
} from '../../src/common/download';
import {
    FALLBACK_SERVER_VERSION,
    getArchiveDirectoryName,
    getArchiveFileName,
    getArchiveFileNameCandidates,
    getDownloadUrl,
    getExecutablePath,
    getLibsRoot,
    getPlatformInfo,
} from '../../src/common/constants';
import { LEGACY_BINARY_NAME, UNSUPPORTED_SERVER_VERSION, formatServerVersion, isTooNew, parseServerVersion } from '../../src/common/compatTable';
import { TAG_PATTERN as SCRIPT_TAG_PATTERN, compareTagsDesc, pickPinnableRelease, platformAssetsFor, readUnsupportedVersion, rewritePin } from '../../scripts/pin-server-version.mjs';
import { createStubExtensionContext, resetVscodeStub, stub } from '../stubs/vscode';

const TOO_NEW = formatServerVersion(UNSUPPORTED_SERVER_VERSION);

const RELEASES_PAGE = 'https://github.com/m-lyon/hydra-lsp/releases/latest';
const RELEASES_API = 'https://api.github.com/repos/m-lyon/hydra-lsp/releases?per_page=100';

let scratchDir: string;
let context: ReturnType<typeof createStubExtensionContext>;
let archive: Buffer;

function asExtensionContext(value: unknown): vscode.ExtensionContext {
    return value as vscode.ExtensionContext;
}

function ensure(version = 'latest') {
    return ensureServer(version, asExtensionContext(context));
}

function assetUrl(tag: string): string {
    return getDownloadUrl(tag, getPlatformInfo());
}

/** The pre-rename asset name every fixture archive in this file is built as. */
function assetName(): string {
    const info = getPlatformInfo();
    return `${LEGACY_BINARY_NAME}-${info.platform}.${info.archiveExt}`;
}

function redirectTo(tag: string): Reply {
    return { status: 302, headers: { location: `https://github.com/m-lyon/hydra-lsp/releases/tag/${tag}` } };
}

/** Make GitHub serve a working archive and checksum for a release. */
function publishRelease(tag: string, checksum = crypto.createHash('sha256').update(archive).digest('hex')): void {
    net.routes.set(assetUrl(tag), { status: 200, body: archive });
    net.routes.set(`${assetUrl(tag)}.sha256`, { status: 200, body: `${checksum}  ${assetName()}\n` });
}

/** Put a binary on disk as if a release had been installed earlier. */
function installOnDisk(tag: string): string {
    const executable = getExecutablePath(context, tag);
    fs.mkdirSync(path.dirname(executable), { recursive: true });
    fs.writeFileSync(executable, 'installed');
    return executable;
}

function requested(url: string): number {
    return net.calls.filter((call) => call.url === url).length;
}

beforeAll(() => {
    // A real archive with the pre-rename layout releases used up to v0.4.x, so
    // extraction is exercised. Every `publishRelease` call in this file uses a
    // tag from that era; naming across the rename is covered separately.
    const buildDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hydrust-archive-'));
    const info = getPlatformInfo();
    const dirName = `${LEGACY_BINARY_NAME}-${info.platform}`;
    const inner = path.join(buildDir, dirName);
    fs.mkdirSync(inner);
    fs.writeFileSync(path.join(inner, `${LEGACY_BINARY_NAME}${info.executableSuffix}`), '#!/bin/sh\n');
    const archivePath = path.join(buildDir, 'server.tar.xz');
    execFileSync('tar', ['-cJf', archivePath, '-C', buildDir, dirName]);
    archive = fs.readFileSync(archivePath);
    fs.rmSync(buildDir, { recursive: true, force: true });
});

beforeEach(() => {
    resetVscodeStub();
    net.routes.clear();
    net.calls = [];
    scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hydrust-download-'));
    context = createStubExtensionContext(scratchDir);
});

afterEach(() => {
    fs.rmSync(scratchDir, { recursive: true, force: true });
});

afterAll(() => {
    vi.restoreAllMocks();
});

describe.skipIf(process.platform === 'win32')('ensureServer', () => {
    it('keeps downloads in global storage, which survives extension updates', () => {
        expect(getLibsRoot(context)).toBe(path.join(context.globalStorageUri.fsPath, 'libs'));
        expect(getLibsRoot(context).startsWith(path.join(scratchDir, 'globalStorage'))).toBe(true);
    });

    it('makes no requests when the latest tag was resolved recently and is installed', async () => {
        const executable = installOnDisk('v0.4.0');
        stub.globalState.set(LATEST_TAG_CACHE_KEY, { tag: 'v0.4.0', checkedAt: Date.now() - 60_000 });

        await expect(ensure()).resolves.toEqual({ path: executable, version: 'v0.4.0' });
        expect(net.calls).toEqual([]);
    });

    it('resolves latest from the releases page redirect, not the API, once the cache is stale', async () => {
        const executable = installOnDisk('v0.4.2');
        stub.globalState.set(LATEST_TAG_CACHE_KEY, { tag: 'v0.4.0', checkedAt: Date.now() - LATEST_TAG_TTL_MS - 1 });
        net.routes.set(RELEASES_PAGE, redirectTo('v0.4.2'));

        await expect(ensure()).resolves.toEqual({ path: executable, version: 'v0.4.2' });
        expect(net.calls.map((call) => `${call.method} ${call.url}`)).toEqual([`HEAD ${RELEASES_PAGE}`]);
        expect(stub.globalState.get(LATEST_TAG_CACHE_KEY)).toMatchObject({ tag: 'v0.4.2' });
    });

    it('downloads, verifies and extracts the release the redirect points at', async () => {
        net.routes.set(RELEASES_PAGE, redirectTo('v0.4.2'));
        publishRelease('v0.4.2');

        const installed = await ensure();

        expect(installed).toEqual({ path: getExecutablePath(context, 'v0.4.2'), version: 'v0.4.2' });
        expect(fs.existsSync(installed.path)).toBe(true);
        expect(requested(RELEASES_API)).toBe(0);
        expect(stub.globalState.get(LATEST_TAG_CACHE_KEY)).toMatchObject({ tag: 'v0.4.2' });
    });

    it('asks the API for an older release when the latest one lacks this platform', async () => {
        net.routes.set(RELEASES_PAGE, redirectTo('v0.5.0'));
        net.routes.set(assetUrl('v0.5.0'), { status: 404 });
        net.routes.set(RELEASES_API, {
            status: 200,
            headers: { etag: '"abc"' },
            body: JSON.stringify([
                { tag_name: 'v0.5.0', assets: [{ name: 'something-else.tar.xz' }] },
                { tag_name: 'v0.4.2', assets: [{ name: assetName() }] },
            ]),
        });
        publishRelease('v0.4.2');

        await expect(ensure()).resolves.toMatchObject({ version: 'v0.4.2' });
        expect(requested(RELEASES_API)).toBe(1);
        expect(stub.globalState.get(LATEST_TAG_CACHE_KEY)).toMatchObject({ tag: 'v0.4.2' });
        expect(stub.globalState.get(API_ETAG_CACHE_KEY)).toEqual({ etag: '"abc"', tag: 'v0.4.2', limit: TOO_NEW });
        expect(fs.existsSync(path.join(getLibsRoot(context), '0.5.0'))).toBe(false);
    });

    it('falls through to the API when the redirect tag fails to install for another reason', async () => {
        net.routes.set(RELEASES_PAGE, redirectTo('v0.5.0'));
        net.routes.set(assetUrl('v0.5.0'), { status: 500 });
        net.routes.set(RELEASES_API, {
            status: 200,
            body: JSON.stringify([{ tag_name: 'v0.4.2', assets: [{ name: assetName() }] }]),
        });
        publishRelease('v0.4.2');

        await expect(ensure()).resolves.toMatchObject({ version: 'v0.4.2' });
        expect(stub.globalState.get(LATEST_TAG_CACHE_KEY)).toMatchObject({ tag: 'v0.4.2' });
    });

    it('does not retry the redirect tag when the API points at the same release', async () => {
        net.routes.set(RELEASES_PAGE, redirectTo('v0.9.0'));
        net.routes.set(assetUrl('v0.9.0'), { status: 500 });
        net.routes.set(RELEASES_API, {
            status: 200,
            body: JSON.stringify([{ tag_name: 'v0.9.0', assets: [{ name: assetName() }] }]),
        });
        publishRelease(FALLBACK_SERVER_VERSION);

        await expect(ensure()).resolves.toMatchObject({ version: FALLBACK_SERVER_VERSION });
        expect(requested(assetUrl('v0.9.0'))).toBe(1);
        expect(requested(RELEASES_API)).toBe(1);
    });

    it('installs the newest supported release when the latest one is too new', async () => {
        net.routes.set(RELEASES_PAGE, redirectTo(TOO_NEW));
        net.routes.set(RELEASES_API, {
            status: 200,
            body: JSON.stringify([
                { tag_name: TOO_NEW, assets: [{ name: getArchiveFileName(getPlatformInfo(), TOO_NEW) }] },
                { tag_name: 'v0.4.2', assets: [{ name: assetName() }] },
            ]),
        });
        publishRelease('v0.4.2');

        await expect(ensure()).resolves.toMatchObject({ version: 'v0.4.2' });
        expect(requested(assetUrl(TOO_NEW))).toBe(0);
        expect(stub.globalState.get(LATEST_TAG_CACHE_KEY)).toMatchObject({ tag: 'v0.4.2' });
    });

    it('ignores a cached latest tag that is too new, even when it is installed', async () => {
        installOnDisk(TOO_NEW);
        const executable = installOnDisk('v0.4.2');
        stub.globalState.set(LATEST_TAG_CACHE_KEY, { tag: TOO_NEW, checkedAt: Date.now() });
        net.routes.set(RELEASES_PAGE, redirectTo('v0.4.2'));

        await expect(ensure()).resolves.toEqual({ path: executable, version: 'v0.4.2' });
    });

    it.each([
        ['a higher limit', { tag: TOO_NEW, limit: 'v999.0.0' }],
        ['a lower limit', { tag: 'v0.4.1', limit: 'v0.4.2' }],
        ['no limit', { tag: 'v0.4.1' }],
    ])('does not send an ETag stored with %s', async (_, stored) => {
        stub.globalState.set(API_ETAG_CACHE_KEY, { etag: '"abc"', ...stored });
        const executable = installOnDisk('v0.4.2');
        net.routes.set(RELEASES_PAGE, redirectTo(TOO_NEW));
        net.routes.set(RELEASES_API, (headers: Record<string, string>) =>
            headers['If-None-Match']
                ? { status: 304 }
                : { status: 200, body: JSON.stringify([{ tag_name: 'v0.4.2', assets: [{ name: assetName() }] }]) }
        );

        await expect(ensure()).resolves.toEqual({ path: executable, version: 'v0.4.2' });
        expect(stub.globalState.get(LATEST_TAG_CACHE_KEY)).toMatchObject({ tag: 'v0.4.2' });
    });

    it('does not fall back to an installed server that is too new', async () => {
        installOnDisk(TOO_NEW);
        const executable = installOnDisk('v0.3.0');

        await expect(ensure()).resolves.toEqual({ path: executable, version: 'v0.3.0' });
    });

    it('uses a pinned version that is too new', async () => {
        const executable = installOnDisk(TOO_NEW);

        await expect(ensure(TOO_NEW)).resolves.toEqual({ path: executable, version: TOO_NEW });
    });

    it('skips prereleases when looking for a release through the API', async () => {
        net.routes.set(RELEASES_PAGE, 'network-error');
        net.routes.set(RELEASES_API, {
            status: 200,
            body: JSON.stringify([
                { tag_name: 'v0.6.0-rc.1', prerelease: true, assets: [{ name: assetName() }] },
                { tag_name: 'v0.4.2', assets: [{ name: assetName() }] },
            ]),
        });
        publishRelease('v0.4.2');

        await expect(ensure()).resolves.toMatchObject({ version: 'v0.4.2' });
        expect(requested(assetUrl('v0.6.0-rc.1'))).toBe(0);
    });

    it('backs off after a rate limit and installs the fallback release without a popup', async () => {
        const resetSeconds = Math.floor(Date.now() / 1000) + 1800;
        net.routes.set(RELEASES_PAGE, 'network-error');
        net.routes.set(RELEASES_API, {
            status: 403,
            headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetSeconds) },
            body: '{"message":"API rate limit exceeded"}',
        });
        publishRelease(FALLBACK_SERVER_VERSION);

        await expect(ensure()).resolves.toMatchObject({ version: FALLBACK_SERVER_VERSION });
        expect(stub.globalState.get(API_BACKOFF_KEY)).toBe(resetSeconds * 1000);
        expect(stub.logs.some((line) => line.includes('rate limit exceeded'))).toBe(true);
        expect(stub.messages).toEqual([]);
        // A fallback is not a resolved latest, so the next start tries again.
        expect(stub.globalState.has(LATEST_TAG_CACHE_KEY)).toBe(false);
    });

    it('does not call the API again while backing off', async () => {
        stub.globalState.set(API_BACKOFF_KEY, Date.now() + 600_000);
        net.routes.set(RELEASES_PAGE, 'network-error');
        publishRelease(FALLBACK_SERVER_VERSION);

        await expect(ensure()).resolves.toMatchObject({ version: FALLBACK_SERVER_VERSION });
        expect(requested(RELEASES_API)).toBe(0);
    });

    it('sends the stored ETag and reuses its tag on 304 Not Modified', async () => {
        stub.globalState.set(API_ETAG_CACHE_KEY, { etag: '"abc"', tag: 'v0.4.1', limit: TOO_NEW });
        const executable = installOnDisk('v0.4.1');
        net.routes.set(RELEASES_PAGE, 'network-error');
        net.routes.set(RELEASES_API, (headers: Record<string, string>) =>
            headers['If-None-Match'] === '"abc"' ? { status: 304 } : { status: 500 }
        );

        await expect(ensure()).resolves.toEqual({ path: executable, version: 'v0.4.1' });
    });

    it('prefers an installed binary over downloading the fallback when GitHub is unreachable', async () => {
        const executable = installOnDisk('v0.3.0');

        await expect(ensure()).resolves.toEqual({ path: executable, version: 'v0.3.0' });
        expect(requested(assetUrl(FALLBACK_SERVER_VERSION))).toBe(0);
    });

    it('prefers an installed release over a newer installed prerelease when GitHub is unreachable', async () => {
        const executable = installOnDisk('v0.5.0');
        installOnDisk('v0.6.0-rc.1');

        await expect(ensure()).resolves.toEqual({ path: executable, version: 'v0.5.0' });
    });

    it('does not remember a timed out download as a failed install', async () => {
        net.routes.set(RELEASES_PAGE, redirectTo('v0.9.0'));
        net.routes.set(assetUrl('v0.9.0'), 'timeout');
        publishRelease(FALLBACK_SERVER_VERSION);

        await expect(ensure()).resolves.toMatchObject({ version: FALLBACK_SERVER_VERSION });
        expect(stub.globalState.get(FAILED_INSTALL_KEY)).toBeUndefined();
    });

    it('fails when nothing can be resolved, downloaded or found on disk', async () => {
        await expect(ensure()).rejects.toThrow();
    });

    it('reports why the latest release failed when the fallback download fails too', async () => {
        stub.globalState.set(API_BACKOFF_KEY, Date.now() + 600_000);
        net.routes.set(RELEASES_PAGE, redirectTo('v0.9.0'));
        net.routes.set(assetUrl('v0.9.0'), 'timeout');
        net.routes.set(assetUrl(FALLBACK_SERVER_VERSION), 'timeout');

        const error = await ensure().catch((err: Error) => err);

        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toContain(`fallback ${FALLBACK_SERVER_VERSION}`);
        expect((error as Error).message).toContain(assetUrl('v0.9.0'));
        expect(stub.logs.some((line) => line.includes('Could not install v0.9.0'))).toBe(true);
        expect(stub.logs.some((line) => line.includes('rate limited until'))).toBe(true);
        expect(requested(RELEASES_API)).toBe(0);
    });

    it('marks an already installed version used before handing out its path', async () => {
        installOnDisk('v0.3.0');
        const stale = Date.now() - PRUNE_UNUSED_MS - 60_000;
        stub.globalState.set(versionLastUsedKey('0.3.0'), stale);

        await ensure('v0.3.0');

        expect(stub.globalState.get(versionLastUsedKey('0.3.0'))).toBeGreaterThan(stale);
    });

    it('leaves no last-used record for a version whose install failed', async () => {
        net.routes.set(assetUrl('v0.5.0'), { status: 404 });

        await expect(ensure('v0.5.0')).rejects.toThrow();

        expect(stub.globalState.get(versionLastUsedKey('0.5.0'))).toBeUndefined();
    });

    it('uses an explicitly configured version without resolving anything', async () => {
        const executable = installOnDisk('v0.3.0');

        await expect(ensure('0.3.0')).resolves.toEqual({ path: executable, version: 'v0.3.0' });
        expect(net.calls).toEqual([]);
    });

    it('removes a failed install so it is not mistaken for a usable one', async () => {
        publishRelease('v0.3.0', '0'.repeat(64));

        await expect(ensure('v0.3.0')).rejects.toThrow('Checksum verification failed');
        expect(fs.existsSync(path.join(getLibsRoot(context), '0.3.0'))).toBe(false);
        // The download got far enough to open a progress notification; it must
        // still be settled, not left open forever, once the install fails.
        expect(stub.progressNotifications).toHaveLength(1);
        expect(stub.progressNotifications[0].settled).toBe(true);
    });

    it('opens no progress notification when the release has no archive for this platform', async () => {
        net.routes.set(assetUrl('v0.5.0'), { status: 404 });

        await expect(ensure('v0.5.0')).rejects.toThrow();

        expect(stub.progressNotifications).toEqual([]);
    });

    it('uses the install another window finished while this one was downloading', async () => {
        publishRelease('v0.3.0');
        const checksum = net.routes.get(`${assetUrl('v0.3.0')}.sha256`) as Reply;
        net.routes.set(`${assetUrl('v0.3.0')}.sha256`, () => {
            installOnDisk('v0.3.0');
            return checksum;
        });

        const installed = await ensure('v0.3.0');

        expect(fs.readFileSync(installed.path, 'utf8')).toBe('installed');
        expect(fs.readdirSync(getLibsRoot(context))).toEqual(['0.3.0']);
    });

    it('replaces a leftover install directory that has no executable', async () => {
        publishRelease('v0.3.0');
        const leftover = path.join(getLibsRoot(context), '0.3.0', 'leftover');
        fs.mkdirSync(leftover, { recursive: true });
        const old = new Date(Date.now() - STALE_STAGING_MS - 60_000);
        fs.utimesSync(leftover, old, old);
        fs.utimesSync(path.dirname(leftover), old, old);

        const installed = await ensure('v0.3.0');

        expect(fs.readFileSync(installed.path, 'utf8')).toBe('#!/bin/sh\n');
        expect(fs.existsSync(path.join(getLibsRoot(context), '0.3.0', 'leftover'))).toBe(false);
        expect(fs.readdirSync(getLibsRoot(context))).toEqual(['0.3.0']);
    });

    it('removes abandoned staging directories but leaves recent ones', async () => {
        publishRelease('v0.3.0');
        const stale = path.join(getLibsRoot(context), '.staging-0.2.0-stale');
        const recent = path.join(getLibsRoot(context), '.staging-0.2.0-recent');
        fs.mkdirSync(stale, { recursive: true });
        fs.mkdirSync(recent, { recursive: true });
        const old = new Date(Date.now() - STALE_STAGING_MS - 60_000);
        fs.utimesSync(stale, old, old);

        await ensure('v0.3.0');

        expect(fs.existsSync(stale)).toBe(false);
        expect(fs.existsSync(recent)).toBe(true);
    });

    it('ignores a latest tag that is not a plain version', async () => {
        net.routes.set(RELEASES_PAGE, redirectTo('%2E%2E%2Fescape'));
        publishRelease(FALLBACK_SERVER_VERSION);

        await expect(ensure()).resolves.toMatchObject({ version: FALLBACK_SERVER_VERSION });
        expect(net.calls.some((call) => call.url.includes('escape') && call.url !== RELEASES_PAGE)).toBe(false);
    });

    it('rejects a configured version that is not a plain version', async () => {
        await expect(ensure('../escape')).rejects.toThrow('Invalid hydrust.serverVersion');
        expect(net.calls).toEqual([]);
    });

    it('follows the redirect GitHub serves for release assets', async () => {
        publishRelease('v0.3.0');
        const cdn = 'https://objects.githubusercontent.com/archive';
        net.routes.set(cdn, net.routes.get(assetUrl('v0.3.0')));
        net.routes.set(assetUrl('v0.3.0'), { status: 302, headers: { location: cdn } });

        const installed = await ensure('v0.3.0');

        expect(fs.readFileSync(installed.path, 'utf8')).toBe('#!/bin/sh\n');
        expect(requested(cdn)).toBe(1);
    });

    it('resolves a relative redirect location against the asset URL', async () => {
        publishRelease('v0.3.0');
        const target = new URL('/mirror/archive', assetUrl('v0.3.0')).toString();
        net.routes.set(target, net.routes.get(assetUrl('v0.3.0')));
        net.routes.set(assetUrl('v0.3.0'), { status: 302, headers: { location: '/mirror/archive' } });

        await expect(ensure('v0.3.0')).resolves.toMatchObject({ version: 'v0.3.0' });
        expect(requested(target)).toBe(1);
    });

    it('gives up on a redirect loop', async () => {
        publishRelease('v0.3.0');
        net.routes.set(assetUrl('v0.3.0'), { status: 302, headers: { location: assetUrl('v0.3.0') } });

        await expect(ensure('v0.3.0')).rejects.toThrow('Too many redirects');
        expect(fs.readdirSync(getLibsRoot(context))).toEqual([]);
    });

    it('abandons a download that times out and leaves no partial archive', async () => {
        publishRelease('v0.3.0');
        net.routes.set(assetUrl('v0.3.0'), 'timeout');

        await expect(ensure('v0.3.0')).rejects.toThrow('timed out');
        expect(fs.readdirSync(getLibsRoot(context))).toEqual([]);
    });

    it('abandons a download that stalls partway through the body and removes the partial archive', async () => {
        publishRelease('v0.3.0');
        net.routes.set(assetUrl('v0.3.0'), 'stall-midway');

        await expect(ensure('v0.3.0')).rejects.toThrow('timed out');
        expect(fs.readdirSync(getLibsRoot(context))).toEqual([]);
    });

    it('leaves a recently changed install directory alone, since another window may be finishing it', async () => {
        publishRelease('v0.3.0');
        const recent = path.join(getLibsRoot(context), '0.3.0', 'in-progress');
        fs.mkdirSync(recent, { recursive: true });

        await expect(ensure('v0.3.0')).rejects.toThrow('already exists without the server executable');
        expect(fs.existsSync(recent)).toBe(true);
    });

    it('fails the install when the checksum request times out', async () => {
        publishRelease('v0.3.0');
        net.routes.set(`${assetUrl('v0.3.0')}.sha256`, 'timeout');

        await expect(ensure('v0.3.0')).rejects.toThrow('timed out');
        expect(fs.readdirSync(getLibsRoot(context))).toEqual([]);
    });

    it('installs without verification when the release has no checksum file', async () => {
        publishRelease('v0.3.0');
        net.routes.set(`${assetUrl('v0.3.0')}.sha256`, { status: 404 });

        await expect(ensure('v0.3.0')).resolves.toMatchObject({ version: 'v0.3.0' });
    });

    it('keeps only the new install and the newest previous one', async () => {
        installOnDisk('v0.1.0');
        installOnDisk('v0.2.0');
        installOnDisk('v0.2.5');
        publishRelease('v0.3.0');

        await ensure('v0.3.0');

        expect(fs.readdirSync(getLibsRoot(context)).sort()).toEqual(['0.2.5', '0.3.0']);
    });

    it('keeps a version another window used recently when installing a different one', async () => {
        installOnDisk('v0.1.0');
        await ensure('v0.1.0');
        installOnDisk('v0.2.0');
        installOnDisk('v0.2.5');
        stub.globalState.set(versionLastUsedKey('0.2.0'), Date.now() - PRUNE_UNUSED_MS - 60_000);
        publishRelease('v0.3.0');

        await ensure('v0.3.0');

        expect(fs.readdirSync(getLibsRoot(context)).sort()).toEqual(['0.1.0', '0.2.5', '0.3.0']);
    });

    it('records last-used time per version, so two windows marking different versions used at once do not clobber each other', async () => {
        installOnDisk('v0.1.0');
        installOnDisk('v0.2.0');

        await Promise.all([
            markVersionUsed(asExtensionContext(context), 'v0.1.0'),
            markVersionUsed(asExtensionContext(context), 'v0.2.0'),
        ]);

        expect(stub.globalState.has(versionLastUsedKey('0.1.0'))).toBe(true);
        expect(stub.globalState.has(versionLastUsedKey('0.2.0'))).toBe(true);
    });

    it('backs off after a 403 whose body reports a secondary rate limit', async () => {
        net.routes.set(RELEASES_PAGE, 'network-error');
        net.routes.set(RELEASES_API, {
            status: 403,
            body: '{"message":"You have exceeded a secondary rate limit. Please wait a few minutes before you try again."}',
        });
        publishRelease(FALLBACK_SERVER_VERSION);
        const before = Date.now();

        await expect(ensure()).resolves.toMatchObject({ version: FALLBACK_SERVER_VERSION });
        expect(stub.globalState.get(API_BACKOFF_KEY)).toBeGreaterThanOrEqual(before + MIN_API_BACKOFF_MS);
    });

    it('spares the newest usable previous install rather than a newer broken directory', async () => {
        installOnDisk('v0.2.0');
        fs.mkdirSync(path.join(getLibsRoot(context), '0.2.5'), { recursive: true });
        publishRelease('v0.3.0');

        await ensure('v0.3.0');

        expect(fs.readdirSync(getLibsRoot(context)).sort()).toEqual(['0.2.0', '0.3.0']);
    });

    it('treats a 403 without rate-limit headers as an ordinary failure', async () => {
        net.routes.set(RELEASES_PAGE, 'network-error');
        net.routes.set(RELEASES_API, { status: 403, body: '{"message":"Forbidden"}' });
        publishRelease(FALLBACK_SERVER_VERSION);

        await expect(ensure()).resolves.toMatchObject({ version: FALLBACK_SERVER_VERSION });
        expect(stub.globalState.has(API_BACKOFF_KEY)).toBe(false);
        expect(stub.logs.some((line) => line.includes('rate limit exceeded'))).toBe(false);
        expect(stub.logs.some((line) => line.includes('returned status 403'))).toBe(true);
    });

    it('shares one resolution between concurrent callers', async () => {
        installOnDisk('v0.4.2');
        net.routes.set(RELEASES_PAGE, redirectTo('v0.4.2'));

        const [first, second] = await Promise.all([ensure(), ensure()]);

        expect(first).toEqual(second);
        expect(requested(RELEASES_PAGE)).toBe(1);
    });

    it('installs an archive without a top-level directory, as the Windows zip is', async () => {
        const info = getPlatformInfo();
        const buildDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hydrust-archive-'));
        fs.writeFileSync(path.join(buildDir, `${LEGACY_BINARY_NAME}${info.executableSuffix}`), '#!/bin/sh\n');
        fs.writeFileSync(path.join(buildDir, 'README.md'), 'readme');
        const archivePath = path.join(os.tmpdir(), `hydrust-flat-${process.pid}.tar.xz`);
        execFileSync('tar', ['-cJf', archivePath, '-C', buildDir, '.']);
        const flat = fs.readFileSync(archivePath);
        fs.rmSync(buildDir, { recursive: true, force: true });
        fs.rmSync(archivePath, { force: true });
        net.routes.set(RELEASES_PAGE, redirectTo('v0.4.2'));
        net.routes.set(assetUrl('v0.4.2'), { status: 200, body: flat });
        net.routes.set(`${assetUrl('v0.4.2')}.sha256`, {
            status: 200,
            body: `${crypto.createHash('sha256').update(flat).digest('hex')}  ${assetName()}\n`,
        });

        const installed = await ensure();

        expect(installed).toEqual({ path: getExecutablePath(context, 'v0.4.2'), version: 'v0.4.2' });
        expect(fs.existsSync(installed.path)).toBe(true);
    });
});

/** Build a zip whose entries are stored uncompressed, so no zip tool is needed to make one. */
function storedZip(files: Record<string, string>): Buffer {
    const locals: Buffer[] = [];
    const centrals: Buffer[] = [];
    let offset = 0;
    for (const [name, content] of Object.entries(files)) {
        const nameBytes = Buffer.from(name);
        const data = Buffer.from(content);
        const crc = zlib.crc32(data);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x21, 12); // 1980-01-01
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameBytes.length, 26);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0x21, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(data.length, 20);
        central.writeUInt32LE(data.length, 24);
        central.writeUInt16LE(nameBytes.length, 28);
        central.writeUInt32LE(offset, 42);
        locals.push(local, nameBytes, data);
        centrals.push(central, nameBytes);
        offset += local.length + nameBytes.length + data.length;
    }
    const directory = Buffer.concat(centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(Object.keys(files).length, 8);
    end.writeUInt16LE(Object.keys(files).length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, directory, end]);
}

// Zips are expanded with PowerShell on Windows and `unzip` everywhere else.
const canUnzip = process.platform === 'win32' || spawnSync('unzip', ['-v']).error === undefined;

describe.skipIf(!canUnzip)('extractServerArchive with a zip', () => {
    const dirName = getArchiveDirectoryName({ platform: 'x86_64-pc-windows-msvc', archiveExt: 'zip', executableSuffix: '.exe' }, 'v0.5.0');

    async function extract(files: Record<string, string>): Promise<string> {
        const archivePath = path.join(scratchDir, `${dirName}.zip`);
        fs.writeFileSync(archivePath, storedZip(files));
        await extractServerArchive(archivePath, scratchDir, dirName);
        return path.join(scratchDir, dirName);
    }

    it('puts the files of a flat zip, as every release so far ships, in the archive directory', async () => {
        const installDir = await extract({ 'hydrust.exe': 'binary', 'README.md': 'readme' });

        expect(fs.readdirSync(installDir).sort()).toEqual(['README.md', 'hydrust.exe']);
        expect(fs.readdirSync(scratchDir).sort()).toEqual([dirName, `${dirName}.zip`].sort());
    });

    it('does not nest a zip that already has the archive directory at the top', async () => {
        const installDir = await extract({ [`${dirName}/hydrust.exe`]: 'binary', [`${dirName}/README.md`]: 'readme' });

        expect(fs.readdirSync(installDir).sort()).toEqual(['README.md', 'hydrust.exe']);
        expect(fs.readdirSync(scratchDir).sort()).toEqual([dirName, `${dirName}.zip`].sort());
    });

    it('installs the archive directory and drops other top-level entries beside it', async () => {
        const installDir = await extract({ [`${dirName}/hydrust.exe`]: 'binary', LICENSE: 'license' });

        expect(fs.readdirSync(installDir)).toEqual(['hydrust.exe']);
        expect(fs.readdirSync(scratchDir).sort()).toEqual([dirName, `${dirName}.zip`].sort());
    });
});

describe('quotePowerShellLiteral', () => {
    it('wraps the value in single quotes and doubles the quotes inside', () => {
        expect(quotePowerShellLiteral("C:\\Users\\O'Brien\\a.zip")).toBe("'C:\\Users\\O''Brien\\a.zip'");
        expect(quotePowerShellLiteral('it\u2019s')).toBe("'it\u2019\u2019s'");
    });

    it('leaves wildcard and expansion characters alone, as a single-quoted string does not expand them', () => {
        expect(quotePowerShellLiteral('C:\\a[1]*?\\$env:HOME `n')).toBe("'C:\\a[1]*?\\$env:HOME `n'");
    });
});

// The global storage directory sits under the user profile, which can hold any of these.
const AWKWARD_DIR_NAME = "O'Brien $HOME `id` [1]";

describe('extractServerArchive under a path the shell would mangle', () => {
    const dirName = getArchiveDirectoryName(getPlatformInfo(), 'v0.5.0');
    let awkwardDir: string;

    beforeEach(() => {
        awkwardDir = path.join(scratchDir, AWKWARD_DIR_NAME);
        fs.mkdirSync(awkwardDir);
    });

    it.skipIf(process.platform === 'win32')('extracts a tar.xz', async () => {
        fs.mkdirSync(path.join(awkwardDir, dirName));
        fs.writeFileSync(path.join(awkwardDir, dirName, 'hydrust'), 'binary');
        const archivePath = path.join(awkwardDir, `${dirName}.tar.xz`);
        execFileSync('tar', ['-cJf', archivePath, '-C', awkwardDir, dirName]);
        fs.rmSync(path.join(awkwardDir, dirName), { recursive: true });

        await extractServerArchive(archivePath, awkwardDir, dirName);

        expect(fs.readdirSync(path.join(awkwardDir, dirName))).toEqual(['hydrust']);
    });

    it.skipIf(!canUnzip)('extracts a zip', async () => {
        const archivePath = path.join(awkwardDir, `${dirName}.zip`);
        fs.writeFileSync(archivePath, storedZip({ 'hydrust.exe': 'binary' }));

        await extractServerArchive(archivePath, awkwardDir, dirName);

        expect(fs.readdirSync(path.join(awkwardDir, dirName))).toEqual(['hydrust.exe']);
    });
});

describe.skipIf(process.platform === 'win32')('naming across the server rename', () => {
    it('accepts a release published under the new (hydrust) asset name', async () => {
        const [newName] = getArchiveFileNameCandidates(getPlatformInfo());
        net.routes.set(RELEASES_PAGE, 'network-error');
        net.routes.set(RELEASES_API, {
            status: 200,
            body: JSON.stringify([{ tag_name: 'v0.5.0', assets: [{ name: newName }] }]),
        });
        const executable = installOnDisk('v0.5.0');

        await expect(ensure()).resolves.toEqual({ path: executable, version: 'v0.5.0' });
    });

    it('still accepts a release published under the old (hydra-lsp) asset name', async () => {
        net.routes.set(RELEASES_PAGE, 'network-error');
        net.routes.set(RELEASES_API, {
            status: 200,
            body: JSON.stringify([{ tag_name: 'v0.4.0', assets: [{ name: assetName() }] }]),
        });
        const executable = installOnDisk('v0.4.0');

        await expect(ensure()).resolves.toEqual({ path: executable, version: 'v0.4.0' });
    });

    it('skips a release that names the archive differently than the table expects', async () => {
        // The table says v0.5.0 should carry the new name; this release still
        // carries the old one, so downloading it would 404. The older release
        // that matches the table is used instead.
        net.routes.set(RELEASES_PAGE, 'network-error');
        net.routes.set(RELEASES_API, {
            status: 200,
            body: JSON.stringify([
                { tag_name: 'v0.5.0', assets: [{ name: assetName() }] },
                { tag_name: 'v0.4.0', assets: [{ name: assetName() }] },
            ]),
        });
        installOnDisk('v0.5.0');
        const executable = installOnDisk('v0.4.0');

        await expect(ensure()).resolves.toEqual({ path: executable, version: 'v0.4.0' });
        expect(stub.logs.some((line) => line.includes('naming table is out of date'))).toBe(true);
    });

    for (const order of ['legacy first', 'new first']) {
        it(`uses a release that carries both asset names (${order})`, async () => {
            const [newName, oldName] = getArchiveFileNameCandidates(getPlatformInfo());
            const names = order === 'legacy first' ? [oldName, newName] : [newName, oldName];
            net.routes.set(RELEASES_PAGE, 'network-error');
            net.routes.set(RELEASES_API, {
                status: 200,
                body: JSON.stringify([{ tag_name: 'v0.5.0', assets: names.map((name) => ({ name })) }]),
            });
            const executable = installOnDisk('v0.5.0');

            await expect(ensure()).resolves.toEqual({ path: executable, version: 'v0.5.0' });
            expect(stub.logs.some((line) => line.includes('naming table is out of date'))).toBe(false);
        });
    }

    it('finds the newest installed binary across both sides of the rename', async () => {
        installOnDisk('v0.4.0');
        const newer = installOnDisk('v0.5.0');

        const found = await findExistingExecutable(asExtensionContext(context));

        expect(found).toEqual({ path: newer, version: 'v0.5.0' });
    });
});

describe('rateLimitRetryTime', () => {
    const now = 1_000_000_000_000;

    it('honours retry-after first', () => {
        expect(rateLimitRetryTime({ 'retry-after': '120', 'x-ratelimit-remaining': '0' }, now)).toBe(now + 120_000);
    });

    it('waits for the reset time once the quota is spent', () => {
        expect(rateLimitRetryTime({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(now / 1000 + 900) }, now))
            .toBe(now + 900_000);
    });

    it('waits at least a minute otherwise', () => {
        expect(rateLimitRetryTime({}, now)).toBe(now + MIN_API_BACKOFF_MS);
        expect(rateLimitRetryTime({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(now / 1000) }, now))
            .toBe(now + MIN_API_BACKOFF_MS);
    });

    it('never backs off longer than the cap', () => {
        expect(rateLimitRetryTime({ 'retry-after': '99999999' }, now)).toBe(now + MAX_API_BACKOFF_MS);
        expect(rateLimitRetryTime({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(now / 1000 + 86_400 * 365) }, now))
            .toBe(now + MAX_API_BACKOFF_MS);
    });
});

describe('isRateLimited', () => {
    it('treats every 429 as a rate limit', () => {
        expect(isRateLimited(429, {}, '')).toBe(true);
    });

    it('treats a 403 as a rate limit when a header or the body says so', () => {
        expect(isRateLimited(403, { 'x-ratelimit-remaining': '0' }, '')).toBe(true);
        expect(isRateLimited(403, { 'retry-after': '60' }, '')).toBe(true);
        expect(isRateLimited(403, {}, '{"message":"You have exceeded a secondary Rate Limit."}')).toBe(true);
    });

    it('treats any other 403 as an ordinary failure', () => {
        expect(isRateLimited(403, { 'x-ratelimit-remaining': '12' }, '{"message":"Forbidden"}')).toBe(false);
        expect(isRateLimited(403, {}, undefined)).toBe(false);
    });

    it('ignores rate-limit headers on other statuses', () => {
        expect(isRateLimited(200, { 'x-ratelimit-remaining': '0', 'retry-after': '60' }, 'rate limit')).toBe(false);
    });
});

describe('pickReleaseForPlatform', () => {
    const info = getPlatformInfo();
    const release = (tag_name: string, extra: object = {}) =>
        ({ tag_name, assets: [{ name: getArchiveFileName(info, tag_name) }], ...extra });

    it('picks the newest release whatever order the listing is in', () => {
        const releases = [release('v0.4.2'), release('v0.4.10'), release('v0.4.9')];
        expect(pickReleaseForPlatform(releases, info)).toBe('v0.4.10');
    });

    it('skips drafts and prereleases', () => {
        const releases = [
            release('v0.6.0', { draft: true }),
            release('v0.5.0', { prerelease: true }),
            release('v0.4.0'),
        ];
        expect(pickReleaseForPlatform(releases, info)).toBe('v0.4.0');
    });

    it('skips a release without an archive for this platform', () => {
        const releases = [
            { tag_name: 'v0.5.0', assets: [{ name: 'hydrust-some-other-platform.tar.xz' }] },
            { tag_name: 'v0.4.5' },
            release('v0.4.0'),
        ];
        expect(pickReleaseForPlatform(releases, info)).toBe('v0.4.0');
    });

    it('ignores tags that are not plain versions', () => {
        const releases = [release('nightly'), { tag_name: 7 }, release('v0.4.0')];
        expect(pickReleaseForPlatform(releases, info)).toBe('v0.4.0');
    });

    it('returns undefined when no release fits', () => {
        expect(pickReleaseForPlatform([release('v0.5.0', { prerelease: true })], info)).toBeUndefined();
        expect(pickReleaseForPlatform([], info)).toBeUndefined();
    });
});

describe('the release pin script', () => {
    it('checks for exactly the archives the extension can download', () => {
        const combos = [
            ['win32', 'x64'],
            ['darwin', 'arm64'],
            ['darwin', 'x64'],
            ['linux', 'arm64'],
            ['linux', 'x64'],
        ];
        const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
        const arch = Object.getOwnPropertyDescriptor(process, 'arch')!;
        try {
            // Tags either side of the cutover catch the script's copy of
            // UNIFIED_BINARY_VERSION drifting from the extension's.
            for (const tag of ['v0.4.2', 'v0.4.9', 'v0.5.0-rc1', 'v0.5.0']) {
                const names = combos.map(([p, a]) => {
                    Object.defineProperty(process, 'platform', { value: p });
                    Object.defineProperty(process, 'arch', { value: a });
                    return getArchiveFileName(getPlatformInfo(), tag);
                });
                expect([...names].sort()).toEqual([...platformAssetsFor(tag)].sort());
            }
        } finally {
            Object.defineProperty(process, 'platform', platform);
            Object.defineProperty(process, 'arch', arch);
        }
    });

    it('picks the newest stable release that has every archive', () => {
        const legacy = platformAssetsFor('v0.4.2').map((name) => ({ name }));
        expect(
            pickPinnableRelease([
                { tag_name: 'v0.6.0', prerelease: true, assets: legacy },
                { tag_name: 'v0.5.0', assets: legacy.slice(1) },
                { tag_name: 'v0.4.2', assets: legacy },
                { tag_name: 'v0.4.1', assets: legacy },
            ], UNSUPPORTED_SERVER_VERSION)
        ).toBe('v0.4.2');
        expect(pickPinnableRelease([], UNSUPPORTED_SERVER_VERSION)).toBeUndefined();
    });

    it('stops at the same version as the extension', () => {
        const source = fs.readFileSync(path.resolve(__dirname, '../../src/common/compatTable.ts'), 'utf8');
        const unsupported = readUnsupportedVersion(source);
        const release = (tag: string) => ({ tag_name: tag, assets: platformAssetsFor(tag).map((name) => ({ name })) });

        expect(unsupported).toEqual(UNSUPPORTED_SERVER_VERSION);
        expect(pickPinnableRelease([release(TOO_NEW), release('v0.9.0')], unsupported)).toBe('v0.9.0');
        expect(isTooNew(parseServerVersion(FALLBACK_SERVER_VERSION))).toBe(false);
    });

    it('picks a release named the new way once the naming era moves on', () => {
        const unified = platformAssetsFor('v0.5.0').map((name) => ({ name }));
        const legacy = platformAssetsFor('v0.4.2').map((name) => ({ name }));
        expect(
            pickPinnableRelease([
                { tag_name: 'v0.5.0', assets: unified },
                { tag_name: 'v0.4.2', assets: legacy },
            ], UNSUPPORTED_SERVER_VERSION)
        ).toBe('v0.5.0');
        // A v0.5.0+ release only carrying the old asset names is incomplete for
        // its own era, even though the names happen to exist as strings.
        expect(
            pickPinnableRelease([{ tag_name: 'v0.5.0', assets: legacy }], UNSUPPORTED_SERVER_VERSION)
        ).toBeUndefined();
    });

    it('accepts exactly the tags the extension accepts', () => {
        expect(SCRIPT_TAG_PATTERN.source).toBe(TAG_PATTERN.source);
        expect(SCRIPT_TAG_PATTERN.flags).toBe(TAG_PATTERN.flags);
    });

    it('orders tags exactly as the extension does', () => {
        const tags = ['v0.6.0', 'v0.6.0-hotfix.1', 'v0.10.0', 'v0.6.1', '0.6.0.1', 'v0.5.9-rc', 'v0.5.9'];
        const script = [...tags].sort(compareTagsDesc);
        const extension = [...tags].sort((a, b) => compareVersionsDesc(a.replace(/^v/, ''), b.replace(/^v/, '')));
        expect(script).toEqual(extension);
        // A leading 'v' is ignored, so tags and directory names sort alike.
        expect([...tags].sort(compareVersionsDesc)).toEqual(script);
        expect(script.indexOf('v0.6.0')).toBeLessThan(script.indexOf('v0.6.0-hotfix.1'));
        expect(script.indexOf('v0.6.0-hotfix.1')).toBeLessThan(script.indexOf('v0.5.9'));
        expect(script.indexOf('v0.5.9')).toBeLessThan(script.indexOf('v0.5.9-rc'));
        expect(['v0.5.9-rc', 'v0.5.9'].sort(compareTagsDesc)).toEqual(['v0.5.9', 'v0.5.9-rc']);
        expect(['0.5.9-rc', '0.5.9'].sort(compareVersionsDesc)).toEqual(['0.5.9', '0.5.9-rc']);
        expect(['1.0.0-rc.2', '1.0.0'].sort(compareVersionsDesc)).toEqual(['1.0.0', '1.0.0-rc.2']);
        expect(['v1.0.0-rc.2', 'v1.0.0'].sort(compareTagsDesc)).toEqual(['v1.0.0', 'v1.0.0-rc.2']);
        expect(['1.0.0-rc.2', '1.0.0-rc.10'].sort(compareVersionsDesc)).toEqual(['1.0.0-rc.10', '1.0.0-rc.2']);
    });

    it('rewrites the pin in constants.ts and nothing else', () => {
        const source = fs.readFileSync(path.resolve(__dirname, '../../src/common/constants.ts'), 'utf8');
        const rewritten = rewritePin(source, 'v9.9.9');

        expect(rewritten).toContain("export const FALLBACK_SERVER_VERSION = 'v9.9.9';");
        expect(rewritten.replace('v9.9.9', FALLBACK_SERVER_VERSION)).toBe(source);
        expect(() => rewritePin('nothing here', 'v1.0.0')).toThrow();
    });
});
