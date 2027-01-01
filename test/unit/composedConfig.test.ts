import { beforeEach, describe, expect, it } from 'vitest';

import { ComposedConfigView, RequestSender } from '../../src/common/composedConfig';
import { Uri, resetVscodeStub, stub, window } from '../stubs/vscode';

const TEXTS: Record<string, string> = { config: 'a: 1\n', 'config +db/x=y': 'a: 2\n' };

/** A server that knows `launches`. It records the launch of each request. */
function server(launches: string[]): RequestSender & { asked: (string | undefined)[] } {
    const asked: (string | undefined)[] = [];
    return {
        asked,
        sendRequest: async (_method, params) => {
            asked.push(params.launch);
            const launch = params.launch ?? (launches.length === 1 ? launches[0] : null);
            return { launches, launch, text: launch === null ? null : TEXTS[launch] };
        },
    };
}

describe('the composed config view', () => {
    beforeEach(() => {
        resetVscodeStub();
        window.activeTextEditor = { document: { uri: Uri.file('/w/conf/config.yaml') } };
    });

    it('shows the only launch without a question', async () => {
        const client = server(['config']);

        await new ComposedConfigView().show(client);

        expect(client.asked).toEqual([undefined]);
        expect(stub.quickPicks).toEqual([]);
        expect(stub.shownDocuments.map((shown) => [shown.uri.fsPath, shown.text])).toEqual([
            ['/config (composed).yaml', 'a: 1\n'],
        ]);
    });

    it('lets the user pick one of several launches', async () => {
        const client = server(['config', 'config +db/x=y']);
        stub.picked = 'config +db/x=y';

        await new ComposedConfigView().show(client);

        expect(stub.quickPicks).toEqual([['config', 'config +db/x=y']]);
        expect(client.asked).toEqual([undefined, 'config +db/x=y']);
        expect(stub.shownDocuments.map((shown) => [shown.uri.fsPath, shown.text])).toEqual([
            ['/config +db_x=y (composed).yaml', 'a: 2\n'],
        ]);
    });

    it('shows nothing when the user picks no launch', async () => {
        await new ComposedConfigView().show(server(['config', 'config +db/x=y']));

        expect(stub.shownDocuments).toEqual([]);
        expect(stub.messages).toEqual([]);
    });

    it('says when no launch loads the config', async () => {
        await new ComposedConfigView().show(server([]));

        expect(stub.shownDocuments).toEqual([]);
        expect(stub.messages.map((shown) => shown.message)).toEqual([
            'Hydrust: no known launch loads this config. Add a runtime context to compose it.',
        ]);
    });

    it('says when the server does not run', async () => {
        await new ComposedConfigView().show(undefined);

        expect(stub.messages.map((shown) => shown.message)).toEqual(['Hydrust: the language server is not running.']);
    });
});
