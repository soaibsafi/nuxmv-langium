import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
    LanguageClient,
    LanguageClientOptions,
    ServerOptions,
    TransportKind
} from 'vscode-languageclient/node.js';
import {
    buildNuXmvCommand,
    buildRunOptionArgs,
    buildTerminalCommand,
    formatNuXmvRunSummary,
    parseNuXmvSpecResults,
    resolveNuXmvExecutable,
    shouldRevealRunOutput,
    type NuXmvCommand,
    type NuXmvRevealRunOutput,
    type NuXmvRunMessageKind
} from './nuxmv-runner.js';
import { parseCounterexamples, renderCounterexamplesHtml } from './counterexample.js';

let client: LanguageClient | undefined;
let outputChannel: vscode.OutputChannel | undefined;
let runOutputChannel: vscode.OutputChannel | undefined;
let counterexamplePanel: vscode.WebviewPanel | undefined;
let runStatusBarItem: vscode.StatusBarItem | undefined;
let activeRun: ChildProcessWithoutNullStreams | undefined;
let runStatusResetTimer: ReturnType<typeof setTimeout> | undefined;
let stopRequested = false;
const CONFIG_SECTION = 'nuxmv';
const EXTENSION_ID = 'Soaibuzzaman.nuxmv-language-support';
const DIAGNOSTIC_DEBOUNCE_MS = 600;
const DEFAULT_MAX_SEMANTIC_CHECK_LINES = 10_000;
const skippedDocuments = new Set<string>();
const diagnosticTimers = new Map<string, ReturnType<typeof setTimeout>>();
const diagnosticVersions = new Map<string, number>();

interface SpawnedNuXmvResult {
    stdout: string
    stderr: string
    exitCode: number | null
    signal: NodeJS.Signals | null
    cancelled: boolean
    timedOut: boolean
    elapsedMs: number
    error?: Error
}

export function activate(context: vscode.ExtensionContext): void {
    outputChannel = vscode.window.createOutputChannel('nuXmv');
    outputChannel.appendLine('nuXmv extension activate() called.');
    runOutputChannel = vscode.window.createOutputChannel('nuXmv Run');
    runStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    runStatusBarItem.command = 'nuxmv.runCurrent';
    runStatusBarItem.tooltip = 'Run the current nuXmv model';

    if (isLspEnabled()) {
        void startLanguageClient(context);
    }
    context.subscriptions.push({
        dispose: () => {
            outputChannel?.appendLine('Disposing nuXmv extension and stopping LanguageClient.');
            clearAllPendingDiagnostics();
            clearRunStatusResetTimer();
            activeRun?.kill();
            void client?.stop();
        }
    });
    context.subscriptions.push(outputChannel, runOutputChannel, runStatusBarItem);
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
        if (event.affectsConfiguration(`${CONFIG_SECTION}.enableLsp`)) {
            if (isLspEnabled()) {
                void startLanguageClient(context).then(() => vscode.window.showInformationMessage('nuXmv language server enabled.'));
            } else {
                void stopLanguageClient().then(() => vscode.window.showInformationMessage('nuXmv language server disabled.'));
            }
        }
        if (
            event.affectsConfiguration(`${CONFIG_SECTION}.disableSemanticChecksOnLargeFiles`) ||
            event.affectsConfiguration(`${CONFIG_SECTION}.semanticChecksMaxLines`)
        ) {
            void vscode.window.showInformationMessage(
                'Run "nuXmv: Restart Language Server" for large-file semantic check settings to apply to already-open files.'
            );
        }
    }));

    context.subscriptions.push(vscode.commands.registerCommand('nuxmv.createTerminal', () => {
        const terminal = vscode.window.createTerminal('nuXmv Shell');
        terminal.sendText(buildTerminalCommand({
            executable: getNuXmvExecutable(),
            args: ['-int']
        }));
        terminal.show();
    }));

    context.subscriptions.push(vscode.commands.registerCommand('nuxmv.runCurrent', () => {
        void runCurrentModel();
    }));

    // Invoked by the language server's "Check" code lenses: index is the property's `-n` index.
    context.subscriptions.push(vscode.commands.registerCommand('nuxmv.checkProperty', async (uri: string, index: number) => {
        const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(uri));
        await runCurrentModel(document, ['-n', String(index)]);
    }));

    context.subscriptions.push(vscode.commands.registerCommand('nuxmv.runCurrentInTerminal', () => {
        runCurrentModelInTerminal();
    }));

    context.subscriptions.push(vscode.commands.registerCommand('nuxmv.stop', () => {
        if (!activeRun) {
            void vscode.window.showWarningMessage('No nuXmv run is in progress.');
            return;
        }
        runOutputChannel?.appendLine('');
        runOutputChannel?.appendLine('Stop requested. Stopping nuXmv...');
        stopRequested = true;
        activeRun.kill();
    }));

    context.subscriptions.push(vscode.commands.registerCommand('nuxmv.restartServer', async () => {
        if (!isLspEnabled()) {
            const choice = await vscode.window.showWarningMessage(
                'The nuXmv language server is disabled in settings.',
                'Enable',
                'Open Settings'
            );
            if (choice === 'Enable') {
                await vscode.workspace.getConfiguration(CONFIG_SECTION).update('enableLsp', true, vscode.ConfigurationTarget.Global);
            } else if (choice === 'Open Settings') {
                await openSettings('nuxmv.enableLsp');
            }
            return;
        }
        await stopLanguageClient();
        await startLanguageClient(context);
        void vscode.window.showInformationMessage('nuXmv language server restarted.');
    }));

    context.subscriptions.push(vscode.commands.registerCommand('nuxmv.openSettings', () => openSettings()));
}

export function deactivate(): Thenable<void> | undefined {
    outputChannel?.appendLine('deactivate() called.');
    clearAllPendingDiagnostics();
    clearRunStatusResetTimer();
    activeRun?.kill();
    return client?.stop();
}

function isLspEnabled(): boolean {
    return vscode.workspace.getConfiguration(CONFIG_SECTION).get<boolean>('enableLsp', true);
}

function openSettings(query = `@ext:${EXTENSION_ID}`): Thenable<unknown> {
    return vscode.commands.executeCommand('workbench.action.openSettings', query);
}

async function stopLanguageClient(): Promise<void> {
    const current = client;
    client = undefined;
    clearAllPendingDiagnostics();
    skippedDocuments.clear();
    await current?.stop();
}

async function startLanguageClient(context: vscode.ExtensionContext): Promise<void> {
    if (client) {
        return;
    }
    const serverModule = context.asAbsolutePath(path.join('out', 'language', 'main.cjs'));
    outputChannel?.appendLine(`Resolved language server module: ${serverModule}`);
    const serverOptions: ServerOptions = {
        run: {
            module: serverModule,
            transport: TransportKind.ipc
        },
        debug: {
            module: serverModule,
            transport: TransportKind.ipc,
            options: {
                execArgv: ['--nolazy', '--inspect=6009']
            }
        }
    };
    outputChannel?.appendLine('Constructed language server options.');

    const clientOptions: LanguageClientOptions = {
        documentSelector: [{ scheme: '*', language: 'nu-xmv' }],
        outputChannel,
        middleware: {
            didOpen: async (document, next) => {
                outputChannel?.appendLine(`didOpen for ${document.uri.toString()} (${document.languageId})`);
                if (shouldSkipLanguageServer(document)) {
                    skippedDocuments.add(document.uri.toString());
                    outputChannel?.appendLine(`Skipping language server for large document ${document.fileName}`);
                    void vscode.window.showInformationMessage(
                        `nuXmv semantic checks disabled for large file ${path.basename(document.fileName)}.`
                    );
                    return;
                }
                return next(document);
            },
            didChange: async (event, next) => {
                if (shouldSkipLanguageServer(event.document) || skippedDocuments.has(event.document.uri.toString())) {
                    outputChannel?.appendLine(`Ignoring change for skipped document ${event.document.uri.toString()}`);
                    return;
                }
                return next(event);
            },
            didClose: async (document, next) => {
                outputChannel?.appendLine(`didClose for ${document.uri.toString()}`);
                if (skippedDocuments.delete(document.uri.toString())) {
                    return;
                }
                return next(document);
            },
            provideCompletionItem: (document, position, context, token, next) => {
                if (shouldBypassLanguageServerRequest(document)) {
                    return [];
                }
                return next(document, position, context, token);
            },
            provideDefinition: (document, position, token, next) => {
                if (shouldBypassLanguageServerRequest(document)) {
                    return null;
                }
                return next(document, position, token);
            },
            provideDeclaration: (document, position, token, next) => {
                if (shouldBypassLanguageServerRequest(document)) {
                    return null;
                }
                return next(document, position, token);
            },
            provideReferences: (document, position, options, token, next) => {
                if (shouldBypassLanguageServerRequest(document)) {
                    return [];
                }
                return next(document, position, options, token);
            },
            provideDocumentHighlights: (document, position, token, next) => {
                if (shouldBypassLanguageServerRequest(document)) {
                    return [];
                }
                return next(document, position, token);
            },
            provideHover: (document, position, token, next) => {
                if (shouldBypassLanguageServerRequest(document)) {
                    return null;
                }
                return next(document, position, token);
            },
            provideDocumentSymbols: (document, token, next) => {
                if (shouldBypassLanguageServerRequest(document)) {
                    return [];
                }
                return next(document, token);
            },
            provideDocumentSemanticTokens: (document, token, next) => {
                if (shouldBypassLanguageServerRequest(document)) {
                    return emptySemanticTokens();
                }
                return next(document, token);
            },
            provideDocumentSemanticTokensEdits: (document, previousResultId, token, next) => {
                if (shouldBypassLanguageServerRequest(document)) {
                    return emptySemanticTokens();
                }
                return next(document, previousResultId, token);
            },
            provideDocumentRangeSemanticTokens: (document, range, token, next) => {
                if (shouldBypassLanguageServerRequest(document)) {
                    return emptySemanticTokens();
                }
                return next(document, range, token);
            },
            handleDiagnostics: (uri, diagnostics, next) => {
                const key = uri.toString();
                const version = (diagnosticVersions.get(key) ?? 0) + 1;
                diagnosticVersions.set(key, version);
                clearPendingDiagnostics(uri);

                if (diagnostics.length === 0) {
                    next(uri, diagnostics);
                    return;
                }

                const timeout = setTimeout(() => {
                    diagnosticTimers.delete(key);
                    if (diagnosticVersions.get(key) === version) {
                        next(uri, diagnostics);
                    }
                }, DIAGNOSTIC_DEBOUNCE_MS);
                diagnosticTimers.set(key, timeout);
            }
        }
    };

    client = new LanguageClient('nu-xmv', 'nuXmv', serverOptions, clientOptions);
    outputChannel?.appendLine('Created LanguageClient.');
    client.onDidChangeState(event => {
        outputChannel?.appendLine(`LanguageClient state change: ${event.oldState} -> ${event.newState}`);
    });
    try {
        await client.start();
    } catch (error) {
        outputChannel?.appendLine(`Failed to start language server: ${String(error)}`);
    }
}

async function runCurrentModel(document = getActiveNuXmvDocument(), extraArgs: string[] = []): Promise<void> {
    if (!document) {
        return;
    }
    if (document.uri.scheme !== 'file') {
        void vscode.window.showWarningMessage('Save this nuXmv model to disk before running it.');
        return;
    }
    if (activeRun) {
        void vscode.window.showWarningMessage('A nuXmv run is already in progress.');
        return;
    }

    let saved = false;
    try {
        saved = await document.save();
    } catch (error) {
        outputChannel?.appendLine(`Failed to save before nuXmv run: ${String(error)}`);
    }
    if (!saved) {
        void vscode.window.showWarningMessage('Save failed, so nuXmv was not run.');
        return;
    }

    const command = buildNuXmvRunCommand(document, extraArgs);
    const revealRunOutput = getRevealRunOutput(document);
    const cwd = path.dirname(document.fileName);

    runOutputChannel?.clear();
    runOutputChannel?.appendLine(`nuXmv Run - ${new Date().toLocaleString()}`);
    runOutputChannel?.appendLine(`Command: ${buildTerminalCommand(command)}`);
    runOutputChannel?.appendLine(`Working directory: ${cwd}`);
    runOutputChannel?.appendLine('');
    if (revealRunOutput === 'always') {
        runOutputChannel?.show(true);
    }
    setRunStatus('nuXmv: Running');

    const result = await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: `Running nuXmv: ${path.basename(document.fileName)}`,
        cancellable: true
    }, (_progress, token) => runSpawnedNuXmv(command, cwd, token, getTimeoutMs(document)));

    if (result.error) {
        const message = `Unable to start nuXmv executable "${command.executable}". Set nuxmv.executablePath to your nuXmv binary. ${result.error.message}`;
        runOutputChannel?.appendLine('');
        runOutputChannel?.appendLine(message);
        if (shouldRevealRunOutput(revealRunOutput, 'error')) {
            runOutputChannel?.show(true);
        }
        setRunStatus('nuXmv: Error', 'error', true);
        void vscode.window.showErrorMessage(message, 'Set Executable Path').then(choice => {
            if (choice) {
                void openSettings('nuxmv.executablePath');
            }
        });
        return;
    }

    const specResults = parseNuXmvSpecResults(`${result.stdout}\n${result.stderr}`);
    const summary = formatNuXmvRunSummary({
        cancelled: result.cancelled,
        timedOut: result.timedOut,
        elapsedMs: result.elapsedMs,
        exitCode: result.exitCode,
        signal: result.signal,
        specResults
    });

    runOutputChannel?.appendLine('');
    runOutputChannel?.appendLine(summary.message);
    runOutputChannel?.appendLine(formatExitLine(result));
    if (shouldRevealRunOutput(revealRunOutput, summary.kind)) {
        runOutputChannel?.show(true);
    }
    setRunStatus(summary.statusText, summary.kind, true);
    showRunNotification(summary.kind, summary.message);
    showCounterexamples(result.stdout, document);
}

function showCounterexamples(output: string, document: vscode.TextDocument): void {
    const traces = parseCounterexamples(output);
    if (traces.length === 0) {
        counterexamplePanel?.dispose(); // don't leave a stale trace from an earlier run on screen
        return;
    }
    if (!counterexamplePanel) {
        counterexamplePanel = vscode.window.createWebviewPanel(
            'nuxmvCounterexamples',
            'nuXmv Counterexamples',
            { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
            { enableScripts: false }
        );
        counterexamplePanel.onDidDispose(() => {
            counterexamplePanel = undefined;
        });
    }
    counterexamplePanel.webview.html = renderCounterexamplesHtml(traces, path.basename(document.fileName));
    counterexamplePanel.reveal(undefined, true);
}

function runCurrentModelInTerminal(): void {
    const document = getActiveNuXmvDocument();
    if (!document) {
        return;
    }
    if (document.uri.scheme !== 'file') {
        void vscode.window.showWarningMessage('Save this nuXmv model to disk before running it in a terminal.');
        return;
    }
    const terminal = vscode.window.createTerminal('nuXmv Batch');
    terminal.sendText(buildTerminalCommand(buildNuXmvRunCommand(document)));
    terminal.show();
}

function getActiveNuXmvDocument(): vscode.TextDocument | undefined {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        void vscode.window.showWarningMessage('Open a nuXmv file before running this command.');
        return undefined;
    }
    if (editor.document.languageId !== 'nu-xmv') {
        void vscode.window.showWarningMessage('Open a nuXmv file before running this command.');
        return undefined;
    }
    return editor.document;
}

function buildNuXmvRunCommand(document: vscode.TextDocument, extraArgs: string[] = []): NuXmvCommand {
    return buildNuXmvCommand(
        getNuXmvExecutable(document),
        [...getDefaultRunArgs(document), ...extraArgs],
        document.fileName
    );
}

function getNuXmvExecutable(document?: vscode.TextDocument): string {
    const configuration = vscode.workspace.getConfiguration(CONFIG_SECTION, document?.uri);
    return resolveNuXmvExecutable(configuration.get<string>('executablePath', ''), os.platform());
}

function getDefaultRunArgs(document?: vscode.TextDocument): string[] {
    const configuration = vscode.workspace.getConfiguration(CONFIG_SECTION, document?.uri);
    const args = configuration.get<unknown>('defaultRunArgs', []);
    const extraArgs = Array.isArray(args)
        ? args.filter((arg): arg is string => typeof arg === 'string')
        : [];
    const optionArgs = buildRunOptionArgs({
        disableCounterexamples: configuration.get<boolean>('run.disableCounterexamples'),
        coneOfInfluence: configuration.get<boolean>('run.coneOfInfluence'),
        dynamicReordering: configuration.get<boolean>('run.dynamicReordering'),
        bmc: configuration.get<boolean>('run.bmc'),
        bmcLength: configuration.get<number>('run.bmcLength'),
        verbosity: configuration.get<number>('run.verbosity'),
        sourceScript: configuration.get<string>('run.sourceScript')
    });
    return [...optionArgs, ...extraArgs];
}

function getTimeoutMs(document?: vscode.TextDocument): number {
    const seconds = vscode.workspace.getConfiguration(CONFIG_SECTION, document?.uri).get<number>('timeout', 0);
    return seconds > 0 ? seconds * 1000 : 0;
}

function getRevealRunOutput(document?: vscode.TextDocument): NuXmvRevealRunOutput {
    const configuration = vscode.workspace.getConfiguration(CONFIG_SECTION, document?.uri);
    const value = configuration.get<NuXmvRevealRunOutput>('revealRunOutput', 'always');
    return value === 'always' || value === 'onFailure' || value === 'never'
        ? value
        : 'always';
}

function runSpawnedNuXmv(command: NuXmvCommand, cwd: string, token: vscode.CancellationToken, timeoutMs: number): Promise<SpawnedNuXmvResult> {
    const startedAt = Date.now();
    let child: ChildProcessWithoutNullStreams;
    try {
        child = spawn(command.executable, command.args, {
            cwd,
            windowsHide: true
        });
    } catch (error) {
        return Promise.resolve({
            stdout: '',
            stderr: '',
            exitCode: null,
            signal: null,
            cancelled: false,
            timedOut: false,
            elapsedMs: Date.now() - startedAt,
            error: error instanceof Error ? error : new Error(String(error))
        });
    }

    // EOF on stdin makes nuXmv exit if it drops into its interactive shell (e.g. a failing -source script).
    child.stdin.end();
    activeRun = child;
    stopRequested = false;
    void vscode.commands.executeCommand('setContext', 'nuxmv.running', true);
    let stdout = '';
    let stderr = '';
    let cancelled = false;
    let timedOut = false;

    return new Promise(resolve => {
        let settled = false;
        const cancellation = token.onCancellationRequested(() => {
            cancelled = true;
            runOutputChannel?.appendLine('');
            runOutputChannel?.appendLine('Cancellation requested. Stopping nuXmv...');
            child.kill();
        });
        const timer = timeoutMs > 0
            ? setTimeout(() => {
                timedOut = true;
                runOutputChannel?.appendLine('');
                runOutputChannel?.appendLine(`Timeout of ${timeoutMs / 1000}s reached. Stopping nuXmv...`);
                child.kill();
            }, timeoutMs)
            : undefined;

        const finish = (result: Pick<SpawnedNuXmvResult, 'exitCode' | 'signal' | 'error'>): void => {
            if (settled) {
                return;
            }
            settled = true;
            cancellation.dispose();
            clearTimeout(timer);
            if (activeRun === child) {
                activeRun = undefined;
                void vscode.commands.executeCommand('setContext', 'nuxmv.running', false);
            }
            resolve({
                stdout,
                stderr,
                exitCode: result.exitCode,
                signal: result.signal,
                cancelled: cancelled || stopRequested,
                timedOut,
                elapsedMs: Date.now() - startedAt,
                error: result.error
            });
        };

        child.stdout.on('data', chunk => {
            const text = String(chunk);
            stdout += text;
            runOutputChannel?.append(text);
        });
        child.stderr.on('data', chunk => {
            const text = String(chunk);
            stderr += text;
            runOutputChannel?.append(text);
        });
        child.on('error', error => {
            finish({
                exitCode: null,
                signal: null,
                error
            });
        });
        child.on('close', (exitCode, signal) => {
            finish({
                exitCode,
                signal
            });
        });

        if (token.isCancellationRequested) {
            cancelled = true;
            child.kill();
        }
    });
}

function formatExitLine(result: SpawnedNuXmvResult): string {
    if (result.timedOut) {
        return 'Run timed out.';
    }
    if (result.cancelled) {
        return 'Run cancelled.';
    }
    if (result.exitCode === null) {
        return `nuXmv stopped by signal ${result.signal ?? 'unknown'}.`;
    }
    return `nuXmv exited with code ${result.exitCode}.`;
}

function showRunNotification(kind: NuXmvRunMessageKind, message: string): void {
    if (kind === 'error') {
        void vscode.window.showErrorMessage(message);
    } else if (kind === 'warning') {
        void vscode.window.showWarningMessage(message);
    } else {
        void vscode.window.showInformationMessage(message);
    }
}

function setRunStatus(text: string, kind?: NuXmvRunMessageKind, hideAfterDelay = false): void {
    if (!runStatusBarItem) {
        return;
    }
    clearRunStatusResetTimer();
    runStatusBarItem.text = text;
    runStatusBarItem.tooltip = 'Run the current nuXmv model';
    runStatusBarItem.command = 'nuxmv.runCurrent';
    runStatusBarItem.show();
    if (hideAfterDelay) {
        runStatusResetTimer = setTimeout(() => {
            runStatusBarItem?.hide();
            runStatusResetTimer = undefined;
        }, kind === 'error' ? 8_000 : 5_000);
    }
}

function clearRunStatusResetTimer(): void {
    if (runStatusResetTimer) {
        clearTimeout(runStatusResetTimer);
        runStatusResetTimer = undefined;
    }
}

function shouldSkipLanguageServer(document: vscode.TextDocument): boolean {
    if (document.languageId !== 'nu-xmv') {
        return false;
    }
    const configuration = vscode.workspace.getConfiguration(CONFIG_SECTION, document.uri);
    const disableLargeFileChecks = configuration.get<boolean>('disableSemanticChecksOnLargeFiles', true);
    const maxLines = configuration.get<number>('semanticChecksMaxLines', DEFAULT_MAX_SEMANTIC_CHECK_LINES);
    return disableLargeFileChecks && document.lineCount > maxLines;
}

function shouldBypassLanguageServerRequest(document: vscode.TextDocument): boolean {
    return skippedDocuments.has(document.uri.toString()) || shouldSkipLanguageServer(document);
}

function emptySemanticTokens(): vscode.SemanticTokens {
    return new vscode.SemanticTokens(new Uint32Array());
}

function clearPendingDiagnostics(uri: vscode.Uri): void {
    const key = uri.toString();
    const timeout = diagnosticTimers.get(key);
    if (timeout) {
        clearTimeout(timeout);
        diagnosticTimers.delete(key);
    }
}

function clearAllPendingDiagnostics(): void {
    for (const timeout of diagnosticTimers.values()) {
        clearTimeout(timeout);
    }
    diagnosticTimers.clear();
    diagnosticVersions.clear();
}
