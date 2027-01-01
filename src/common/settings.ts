import * as vscode from 'vscode';

/**
 * Extension settings interface
 */
export interface ExtensionSettings {
    path: string;
    interpreter: string;
    importStrategy: 'fromEnvironment' | 'useBundled';
    serverVersion: string;
    disabledRules: string[];
    rules: Record<string, string>;
    enableHover: boolean;
    enableCompletion: boolean;
    enableSignatureHelp: boolean;
    enableGotoDefinition: boolean;
    enableSemanticTokens: boolean;
    enableDiagnostics: boolean;
    enableRename: boolean;
    enableReferences: boolean;
    enableCodeActions: boolean;
    enableConfigStore: boolean;
    numThreads: number;
    defaultConvert: 'none' | 'partial' | 'all' | 'object';
    defaultRecursive: boolean;
    // developerMode omitted here as callers use `isDeveloperMode` instead
}

/**
 * Read the developer-mode flag directly from configuration.
 *
 * Used by call sites (e.g. background download paths) that don't have the
 * full ExtensionSettings object threaded through to them.
 */
export function isDeveloperMode(serverId: string = 'hydrust'): boolean {
    return vscode.workspace.getConfiguration(serverId).get<boolean>('developerMode', false);
}

/**
 * Get extension settings from workspace configuration
 */
export function getExtensionSettings(serverId: string, projectRoot?: string): ExtensionSettings {
    const config = vscode.workspace.getConfiguration(serverId, projectRoot ? vscode.Uri.file(projectRoot) : undefined);

    return {
        path: config.get<string>('serverPath', ''),
        interpreter: config.get<string>('pythonInterpreterPath', ''),
        importStrategy: config.get<'fromEnvironment' | 'useBundled'>('importStrategy', 'fromEnvironment'),
        serverVersion: config.get<string>('serverVersion', 'latest'),
        disabledRules: config.get<string[]>('disabledRules', []),
        rules: config.get<Record<string, string>>('rules', {}),
        enableHover: config.get<boolean>('enableHover', true),
        enableCompletion: config.get<boolean>('enableCompletion', true),
        enableSignatureHelp: config.get<boolean>('enableSignatureHelp', true),
        enableGotoDefinition: config.get<boolean>('enableGotoDefinition', true),
        enableSemanticTokens: config.get<boolean>('enableSemanticTokens', true),
        enableDiagnostics: config.get<boolean>('enableDiagnostics', true),
        enableRename: config.get<boolean>('enableRename', true),
        enableReferences: config.get<boolean>('enableReferences', true),
        enableCodeActions: config.get<boolean>('enableCodeActions', true),
        enableConfigStore: config.get<boolean>('enableConfigStore', true),
        numThreads: config.get<number>('numThreads', 0),
        defaultConvert: config.get<'none' | 'partial' | 'all' | 'object'>('defaultConvert', 'none'),
        defaultRecursive: config.get<boolean>('defaultRecursive', true),
    };
}

/**
 * Check if configuration changed for our extension
 */
export function checkIfConfigurationChanged(e: vscode.ConfigurationChangeEvent, serverId: string): boolean {
    const sections = [
        'serverPath', 'pythonInterpreterPath', 'importStrategy', 'serverVersion', 'disabledRules', 'rules',
        'enableHover', 'enableCompletion', 'enableSignatureHelp',
        'enableGotoDefinition', 'enableSemanticTokens', 'enableDiagnostics',
        'enableRename', 'enableReferences', 'enableCodeActions', 'enableConfigStore', 'numThreads', 'defaultConvert', 'defaultRecursive', 'developerMode',
    ];
    return sections.some((section) => e.affectsConfiguration(`${serverId}.${section}`));
}
