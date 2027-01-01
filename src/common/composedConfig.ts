import * as vscode from 'vscode';

/** The custom request of the server. */
const COMPOSED_CONFIG_REQUEST = 'hydrust/composedConfig';

/** The URI scheme of the documents that show a composed config. */
export const COMPOSED_CONFIG_SCHEME = 'hydrust-composed';

interface ComposedConfigParams {
    textDocument: { uri: string };
    /** One of the `launches` of an earlier answer. */
    launch?: string;
}

interface ComposedConfigAnswer {
    /** The launches that load the config. */
    launches: string[];
    /** The launch of `text`. Null if the user has to choose one. */
    launch: string | null;
    text: string | null;
}

/** The part of the language client that this needs. */
export interface RequestSender {
    sendRequest(method: string, params: ComposedConfigParams): Promise<ComposedConfigAnswer>;
}

/** Shows the composed config of a launch in a read-only editor. */
export class ComposedConfigView implements vscode.TextDocumentContentProvider, vscode.Disposable {
    private readonly texts = new Map<string, string>();
    private readonly changed = new vscode.EventEmitter<vscode.Uri>();
    private readonly registrations: vscode.Disposable[];

    readonly onDidChange = this.changed.event;

    constructor() {
        this.registrations = [
            vscode.workspace.registerTextDocumentContentProvider(COMPOSED_CONFIG_SCHEME, this),
            vscode.workspace.onDidCloseTextDocument((document) => this.texts.delete(document.uri.toString())),
        ];
    }

    provideTextDocumentContent(uri: vscode.Uri): string | undefined {
        return this.texts.get(uri.toString());
    }

    /** Show a launch of the config in the active editor. If several load it, the user picks one. */
    async show(client: RequestSender | undefined): Promise<void> {
        const config = vscode.window.activeTextEditor?.document.uri;
        if (!client || config?.scheme !== 'file') {
            void vscode.window.showInformationMessage(
                client ? 'Hydrust: open a config first.' : 'Hydrust: the language server is not running.'
            );
            return;
        }
        try {
            const textDocument = { uri: config.toString() };
            let answer = await client.sendRequest(COMPOSED_CONFIG_REQUEST, { textDocument });
            if (answer.text === null && answer.launches.length > 0) {
                const launch = await vscode.window.showQuickPick(answer.launches, {
                    placeHolder: 'Select the launch to show',
                });
                if (launch === undefined) {
                    return;
                }
                answer = await client.sendRequest(COMPOSED_CONFIG_REQUEST, { textDocument, launch });
            }
            if (answer.launch === null || answer.text === null) {
                void vscode.window.showInformationMessage(
                    'Hydrust: no known launch loads this config. Add a runtime context to compose it.'
                );
                return;
            }
            await this.open(config, answer.launch, answer.text);
        } catch (err) {
            void vscode.window.showErrorMessage(`Hydrust could not compose the config: ${err}`);
        }
    }

    private async open(config: vscode.Uri, launch: string, text: string): Promise<void> {
        const uri = vscode.Uri.from({
            scheme: COMPOSED_CONFIG_SCHEME,
            // The name of the tab. A separator would cut it.
            path: `/${launch.replace(/[\\/]/g, '_')} (composed).yaml`,
            query: JSON.stringify([config.toString(), launch]),
        });
        this.texts.set(uri.toString(), text);
        this.changed.fire(uri);
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), { preview: true });
    }

    dispose(): void {
        this.registrations.forEach((registration) => registration.dispose());
        this.changed.dispose();
    }
}
